/**
 * ProtoMechs (Total Warfare; MegaMek's ProtoMek class): locations, internal
 * structure, movement, and how critical hits hamper movement and gunnery.
 * Plain rules without Foundry calls; damage is in tw-proto-damage.mjs.
 */
import { faultEffects } from "./tw-faults.mjs";
const num = (v) => Number(v) || 0;

/**
 * Locations in record-sheet order. `crits`: critical hits it can take (a
 * destroyed location counts as all of them); `pilot`: the most damage the pilot
 * takes from hits there; `shaded`: the critical hits that hurt the pilot.
 */
export const PROTO_LOCATIONS = [
  { key: 'head', label: 'Head', code: 'HD', crits: 2, pilot: 1, shaded: [2] },
  { key: 'torso', label: 'Torso', code: 'T', crits: 3, pilot: 3, shaded: [1, 2, 3] },
  { key: 'ra', label: 'Right Arm', code: 'RA', crits: 2, pilot: 1, shaded: [2] },
  { key: 'la', label: 'Left Arm', code: 'LA', crits: 2, pilot: 1, shaded: [2] },
  { key: 'legs', label: 'Legs', code: 'L', crits: 3, pilot: 1, shaded: [3] },
  { key: 'mainGun', label: 'Main Gun', code: 'MG', crits: 0, pilot: 0, shaded: [] }
];
export const PROTO_LOCATION = Object.fromEntries(PROTO_LOCATIONS.map(l => [l.key, l]));

export const isProto = (actor) => actor?.type === 'protomech';
export const isGlider = (actor) => actor?.system?.chassis === 'glider';

/** Internal structure by location for a weight and chassis (MegaMek ProtoMek.autoSetInternal). */
export function protoStructure(tons, { quad = false, mainGun = true } = {}) {
  const t = Math.floor(num(tons));
  const head = t <= 5 ? 1 : t <= 9 ? 2 : t <= 13 ? 3 : 4;
  const step = Math.max(0, Math.min(6, Math.floor(t / 2) - 1));
  const legs = quad ? [4, 5, 8, 9, 12, 13, 14][step] : 2 + step;
  return { head, torso: t, ra: quad ? 0 : head, la: quad ? 0 : head, legs, mainGun: mainGun ? (t > 9 ? 2 : 1) : 0 };
}

/** Is a location destroyed? */
export function protoGone(sys, key) {
  const s = sys?.structure?.[key];
  return num(s?.max) > 0 && num(s?.value) <= 0;
}

/** Critical hits in a location, a destroyed one counting as every hit. */
export function protoCrits(sys, key) {
  return protoGone(sys, key) ? PROTO_LOCATION[key].crits : Math.min(PROTO_LOCATION[key].crits, num(sys?.crits?.[key]));
}

/** Destroyed: torso gone or critically hit three times, or its (sheet-only) pilot killed. */
export function protoDestroyed(sys) {
  return protoGone(sys, 'torso') || protoCrits(sys, 'torso') >= 3 || (!sys?.pilot?.actorId && num(sys?.pilot?.hits) >= 6);
}

/** The location a weapon is mounted in, or null (body). */
export function protoWeaponLocation(weapon) {
  const l = String(weapon?.location ?? '').trim().toLowerCase();
  if (/^(main\s*gun|mg|maingun)$/.test(l)) return 'mainGun';
  if (/^(right arm|ra)$/.test(l)) return 'ra';
  if (/^(left arm|la)$/.test(l)) return 'la';
  if (/^(torso|t)$/.test(l)) return 'torso';
  if (/^(head|hd)$/.test(l)) return 'head';
  if (/^(legs?|l)$/.test(l)) return 'legs';
  return null;
}

/**
 * Current MP: { walk, run, jump, notes, reduced }. Leg criticals: −1, half, none
 * (a glider flies: torso criticals −1 / half, and −1 for each near miss); torso
 * criticals slow the jump jets the same way. A myomer booster doubles Walking MP.
 */
export function protoEffectiveMP(actor) {
  const sys = actor?.system ?? {};
  const base = num(sys.movement?.walk), jumpBase = num(sys.movement?.jump);
  const legs = protoCrits(sys, 'legs'), torso = protoCrits(sys, 'torso');
  const notes = [];
  const slowed = (mp, hits) => hits >= 3 ? 0 : hits === 2 ? Math.floor(mp / 2) : Math.max(0, mp - hits);
  let walk;
  if (isGlider(actor)) {
    walk = Math.max(0, slowed(base, Math.min(torso, 2)) - num(sys.wingHits));
    if (torso) notes.push('torso criticals');
    if (num(sys.wingHits)) notes.push(`wings −${num(sys.wingHits)}`);
  } else {
    walk = slowed(base, legs);
    if (legs) notes.push(legs >= 3 ? 'legs destroyed' : 'leg criticals');
  }
  const faults = faultEffects(actor);
  if (faults.mp) { walk = Math.max(Math.min(1, walk), walk - faults.mp); notes.push(`faults −${faults.mp}`); }
  const jump = Math.max(0, slowed(jumpBase, torso) - faults.jump);
  if (torso && jumpBase) notes.push('jump jets damaged');
  const booster = !!sys.gear?.booster && !sys.gear?.destroyed?.booster;
  return { walk, run: booster ? walk * 2 : Math.ceil(walk * 1.5), jump, notes, reduced: walk !== base || jump !== jumpBase };
}

/** To-hit penalties for its own attacks: every head critical, and those of the arm holding the weapon (the main gun: both). */
export function protoAttackMods(actor, weapon = null) {
  const sys = actor?.system, mods = [];
  const head = protoCrits(sys, 'head');
  if (head) mods.push({ key: 'sensors', label: 'Head criticals', value: head });
  const loc = weapon ? protoWeaponLocation(weapon) : null;
  const arms = loc === 'mainGun' ? protoCrits(sys, 'ra') + protoCrits(sys, 'la') : loc === 'ra' || loc === 'la' ? protoCrits(sys, loc) : 0;
  if (arms) mods.push({ key: 'actuators', label: 'Arm criticals', value: arms });
  return mods;
}

/** Why a weapon can't fire, or null. `firedIds`: the weapons already fired this turn. */
export function protoWeaponBlock(actor, weapon, firedIds = []) {
  const sys = actor.system, loc = protoWeaponLocation(weapon), name = weapon?.name || 'Weapon';
  if (loc && protoGone(sys, loc)) return `${name}'s location (${PROTO_LOCATION[loc].label}) is destroyed.`;
  // A quad has no arms to lose.
  if (loc === 'mainGun' && num(sys.structure?.ra?.max) > 0 && protoCrits(sys, 'ra') + protoCrits(sys, 'la') >= 4) return `${actor.name} has no arms left to fire its main gun.`;
  const others = (sys.weapons ?? []).filter(w => firedIds.includes(w.id));
  return protoVolleyConflict([weapon, ...others]) ? `${actor.name} can't fire its main gun and its arm weapons in the same turn.` : null;
}

/** Do these weapons mix the main gun with arm weapons (not allowed in one turn)? */
export function protoVolleyConflict(weapons) {
  const locs = weapons.map(protoWeaponLocation);
  return locs.includes('mainGun') && (locs.includes('ra') || locs.includes('la'));
}

/** Its weapons as they are now: without head sensors (two criticals) nothing reaches past medium range. */
export function protoWeapons(actor) {
  const list = actor?.system?.weapons ?? [];
  return protoCrits(actor?.system, 'head') < 2 ? list : list.map(w => ({ ...w, rangeL: w.rangeM, rangeE: 0 }));
}

/** Hit location for a 2D6 roll; null is a near miss. A missing arm or main gun: the legs / torso. */
export function protoHitLocation(total, sys) {
  const has = (key) => num(sys?.structure?.[key]?.max) > 0;
  if (total === 2) return has('mainGun') ? 'mainGun' : 'torso';
  if (total === 3 || total === 11) return null;
  if (total === 4) return has('ra') ? 'ra' : 'legs';
  if (total === 10) return has('la') ? 'la' : 'legs';
  if (total === 5 || total === 9) return 'legs';
  if (total === 12) return 'head';
  return 'torso';
}
