/**
 * Space battles in which ships keep their momentum: the advanced movement of Strategic Operations pp. 52-54. Combat flag `air.vectors`; open space only, and only when flown
 * hex by hex.
 *
 * A craft has a drift: the hexes it goes each turn, which is the sum of the thrust of all its turns so far (the book's six vectors, consolidated, are the same thing). It goes
 * there whatever way it points. Thrust adds a hex to the drift the way the nose points; turning costs 1 thrust a hexside and changes nothing about the drift. Once a turn its
 * maneuvering jets can push it a hex to a side or back, for as much as a turn. Yawing swaps nose and tail for 2; an end-over does too, and swaps left and right.
 * What it does comes before it moves, or after it.
 *
 * State (actor flag `air`): `drift` { q, r }; without one, the way it points at its velocity. `system.flight.velocity` is the size of the drift.
 */
import { limitsOf } from "./tw-squad.mjs";
import { AHEAD, airBattle, airDistance, airPoint, airState, drifter, hexLine, inSpace, turned } from "./tw-air.mjs";
import { fuelFor, fuelHeld, onFuelLine, safeThrust, tracksFuel } from "./tw-aero.mjs";
import { bearing } from "./tw-facing.mjs";
import { rolled } from "./dice.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0, HERE = { q: 0, r: 0 }, tenth = (n) => Math.round(n * 10) / 10;
/** Is this battle fought so? */
export const vectorsOn = (combat = globalThis.game?.combat) => { const b = airBattle(combat); return b.on && b.space && b.planet === null && b.mode === "fly" && !!combat.flags["mech-foundry"].air.vectors; };
/** Does this craft move so? (Tele-operated missiles fly by their own rules.) */
export const byVectors = (actor) => vectorsOn() && !actor?.missile && !actor?.system?.missile && inSpace(actor);
const plus = (a, b, n = 1) => ({ q: a.q + b.q * n + 0, r: a.r + b.r * n + 0 });
const way = (head) => ({ q: AHEAD[turned(head, 0)][0], r: AHEAD[turned(head, 0)][1] });
export const speedOfDrift = (d) => airDistance(HERE, d);
/** The hexes it goes each turn. */
export function driftOf(actor, state = airState(actor)) {
  const d = state?.drift;
  return d && Number.isFinite(d.q) && Number.isFinite(d.r) ? { q: d.q, r: d.r } : plus(HERE, way(state?.head), num(actor?.system?.flight?.velocity));
}
/** A drift as the book writes it: one or two neighbouring ways (0 up, clockwise) with their points: [{ way, n }]. */
export function vectorsOf(d) {
  for (let h = 0; h < 6; h++) { const a = way(h), b = way(h + 1), det = a.q * b.r - a.r * b.q, x = (d.q * b.r - d.r * b.q) / det, y = (a.q * d.r - a.r * d.q) / det; if (x > 0 && y >= 0) return [{ way: h, n: x }, ...(y ? [{ way: turned(h, 1), n: y }] : [])]; }
  return [];
}
/** Which way it goes, in degrees from straight up; null when it stands still. */
export const courseOf = (d) => speedOfDrift(d) ? ((bearing(airPoint(HERE), airPoint(d)) % 360) + 360) % 360 : null;
/** The steps of a plan: thrust, a turn left or right, a push of the jets (so many hexsides to the right of the nose), a yaw, an end-over. */
export const STEPS = ["T", "L", "R", "J1", "J2", "J3", "J4", "J5", "Y", "E"];

/**
 * What a plan does, in the shape of flightPlan (tw-air.mjs), with `vector`: { drift, before, points: vectorsOf(drift), jets (a push is still to be had), cost: { L, R, J1 … } }.
 * `plan`: { moves: STEPS, late (after moving), evade, roll }.
 */
export function vectorPlan(actor, state, plan = {}) {
  const sys = actor.system ?? {}, crits = sys.crits ?? {}, heavy = actor.type !== "aerospace_fighter", limits = limitsOf(actor), safe = limits.safe, spent = !!state.dodged && state.dodged === currentTurnKey(), max = spent ? 0 : Math.ceil(safe * 1.5), late = !!plan.late;
  const before = driftOf(actor, state), slow = drifter(actor), saved = tenth(num(state.bank) + (num(crits.engine) >= 6 ? 0 : 0.2)), jets = { left: heavy ? num(crits.thrusterLeft) : 0, right: heavy ? num(crits.thrusterRight) : 0 };
  let head = turned(state.head, 0), drift = { ...before }, thrust = (plan.evade ? 2 : 0) + (plan.roll ? 1 : 0), pushed = false, flipped = false, error = "", burns = 0, rolledOver = !!state.rolled !== !!plan.roll;
  const turns = [];
  // Damaged jets make it dearer: the right ones turn and push to the left.
  const hurt = (left) => jets[left !== rolledOver ? "right" : "left"], dead = (left) => hurt(left) >= 4, back = Math.floor((jets.left + jets.right) / 2);
  const costs = () => ({ L: dead(true) ? null : 1 + hurt(true), R: dead(false) ? null : 1 + hurt(false), ...Object.fromEntries([1, 2, 3, 4, 5].map(k => [`J${k}`, pushed || slow ? null : k === 3 ? 1 + back : dead(k > 3) ? null : 1 + hurt(k > 3)])) });
  for (const m of (plan.moves ?? []).filter(x => STEPS.includes(x))) {
    const c = costs();
    if (m === "T") { if (slow === "station") { error ||= "A station can't change its velocity."; break; } if (slow && burns + 1 > Math.floor(saved + 1e-6)) { error ||= `It has saved ${saved} thrust; a hex more or less takes 1.`; break; } drift = plus(drift, way(head)); burns++; if (!slow) thrust++; } else if (m === "L" || m === "R") {
      if (slow && turns.length) { error ||= "A hexside a turn is all its jets can do."; break; }
      if (slow === "station" && sys.civilian && saved < 1) { error ||= `Its jets have saved ${saved} thrust; a turn takes 1.`; break; }
      if (c[m] === null) { error ||= `Its thrusters no longer turn it ${m === "L" ? "left" : "right"}.`; break; }
      head = turned(head, m === "L" ? -1 : 1); if (!slow) thrust += c[m]; turns.push({ at: { q: num(state.q), r: num(state.r) }, left: m === "L", cost: slow ? 0 : c[m] });
    } else if (m[0] === "J") {
      if (c[m] === null) { error ||= slow ? "Only its main drive can push it." : pushed ? "Its jets push it once a turn." : "The thrusters for that are gone."; break; }
      drift = plus(drift, way(head + Number(m[1]))); thrust += c[m]; pushed = true;
    } else {
      if (flipped || slow) { error ||= slow ? "It is too slow for that." : "Once a turn."; break; }
      head = turned(head, 3); thrust += 2; flipped = true; if (m === "E") rolledOver = !rolledOver;
    }
  }
  if (slow && burns && turns.length) error ||= "Not in the turn it changes its velocity.";
  if (slow && (plan.evade || plan.roll)) error ||= `A ${slow === "station" ? "station" : "JumpShip"} can't do that.`;
  if (!late && burns + (pushed ? 1 : 0) && state.late && state.late === lastKey()) error ||= "It changed its course at the end of last turn: now only after moving.";
  if (thrust > max && spent) error ||= "Getting out of the way took all its thrust: it can only drift on.";
  if (thrust > max) error ||= `${thrust} thrust is more than its Maximum Thrust (${max}).`;
  const line = thrust > 0 ? onFuelLine(actor) : ""; if (line) error ||= `${line}: no thrust this turn, or break off first.`;
  const fuel = limits.fuel, burn = fuel === null ? 0 : fuelFor(sys, thrust);
  if (fuel !== null && burn > fuel) error ||= fuel ? `That takes ${burn} fuel, and it has ${fuel}.` : "Its tank is empty: it can only drift.";
  // It moves by the drift it has then, in a straight line.
  const go = late ? before : drift, from = { q: num(state.q), r: num(state.r) }, path = hexLine(from, plus(from, go)).map(h => ({ ...h, head })), hexes = path.length - 1, warn = [], velocity = speedOfDrift(drift), over = thrust > limits.si;
  if (thrust > safe) warn.push("Over Safe Thrust: +2 to hit with its weapons, +1 on Control Rolls.");
  if (over) warn.push("Control Roll: more thrust than its Structural Integrity.");
  const c = costs(), bank = !slow ? 0 : slow === "station" ? sys.civilian ? turns.length ? 0 : Math.min(1, saved) : 0 : turns.length ? num(state.bank) : tenth(saved - burns);
  return {
    path, end: path.at(-1), moved: hexes, left: 0, hexes, thrust, safe, max, fuel, burn, velocity, altitude: num(sys.flight?.altitude), late: late && burns + (pushed ? 1 : 0) > 0, rolled: rolledOver, entry: -1, slow, saved, bank, turns, error, warn, over: false,
    next: { turn: c.L, sides: { L: c.L, R: c.R }, slip: false }, vector: { drift, before, points: vectorsOf(drift), jets: !pushed && !slow, flip: !flipped && !slow, cost: c },
    preset: { accel: 0, facings: 0, maneuver: "", velocity, descended: 0, rolls: 0, stalled: false, hover: false, ceiling: false, evading: !!plan.evade, thrust }
  };
}
const lastKey = () => { const c = globalThis.game?.combat; return c?.started ? `${c.id}:${num(c.round) - 1}` : ""; };

/** Out of control: it drifts on, and when it tumbles a die turns it or its drive kicks (Random Movement, Advanced Vectors, p. 54). Returns { drift, head, roll, text }. */
export async function tumble(actor, wild) {
  const state = airState(actor), drift = driftOf(actor, state), head = turned(state.head, 0);
  if (!wild) return { drift, head, roll: null, text: "drifts on" };
  const roll = await rolled("1d6"), n = roll.total;
  return n === 3 || n === 4 ? { drift: plus(drift, way(head), n - 2), head, roll, text: `its drive kicks: ${n - 2} more the way it points` } : { drift, head: turned(head, { 1: -2, 2: -1, 5: 1, 6: 2 }[n]), roll, text: `it spins ${n < 3 ? "left" : "right"}, ${n === 1 || n === 6 ? 2 : 1} hexside${n === 1 || n === 6 ? "s" : ""}` };
}
/** Do two craft go the same way at the same speed (and, unless they drift, on one heading)? */
export function alongside(a, b) {
  const s = airState(a), t = airState(b);
  if (!s || !t || s.head !== t.head) return false;
  if (!vectorsOn()) return num(a.system.flight?.velocity) === num(b.system.flight?.velocity);
  const d = driftOf(a, s), e = driftOf(b, t); return d.q === e.q && d.r === e.r;
}
/** How fast they come at each other. */
export const closing = (a, b) => Math.max(1, airDistance(driftOf(a), driftOf(b)));
