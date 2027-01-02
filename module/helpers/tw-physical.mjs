/**
 * Physical attacks: punch, kick, club, push, physical weapons, charge and death
 * from above. 'Mechs fight by the BattleTech core rulebook (pp. 76–83); vehicle
 * charges, ProtoMech frenzies and attacks on vehicles and infantry are as in
 * Total Warfare (pp. 144–151).
 *
 * To-hit is the attacker's Piloting + the attack's modifier + the shared
 * movement / target / terrain modifiers (never heat or sensors) + actuator
 * damage. With terrain regions on the map, the level difference between the
 * units decides what's allowed and which location table a hit uses (Different
 * Levels Table, p. 77): punches reach a 'Mech on the same level or one level
 * higher (legs: Kick Location Table), a vehicle or infantry only one level
 * higher; kicks a 'Mech on the same level or one lower (Punch Location Table);
 * clubs and physical weapons one level either way; pushes the same level;
 * charges one level either way. A prone 'Mech is kicked, clubbed or struck with
 * a weapon on the same level, punched, clubbed or struck a level higher, and
 * never pushed. A prone 'Mech attacks no other 'Mech. Without terrain regions
 * both units are taken to stand at the same level.
 */
import { animateVolley } from "./tw-animate.mjs";
import { rolled } from "./dice.mjs";
import { landed } from "./tw-ship.mjs";
import { PHYSICAL_WEAPONS, carriedMelee, hasClaw, hasTalons } from "./tw-melee.mjs";
import { ANYWHERE, canEnter, carryOut, compass, displaceOn, displacement, displacementCards, mapOf, preferredDisplacement } from "./tw-displace.mjs";
import { armorLine } from "./tw-armor.mjs";
import { currentTurnKey, fallingOf, justDropped } from "./tw-turn.mjs";
import { beginRecording, endRecording, writeDoc } from "./gm-relay.mjs";
import {
  actuatorsInSlots, autoAttackMods, destroyedActuators, isImmobile, locationDestroyed, movedThisTurn,
  pilotUnconscious, targetMoveMod, terrainMods, weaponArm
} from "./tw-movement.mjs";
import { queuePSR } from "./tw-psr.mjs";
import { isInfantry, untargetableReason } from "./tw-infantry.mjs";
import { fiveGroups, pilotingFor, postCard, resolveFall } from "./tw-falls.mjs";
import { roundLabel, summaryContext, volleyCard, volleySummary, withSummary } from "./tw-cards.mjs";
import { fixedSpot,
  ATTACK_DIRECTIONS, crewStunnedNow, MECH_LOC_LABEL, REAR_ARMOR_KEY, actorToken, facingContext, firedThisTurn, locationGone, measureHexes, resolveDamageAgainst
} from "./tw-combat.mjs";
import { bearing, physicalArcCheck } from "./tw-facing.mjs";
import { hasAES, tsmActive } from "./tw-gear.mjs";
import { industrialTSM, raisedShield, shieldBash, torsoSpikes } from "./tw-mech-gear.mjs";
import { CLUBS, clubHeld } from "./tw-club.mjs";
import { formatMeters, GROUND_HEX_M, measureMeters } from "./tw-scale.mjs";
import { skillHint, skillMod } from "./tw-skills.mjs";
import { mapAttackTerrain, tokenCenter, unitElevation, unitHeight } from "./tw-terrain.mjs";
import { beginBuildingTarget, beginShield, chooseBuildingTarget, collapseBuilding, endBuildingTarget, endShield, postOccupantCard } from "./tw-buildings.mjs";
import { activeShield, shieldMiss } from "./tw-shield.mjs";
import { taserDown } from "./tw-taser.mjs";

const { DialogV2 } = foundry.applications.api;
const num = (v) => Number(v) || 0;
const sum = (mods) => mods.reduce((t, m) => t + num(m.value), 0);
// Each upper / lower actuator hit halves punch / kick damage, rounding down.
const halve = (n, times) => { let d = n; for (let i = 0; i < times; i++) d = Math.floor(d / 2); return d; };

/** What to move by hand after an attack that displaces units. */
function byHand(type, hit, attacker, target) {
  if (type === 'push') return [`${target} is pushed one hex directly away and ${attacker} moves into its hex — move both tokens`];
  if (type === 'charge') return [hit ? `${attacker} advances into the target's hex; ${target} is pushed one hex away — move both tokens`
    : `${attacker} misses: both units stay where they are`];
  return [hit ? `${attacker} lands in the target's hex; ${target} is pushed one hex away from the attack — move both tokens`
    : `${target} moves to an adjacent hex of its choice and ${attacker} into its hex — move both tokens`];
}

/** "same level" / "target 1 level higher" for the dialog. */
function levelText(d) {
  if (!d) return 'same level';
  return `target ${Math.abs(d)} level${Math.abs(d) === 1 ? '' : 's'} ${d > 0 ? 'higher' : 'lower'}`;
}

/** Physical Attack Modifiers Table. */
export const PHYSICAL_TYPES = {
  punchL: { label: 'Punch (left arm)', mod: -1 },
  punchR: { label: 'Punch (right arm)', mod: -1 },
  kick: { label: 'Kick', mod: -1 },
  club: { label: 'Club', mod: -1 },
  push: { label: 'Push', mod: -1 },
  weapon: { label: 'Physical weapon', mod: 0 },
  charge: { label: 'Charge', mod: 0 },
  dfa: { label: 'Death from above', mod: 0 },
  frenzy: { label: 'Frenzy', mod: 0 }
};

/* ------------------------------------------------------------------ */
/*  Punch / Kick Location Tables (biped)                                */
/* ------------------------------------------------------------------ */

const PUNCH_LOCATION = {
  left: { 1: 'lt', 2: 'lt', 3: 'ct', 4: 'la', 5: 'la', 6: 'head' },
  front: { 1: 'la', 2: 'lt', 3: 'ct', 4: 'rt', 5: 'ra', 6: 'head' },
  right: { 1: 'rt', 2: 'rt', 3: 'ct', 4: 'ra', 5: 'ra', 6: 'head' }
};
const KICK_LOCATION = {
  left: { low: 'll', high: 'll' },
  front: { low: 'rl', high: 'll' },
  right: { low: 'rl', high: 'rl' }
};

function d6Location(direction, pick) {
  return async (dir = direction) => {
    const col = dir === 'rear' ? 'front' : (dir in PUNCH_LOCATION ? dir : 'front');
    const r = await rolled("1d6");
    const loc = pick(col, r.total);
    return {
      roll: r, total: r.total, dice: [r.total], loc, label: MECH_LOC_LABEL[loc] || loc,
      crit: false, rear: dir === 'rear' && loc in REAR_ARMOR_KEY
    };
  };
}
/** 1D6 on the 'Mech Punch Location Table (rear attacks use Front/Rear + rear armor). */
export const rollPunchLocation = d6Location('front', (col, n) => PUNCH_LOCATION[col][n]);
/** 1D6 on the 'Mech Kick Location Table. */
export const rollKickLocation = d6Location('front', (col, n) => (n <= 3 ? KICK_LOCATION[col].low : KICK_LOCATION[col].high));

/* ------------------------------------------------------------------ */
/*  Legality + modifiers                                                */
/* ------------------------------------------------------------------ */

/** Physical attacks made this turn, as a list of type keys. */
export function physicalThisTurn(actor) {
  const rec = actor?.flags?.['mech-foundry']?.physical;
  return rec && rec.key === currentTurnKey() ? (rec.list || []) : [];
}

const ARMS = new Set(['la', 'ra']);

/** Did any weapon in this arm fire this turn? */
function armFired(actor, arm) {
  const fired = firedThisTurn(actor);
  return (actor.system.weapons || []).some(w => fired[w.id] !== undefined && weaponArm(w) === arm);
}

/** Did weapons in both legs fire this turn? (A leg that fired can't kick; the attack doesn't ask which leg, as they kick alike.) */
function bothLegsFired(actor) {
  const fired = firedThisTurn(actor);
  const legFired = (loc) => (actor.system.weapons || []).some(w => fired[w.id] !== undefined && loc.test(String(w.location ?? '').trim()));
  return legFired(/^(ll|left leg|l leg)\b/i) && legFired(/^(rl|right leg|r leg)\b/i);
}

/**
 * Destroyed actuators in an arm, where a lower arm or hand the arm was built
 * without counts as destroyed: it can't punch with it either (MegaMek). Arms
 * with no actuators listed in their critical slots are taken as complete.
 */
export function armActuators(actor, arm) {
  const act = destroyedActuators(actor, arm);
  const built = actuatorsInSlots((actor.system?.critSlots?.[arm] ?? []).map(s => ({ ...s, hit: true })));
  if (!built.shoulder && !built.upperArm) return act;
  // A claw takes the place of the hand.
  if (hasClaw(actor, arm)) return { ...act, lowerArm: built.lowerArm ? act.lowerArm : 1, hand: 0, noHand: false };
  const noHand = !built.hand;
  return { ...act, lowerArm: built.lowerArm ? act.lowerArm : 1, hand: noHand ? 1 : act.hand, noHand };
}

/**
 * Why this physical attack can't be made (or null if it can).
 * @param {Actor} actor
 * @param {string} type      PHYSICAL_TYPES key
 * @param {object} opts      { arm, weaponKey, target }
 */
export function physicalBlock(actor, type, { arm = null, weaponKey = null, target = null, levelDiff = null } = {}) {
  const sys = actor.system;
  const isMech = actor.type === 'mech';
  if (fallingOf(actor)) return `${actor.name} is falling.`;
  if (justDropped(actor)) return `${actor.name} has only just come down and can't attack this turn.`;
  if (actor.type === 'protomech' ? type !== 'frenzy' : type === 'frenzy' || (!isMech && !(actor.type === 'ground_vehicle' && type === 'charge'))) return "Only BattleMechs make these attacks (vehicles may charge, ProtoMechs have their frenzy).";
  if (taserDown(actor)) return `${actor.name} is shut down by a taser.`;
  if (actor.type === 'ground_vehicle' && ['vtol', 'wige'].includes(sys.movementType)) return 'VTOLs and WiGEs cannot charge.';
  if (sys.conditions?.shutdown || sys.conditions?.immobile) return `${actor.name} is shut down or immobile.`;
  if (pilotUnconscious(actor)) return `${actor.name}'s warrior is unconscious.`;
  if (crewStunnedNow(actor)) return `${actor.name}'s crew is stunned this turn.`;

  const done = physicalThisTurn(actor);
  const bothPunches = done.length === 1 && ['punchL', 'punchR'].includes(done[0]) && ['punchL', 'punchR'].includes(type) && done[0] !== type;
  if (done.length && !bothPunches) return `${actor.name} has already made a physical attack this turn (only two punches can combine).`;

  // Down, it can only punch at what is no 'Mech (Total Warfare).
  if (isMech && sys.conditions?.prone && !(['punchL', 'punchR'].includes(type) && target?.type && target.type !== 'mech')) return `${actor.name} is prone: it can't make physical attacks${target?.type === 'mech' ? " on another 'Mech" : ''}.`;
  if (isMech && sys.conditions?.hullDown && type === 'kick') return `${actor.name} is hull down: it can't kick.`;

  const tt = target?.type;
  if (fallingOf(target)) return 'It is still falling: out of reach.';
  if (tt && ['aerospace_fighter', 'small_craft', 'naval_ship'].includes(tt) && !landed(target)) return 'Aerospace units can only be struck when they have landed.';
  if (target && untargetableReason(target)) return untargetableReason(target);
  // Units no taller than one level: ProtoMechs too.
  const hull = tt === 'naval_ship', lowTarget = tt === 'ground_vehicle' || tt === 'aerospace_fighter' || tt === 'protomech' || isInfantry(target);
  // Level difference (target − attacker) from the map; null = same level assumed.
  // (A DropShip towers over everybody: whoever stands somewhere between her foot and her top can reach her.)
  const lift = levelDiff == null ? 0 : levelDiff, d = hull && lift <= 1 && -lift <= unitHeight(target) ? 0 : lift;
  const prone = tt === 'mech' && !!target.system?.conditions?.prone;
  const lv = (n) => `${Math.abs(n)} level${Math.abs(n) === 1 ? '' : 's'} ${n > 0 ? 'higher' : 'lower'}`;

  if (type === 'punchL' || type === 'punchR' || type === 'weapon') {
    const a = type === 'punchL' ? 'la' : type === 'punchR' ? 'ra' : arm;
    if (!a) return 'Choose the arm.';
    if (locationGone(actor, a)) return `The ${a.toUpperCase()} is destroyed.`;
    if (raisedShield(actor) === a) return `The ${a.toUpperCase()} holds up its shield this phase.`;
    const lost = type === 'weapon' && carriedMelee(actor).find(m => m.key === weaponKey && m.loc === a && !m.works);
    if (lost) return `The ${lost.label.toLowerCase()} in the ${a.toUpperCase()} is destroyed.`;
    // One mounted in the torso needs no arm (and no arm actuators).
    const inArm = ARMS.has(a), act = inArm ? armActuators(actor, a) : { shoulder: 0, hand: 0 };
    if (act.shoulder) return `Shoulder hit: no ${type === 'weapon' ? 'physical weapon attacks' : 'punching'} with the ${a.toUpperCase()}.`;
    if (type === 'weapon' && act.hand && !act.noHand && !PHYSICAL_WEAPONS[weaponKey]?.ignoresHand) return `Hand actuator hit: no physical weapon attacks with the ${a.toUpperCase()}.`;
    if (inArm && armFired(actor, a)) return `A weapon in the ${a.toUpperCase()} fired this turn.`;
    if (lowTarget && d === 0) return "A 'Mech can't punch, club or swing at vehicles or infantry on the same level.";
    if (lowTarget && d !== 1) return `The target is ${lv(d)}: a 'Mech can only punch or swing at a vehicle or infantry one level higher.`;
    const swung = type === 'weapon';
    if (prone && d !== 1 && !(swung && d === 0)) return swung ? `The target is prone and ${lv(d)}: a physical weapon reaches a prone 'Mech on the same level or one level higher.` : "A prone 'Mech can be punched only when it is one level higher (kick, club or strike it on the same level).";
    if (!lowTarget && d !== 0 && d !== 1 && !(swung && d === -1)) return swung ? `The target is ${lv(d)}: a physical weapon reaches only one level up or down.` : `The target is ${lv(d)}: punches reach only the same level or one level higher.`;
  }
  if (type === 'kick') {
    if (lowTarget && d !== 0) return `The target is ${lv(d)}: a 'Mech can only kick a vehicle or infantry on the same level.`;
    if (prone && d !== 0) return `The target is prone and ${lv(d)}: a prone 'Mech can only be kicked on the same level.`;
    if (!lowTarget && d !== 0 && d !== -1) return `The target is ${lv(d)}: kicks reach only the same level or one level lower.`;
    if (locationDestroyed(actor, 'll') || locationDestroyed(actor, 'rl')) return 'A leg is destroyed: no kicking.';
    if (destroyedActuators(actor, 'll').hip || destroyedActuators(actor, 'rl').hip) return 'Hip actuator hit: no kicking attacks.';
    if (bothLegsFired(actor)) return 'Weapons in both legs fired this turn: no kicking.';
  }
  if (type === 'club' && !clubHeld(actor)) return `${actor.name} holds no club. It can pick one up in the Weapon Attack Phase, in woods, jungle or rubble (Find club on the Combat tab).`;
  if (type === 'club' || type === 'push') {
    for (const a of ['la', 'ra']) {
      if (locationGone(actor, a)) return `The ${a.toUpperCase()} is destroyed.`;
      if (raisedShield(actor) === a) return `The ${a.toUpperCase()} holds up its shield this phase.`;
      if (armFired(actor, a)) return `A weapon in the ${a.toUpperCase()} fired this turn.`;
      const act = armActuators(actor, a);
      if (type === 'club' && act.noHand) return `The ${a.toUpperCase()} has no hand actuator: no clubbing.`;
      if (type === 'club' && (act.shoulder || act.hand)) return `Shoulder or hand actuator hit in the ${a.toUpperCase()}: no clubbing.`;
    }
    if (type === 'club' && lowTarget && d === 0) return "A 'Mech can't club vehicles or infantry on the same level.";
    if (type === 'club' && lowTarget && d !== 1) return `The target is ${lv(d)}: a 'Mech can only club a vehicle or infantry one level higher.`;
    if (type === 'club' && prone && d !== 0 && d !== 1) return `The target is prone and ${lv(d)}: a prone 'Mech can be clubbed only on the same level or one level higher.`;
    if (type === 'club' && !lowTarget && Math.abs(d) > 1) return `The target is ${lv(d)}: clubs reach only one level up or down.`;
    if (type === 'push' && tt && tt !== 'mech') return "Only 'Mechs can be pushed.";
    if (type === 'push' && prone) return "A prone 'Mech can't be pushed.";
    if (type === 'push' && d !== 0) return `The target is ${lv(d)}: only a 'Mech on the same level can be pushed.`;
  }
  if (hull && type === 'dfa') return `${target.name} is ${unitHeight(target) + 1} levels high: nobody comes down on her.`;
  if (type === 'charge' && isMech && tt === 'aerospace_fighter') return "A landed fighter counts as a vehicle: it can't be charged by 'Mechs.";
  if (type === 'charge' || type === 'dfa') {
    if (Object.keys(firedThisTurn(actor)).length) return `${actor.name} fired weapons this turn: no ${type === 'dfa' ? 'death from above' : 'charge'}.`;
    const mv = movedThisTurn(actor);
    if (type === 'charge' && mv.mode === 'jumped') return 'A unit that jumped this turn cannot charge.';
    if (type === 'dfa' && mv.mode !== 'jumped') return "Death from above needs a jump this turn (set the sheet's movement to Jumped).";
    if (type === 'charge' && isInfantry(target)) return 'Infantry cannot be charged.';
    if (type === 'charge' && tt === 'protomech') return 'ProtoMechs cannot be charged.';
    if (type === 'charge' && isMech && tt === 'ground_vehicle') return "Vehicles may not be charged by 'Mechs.";
    if (type === 'charge' && tt === 'mech' && target.system?.conditions?.prone) return 'The target has fallen: the charge cannot be made.';
    if (type === 'charge' && isMech && tt === 'mech' && Math.abs(d) > 1) return `The target is ${lv(d)}: a charge only reaches a target within one level.`;
    if (type === 'charge' && (d > unitHeight(actor) || -d > unitHeight(target))) return `The target is ${lv(d)}: a charge only reaches a target within one level.`;
  }
  return null;
}

/** Actuator modifiers and damage halvings for a physical attack. */
export function actuatorEffects(actor, type, arm, weaponKey) {
  const mods = [];
  let halvings = 0;
  if (actor.type !== 'mech') return { mods, halvings };
  if (type === 'punchL' || type === 'punchR' || type === 'weapon') {
    const a = type === 'punchL' ? 'la' : type === 'punchR' ? 'ra' : arm;
    if (type === 'weapon' && !ARMS.has(a)) return { mods, halvings };
    if (type !== 'weapon' && hasClaw(actor, a)) mods.push({ label: 'Claw', value: 1 });
    const act = armActuators(actor, a);
    const n = act.upperArm + act.lowerArm;
    if (n) mods.push({ label: `Arm actuators missing or destroyed ×${n}`, value: 2 * n });
    if (type !== 'weapon' && act.hand) mods.push({ label: act.noHand ? 'No hand actuator' : 'Hand actuator', value: 1 });
    if (type !== 'weapon') halvings = n;
    if (hasAES(actor, a)) mods.push({ label: 'AES', value: -1 });
  } else if (type === 'kick') {
    const l = destroyedActuators(actor, 'll'), r = destroyedActuators(actor, 'rl');
    const n = l.upperLeg + l.lowerLeg + r.upperLeg + r.lowerLeg;
    const f = l.foot + r.foot;
    if (n) mods.push({ label: `Leg actuators ×${n}`, value: 2 * n });
    if (f) mods.push({ label: `Foot actuator${f > 1 ? 's' : ''}`, value: f });
    if (hasAES(actor, 'legs')) mods.push({ label: 'AES', value: -1 });
    halvings = n;
  } else if (type === 'club') {
    const n = ['la', 'ra'].reduce((t, a) => { const x = armActuators(actor, a); return t + x.upperArm + x.lowerArm; }, 0);
    if (n) mods.push({ label: `Arm actuators missing or destroyed ×${n}`, value: 2 * n });
    if (['la', 'ra'].some(a => hasClaw(actor, a))) mods.push({ label: 'Claw', value: 2 });
    if (['la', 'ra'].every(a => hasAES(actor, a))) mods.push({ label: 'AES', value: -1 });
  } else if (type === 'charge') {
    if (hasAES(actor, 'legs')) mods.push({ label: 'AES', value: -1 });
  } else if (type === 'push') {
    const n = ['la', 'ra'].reduce((t, a) => t + destroyedActuators(actor, a).shoulder, 0);
    if (n) mods.push({ label: `Shoulder hit${n > 1 ? 's' : ''}`, value: 2 * n });
  }
  return { mods, halvings };
}

/** Damage to the target for a successful physical attack (before 5-point grouping). */
export function physicalDamage(actor, type, { weaponKey = null, hexes = 0, halvings = 0 } = {}) {
  const t = num(actor.system.tonnage);
  // TSM at heat 9+ doubles punches, kicks, clubs and bladed physical weapons (not saws, drills and the like; MegaMek).
  const tsm = (tsmActive(actor) || (actor.type === 'mech' && industrialTSM(actor.system))) && (['punchL', 'punchR', 'kick', 'club'].includes(type) || (type === 'weapon' && PHYSICAL_WEAPONS[weaponKey]?.tsm)) ? 2 : 1;
  switch (type) {
    case 'punchL': case 'punchR': { const arm = type === 'punchL' ? 'la' : 'ra'; return halve(tsm * (Math.ceil(t / (hasClaw(actor, arm) ? 7 : 10)) + shieldBash(actor, arm)), halvings); }
    // By weight, and more with a melee weapon (a quad melee system twice that).
    case 'frenzy': return (t < 6 ? 1 : t <= 9 ? 2 : 3) + Math.ceil(t / 5) * ({ quad: 2, weapon: 1 }[actor.system.gear?.melee] ?? 0);
    case 'kick': return halve(tsm * Math.round(Math.ceil(t / 5) * (hasTalons(actor) ? 1.5 : 1)), halvings);
    case 'club': return tsm * Math.ceil(t / 5);
    case 'weapon': return tsm * (PHYSICAL_WEAPONS[weaponKey]?.dmg(t) ?? 0);
    // A 'Mech: a fifth of its weight × its target movement modifier + 1, the target's own hex counted (p. 78); a vehicle by the hex.
    case 'charge': return actor.type === 'mech' ? Math.ceil((t / 5) * (targetMoveMod(Math.max(0, num(hexes)) + 1) + 1)) : Math.ceil((t / 10) * Math.max(0, num(hexes)));
    case 'dfa': { const n = Math.ceil((t / 10) * 3); return hasTalons(actor) ? Math.ceil(n * 1.5) : n; }
    default: return 0;
  }
}

/* ------------------------------------------------------------------ */
/*  The attack                                                          */
/* ------------------------------------------------------------------ */

/**
 * A charge (or a skid into a unit) strikes: damage both ways.
 * Returns { hitResult, selfResult }.
 */
export async function chargeDamage(actor, targetActor, { hexes, direction, rolls, targetName = targetActor?.name || '', kind = 'charge', spikes = false }) {
  const barbs = spikes ? torsoSpikes(actor) : 0, arm = kind === 'charge' ? raisedShield(actor) : '';
  const damage = physicalDamage(actor, 'charge', { hexes }) + 2 * barbs, tt = targetActor?.type;
  const standing = tt === 'mech' && !targetActor.system?.conditions?.prone;
  const opts = { kind: 'physical', jolt: true };
  if (actor.type === 'ground_vehicle' && standing) opts.locationRoller = rollKickLocation;
  if (tt === 'mech') opts.extraPSR = [{ key: 'charged', label: kind === 'charge' ? 'Successfully charged' : 'Struck by a skidding unit', mod: 2 }];
  if (tt === 'ground_vehicle') opts.forceMotive = true;
  // Lances in a charge (p. 194).
  const lances = kind === 'charge' ? carriedMelee(actor).filter(m => m.key === 'lance' && m.works).length : 0;
  if (lances && tt === 'mech') opts.lance = { need: 5, checks: lances };
  const hitResult = damage > 0 ? { total: damage, ...await resolveDamageAgainst(targetActor, direction, fiveGroups(damage), rolls, targetName, opts) } : null;
  // Against a DropShip its own weight counts, as against a hill (Total Warfare p. 148).
  const back = Math.ceil(num((tt === 'naval_ship' ? actor : targetActor)?.system?.tonnage) / 10);
  const selfResult = back > 0 ? await resolveDamageAgainst(actor, 'front', fiveGroups(back), rolls, actor.name, {
    noIntercept: true, kind: 'physical', jolt: true, spikesOut: barbs > 0,
    ...(arm ? { locationRoller: fixedSpot(arm) } : {}), // it takes the blow on its raised shield
    extraPSR: actor.type === 'mech' && kind === 'charge' ? [{ key: 'charging', label: 'Made a successful charge', mod: 2 }] : [],
    forceMotive: actor.type === 'ground_vehicle' && kind === 'charge'
  }) : null;
  return { hitResult, selfResult };
}

/** The Punch / Kick Location Table chosen for a physical weapon at +4, or '' (levels that settle the table leave no choice). */
const tableChoice = (r, targetActor) => r.type === 'weapon' && PHYSICAL_WEAPONS[r.weaponKey]?.option && targetActor?.type === 'mech' && ['punch', 'kick'].includes(r.table)
  && !(num(r.levelDiff) && !targetActor.system?.conditions?.prone) ? r.table : '';

/** Every to-hit modifier of a physical attack, its first entry the Piloting rating, and what damaged actuators do to it. */
export function physicalMods(actor, targetActor, r) {
  const { type, weaponKey, arm } = r;
  const spec = PHYSICAL_TYPES[type], pw = type === 'weapon' ? PHYSICAL_WEAPONS[weaponKey] : null;
  const act = actuatorEffects(actor, type, arm, weaponKey);
  // A ProtoMech's frenzy needs a 4 before modifiers, whoever pilots it.
  const mods = type === 'frenzy' ? [{ key: 'piloting', label: 'Frenzy', value: 4 }, ...r.auto] : [
    skillMod(actor, 'piloting', r.piloting),
    { label: pw ? pw.label : spec.label, value: pw ? pw.mod : spec.mod },
    ...(tableChoice(r, targetActor) ? [{ label: `Aimed at the ${r.table === 'punch' ? 'upper body' : 'legs'}`, value: 4 }] : []),
    ...r.auto,
    ...act.mods
  ];
  if (type !== 'frenzy' && actor.type === 'mech' && industrialTSM(actor.system)) mods.push({ label: 'Industrial TSM', value: 2 });
  if (targetActor?.type === 'mech' && targetActor.system?.conditions?.prone) mods.push({ label: 'Target prone (adjacent)', value: -2 });
  if ((type === 'charge' || type === 'dfa') && targetActor && !isInfantry(targetActor)) {
    // Nobody dodges for an immobile target: it counts as Piloting 4.
    const diff = r.piloting - (['mech', 'naval_ship'].includes(targetActor.type) && isImmobile(targetActor) ? 4 : pilotingFor(targetActor));
    if (diff) mods.push({ label: 'Relative Piloting', value: diff });
  }
  if (['naval_ship', 'small_craft'].includes(targetActor?.type)) mods.push({ label: targetActor.type === 'naval_ship' ? 'As big as a DropShip' : 'As big as a small craft', value: -2 });
  if ((type === 'kick' || type === 'dfa') && isInfantry(targetActor)) mods.push({ label: 'Infantry target', value: 3 });
  if (type !== 'dfa') mods.push(...terrainMods(type === 'charge' ? { ...r.terrain, partialCover: false } : r.terrain));
  if (r.other) mods.push({ label: 'Other', value: r.other });
  return { mods, act };
}

/**
 * What a unit could do to a target next to it with its fists, feet or the physical weapon it carries, without asking: [{ r (for resolvePhysicalAttack), label, tn, damage }], the best first.
 * (Charges, death from above and pushes are for players to decide.)
 */
export function physicalOptions(actor, target) {
  const targetActor = target?.actor, { token } = actorToken(actor);
  if (!token?.center || !target?.center || !targetActor || reachBlock(actor, target)) return [];
  const map = mapAttackTerrain(actor, targetActor, token.center, target.center, { attackerElevation: unitElevation(actor, token.document), targetElevation: unitElevation(targetActor, target.document) }), levelDiff = map ? map.levelDiff : null;
  const facing = facingContext(actor, token, target, targetActor), arcCtx = facing && actor.type === 'mech' ? { from: facing.from, to: facing.to, facing: facing.attackerFacing, twist: facing.twist } : null;
  const auto = autoAttackMods(actor, null, targetActor).filter(m => ['crewInjury', 'crewFatigue', 'attackerMove', 'attackerProne', 'attackerSkid', 'targetMove', 'immobile', 'battleArmor', 'targetSkid', 'targetStuck', 'largeTarget'].includes(m.key)).map(x => ({ label: x.label, value: x.value }));
  const kinds = actor.type === 'protomech' ? [{ type: 'frenzy' }] : actor.type === 'mech' ? [...carriedMelee(actor).map(m => ({ type: 'weapon', weaponKey: m.key, arm: m.loc, label: m.label })), { type: 'kick' }, { type: 'punchL' }, { type: 'punchR' }, ...(clubHeld(actor) ? [{ type: 'club' }] : [])] : [];
  return kinds.filter(k => !physicalBlock(actor, k.type, { arm: k.arm, weaponKey: k.weaponKey, target: targetActor, levelDiff }) && (!arcCtx || physicalArcCheck({ type: k.type, arm: k.arm, forward: !!PHYSICAL_WEAPONS[k.weaponKey]?.forward, ...arcCtx }).ok)).map(k => {
    const r = { type: k.type, weaponKey: k.weaponKey ?? null, arm: k.arm ?? null, piloting: pilotingFor(actor), auto, table: '', blade: false, spikes: false, hexes: 0, terrain: { lightWoods: 0, heavyWoods: 0, targetWoods: map?.targetWoods ?? 'none', partialCover: !!map?.partialCover }, other: 0, direction: facing?.side ?? 'front', levelDiff, arcCtx, ignoreArc: false, ignoreReach: false };
    const { mods, act } = physicalMods(actor, targetActor, r), tn = sum(mods);
    return { r, label: k.label ?? PHYSICAL_TYPES[k.type].label, tn, damage: physicalDamage(actor, k.type, { weaponKey: r.weaponKey, hexes: 0, halvings: act.halvings }) };
  }).filter(x => x.tn <= 12 && x.damage > 0);
}

/** How a blow is drawn (fx-library.mjs). */
const blowLook = (type, key) => ['charge', 'dfa', 'push'].includes(type) ? 'ram' : type === 'weapon' && !/mace|flail|wrecking|ball/i.test(key ?? '') ? 'blade' : 'blow';

/** Open the physical attack dialog for a unit, roll, and resolve both sides. */
export async function physicalAttack(actor) {
  if (!actor) return;
  let target = [...(game.user?.targets ?? [])][0] || null;
  const { token: attackerToken, ambiguous } = actorToken(actor);
  if (ambiguous) { ui.notifications.warn(`${actor.name} has several tokens on this scene: select the one that is attacking.`); return; }
  // No unit targeted: offer an adjacent building (tw-buildings.mjs).
  if (!target && attackerToken) {
    const b = await chooseBuildingTarget(actor, attackerToken, { adjacentOnly: true });
    if (b === 'cancel') return;
    target = b;
  }
  const targetActor = target?.actor || null;
  const dist = attackerToken && target ? measureHexes(attackerToken, target) : null, far = reachBlock(actor, target);
  const metres = dist != null ? measureMeters([attackerToken.center, target.center])?.meters : null;
  const esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
  // The map's terrain regions: level difference, target terrain, water cover.
  const map = attackerToken?.center && target?.center && !target.building ? mapAttackTerrain(actor, targetActor, attackerToken.center, target.center,
    { attackerElevation: unitElevation(actor, attackerToken.document), targetElevation: unitElevation(targetActor, target.document) }) : null;
  const levelDiff = map ? map.levelDiff : null;
  const fromMap = map ? ' <span class="tw-hint">(from map)</span>' : '';

  // The attacks to choose from: the physical weapons it carries first, then the rest; what can't be done now is greyed out, with the reason.
  const isMech = actor.type === 'mech', carried = carriedMelee(actor);
  const signed = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
  const choices = [
    ...carried.map(m => ({ value: `weapon:${m.key}:${m.loc}`, type: 'weapon', weaponKey: m.key, arm: m.loc, label: `${m.label} — ${MECH_LOC_LABEL[m.loc] ?? m.loc.toUpperCase()} (${signed(PHYSICAL_WEAPONS[m.key].mod)})` })),
    ...(isMech ? Object.entries(PHYSICAL_TYPES).filter(([k]) => k !== 'frenzy') : actor.type === 'protomech' ? [['frenzy', PHYSICAL_TYPES.frenzy]] : [['charge', PHYSICAL_TYPES.charge]])
      .map(([k, v]) => ({ value: k, type: k, label: k === 'weapon' ? 'A physical weapon not on its sheet (GM) …' : k === 'club' && clubHeld(actor) ? `${v.label} (${CLUBS[clubHeld(actor)].toLowerCase()})` : v.label }))
      // Only what it has: its own physical weapons are listed above. The GM can still allow another.
      .filter(c => c.type !== 'weapon' || game.user.isGM)
  ].map(c => ({ ...c, why: c.value === 'weapon' ? null : target?.building && ['charge', 'dfa', 'push'].includes(c.type) ? 'not against a building'
    : physicalBlock(actor, c.type, { arm: c.arm, weaponKey: c.weaponKey, target: targetActor, levelDiff }) }));
  const first = choices.find(c => !c.why && c.value !== 'weapon') ?? choices[0];
  const typeOpts = choices.filter(c => c.type !== 'club' || clubHeld(actor)).map(c => `<option value="${c.value}"${c === first ? ' selected' : ''}${c.why ? ` disabled title="${esc(c.why)}"` : ''}>${esc(c.label)}${c.why ? ' — not now' : ''}</option>`).join('');
  const blocked = choices.filter(c => c.why);
  const wpnOpts = Object.entries(PHYSICAL_WEAPONS).map(([k, w]) => `<option value="${k}">${w.label} (${signed(w.mod)})</option>`).join('');
  const auto = autoAttackMods(actor, null, targetActor).filter(m => ['crewInjury', 'crewFatigue', 'attackerMove', 'attackerProne', 'attackerSkid', 'targetMove', 'immobile', 'battleArmor', 'targetSkid', 'targetStuck', 'largeTarget'].includes(m.key));
  const modRows = auto.map(x => `
      <div class="form-group"><label>${esc(x.label)}${x.hint ? ` <span class="tw-hint">${esc(x.hint)}</span>` : ''}</label><input type="number" name="auto_${x.key}" value="${x.value}" /></div>`).join('');
  // Facing: which attacks can reach the target (arcs), and the side it's hit on.
  const facing = attackerToken && target?.center ? facingContext(actor, attackerToken, target, targetActor) : null;
  const arcCtx = facing && actor.type === 'mech' ? { from: facing.from, to: facing.to, facing: facing.attackerFacing, twist: facing.twist } : null;
  const outOfArc = arcCtx ? ['punchL', 'punchR', 'kick', 'club', 'push']
    .map(t => ({ t, c: physicalArcCheck({ type: t, ...arcCtx }) })).filter(x => !x.c.ok) : [];
  const dirOpts = ATTACK_DIRECTIONS.map(d => `<option value="${d.key}"${d.key === facing?.side ? ' selected' : ''}>${d.label}${d.key === facing?.side ? ' (from facing)' : ''}</option>`).join('');

  const content = `
    <div class="tw-attack-dialog">
      <p class="tw-atk-target">${target ? `Target: <strong>${esc(target.name)}</strong>${dist != null ? ` · ${dist} hex${dist === 1 ? '' : 'es'}${metres ? ` (${formatMeters(metres)})` : ''}` : ''}` : 'No target selected.'}</p>
      ${armorLine(targetActor) ? `<p class="tw-fire-armor"><i class="fa-solid fa-shield-halved"></i> ${esc(armorLine(targetActor))}</p>` : ''}
      ${target?.building ? `<p class="tw-fire-map"><i class="fa-solid fa-building"></i> ${esc(target.name)}: ${esc(target.building.cls)} building, CF ${target.building.cf} — adjacent: automatic hit (punch, kick, club or physical weapon)</p>` : ''}
      ${map ? `<p class="tw-fire-map"><i class="fa-solid fa-mountain"></i> From the map: ${esc(levelText(levelDiff))} · target in ${esc(map.summary.find(x => x.startsWith('target in'))?.slice(10) ?? 'clear')}</p>` : ''}
      ${outOfArc.length ? `<p class="tw-phys-arc">Out of arc: ${esc(outOfArc.map(x => PHYSICAL_TYPES[x.t].label).join(', '))} — ${esc(outOfArc[0].c.why)}${outOfArc.length > 1 ? ' (and similar)' : ''}.</p>` : ''}
      <div class="form-group"><label>Attack</label><select name="type">${typeOpts}</select></div>
      ${isMech ? `
      <div class="form-group tw-phys-weapon"><label>Physical weapon <span class="tw-hint">one not in the critical slots</span></label><select name="weaponKey">${wpnOpts}</select></div>
      <div class="form-group tw-phys-weapon"><label>Weapon arm</label><select name="arm"><option value="ra">Right arm</option><option value="la">Left arm</option></select></div>` : ''}
      ${isMech && targetActor?.type === 'mech' ? `<div class="form-group tw-phys-table"><label>Location table <span class="tw-hint">upper body or legs: +4 to hit</span></label><select name="table"><option value="">Standard</option><option value="punch">Upper body (Punch Location Table)</option><option value="kick">Legs (Kick Location Table)</option></select></div>` : ''}
      ${carried.some(m => m.key === 'retractableBlade' && m.works) ? `<div class="form-group tw-phys-blade"><label>Extend the blade <span class="tw-hint">a hit rolls for a critical; 1 in 6 to break it</span></label><input type="checkbox" name="blade" /></div>` : ''}
      ${far && game.user.isGM ? `<div class="form-group"><label>Ignore reach <span class="tw-hint">GM: allow it from this far away (noted on the card)</span></label><input type="checkbox" name="ignoreReach" /></div>` : ''}
      <p class="tw-phys-preview" aria-live="polite"></p>
      ${blocked.length ? `<details class="tw-phys-blocked"><summary>${blocked.length} attack${blocked.length === 1 ? '' : 's'} not possible now</summary><ul>${blocked.map(c => `<li><b>${esc(c.label)}</b>: ${esc(c.why)}</li>`).join('')}</ul></details>` : ''}
      <div class="form-group"><label>Piloting rating <span class="tw-hint">${esc(skillHint(actor, 'piloting'))}</span></label><input type="number" name="piloting" value="${pilotingFor(actor)}" /></div>
      ${modRows}
      <div class="form-group tw-phys-charge"><label>Charge: hexes moved <span class="tw-hint">not counting the target's hex</span></label><input type="number" name="hexes" value="${movedThisTurn(actor).hexes}" min="0" /></div>
      ${torsoSpikes(actor) ? `<div class="form-group tw-phys-charge"><label>Lead with the spikes <span class="tw-hint">+${2 * torsoSpikes(actor)} damage; any that are struck may break off</span></label><input type="checkbox" name="spikes" /></div>` : ''}
      <fieldset class="tw-terrain"><legend>Terrain (not used for death from above)</legend>
        <div class="form-group"><label>Light woods hexes between</label><input type="number" name="lightWoods" value="0" min="0" /></div>
        <div class="form-group"><label>Heavy woods hexes between</label><input type="number" name="heavyWoods" value="0" min="0" /></div>
        <div class="form-group"><label>Target standing in${fromMap}</label><select name="targetWoods">${[['none', 'Open'], ['light', 'Light woods / smoke (+1)'], ['heavy', 'Heavy woods / smoke (+2)'], ['ultra', 'Ultra-heavy woods / jungle (+3)']].map(([k, l]) => `<option value="${k}"${k === (map?.targetWoods ?? 'none') ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="form-group"><label>Partial cover (+1)${map?.partialCover ? ` <span class="tw-hint">(from map: ${esc(map.coverWhy)})</span>` : ''}</label><input type="checkbox" name="partialCover"${map?.partialCover ? ' checked' : ''} /></div>
      </fieldset>
      <div class="form-group"><label>Other modifier <span class="tw-hint">+ makes the roll harder, − easier</span></label><input type="number" name="other" value="0" /></div>
      <div class="form-group"><label>Attack Direction</label><select name="direction">${dirOpts}</select></div>
      ${arcCtx ? `<div class="form-group"><label>Ignore arc <span class="tw-hint">make an attack outside its arc anyway (noted on the card)</span></label><input type="checkbox" name="ignoreArc" /></div>` : ''}
    </div>`;

  /** The attack as the form stands now. */
  const read = (f) => {
    const c = choices.find(x => x.value === f.type.value) ?? { type: f.type.value };
    return {
      type: c.type,
      weaponKey: c.weaponKey ?? f.weaponKey?.value ?? null,
      arm: c.arm ?? f.arm?.value ?? null,
      piloting: num(f.piloting.value),
      auto: auto.map(x => ({ label: x.label, value: num(f[`auto_${x.key}`]?.value) })),
      table: f.table?.value ?? '',
      blade: !!f.blade?.checked,
      spikes: !!f.spikes?.checked,
      hexes: Math.max(0, num(f.hexes.value)),
      terrain: {
        lightWoods: Math.max(0, num(f.lightWoods.value)),
        heavyWoods: Math.max(0, num(f.heavyWoods.value)),
        targetWoods: f.targetWoods.value,
        partialCover: !!f.partialCover.checked
      },
      other: num(f.other.value),
      direction: f.direction.value,
      levelDiff,
      arcCtx,
      ignoreArc: !!f.ignoreArc?.checked,
      ignoreReach: !!f.ignoreReach?.checked
    };
  };
  const wire = (root) => {
    const form = root?.querySelector('form') ?? root?.closest?.('form');
    if (!form) return;
    const show = (selector, on) => form.querySelectorAll(selector).forEach(el => { el.style.display = on ? '' : 'none'; });
    const refresh = () => {
      show('.tw-phys-weapon', form.elements.type.value === 'weapon');
      show('.tw-phys-charge', form.elements.type.value === 'charge');
      const now = read(form.elements);
      show('.tw-phys-table', now.type === 'weapon' && !!PHYSICAL_WEAPONS[now.weaponKey]?.option && !(num(levelDiff) && !targetActor?.system?.conditions?.prone));
      show('.tw-phys-blade', !!bladeIn(actor, now.type));
      const line = form.querySelector('.tw-phys-preview');
      if (line) line.innerHTML = physicalPreview(actor, target, read(form.elements));
    };
    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);
    refresh();
  };

  const r = await DialogV2.wait({
    window: { title: `Physical Attack — ${actor.name}`, icon: "fa-solid fa-hand-fist" },
    content,
    render: (event, dialog) => wire(dialog?.element ?? event?.target?.element ?? null),
    buttons: [
      { action: "roll", label: "Roll Attack", icon: "fa-solid fa-dice", default: true, callback: (ev, button) => read(button.form.elements) },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
    ],
    rejectClose: false
  });
  if (!r || r === "cancel") return;
  return resolvePhysicalAttack(actor, target, r);
}

/** A working retractable blade in the arm of this punch. */
const bladeIn = (actor, type) => ['punchL', 'punchR'].includes(type) && carriedMelee(actor).some(m => m.key === 'retractableBlade' && m.works && m.loc === (type === 'punchL' ? 'la' : 'ra'));

/**
 * Why the target is out of reach, or null: a physical attack reaches the next
 * hex, 30 m from centre to centre on a gridless map.
 */
export function reachBlock(actor, target) {
  if (!target || target.building) return null;
  const { token } = actorToken(actor), hexes = token?.center && target.center ? measureHexes(token, target) : null;
  if (hexes === null || hexes <= 1) return null;
  const d = measureMeters([token.center, target.center]);
  return `${target.name || 'The target'} is ${d?.meters ? formatMeters(d.meters) : `${hexes} hexes`} away: physical attacks reach ${GROUND_HEX_M} m.`;
}

/** "Needs 6+ · 12 damage", or why the attack can't be made (HTML). */
export function physicalPreview(actor, target, r) {
  const targetActor = target?.actor || null, esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
  const why = target?.building ? '' : (r.ignoreReach ? null : reachBlock(actor, target)) ?? physicalBlock(actor, r.type, { arm: r.arm, weaponKey: r.weaponKey, target: targetActor, levelDiff: r.levelDiff });
  if (why) return `<b class="no">${esc(why)}</b>`;
  const { mods, act } = physicalMods(actor, targetActor, r), tn = sum(mods);
  const arc = r.arcCtx && actor.type === 'mech' ? physicalArcCheck({ type: r.type, arm: r.arm, forward: !!PHYSICAL_WEAPONS[r.weaponKey]?.forward, ...r.arcCtx }) : null;
  const dmg = physicalDamage(actor, r.type, { weaponKey: r.weaponKey, hexes: r.hexes, halvings: act.halvings }) + (r.type === 'charge' && r.spikes ? 2 * torsoSpikes(actor) : 0);
  const chance = [36, 36, 36, 35, 33, 30, 26, 21, 15, 10, 6, 3, 1][Math.max(0, tn)] ?? 0;
  return `${target?.building ? '<b>Automatic hit</b>' : `Needs <b>${tn > 12 ? 'more than 12' : `${Math.max(2, tn)}+`}</b> (${Math.round(chance / 36 * 100)}%)`} · ${r.type === 'push' ? 'pushes the target one hex' : `<b>${dmg}</b> damage`}${arc && !arc.ok ? ` · <b class="no">out of arc: ${esc(arc.why)}</b>` : ''}`;
}

/**
 * Where a physical attack's units end up: { moves, notes, stay }. `stay` says
 * why nobody moves. Null when the tokens aren't there to move, or the setting is off.
 */
async function physicalDisplacement(actor, target, type, hit, rolls) {
  const mover = actorToken(actor).token?.document, doc = target?.document, targetActor = target?.actor;
  if (!displaceOn() || !mover?.uuid || !doc?.uuid || !targetActor || mover.parent !== doc.parent) return null;
  if (landed(targetActor)) return type === 'push' || !hit ? null : { stay: `${target.name || targetActor.name} doesn't budge: ${actor.name} stays where it is`, moves: [], notes: [] };
  const map = mapOf(doc), from = tokenCenter(mover), at = tokenCenter(doc), away = bearing(from, at), name = target.name || targetActor.name;
  const follow = () => { const e = canEnter(actor, mover, from, at, map, { landing: type === 'dfa' }); return { actor, doc: mover, from, ...e, to: { ...e.to } }; };
  const said = (moves, text) => `${text} ${compass(bearing(moves[0].from, moves[0].to))}`;
  if (type === 'push' || (type === 'charge' && hit)) {
    const d = displacement(targetActor, doc, away, map, { leaving: [mover] });
    if (!d.moves) return { stay: `${name} can't be displaced (${d.why}): nobody moves`, moves: [], notes: [] };
    return { moves: [...d.moves, follow()], notes: [`${said(d.moves, `${name} is ${type === 'push' ? 'pushed' : 'driven'} one hex`)}; ${actor.name} moves into its place`] };
  }
  // A 'Mech that misses its charge never leaves its hex, nor does the target (p. 78).
  if (type === 'charge' && actor.type === 'mech') return { stay: 'The charge misses: both units stay where they are', moves: [], notes: [] };
  if (type === 'charge') {
    // Past the target: the hex to the left or right, the higher one or either.
    const sides = [60, -60].map(o => displacement(actor, mover, away + o, map)).filter(x => x.moves);
    if (sides.length > 1 && sides[0].moves[0].drop === sides[1].moves[0].drop) { const r = await rolled("1d6"); rolls.push(r); if (r.total > 3) sides.reverse(); }
    else sides.sort((a, b) => a.moves[0].drop - b.moves[0].drop);
    return sides.length ? { moves: sides[0].moves, notes: [`${said(sides[0].moves, `${actor.name} runs past, one hex`)}`], choice: [actor] } : { stay: `${actor.name} has no room to pass and stays where it is`, moves: [], notes: [] };
  }
  // Death from above: the target has to make room; missed, it may choose where.
  const d = hit ? displacement(targetActor, doc, away, map, { offsets: ANYWHERE, leaving: [mover] }) : preferredDisplacement(targetActor, doc, away, map);
  if (!d.moves) return { stay: `${name} has nowhere to go (${d.why}): by the rules ${hit ? 'it' : actor.name} is destroyed — GM's call`, moves: [], notes: [] };
  return { moves: [...d.moves, { ...follow(), drop: 0 }], choice: hit ? [] : [targetActor],
    notes: [`${said(d.moves, `${name} ${hit ? 'is driven' : 'gets out of the way,'} one hex`)}; ${actor.name} comes down in its place`] };
}

/**
 * Roll and resolve a physical attack from dialog values. Exposed for tests.
 * @param {Actor} actor
 * @param {Token|null} target
 * @param {object} r  dialog result
 */
export async function resolvePhysicalAttack(actor, target, r) {
  const targetActor = target?.actor || null;
  const { type, weaponKey, arm } = r;
  const levelDiff = r.levelDiff ?? null;
  const d = levelDiff ?? 0;
  const block = target?.building && ['charge', 'dfa', 'push'].includes(type)
    ? `${PHYSICAL_TYPES[type]?.label ?? type} against a building isn't supported — punch, kick, club or use a physical weapon.`
    : physicalBlock(actor, type, { arm, weaponKey, target: targetActor, levelDiff });
  if (block) { ui.notifications.warn(block); return null; }
  // Out of reach: only the GM can let it stand.
  const far = reachBlock(actor, target), reachWaived = !!far && !!r.ignoreReach && game.user.isGM;
  if (far && !reachWaived) { ui.notifications.warn(far); return null; }

  const spec = PHYSICAL_TYPES[type];
  const pw = type === 'weapon' ? PHYSICAL_WEAPONS[weaponKey] : null;
  // Arc (a 'Mech's facing on the map): refused unless the player ticked "Ignore arc".
  const arc = r.arcCtx && actor.type === 'mech' ? physicalArcCheck({ type, arm, forward: !!pw?.forward, ...r.arcCtx }) : null;
  if (arc && !arc.ok && !r.ignoreArc) {
    ui.notifications.warn(`${pw ? pw.label : spec.label}: ${arc.why}. Tick "Ignore arc" to make it anyway.`);
    return null;
  }
  const { mods, act } = physicalMods(actor, targetActor, r);
  const shown = mods.filter(m => m.value !== 0 || m.key === 'piloting');
  const tn = sum(mods);

  beginRecording();
  // A target inside a building is shielded by it; a building target takes the blow.
  beginShield(targetActor, target, actor, actorToken(actor).token);
  if (target?.building) beginBuildingTarget(target);
  const roll = await rolled("2d6");
  const rolls = [roll];
  // An adjacent building can't be missed.
  const hit = !!target?.building || roll.total >= tn;
  const dice = roll.dice[0]?.results?.map(x => x.result) ?? [];

  // Record the attack (one per turn; two punches may combine).
  const key = currentTurnKey();
  if (key && (actor.isOwner || game.user.isGM)) {
    await writeDoc(actor, { 'flags.mech-foundry.physical': { key, list: [...physicalThisTurn(actor), type], ...(pw?.heat ? { heat: pw.heat } : {}) } });
  }

  const notes = [];
  let hitResult = null, selfResult = null, fall = null, pricked = null;
  if (hit && type === 'club' && clubHeld(actor) === 'tree' && (actor.isOwner || game.user.isGM)) {
    await writeDoc(actor, { 'flags.mech-foundry.club': null });
    notes.push('The tree it used as a club breaks');
  }
  const tType = targetActor?.type;
  const tStanding = tType === 'mech' && !targetActor.system?.conditions?.prone;

  if (hit) {
    const damage = physicalDamage(actor, type, { weaponKey, hexes: r.hexes, halvings: act.halvings });
    let opts = {};
    let groups = [damage];
    let direction = r.direction;
    const armAttack = type === 'punchL' || type === 'punchR' || type === 'weapon';
    const swing = type === 'weapon' || type === 'club', name = target?.name || 'The target', aimed = tableChoice(r, targetActor);
    if ((armAttack || type === 'club') && d === 1 && (tType !== 'mech' || tStanding)) {
      // Reaching up a level: a 'Mech's legs (Kick Location Table); a vehicle / infantry: the normal table.
      if (tType === 'mech') opts.locationRoller = rollKickLocation;
      notes.push(`${name} is a level higher: ${tType === 'mech' ? 'the blow lands on its legs (Kick Location Table)' : 'normal hit location table'}`);
    } else if ((type === 'kick' || swing) && tStanding && d === -1) {
      opts.locationRoller = rollPunchLocation;
      notes.push(`${name} is a level lower: ${type === 'kick' ? 'the kick lands high' : 'the blow lands high'} (Punch Location Table)`);
    } else if (type === 'punchL' || type === 'punchR' || pw?.table === 'punch' || aimed === 'punch') opts.locationRoller = rollPunchLocation;
    // (A 'Mech on the ground is kicked anywhere: the normal table.)
    else if (((type === 'kick' && tStanding) || type === 'frenzy' || aimed === 'kick') && tType === 'mech') opts.locationRoller = rollKickLocation;
    if (pw?.lance) opts.lance = { need: 9, checks: 1 };
    // A retractable blade driven in with the punch: a critical roll where it struck; on a 1 it breaks.
    if (r.blade && bladeIn(actor, type)) {
      opts.autoCrit = true;
      const br = await rolled("1d6"), arm = type === 'punchL' ? 'la' : 'ra';
      rolls.push(br);
      notes.push(`The retractable blade goes in: a critical roll${br.total === 1 ? '; it breaks off (1)' : ''}`);
      if (br.total === 1) {
        const slots = foundry.utils.deepClone(actor.system.critSlots?.[arm] ?? []), blade = slots.find(x => !x.hit && PHYSICAL_WEAPONS.retractableBlade.name.test(x.name ?? ''));
        if (blade) { blade.hit = true; await writeDoc(actor, { [`system.critSlots.${arm}`]: slots }); }
      }
    }
    if (type === 'dfa') {
      groups = fiveGroups(damage);
      if (tType === 'ground_vehicle') direction = 'front';
      else if (tType === 'mech' && !tStanding) direction = 'rear';
      else opts.locationRoller = rollPunchLocation;
      if (tType === 'mech') opts.extraPSR = [{ key: 'dfa', label: 'Hit by death from above', mod: 2 }];
    }
    if (type === 'kick' && tType === 'mech') opts.extraPSR = [{ key: 'kicked', label: 'Was kicked', mod: 0 }];
    if (type === 'club' && tType === 'mech') opts.extraPSR = [{ key: 'clubbed', label: 'Was hit by a club', mod: 0 }];

    if (type === 'push') {
      if (targetActor && !targetActor.system?.conditions?.prone) {
        await writeDoc(targetActor, { 'flags.mech-foundry.psr': queuePSR(targetActor, [{ key: 'pushed', label: 'Was pushed', mod: 0 }]) });
      }
      notes.push(`${target?.name || 'Target'} must make a Piloting Skill Roll`);
    } else if (type === 'charge') ({ hitResult, selfResult } = await chargeDamage(actor, targetActor, { hexes: r.hexes, direction, rolls, targetName: target?.name || '', spikes: !!r.spikes }));
    else if (damage > 0) {
      const frag = await resolveDamageAgainst(targetActor, direction, groups, rolls, target?.name || '', { ...opts, kind: 'physical' });
      hitResult = { total: damage, ...frag };
    }

    // It struck spikes with its own body (p. 196).
    const with_ = { punchL: ['la'], punchR: ['ra'], charge: ['ct'], dfa: ['ll', 'rl'], kick: [locationGone(actor, 'rl') ? 'll' : 'rl'] }[type];
    if (hitResult?.spiked && with_ && actor.type === 'mech') {
      let i = 0;
      pricked = await resolveDamageAgainst(actor, 'front', with_.map(() => 2 / with_.length), rolls, actor.name, { noIntercept: true, locationRoller: (dir) => fixedSpot(with_[i++])(dir) });
      notes.push(`${target?.name || 'The target'}'s spikes do 2 damage to ${actor.name}`);
    }
    // The attacker's side of charges and death from above.
    if (type === 'dfa') {
      selfResult = await resolveDamageAgainst(actor, 'front', fiveGroups(Math.ceil(num(actor.system.tonnage) / 5)), rolls, actor.name, {
        noIntercept: true, kind: 'physical',
        locationRoller: rollKickLocation,
        extraPSR: [{ key: 'dfaMade', label: 'Made death from above', mod: 2 }]
      });
    }
  } else {
    // A missed blow at a unit inside a building hits the building instead.
    if (activeShield() && !['push', 'charge', 'dfa'].includes(type)) {
      const dmg = physicalDamage(actor, type, { weaponKey, hexes: r.hexes, halvings: act.halvings });
      if (shieldMiss(targetActor, dmg)) notes.push(`The miss hits the building: ${dmg} damage`);
    }
    if (type === 'kick') {
      await writeDoc(actor, { 'flags.mech-foundry.psr': queuePSR(actor, [{ key: 'missedKick', label: 'Missed a kick', mod: 0 }]) });
      notes.push(`${actor.name} missed a kick: Piloting Skill Roll required`);
    }
    if (pw?.selfHit && roll.total === 2) {
      // It swings round and strikes its owner for half its damage.
      const back = Math.ceil(physicalDamage(actor, type, { weaponKey, halvings: act.halvings }) / 2);
      selfResult = await resolveDamageAgainst(actor, 'front', [back], rolls, actor.name, { noIntercept: true, kind: 'physical', extraPSR: [{ key: 'selfHit', label: `Struck by its own ${pw.label.toLowerCase()}`, mod: 0 }] });
      notes.push(`A 2: the ${pw.label.toLowerCase()} strikes ${actor.name} itself for ${back}`);
    }
    if (type === 'dfa') {
      notes.push(`${actor.name} misses and crashes down (falls 2 levels, rear hit locations)`);
      fall = await resolveFall(actor, { levels: 2, rearOnly: true, rolls });
    }
  }
  if (hit && ['kick', 'club', 'charge', 'dfa'].includes(type) && tType === 'mech' && tStanding) {
    notes.push(`${target?.name || 'Target'} must make a Piloting Skill Roll`);
  }
  if (hit && (type === 'charge' || type === 'dfa') && actor.type === 'mech') notes.push(`${actor.name} must make a Piloting Skill Roll`);

  // Put the units where the attack leaves them. A unit with a choice of hex, or
  // that isn't moved for the players, may move its token once this turn outside
  // the Movement Phase.
  let after = {};
  if (type === 'charge' || type === 'dfa' || (type === 'push' && hit)) {
    const d = await physicalDisplacement(actor, target, type, hit, rolls);
    if (d?.stay) notes.push(d.stay);
    else if (d) {
      notes.push(...d.notes);
      if (type === 'dfa') for (const m of d.moves) if (m.actor === actor) m.landing = true;
      after = await carryOut(d.moves, { notes, rolls });
      if (d.choice?.length) notes.push(`${d.choice[0].name} may choose another hex: move its token once`);
    } else notes.push(...byHand(type, hit, actor.name, target?.name || 'the target'));
    const turnKey = currentTurnKey();
    const free = type === 'charge' && !hit && actor.type === 'mech' ? [] : d ? d.choice ?? [] : type === 'push' ? [targetActor, actor] : type === 'charge' ? [actor, ...(hit ? [targetActor] : [])] : [actor, targetActor];
    if (turnKey) for (const a of free.filter(Boolean)) await writeDoc(a, { 'flags.mech-foundry.mayMove': { key: turnKey } });
  }

  // A PSR the damage already queued shows as an alert; drop the duplicate note.
  const psrNote = (name) => `${name} must make a Piloting Skill Roll`;
  const shownNotes = notes.filter(n => !(n === psrNote(target?.name || 'Target') && hitResult?.psrReasons?.length)
    && !(n === psrNote(actor.name) && selfResult?.psrReasons?.length));
  const shot = {
    weaponName: pw ? pw.label : spec.label,
    location: pw ? (arm || '').toUpperCase() : '',
    targetName: target?.name || '', attackerName: actor.name,
    mods: shown, weaponMods: [], tn, dice, rollTotal: roll.total, hit, margin: Math.abs(roll.total - tn),
    outOfRange: false, damage: hit ? hitResult?.total ?? physicalDamage(actor, type, { weaponKey, hexes: r.hexes, halvings: act.halvings }) : 0,
    hitResult
  };
  const shielded = await endShield();
  const hitBuilding = target?.building ? await endBuildingTarget(rolls) : null;
  if (target?.building) shownNotes.unshift(`${target.name}: automatic hit (adjacent building)`);
  if (reachWaived) shownNotes.push(`${far} The GM allowed it.`);
  if (arc && !arc.ok) shownNotes.push(`Made outside its ${arc.label} (${arc.why}) — allowed by the player / GM.`);
  // What it looks like (visual only).
  await animateVolley(actorToken(actor).token, target, [{ weapon: { name: shot.weaponName }, shot, look: blowLook(type, weaponKey) }]);
  const card = volleyCard({
    alerts: [shielded?.alert, hitBuilding?.alert].filter(Boolean),
    title: spec.label, icon: 'fa-hand-fist',
    attackerName: actor.name, targetName: target?.name || '',
    ctxLine: r.direction ? `${r.direction[0].toUpperCase()}${r.direction.slice(1)}` : '',
    round: roundLabel(), baseMods: shown, shots: [shot],
    notes: shownNotes, selfFrags: [selfResult, pricked].filter(Boolean), selfName: actor.name
  });
  const cardContent = await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-volley.hbs", card);
  await ChatMessage.create({ flags: { 'mech-foundry': withSummary(endRecording(), volleySummary(card, { ...summaryContext(), kind: 'physical', attacker: actor, target: targetActor })) }, speaker: ChatMessage.getSpeaker({ actor }), flavor: `${spec.label}`, content: cardContent, rolls });
  if (fall) await postCard(actor, 'Death From Above — Missed', { results: [], fall }, []);
  await displacementCards(after);
  if (hitBuilding?.occupants) await postOccupantCard(target.name, hitBuilding.occupants);
  const collapse = shielded?.collapse ?? hitBuilding?.collapse;
  if (collapse) await collapseBuilding(collapse.uuid, { cfBefore: collapse.cfBefore });
  return { hit, tn, mods: shown, hitResult, selfResult, pricked, notes, fall };
}
