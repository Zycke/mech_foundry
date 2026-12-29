/**
 * Facing, firing arcs and attack direction on gridless (metric) scenes.
 *
 * A unit's facing is one of six hexside directions (0 = the token art's "up",
 * then clockwise in 60° steps), read from the token's rotation. Geometry follows
 * MegaMek's ComputeArc / Entity.sideTable, with angles measured clockwise from
 * straight ahead:
 *
 * - Firing arcs of a 'Mech (house rule: no torso twist): torso, head and leg
 *   weapons cover the front half (270–90°), rear-mounted ones the rear half; an
 *   arm's half circle is turned 30° to its side (left 240–60°, right 300–120°).
 * - Other units: forward 300–60°, rear 120–240°, vehicle sides 60–120° (right)
 *   and 240–300° (left); aerospace nose
 *   300–60°, left wing 300–0°, right wing 0–60°, aft 120–240°; turrets, battle
 *   armor and infantry all round (a locked turret fires forward).
 * - Attack direction on a 'Mech: front 270–90°, right 90–150°, rear 150–210°,
 *   left 210–270°. On vehicles and aerospace units: front 330–30°, right
 *   30–150°, rear 150–210°, left 210–330°.
 * - Moving never turns a unit: it keeps its facing until it is turned.
 * - Facing changes cost 1 MP per hexside for 'Mechs and ground vehicles (not
 *   when jumping); infantry and battle armor turn freely.
 */

const num = (v) => Number(v) || 0;
export const HEXSIDE = 60;

/** Degrees the token art faces at rotation 0 (world setting: 0 = up, 90 = right …). */
export function artOffset() {
  try { return num(game.settings.get("mech-foundry", "tokenFacingOffset")); } catch { return 0; }
}

/** Bearing from one point to another: degrees clockwise from straight up (screen north). */
export function bearing(from, to) {
  const d = Math.atan2(num(to.x) - num(from.x), -(num(to.y) - num(from.y))) * 180 / Math.PI;
  return (d + 360) % 360;
}

/** The nearest of the six facings (0–5) to a bearing. */
export function snapFacing(deg) {
  return ((Math.round(((num(deg) % 360) + 360) % 360 / HEXSIDE) % 6) + 6) % 6;
}

/** A token's facing (0–5) from its rotation. */
export function tokenFacing(doc, offset = artOffset()) {
  return snapFacing(num(doc?.rotation) + offset);
}

/** The token rotation for a facing. */
export function facingRotation(facing, offset = artOffset()) {
  return (((num(facing) * HEXSIDE - offset) % 360) + 360) % 360;
}

/** Hexsides turned between two facings (0–3). */
export function hexsideTurns(from, to) {
  const d = (((num(to) - num(from)) % 6) + 6) % 6;
  return Math.min(d, 6 - d);
}

/** Do facing changes cost this unit MP? ('Mechs and ground vehicles; not when jumping.) */
export function turnsCostMP(actor, mode = '') {
  return ['mech', 'protomech', 'ground_vehicle'].includes(actor?.type) && mode !== 'jumped';
}

/**
 * How many legs of a movement path (points in canvas px) go straight back from
 * the unit's facing: backing up. Legs shorter than `minPx` (jitter) are ignored.
 */
export function backwardLegs(facing, points, { minPx = 4 } = {}) {
  let backward = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (Math.hypot(b.x - a.x, b.y - a.y) >= minPx && snapFacing(bearing(a, b)) === (facing + 3) % 6) backward++;
  }
  return backward;
}

/** Angle of `to` as seen from `from` with the given facing: 0 = dead ahead, clockwise. */
export function relativeAngle(from, facing, to) {
  return (((bearing(from, to) - num(facing) * HEXSIDE) % 360) + 360) % 360;
}

const ARC_TEST = {
  all: () => true,
  forward: (fa) => fa >= 300 || fa <= 60,
  front: (fa) => fa >= 270 || fa <= 90,
  back: (fa) => fa >= 90 && fa <= 270,
  leftArm: (fa) => fa >= 240 || fa <= 60,
  rightArm: (fa) => fa >= 300 || fa <= 120,
  rear: (fa) => fa > 120 && fa < 240,
  leftSide: (fa) => fa >= 240 && fa < 300,
  rightSide: (fa) => fa > 60 && fa <= 120,
  nose: (fa) => fa > 300 || fa < 60,
  leftWing: (fa) => fa > 300 || fa <= 0,
  rightWing: (fa) => fa >= 0 && fa < 60,
  // A push: only the hex directly ahead of the feet (±30° gridless).
  ahead: (fa) => fa >= 330 || fa <= 30,
  // A ProtoMech's main gun: everything but the rear.
  mainGun: (fa) => fa >= 240 || fa <= 120
};
const ARC_LABEL = {
  all: 'all round', forward: 'forward arc', front: 'front arc', back: 'rear arc', leftArm: 'left-arm arc', rightArm: 'right-arm arc', rear: 'rear arc',
  leftSide: 'left-side arc', rightSide: 'right-side arc', nose: 'nose arc', leftWing: 'left-wing arc', rightWing: 'right-wing arc',
  ahead: 'hex directly ahead of its feet', mainGun: 'main-gun arc'
};

/** Is an angle (relativeAngle) inside a firing arc? */
export function inArc(arc, fa) {
  return (ARC_TEST[arc] || ARC_TEST.all)(((num(fa) % 360) + 360) % 360);
}

/** A weapon's firing arc (a key of the arcs above). Locations as the sheets write them. */
export function weaponArc(actor, weapon) {
  const loc = String(weapon?.location ?? weapon?.arc ?? '').trim().toLowerCase();
  switch (actor?.type) {
    case 'mech':
      if (/\(r\)|rear/.test(loc) || weapon?.rear) return 'back';
      if (/^(la|left arm)\b/.test(loc)) return 'leftArm';
      if (/^(ra|right arm)\b/.test(loc)) return 'rightArm';
      return 'front';
    case 'protomech':
      if (/^(la|left arm)$/.test(loc)) return 'leftArm';
      if (/^(ra|right arm)$/.test(loc)) return 'rightArm';
      return /^(mg|main gun)$/.test(loc) ? 'mainGun' : 'front';
    case 'ground_vehicle':
      if (/^(t|tur|turret)/.test(loc)) return actor.system?.crits?.turretLocked ? 'forward' : 'all';
      if (/^(rear|rr|back|aft)$/.test(loc)) return 'rear';
      if (/^(left|l|ls|left side|lside)$/.test(loc)) return 'leftSide';
      if (/^(right|r|rs|right side|rside)$/.test(loc)) return 'rightSide';
      return /^(body|hull|rotor)$/.test(loc) ? 'all' : 'forward';
    case 'aerospace_fighter': case 'small_craft':
      if (/aft|rear/.test(loc)) return 'rear';
      if (/left\s*wing|^lw$/.test(loc)) return 'leftWing';
      return /right\s*wing|^rw$/.test(loc) ? 'rightWing' : 'nose';
    default: return 'all';
  }
}

/**
 * Can this weapon bear on the target? { ok, arc, label, why }.
 * @param {object} o  { actor, weapon, from (attacker centre), facing, to (target centre) }
 */
export function arcCheck({ actor, weapon, from, facing, to }) {
  const arc = weaponArc(actor, weapon);
  if (arc === 'all') return { ok: true, arc, label: ARC_LABEL.all, why: '' };
  const fa = relativeAngle(from, facing, to);
  const ok = inArc(arc, fa);
  return { ok, arc, label: ARC_LABEL[arc], why: ok ? '' : `the target is ${arcZone(fa)}, outside the weapon's ${ARC_LABEL[arc]}` };
}

/** Where an angle lies, in words: ahead, to the right, behind, to the left. */
export function arcZone(fa) {
  const a = ((num(fa) % 360) + 360) % 360;
  if (a >= 300 || a <= 60) return 'ahead';
  if (a <= 120) return 'to the right';
  return a < 240 ? 'behind' : 'to the left';
}

/** Attack direction from the angle of the attacker as seen by the target ('Mech or vehicle table). */
export function attackSideFromAngle(fa, mech = true) {
  const a = ((num(fa) % 360) + 360) % 360;
  if (mech) {
    if (a > 90 && a <= 150) return 'right';
    if (a > 150 && a < 210) return 'rear';
    if (a >= 210 && a < 270) return 'left';
    return 'front';
  }
  if (a > 30 && a <= 150) return 'right';
  if (a > 150 && a < 210) return 'rear';
  if (a >= 210 && a < 330) return 'left';
  return 'front';
}

/**
 * Attack direction against a target: which side of it the attacker is on,
 * from the target's facing. Infantry and ProtoMechs have no sides (front).
 */
export function attackSide(targetActor, targetFacing, targetPos, attackerPos) {
  if (!targetActor || ['infantry', 'battle_armor', 'protomech'].includes(targetActor.type)) return 'front';
  const fa = relativeAngle(targetPos, targetFacing, attackerPos);
  return attackSideFromAngle(fa, targetActor.type === 'mech');
}

/**
 * Arcs to draw for a unit: [{ from, to, kind }] in degrees relative to facing
 * (clockwise). Kinds `leftArm` / `rightArm` are drawn as a line along the edge.
 */
export function arcSectors(actor) {
  switch (actor?.type) {
    case 'mech': case 'protomech': return [{ from: 270, to: 450, kind: 'forward' }, { from: 90, to: 270, kind: 'rear' }, { from: 240, to: 420, kind: 'leftArm' }, { from: 300, to: 480, kind: 'rightArm' }];
    case 'ground_vehicle': return [{ from: 300, to: 420, kind: 'forward' }, { from: 240, to: 300, kind: 'side' }, { from: 60, to: 120, kind: 'side' }, { from: 120, to: 240, kind: 'rear' }];
    case 'aerospace_fighter': case 'small_craft': return [{ from: 300, to: 420, kind: 'forward' }, { from: 120, to: 240, kind: 'rear' }];
    default: return [];
  }
}

/**
 * A 'Mech physical attack's arc: arms and torso as for its weapons, a kick the
 * forward 120°, a push only straight ahead. Charges and death from above have none (null).
 * @param {string} type       punchL, punchR, kick, club, push, weapon, charge, dfa
 * @param {object} opts       { arm: 'la' | 'ra', forward: a two-handed / forward-only physical weapon }
 */
export function physicalArc(type, { arm = null, forward = false } = {}) {
  switch (type) {
    case 'punchL': return 'leftArm';
    case 'punchR': return 'rightArm';
    case 'club': return 'front';
    case 'weapon': return forward ? 'front' : arm === 'la' ? 'leftArm' : 'rightArm';
    case 'kick': return 'forward';
    case 'push': return 'ahead';
    default: return null;
  }
}

/**
 * Can this physical attack reach the target? { ok, arc, label, why }.
 * @param {object} o  { type, arm, forward, from, facing, to }
 */
export function physicalArcCheck({ type, arm = null, forward = false, from, facing, to }) {
  const arc = physicalArc(type, { arm, forward });
  if (!arc || !from || !to) return { ok: true, arc: arc ?? 'all', label: '', why: '' };
  const fa = relativeAngle(from, facing, to);
  const ok = inArc(arc, fa);
  return { ok, arc, label: ARC_LABEL[arc], why: ok ? '' : `the target is ${arcZone(fa)}, outside the ${ARC_LABEL[arc]}` };
}
