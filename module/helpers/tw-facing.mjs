/**
 * Facing, firing arcs and attack direction on gridless (metric) scenes.
 *
 * A unit's facing is one of six hexside directions (0 = the token art's "up",
 * then clockwise in 60° steps). A 'Mech's or ProtoMech's token points the way its
 * torso does; the token flag `twist` (−1 left, 0, +1 right) is how far that is
 * from its legs. The legs are the unit's facing for everything else: moving, the
 * side it is hit on, leg weapons, kicks and pushes (core rulebook pp. 61-62).
 * Geometry follows MegaMek's ComputeArc / Entity.sideTable, with angles measured
 * clockwise from straight ahead:
 *
 * - Firing arcs: forward 300–60°; left arm 240–60°, right arm 300–120°; rear
 *   120–240°; vehicle sides 60–120° (right) and 240–300° (left); aerospace nose
 *   300–60°, left wing 300–0°, right wing 0–60°, aft 120–240°; turrets, battle
 *   armor and infantry all round (a locked turret fires forward).
 * - Attack direction on a 'Mech: front 270–90°, right 90–150°, rear 150–210°,
 *   left 210–270°. On vehicles and aerospace units: front 330–30°, right
 *   30–150°, rear 150–210°, left 210–330°.
 * - A torso twists one hexside left or right of the legs, free, in the Movement
 *   Phase (house rule: the book has it with the attacks); it straightens in the
 *   End Phase and when the 'Mech falls.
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

/** How far a token's torso is twisted from its legs, in hexsides: −1 left, 0, +1 right. */
export function twistOf(doc) {
  return Math.max(-1, Math.min(1, Math.trunc(num(doc?.flags?.['mech-foundry']?.twist))));
}

/** The way a token points (0–5): a 'Mech's torso, any other unit as a whole. */
export function torsoFacing(doc, offset = artOffset()) {
  return snapFacing(num(doc?.rotation) + offset);
}

/** A unit's facing (0–5): its legs (hull), whatever a 'Mech's torso does. */
export function tokenFacing(doc, offset = artOffset()) {
  return (torsoFacing(doc, offset) - twistOf(doc) + 6) % 6;
}

/** The facing of a token's legs once an update's changes are in. */
export function facingAfter(doc, changes) {
  const now = doc?._source ?? doc;
  return tokenFacing({ rotation: changes.rotation ?? now?.rotation, flags: { 'mech-foundry': { twist: changes.flags?.['mech-foundry']?.twist ?? twistOf(now) } } });
}

/** Does this token update twist (or straighten) the torso and leave the legs as they are? */
export function onlyTwists(doc, changes) {
  const twist = changes?.flags?.['mech-foundry']?.twist;
  return twist !== undefined && !('x' in changes) && !('y' in changes) && twistOf({ flags: { 'mech-foundry': { twist } } }) !== twistOf(doc?._source ?? doc)
    && facingAfter(doc, changes) === tokenFacing(doc?._source ?? doc);
}

/** The token update that puts the torso at a twist, over legs that stay put. */
export function twistChange(doc, twist) {
  return { rotation: facingRotation(tokenFacing(doc?._source ?? doc) + twist), flags: { 'mech-foundry': { twist } } };
}

/** Bring torsos back in line with the legs (End Phase, a fall, the end of a fight). */
export async function straightenTorsos(docs) {
  for (const doc of new Set(docs)) if (doc && twistOf(doc._source ?? doc)) await doc.update(twistChange(doc, 0), { mfSystem: true });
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
  return (['mech', 'protomech', 'ground_vehicle'].includes(actor?.type) || !!actor?.flags?.['mech-foundry']?.landed?.scene) && mode !== 'jumped';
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
  leftArm: (fa) => fa >= 240 || fa <= 60,
  rightArm: (fa) => fa >= 300 || fa <= 120,
  rear: (fa) => fa > 120 && fa < 240,
  leftSide: (fa) => fa >= 240 && fa < 300,
  rightSide: (fa) => fa > 60 && fa <= 120,
  nose: (fa) => fa > 300 || fa < 60,
  leftWing: (fa) => fa > 300 || fa <= 0,
  rightWing: (fa) => fa >= 0 && fa < 60,
  // Large craft (Total Warfare pp. 235-236, Strategic Operations p. 83): round ships and WarShips, then the wings of an aerodyne DropShip.
  shipForeLeft: (fa) => fa > 240, shipForeRight: (fa) => fa > 0 && fa < 120, shipAftLeft: (fa) => fa > 180 && fa < 300, shipAftRight: (fa) => fa > 60 && fa < 180,
  shipLeftBroadside: (fa) => fa >= 240 && fa <= 300, shipRightBroadside: (fa) => fa >= 60 && fa <= 120,
  shipWingLeftAft: (fa) => fa >= 180 && fa < 240, shipWingRightAft: (fa) => fa > 120 && fa <= 180,
  // The sides of a round DropShip on the ground (Total Warfare p. 249).
  leftHalf: (fa) => fa >= 180, rightHalf: (fa) => fa <= 180,
  // A push: only the hex directly ahead of the feet (±30° gridless).
  ahead: (fa) => fa >= 330 || fa <= 30,
  // A ProtoMech's main gun: everything but the rear.
  mainGun: (fa) => fa >= 240 || fa <= 120
};
const ARC_LABEL = {
  all: 'all round', forward: 'forward arc', leftArm: 'left-arm arc', rightArm: 'right-arm arc', rear: 'rear arc',
  leftSide: 'left-side arc', rightSide: 'right-side arc', nose: 'nose arc', leftWing: 'left-wing arc', rightWing: 'right-wing arc',
  shipForeLeft: 'fore-left arc', shipForeRight: 'fore-right arc', shipAftLeft: 'aft-left arc', shipAftRight: 'aft-right arc', shipLeftBroadside: 'left broadside', shipRightBroadside: 'right broadside', shipWingLeftAft: 'left wing\'s aft arc', shipWingRightAft: 'right wing\'s aft arc',
  ahead: 'hex directly ahead of its feet', mainGun: 'main-gun arc'
};

/** Is an angle (relativeAngle) inside a firing arc? */
export function inArc(arc, fa) {
  return (ARC_TEST[arc] || ARC_TEST.all)(((num(fa) % 360) + 360) % 360);
}

const SHIP_ARC = { nose: 'nose', aft: 'rear', leftFront: 'shipForeLeft', rightFront: 'shipForeRight', leftRear: 'shipAftLeft', rightRear: 'shipAftRight', lwFront: 'shipForeLeft', rwFront: 'shipForeRight', lwRear: 'shipAftLeft', rwRear: 'shipAftRight', leftBroadside: 'shipLeftBroadside', rightBroadside: 'shipRightBroadside' };
const WINGED_ARC = { lwFront: 'leftWing', rwFront: 'rightWing', lwRear: 'shipWingLeftAft', rwRear: 'shipWingRightAft' };

/**
 * A weapon's firing arc and whether it turns with the torso:
 * { arc, twists }. Locations as the sheets write them.
 */
export function weaponArc(actor, weapon) {
  const loc = String(weapon?.location ?? weapon?.arc ?? '').trim().toLowerCase();
  const t = actor?.type;
  if (t === 'battle_armor' || t === 'infantry') return { arc: 'all', twists: false };
  if (t === 'mech') {
    const rear = /\(r\)|rear/.test(loc) || !!weapon?.rear;
    if (/^(ll|rl|left leg|right leg)\b/.test(loc)) return { arc: rear ? 'rear' : 'forward', twists: false };
    if (rear) return { arc: 'rear', twists: true };
    if (/^(la|left arm)\b/.test(loc)) return { arc: 'leftArm', twists: true };
    if (/^(ra|right arm)\b/.test(loc)) return { arc: 'rightArm', twists: true };
    return { arc: 'forward', twists: true };
  }
  if (t === 'protomech') {
    if (/^(la|left arm)$/.test(loc)) return { arc: 'leftArm', twists: true };
    if (/^(ra|right arm)$/.test(loc)) return { arc: 'rightArm', twists: true };
    if (/^(mg|main gun)$/.test(loc)) return { arc: 'mainGun', twists: true };
    return { arc: 'forward', twists: true };
  }
  if (t === 'ground_vehicle') {
    if (/^(t|tur|turret)/.test(loc)) return { arc: actor.system?.crits?.turretLocked || actor.system?.conditions?.turretJammed ? 'forward' : 'all', twists: false }; // (stuck: it is taken to point forward)
    if (/^(rear|rr|back|aft)$/.test(loc)) return { arc: 'rear', twists: false };
    if (/^(left|l|ls|left side|lside)$/.test(loc)) return { arc: 'leftSide', twists: false };
    if (/^(right|r|rs|right side|rside)$/.test(loc)) return { arc: 'rightSide', twists: false };
    if (/^(body|hull|rotor)$/.test(loc)) return { arc: 'all', twists: false };
    return { arc: 'forward', twists: false };
  }
  if (t === 'naval_ship') { const key = weapon?.arc ?? weapon?.location; return { arc: (actor.system?.shipType === 'dropship_aerodyne' ? WINGED_ARC[key] : null) ?? SHIP_ARC[key] ?? 'all', twists: false }; }
  if (t === 'aerospace_fighter' || t === 'small_craft') {
    if (/aft|rear/.test(loc)) return { arc: 'rear', twists: false };
    if (/left\s*wing|^lw$/.test(loc)) return { arc: 'leftWing', twists: false };
    if (/right\s*wing|^rw$/.test(loc)) return { arc: 'rightWing', twists: false };
    return { arc: 'nose', twists: false };
  }
  return { arc: 'all', twists: false };
}

/**
 * Can this weapon bear on the target? { ok, arc, label, why }.
 * @param {object} o  { actor, weapon, from (attacker centre), facing (legs), twist, to (target centre) }
 */
export function arcCheck({ actor, weapon, from, facing, to, twist = 0 }) {
  const { arc, twists } = weaponArc(actor, weapon);
  if (arc === 'all') return { ok: true, arc, label: ARC_LABEL.all, why: '' };
  return reach({ arc, twists }, { from, facing, to, twist }, "the weapon's");
}

/** Is `to` inside an arc of the torso (`twists`) or the legs? */
function reach({ arc, twists }, { from, facing, to, twist }, whose) {
  const t = num(twist), fa = relativeAngle(from, num(facing) + (twists ? t : 0), to), ok = inArc(arc, fa);
  return { ok, arc, label: ARC_LABEL[arc], why: ok ? '' : `the target is ${arcZone(fa)}${t ? ` of its ${twists ? 'torso' : 'legs'}` : ''}, outside ${whose} ${ARC_LABEL[arc]}` };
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
  // A round DropShip on the ground, or hanging in the air over it, is always struck in the side (Total Warfare p. 249).
  if (targetActor.type === 'naval_ship' && (targetActor.flags?.['mech-foundry']?.landed?.scene || num(targetActor.system?.flight?.altitude) > 0) && targetActor.system?.shipType !== 'dropship_aerodyne') return ((fa % 360) + 360) % 360 >= 180 ? 'left' : 'right';
  return attackSideFromAngle(fa, targetActor.type === 'mech');
}

/** Arc sectors to draw for a unit: [{ from, to, kind }] in degrees relative to facing (clockwise). */
export function arcSectors(actor) {
  switch (actor?.type) {
    case 'mech': case 'protomech': return [{ from: 300, to: 420, kind: 'forward' }, { from: 240, to: 300, kind: 'side' }, { from: 60, to: 120, kind: 'side' }, { from: 120, to: 240, kind: 'rear' }];
    case 'ground_vehicle': return [{ from: 300, to: 420, kind: 'forward' }, { from: 240, to: 300, kind: 'side' }, { from: 60, to: 120, kind: 'side' }, { from: 120, to: 240, kind: 'rear' }];
    case 'naval_ship': case 'aerospace_fighter': case 'small_craft': return [{ from: 300, to: 420, kind: 'forward' }, { from: 120, to: 240, kind: 'rear' }];
    default: return [];
  }
}

/**
 * A 'Mech physical attack's arc (MegaMek Punch / Kick / Club / Push attack
 * actions): { arc, twists } — twists: measured from the torso (a twist turns
 * it) rather than the legs. Charges and death from above have none (null).
 * @param {string} type       punchL, punchR, kick, club, push, weapon, charge, dfa
 * @param {object} opts       { arm: 'la' | 'ra', forward: a two-handed / forward-only physical weapon }
 */
export function physicalArc(type, { arm = null, forward = false } = {}) {
  switch (type) {
    case 'punchL': return { arc: 'leftArm', twists: true };
    case 'punchR': return { arc: 'rightArm', twists: true };
    case 'club': return { arc: 'forward', twists: true };
    case 'weapon': return forward ? { arc: 'forward', twists: true } : { arc: arm === 'la' ? 'leftArm' : 'rightArm', twists: true };
    case 'kick': return { arc: 'forward', twists: false };
    case 'push': return { arc: 'ahead', twists: false };
    default: return null;
  }
}

/**
 * Can this physical attack reach the target? { ok, arc, label, why }.
 * @param {object} o  { type, arm, forward, from, facing (legs), twist, to }
 */
export function physicalArcCheck({ type, arm = null, forward = false, from, facing, to, twist = 0 }) {
  const pa = physicalArc(type, { arm, forward });
  if (!pa || !from || !to) return { ok: true, arc: pa?.arc ?? 'all', label: '', why: '' };
  return reach(pa, { from, facing, to, twist }, 'the');
}
