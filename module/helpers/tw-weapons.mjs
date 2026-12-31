/**
 * Per-weapon special rules (BattleTech core rulebook pp. 180–207; what it leaves
 * out follows Total Warfare and MegaMek's weapon handlers):
 *
 * - Ultra autocannon: single or double rate. Double rate spends 2 shots and 2×
 *   heat; on a hit the Cluster Hits Table's 2 column gives 1 or 2 hits, each its
 *   own hit location. It doesn't jam.
 * - Rotary autocannon: 1–6 shots (ammo and heat per shot), cluster column = shots.
 *   Jams on a natural to-hit roll of 2 (2–3 shots), ≤3 (4–5) or ≤4 (6); the shots
 *   fired still count. It is cleared with 2D6 ≥ Gunnery + 3 in a turn its unit
 *   stands or walks. The first critical hit on any autocannon leaves it working.
 * - LB-X autocannon: slug (a normal autocannon) or cluster ammunition: −1 to-hit
 *   (−2 more at anything flying), Cluster Hits Table by the cannon's size, 1 point per pellet.
 * - Artemis IV: +2 on the cluster roll; Artemis V: +3, and −1 to hit (LRM, SRM,
 *   MML). Narc-capable missiles at a target carrying a Narc pod: −1 to hit and +2.
 *   None of it for indirect fire. MRMs −1 on the cluster roll (not with Apollo).
 * - Anti-missile system: automatically engages the first two missile attacks
 *   against its unit each turn: −4 on the cluster roll, and less than 2 is no
 *   missile at all (a Streak rolls as 11 − 4 = 7); a lone missile it shoots down on
 *   a 4+ (1D6). Each time 1 shot of ammo and its heat.
 * - Flamer: its damage, and as much heat to a unit that tracks heat (ER flamers 1).
 *   External heat is capped at 15 per turn.
 * - Narc / iNarc: a hit attaches a pod (no damage). TAG: a hit designates the
 *   target for this turn.
 * - One-shot weapons fire once, then are spent.
 * - Special munitions, each counted apart from the weapon's standard rounds
 *   (a blank count = none carried; MegaMek's rules):
 *   - Inferno SRM: no damage. Each missile that hits (cluster roll) adds 2 heat
 *     to a 'Mech or fighter (external heat, 15 a turn at most); against a
 *     vehicle each missile rolls on the critical hits table at −2; battle armor
 *     takes 1 damage per 3 missiles; conventional infantry lose 3 troopers per
 *     missile (every missile hits); a building takes 2 per missile.
 *   - Semi-guided LRM: −1 on the cluster roll. Against a target TAG-designated
 *     this turn +2 instead, partial cover doesn't count and other terrain counts 2
 *     less; fired indirectly, see tw-indirect.mjs.
 *   - Precision AC: the target movement modifier is reduced by up to 2.
 *   - Armor-piercing AC: a hit the armor stops still rolls for a
 *     critical hit, at −3 (AC/2), −2 (AC/5) or −1 (AC/10 and 20).
 *   - Armor-piercing kin: tandem-charge SRMs roll for a critical at −2 the same way.
 *   - Flak AC: the cannon's size on the Cluster Hits Table, 5-point groups, −2 to hit
 *     anything flying. Caseless AC: twice the rounds, but a natural 2 ruins the feed.
 *     Fléchette AC: full damage to conventional infantry, half to anything else.
 *   - Acid SRM: −1 on the cluster roll; 3 a missile, whatever the armor would stop,
 *     where 3+ points of reactive, reflective, ballistic-reinforced or ferro-lamellor
 *     armor are left. Fragmentation LRM / SRM: every missile's damage to conventional
 *     infantry, nothing to anything else.
 *   - Swarm LRM: missiles that miss fly on to another unit in that hex or next to it.
 *   - Smoke LRM / SRM: fired at a hex (tw-smoke.mjs).
 *   (BattleTech core rulebook pp. 190–194; what it leaves out follows MegaMek.)
 * - Damage by range (Heavy Gauss, Snub-Nose PPC, variable-speed pulse lasers,
 *   the last with −3 / −2 / −1 to-hit too); plasma weapons' heat; targeting
 *   computers and aimed shots: see the sections below.
 * The cluster roll is clamped to 2–12 after modifiers.
 */

import { damageKind } from "./tw-armor.mjs";
import { locationGone, mechWeaponLocation } from "./tw-mech-locations.mjs";
import { behindShield } from "./tw-mech-gear.mjs";

const num = (v) => Number(v) || 0;

/** Rules family of a weapon, by name. */
export function weaponKind(w) {
  const n = String(w?.name ?? '');
  // A platoon's attack: flame-based weapons can heat a target up; nothing else about its name counts.
  if (w?.id === 'platoon') return w.flame ? 'flamer' : 'plain';
  if (/\brotary\b|\bRAC\s*\/?\s*\d/i.test(n)) return 'rotary';
  if (/\bultra\b|\bUAC\s*\/?\s*\d/i.test(n)) return 'ultra';
  if (/\bLB\s*-?\s*\d+\s*-?\s*X\b/i.test(n)) return 'lbx';
  if (/anti-?missile|\bAMS\b/i.test(n)) return 'ams';
  if (/flamer/i.test(n)) return 'flamer';
  if (/narc/i.test(n) && !/capable/i.test(n)) return 'narc';
  if (/\bTAG\b/.test(n)) return 'tag';
  return 'plain';
}

/** Missile launchers that take Artemis / Narc guidance (LRM, SRM, MML — not Streak, ATM, MRM). */
export function guidable(w) {
  const n = String(w?.name ?? '');
  return num(w?.clusterSize) > 0 && !w?.streak && /\b(LRM|SRM|MML)\b|\bLR[MT]\s*\d|\bSR[MT]\s*\d/i.test(n) && !/streak/i.test(n);
}

/** Missile attacks an anti-missile system can engage (cluster missiles, incl. Streak and rockets; not LB-X, Hyper-Assault Gauss or mortars). */
export function isMissileAttack(w) {
  const kind = weaponKind(w);
  if (['lbx', 'ultra', 'rotary', 'narc', 'tag', 'ams', 'flamer'].includes(kind) || w?.infClass === 'clusterBallistic') return false;
  return num(w?.clusterSize) > 0 && !/mortar|machine gun|\bHAG\b|hyper-?assault/i.test(String(w?.name ?? ''));
}

/** An autocannon's rating ("Light AC/5" → 5): the cluster column of its flak rounds. */
export const acSize = (w) => num(String(w?.name ?? '').match(/(\d+)/)?.[1]) || num(w?.damage);

/** LB-X size (its cluster column): "LB 10-X AC" → 10. */
export function lbxSize(w) {
  const m = String(w?.name ?? '').match(/LB\s*-?\s*(\d+)/i);
  return m ? num(m[1]) : num(w?.damage);
}

/**
 * Fire-dialog modes for a weapon: [{ value, label }] (first is the default),
 * or [] when it has only one way to fire.
 */
export function fireModes(w, targetActor = null) {
  switch (weaponKind(w)) {
    case 'ultra': return [{ value: '1', label: 'Single' }, { value: '2', label: 'Double rate (2 shots)' }];
    case 'rotary': return [1, 2, 3, 4, 5, 6].map(n => ({ value: String(n), label: `${n} shot${n === 1 ? '' : 's'}` }));
    case 'lbx': {
      // Only the ammunition it has left (both when it doesn't track any).
      const modes = [{ value: 'slug', label: 'Slug' }, { value: 'cluster', label: 'Cluster (−1)' }];
      const left = modes.filter(m => shotsLeft(w, m.value) > 0);
      return String(w?.ammoType ?? '').trim() && left.length ? left : modes;
    }
    // (A platoon's flame weapons choose; a unit's flamers do both.)
    case 'flamer': return w?.id === 'platoon' && (tracksHeat(targetActor) || !targetActor) ? [{ value: 'damage', label: 'Damage' }, { value: 'heat', label: 'Heat' }] : [];
    case 'narc': return podModes(w);
    default: return munitionModes(w);
  }
}

/* -------------------------------------------- */
/*  Special munitions                           */
/* -------------------------------------------- */

const isSRM = (n) => /\bSRM\s*-?\s*\d|\bSRM\b|\bMML\b/i.test(n) && !/streak|torpedo|\bSRT/i.test(n);
const isLRM = (n) => /\bLRM\s*-?\s*\d|\bLRM\b|\bMML\b/i.test(n) && !/streak|torpedo|\bLRT/i.test(n);
// Standard, light and ProtoMech autocannons (not Ultra / Rotary / LB-X / hyper-velocity).
const isStandardAC = (w) => weaponKind(w) === 'plain' && /\bAC\s*\/?\s*\d|autocannon|\bLAC\b|\bPAC\b/i.test(String(w?.name ?? ''))
  && !/hyper|\bHVAC|ultra|rotary|\bLB\b/i.test(String(w?.name ?? ''));

/** Any autocannon: standard, light, LB-X, Ultra, rotary, ProtoMech. */
export const isAutocannon = (w) => ['ultra', 'rotary', 'lbx'].includes(weaponKind(w)) || isStandardAC(w);

/** Special munitions: the weapon field holding its shots, and which weapons fire it. */
export const MUNITIONS = {
  inferno: { field: 'infernoAmmo', label: 'Inferno', short: 'Inf', applies: (w) => guidable(w) && isSRM(String(w?.name ?? '')) },
  semiguided: { field: 'sgAmmo', label: 'Semi-guided', short: 'SG', applies: (w) => guidable(w) && isLRM(String(w?.name ?? '')) },
  precision: { field: 'precisionAmmo', label: 'Precision', short: 'Prec', applies: isStandardAC },
  ap: { field: 'apAmmo', label: 'Armor-piercing', short: 'AP', applies: isStandardAC },
  flak: { field: 'flakAmmo', label: 'Flak', short: 'Flak', applies: isStandardAC },
  caseless: { field: 'caselessAmmo', label: 'Caseless', short: 'Csls', applies: isStandardAC },
  flechette: { field: 'flechetteAmmo', label: 'Fléchette', short: 'Flec', applies: isStandardAC },
  acid: { field: 'acidAmmo', label: 'Acid', short: 'Acid', applies: (w) => guidable(w) && isSRM(String(w?.name ?? '')) },
  tandem: { field: 'tandemAmmo', label: 'Tandem-charge', short: 'Tand', applies: (w) => guidable(w) && isSRM(String(w?.name ?? '')) },
  frag: { field: 'fragAmmo', label: 'Fragmentation', short: 'Frag', applies: (w) => guidable(w) && !/torpedo|\b[LS]RT/i.test(String(w?.name ?? '')) },
  swarm: { field: 'swarmAmmo', label: 'Swarm', short: 'Swrm', applies: (w) => guidable(w) && isLRM(String(w?.name ?? '')) },
  // Laid on a hex (tw-mines.mjs, tw-smoke.mjs), and artillery rounds (tw-artillery.mjs): never offered against a unit.
  thunder: { field: 'thunderAmmo', label: 'Thunder', short: 'Thun', ground: true, applies: (w) => guidable(w) && isLRM(String(w?.name ?? '')) },
  homing: { field: 'homingAmmo', label: 'Homing', short: 'Hom', ground: true, applies: (w) => isArtillery(w) && /arrow|long tom|sniper/i.test(w.name) },
  fascam: { field: 'fascamAmmo', label: 'FASCAM (mines)', short: 'Mine', ground: true, applies: (w) => isArtillery(w) && !/cruise|tube/i.test(w.name) },
  smoke: { field: 'smokeAmmo', label: 'Smoke', short: 'Smk', ground: true, applies: (w) => isArtillery(w) ? !/cruise|tube/i.test(w.name) : guidable(w) && !/torpedo|\b[LS]RT/i.test(String(w?.name ?? '')) },
  inferno4: { field: 'inferno4Ammo', label: 'Inferno IV', short: 'Inf4', ground: true, applies: (w) => isArtillery(w) && /arrow/i.test(w.name) }
};

/** An artillery piece that fires missions at a hex (not an artillery cannon). */
export const isArtillery = (w) => !w?.ap && /\b(arrow\s*iv|long\s*tom|sniper|thumper|cruise\s*missile|tube\s*artillery)\b/i.test(String(w?.name ?? '')) && !/rifle/i.test(w.name) && !isArtilleryCannon(w);
/** An artillery cannon: fired like any other gun, with a blast where the shell lands. */
export const isArtilleryCannon = (w) => /\b(long\s*tom|sniper|thumper)\b.*cannon/i.test(String(w?.name ?? ''));
/** Mine dispensers lay mines where the unit stands. */
export const isDispenser = (w) => /mine\s*dispenser/i.test(String(w?.name ?? ''));

/** Munitions this weapon can fire: [key]. */
export function munitionKeys(w) {
  return Object.keys(MUNITIONS).filter(k => MUNITIONS[k].applies(w));
}

/** Shots of a special munition the weapon carries, or null when it carries none (blank). */
export function munitionShots(w, key) {
  const v = w?.[MUNITIONS[key]?.field];
  return v === undefined || v === null || String(v).trim() === '' ? null : num(v);
}

/** The munition a fire mode selects ('inferno' …), or null for standard rounds. */
export function munitionOf(w, mode) {
  return MUNITIONS[mode] && MUNITIONS[mode].applies(w) ? mode : null;
}

/**
 * Fire-dialog choices for a weapon carrying special munitions with shots left:
 * standard rounds (while they last) first, then each munition.
 */
function munitionModes(w) {
  const special = munitionKeys(w).filter(k => !MUNITIONS[k].ground && num(munitionShots(w, k)) > 0)
    .map(k => ({ value: k, label: `${MUNITIONS[k].label} (${munitionShots(w, k)})` }));
  if (!special.length) return [];
  return num(w?.ammo) > 0 ? [{ value: 'std', label: `Standard (${num(w.ammo)})` }, ...special] : special;
}

/** Are an LB-X autocannon's cluster rounds counted apart from its slugs? */
const clusterCounted = (w) => weaponKind(w) === 'lbx' && String(w?.clusterAmmo ?? '').trim() !== '';

/** The weapon field a fire mode draws its shots from ('ammo', 'clusterAmmo', 'infernoAmmo' …). */
export function ammoField(w, mode) {
  const m = munitionOf(w, mode);
  if (m) return MUNITIONS[m].field;
  return mode === 'cluster' && clusterCounted(w) ? 'clusterAmmo' : 'ammo';
}

/** Shots left of the ammunition a fire mode uses. */
export const shotsLeft = (w, mode) => Math.max(0, num(w?.[ammoField(w, mode)]));

/**
 * Every count of ammunition a weapon carries: [{ field, key, shots }] — standard
 * rounds first (key null), LB-X cluster rounds ('cluster') and special munitions.
 */
export function ammoPools(w) {
  return [{ field: 'ammo', key: null, shots: Math.max(0, num(w?.ammo)) },
    ...(clusterCounted(w) ? [{ field: 'clusterAmmo', key: 'cluster', shots: Math.max(0, num(w.clusterAmmo)) }] : []),
    ...munitionKeys(w).filter(k => munitionShots(w, k) !== null).map(k => ({ field: MUNITIONS[k].field, key: k, shots: Math.max(0, munitionShots(w, k)) }))];
}

/** Any ammunition left for the weapon (standard, LB-X cluster or a special munition)? */
export function hasAnyAmmo(w) {
  return ammoPools(w).some(p => p.shots > 0);
}

/** Armor-piercing critical roll modifier by autocannon size (−3 AC/2, −2 AC/4 and 5, −1 above). */
export function apCritMod(w) {
  const size = acSize(w);
  return size <= 2 ? -3 : size <= 5 ? -2 : -1;
}

/**
 * To-hit changes from the munition and guidance: precision takes up to 2 off the
 * target movement modifier; flak and LB-X cluster rounds −2 at a flier;
 * semi-guided rounds at a TAG-designated target ignore partial cover and 2 points of
 * other terrain; Artemis V and Narc-capable missiles −1 (not indirectly).
 * @param {number} o.targetMove  the target movement modifier in the attack
 * @param {number} o.terrain     what terrain other than partial cover adds
 * @param {boolean} o.cover      partial cover the missiles can ignore (not water or a building)
 * @param {boolean} o.indirect   lobbed over what is in the way
 */
export function munitionToHit(w, mode, { targetMove = 0, tagged = false, flying = false, terrain = 0, cover = false, indirect = false, target = null, ew = null } = {}) {
  const m = munitionOf(w, mode);
  if (m === 'precision' && targetMove > 0) return [{ label: 'Precision ammunition', value: -Math.min(2, targetMove) }];
  if ((m === 'flak' || (weaponKind(w) === 'lbx' && mode === 'cluster')) && flying) return [{ label: 'Flak against a flier', value: -2 }];
  if (m === 'semiguided' && tagged && !indirect) {
    const less = Math.min(2, Math.max(0, num(terrain))) + (cover ? 1 : 0);
    return less ? [{ label: 'Semi-guided vs TAG', value: -less }] : [];
  }
  if (m || indirect || !guidable(w)) return [];
  if (w.guidance === 'artemis5' && !ew?.artemisECM) return [{ label: 'Artemis V', value: -1 }];
  if (w.guidance === 'narc' && narcPods(target).length && !ew?.narcECM) return [{ label: 'Narc pod on target', value: -1 }];
  return [];
}

/** Shots a firing spends (ammo and heat multiply by this). */
export function shotsFor(w, mode) {
  const kind = weaponKind(w);
  if (kind === 'ultra' || kind === 'rotary') return Math.max(1, Math.min(kind === 'ultra' ? 2 : 6, num(mode) || 1));
  return 1;
}

/** Does the attack jam the weapon? (natural = the unmodified 2D6 to-hit roll) */
export function jams(w, mode, natural) {
  const kind = weaponKind(w);
  const shots = shotsFor(w, mode);
  if (munitionOf(w, mode) === 'caseless') return natural === 2;
  if (kind === 'rotary') return natural <= racJamThreshold(shots);
  return false;
}

/** Rotary AC jam threshold by shots fired (MegaMek RACHandler). */
export function racJamThreshold(shots) {
  return shots >= 6 ? 4 : shots >= 4 ? 3 : shots >= 2 ? 2 : 0;
}

/** The weapon's to-hit modifier from its mode / ammunition (LB-X cluster −1). */
export function modeToHit(w, mode) {
  return weaponKind(w) === 'lbx' && mode === 'cluster' ? -1 : 0;
}

/* -------------------------------------------- */
/*  Damage and to-hit that change with range    */
/* -------------------------------------------- */

/** Weapons whose damage falls with range: [short, medium, long] (MegaMek). */
const RANGED_DAMAGE = [
  [/^(?!.*improved)(?=.*heavy gauss)(?!.*tsunami)/i, [25, 20, 10]],
  [/snub-?nosed?\s*PPC/i, [10, 8, 5]],
  [/(VSP|variable[\s-]?speed).*large|large.*(VSP|variable[\s-]?speed)/i, [11, 9, 7]],
  [/(VSP|variable[\s-]?speed).*medium|medium.*(VSP|variable[\s-]?speed)/i, [9, 7, 5]],
  [/(VSP|variable[\s-]?speed).*small|small.*(VSP|variable[\s-]?speed)/i, [5, 4, 3]]
];
const isVSP = (w) => /\bVSP|variable[\s-]?speed/i.test(String(w?.name ?? ''));
const blank = (v) => v === undefined || v === null || String(v).trim() === '';

/** A weapon's damage at short / medium / long range, or null when it is the same at all of them. */
export function damageByRange(w) {
  if (!blank(w?.damageM) || !blank(w?.damageL)) {
    const s = num(w.damage), m = blank(w.damageM) ? s : num(w.damageM);
    return [s, m, blank(w.damageL) ? m : num(w.damageL)];
  }
  const own = RANGED_DAMAGE.find(([re]) => re.test(String(w?.name ?? '')))?.[1];
  // One entered on the sheet with a single damage of its own keeps it.
  return own && (!num(w.damage) || num(w.damage) === own[0]) ? own : null;
}

/** To-hit modifiers of a weapon at short / medium / long range (variable-speed pulse lasers), or null. */
export const toHitByRange = (w) => isVSP(w) && blank(w.toHit) ? [-3, -2, -1] : null;

/** The weapon as it is at a range bracket ('Short' …; anything else counts as short): its damage and to-hit there. */
export function weaponAtRange(w, bracket) {
  const damage = damageByRange(w), toHit = toHitByRange(w);
  if (!damage && !toHit) return w;
  const i = Math.max(0, ['Short', 'Medium', 'Long', 'Extreme'].indexOf(String(bracket ?? '').split(' ')[0])), at = Math.min(i, 2);
  return { ...w, ...(damage ? { damage: damage[at] } : {}), ...(toHit ? { toHit: toHit[at] } : {}) };
}

/** Ammunition that doesn't explode when it is hit (Gauss, plasma, fluid gun). */
export const inertAmmo = (w) => /gauss|magshot|\bHAG\b|plasma|fluid gun|rail gun/i.test(`${w?.name ?? ''} ${w?.ammoType ?? ''}`);

/**
 * What a plasma weapon does beyond its damage: `heat` dice to a unit that
 * tracks heat; more damage (`extra` dice) to anything else; `burst` dice of
 * casualties to conventional infantry. Null for other weapons and battle armor's.
 */
export function plasmaEffect(w) {
  const n = String(w?.name ?? '');
  if (!/plasma/i.test(n) || /man-?portable|\bBA\b/i.test(n)) return null;
  if (/cannon/i.test(n)) return { heat: '2d6', extra: '3d6', burst: '3d6', noDamage: true };
  if (/light/i.test(n)) return { heat: '1d6', half: true, extra: '1d6', burst: '1d6' };
  if (/heavy/i.test(n)) return { heat: '2d6', extra: '3d6', burst: '3d6' };
  return /rifle/i.test(n) ? { heat: '1d6', extra: '2d6', burst: '2d6' } : null;
}

/* -------------------------------------------- */
/*  Targeting computers and aimed shots         */
/* -------------------------------------------- */

/** A direct-fire weapon a targeting computer helps, with the ammunition it fires. */
export function directFire(w, mode = '') {
  const n = String(w?.name ?? '');
  if (/machine gun|\bMG\b|taser|\bAMS\b|anti-?missile|\bpods?\b|fluid gun|nail|silver bullet|grenade|long tom|sniper|thumper|point defense/i.test(n) && !/bearhunter/i.test(n)) return false;
  if ((weaponKind(w) === 'lbx' && mode === 'cluster') || munitionOf(w, mode) === 'flak') return false;
  return ['energy', 'reengineered', 'plasma', 'ballistic'].includes(damageKind(w, munitionOf(w, mode) ?? '')) || munitionOf(w, mode) === 'ap';
}

const isPulse = (w) => /pulse|\bVSP|variable[\s-]?speed/i.test(String(w?.name ?? ''));
/** Can this weapon make an aimed shot with a targeting computer / at an immobile target? */
export function canAim(w, mode = '', immobile = false) {
  if (munitionOf(w, mode) === 'flak') return false;
  if (immobile) return !num(w?.clusterSize) && !(weaponKind(w) === 'lbx' && mode === 'cluster') && shotsFor(w, mode) === 1;
  return directFire(w, mode) && !isPulse(w) && !/\bHAG\b|hyper-?assault/i.test(String(w?.name ?? '')) && shotsFor(w, mode) === 1;
}

/**
 * To-hit changes from a targeting computer and aiming (core rulebook pp. 70, 200): −1 with
 * direct-fire weapons, or +3 for an aimed shot instead. Aiming at an immobile
 * target needs no computer and costs nothing, except at a 'Mech's head (+3
 * where the target's immobility gave −4, and no computer) or with a pulse weapon (no computer).
 * @param {string} o.aim  the location aimed at, or ''
 */
export function targetingMods(w, mode, { computer = false, aim = '', immobile = false } = {}) {
  const aims = !!aim && canAim(w, mode, immobile);
  const mods = [];
  if (aims && immobile && aim === 'head') mods.push({ label: 'Aimed at the head', value: 7 });
  if (aims && !immobile && computer) mods.push({ label: 'Aimed shot', value: 3 });
  else if (computer && directFire(w, mode) && !(aims && (aim === 'head' || isPulse(w)))) mods.push({ label: 'Targeting computer', value: -1 });
  return mods;
}

/** Does this unit track heat (flamer heat mode, external heat)? */
export function tracksHeat(actor) {
  return ['mech', 'aerospace_fighter', 'small_craft'].includes(actor?.type) && !actor.system?.conventional; // (a conventional fighter sheds it at once)
}

/** Heat a flamer adds to a unit that tracks it: as much as its damage (ER flamers 1). */
export function flamerHeat(w) {
  return /\bER\b/i.test(String(w?.name ?? '')) ? 1 : num(w?.damage);
}

export const EXTERNAL_HEAT_CAP = 15;

/**
 * Cluster-roll modifiers for a missile launcher: Artemis IV +2 / V +3 and
 * Narc-capable +2 against a Narc-tagged target — unless enemy ECM stops them
 * (`ew`: { artemisECM, narcECM } from the fire dialog; tw-ecm.mjs) or it is fired
 * indirectly; semi-guided missiles −1, or +2 at a TAG-designated target (none indirectly at
 * one); MRMs −1 without `apollo` fire control. Other special munitions
 * (`munition`) aren't Artemis- or Narc-capable missiles: no bonus.
 * @returns {Array<{label, value}>}
 */
export function guidanceMods(w, targetActor, ew = null, munition = null, { indirect = false, tagged = false, apollo = false } = {}) {
  if (/\bMRM\b/i.test(String(w?.name ?? ''))) return apollo ? [] : [{ label: 'MRM', value: -1 }];
  if (!guidable(w)) return [];
  if (munition === 'semiguided') return !tagged ? [{ label: 'Semi-guided without TAG', value: -1 }] : indirect ? [] : [{ label: 'Semi-guided vs TAG', value: 2 }];
  if (munition || indirect) return [];
  const g = w?.guidance || '';
  if (g === 'artemis4' && !ew?.artemisECM) return [{ label: 'Artemis IV', value: 2 }];
  if (g === 'artemis5' && !ew?.artemisECM) return [{ label: 'Artemis V', value: 3 }];
  if (g === 'narc' && narcPods(targetActor).length && !ew?.narcECM) return [{ label: 'Narc pod on target', value: 2 }];
  return [];
}

/** The card note when enemy ECM cancels a launcher's guidance bonus, or ''. */
export function guidanceLost(w, targetActor, ew = null, munition = null) {
  if (!guidable(w) || munition) return '';
  const g = w?.guidance || '';
  if (/^artemis/.test(g) && ew?.artemisECM) return `Enemy ECM: no ${g === 'artemis5' ? 'Artemis V' : 'Artemis IV'} bonus.`;
  if (g === 'narc' && narcPods(targetActor).length && ew?.narcECM) return 'Enemy ECM covers the target: no Narc bonus.';
  return '';
}

/** Cluster roll after modifiers, clamped to 2–12. */
export function clusterRollTotal(roll, mods = []) {
  return Math.max(2, Math.min(12, num(roll) + mods.reduce((t, m) => t + num(m.value), 0)));
}

/** What a Narc launcher can fire: homing or explosive pods, and an iNarc launcher three more. */
export const POD_KINDS = {
  homing: { label: 'Homing pod', tip: 'Narc-capable missiles get −1 to hit and +2 on the cluster roll against this unit' },
  explosive: { label: 'Explosive pod', tip: '4 damage (iNarc: 6) instead of a pod' },
  ecm: { label: 'ECM pod', inarc: true, tip: 'This unit counts as inside enemy ECM' },
  haywire: { label: 'Haywire pod', inarc: true, tip: '+1 on all its weapon attacks, and it can\'t spot for indirect fire' },
  nemesis: { label: 'Nemesis pod', inarc: true, tip: 'Artemis IV, Narc-capable and semi-guided missiles of its own side strike it when it stands in their line of fire' }
};
export const isINarc = (w) => /\bi-?narc|improved narc/i.test(String(w?.name ?? ''));
/** Fire-dialog choices for a Narc launcher (the kind of pod loaded). */
const podModes = (w) => Object.entries(POD_KINDS).filter(([, k]) => !k.inarc || isINarc(w)).map(([value, k]) => ({ value, label: k.label }));

/**
 * Pods on a unit: [{ by, weapon, kind, loc }] of one kind (homing unless told otherwise; null: every kind).
 * A pod goes with the location it sits on.
 */
export function narcPods(actor, kind = 'homing') {
  const list = actor?.flags?.['mech-foundry']?.narc;
  return (Array.isArray(list) ? list : []).filter(p => (!kind || (p.kind ?? 'homing') === kind) && !(p.loc && actor.type === 'mech' && locationGone(actor, p.loc)));
}

/** Is the unit TAG-designated this turn? */
export function taggedThisTurn(actor, turnKey) {
  return !!turnKey && actor?.flags?.['mech-foundry']?.tagged?.key === turnKey;
}

/** AMS ids already used this turn, one entry for each attack engaged. */
export function amsUsedThisTurn(actor, turnKey) {
  const rec = actor?.flags?.['mech-foundry']?.amsUsed;
  return rec && rec.key === turnKey ? (rec.ids || []) : [];
}

/**
 * The target's anti-missile system able to engage now: working, with ammunition
 * (laser AMS needs none) and used less than twice this turn. Null if none.
 */
export function readyAMS(targetActor, turnKey) {
  if (!targetActor || targetActor.system?.conditions?.shutdown) return null;
  const used = amsUsedThisTurn(targetActor, turnKey);
  return (targetActor.system?.weapons || []).find(w => weaponKind(w) === 'ams' && !w.destroyed && !behindShield(targetActor, w) && used.filter(id => id === w.id).length < 2
    && !(targetActor.type === 'mech' && locationGone(targetActor, mechWeaponLocation(w)))
    && (/laser/i.test(w.name || '') || !String(w.ammoType || '').trim() || num(w.ammo) > 0)) || null;
}

/** External heat already taken this turn. */
export function externalHeat(actor, turnKey) {
  const rec = actor?.flags?.['mech-foundry']?.externalHeat;
  return rec && rec.key === turnKey ? num(rec.value) : 0;
}
