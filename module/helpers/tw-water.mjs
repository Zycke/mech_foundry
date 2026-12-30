/**
 * Fighting in and under water (BattleTech core rulebook pp. 62, 77, 98, 127):
 * - A 'Mech in depth 2 water, or prone in depth 1, is under water; standing in
 *   depth 1 only its legs are.
 * - Under water only energy weapons and torpedoes fire, and only at something
 *   under water too; an energy weapon's range brackets count one further (its
 *   long range is out of reach). A 'Mech standing in depth 1 is hit in the legs.
 * - Damage to a place under water may breach it: 2D6, 4 or less (HarJel keeps it
 *   sealed while armor is left, HarJel II and III make it 2 or less); with its
 *   armor gone it floods at once. What is in it stops working, a leg counts as
 *   destroyed, a side torso takes its arm along, a flooded center torso ends the
 *   'Mech and a flooded head the warrior.
 * - Physical attacks do half their damage to a place under water.
 * - Without life support, a warrior under water takes a hit in every End Phase.
 */
import { hexAt, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { actorToken, resolveDamageAgainst } from "./tw-combat.mjs";
import { damageKind } from "./tw-armor.mjs";
import { mechWeaponLocation } from "./tw-mech-locations.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { postCard } from "./tw-falls.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { warriorDamage } from "./tw-psr.mjs";
import { CREW_DAMAGE, applyCrewDamage } from "./atow-conversion.mjs";

const num = (v) => Number(v) || 0;
export const LEGS = ['ll', 'rl'], EVERYWHERE = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'];

/** The locations of a 'Mech that are under water where it stands. */
export function wetLocations(actor, doc = actorToken(actor).token?.document) {
  if (actor?.type !== 'mech' || !doc) return [];
  const regions = terrainRegions(doc.parent ?? undefined);
  if (!regions.some(r => r.terrain === 'water')) return [];
  const hex = hexAt(tokenCenter(doc), regions);
  if (!hex.water || hex.ice || hex.bridge || hex.depth < 1 || unitElevation(actor, doc) > 0) return [];
  return hex.depth >= 2 || actor.system.conditions?.prone ? EVERYWHERE : LEGS;
}

export const isTorpedo = (w) => /torpedo|\b(LRT|SRT|NLRT)\b/i.test(String(w?.name ?? ''));
const seaEnergy = (w) => damageKind(w) === 'energy';
/** An energy weapon's ranges under water: short counts as medium, medium as long. */
const seaRanges = (w) => ({ ...w, rangeS: 0, rangeM: num(w.rangeS ?? w.short), rangeL: num(w.rangeM ?? w.medium), rangeE: 0 });

/**
 * What water does to one weapon's shot (`map`: mapAttackTerrain):
 * { block: why it can't, weapon: as it fires there, legsOnly }, or null away from water.
 */
export function waterShot(map, actor, weapon) {
  if (!map || !(map.attackerDepth || map.targetDepth || map.attackerSubmerged || map.targetSubmerged || isTorpedo(weapon))) return null;
  const leg = actor?.type === 'mech' && LEGS.includes(mechWeaponLocation(weapon)), under = map.attackerSubmerged || (leg && map.attackerDepth === 1);
  if (!under) return map.targetSubmerged ? { block: `the target is under water (depth ${map.targetHex.depth})` } : isTorpedo(weapon) ? { block: 'torpedoes are fired under water' } : null;
  if (!isTorpedo(weapon) && !seaEnergy(weapon)) return { block: `${leg && !map.attackerSubmerged ? 'its leg is' : 'it is'} under water, where only energy weapons and torpedoes fire` };
  if (!map.targetSubmerged && !map.targetDepth) return { block: `${leg && !map.attackerSubmerged ? 'its leg is' : 'it is'} under water, and shots don't cross the surface` };
  return { weapon: seaEnergy(weapon) ? seaRanges(weapon) : weapon, legsOnly: !map.targetSubmerged };
}

/** Units whose unarmored places are under water flood; in the End Phase a warrior without air is hurt (GM's client). */
export async function floodPhase(combat, { end = false } = {}) {
  if (!game.user.isGM) return;
  const seen = new Set();
  for (const c of combat?.combatants ?? []) {
    const actor = c.actor, doc = c.token ?? actor?.getActiveTokens?.()[0]?.document;
    if (actor?.type !== 'mech' || !doc || seen.has(actor.uuid) || unitDestroyed(actor)) continue;
    seen.add(actor.uuid);
    const wet = wetLocations(actor, doc);
    if (!wet.length) continue;
    const rolls = [], notes = [], frags = [], flooded = actor.flags?.['mech-foundry']?.breached ?? [], a = actor.system.armor ?? {}, s = actor.system.structure ?? {};
    const open = wet.some(l => !flooded.includes(l) && num(s[l]?.value) > 0 && unarmored(a, l));
    beginRecording();
    if (open) frags.push(await resolveDamageAgainst(actor, 'front', [], rolls, actor.name, { noIntercept: true, kind: 'fall' }));
    if (end && wet.length === EVERYWHERE.length && num(actor.system.systemHits?.lifeSupport) > 0) {
      const crew = foundry.utils.deepClone(actor.system.pilot ?? {}), linked = crew.actorId ? game.actors.get(crew.actorId) : null;
      if (num(crew.hits) < 6) {
        notes.push(`${actor.name} is under water with its life support gone.`, ...await warriorDamage(crew, 1, { linked: !!linked, rolls, source: 'no air' }));
        if (await writeDoc(actor, { 'system.pilot': crew }) && linked) await applyCrewDamage(linked, CREW_DAMAGE.pilotHit);
      }
    }
    if (frags.length || notes.length) await postCard(actor, 'Under Water', { results: [], notes, frags, icon: 'fa-water' }, rolls);
  }
}

const REAR = { ct: 'ctRear', lt: 'ltRear', rt: 'rtRear' };
/** Is a location without armor on either side? */
export const unarmored = (armor, loc) => num(armor[loc]?.value) <= 0 || (!!REAR[loc] && num(armor[REAR[loc]]?.max) > 0 && num(armor[REAR[loc]]?.value) <= 0);
