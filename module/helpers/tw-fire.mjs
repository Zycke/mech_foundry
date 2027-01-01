/**
 * Weapons and fire (Tactical Operations; MegaMek WeaponType.getFireTN,
 * tryIgniteHex): a weapon can be fired at the ground to set it alight, and a
 * shot that misses a unit standing in something that burns may do so by
 * accident. New fires are terrain regions one hex across (tw-ground.mjs).
 */
import { rolled } from "./dice.mjs";
import { hexAt, terrainRegions, unitElevation } from "./tw-terrain.mjs";
import { actorToken, fireWeapons, unitWeapons } from "./tw-combat.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { munitionKeys, weaponKind } from "./tw-weapons.mjs";


/** Can missed shots start fires here (world setting)? */
export function fireOn() {
  try { return game.settings.get("mech-foundry", "weaponFires") !== false; } catch { return true; }
}

/** Is there anything here that burns? Not under water, and not twice. */
export const burnable = (hex) => !!hex && !!(hex.woods || hex.fields || hex.building || hex.industrial) && !hex.fire && !hex.bridge && !(hex.water && hex.depth > 0);

const NO_FIRE = /gauss|\bhag\b|rail\s*gun|magshot|silver bullet|narc|\btag\b|\bc3\b|extinguisher|anti-?missile|\bams\b|recoilless|bomb rack|mine/i;
/** The number that sets the ground alight with this weapon (0: always), or null when it can't start a fire. */
export function fireTN(weapon, munition = '') {
  const n = String(weapon?.name ?? '');
  if (munition === 'inferno') return 0;
  if (weapon?.id === 'platoon') return weapon.flame ? 4 : null;
  if (/plasma/i.test(n)) return 0;
  if (weaponKind(weapon) === 'flamer') return 4;
  if (NO_FIRE.test(n)) return null;
  if (/needler|firedrake/i.test(n)) return 6;
  // Small and micro lasers don't have the power, unless they pulse.
  if (/\b(small|micro)\b/i.test(n) && /laser/i.test(n) && !/pulse|heavy/i.test(n)) return null;
  return /laser|\bppc\b|blazer|particle/i.test(n) ? 7 : 9;
}

/** What the ground adds to that number: [{ label, value }]. */
export function fireMods(hex) {
  const cls = { light: -2, medium: -1, heavy: 0, hardened: 1 }[hex.buildingRec?.buildingClass];
  return [hex.jungle && ['jungle', 1], hex.snow === 'deep' && ['deep snow', 2], hex.fields && ['fields', -1], hex.building && cls && [`${hex.buildingRec.buildingClass} building`, cls]]
    .filter(Boolean).map(([label, value]) => ({ label, value }));
}

/**
 * Does this shot start a fire at `p`? `accident`: a miss — it needs a 3 or less
 * first, then rolls at +2, and never lights a building or snow-covered ground.
 * Returns the line for the card, or '' when nothing worth telling happened.
 */
export async function tryIgnite(scene, p, weapon, munition, rolls, { accident = false } = {}) {
  if (!scene || !p) return '';
  const hex = hexAt(p, terrainRegions(scene)), tn = fireTN(weapon, munition), always = tn === 0;
  if (tn === null) return accident ? '' : `${weapon.name} can't start a fire.`;
  if (accident ? !burnable(hex) || hex.building || !!hex.snow : !burnable(hex) && !(munition === 'inferno' && !hex.fire && !(hex.water && hex.depth > 0)))
    return accident ? '' : hex.fire ? 'It is already burning there.' : 'Nothing there will burn.';
  if (accident) {
    const slip = await rolled("2d6");
    rolls.push(slip);
    if (slip.total > 3) return '';
  }
  const mods = fireMods(hex), need = always ? 0 : tn + mods.reduce((t, m) => t + m.value, 0) + (accident ? 2 : 0);
  let how = always ? 'without fail' : '';
  if (!always) {
    const roll = await rolled("2d6");
    rolls.push(roll);
    how = `${roll.total} vs ${need}+${mods.length ? ` (${mods.map(m => `${m.label} ${m.value > 0 ? '+' : '−'}${Math.abs(m.value)}`).join(', ')})` : ''}`;
    if (roll.total < need) return `${accident ? 'The missed shot starts no fire' : "It doesn't catch fire"}: ${how}.`;
  }
  const { changeGround } = await import("./tw-ground.mjs");
  const lit = await changeGround(scene, p, 'fire');
  return `${accident ? 'The missed shot sets the ground alight' : 'It catches fire'} (${how})${lit ? '' : ' — draw a Fire terrain region there (no GM online)'}.`;
}

/** After a missed shot at a unit on the ground: may it start a fire? */
export async function strayFire(target, weapon, munition, rolls) {
  const doc = target?.document, actor = target?.actor;
  if (!fireOn() || !doc?.parent || !actor || !target.center || unitElevation(actor, doc) > 0) return '';
  return tryIgnite(doc.parent, target.center, weapon, munition, rolls, { accident: true });
}

/** A stand-in "token" for a patch of ground (the fire dialog uses its name and centre). */
export const groundTarget = (scene, p, name, more = {}) => ({ name, actor: null, center: p, document: { elevation: 0, rotation: 0, parent: scene }, ground: { scene, p, ...more } });

/** Pick a hex on the map to set alight, then fire at it. */
export async function setFire(actor) {
  const { token, ambiguous } = actorToken(actor);
  if (ambiguous) { ui.notifications.warn(`${actor.name} has several tokens on this scene: select the one that is firing.`); return null; }
  if (!token) { ui.notifications.warn(`${actor.name} needs a token on this scene.`); return null; }
  const able = unitWeapons(actor).filter(w => fireTN(w) !== null || munitionKeys(w).includes('inferno'));
  if (!able.length) { ui.notifications.warn(`${actor.name} has no weapon that starts fires.`); return null; }
  const { AOEHelper } = await import("./aoe-helper.mjs"), scene = token.document?.parent ?? canvas.scene;
  const at = await AOEHelper._placeRegionInteractive({ name: 'Set fire', color: '#ff8c1a', shape: { type: 'circle', x: 0, y: 0, radius: sceneHexPixels(scene) / 2 },
    hint: 'Place the hex to set on fire: click to confirm, right-click or Escape to cancel.' });
  if (!at) return null;
  const hex = hexAt(at, terrainRegions(scene));
  if (hex.fire) { ui.notifications.warn('It is already burning there.'); return null; }
  if (!burnable(hex) && !able.some(w => munitionKeys(w).includes('inferno'))) { ui.notifications.warn('Nothing there will burn: fire needs woods, jungle, fields, a building or an industrial zone.'); return null; }
  return fireWeapons(actor, [], { target: groundTarget(scene, { x: at.x, y: at.y }, 'the ground (set fire)') });
}
