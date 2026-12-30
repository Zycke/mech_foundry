/**
 * The quick way to settle an air battle, for large ones and those no player flies in
 * (core rulebook, BFS: Aerospace, pp. 160-177). Fighters get a job each round and a
 * handful of numbers taken from their sheets; whole squadrons can be added as one entry.
 *
 * - Jobs: on station (nothing), intercept (an enemy interceptor, or one on an attack run),
 *   escort (guards a friend on an attack run), attack run.
 * - In order: interceptors fight each other; escorts fire at whoever goes for the one they
 *   guard (-2), and those shot down lose their attack; the rest fire at it (-2, or +2 more once
 *   they had to roll a Destroy Check). Who gets through makes its run on the battle map.
 * - A shot is 2D6 for each damage grouping: Skill, the target's Thrust value, +1 for rear guns, +1 for the shorter
 *   range. Damage of the Threshold or more: a Destroy Check, 2D6 +1 for every 10 points past the
 *   first 10. Survivors are easier to finish: their check drops by 1.
 *
 * - A round burns a turn's fuel at Safe Thrust, whatever the job; one that runs dry goes home (tw-air.mjs
 *   airEndPhase). Fire from the ground at squadrons: tw-wings.mjs.
 *
 * The numbers (`airCard`) are worked out from the sheet as the book's own cards seem to be:
 * Skill = Gunnery + 2; damage = what its forward weapons do on average, as far as its heat sinks go, in
 * groupings of about 8; Destroy Check = 4.4 + armor left / 46. What a fighter survives is also
 * taken off the armor on its sheet, so the battle can go on on the air map.
 *
 * Squadrons live in the combat flag `air.wings` = { id: { name, uuid (whose numbers), side, count, lost,
 * worn, job, target, head, fuel (rounds left, null: not counted), home, through, struck, token } }, a fighter's job in its own flag `air` { job, target, worn }.
 */
import { fuelRounds, fuelTank, isAero, roundFuel, thrustValue, tracksFuel } from "./tw-aero.mjs";
import { flakChecks, placeWing, removeWings, wingHead } from "./tw-wings.mjs";
import { airBattle, airState, airUnits } from "./tw-air.mjs";
import { gunneryFor, resolveDamageAgainst } from "./tw-combat.mjs";
import { terrainMods, autoAttackMods } from "./tw-movement.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { hexAt, terrainRegions, tokenCenter } from "./tw-terrain.mjs";
import { unitGear } from "./tw-gear.mjs";
import { postCard } from "./tw-falls.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
const sum = (list) => list.reduce((t, x) => t + num(x), 0);
export const JOBS = { intercept: 'Intercept', support: 'Attack run', escort: 'Escort', station: 'On station' };
const RANGES = ['short', 'medium', 'long', 'extreme'];

/* ---------------- The numbers ---------------- */

/** Average share of a salvo that hits. */
const MEAN = 0.6;
/** What a weapon does in one shot on average. */
const punch = (w) => num(w.damage) * (num(w.clusterSize) > 0 ? num(w.clusterSize) * (w.streak ? 1 : MEAN) : 1);

/** A fighter's numbers for the quick battle: { skill, thrust, damage, groups, range (0-3), check, threshold, size, rear }. */
export function airCard(actor) {
  const sys = actor?.system ?? {}, all = (sys.weapons ?? []).filter(w => !w.destroyed && punch(w) > 0 && !(String(w.ammoType ?? '').trim() && num(w.ammo) <= 0)), aft = (w) => /aft|rear/i.test(w.location ?? '');
  const guns = all.filter(w => !aft(w)), heat = sum(guns.map(w => w.heat)), sinks = num(sys.heatSinks?.count) * (sys.heatSinks?.type === 'double' ? 2 : 1), raw = sum(guns.map(punch)), total = raw * (heat > sinks && heat ? Math.max(0.3, sinks / heat) : 1);
  const groups = total > 0 ? Math.max(1, Math.round(total / 8)) : 0, reach = (w) => Math.max(0, RANGES.indexOf(w.aeroRange));
  // The range at which at least half of it bears.
  let range = 0;
  for (let r = 3; r >= 0; r--) if (sum(guns.filter(w => reach(w) >= r).map(punch)) * 2 >= raw) { range = r; break; }
  const armor = sum(Object.values(sys.armor ?? {}).map(a => a?.value)), tons = num(sys.tonnage), size = tons <= 45 ? 'L' : tons <= 70 ? 'M' : 'H';
  return { skill: num(gunneryFor(actor)) + 2 - (unitGear(actor).tc.working ? 1 : 0), thrust: thrustValue(sys), damage: groups ? Math.max(1, Math.round(total / groups)) : 0, groups, range,
    check: Math.max(2, Math.round(4.4 + armor / 46)), threshold: { L: 2, M: 5, H: 8 }[size], size, rear: all.some(aft) };
}
/** The numbers in a line, as the book prints them. */
export const cardLine = (c, worn = 0) => `Skill ${c.skill} · Thrust ${c.thrust} · ${c.groups ? `${c.damage}×${c.groups} ${RANGES[c.range]}` : 'no guns'} · Check ${Math.max(2, c.check - worn)}+ over ${c.threshold}`;

/* ---------------- Who takes part ---------------- */

/** The squadrons of an encounter. */
export const wings = (combat = game.combat) => combat?.flags?.['mech-foundry']?.air?.wings ?? {};
const actorOf = (uuid) => globalThis.fromUuidSync?.(uuid) ?? game.actors?.find?.(a => a.uuid === uuid) ?? null;

/** Everyone in the quick battle: [{ id, name, side, actor, card, planes (left), count, worn, job, target, wing, through }]. */
export function quickEntries(combat = game.combat) {
  const out = airUnits(combat).filter(u => u.state).map(u => ({ id: u.actor.uuid, name: u.name, side: u.side, actor: u.actor, card: airCard(u.actor), planes: u.lost ? 0 : 1, count: 1, fuel: fuelRounds(u.actor.system), home: false, worn: num(u.state.worn), job: JOBS[u.state.job] ? u.state.job : 'intercept', target: u.state.target ?? '', wing: false, through: !!u.state.over }));
  for (const [id, w] of Object.entries(wings(combat))) {
    const actor = w && actorOf(w.uuid);
    if (!actor || !isAero(actor)) continue;
    // A squadron's numbers are those of its type undamaged.
    out.push({ id, name: w.name, side: num(w.side), actor, card: airCard({ type: actor.type, name: actor.name, flags: {}, system: { ...actor.system, armor: Object.fromEntries(Object.entries(actor.system.armor ?? {}).map(([k, a]) => [k, { ...a, value: num(a.max) }])) } }),
      planes: Math.max(0, num(w.count) - num(w.lost)), count: num(w.count), fuel: w.fuel ?? null, home: !!w.home, struck: !!w.struck, head: wingHead(w), worn: num(w.worn), job: JOBS[w.job] ? w.job : 'intercept', target: w.target ?? '', wing: true, through: !!w.through });
  }
  return out;
}
const foes = (a, b) => (a.side < 0) !== (b.side < 0);
/** What an entry's job can be aimed at. */
export const jobTargets = (e, all, entries = all.filter(x => !x.home)) => e.job === 'escort' ? entries.filter(x => x !== e && !foes(e, x) && x.job === 'support' && x.planes) : e.job === 'intercept' ? entries.filter(x => foes(e, x) && x.planes && x.job !== 'station') : [];

/** Give an entry a job (a player their own fighters, the GM anyone). */
export async function setJob(entry, job, target = '') {
  if (entry.wing) { if (game.user.isGM) await game.combat.update({ [`flags.mech-foundry.air.wings.${entry.id}`]: { ...wings()[entry.id], job, target } }); return; }
  const s = airState(entry.actor);
  if (s) await writeDoc(entry.actor, { 'flags.mech-foundry.air': { ...s, job, target } });
}
/** Add a squadron of `count` fighters like this one (GM). */
export async function addWing(actor, { count = 6, side = -1, name = '', fuel = null } = {}) {
  if (!game.user.isGM || !isAero(actor)) return null;
  const id = foundry.utils.randomID();
  await game.combat.update({ [`flags.mech-foundry.air.wings.${id}`]: { name: name || `${actor.name} ×${count}`, uuid: actor.uuid, side, count: Math.max(1, Math.trunc(count)), lost: 0, worn: 0, job: 'intercept', target: '', through: false, fuel: num(fuel) > 0 ? Math.trunc(num(fuel)) : fuelRounds(actor.system, fuelTank(actor.system)) } });
  return id;
}

/* ---------------- The fight ---------------- */

/** Every entry's planes with what they do this round; interceptors without a target of their own find one. */
export function assign(entries) {
  const live = entries.filter(e => e.planes > 0), of = (id) => live.find(e => e.id === id), plan = new Map();
  for (const e of live) {
    const t = of(e.target);
    if (e.job === 'escort') plan.set(e, t && jobTargets(e, live).includes(t) ? t : jobTargets(e, live)[0] ?? null);
    else plan.set(e, e.job === 'intercept' && t && jobTargets(e, live).includes(t) ? t : null);
  }
  // The rest go for attack runs first, those with the fewest on them, then for whoever is up there.
  const load = (x) => sum([...plan].filter(([a, t]) => t === x && a.job === 'intercept').map(([a]) => a.planes)) / x.planes;
  for (const e of live.filter(x => x.job === 'intercept' && !plan.get(x))) {
    const list = jobTargets(e, live), best = (l) => l.sort((a, b) => load(a) - load(b))[0] ?? null;
    plan.set(e, best(list.filter(x => x.job === 'support')) ?? best(list.filter(x => x.job === 'escort' || x.job === 'intercept')));
  }
  return plan;
}

const d6s = async (n, rolls) => { const r = await new Roll(`${n}d6`).evaluate(); rolls?.push(r); return r.total; };

/** A Destroy Check for the damage a fighter took: null below its Threshold, else { need, total, down }. */
export async function destroyCheck(card, worn, damage, rolls) {
  if (damage < card.threshold) return null;
  const need = Math.max(2, card.check - worn), total = await d6s(2, rolls) + Math.max(0, Math.floor((damage - 1) / 10));
  return { need, total, down: need <= 2 || total >= need };
}

/**
 * Fight one round. Changes nothing but the entries passed (`planes`, `worn`, `through`); returns { lines, hurt: Map(entry → damage survived) }.
 */
export async function fightRound(entries, { rolls = null } = {}) {
  const plan = assign(entries), lines = [], hurt = new Map(), checked = new Set(), start = new Map(entries.map(e => [e, e.planes]));
  const by = (job) => entries.filter(e => e.job === job && start.get(e) > 0);
  /** All attacks on one entry by several, its Destroy Checks after them. */
  const volley = async (target, attackers, mod, what) => {
    const planes = target.planes, damage = Array(planes).fill(0), told = [];
    if (!planes) return;
    let at = 0;
    for (const { e, extra = 0 } of attackers) {
      if (!e.planes || !e.card.groups) continue;
      const tn = e.card.skill + target.card.thrust + (target.card.rear ? 1 : 0) + (e.card.range < target.card.range ? 1 : 0) + mod + extra;
      let hits = 0;
      for (let i = 0; i < e.planes; i++, at++) for (let g = 0; g < e.card.groups; g++) if (await d6s(2, rolls) >= tn) { hits++; damage[at % planes] += e.card.damage; }
      told.push(`${e.name} ${hits} of ${e.planes * e.card.groups} on ${Math.max(2, tn)}+`);
    }
    if (!told.length) return;
    const total = sum(damage);
    let down = 0, held = 0;
    for (const d of damage) {
      const c = await destroyCheck(target.card, target.worn, d, rolls);
      if (c?.down) down++; else if (c) held++;
    }
    target.planes -= down;
    if (held) { checked.add(target); target.worn += 1; hurt.set(target, num(hurt.get(target)) + Math.round(total / planes)); }
    lines.push({ what, target: target.name, attackers: told, damage: total, down, held, left: target.planes });
  };
  // Interceptors against interceptors and free escorts: everyone fires, then everyone's damage counts.
  const duels = new Map(), engage = (a, t) => duels.set(t, [...(duels.get(t) ?? []), { e: a }]);
  for (const a of by('intercept')) {
    const t = plan.get(a);
    if (!t || t.job === 'support') continue;
    engage(a, t);
    if (t.job === 'intercept' && !plan.get(t) && !(duels.get(a) ?? []).some(x => x.e === t)) engage(t, a); // one that had nobody fights back
  }
  const fired = [...duels].map(([t, list]) => [t, list.map(x => ({ e: { ...x.e, planes: start.get(x.e) } }))]);
  for (const [t, list] of fired) await volley(t, list, 0, 'Dogfight');
  // Escorts, then what gets past them, then the run.
  for (const s of by('support')) {
    const on = by('intercept').filter(e => plan.get(e) === s), guards = by('escort').filter(e => plan.get(e) === s && e.planes);
    guards.forEach((g, i) => { g.goes = on.length ? on[i % on.length] : null; });
    for (const e of on) await volley(e, guards.filter(g => g.goes === e).map(g => ({ e: g })), -2, 'Escort');
    await volley(s, on.map(e => ({ e, extra: checked.has(e) ? 2 : 0 })), -2, 'Interception');
    s.through = s.planes > 0;
    for (const g of guards) delete g.goes;
  }
  for (const e of entries) if (e.job !== 'support') e.through = false;
  return { lines, hurt };
}

/** A line of what happened, in words. */
export const tell = (l) => `${l.what} — ${l.target}: ${l.attackers.join('; ')}. ${l.damage ? `${l.damage} damage` : 'No damage'}${l.down ? `, ${l.down === 1 && !l.left ? 'shot down' : `${l.down} shot down`}` : l.held ? ', it holds together' : ''}${l.left && (l.down || l.held) && l.left > 1 ? ` (${l.left} left)` : ''}.`;

/** Fight a round (GM), or `rounds` of them until one side is out of the air: writes the losses and posts the card. */
export async function resolveQuick({ rounds = 1 } = {}) {
  const combat = game.combat;
  if (!game.user.isGM || airBattle(combat).mode !== 'quick') return null;
  await flakChecks(combat);
  await removeWings(combat);
  const entries = quickEntries(combat), up = () => entries.filter(e => e.planes && !e.home), before = new Map(entries.map(e => [e, { planes: e.planes, worn: e.worn }])), rolls = [], notes = [], hurt = new Map(), sides = () => [up().some(e => e.side < 0), up().some(e => e.side >= 0)];
  let n = 0, quiet = 0;
  if (sides().includes(false) && !up().some(e => e.job === 'support')) { ui.notifications.info('There is nobody left to fight in the air.'); return null; }
  while (n < rounds && (n === 0 || (sides()[0] && sides()[1])) && quiet < 3) {
    const r = await fightRound(up(), { rolls: rounds === 1 ? rolls : null });
    n++;
    quiet = r.lines.length ? 0 : quiet + 1;
    if (rounds > 1 && r.lines.length) notes.push(`Round ${n}`);
    notes.push(...r.lines.map(tell));
    for (const [e, d] of r.hurt) hurt.set(e, num(hurt.get(e)) + d);
    // (one round at a time, the End Phase sees to the fuel)
    if (rounds > 1) for (const e of up()) if (e.fuel !== null && --e.fuel <= 0) { e.home = true; notes.push(`${e.name} is out of fuel and goes home.`); }
  }
  const gone = entries.filter(e => e.planes < before.get(e).planes);
  if (!notes.length) notes.push('Nobody engages this round.');
  const left = (s) => sum(up().filter(e => (e.side < 0) === s).map(e => e.planes));
  if (rounds > 1) notes.push(`After ${n} round${n === 1 ? '' : 's'}: ${left(false)} friendly and ${left(true)} hostile fighters left.`);
  if (rounds > 1) for (const e of entries) e.through = false; // (nobody waits on the battle map for that)
  const through = up().filter(e => e.through);
  if (through.length) notes.push(`Through to the battle map: ${through.map(e => e.name).join(', ')}.`);
  beginRecording();
  const air = { ...(combat.flags['mech-foundry'].air ?? {}) }, list = { ...(air.wings ?? {}) }, key = currentTurnKey();
  for (const e of entries) {
    if (e.wing) { list[e.id] = { ...list[e.id], lost: e.count - e.planes, worn: e.worn, through: e.through && !e.home, struck: false, fuel: e.fuel, home: e.home, token: '' }; continue; }
    const s = airState(e.actor), sys = e.actor.system, was = before.get(e), run = e.through && e.planes > 0;
    const data = { 'flags.mech-foundry.air': { ...s, worn: e.worn, over: run, run, done: key ?? '', line: null } };
    if (was.planes && !e.planes) data['system.structuralIntegrity'] = { ...sys.structuralIntegrity, value: 0 };
    else if (hurt.get(e)) data['system.armor'] = wear(sys.armor, hurt.get(e));
    if (run && !(num(sys.flight?.altitude) >= 1 && num(sys.flight?.altitude) <= 3)) data['system.flight.altitude'] = 3;
    if (rounds > 1 && was.planes && tracksFuel(sys)) Object.assign(data, { 'system.fuel': Math.max(0, num(sys.fuel) - n * roundFuel(sys)), 'system.fuelMax': fuelTank(sys) });
    if (e.home) data['flags.mech-foundry.air'] = { ...s, combat: '' };
    await writeDoc(e.actor, data);
  }
  await combat.update({ 'flags.mech-foundry.air': { ...air, wings: list, fought: key && air.resolved === key ? num(air.fought) + 1 : 1, ...(rounds > 1 ? { burned: key ?? '' } : {}), resolved: key ?? '', last: notes.slice(0, 40) } });
  const { settleToken } = await import("./tw-air-runs.mjs");
  for (const e of entries) if (!e.wing) await settleToken(e.actor);
  for (const e of entries) if (e.wing && e.through && !e.home && e.planes) await placeWing(combat, e.id);
  await postCard(entries.find(e => !e.wing)?.actor ?? entries[0].actor, 'Air Battle', { who: rounds > 1 ? 'Fought to the end' : 'Quick', results: [], notes, icon: 'fa-jet-fighter' }, rolls);
  return { entries, notes, gone, rounds: n };
}

/** Damage taken off armor in proportion, never the last of it. */
export function wear(armor, damage) {
  const all = sum(Object.values(armor ?? {}).map(a => a?.value)), k = all > 0 ? Math.min(1, damage / all) : 0;
  return Object.fromEntries(Object.entries(armor ?? {}).map(([f, a]) => [f, { ...a, value: num(a?.value) - Math.floor(num(a?.value) * k) }]));
}

/** A squadron that got through strikes one unit on the battle map: Skill, its movement and terrain, a roll for each damage grouping. */
export async function wingStrike(entry, target) {
  const actor = target?.actor, doc = target?.document;
  if (!entry?.wing || !entry.through || !actor || isAero(actor)) { ui.notifications.warn(!actor || isAero(actor) ? 'Target the ground unit it strikes first.' : 'It didn\'t get through this round.'); return null; }
  if (entry.struck) { ui.notifications.warn(`${entry.name} has made its attack this round.`); return null; }
  const hex = hexAt(tokenCenter(doc), terrainRegions(doc.parent)), woods = hex.woods ? (hex.woods === 'light' ? 'light' : hex.woods) : 'none', rolls = [], c = entry.card;
  const mods = [{ label: 'Skill', value: c.skill, key: 'gunnery' }, ...autoAttackMods(entry.actor, null, actor), ...terrainMods({ targetWoods: woods })].filter(m => m.value), tn = sum(mods.map(m => m.value));
  let hits = 0;
  for (let i = 0; i < entry.planes * c.groups; i++) if (await d6s(2, rolls) >= tn) hits++;
  beginRecording();
  const frags = hits ? [await resolveDamageAgainst(actor, 'front', Array(hits).fill(c.damage), rolls, target.name)] : [];
  await game.combat.update({ [`flags.mech-foundry.air.wings.${entry.id}`]: { ...wings()[entry.id], struck: true } });
  await placeWing(game.combat, entry.id, tokenCenter(doc));
  await postCard(entry.actor, `${entry.name}: strike`, { results: [], notes: [`${entry.planes} fighter${entry.planes === 1 ? '' : 's'} at ${target.name} on ${Math.max(2, tn)}+ (${mods.map(m => `${m.label} ${m.value}`).join(', ')}): ${hits} of ${entry.planes * c.groups} hit for ${c.damage} each.`], frags, icon: 'fa-jet-fighter' }, rolls);
  return hits;
}
