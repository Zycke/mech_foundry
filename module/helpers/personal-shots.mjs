/**
 * What light, barriers and specialty rounds do to a personal attack (A Time of War
 * pp. 185-188, 236, 284-285). Pure functions; actor.mjs rolls.
 */
const num = (v) => Number(v) || 0;

/** Lighting: the modifier to anything done by sight (p. 236). */
export const LIGHT = {
  day: { label: 'Good light', mod: 0 },
  dim: { label: 'Dim (dusk, weak lighting)', mod: -1 },
  dark: { label: 'Dark (night with a moon or lamps)', mod: -2 },
  veryDark: { label: 'Very dark (moonless night, unlit interior)', mod: -3 },
  pitch: { label: 'Pitch black', mod: -4 }
};
/** The light a scene's darkness level stands for. */
export function sceneLight(scene) {
  const d = num(scene?.environment?.darknessLevel ?? scene?.darkness);
  return d >= 0.95 ? 'pitch' : d >= 0.75 ? 'veryDark' : d >= 0.5 ? 'dark' : d >= 0.25 ? 'dim' : 'day';
}
/** The modifier, 2 less against something within reach (but in dim light). */
export function lightMod(light, withinReach = false) {
  const mod = LIGHT[light]?.mod ?? 0;
  return mod && withinReach && light !== 'dim' ? Math.min(0, mod + 2) : mod;
}

/** Barriers by BAR (p. 187). */
export const BARRIERS = ['Cloth or paper', 'Window; compad', 'Safety glass; house wall or door', 'Office or ship wall or door; particleboard', 'Wooden or sheet metal outer wall; solid wood',
  "Ship's viewport; concrete furniture", 'Armored window', 'Industrial or military outer wall', 'Reinforced outer wall', "Vault door; 'Mech canopy", "Ship's bulkhead; solid rock"];

/** A weapon's AP against barriers: AET rounds half (rounded down), frangible ones and gel guns none, needlers 2 less. */
export function barrierAP(ap, effects = [], weaponName = '') {
  if (effects.includes('no-ap-barriers') || /gel gun/i.test(weaponName)) return 0;
  const half = effects.includes('half-ap-barriers') ? Math.floor(num(ap) / 2) : num(ap);
  return Math.max(0, half - (/needler/i.test(weaponName) ? 2 : 0));
}

/**
 * An attack's damage ({ ap, standardDamage, fatigueDamage, isSubduing }) after a barrier of
 * this BAR: what the BAR has over the attack's AP comes off AP and damage both (p. 188).
 */
export function throughBarrier(damage, bar, effects = [], weaponName = '') {
  const key = damage.isSubduing ? 'fatigueDamage' : 'standardDamage';
  const ap = barrierAP(damage.ap, effects, weaponName), less = Math.max(0, num(bar) - ap), left = Math.max(0, num(damage[key]) - less);
  const out = { ...damage, ap: Math.max(0, num(damage.ap) - less), [key]: left, barrier: { bar, ap, absorbed: num(damage[key]) - left } };
  if (!damage.isSubduing && !left) out.fatigueDamage = 0;
  return out;
}
/** The barrier an attack form names: its BAR, or null. */
export const barrierOf = (bar) => Number.isInteger(bar) && bar >= 0 && bar < BARRIERS.length ? bar : null;

/** Do these rounds blow the weapon up on a Fumble? (explosive and air-burst: the AP code X) */
export const misfires = (ammo) => ammo?.system?.ammoCategory === 'ballistics' && String(ammo.system.apFactorOverride ?? '').toUpperCase() === 'X';

/** Is this a guidance module for guided gyrojet and air-burst rounds, and does the shooter have one? */
export const hasGuidance = (actor) => !!actor?.items?.some?.(i => /guided rifle module/i.test(i.name) && i.system?.carryStatus !== 'stored');
