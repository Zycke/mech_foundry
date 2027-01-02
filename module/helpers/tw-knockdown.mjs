/**
 * What it is worth to bring a 'Mech down, for the units that play themselves (tw-ground-plan.mjs, tw-ground-orders.mjs).
 *
 * - 20 damage in one phase, a kick or a club calls for a Piloting Skill Roll (core rulebook p. 110). What others did to it this phase counts (tw-psr.mjs), so units finish what another began.
 * - A fall is worth its damage, the trouble of lying there, and a warrior who may be hurt: the more, the more hits they have already.
 * - Everything is in points of damage, so that it can be weighed against simply shooting at somebody.
 */
import { hitChance } from "./tw-combat.mjs";
import { pendingRolls } from "./tw-falls.mjs";
import { groundMods } from "./tw-terrain.mjs";
import { isImmobile, pilotUnconscious } from "./tw-movement.mjs";
import { pendingPSR, phaseDamageSoFar, psrDamageMods } from "./tw-psr.mjs";
import { pilotingMods } from "./tw-skills.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0, total = (mods) => mods.reduce((t, m) => t + num(m.value), 0);
const misses = (tn) => tn > 12 ? 1 : 1 - hitChance(Math.max(2, tn)) / 100;

/**
 * How firmly a 'Mech stands: { need (damage still to do this phase for a roll; null when that roll is owed already), stays (chance it stands up to the rolls it owes), fails (one more roll), fails20 (the roll for 20 damage), worth (of a fall) }.
 * Null for who can't fall: no 'Mech, down already, or destroyed.
 */
export function footing(actor) {
  if (actor?.type !== "mech" || actor.system.conditions?.prone || unitDestroyed(actor)) return null;
  const sys = actor.system, pend = pendingPSR(actor), sure = pilotUnconscious(actor) || !!sys.conditions?.shutdown || isImmobile(actor), done = phaseDamageSoFar(actor), past20 = done >= 20 || !!pend?.plus20;
  const shared = (pend?.reasons ?? []).filter(r => num(r.mod) > 0 && !r.own && !r.move && r.key !== "dmg20").reduce((t, r) => t + num(r.mod), 0);
  const skill = total(pilotingMods(actor)), tn = skill + total([...psrDamageMods(sys), ...groundMods(actor)]) + shared;
  // The seatbelt check: a hit for the warrior, who may pass out from it, or die.
  const hurt = num(sys.pilot?.hits), belt = sure ? 1 : misses(skill), warrior = hurt >= 5 ? 20 : 2 + 2 * hurt;
  return { need: past20 ? null : 20 - done, stays: pendingRolls(actor).reduce((t, r) => t * (r.auto ? 0 : 1 - misses(r.tn)), 1), fails: sure ? 1 : misses(tn + (past20 ? 1 : 0)), fails20: sure ? 1 : misses(tn + 1),
    worth: Math.ceil(num(sys.tonnage) / 10) + (sure ? 0 : 2 + num(sys.tonnage) / 15) + belt * warrior };
}

/** The chance that these shots, each { damage, p }, do at least `need` between them. */
export function chanceOf(shots, need) {
  const aim = Math.ceil(need);
  if (aim <= 0) return 1;
  if (shots.reduce((t, s) => t + s.damage, 0) < need) return 0;
  // odds[n]: of having done n so far; the last is for `need` and more.
  let odds = new Array(aim + 1).fill(0);
  odds[0] = 1;
  for (const { damage, p } of shots) {
    const next = odds.map(o => o * (1 - p)), by = Math.round(damage);
    odds.forEach((o, n) => { next[Math.min(aim, n + by)] += o * p; });
    odds = next;
  }
  return odds[aim];
}

/** What these shots at somebody with this footing are worth beyond their damage. `roll`: each of them calls for a roll by itself when it hits (a kick, a club). */
export function knockWorth(f, shots, { roll = false } = {}) {
  if (!f || !f.stays || !shots.length) return 0;
  const far = f.need === null ? 0 : chanceOf(shots, f.need) * f.fails20;
  const falls = roll ? shots.reduce((t, s) => { const both = f.need !== null && s.damage >= f.need; return t + s.p * (1 - (1 - (both ? f.fails20 : f.fails)) * (both ? 1 - f.fails20 : 1)); }, 0) : far;
  return f.stays * Math.min(1, falls) * f.worth;
}
