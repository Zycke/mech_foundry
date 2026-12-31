/**
 * The air map: fighters and small craft on hexes of 500 m around the battle map
 * (Total Warfare's low-altitude map, pp. 75-93; details from MegaMek's MoveStep,
 * ManeuverType and IAero). Only the numbers and the state: the window is
 * apps/air-map.mjs, rolls and writes that need the dice are at the end.
 *
 * - A fighter flies as many hexes as its velocity, every turn. Thrust: 1 for a
 *   point of velocity up or down, 2 to climb an altitude, 2 to evade, the special
 *   maneuver's own; diving is free. At most Maximum Thrust.
 * - Turning (a hexside at a time, never twice in a hex, nor in the first): in an
 *   atmosphere free after flying straight for a while, else half the velocity in
 *   thrust. In space each turn costs thrust by the velocity, wherever it is made.
 * - Control Rolls: tw-aero-flight.mjs aeroManeuver. One failed in an atmosphere
 *   costs 1D6 altitudes; at 0 it has crashed. Out of control it flies at random.
 * - In an atmosphere velocity halves (rounded down) in the End Phase.
 * - In space (tw-space.mjs) ships fly too. Velocity changes before or after the flight, but not after it and then before the next one;
 *   DropShips and small craft turn two hexsides in a hex at most; a roll swaps left and right.
 * - JumpShips save 0.2 thrust a turn towards their next change of velocity, or turn a hexside; stations only turn (Strategic Operations p. 50).
 * - Screens (`air.screens`, tw-space.mjs) stand in the way of shots through their hex.
 * - Out of control it goes straight on; it tumbles after failing by 5 or more, or from heat (flag `tumble`).
 * - Fire: range is the hexes between them and the difference in altitude; no
 *   shot at one as far above or below as it is away, or further.
 *
 * Where a fighter is: actor flag `air` = { combat, q, r, head (0-5), done (the turn
 * it has flown), trail: [[q, r] …], run (it attacks the ground this turn), entered }.
 * The battle map's middle is hex 0, 0. Combat flag `air` = { on, mode ('fly', or
 * 'quick': tw-air-quick.mjs), space }.
 */
import { isShip, landed } from "./tw-ship.mjs";
import { flies, aeroAngleMod, aeroAttackMods, aeroRangeBracket, aeroTurnState, fuelFor, fuelTank, isAero, roundFuel, safeThrust, setMapMods, tracksFuel } from "./tw-aero.mjs";
import { SPECIAL_MANEUVERS, aeroManeuver, straightMinimum, facingCost } from "./tw-aero-flight.mjs";
import { arcCheck, attackSide, bearing, facingRotation } from "./tw-facing.mjs";
import { AERO_HEX_M, pixelsPerMeter } from "./tw-scale.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { writeDoc } from "./gm-relay.mjs";
import { membersOf, wingWith } from "./tw-wings.mjs";
import { actorMarks } from "./tw-air-detail.mjs";
import { newSpent, sideOf, spentLines } from "./tw-supplies.mjs";

const num = (v) => Number(v) || 0;
export const CEILING = 10;
const WEIGHT = { station: 1, jumpship: 2, warship: 3 };
/** When it moves in the Movement Phase: 0 what is on the ground, then the heaviest first (Total Warfare p. 76, Strategic Operations p. 50). */
export const flightRank = (actor) => landed(actor) ? 0 : isShip(actor) ? WEIGHT[actor.system?.shipType] ?? 4 : actor?.type === 'small_craft' ? 5 : isAero(actor) ? 6 : 0;

/* ---------------- Hexes ---------------- */

/** The six ways ahead (0 up, clockwise) on a map of flat-topped hexes. */
export const AHEAD = [[0, -1], [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0]];
export const turned = (head, by) => ((num(head) + by) % 6 + 6) % 6;
export const hexAhead = ({ q, r }, head, n = 1) => ({ q: q + AHEAD[turned(head, 0)][0] * n, r: r + AHEAD[turned(head, 0)][1] * n });
/** Hexes from one to another. */
export const airDistance = (a, b) => { const q = a.q - b.q, r = a.r - b.r; return (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2; };
/** The middle of a hex, in hexes (the distance between two neighbours is 1). */
export const airPoint = ({ q, r }) => ({ x: q * Math.sqrt(3) / 2, y: r + q / 2 });
/** The hex a point is in. */
export function hexAtPoint({ x, y }) {
  const q = x * 2 / Math.sqrt(3), r = y - q / 2;
  let [a, b, c] = [q, r, -q - r].map(Math.round);
  const [da, db, dc] = [Math.abs(a - q), Math.abs(b - r), Math.abs(c + q + r)];
  if (da > db && da > dc) a = -b - c; else if (db > dc) b = -a - c;
  return { q: a + 0, r: b + 0 };
}

/** The hexes the battle map covers: those whose middle is well on it, one at least. */
export function fieldHexes(scene = globalThis.canvas?.scene) {
  const d = scene?.dimensions ?? globalThis.canvas?.dimensions, ppm = pixelsPerMeter(scene) || 1;
  const w = num(d?.sceneWidth) / ppm / AERO_HEX_M / 2, h = num(d?.sceneHeight) / ppm / AERO_HEX_M / 2, out = [];
  for (let q = -12; q <= 12; q++) for (let r = -24; r <= 24; r++) { const p = airPoint({ q, r }); if (Math.abs(p.x) <= w - 0.1 && Math.abs(p.y) <= h - 0.1) out.push({ q, r }); }
  return out.length ? out : [{ q: 0, r: 0 }];
}
const inField = (h, field) => field.some(f => f.q === h.q && f.r === h.r);

/* ---------------- State ---------------- */

/** The encounter's air battle: { on, mode: 'fly' | 'quick', space }. */
export function airBattle(combat = globalThis.game?.combat) {
  const a = combat?.flags?.['mech-foundry']?.air ?? {};
  return { on: !!combat && !!a.on, mode: a.mode === 'quick' ? 'quick' : 'fly', space: !!a.space, planet: a.space && Number.isFinite(a.planet) ? a.planet : null };
}

/* ---------------- A planet (tw-planet.mjs) ---------------- */

/** The row a hex is in, counted down the map. */
export const rowOf = ({ q, r }) => r + Math.floor(q / 2);
/** 'space', 'interface', 'air' or 'ground', on a map with a planet at the bottom. */
export function zoneOf(h, planet = airBattle().planet) { const d = planet === null ? -1 : rowOf(h) - planet; return d < 0 ? 'space' : d === 0 ? 'interface' : d < 5 ? 'air' : 'ground'; }
/** How fast is safe there. */
export const safeSpeed = (h, planet = airBattle().planet) => planet === null ? Infinity : [15, 12, 9, 6, 3, 2][Math.max(0, Math.min(5, rowOf(h) - planet))];
/** Where a fighter is on this encounter's air map, or null. */
export function airState(actor, combat = globalThis.game?.combat) {
  const a = actor?.flags?.['mech-foundry']?.air;
  return combat && flies(actor) && airBattle(combat).on && a?.combat === combat.id && Number.isFinite(a.q) ? a : null;
}
/** Has it flown this turn? */
export const hasFlown = (actor) => { const a = airState(actor), key = currentTurnKey(); return !!a && !!key && a.done === key; };
export const altitudeOf = (actor) => num(actor?.system?.flight?.altitude);
/** Is this fighter in flight: on the air map, or off the ground without one? */
export const airborne = (actor) => isAero(actor) && altitudeOf(actor) > 0;

/** The fighters of an encounter: [{ combatant, actor, side, state, name }]. */
export function airUnits(combat = globalThis.game?.combat) {
  const seen = new Set(), out = [];
  for (const c of combat?.combatants ?? []) {
    const actor = c.actor;
    if (!flies(actor) || landed(actor) || seen.has(actor.uuid)) continue;
    seen.add(actor.uuid);
    const d = c.flags?.['mech-foundry']?.side ?? c.token?.disposition ?? actor.prototypeToken?.disposition ?? 0;
    out.push({ combatant: c, actor, side: d < 0 ? -1 : num(d), state: airState(actor, combat), name: c.name || actor.name, lost: unitDestroyed(actor) });
  }
  return out;
}

/* ---------------- Flying ---------------- */

/** Maneuvers in the order of the menu; a side-slip is flown as a step instead. */
export const MANEUVERS = ['loop', 'immelmann', 'splitS', 'hammerhead', 'halfRoll', 'barrelRoll', 'viff'];
/** Those after which it may face any way. */
export const FACES = new Set(['immelmann', 'splitS']);

/**
 * What a flight plan does. `plan`: { velocity, altitude (before the maneuver), moves:
 * ['F' ahead, 'L' / 'R' turn, 'SL' / 'SR' side-slip], maneuver, face, evade }.
 * Returns { path: [{ q, r, head }], end, moved, left (hexes still to fly), thrust, safe, max,
 * velocity, altitude, turns: [{ at, cost }], over (it crosses the battle map), next: { left,
 * right: what a turn would cost now, or null }, error, warn: [text], preset (for aeroManeuver) }.
 */
export function flightPlan(actor, state, plan = {}, { space = false, field = [{ q: 0, r: 0 }], planet = space ? airBattle().planet : null } = {}) {
  const sys = actor.system ?? {}, v0 = num(sys.flight?.velocity), a0 = altitudeOf(actor), safe = safeThrust(sys), spent = !!state.dodged && state.dodged === currentTurnKey(), max = spent ? 0 : sys.missile ? num(sys.thrust.max) : Math.ceil(safe * 1.5);
  const velocity = Math.max(0, num(plan.velocity ?? v0)), altitude = space ? a0 : num(plan.altitude ?? a0), man = SPECIAL_MANEUVERS[plan.maneuver] && MANEUVERS.includes(plan.maneuver) ? plan.maneuver : '';
  // In space the change can wait for the end of the flight; then this turn is flown, and turned, at the old velocity.
  const late = space && !!plan.late && velocity !== v0, speed = late ? v0 : velocity, crits = sys.crits ?? {}, heavy = actor.type !== 'aerospace_fighter', rolled = !!state.rolled !== !!(space && plan.roll);
  let thrust = Math.abs(velocity - v0) + Math.max(0, altitude - a0) * 2 + (plan.evade ? 2 : 0) + (space && plan.roll ? 1 : 0), vEnd = velocity, aEnd = altitude, error = '';
  if (space && !late && velocity !== v0 && state.late && state.late === lastKey()) error = 'It changed its velocity at the end of last turn: now only after flying.';
  const zone = zoneOf(state, planet), air = ['air', 'ground'].includes(zone);
  // In the air going faster costs double, and a round ship standing still holds herself up with 2.
  if (air) thrust += Math.max(0, velocity - v0) + (velocity === 0 && /spheroid/.test(sys.shipType ?? '') ? 2 : 0);
  if (air && plan.roll) error = 'No rolling over in the air.';
  let entry = -1, leaves = false;
  if (sys.missile && velocity < v0) error = 'A missile can\'t slow down.';
  if (sys.missile && (plan.evade || plan.roll)) error = 'A missile can\'t do that.';
  let hexes = speed, at = { q: num(state.q), r: num(state.r), head: turned(state.head, 0) };
  if (man) {
    const m = SPECIAL_MANEUVERS[man];
    thrust += m.thrust(velocity);
    if (velocity < m.minVel) error = `${m.label} needs velocity ${m.minVel}.`;
    if (man === 'loop') hexes -= 4;
    if (man === 'immelmann') { vEnd = velocity - 2; hexes = vEnd; aEnd += 2; }
    if (man === 'splitS') { vEnd = velocity + 1; hexes = vEnd; aEnd -= 2; }
    if (man === 'barrelRoll') { vEnd = velocity - 1; hexes = vEnd; }
    if (man === 'viff') { vEnd = 0; hexes = 0; aEnd += 1; }
    if (man === 'hammerhead') { hexes = 0; at.head = turned(at.head, 3); }
    if (FACES.has(man) && Number.isInteger(plan.face)) at.head = turned(plan.face, 0);
  }
  hexes = Math.max(0, hexes);
  const path = [{ ...at }], turns = [], free = straightMinimum(actor, velocity), slips = (plan.moves ?? []).filter(m => m === 'SL' || m === 'SR').length;
  let moved = 0, straight = 0, turnedHere = false, here = 0;
  function turnsDone() { return turns.length > 0; }
  // Damaged thrusters make turning the other way dearer; rolled over, left is right.
  const jets = (left) => heavy && 'thrusterLeft' in crits ? num(left !== rolled ? crits.thrusterRight : crits.thrusterLeft) : 0;
  const turnCost = (left = null) => space && drifter(actor) ? 0 : space ? facingCost(speed) + (left === null ? 0 : jets(left)) : straight >= free ? 0 : Math.ceil(velocity / 2);
  const slow = space ? drifter(actor) : '', saved = tenth(num(state.bank) + (num(crits.engine) >= 6 ? 0 : TRICKLE));
  if (slow) {
    thrust = 0;
    if (slow === 'station' && velocity !== v0) error = 'A station can\'t change its velocity.';
    else if (Math.abs(velocity - v0) > Math.floor(saved + 1e-6)) error = `It has saved ${saved} thrust, and that takes ${Math.abs(velocity - v0)}.`;
  }
  const jetsReady = slow && !turnsDone() && velocity === v0 && (slow === 'jumpship' || !sys.civilian || saved >= 1);
  const mayTurn = (left = null) => slow ? jetsReady && !turnsDone() && (speed === 0 || moved > 0) : (left === null || jets(left) < 4) && (space ? speed === 0 || (moved > 0 && (!heavy || here < 2)) : moved > 0 && !turnedHere);
  for (const m of plan.moves ?? []) {
    if (m === 'L' || m === 'R') {
      if (!mayTurn(m === 'L')) { error ||= slow ? turns.length ? 'A hexside a turn is all its jets can do.' : velocity !== v0 ? 'Not in the turn it changes its velocity.' : slow === 'station' && sys.civilian && saved < 1 ? `Its jets have saved ${saved} thrust; a turn takes 1.` : 'It has to fly a hex before it can turn.' : jets(m === 'L') >= 4 ? `Its thrusters no longer turn it ${m === 'L' ? 'left' : 'right'}.` : !moved ? 'It has to fly a hex before it can turn.' : space ? 'Two hexsides to a hex at most.' : 'One turn to a hex.'; break; }
      const cost = turnCost(m === 'L');
      thrust += cost;
      at = { ...at, head: turned(at.head, m === 'L' ? -1 : 1) };
      path[path.length - 1] = { ...at };
      turns.push({ at: { q: at.q, r: at.r }, left: m === 'L', cost });
      straight = 0; turnedHere = true; here++;
    } else {
      if (moved >= hexes) break;
      const head = m === 'F' ? at.head : turned(at.head, m === 'SL' ? -1 : 1);
      if (m !== 'F') thrust += 1;
      at = { ...hexAhead(at, head), head: at.head };
      const was = zoneOf(path.at(-1), planet), now = zoneOf(at, planet);
      if (was === 'space' && now !== 'space' && entry < 0) entry = path.length;
      if (was !== 'space' && now === 'space') leaves = true;
      path.push({ ...at });
      moved++; straight = m === 'F' ? straight + 1 : 0; turnedHere = false; here = 0;
    }
  }
  if (slow && (plan.evade || plan.roll)) error ||= `A ${slow === 'station' ? 'station' : 'JumpShip'} can't do that.`;
  const bank = !slow ? 0 : slow === 'station' ? sys.civilian ? turns.length ? 0 : Math.min(1, saved) : 0 : turns.length ? num(state.bank) : tenth(saved - Math.abs(velocity - v0));
  const left = hexes - moved, warn = [], dive = Math.max(0, a0 - aEnd);
  if (man && slips) error ||= 'One special maneuver a turn: no side-slip with it.';
  if (slips > 1) error ||= 'One side-slip a turn.';
  if (thrust > max && sys.missile) error ||= `${thrust} thrust, and it has ${max} fuel.`;
  if (thrust > max && spent) error ||= 'Getting out of the way took all its thrust: it can only fly on.';
  if (thrust > max) error ||= `${thrust} thrust is more than its Maximum Thrust (${max}).`;
  const fuel = tracksFuel(sys) ? num(sys.fuel) : null, burn = fuel === null ? 0 : fuelFor(sys, thrust);
  if (fuel !== null && burn > fuel) error ||= fuel ? `That takes ${burn} fuel, and it has ${fuel}.` : 'Its tank is empty: it can only coast.';
  if (!space && aEnd < 1) error ||= 'It would fly into the ground.';
  if (!space && aEnd > CEILING) error ||= `Altitude ${CEILING} is the highest.`;
  if (leaves && max < 4) error ||= 'Back into space takes a thrust of 4.';
  const si = num(sys.structuralIntegrity?.value), stalled = !space && vEnd === 0;
  if (space && slips) error ||= 'No side-slip in space.';
  if (thrust > safe) warn.push('Over Safe Thrust: +2 to hit with its weapons, +1 on Control Rolls.');
  if (sys.missile) warn.length = 0;
  const why = sys.missile ? [] : [man && SPECIAL_MANEUVERS[man].label, slips && 'side-slip', thrust > si && 'more thrust than its Structural Integrity', !space && vEnd > 2 * safe && 'faster than twice its Safe Thrust', stalled && 'stalling', !space && dive >= 3 && `a dive of ${dive} altitudes`].filter(Boolean);
  if (why.length) warn.push(`Control Roll: ${why.join(', ')}.`);
  if (entry >= 0) warn.push(drifter(actor) ? 'She breaks up in the atmosphere.' : 'Into the atmosphere: a Control Roll, or damage and a dead stop.');
  if (planet !== null && zoneOf(at, planet) !== 'space' && vEnd > safeSpeed(at, planet)) warn.push(`Too fast for the air there: ${5 * (vEnd - safeSpeed(at, planet))} damage.`);
  if (stalled) warn.push('Standing still it stalls and loses an altitude.');
  return {
    path, end: at, moved, left, hexes, thrust, safe, max, fuel, burn, velocity: vEnd, altitude: aEnd, late, rolled, entry, slow, saved, bank, turns, error, warn, over: !space && path.some(h => inField(h, field)),
    next: { turn: mayTurn() ? turnCost() : null, sides: { L: mayTurn(true) ? turnCost(true) : null, R: mayTurn(false) ? turnCost(false) : null }, slip: !space && !man && !slips && left > 0 },
    preset: { accel: 0, facings: 0, maneuver: man || (slips ? 'sideSlip' : ''), velocity: vEnd, descended: space ? 0 : dive, rolls: 0, stalled, ceiling: false, evading: !!plan.evade, thrust }
  };
}

/** JumpShips and stations hardly move: 'jumpship', 'station', or '' for whoever flies by the ordinary rules. */
export const drifter = (actor) => isShip(actor) && ['jumpship', 'station'].includes(actor.system?.shipType) ? actor.system.shipType : '';
const TRICKLE = 0.2, tenth = (n) => Math.round(n * 10) / 10;

/** The turn before this one, as currentTurnKey() called it. */
const lastKey = () => { const c = globalThis.game?.combat; return c?.started ? `${c.id}:${num(c.round) - 1}` : ''; };

/** The steps a click on a hex adds to a plan: straight ahead that far, or one turn and on. Null when it can't get there so. */
export function stepsTo(actor, state, plan, target, opts) {
  const now = flightPlan(actor, state, plan, opts);
  for (const turn of [[], ['L'], ['R']]) for (let n = 1; n <= now.left; n++) for (let k = 0; k <= (turn.length ? now.left - n : 0); k++) {
    const moves = turn.length ? [...Array(k).fill('F'), ...turn, ...Array(n).fill('F')] : Array(n).fill('F'), f = flightPlan(actor, state, { ...plan, moves: [...(plan.moves ?? []), ...moves] }, opts);
    if (!f.error && f.end.q === target.q && f.end.r === target.r) return moves;
  }
  return null;
}

/* ---------------- Shots ---------------- */

/** The hexes a line runs through, its ends too. */
export function hexLine(a, b) {
  const n = airDistance(a, b), p = airPoint(a), t = airPoint(b);
  return Array.from({ length: n + 1 }, (_, i) => hexAtPoint({ x: p.x + (t.x - p.x) * i / (n || 1) + 1e-6, y: p.y + (t.y - p.y) * i / (n || 1) + 2e-6 }));
}
/** The screens on the space map: [{ q, r, n (canisters) }]. */
export const screensOf = (combat = globalThis.game?.combat) => { const l = combat?.flags?.['mech-foundry']?.air?.screens; return Array.isArray(l) && airBattle(combat).space ? l : []; };
const screenAt = (h) => num(screensOf().find(s => s.q === h.q && s.r === h.r)?.n);
/** What the hexes of a line weigh: those in between, and the heavier of its two ends (it is as far there as back). */
const weigh = (line, of) => line.slice(1, -1).reduce((t, h) => t + of(h), 0) + (line.length > 1 ? Math.max(of(line[0]), of(line.at(-1))) : 0);
const aloft = (h) => ['air', 'ground'].includes(zoneOf(h));
/** Where the battle on the ground lies: under the middle of the space map. */
export const siteOf = () => { const { planet } = airBattle(); return planet === null ? null : { q: 0, r: planet + 5 }; };
/** How far a hex of the map is from there, air counting for more. */
export const siteRange = (at) => airDistance(at, siteOf()) + weigh(hexLine(at, siteOf()), h => ({ interface: 2, air: 5, ground: 5 })[zoneOf(h)] ?? 0);
/** From a ship to it: { range, air (hexes of it), angle (from dead ahead) }; null without a planet, or from in the air. */
export function siteView(ship) {
  const at = airState(ship), site = siteOf();
  if (!at || !site || aloft(at)) return null;
  const line = hexLine(at, site), raw = ((bearing(airPoint(at), airPoint(site)) - at.head * 60) % 360 + 360) % 360;
  return { range: siteRange(at), air: line.filter(h => zoneOf(h) === 'air').length, angle: at.rolled ? (360 - raw) % 360 : raw };
}
/** What lies between two craft that costs a shot something. */
function between(actor, target) {
  const a = airState(actor), b = airState(target);
  if (!a || !b || actor === target || !airBattle().space) return [];
  const n = Math.max(screenAt(a), screenAt(b)), thick = airBattle().planet === null ? 0 : weigh(hexLine(a, b), h => Number(aloft(h)));
  return [...(thick ? [{ key: 'air', label: `Through ${thick} hex${thick === 1 ? '' : 'es'} of air`, value: 2 * thick }] : []), ...(n ? [{ key: 'screen', label: 'Into or out of a screen', value: 1 + n, hint: '+1 for each canister after the first' }] : [])];
}
setMapMods(between);

/** A fighter on the air map as the fire window sees tokens: `center` in scene pixels at 500 m a hex. */
export function airToken(actor, state = airState(actor), { name = actor?.name, side = 0 } = {}) {
  const p = airPoint(state), px = AERO_HEX_M * (pixelsPerMeter() || 1);
  return { air: true, id: actor.id, name, actor, center: { x: p.x * px, y: p.y * px }, document: { name, actor, rotation: facingRotation(state.head), elevation: 0, disposition: side, flags: {} } };
}

/**
 * One fighter's shot at another on the air map: { from, to (tokens), hexes, range, side:
 * 'front' | 'left' | 'right' | 'rear' (of the target), why (it can't) }, or null when either isn't there.
 * `plan`: { uuid: { state, altitude } }, where a fighter would be instead.
 */
export function airShot(actor, target, plan = {}) {
  if (airBattle().mode !== 'fly') return null;
  const at = (x) => airState(x) && (plan[x.uuid]?.state ?? airState(x)), high = (x) => plan[x.uuid]?.altitude ?? altitudeOf(x), a = at(actor), b = at(target);
  if (!a || !b || actor === target) return null;
  const from = airToken(actor, a), to = airToken(target, b), hexes = airDistance(a, b), up = Math.abs(high(actor) - high(target)), level = airBattle().space ? 0 : up;
  // In the same hex: from where it came in.
  if (!hexes) { const back = a.trail?.length > 1 ? a.trail.at(-2) : null, p = airPoint(back ? { q: back[0], r: back[1] } : hexAhead(a, turned(a.head, 3))), px = AERO_HEX_M * (pixelsPerMeter() || 1); from.center = { x: p.x * px, y: p.y * px }; }
  // Rolled over, its left side is where its right was, and what bears to the left bears to the right.
  const swap = (x) => b.rolled ? { left: 'right', right: 'left' }[x] ?? x : x, raw = ((bearing(from.center, to.center) - a.head * 60) % 360 + 360) % 360, angle = a.rolled ? (360 - raw) % 360 : raw, side = swap(attackSide(target, b.head, to.center, from.center));
  to.side = side;
  if (a.rolled) { const t = (a.head * 60 + angle - 90) * Math.PI / 180, d = Math.hypot(to.center.x - from.center.x, to.center.y - from.center.y); to.bears = { x: from.center.x + d * Math.cos(t), y: from.center.y + d * Math.sin(t) }; }
  const cloud = screensOf().length && hexLine(a, b).slice(1, -1).some(screenAt);
  // Air counts for more hexes, and standard weapons don't reach through the interface.
  const way = airBattle().planet === null ? [] : hexLine(a, b), thin = weigh(way, h => ({ interface: 2, air: 5, ground: 5 })[zoneOf(h)] ?? 0), capitalOnly = way.slice(1, -1).some(h => zoneOf(h) === 'interface');
  return { from, to, facing: a.head, hexes, range: hexes + level + thin, angle, side, capitalOnly, why: capitalOnly && !isShip(actor) ? 'Only capital weapons reach through the edge of the atmosphere.' : cloud ? 'A screen is in the way.' : level && level >= hexes ? `${target.name} is too far ${high(target) > high(actor) ? 'above' : 'below'} ${actor.name} for a shot from this close.` : '' };
}
/** Which way a target lies from a fighter's nose, in degrees (0 ahead, positive to the right). */
export function offNose(actor, target) {
  const a = airState(actor), b = airState(target);
  if (!a || !b) return 0;
  return ((bearing(airPoint(a), airPoint(b)) - a.head * 60 + 540) % 360) - 180;
}

/** The lowest number any of its weapons needs for a shot, or null when none bears or reaches. */
export function bestNumber(actor, target, shot, { thrust = null, gunnery, weapons, ready = () => true }) {
  if (!shot || shot.why) return null;
  const shared = aeroAttackMods(actor, target).filter(m => thrust === null || m.key !== 'aeroThrust').reduce((t, m) => t + m.value, 0) + (thrust !== null && thrust > safeThrust(actor.system) ? 2 : 0) + num(aeroAngleMod(target, shot.side)?.value);
  let best = null;
  for (const w of weapons) {
    const rb = aeroRangeBracket(shot.range, w);
    if (!rb.inRange || !ready(w) || !arcCheck({ actor, weapon: w, from: shot.from.center, facing: shot.facing, to: shot.to.bears ?? shot.to.center }).ok) continue;
    const tn = gunnery + shared + rb.mod;
    if (best === null || tn < best) best = tn;
  }
  return best;
}

/* ---------------- Tele-operated missiles (tw-missiles.mjs) ---------------- */

export const missilesOf = (combat = globalThis.game?.combat) => { const l = combat?.flags?.['mech-foundry']?.air?.missiles; return Array.isArray(l) && airBattle(combat).space ? l : []; };
const standIns = new WeakMap();
/** Stand-ins for them, as airUnits() lists the others: each has what the map and an attack read of an actor. */
export function missileUnits(combat = globalThis.game?.combat) {
  const list = missilesOf(combat);
  if (!list.length) return [];
  if (!standIns.has(list)) standIns.set(list, list.map(m => {
    const ship = globalThis.fromUuidSync?.(m.by) ?? airUnits(combat).find(u => u.actor.uuid === m.by)?.actor ?? null, left = Math.max(0, num(m.damage) - num(m.hurt));
    const actor = {
      missile: m, id: m.id, uuid: `missile.${m.id}`, name: m.name, type: 'aerospace_fighter', img: '', items: [], effects: [], statuses: new Set(), prototypeToken: { disposition: m.side, texture: { src: '' } },
      get isOwner() { return !!ship?.isOwner; }, testUserPermission: (...a) => !!ship?.testUserPermission?.(...a), getActiveTokens: () => [], update: async () => actor,
      flags: { 'mech-foundry': { air: { combat: combat.id, q: m.q, r: m.r, head: m.head, done: m.done, trail: m.trail ?? [] } } },
      system: { missile: true, tonnage: 50, flight: { velocity: num(m.velocity), altitude: 0, inAtmosphere: false }, thrust: { safe: num(m.fuel), max: num(m.fuel) }, structuralIntegrity: { value: left ? 999 : 0, max: 999 }, armor: { nose: { value: left, max: num(m.damage) } }, crits: {}, conditions: {}, crew: {}, weapons: [], heatSinks: { count: 0, type: 'single' } }
    };
    return { combatant: { token: null }, actor, side: m.side, state: actor.flags['mech-foundry'].air, name: m.name, lost: !left, missile: m };
  }));
  return standIns.get(list);
}

// The fighter this user aims at, by the one that aims (this client only).
const aims = new Map();
export const airTarget = (actor) => { let t = aims.get(actor?.uuid); if (t?.missile) t = missileUnits().find(u => u.actor.uuid === t.uuid)?.actor; return t && airState(actor) && airState(t) && !unitDestroyed(t) ? t : null; };
export const setAirTarget = (actor, target) => { if (target) aims.set(actor.uuid, target); else aims.delete(actor?.uuid); };

/* ---------------- Dice and writes ---------------- */

/** A fighter joins the air map: its side's edge, nose to the battle map, until it is placed somewhere else (`entering`). */
export async function launch(actor, { side = 0, index = 0, combat = game.combat } = {}) {
  if (tracksFuel(actor.system) && !num(actor.system.fuel)) { ui.notifications.warn(`${actor.name} has no fuel: refuel it on its sheet.`); return; }
  if (landed(actor)) { ui.notifications.warn(`${actor.name} is on the ground: it takes off from its sheet.`); return; }
  const wing = wingWith(combat, actor);
  if (wing) { ui.notifications.warn(`${actor.name} is flying with ${wing.name} in the quick battle.`); return; }
  const deep = airBattle(combat).space;
  if (isShip(actor) && !deep) { ui.notifications.warn(`${actor.name} flies on the space map: the GM can tick Space.`); return; }
  const out = (index % 2 ? -1 : 1) * Math.ceil(index / 2) * 2, at = deep ? side < 0 ? { q: 10, r: out - 5 } : { q: -10, r: out + 5 } : side < 0 ? { q: 8, r: out - 4 } : { q: -8, r: out + 4 };
  const head = turned(Math.round(bearing(airPoint(at), { x: 0, y: 0 }) / 60), 0), sys = actor.system, space = airBattle(combat).space;
  await writeDoc(actor, {
    'flags.mech-foundry.air': { combat: combat.id, ...at, head, done: '', trail: [], run: false, over: false, entering: airBattle(combat).mode === 'fly', worn: 0, spent: 0, seen: 0, reach: '', advice: '' },
    ...(num(sys.flight?.velocity) ? {} : { 'system.flight.velocity': drifter(actor) ? 0 : Math.max(1, Math.ceil(safeThrust(sys) / 2)) }),
    ...(num(sys.flight?.altitude) || space ? {} : { 'system.flight.altitude': 5 }), 'system.flight.inAtmosphere': !space
  });
  await settle(actor);
}


/** Its token goes where its flight takes it on the battle map (tw-air-runs.mjs). */
const settle = (actor) => airBattle().space ? null : import("./tw-air-runs.mjs").then(m => m.settleToken(actor)).catch(e => console.warn('mech-foundry | could not place the fighter on the battle map', e));

/** It hits the ground: the fighter is lost. */
export async function airCrash(actor, why = '') {
  await writeDoc(actor, { 'system.flight.altitude': 0, 'system.structuralIntegrity': { ...actor.system.structuralIntegrity, value: 0 } });
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-plane-slash"></i> ${foundry.utils.escapeHTML?.(actor.name) ?? actor.name} flies into the ground${why ? ` ${why}` : ''} and is lost.</div>` });
}

/** Fly a plan: position, altitude, velocity and the Control Rolls. Returns the plan as flown, or null (with a warning). */
export async function flyPlan(actor, plan, { space = airBattle().space, field = fieldHexes(), run = false } = {}) {
  const state = airState(actor);
  if (!state) return null;
  const v0 = num(actor.system.flight?.velocity);
  if (state.docked) { ui.notifications.warn(`${actor.name} is docked: it goes where the other ship goes.`); return null; }
  const f = flightPlan(actor, state, plan, { space, field }), key = currentTurnKey();
  const why = f.error || (f.left ? `${f.left} hex${f.left === 1 ? '' : 'es'} still to fly: it flies as many hexes as its velocity.` : hasFlown(actor) ? `${actor.name} has flown this turn.` : '');
  if (why) { ui.notifications.warn(why); return null; }
  // Into an atmosphere: when that fails it stops in the hex before.
  if (f.entry >= 0) {
    const { enterAir } = await import("./tw-planet.mjs");
    if (!await enterAir(actor)) { f.path.length = f.entry; f.end = f.path.at(-1); f.velocity = 0; }
  }
  await writeDoc(actor, {
    'system.flight.altitude': f.altitude - (f.preset.stalled ? 1 : 0), 'system.flight.inAtmosphere': !space || ['air', 'ground'].includes(zoneOf(f.end)),
    'flags.mech-foundry.air': { ...state, entering: false, q: f.end.q, r: f.end.r, head: f.end.head, done: key, trail: f.path.map(h => [h.q, h.r]), run: run && f.over, over: f.over, rolled: f.rolled, late: f.late ? key : '', bank: f.bank, dv: { key, n: Math.abs(f.velocity - v0) } }
  });
  await aeroManeuver(actor, { ...f.preset, velocity: f.velocity });
  if (airBattle().planet !== null && space) await (await import("./tw-planet.mjs")).afterAir(actor);
  if (run && f.over) await writeDoc(actor, { 'flags.mech-foundry.aeroTurn': { ...(actor.flags['mech-foundry'].aeroTurn ?? {}), airToGround: true, key } });
  if (!space && altitudeOf(actor) <= 0) await airCrash(actor);
  await along(actor, f.thrust);
  await settle(actor);
  return f;
}

/** Ships docked to this one go along (tw-contact.mjs). */
const along = async (actor, thrust = 0) => { if (airUnits().some(u => u.state?.docked?.to === actor.uuid)) await (await import("./tw-contact.mjs")).takeAlong(actor, thrust); };

/** Out of control: straight on, or a roll on the Random Movement Table for every point of velocity when it tumbles (Total Warfare p. 93). */
export async function flyRandom(actor) {
  const state = airState(actor), key = currentTurnKey(), rolls = [], wild = tumbles(actor), name = foundry.utils.escapeHTML?.(actor?.name) ?? actor?.name;
  if (!state || state.docked || hasFlown(actor)) return null;
  const { collide } = await import("./tw-contact.mjs"), before = state;
  let at = { q: state.q, r: state.r, head: state.head };
  const trail = [[at.q, at.r]];
  let struck = false;
  for (let i = 0; i < num(actor.system.flight?.velocity) && !struck; i++) {
    let turn = 0;
    if (wild) { const r = await new Roll("1d6").evaluate(); rolls.push(r); turn = [-2, -1, 0, 0, 1, 2][r.total - 1]; }
    const was = zoneOf(at);
    at = { ...hexAhead(at, at.head), head: turned(at.head, turn) };
    trail.push([at.q, at.r]);
    if (was === 'space' && zoneOf(at) !== 'space' && !await (await import("./tw-planet.mjs")).enterAir(actor, { loose: true })) break;
    // Somebody in that hex?
    if (airUnits().some(u => u.state && !u.lost && u.actor.uuid !== actor.uuid && u.state.q === at.q && u.state.r === at.r)) {
      await writeDoc(actor, { 'flags.mech-foundry.air': { ...before, entering: false, ...at, done: key, trail } });
      struck = await collide(actor);
    }
  }
  const space = airBattle().space, field = space ? [] : fieldHexes(), n = trail.length - 1;
  await writeDoc(actor, { 'flags.mech-foundry.air': { ...state, entering: false, ...at, done: key, trail, run: false, over: trail.some(([q, r]) => inField({ q, r }, field)) } });
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), rolls, content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-plane"></i> ${name} is out of control and ${wild ? `tumbles ${n} hexes (${rolls.map(r => r.total).join(', ')})` : `goes straight on, ${n} hex${n === 1 ? '' : 'es'}`}.</div>` });
  if (airBattle().planet !== null) await (await import("./tw-planet.mjs")).afterAir(actor);
  await along(actor);
  await settle(actor);
  return at;
}
/** Does it tumble, rather than go straight on? */
export const tumbles = (actor) => !!actor?.flags?.['mech-foundry']?.tumble;

/** What each side used this round, and who is in trouble. Quick rounds have told theirs: then only the shots of attack runs. */
async function tellRound(combat, key) {
  const spent = newSpent(), marks = new Map(), fly = airBattle(combat).mode === 'fly';
  for (const { actor, state, side, name, lost } of airUnits(combat)) {
    if (!state) continue;
    const mine = sideOf(spent, side), shots = actor.flags?.['mech-foundry']?.shots;
    if (fly) mine.fuel += num(aeroTurnState(actor).burned);
    if (key && shots?.key === key) for (const { name: round, n } of shots.list) mine.ammo.set(round, num(mine.ammo.get(round)) + n);
    if (!lost) for (const m of actorMarks(actor)) marks.set(m.label, [...(marks.get(m.label) ?? []), name]);
  }
  const notes = [...spentLines(spent), ...(fly ? [...marks].map(([what, who]) => `${what[0].toUpperCase()}${what.slice(1)}: ${who.join(', ')}.`) : [])];
  if (!spentLines(spent).length) return;
  const { postCard } = await import("./tw-falls.mjs");
  await postCard(airUnits(combat).find(u => u.state)?.actor, 'Air Battle', { who: fly ? 'This round' : 'Attack runs', results: [], notes, icon: 'fa-jet-fighter' }, []);
}

/** End Phase (GM): velocity halves in an atmosphere, the turn's runs are over, and the quick battle's fighters burn a round's fuel. */
export async function airEndPhase(combat) {
  const battle = airBattle(combat);
  if (!battle.on || !game.user.isGM) return;
  const { flakChecks, removeWings } = await import("./tw-wings.mjs"), air = combat.flags['mech-foundry'].air, key = currentTurnKey(), home = [];
  await flakChecks(combat);
  await removeWings(combat);
  await tellRound(combat, key);
  // Screens thin out: 2D6 each, gone on 7 or more.
  if (screensOf(combat).length) {
    const stay = [];
    for (const s of screensOf(combat)) { const r = await new Roll("2d6").evaluate(); if (r.total < 7) stay.push(s); }
    await combat.update({ 'flags.mech-foundry.air.screens': stay });
  }
  // Every committed fighter burns fuel, one that did nothing too (core rulebook p. 175).
  const rounds = battle.mode !== 'quick' || (key && air.burned === key) ? 0 : key && air.resolved === key ? Math.max(1, num(air.fought)) : 1;
  for (const { actor, state, lost, name } of airUnits(combat)) {
    if (!state || lost) continue;
    const v = num(actor.system.flight?.velocity), sys = actor.system;
    const left = rounds && tracksFuel(sys) && !num(aeroTurnState(actor).burned) ? Math.max(0, num(sys.fuel) - rounds * roundFuel(sys)) : null;
    await actor.update({ 'flags.mech-foundry.air': { ...state, run: false, over: false, line: null }, ...(battle.mode === 'fly' && !battle.space && v ? { 'system.flight.velocity': Math.floor(v / 2) } : {}),
      ...(left === null ? {} : { 'system.fuel': left, 'system.fuelMax': fuelTank(sys) }) });
    if (state.over) await settle(actor);
    if (left === 0) { home.push(name); await actor.update({ 'flags.mech-foundry.air': { combat: '' } }); }
  }
  const wings = {};
  for (const [id, w] of Object.entries(combat.flags['mech-foundry'].air.wings ?? {})) {
    if (!w?.uuid) continue;
    // A company's fighters burn their own; they go home together, with the first that runs dry.
    if (w.members) {
      let dry = false;
      for (const a of w.home || !rounds ? [] : membersOf(w).filter(x => !unitDestroyed(x) && !w.away?.includes(x.id) && tracksFuel(x.system))) {
        const left = Math.max(0, num(a.system.fuel) - rounds * roundFuel(a.system));
        dry ||= !left;
        await a.update({ 'system.fuel': left, 'system.fuelMax': fuelTank(a.system) });
      }
      wings[id] = { ...w, through: false, struck: false, home: !!w.home || dry };
      if (dry) home.push(w.name);
      continue;
    }
    const up = num(w.count) > num(w.lost) + num(w.away) && !w.home, fuel = up && rounds && Number.isFinite(w.fuel) ? Math.max(0, w.fuel - rounds) : w.fuel ?? null;
    wings[id] = { ...w, through: false, struck: false, fuel, home: !!w.home || (up && fuel === 0) };
    if (up && fuel === 0) home.push(w.name);
  }
  if (Object.keys(wings).length) await combat.update({ 'flags.mech-foundry.air.wings': wings });
  if (home.length) await ChatMessage.create({ content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-gas-pump"></i> Out of fuel, heading home: ${home.map(n => foundry.utils.escapeHTML?.(n) ?? n).join(', ')}.</div>` });
}
