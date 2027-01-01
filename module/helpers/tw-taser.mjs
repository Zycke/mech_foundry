/**
 * Tasers (Tactical Operations; MegaMek TaserEffects) and what else a hit can
 * switch off. After its point of damage a taser rolls 2D6: a high result shuts
 * the target down for some turns, anything else scrambles it: a modifier on its
 * attacks, and 5 heat a turn from a 'Mech taser.
 * - 'Mech taser: a BattleMech or fighter shuts down on 11+, anything else on 8+;
 *   else +2 on its attacks. Three turns (four for the others).
 * - Battle armor taser: a BattleMech on 12, anything else on 11+; else +1. Three turns.
 * - Battle armor hit by a 'Mech taser loses that trooper, by another suit's on 9+.
 * - Reactive, hardened and ferro-lamellor armor stop the effect, reflective
 *   adds 2, impact-resistant 1, and ablative takes 2 off.
 */
import { afterLosses } from "./tw-leader.mjs";
import { rolled } from "./dice.mjs";
import { armorTypeOf } from "./armor-types.mjs";
import { baTroopers, damageTrooper, troopersForWrite } from "./tw-infantry.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { writeDoc } from "./gm-relay.mjs";
import { writeUnit } from "./tw-shield.mjs";

const num = (v) => Number(v) || 0;
export const isTaser = (w) => /taser/i.test(String(w?.name ?? ''));

/** What a taser is doing to this unit in the running combat: { until, off, mod, heat } or null. */
export function taserState(actor) {
  const t = actor?.flags?.['mech-foundry']?.taser, c = globalThis.game?.combat;
  return t && c?.started && t.combat === c.id && num(t.until) >= num(c.round) ? t : null;
}
/** Has a taser shut it down? */
export const taserDown = (actor) => !!taserState(actor)?.off;

/** After a taser's damage: its effect on the target. Adds to the card's notes. */
export async function taserEffect(target, { suit = false, troopers = [], rolls, notes }) {
  const type = target?.type, armor = armorTypeOf(type, target?.system ?? {}), name = target?.name;
  if (!type || type === 'infantry') return;
  if (['reactive', 'hardened', 'ferroLamellor'].includes(armor)) { notes.push(`${name}'s armor keeps the taser's charge out.`); return; }
  const mod = { reflective: type === 'battle_armor' ? 0 : 2, impact: 1, ablative: -2 }[armor] ?? 0, r = await rolled("2d6"), total = r.total + mod;
  rolls.push(r);
  const text = `${total}${mod ? ` with ${mod > 0 ? '+' : '−'}${Math.abs(mod)} for its armor` : ''}`;
  if (type === 'battle_armor') {
    if (suit && total < 9) { notes.push(`The taser doesn't get through the suit (${text}, 9+).`); return; }
    const all = baTroopers(target), hit = all.find(t => t.alive && troopers.includes(t.n));
    if (!hit) return;
    damageTrooper(hit, hit.capacity);
    const told = [], end = await afterLosses(target, troopersForWrite(all), { capacity: hit.capacity, lines: told });
    await writeUnit(target, { 'system.troopers': end.troopers });
    notes.push(end.stood ? `The taser goes through the suit${suit ? ` (${text}, 9+)` : ''}. ${told.join(' ')}.` : `The taser kills trooper #${hit.n}${suit ? ` (${text}, 9+)` : ''}.${told.length ? ` ${told.join(' ')}.` : ''}`);
    return;
  }
  const mech = type === 'mech', tough = mech || type === 'aerospace_fighter' || type === 'small_craft';
  const need = suit ? (mech ? 12 : 11) : tough ? 11 : 8, turns = suit || tough ? 3 : 4, off = total >= need, key = currentTurnKey();
  const state = off ? { off: true, mod: 0, heat: 0 } : { off: false, mod: suit ? 1 : 2, heat: suit || !tough ? 0 : 5 };
  notes.push(off ? `The taser SHUTS ${name} DOWN for ${turns} turns (${text}, ${need}+).`
    : `The taser scrambles ${name} for ${turns} turns: +${state.mod} on its attacks${state.heat ? `, ${state.heat} heat a turn` : ''} (${text}, ${need}+ shuts it down).`);
  if (!key) { notes.push('No combat is running: keep track of it by hand.'); return; }
  if (taserDown(target) && !off) return; // it can't get worse than that
  await writeUnit(target, { 'flags.mech-foundry.taser': { combat: game.combat.id, until: game.combat.round + turns, ...state },
    ...(off && ['mech', 'aerospace_fighter', 'small_craft'].includes(type) ? { 'system.conditions.shutdown': true } : {}) });
}

/** End Phase: what has worn off (GM's client). A reactor restarts in the next Heat Phase. */
export async function taserPhase(combat) {
  if (!game.user.isGM) return;
  for (const c of combat?.combatants ?? []) {
    const t = c.actor?.flags?.['mech-foundry']?.taser;
    if (t && (t.combat !== combat.id || num(t.until) <= num(combat.round))) await writeDoc(c.actor, { 'flags.mech-foundry.taser': null });
  }
}
