/**
 * Turn / phase keys for per-turn combat records (fired weapons, movement,
 * damage taken this phase). Outside a running combat there is no key and
 * those records don't apply.
 */

let forced = null;
/** Do something in a turn of its own: a round that is worked out (ground-battle.mjs), whatever the encounter is at. */
export async function inTurnOf(key, fn) { const was = forced; forced = key; try { return await fn(); } finally { forced = was; } }
/** Is a round being worked out? */
export const workedOut = () => !!forced;

/** Key identifying "this turn": the running combat's round, or null outside combat. */
export function currentTurnKey() {
  if (forced) return forced;
  const c = game.combat;
  return c?.started ? `${c.id}:${c.round}` : null;
}

/** Key identifying "this phase" of this turn, or null outside combat. */
export function currentPhaseKey() {
  if (forced) return `${forced}:0`;
  const c = game.combat;
  if (!c?.started) return null;
  const phase = c.getFlag?.('mech-foundry', 'phase') ?? 0;
  return `${c.id}:${c.round}:${phase}`;
}

/** Did this unit come down from the sky this turn (tw-drop.mjs)? It can't move or attack, and is 3 harder to hit. */
export const justDropped = (actor) => { const key = currentTurnKey(); return !!key && actor?.flags?.['mech-foundry']?.dropped?.key === key; };

/** Is it falling from a carrier in the air (tw-drop.mjs)? { altitude, id }: three altitudes lower every turn; null when it isn't, or is still too high up to matter. */
export function fallingOf(actor, combat = globalThis.game?.combat) {
  const list = combat?.flags?.['mech-foundry']?.drops, d = actor?.uuid && Array.isArray(list) ? list.find(x => x.uuid === actor.uuid) : null;
  return d && Number(d.alt) > 0 ? { id: d.id, altitude: Math.max(1, Number(d.alt) - 3 * Math.max(0, (Number(combat.round) || 0) - (Number(d.since) || 0))) } : null;
}
