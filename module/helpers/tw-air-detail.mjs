/**
 * The quick air battle weapon by weapon: jobs and squadrons as in tw-air-quick.mjs, but every
 * fighter fires what it carries, and hits land on its armor, structure and systems by the
 * same code as on the air map (Total Warfare). It all happens to copies of the sheets, which are written
 * back when the fighting is done.
 *
 * What the air map decides by flying is settled here by rule (this system's own):
 * - Two sides meet nose to nose at long range, 18 hexes, and come closer each round by the Safe Thrust of both (a
 *   squadron's slowest), to 4: most are close in (6 or less) in the second round, two slow ones are at medium range
 *   first. A new squadron starts again at long range.
 * - Close in, attacker and target each roll 2D6 + half their Safe Thrust - Piloting (4 less out of
 *   control). 4 or more ahead: on its tail; ahead: its side; behind: nose to nose; more than 5 behind, it
 *   gets no closer than medium range (10). Escorts, and interceptors against an attack run, have 2 more.
 * - Whoever has an enemy on the tail fires back with what points aft.
 * - Weapons are fired by damage for their heat, up to 4 heat over what the sinks take (or all of them: `fire` 'all').
 * - It climbs back to altitude 5 (3 on an attack run) when it can, 1 altitude for 2 points of Safe Thrust.
 * - Who is crippled (structure or heavy system damage, a quarter of the armor left) breaks off when the GM leaves that to
 *   the battle; else the GM sends them home. Squadrons that lose heart: tw-air-quick.mjs morale.
 */
import { rolled } from "./dice.mjs";
import { crewOut, isDefensive, isShip, shipThrust, volleyOf } from "./tw-ship.mjs";
import { BOMB_KINDS } from "./tw-bombs.mjs";
import { aeroRangeBracket, safeThrust } from "./tw-aero.mjs";
import { regainControl, resolveAeroHeat, rollPendingControl } from "./tw-aero-flight.mjs";
import { aeroShot, gunneryFor, resolveAeroAttack, weaponBlock } from "./tw-combat.mjs";
import { CREW_DAMAGE, applyCrewDamage } from "./atow-conversion.mjs";
import { crewConditionMods, skillSource } from "./tw-skills.mjs";
import { linkedCrew, pilotUnconscious } from "./tw-movement.mjs";
import { STEALTH_HEAT, stealthOn } from "./tw-armor.mjs";
import { passOn } from "./tw-supplies.mjs";
import { pendingPSR } from "./tw-psr.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { endRecording, writeDoc } from "./gm-relay.mjs";

const num = (v) => Number(v) || 0;
const sum = (list) => list.reduce((t, x) => t + num(x), 0);
const clone = (v) => foundry.utils.deepClone(v);
const MEET = 18, CLOSE = 4, MEDIUM = 10;
/** How fast an entry closes: the Safe Thrust of its slowest. */
const pace = (e) => Math.min(...e.list.map(x => safeThrust((x.copy ?? x.actor ?? e.actor).system)));
/** The hexes between two entries this round. */
export const gap = (e, t, speeds = pace(e) + pace(t)) => Math.max(CLOSE, MEET - Math.min(num(e.seen), num(t.seen)) * speeds);
export const reachName = (hexes) => hexes <= 6 ? 'close in' : hexes <= 12 ? 'medium range' : 'long range';
const armorOf = (sys) => sum(Object.values(sys.armor ?? {}).map(a => a?.value)), fullOf = (sys) => sum(Object.values(sys.armor ?? {}).map(a => a?.max));
const dead = (c) => num(c.system.structuralIntegrity?.value) <= 0;
const aft = (w) => /aft|rear/i.test(w.location ?? '');
const d2 = async () => (await rolled("2d6")).total;

/* ---------------- Copies ---------------- */

/** Weapon fields that change in a fight, by weapon: what differs from the sheet's. */
export const gunChanges = (from, to) => { const out = {}; (to ?? []).forEach((w, i) => { const d = Object.entries(w).filter(([k, v]) => typeof v !== 'object' && v !== from?.[i]?.[k]); if (d.length) out[i] = Object.fromEntries(d); }); return out; };

/** What a fighter of a squadron needs to remember between rounds. */
export function packState(x, type) {
  if (!x.copy) return x.state ?? null;
  const s = x.copy.system, mine = { alt: num(s.flight.altitude), heat: num(s.heat?.value), ...(x.spare === undefined ? {} : { spare: x.spare }), ...Object.fromEntries(BOMB_KINDS.filter(k => x.state?.[k.field]).map(k => [k.field, x.state[k.field]])), ooc: !!s.conditions.outOfControl, shut: !!s.conditions.shutdown };
  if (x.actor) return mine; // (the rest is on its sheet)
  return { ...mine, armor: Object.fromEntries(Object.entries(s.armor).map(([k, a]) => [k, num(a.value)])), si: num(s.structuralIntegrity.value), crits: s.crits, hits: num(s.crew.hits), out: !!s.crew.unconscious, guns: gunChanges(type.system.weapons, s.weapons) };
}

/** The sheet of a fighter made of numbers: its type's, undamaged but for what `state` remembers. */
export function standInSystem(type, state = null) {
  const s = clone(type.system);
  for (const [k, a] of Object.entries(s.armor ?? {})) a.value = state?.armor?.[k] ?? num(a.max);
  s.structuralIntegrity = { ...s.structuralIntegrity, value: state?.si ?? num(s.structuralIntegrity?.max) };
  s.crits = state?.crits ? clone(state.crits) : { avionics: 0, fcs: 0, sensors: 0, engine: 0, landingGear: false, lifeSupport: false };
  s.crew = { ...(s.crew ?? {}), hits: num(state?.hits), unconscious: !!state?.out };
  for (const [i, d] of Object.entries(state?.guns ?? {})) if (s.weapons?.[i]) Object.assign(s.weapons[i], d);
  return s;
}

/** A fighter to fight with: looks like its actor, but keeps what happens to itself. */
function copyFor(x, e, space) {
  const base = x.actor ?? e.actor, system = x.actor ? clone(base.system) : standInSystem(base, x.state), st = x.state, more = x.actor ? sum(crewConditionMods(base).map(m => m.value)) : 0;
  const out = x.actor ? pilotUnconscious(base) : !!system.crew.unconscious;
  system.crew = { ...(system.crew ?? {}), gunnery: num(gunneryFor(base)) + more, piloting: num(skillSource(base, 'piloting').rating) + more, actorId: '', unconscious: out };
  system.flight = { ...(system.flight ?? {}), inAtmosphere: !space, altitude: e.wing ? st?.alt ?? 5 : num(system.flight?.altitude) || 5 };
  system.conditions = e.wing ? { shutdown: !!st?.shut, outOfControl: !!st?.ooc } : { ...(system.conditions ?? {}) };
  system.heat = { ...(system.heat ?? {}), value: num(e.wing ? st?.heat ?? (x.actor ? base.system.heat?.value : 0) : system.heat?.value) };
  if (isShip(base) && !['jumpship', 'station'].includes(system.shipType)) system.flight.velocity = Math.max(1, num(system.flight.velocity));
  const flags = { 'mech-foundry': { ...clone(base.flags?.['mech-foundry'] ?? {}), air: { combat: game.combat?.id ?? '', q: 0, r: 0 }, aeroTurn: null, fired: null, psr: null, externalHeat: null } };
  delete flags['mech-foundry'].wing;
  return shadow(base, x.name, system, flags);
}
function shadow(base, name, system, flags, also = null) {
  const c = Object.create(base, {
    system: { value: system, writable: true }, flags: { value: flags, writable: true }, name: { value: name }, isOwner: { value: true }, getActiveTokens: { value: () => [] },
    update: { value: async (data) => { for (const [k, v] of Object.entries(data)) { const was = c.system.weapons; foundry.utils.setProperty(c, k, clone(v)); if (also && k === 'system.weapons') passOn(also.system.weapons, was, v); else if (also && /fired/.test(k)) foundry.utils.setProperty(also, k, clone(v)); } return c; } }
  });
  return c;
}
/** As it is now, to fire with whatever happens to it meanwhile. */
const asItIs = (c) => shadow(c, c.name, clone(c.system), clone(c.flags), c);

/* ---------------- Firing ---------------- */

/** Average damage of a weapon's shot. */
const punch = (w) => num(w.damage) * (num(w.clusterSize) > 0 ? num(w.clusterSize) * 0.6 : 1);
const canFight = (c) => isShip(c) ? !dead(c) && !crewOut(c) && !c.system.conditions.shutdown && num(c.system.crits?.fcs) < 3 : !dead(c) && !pilotUnconscious(c) && !c.system.conditions.shutdown && num(c.system.crits?.fcs) < 3;
const sinksOf = (sys) => num(sys.heatSinks?.count) * (sys.heatSinks?.type === 'double' ? 2 : 1);

/** Everything a fighter fires at another from there. Adds to `tally` { hits, shots, damage, crits }. */
async function openFire(a, x, target, { at, side, rear = false }, tally) {
  const sys = a.system, room = x.all || sys.conventional ? Infinity : sinksOf(sys) + 4 - num(sys.heat?.value) - 2 * num(sys.crits?.engine) - (stealthOn(a) ? STEALTH_HEAT : 0);
  const guns = sys.weapons.filter(w => aft(w) === rear && punch(w) > 0 && aeroRangeBracket(at, w).inRange && !weaponBlock(a, w)).sort((p, q) => punch(q) / (num(q.heat) + 1) - punch(p) / (num(p.heat) + 1));
  for (const w of guns) {
    if (num(w.heat) && x.heatUp + num(w.heat) > room) continue;
    const shot = await aeroShot(a, w, target, { range: at, side });
    x.heatUp += num(shot.heat);
    tally.shots++;
    if (!shot.hit) continue;
    tally.hits++;
    tally.damage += sum((shot.hitResult?.groups ?? []).map(g => g.damage));
    tally.crits += shot.hitResult?.critResults?.length ?? 0;
  }
}

/** One side's attacks on an entry: for tw-air-quick.mjs fightRound, in place of its damage groupings. */
async function shoot(target, attackers, mod, what, { lines, checked, firstMark, engaged, paces }) {
  const marks = [...target.list], told = [], names = [], all = { damage: 0, crits: 0 };
  if (!marks.length) return;
  let i = firstMark(marks.length), near = Infinity;
  for (const { e, list = e.list, extra = 0 } of attackers) {
    const tally = { hits: 0, shots: 0, damage: 0, crits: 0 }, apart = gap(e, target, paces.get(e) + paces.get(target));
    for (const x of list) {
      const a = what === 'Dogfight' ? x.gun : x.copy;
      if (!canFight(a)) continue;
      const t = marks[i++ % marks.length], still = !canFight(t.copy);
      engaged.add(e); engaged.add(target);
      near = Math.min(near, apart);
      if (dead(t.copy)) continue; // (the shots go through what is left of it)
      let at = apart, side = 'front';
      if (apart <= 6) {
        const flies = async (c) => await d2() + safeThrust(c.system) / 2 - num(c.system.crew.piloting) - (c.system.conditions.outOfControl ? 4 : 0);
        const lead = await flies(a) - await flies(t.copy) - mod - extra;
        if (still || lead >= 4) side = 'rear'; else if (lead >= 0) side = await d2() % 2 ? 'left' : 'right'; else if (lead < -5) at = MEDIUM;
      }
      await openFire(a, x, t.copy, { at, side }, tally);
      // It has a gun or two pointing that way.
      if (side === 'rear') { const back = what === 'Dogfight' ? t.gun : t.copy; if (canFight(back)) await openFire(back, t, x.copy, { at, side: 'front', rear: true }, { hits: 0, shots: 0, damage: 0, crits: 0 }); }
    }
    if (tally.shots) told.push(`${e.name} ${tally.hits} of ${tally.shots} hit`);
    all.damage += tally.damage; all.crits += tally.crits;
  }
  if (near < Infinity) for (const { e } of [...attackers, { e: target }]) if (engaged.has(e)) e.reach = reachName(near);
  for (const x of marks) if (dead(x.copy)) names.push(x.name);
  target.list = target.list.filter(x => !dead(x.copy));
  target.planes = target.list.length;
  if (all.crits || names.length) checked.add(target);
  if (told.length) lines.push({ text: `${what} — ${target.name}, ${reachName(near)}: ${told.join('; ')}. ${all.damage || 'No'} damage${names.length ? `, ${target.wing && target.real ? `shot down: ${names.join(', ')}` : names.length === 1 && !target.planes ? 'shot down' : `${names.length} shot down`}` : ''}.` });
}

/* ---------------- A round ---------------- */

const CRITS = { engine: 'engine', fcs: 'fire control', sensors: 'sensors', avionics: 'avionics', landingGear: 'landing gear', lifeSupport: 'life support' };
const damaged = (from, to) => Object.entries(CRITS).filter(([k]) => num(to.crits?.[k]) > num(from.crits?.[k])).map(([, v]) => v);
/** Is a fighter with this sheet fit only to go home: half its structure, heavy engine or fire control damage, a quarter of its armor (`less`: damage still to come off) or no gun left? */
export function crippled(sys, less = 0) {
  // A ship: half her structure, half her thrust, no fire control to speak of, or no weapon bay left.
  if (sys.movement && 'safeThrust' in sys.movement) return num(sys.structuralIntegrity?.value) * 2 <= num(sys.structuralIntegrity?.max) || (num(sys.movement.safeThrust) > 0 && shipThrust(sys) * 2 <= num(sys.movement.safeThrust)) || num(sys.crits?.fcs) >= 2 || !(sys.weapons ?? []).some(w => !w.destroyed && !isDefensive(w) && volleyOf(w).volleys > 0);
  return num(sys.structuralIntegrity?.value) * 2 <= num(sys.structuralIntegrity?.max) || num(sys.crits?.engine) >= 2 || num(sys.crits?.fcs) >= 2 || (armorOf(sys) - less) * 4 <= fullOf(sys)
    || !(sys.weapons ?? []).some(w => !aft(w) && punch(w) > 0 && !w.destroyed && !(String(w.ammoType ?? '').trim() && num(w.ammo) <= 0));
}
/** The crippled fighters of an entry, as its sheets or these rounds have them. */
export const cripples = (e) => e.list.filter(x => x.copy ? crippled(x.copy.system) : x.actor ? crippled(x.actor.system, num(x.took)) : !!x.state && crippled(standInSystem(e.actor, x.state)));

/** Get every fighter of these entries ready: a copy to fight with. */
export function prepare(entries, { space = false } = {}) {
  for (const e of entries) for (const x of e.list) {
    x.copy ??= copyFor(x, e, space);
    x.first ??= clone(x.copy.system);
    x.heatUp = 0;
    x.all = e.fire === 'all';
    Object.assign(x.copy.flags['mech-foundry'], { fired: null, psr: null, shipTurn: null, capitalScale: null });
  }
}

/** The Control Rolls a fighter owes; returns what came of it, or ''. */
export async function control(x) {
  const c = x.copy;
  if (dead(c) || !pendingPSR(c)) return '';
  const was = !!c.system.conditions.outOfControl, r = await rollPendingControl(c, { quiet: true });
  return dead(c) ? 'crashes' : r?.failed && !was ? 'out of control' : '';
}

/**
 * Fight one round (see tw-air-quick.mjs fightRound, whose order it keeps). Changes the entries passed: `list`, `planes`,
 * `through`, `seen` (rounds they have been at it), `left` (names that broke off), and the copies. `single`: a round of an encounter,
 * whose Heat and End Phases see to the heat and control of fighters that fly on their own.
 */
export async function fightDetailed(entries, { space = false, single = false, breakOff = false } = {}) {
  const { fightRound, firstMark } = await import("./tw-air-quick.mjs"), engaged = new Set();
  endRecording(); // (what happens to the copies isn't to be undone; what is written later is)
  prepare(entries, { space });
  const all = entries.map(e => [e, [...e.list]]);
  for (const [e, list] of all) for (const x of list) {
    const f = x.copy.system.flight, top = e.job === 'support' ? 3 : 5;
    if (!space && canFight(x.copy) && !x.copy.system.conditions.outOfControl && f.altitude < top) f.altitude = Math.min(top, f.altitude + Math.max(1, Math.floor(safeThrust(x.copy.system) / 2)));
    x.gun = asItIs(x.copy);
    x.start = clone({ crits: x.copy.system.crits });
  }
  const paces = new Map(entries.map(e => [e, pace(e)]));
  // Those sent at a ship fly like an attack run until they are there; ships fight after that (tw-fleet.mjs).
  const jets = entries.filter(e => !isShip(e.actor)), strikers = jets.filter(e => e.job === 'strike');
  for (const e of strikers) e.job = 'support';
  const { lines } = await fightRound(jets, { shoot: (t, a, m, w, ctx) => shoot(t, a, m, w, { ...ctx, firstMark, engaged, paces }) });
  for (const e of strikers) { e.job = 'strike'; e.through = false; }
  if (jets.length < entries.length) await (await import("./tw-fleet.mjs")).fightShips(entries, lines, { gap: (e, t) => gap(e, t, paces.get(e) + paces.get(t)), reachName, snapshot: asItIs, openFire, engaged });
  for (const [e, list] of all) {
    const news = new Map(), add = (what, x) => news.set(what, [...(news.get(what) ?? []), x.name]);
    for (const x of list) {
      const c = x.copy;
      if (dead(c)) { if (e.list.includes(x)) add('shot down', x); continue; }
      const what = await control(x);
      if (what) add(what, x);
      if (dead(c)) continue;
      if (!single || e.wing) {
        const made = num(c.system.heat.value) + x.heatUp + 2 * num(c.system.crits?.engine) + (stealthOn(c) ? STEALTH_HEAT : 0);
        if (x.heatUp || num(c.system.heat.value)) await resolveAeroHeat(c, { weapons: x.heatUp, engine: 2 * num(c.system.crits?.engine), external: 0, stealth: stealthOn(c) ? STEALTH_HEAT : 0, sinks: sinksOf(c.system) }, { quiet: true });
        if (dead(c)) { add('blows up', x); continue; }
        x.spare = Math.max(0, sinksOf(c.system) - (made - num(c.system.heat.value))); // (what its sinks could still take)
        if (c.system.conditions.shutdown) add('shut down', x);
        await regainControl(c, { quiet: true });
      }
      for (const k of damaged(x.start, c.system)) add(`${k} hit`, x);
      const why = isShip(c) ? crewOut(c) ? 'drifts, her crew out of action' : breakOff && crippled(c.system) ? 'breaks off' : '' : !(e.wing || !single) || !engaged.has(e) ? '' : pilotUnconscious(c) ? 'drifts off, pilot unconscious' : breakOff && crippled(c.system) ? 'breaks off' : '';
      if (why) { add(why, x); (e.gone ??= []).push(x); }
    }
    e.list = e.list.filter(x => !dead(x.copy) && !(e.gone ?? []).includes(x));
    e.planes = e.list.length;
    if (!e.planes) e.through = false;
    e.seen = engaged.has(e) ? num(e.seen) + 1 : 0;
    if (!e.seen) e.reach = '';
    if (news.size) lines.push({ text: `${e.name}: ${[...news].map(([what, who]) => !e.wing ? what : e.real ? `${what}: ${who.join(', ')}` : `${who.length} ${what}`).join('; ')}.` });
  }
  return { lines };
}

/* ---------------- Afterwards ---------------- */

/** "Viper 1 (−23 armor, −2 structure, engine)", or '' for one that is as it was. */
export function harm(x) {
  if (!x.copy) return '';
  const a = x.first, b = x.copy.system, bits = [armorOf(a) - armorOf(b), num(a.structuralIntegrity.value) - num(b.structuralIntegrity.value)];
  const text = [bits[0] > 0 && `−${bits[0]} armor`, bits[1] > 0 && `−${bits[1]} structure`, ...damaged(a, b), num(b.crew.hits) > num(a.crew.hits) && (isShip(x.actor) ? 'crew hurt' : 'pilot hurt')].filter(Boolean);
  return text.length ? `${x.name} (${text.join(', ')})` : '';
}

/** Write what happened to a copy on the fighter's sheet. `alone`: it flies on its own; `single`: its heat waits for the Heat Phase. */
export async function writeBack(x, { alone = false, single = false } = {}, more = {}) {
  if (isShip(x.actor)) {
    const s = x.copy.system;
    return writeDoc(x.actor, { 'system.armor': clone(s.armor), 'system.structuralIntegrity': clone(s.structuralIntegrity), 'system.crits': clone(s.crits ?? {}), 'system.weapons': clone(s.weapons ?? []), 'system.kfDrive': clone(s.kfDrive ?? {}), 'system.crew': { ...clone(x.actor.system.crew ?? {}), hits: num(s.crew.hits) }, 'system.conditions': clone(s.conditions), ...more });
  }
  const s = x.copy.system, sys = x.actor.system, linked = linkedCrew(x.actor), hurt = num(s.crew.hits) - num(x.first.crew.hits), key = currentTurnKey();
  const data = { 'system.armor': clone(s.armor), 'system.structuralIntegrity': clone(s.structuralIntegrity), 'system.crits': clone(s.crits ?? {}), 'system.weapons': clone(s.weapons ?? []) };
  if (!linked) data['system.crew'] = { ...clone(sys.crew ?? {}), hits: num(s.crew.hits), unconscious: !!s.crew.unconscious, ...(s.crew.unconsciousKey !== undefined ? { unconsciousKey: s.crew.unconsciousKey } : {}) };
  if (alone) {
    data['system.conditions'] = clone(s.conditions);
    data['system.flight.altitude'] = num(s.flight.altitude);
    const fired = x.copy.flags['mech-foundry'].fired;
    if (!single) data['system.heat.value'] = num(s.heat.value);
    else if (key && fired?.list?.length) data['flags.mech-foundry.fired'] = clone(fired);
  }
  const ok = await writeDoc(x.actor, { ...data, ...more });
  if (linked) for (let i = 0; i < hurt; i++) await applyCrewDamage(linked, CREW_DAMAGE.pilotHit);
  return ok;
}

/** Fire from the ground at a squadron, hit by hit: `list` of { name, groups }, one fighter each. Changes the entry; returns what to tell. */
export async function flakOn(e, list, { space = false, firstMark }) {
  prepare([e], { space });
  const marks = [...e.list], first = firstMark(marks.length), notes = [];
  for (const [i, by] of list.entries()) {
    const x = marks[(first + i) % marks.length];
    if (dead(x.copy)) continue;
    await resolveAeroAttack(x.copy, 'front', by.groups ?? [by.damage], []);
  }
  for (const x of marks) {
    const fell = await control(x), what = harm(x);
    if (what) notes.push(`${what}${dead(x.copy) ? fell === 'crashes' ? ': crashes' : ': shot down' : fell ? `: ${fell}` : ''}.`);
  }
  e.list = marks.filter(x => !dead(x.copy));
  e.planes = e.list.length;
  return { notes, marks };
}

/** What is wrong with a fighter, to mark it: [{ key, label, icon, bad }]. `s`: { sys, ooc, shut, out }. */
export function marksOf({ sys, ooc = false, shut = false, out = false }) {
  if (num(sys.structuralIntegrity?.value) <= 0) return [];
  return [out && { key: 'out', label: 'pilot unconscious', icon: 'fa-user-slash', bad: true }, ooc && { key: 'ooc', label: 'out of control', icon: 'fa-arrows-spin', bad: true }, shut && { key: 'shut', label: 'shut down', icon: 'fa-power-off', bad: true },
    crippled(sys) && { key: 'crippled', label: 'crippled', icon: 'fa-triangle-exclamation' }].filter(Boolean);
}
/** The marks of a fighter by its own sheet; in a squadron `state` knows if it is out of control. */
export const actorMarks = (actor, state = null) => marksOf({ sys: actor.system, out: pilotUnconscious(actor), ooc: state ? state.ooc : !!actor.system.conditions?.outOfControl, shut: state ? state.shut : !!actor.system.conditions?.shutdown });
/** A squadron's fighters that have no sheet of their own, one by one: [{ name, pct (armor), heat, check (its Destroy Check now), marks }]. */
export const standIns = (e) => e.list.map((x, i) => {
  const sys = standInSystem(e.actor, x.state);
  return { name: `#${i + 1}`, pct: Math.round(armorOf(sys) / Math.max(1, fullOf(sys)) * 100), heat: num(x.state?.heat), check: Math.max(2, num(x.card.check) - num(x.worn)), marks: marksOf({ sys, ooc: x.state?.ooc, shut: x.state?.shut, out: x.state?.out }) };
});
/** Those of an entry's fighters, counted: [{ key, label, icon, bad, n }]. */
export function entryMarks(e) {
  const all = new Map();
  for (const x of e.list) for (const m of x.actor ? actorMarks(x.actor, e.wing ? x.state ?? {} : null) : marksOf({ sys: standInSystem(e.actor, x.state), out: x.state?.out, ooc: x.state?.ooc, shut: x.state?.shut })) all.set(m.key, { ...m, n: num(all.get(m.key)?.n) + 1 });
  return [...all.values()];
}

/** What the board says of an entry in this kind of battle. */
export function detailLine(e) {
  const span = (v) => { const a = Math.min(...v), b = Math.max(...v); return a === b ? `${a}` : `${a}–${b}`; }, all = e.list.map(x => ({ base: x.actor ?? e.actor, sys: x.actor ? x.actor.system : standInSystem(e.actor, x.state) }));
  if (!all.length) return '';
  return `Gunnery ${span(all.map(x => num(gunneryFor(x.base))))} · Safe Thrust ${span(all.map(x => safeThrust(x.sys)))} · armor ${span(all.map(x => Math.round(armorOf(x.sys) / Math.max(1, fullOf(x.sys)) * 100)))}%${e.reach ? ` · ${e.reach}` : ''}`;
}
