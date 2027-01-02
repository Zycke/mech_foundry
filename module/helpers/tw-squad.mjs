/**
 * Squadrons on the air and space maps: several fighters that fly, fire and are shot at as one (Strategic Operations pp. 26-32).
 *
 * The book turns their armor into a few capital points each. Here (house rule) every fighter keeps its own sheet: armor, systems, heat, ammunition,
 * fuel and pilot stay its own, and it can leave and fly on by itself at any time.
 * - One turn, one move, by the slowest: the lowest Safe Thrust, structure and fuel among them. Gunnery is the average, rounded down.
 * - One attack roll for each kind of weapon; the Cluster Hits Table says how many of them hit, and each that hits finds its own place.
 *   Nose and wing weapons reach everything ahead, the others everything astern. Ground fire at a squadron is 1 easier.
 * - Hits on it are shared out at random, each to another fighter while there are enough.
 * - Who is out of control, shut down or whose pilot is out falls out of it.
 *
 * In the fighter's `air` flag (tw-air.mjs): `sq` { id, name, n (its place; the first who is fit leads) }.
 */
import { animateAir } from "./tw-animate.mjs";
import { rolled } from "./dice.mjs";
import { beginRecording, endRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { airDistance, airShot, airState, airUnits, altitudeOf, hasFlown, missileUnits, sameMap } from "./tw-air.mjs";
import { aeroAngleMod, aeroAttackMods, aeroFireBlock, aeroRangeBracket, aeroSinks, aeroTurnState, aeroWeaponMods, burnFuel, fuelHeld, safeThrust, tracksFuel } from "./tw-aero.mjs";
import { aeroShot, clusterHits, firedThisTurn, gunneryFor, heatToHitMod, hitChance, resolveDamageAgainst, sharedMods, squadShot, unitWeapons, weaponBlock } from "./tw-combat.mjs";
import { pilotUnconscious } from "./tw-movement.mjs";
import { arcCheck } from "./tw-facing.mjs";
import { roundLabel, summaryContext, volleyCard, volleySummary, withSummary } from "./tw-cards.mjs";
import { rockUnits } from "./tw-rocks.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
/** As many as fly in one; as far as one may be from it to join. */
export const MOST = 6, NEAR = 6;
/** Can it keep its place? */
const fit = (a) => !unitDestroyed(a) && !a.system.conditions?.outOfControl && !a.system.conditions?.shutdown && !pilotUnconscious(a);

/** The fighters that fly with this one, the leader first, itself too; [] when it flies by itself. */
export function squadOf(actor) {
  const id = airState(actor)?.sq?.id;
  if (!id) return [];
  const list = airUnits().filter(u => u.state?.sq?.id === id && fit(u.actor)).sort((a, b) => num(a.state.sq.n) - num(b.state.sq.n)).map(u => u.actor);
  return list.length > 1 && list.some(a => a.uuid === actor.uuid) ? list : [];
}
/** Whoever does the flying for it: the leader of its squadron, or itself. */
export const leadOf = (actor) => squadOf(actor)[0] ?? actor;
/** Does it fly along with another? */
export const follows = (actor) => { const l = squadOf(actor)[0]; return !!l && l.uuid !== actor.uuid; };
/** Of a list of craft { actor, state }: without those that fly along with another. */
export function leadsOf(units) {
  const first = new Map();
  for (const u of units) { const sq = u.state?.sq; if (sq?.id && fit(u.actor) && (!first.has(sq.id) || num(sq.n) < num(first.get(sq.id).state.sq.n))) first.set(sq.id, u); }
  return units.filter(u => { const sq = u.state?.sq; return !sq?.id || !fit(u.actor) || first.get(sq.id) === u; });
}
/** What to call it on the map: the squadron and how many they are, or `name`. */
export function squadName(actor, name = actor?.name) { const l = squadOf(actor); return l.length ? `${airState(actor).sq.name} (${l.length})` : name; }
/** What the slowest of them allows: { safe, si, fuel (null: none of them tracks it) }. */
export function limitsOf(actor) {
  const l = squadOf(actor), all = l.length ? l : [actor], tanks = all.filter(a => tracksFuel(a.system)).map(a => fuelHeld(a.system));
  return { safe: Math.min(...all.map(a => safeThrust(a.system))), si: Math.min(...all.map(a => num(a.system.structuralIntegrity?.value))), fuel: tanks.length ? Math.min(...tanks) : null };
}
/** The average of a squadron's Gunnery, rounded down. */
export const squadGunnery = (actor) => { const l = squadOf(actor); return l.length ? Math.floor(l.reduce((t, a) => t + num(gunneryFor(a)), 0) / l.length) : gunneryFor(actor); };

/* ---------------- On whose client ---------------- */

const errands = {};
/** What is done to a whole squadron: here when this user may write all of it, else on the GM's client. `of`: whom it takes; the user has to own the first. */
export async function errand(op, of, args, fn) {
  errands[op] ??= fn;
  if (game.user.isGM || of.every(a => a.isOwner)) return fn(of, args);
  return relayRequest("airSquad", { op, of: of.map(a => a.uuid), args });
}
/** (So that the GM's client knows it too.) */
export const runsErrand = (op, fn) => { errands[op] = fn; };
registerRelayHandler("airSquad", async ({ op, of, args } = {}, userId) => {
  const user = game.users.get(userId), list = (Array.isArray(of) ? of : []).slice(0, MOST + 1).map(u => globalThis.fromUuidSync?.(String(u))).filter(a => a && airState(a)), side = (a) => (airUnits().find(u => u.actor.uuid === a.uuid)?.side ?? 0) < 0;
  if (!user || !Object.hasOwn(errands, op) || !list.length || !list[0].testUserPermission(user, "OWNER") || list.some(a => side(a) !== side(list[0]))) throw new Error("Not your squadron.");
  await errands[op](list, args ?? {});
});

/* ---------------- Together and apart ---------------- */

/** May these fly as one? '' or why not. `loose`: from up to NEAR hexes off, as they form up. */
export function squadBlock(actors, { loose = false } = {}) {
  const units = airUnits(), list = actors.map(a => units.find(u => u.actor.uuid === a.uuid)), head = list[0]?.state;
  if (list.length < 2) return "It takes two.";
  if (list.length > MOST) return `${MOST} at most in a squadron.`;
  if (list.some(u => !u?.state)) return "They all have to be on the map.";
  const odd = list.find(u => u.actor.type !== "aerospace_fighter" || !fit(u.actor) || u.state.docked || u.state.refuel);
  if (odd) return `${odd.name} ${odd.actor.type !== "aerospace_fighter" ? "is no fighter" : odd.state.refuel ? "is taking on fuel" : "can't keep its place"}.`;
  if (list.some(u => (u.side < 0) !== (list[0].side < 0))) return "They are on different sides.";
  if (list.some(u => !sameMap(u.actor, list[0].actor))) return "They aren't on the same map.";
  if (!game.combat?.started || list.every(u => u.state.entering)) return "";
  const far = list.find(u => airDistance(u.state, head) > (loose ? NEAR : 0) || (!loose && Math.abs(altitudeOf(u.actor) - altitudeOf(list[0].actor)) > 0));
  if (far) return loose ? `${far.name} is more than ${NEAR} hexes away.` : `${far.name} isn't in the same hex.`;
  return list.some(u => hasFlown(u.actor) !== hasFlown(list[0].actor)) ? "Some of them have flown this turn and some haven't." : "";
}
/** Where the leader is and how it flies, for one that flies along. */
const placeOf = (lead) => { const f = lead.system.flight ?? {}; return { "system.flight.velocity": num(f.velocity), "system.flight.altitude": num(f.altitude), "system.flight.inAtmosphere": !!f.inAtmosphere }; };
const own = (m) => { const s = airState(m) ?? {}; return { from: s.from ?? "", worn: num(s.worn), spent: num(s.spent), seen: num(s.seen) }; };
/** They fly as one from now on. The first leads; the others take their places by it. Returns the squadron's id, or null. */
export async function formSquad(actors, { name = "", id = "", loose = false } = {}) {
  const why = squadBlock(actors, { loose });
  if (why) { ui.notifications.warn(why); return null; }
  const lead = actors[0], sq = { id: id || foundry.utils.randomID(), name: (name || airState(lead).sq?.name || `${lead.name}'s squadron`).trim().slice(0, 60) };
  for (const [n, a] of actors.entries()) await writeDoc(a, n ? { "flags.mech-foundry.air": { ...airState(lead), ...own(a), sq: { ...sq, n } }, ...placeOf(lead) } : { "flags.mech-foundry.air": { ...airState(a), sq: { ...sq, n } } });
  await oneInitiative(actors);
  return sq.id;
}
/** They have one turn, so one initiative: the leader's. */
async function oneInitiative(actors) {
  if (!game.user.isGM) { await relayRequest("airSquadTurn", { uuids: actors.map(a => a.uuid) }); return; }
  const list = [...(game.combat?.combatants ?? [])], of = (a) => list.find(c => c.actor?.uuid === a.uuid), first = of(actors[0]), due = actors.slice(1).map(of).filter(c => c && c.initiative !== first?.initiative);
  if (Number.isFinite(first?.initiative) && due.length) await game.combat.updateEmbeddedDocuments("Combatant", due.map(c => ({ _id: c.id, initiative: first.initiative, flags: { "mech-foundry": { rfl: num(first.flags?.["mech-foundry"]?.rfl) } } })));
}
registerRelayHandler("airSquadTurn", async ({ uuids } = {}, userId) => {
  const user = game.users.get(userId), list = (uuids ?? []).slice(0, MOST).map(u => globalThis.fromUuidSync?.(u)).filter(Boolean);
  if (!user || list.length < 2 || !list[0].testUserPermission(user, "OWNER") || list.some(a => !airState(a)?.sq?.id || airState(a).sq.id !== airState(list[0]).sq.id)) throw new Error("Not your squadron.");
  await oneInitiative(list);
});
/** It flies by itself from now on. */
export const leaveSquad = (actor) => { const s = airState(actor); return s ? writeDoc(actor, { "flags.mech-foundry.air": { ...s, sq: null, order: null } }) : null; };
/** Everybody by themselves. They keep the order they had. */
export const splitSquad = (actor) => errand("split", squadOf(actor), {}, splitNow);
async function splitNow([actor]) { for (const a of squadOf(actor)) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), sq: null } }); }
/** Squadrons this one could join: [{ id, name, lead, n, why }]. */
export function squadsNear(actor) {
  const units = airUnits(), me = units.find(u => u.actor.uuid === actor?.uuid);
  if (!me?.state || actor.type !== "aerospace_fighter" || squadOf(actor).length) return [];
  return leadsOf(units).filter(u => u.state && u.actor !== me.actor && (u.side < 0) === (me.side < 0) && squadOf(u.actor).length).map(u => { const l = squadOf(u.actor); return { id: u.state.sq.id, name: u.state.sq.name, lead: u.actor, n: l.length, why: squadBlock([...l, actor], { loose: true }) }; });
}
/** Take a place in a squadron near by. */
export const joinSquad = (actor, lead) => errand("join", [actor, lead, ...squadOf(lead).slice(1)], {}, joinNow);
async function joinNow([actor, lead]) { const l = squadOf(lead); return l.length ? formSquad([...l, actor], { id: airState(lead).sq.id, name: airState(lead).sq.name, loose: true }) : formSquad([lead, actor], { loose: true }); }

/** The leader has flown: the others with it, for the same thrust. Who can't keep up has fallen out. */
export async function keepFormation(lead, thrust = 0) { return leadOf(lead) === lead && airState(lead)?.sq?.id ? errand("follow", [lead, ...squadOf(lead).slice(1)], { thrust: num(thrust) }, followNow) : null; }
async function followNow([lead], { thrust }) {
  const s = airState(lead), id = s?.sq?.id, key = currentTurnKey();
  if (!id || leadOf(lead) !== lead) return;
  for (const u of airUnits()) if (u.state?.sq?.id === id && !u.lost && !fit(u.actor)) await writeDoc(u.actor, { "flags.mech-foundry.air": { ...u.state, sq: null, order: null } });
  for (const m of squadOf(lead).slice(1)) {
    const fuel = burnFuel(m, thrust);
    await writeDoc(m, { "flags.mech-foundry.air": { ...s, ...own(m), sq: airState(m).sq }, ...placeOf(lead), "system.flight.thrustSpent": thrust, ...(fuel?.update ?? {}), ...(key ? { "flags.mech-foundry.aeroTurn": { ...aeroTurnState(m), thrust, evading: !!aeroTurnState(lead).evading, burned: fuel?.burned ?? 0, key } } : {}) });
  }
}

/* ---------------- Fire ---------------- */

const missileOrRock = (uuid) => [...missileUnits(), ...rockUnits()].find(u => u.actor.uuid === uuid)?.actor ?? null;
const isAft = (w) => /aft|rear/i.test(w.location ?? "");
/** Average damage of a shot. */
export const punch = (w) => num(w.damage) * (num(w.clusterSize) > 0 ? num(w.clusterSize) * 0.6 : 1);
/** Does a weapon bear? In a squadron everything in the nose and wings reaches all that is ahead. */
const bears = (lead, w, shot) => (isAft(w) ? [w.location] : ["Nose", "Left Wing", "Right Wing"]).some(location => arcCheck({ actor: lead, weapon: { ...w, location }, from: shot.from.center, facing: shot.facing, to: shot.to.bears ?? shot.to.center }).ok);
/**
 * A squadron's weapons by kind: [{ key, name, aft, rows: [{ m, w }], n, all, tn, heat (of one), damage (of one), why }], and what they share.
 * `n`: those that can fire now, `all`: those they have.
 */
export function squadGuns(lead, target) {
  const shot = target ? airShot(lead, target) : null, list = squadOf(lead), kinds = new Map(), angle = shot ? aeroAngleMod(target, shot.side) : null;
  const auto = target ? [...sharedMods(lead, target), ...aeroAttackMods(lead, target)] : [], heat = Math.max(0, ...list.map(a => num(heatToHitMod(a)))), gunnery = squadGunnery(lead);
  for (const m of list) for (const w of unitWeapons(m)) {
    if (punch(w) <= 0) continue;
    const key = `${isAft(w) ? "aft" : "front"}|${String(w.name ?? "Weapon").trim().toLowerCase()}`, rb = shot ? aeroRangeBracket(shot.range, w) : null;
    const k = kinds.get(key) ?? { key, name: w.name || "Weapon", aft: isAft(w), rows: [], all: 0, heat: num(w.heat), damage: punch(w), why: !shot ? "" : shot.why || (!rb.inRange ? "out of range" : !bears(lead, w, shot) ? "out of its arc" : ""), tn: shot ? gunnery + heat + rb.mod + num(angle?.value) + [...auto, ...aeroWeaponMods(w, target)].reduce((t, x) => t + num(x.value), 0) : null };
    k.all++;
    if (!w.destroyed && !aeroFireBlock(m) && !weaponBlock(m, w)) k.rows.push({ m, w });
    kinds.set(key, k);
  }
  const out = [...kinds.values()].map(k => ({ ...k, n: k.rows.length, why: k.why || (!k.rows.length ? "can't fire" : k.tn > 12 ? "can't hit" : "") }));
  return { shot, kinds: out.sort((a, b) => a.aft - b.aft || b.damage - a.damage), auto, heat, gunnery, angle };
}
/** The heat each of them would have after firing these kinds: [{ m, now, more, sinks, after }]. */
export function squadHeat(lead, kinds) {
  return squadOf(lead).map(m => { const now = num(m.system.heat?.value) + Object.values(firedThisTurn(m)).reduce((t, h) => t + num(h), 0), more = kinds.flatMap(k => k.rows).filter(r => r.m === m).reduce((t, r) => t + num(r.w.heat), 0), sinks = aeroSinks(m.system); return { m, now, more, sinks, after: Math.max(0, now + more - sinks) }; });
}
/** The kinds worth firing that none of them overheats with: a set of keys. */
export function bestKinds(lead, kinds) {
  const on = [], worth = (k) => k.n * k.damage * hitChance(k.tn) / (k.heat + 1);
  for (const k of kinds.filter(x => !x.why).sort((a, b) => worth(b) - worth(a))) if (!k.heat || squadHeat(lead, [...on, k]).every(h => h.now + h.more <= h.sinks || !k.rows.some(r => r.m === h.m))) on.push(k);
  return new Set(on.map(k => k.key));
}
/** Several fragments of damage told as one. */
function together(frags, name, mark = false) {
  const list = frags.filter(Boolean), at = (f, x) => mark ? `${f.targetName}: ${x}` : x;
  if (!list.length) return null;
  return {
    ...list[0], targetName: name, groups: list.flatMap(f => (f.groups ?? []).map(g => ({ ...g, facingLabel: at(f, g.facingLabel) }))), critResults: list.flatMap(f => (f.critResults ?? []).map(c => ({ ...c, facingLabel: at(f, c.facingLabel) }))),
    warriorLines: list.flatMap(f => (f.warriorLines ?? []).map(l => mark && typeof l === "string" ? at(f, l) : l)), psrReasons: list.flatMap(f => f.psrReasons ?? []), locChanges: list.flatMap(f => (f.locChanges ?? []).map(c => ({ ...c, code: at(f, c.code) }))), armorTotals: [], applied: list.every(f => f.applied !== false)
  };
}
/** The squadron fires these kinds of weapon at one target. Returns the shots, a line for each kind. */
export async function fireSquad(lead, target, keys) { return errand("fire", squadOf(lead), { target: target.uuid, keys: [...keys] }, fireNow); }
async function fireNow([lead], { target: at0, keys: list }) {
  const target = missileOrRock(at0) ?? globalThis.fromUuidSync?.(String(at0)), keys = new Set(list);
  if (!target || !squadOf(lead).length || leadOf(lead) !== lead) return [];
  const { shot, kinds, auto, heat, gunnery } = squadGuns(lead, target), pick = kinds.filter(k => keys.has(k.key) && !k.why), rolls = [], shots = [], fired = [], name = squadName(lead), at = squadOf(target).length ? squadName(target) : target.name;
  if (!shot || shot.why || !pick.length) { ui.notifications.warn(shot?.why || "None of those weapons can fire at it."); return []; }
  const o = { mode: "aero", auto, gunnery, heat, range: shot.range, direction: shot.side, terrain: {}, other: 0, modes: {}, ew: {} };
  let recorded = {};
  beginRecording();
  try {
    for (const k of pick) {
      const given = await rolled("2d6"), rows = [...k.rows], made = [];
      rolls.push(given);
      // One attack roll; the table says how many of them it is good for.
      let good = 1, count = null;
      for (const [i, { m, w }] of rows.entries()) {
        const one = await squadShot(m, w, target, { ...o, given, plain: i > 0, astray: i >= good }, rolls);
        made.push(one); fired.push({ weapon: w, shot: one });
        if (!i && one.hit && rows.length > 1) { count = await rolled("2d6"); rolls.push(count); good = clusterHits(rows.length, count.total); }
      }
      const hits = made.filter(s => s.hit), frags = hits.map(s => s.hitResult).filter(Boolean);
      shots.push({ ...made[0], weaponName: rows.length > 1 ? `${rows.length}× ${k.name}` : k.name, location: k.aft ? "aft" : "", targetName: at, damage: k.damage, heat: made.reduce((t, s) => t + num(s.heat), 0), ammoLine: null, ammoLeft: null,
        hitResult: frags.length ? { ...together(frags, at), cluster: false, clusterInfo: null, total: frags.reduce((t, f) => t + num(f.total), 0) } : null,
        notes: [...(count ? [`${hits.length} of ${rows.length} hit (rolled ${count.total}).`] : []), ...new Set(made.flatMap(s => s.notes ?? []))] });
    }
  } finally { recorded = endRecording(); }
  await postVolley(lead, target, shots, { title: "Squadron attack", icon: "fa-jet-fighter", name, at, shot, rolls, recorded, fired });
  return shots;
}
/** One fighter fires these weapons at another, as its Fire window would without asking. Returns the shots. */
export async function fireLone(actor, target, ids) {
  const shot = airShot(actor, target), rolls = [], shots = [], fired = [], at = squadOf(target).length ? squadName(target) : target.name;
  if (!shot || shot.why) return shots;
  let recorded = {};
  beginRecording();
  try { for (const id of ids) { const w = unitWeapons(actor).find(x => x.id === id); if (w && !weaponBlock(actor, w)) { shots.push({ ...await aeroShot(actor, w, target, { range: shot.range, side: shot.side, rolls }), targetName: at }); fired.push({ weapon: w, shot: shots.at(-1) }); } } } finally { recorded = endRecording(); }
  if (shots.length) await postVolley(actor, target, shots, { title: shots.length > 1 ? "Weapons Fire" : `${shots[0].weaponName} Attack`, icon: "fa-crosshairs", name: actor.name, at, shot, rolls, recorded, fired });
  return shots;
}
async function postVolley(actor, target, shots, { title, icon, name, at, shot, rolls, recorded, fired = [] }) {
  await animateAir(actor, target, fired);
  const card = volleyCard({
    title, icon, attackerName: name, targetName: at, round: roundLabel(), baseMods: shots[0].baseMods, shots, heat: null,
    ctxLine: [`Range ${shot.range}`, { front: "Nose", left: "Left side", right: "Right side", rear: "Aft" }[shot.side]].filter(Boolean).join(" · "), alerts: downed(target, shots)
  });
  await ChatMessage.create({
    flags: { "mech-foundry": withSummary(recorded, volleySummary(card, { ...summaryContext(), kind: "fire", attacker: actor, target })) }, speaker: ChatMessage.getSpeaker({ actor }), flavor: card.title,
    content: await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-volley.hbs", card), rolls
  });
}
const downed = (target, shots) => shots.some(s => s.hitResult?.downed?.length) ? [{ tag: "LOST", text: `${[...new Set(shots.flatMap(s => s.hitResult?.downed ?? []))].join(", ")} shot down`, red: true }] : [];

/** Hits on a squadron: each to another fighter, at random, while there are enough. In place of resolveDamageAgainst for one of them. */
export async function hitSquad(target, direction, groups, rolls, options = {}) {
  const list = squadOf(target), name = squadName(target), frags = [], shares = new Map(), struck = new Set();
  for (const g of groups) {
    const fresh = list.filter(a => !struck.has(a)), from = fresh.length ? fresh : list, r = from.length > 1 ? await rolled(`1d${from.length}`) : null, a = from[((r?.total ?? 1) - 1) % from.length];
    if (!fresh.length) struck.clear();
    struck.add(a);
    shares.set(a, [...(shares.get(a) ?? []), g]);
  }
  for (const [a, mine] of shares) frags.push(await resolveDamageAgainst(a, direction, mine, rolls, a.name, { ...options, air: { ...(options.air ?? {}), alone: true } }));
  const all = together(frags.map((f, i) => ({ ...f, targetName: [...shares.keys()][i].name })), name, true), gone = [...shares.keys()].filter((_a, n) => frags[n]?.destroyed).map(a => a.name);
  return { ...all, targetId: target.uuid, destroyed: gone.length === list.length, downed: gone, critResults: all?.critResults ?? [] };
}

/* ---------------- Out of a ship ---------------- */

/** How far apart a unit's fighters go into squadrons of MOST at most: [[…], …]. */
export const inSixes = (list) => Array.from({ length: Math.ceil(list.length / MOST) }, (_, i) => list.slice(i * MOST, (i + 1) * MOST));
/** Launch these together: as many as the doors let out without risk, in a squadron; the rest follow and join it. Returns those that are out. */
export async function launchSquad(ship, actors, { name = "", order = null } = {}) {
  const { launchFrom, launchState } = await import("./tw-space.mjs"), out = [], st = launchState(ship);
  if (st.why) { ui.notifications.warn(st.why); return out; }
  // Part of it is out already?
  const ready = actors.slice(0, launchState(ship).free), flying = airUnits().filter(u => u.state?.sq && u.state.sq.unit === name && name && !u.lost);
  if (!ready.length) { ui.notifications.warn("Her doors let no more out this turn without risk. Launch them one by one, or next turn."); return out; }
  for (const a of ready) if (await launchFrom(ship, a) && airState(a)) out.push(a);
  const lead = flying.length ? leadOf(flying[0].actor) : null, room = lead ? MOST - Math.max(1, squadOf(lead).length) : 0;
  if (lead && room > 0 && !squadBlock([...(squadOf(lead).length ? squadOf(lead) : [lead]), ...out.slice(0, room)], { loose: true })) await formSquad([...(squadOf(lead).length ? squadOf(lead) : [lead]), ...out.slice(0, room)], { id: airState(lead).sq.id, name: airState(lead).sq.name, loose: true });
  else if (out.length > 1) await formSquad(out, { name });
  // Too far from the others: they fly after them.
  if (lead && !out.some(a => airState(a)?.sq?.id === airState(lead).sq?.id)) for (const a of out.filter(x => leadOf(x) === x)) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), order: { kind: "join", to: lead.uuid } } });
  else if (order) for (const a of out) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), order } });
  for (const a of out) if (name) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), sq: { ...(airState(a).sq ?? { id: "", name, n: 0 }), unit: name } } });
  return out;
}

for (const [op, fn] of [["split", splitNow], ["join", joinNow], ["follow", followNow], ["fire", fireNow]]) runsErrand(op, fn);
