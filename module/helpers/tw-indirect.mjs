/**
 * Indirect fire (core rulebook p. 70; MegaMek ComputeToHit / Compute.findSpotter):
 * LRMs and 'Mech mortars reach a target they can't see through a friendly
 * spotter that can. +1 for firing indirectly, the spotter's own movement
 * modifier, +1 when the spotter attacks this turn, and the terrain as the
 * spotter sees it. A spotter pays +1 on its own attacks for the turn.
 * Partial cover doesn't count unless it is water or a building.
 * - Semi-guided rounds at a TAG-designated target need no spotter and ignore the
 *   terrain; Narc-capable missiles use the pod on the target as their spotter.
 * - 'Mech mortars can fire without a spotter at +2, and directly at +3.
 */
import { MODE_MODS, movedThisTurn, terrainMods } from "./tw-movement.mjs";
import { mapAttackTerrain, unitElevation } from "./tw-terrain.mjs";
import { narcPods, taggedThisTurn, weaponKind } from "./tw-weapons.mjs";
import { opposed } from "./tw-ecm.mjs";
import { firedThisTurn } from "./tw-combat.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { writeDoc } from "./gm-relay.mjs";

const num = (v) => Number(v) || 0;
const sum = (mods) => mods.reduce((t, m) => t + num(m.value), 0);

export const isMortar = (w) => /'?mech\s*mortar|mek\s*mortar/i.test(String(w?.name ?? ''));
/** Can this weapon lob its fire over what is in the way? */
export function firesIndirectly(w) {
  const n = String(w?.name ?? '');
  if (w?.id === 'platoon' || weaponKind(w) !== 'plain' || /streak|torpedo|\bLRT/i.test(n)) return false;
  return isMortar(w) || /\bN?LRM\b|\bMML\b|thunderbolt/i.test(n);
}

/** Can a unit see and report a target? Not when destroyed, shut down, out cold or flying past. */
function canSpot(actor) {
  const c = actor?.system?.conditions ?? {}, crew = actor?.system?.pilot ?? actor?.system?.crew ?? {};
  return !!actor && !unitDestroyed(actor) && !c.shutdown && !crew.unconscious && !narcPods(actor, 'haywire').length && !(num(actor.system?.flight?.altitude) > 0);
}

/** What the spotter's own movement adds (infantry: nothing). */
export function spotterMoveMod(actor) {
  if (['infantry', 'battle_armor'].includes(actor?.type)) return null;
  const mode = movedThisTurn(actor).mode, value = MODE_MODS[mode] ?? 0;
  return value ? { label: `Spotter ${{ walked: 'walked', ran: 'ran', jumped: 'jumped' }[mode] ?? mode}`, value } : null;
}

/**
 * The units that can spot a target for this attacker, best first:
 * [{ id, name, actor, map (terrain as it sees it), mods, total }].
 */
export function spottersFor(attackerToken, target, tokens = globalThis.canvas?.tokens?.placeables ?? []) {
  tokens = tokens.filter(t => t.actor?.system?.attached?.mode !== 'inside');
  const to = target?.center, out = [];
  if (!attackerToken?.center || !to) return out;
  for (const t of tokens) {
    if (t === attackerToken || t === target || !t?.center || !canSpot(t.actor) || opposed(t, attackerToken)) continue;
    const map = mapAttackTerrain(t.actor, target.actor ?? null, t.center, to,
      { attackerElevation: unitElevation(t.actor, t.document), targetElevation: target.actor ? unitElevation(target.actor, target.document) : 0 });
    // What is lobbed in ignores partial cover, but for water and buildings.
    if (map) map.partialCover = !!map.solidCover;
    if (map && (map.line.heightBlocked || map.line.woodsBlocked || map.attackerSubmerged !== map.targetSubmerged)) continue;
    const move = spotterMoveMod(t.actor), busy = Object.keys(firedThisTurn(t.actor)).length > 0;
    const mods = [move, busy && { label: 'Spotter attacks this turn', value: 1 }].filter(Boolean);
    out.push({ id: t.document?.id ?? t.id ?? t.actor.uuid, name: t.name || t.actor.name, actor: t.actor, map, mods, total: sum(mods) + (map ? sum(terrainMods(map)) : 0) });
  }
  return out.sort((a, b) => a.total - b.total);
}

/**
 * How one weapon's indirect shot differs from the direct one in the dialog:
 * { mods } to add to its own, or { why } when it can't be made.
 * @param {object} o
 * @param {object|null} o.spotter   an entry of spottersFor
 * @param {object|null} o.map       the attacker's own view (its terrain modifiers are in the shared ones)
 * @param {number} o.terrain        what the shared modifiers count for terrain
 */
export function indirectShot(weapon, munition, targetActor, { spotter = null, map = null, terrain = 0, narcECM = false } = {}) {
  if (!firesIndirectly(weapon)) return { why: `${weapon?.name || 'It'} can't fire indirectly` };
  const turn = currentTurnKey();
  const swap = (seen, label) => { const v = seen - terrain; return v ? [{ label, value: v }] : []; };
  const own = map ? sum(terrainMods({ targetWoods: map.targetWoods, partialCover: map.waterCover })) : 0;
  const base = [{ label: 'Indirect fire', value: 1 }];
  if (munition === 'semiguided' && taggedThisTurn(targetActor, turn)) return { mods: [...base, ...swap(0, 'Semi-guided at a TAG-designated target: no terrain')], by: 'TAG' };
  if (weapon.guidance === 'narc' && narcPods(targetActor).length && !narcECM) return { mods: [...base, ...swap(own, 'Terrain: only what the target stands in')], by: 'the Narc pod' };
  if (spotter) return { mods: [...base, ...spotter.mods, ...(spotter.map || map ? swap(spotter.map ? sum(terrainMods(spotter.map)) : 0, `Terrain as ${spotter.name} sees it`) : [])], by: spotter.name };
  if (isMortar(weapon)) return { mods: [...base, { label: 'No spotter', value: 2 }, ...swap(own, 'Terrain: only what the target stands in')], by: 'nobody' };
  return { why: 'no friendly unit can see the target to spot for it' };
}

/** The spotter reports the target: +1 on its own attacks for the rest of the turn. */
export async function markSpotting(actor) {
  const key = currentTurnKey();
  if (!actor || !key || isSpotting(actor)) return false;
  return writeDoc(actor, { 'flags.mech-foundry.spotting': { key } });
}
export const isSpotting = (actor) => !!currentTurnKey() && actor?.flags?.['mech-foundry']?.spotting?.key === currentTurnKey();
