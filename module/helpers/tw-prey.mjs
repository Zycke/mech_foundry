/**
 * Whom to shoot at, for the units that play themselves (tw-ground-plan.mjs, tw-ground-orders.mjs): the weak first, and among those alike the most dangerous.
 *
 * - Weak: how much of its armor and structure (or of its troopers) is gone.
 * - Dangerous: the damage it can expect to do to the nearest of this unit's side from where it stands.
 * - The order says which counts for more: who assaults or flanks goes for the weak, who holds, supports or escorts looks after its own side.
 *
 * The weights were tried in some thousands of made-up duels, one side choosing like this and the other by expected damage alone: 8 to 13 % more kills.
 * A bonus for shots that may finish a target or break something off it did no good there, and is left out.
 */
import { health } from "./ground-sheets.mjs";
import { burstDice, infantryDamageClass, nonInfantryTroopersHit } from "./tw-infantry.mjs";
import { pilotUnconscious } from "./tw-movement.mjs";

const num = (v) => Number(v) || 0;
const KILL = { weak: 3, threat: 0.3 }, GUARD = { weak: 1, threat: 1.2 }, LEANS = { assault: KILL, flank: KILL, hold: GUARD, support: GUARD, escort: GUARD };
/** What an order makes of the weak and of the dangerous. */
export const leanOf = (kind) => LEANS[kind] ?? { weak: 2.5, threat: 0.6 };

/** How much more than the others each of these is worth a shot: [factor], on average 1. `list`: [{ actor, threat (damage it can expect to do in a turn) }]. */
export function appeals(list, kind) {
  const lean = leanOf(kind), most = Math.max(1, ...list.map(x => x.threat)), raw = list.map(({ actor, threat }) => { const h = health(actor); return 1 + lean.weak * Math.max(0, Math.min(1, 1 - h.now / h.full)) + lean.threat * threat / most; });
  const mean = raw.reduce((t, x) => t + x, 0) / Math.max(1, raw.length);
  return raw.map(x => x / mean);
}
/** What it can still do, as a part of what its guns say: nothing with its warrior out, half while it is shut down. */
export const ableTo = (actor) => pilotUnconscious(actor) ? 0 : actor.system.conditions?.shutdown ? 0.5 : 1;

/** What a weapon does to foot soldiers: troopers, not points (Total Warfare, Non-Infantry Weapon Damage Against Infantry). */
export function troopersHit(w, attacker, damage) {
  const dice = /(\d+)d6/i.exec(String(burstDice(w, attacker) || ""));
  return dice ? num(dice[1]) * 3.5 : nonInfantryTroopersHit(infantryDamageClass(w, attacker), damage);
}
