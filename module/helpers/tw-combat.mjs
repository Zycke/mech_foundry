/**
 * Total Warfare combat automation — shared logic for mech / ground vehicle /
 * aerospace / small-craft unit sheets. Covers the full weapon-fire sequence:
 * a GATOR to-hit dialog (2d6 vs. an assembled target number), then, on a hit,
 * the target-type hit-location table, damage through armor→structure(/SI) with
 * transfer, cluster grouping, motive damage and criticals (mech determining-
 * crits resolved against the per-location critical-slot model), plus the mech
 * heat phase and Scene-Region area attacks. Rules verified against Total Warfare
 * and the A Time of War conversion (see atow-conversion.mjs).
 */
import { fireSquad, bestKinds, hitSquad, squadGuns, squadOf } from "./tw-squad.mjs";
import { rolled } from "./dice.mjs";
import { cargoHit, insideLost, insideOf, shakeInside } from "./tw-aboard.mjs";
import { CREW_BOXES, bayStrength, baysBehind, isDropShip, isShip, landed, pointDefense, pointDefenseUpdate, shipThreshold } from "./tw-ship.mjs";
import { faultHeat, faultyWeapon } from "./tw-faults.mjs";
import { physicalHeat } from "./tw-melee.mjs";
import {
  actorSkillRating, applyCrewDamage, CREW_DAMAGE, VEHICLE_DRIVING_SKILLS
} from "./atow-conversion.mjs";
import { beginRecording, endRecording, writeDoc } from "./gm-relay.mjs";
import { AERO_HEX_M, GROUND_HEX_M, measureHexes, pixelsPerMeter, sceneHexPixels } from "./tw-scale.mjs";
import { arcCheck, attackSide, tokenFacing, twistOf } from "./tw-facing.mjs";
import { hexAt, mapAttackTerrain, terrainRegions, terrainRowBlock, unitElevation } from "./tw-terrain.mjs";
import { beginBuildingTarget, beginShield, chooseBuildingTarget, collapseBuilding, endBuildingTarget, endShield, postOccupantCard } from "./tw-buildings.mjs";
import { MECH_TRANSFER, locationGone, locationHasCase, mechWeaponLocation } from "./tw-mech-locations.mjs";
import {
  activeBuildingTarget, activeShield, beginUnsaved, buildingTargetHit, endUnsaved, setBuildingTarget, setShield, shieldGroups, shieldMiss, unitNow, writeUnit
} from "./tw-shield.mjs";
import { ammoMunition } from "./megamek-import.mjs";
import { electronicWarfare, opposed } from "./tw-ecm.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { animateAir, animateVolley } from "./tw-animate.mjs";
import { unitGear } from "./tw-gear.mjs";
import { formOf } from "./form-dialog.mjs";
import { airBattle, airShot, airState, airTarget, airborne } from "./tw-air.mjs";
import { skyShot } from "./tw-air-runs.mjs";
import { keepLoad, roundName, shotsFlag } from "./tw-supplies.mjs";
import { flakFrom, skyMod, wingHit, wingOf } from "./tw-wings.mjs";
import { arrayGuns, arrayReady, behindShield, capacitor, capacitorHeat, capacitorSlot, fittedWeapon, hurtStructure, isArray, isCapacitor, isIndustrial, raisedShield, shieldState, shielded, spikesIn, structureCrit, structureKind } from "./tw-mech-gear.mjs";
import {
  STEALTH_HEAT, armorAt, armorLine, armorTracker, barrier, damageKind, fireResistant, shedsHeat, piercingMod, stealthActive, stealthOn, tableCritMod
} from "./tw-armor.mjs";
import { facingChanges, mechLocChanges, poolChange, volleyCard, roundLabel, ammoFooter, heatCard, rollCard, rollSummary, summaryContext, volleySummary, withSummary } from "./tw-cards.mjs";
import { workedOut, currentPhaseKey, currentTurnKey, fallingOf, justDropped } from "./tw-turn.mjs";
import { isTaser, taserDown, taserEffect, taserState } from "./tw-taser.mjs";
import { hullAtRisk, LEGS, overWater, unarmored, waterShot, wetLocations } from "./tw-water.mjs";
import { isProto, protoVolleyConflict, protoWeaponBlock, protoWeapons } from "./tw-proto.mjs";
import { resolveProtoDamage } from "./tw-proto-damage.mjs";
import { autoAttackMods, hullDownMods, isImmobile, movedThisTurn, pilotUnconscious, rangeDependentMods, terrainMods, vehicleWeaponLocation } from "./tw-movement.mjs";
import { damagePSRUpdate, pendingPSR, queuePSR, rollsLater, warriorDamage } from "./tw-psr.mjs";
import { BOMB_KINDS, bombCount, bombWrite } from "./tw-bombs.mjs";
import {
  aeroAngleMod, aeroAttackMods, aeroFireBlock, aeroMaxBracket, aeroRangeBracket, aeroTurnState, aeroWeaponMods,
  airToGroundMods, flies, isAero, isAirToGround, buildsHeat } from "./tw-aero.mjs";
import { aimedUp, reachesUp,
  apFiredThisTurn, attachment, baAttackHits, baTroopers, baWeaponKind, burstDice, carrierDestroyed, beastOf, twoGroups, ciRangeBracket, crewedGuns, fieldGunCrew, firingTroopers, flushIntercepts, infantryDamageClass, interceptAt, interceptCache, isBattleArmor, isInfantry, killRidersOn, liveTroopers, missileColumns, platoonAttackDamage, platoonProfile, platoonWeapon, resolveBattleArmorDamage, resolvePlatoonHit, riderLocations, stealthAt, stealthMod, stealthRow, untargetableReason
} from "./tw-infantry.mjs";
import { crewConditionMods, skillHint, skillMod, skillSource } from "./tw-skills.mjs";
import { fireTN, strayFire, tryIgnite } from "./tw-fire.mjs";
import { firesIndirectly, indirectShot, isMortar, markSpotting, spottersFor } from "./tw-indirect.mjs";
import { isArtillery, isArtilleryCannon, isDispenser, munitionKeys, munitionShots,
  EXTERNAL_HEAT_CAP, MUNITIONS, ammoField, ammoPools, amsUsedThisTurn, apCritMod, clusterRollTotal, externalHeat, fireModes, flamerHeat, guidanceLost, guidanceMods,
  hasAnyAmmo, isMissileAttack, jams, lbxSize, modeToHit, acSize, POD_KINDS, isINarc, munitionOf, munitionToHit, narcPods, readyAMS, shotsFor, shotsLeft, taggedThisTurn,
  canAim, inertAmmo, isAutocannon, plasmaEffect, targetingMods, toHitByRange, tracksHeat, weaponAtRange, weaponKind
} from "./tw-weapons.mjs";

const { DialogV2 } = foundry.applications.api;

const num = (v) => Number(v) || 0;

/** Has this unit's heat already been resolved this turn? */
export function heatResolvedThisTurn(actor) {
  const key = currentTurnKey();
  return !!key && actor?.flags?.['mech-foundry']?.heatDone?.key === key;
}

/** Heat-based to-hit penalty (mech/aero): +1@8, +2@13, +3@17, +4@24. */
export function heatToHitMod(actor) {
  const h = num(actor?.system?.heat?.value);
  return [8, 13, 17, 24].filter(t => h >= t).length;
}

/* ------------------------------------------------------------------ */
/*  Fired-weapon tracking (per turn)                                    */
/* ------------------------------------------------------------------ */

export { currentTurnKey };

/**
 * Weapons an actor has fired this turn, as { weaponId: heat }. Stored in the
 * actor flag `mech-foundry.fired` = { key, list: [{id, heat}] } — a list, not a
 * keyed object, because Foundry merges object updates and would carry last
 * turn's entries forward. A record from another turn reads as empty.
 */
export function firedThisTurn(actor) {
  const rec = actor?.flags?.['mech-foundry']?.fired;
  if (!rec || rec.key !== currentTurnKey()) return {};
  return Object.fromEntries((rec.list || []).map(e => [e.id, num(e.heat)]));
}

/** Does this weapon draw from ammunition? (Energy weapons leave Ammo Type blank.) */
export function usesAmmo(weapon) {
  return String(weapon?.ammoType ?? '').trim() !== '';
}

/**
 * Damage per hit-location group for a cluster weapon: 5-point groups (LRM, MRM,
 * ATM, rockets) or each missile / pellet on its own (SRM, Streak SRM, LB-X
 * cluster). `clusterGroup` on the weapon: 'five', 'each', or blank = by name.
 */
export function clusterGroupSize(weapon) {
  const each = Math.max(1, num(weapon?.damage));
  if (weapon?.clusterGroup === 'each' || num(weapon?.clusterSize) === 1) return each; // one missile (Thunderbolt) is one hit
  if (/\bi?ATM\b/i.test(weapon?.name ?? '')) return 6;
  if (weapon?.clusterGroup === 'five') return 5;
  return /\bsrm\b|\blb[\s-]?\d+[\s-]?x\b/i.test(weapon?.name || '') ? each : 5;
}

/** Split damage into groups of `size` (the last may be smaller). */
export function groupDamage(total, size = 5) {
  const out = [];
  let t = Math.max(0, num(total));
  while (t > 0) { out.push(Math.min(size, t)); t -= size; }
  return out;
}

/** Resolve the crew Gunnery rating, deriving from a linked character when present. */
export function gunneryFor(actor) {
  return skillSource(actor, 'gunnery').rating;
}

/** Distance in Total Warfare hexes between two tokens (see tw-scale.mjs). */
export { measureHexes };

/** Range bracket + modifier from a weapon's short/medium/long (in hexes). */
export function rangeBracket(distance, weapon) {
  const s = num(weapon.rangeS ?? weapon.short);
  const m = num(weapon.rangeM ?? weapon.medium);
  const l = num(weapon.rangeL ?? weapon.long);
  const e = num(weapon.rangeE ?? weapon.ext); // aerospace / capital Extreme bracket
  if (distance == null) return { bracket: '—', mod: 0, inRange: true, unknown: true };
  // No ranges entered on the weapon: don't auto-miss; let the player's roll stand.
  if (!s && !m && !l && !e) return { bracket: 'ranges not set', mod: 0, inRange: true, unknown: true };
  if (s && distance <= s) return { bracket: 'Short', mod: 0, inRange: true };
  if (m && distance <= m) return { bracket: 'Medium', mod: 2, inRange: true };
  if (l && distance <= l) return { bracket: 'Long', mod: 4, inRange: true };
  if (e && distance <= e) return { bracket: 'Extreme', mod: 6, inRange: true };
  return { bracket: 'Out of range', mod: 0, inRange: false };
}

/* ------------------------------------------------------------------ */
/*  Hit location + damage (Total Warfare 'Mech Hit Location Table)      */
/* ------------------------------------------------------------------ */

/** Attack directions offered in the dialog (rear uses the Front column + rear armor). */
export const ATTACK_DIRECTIONS = [
  { key: 'front', label: 'Front' },
  { key: 'left', label: 'Left Side' },
  { key: 'right', label: 'Right Side' },
  { key: 'rear', label: 'Rear' }
];

/** 'Mech Hit Location Table (biped), by die roll and attack side. */
export const MECH_HIT_LOCATION = {
  left:  { 2: 'lt', 3: 'll', 4: 'la', 5: 'la', 6: 'll', 7: 'lt', 8: 'ct', 9: 'rt', 10: 'ra', 11: 'rl', 12: 'head' },
  front: { 2: 'ct', 3: 'ra', 4: 'ra', 5: 'rl', 6: 'rt', 7: 'ct', 8: 'lt', 9: 'll', 10: 'la', 11: 'la', 12: 'head' },
  right: { 2: 'rt', 3: 'rl', 4: 'ra', 5: 'ra', 6: 'rl', 7: 'rt', 8: 'ct', 9: 'lt', 10: 'la', 11: 'll', 12: 'head' }
};

export { locationGone, mechWeaponLocation };

export const MECH_LOC_LABEL = {
  head: 'Head', ct: 'Center Torso', lt: 'Left Torso', rt: 'Right Torso',
  la: 'Left Arm', ra: 'Right Arm', ll: 'Left Leg', rl: 'Right Leg'
};

export const REAR_ARMOR_KEY = { ct: 'ctRear', lt: 'ltRear', rt: 'rtRear' };

/**
 * Apply a block of damage to in-memory mech state ({armor, structure}), starting
 * at a rolled location and transferring inward through destroyed locations.
 * Pure: mutates `state` only. Callers accumulate every damage group for an
 * attack and save once (see resolveDamageAgainst).
 * `tracker` (tw-armor.mjs armorTracker): what the unit's type of armor does to it.
 * `state.kind`: a structure type with rules of its own (tw-mech-gear.mjs).
 */
export function applyMechDamageToState(state, startLoc, amount, { rear = false, tracker = null } = {}) {
  const { armor, structure } = state;
  const events = [];
  const structureHits = [];
  let loc = startLoc;
  let remaining = amount;
  let destroyed = false;
  let useRear = rear;
  let guard = 0;

  while (remaining > 0 && loc && guard++ < 12) {
    // Armor (rear on the initially-struck torso only).
    const rearKey = useRear ? REAR_ARMOR_KEY[loc] : null;
    const armorSlot = rearKey ? armor[rearKey] : armor[loc];
    if (armorSlot && armorSlot.value > 0) {
      if (tracker) remaining = tracker.hit(loc, armorSlot, remaining);
      else { const a = Math.min(armorSlot.value, remaining); armorSlot.value -= a; remaining -= a; }
    }
    if (remaining <= 0) break;

    // Internal structure. A location with no structure record or zero max is
    // treated as absent (unconfigured mech) and stops the transfer.
    const st = structure[loc];
    if (!st || (Number(st.max) || 0) <= 0) break;
    if (st.value > 0) {
      const a = hurtStructure(st, remaining, state.kind);
      remaining -= a.used; structureHits.push(loc);
      if (st.value > 0) break; // absorbed without destroying the location
      events.push(`${MECH_LOC_LABEL[loc]} destroyed`);
      if (a.spare) spareStructure(state, loc, { structureHits, events });
    }
    // Structure is gone (destroyed now or already) and damage remains → transfer.
    if (loc === 'ct') { destroyed = true; loc = null; }
    else { loc = MECH_TRANSFER[loc]; useRear = false; }
  }

  return {
    destroyed, events, structureHits,
    overflow: remaining > 0 && !destroyed ? remaining : 0
  };
}

/** The last point of composite structure in a location took a whole point of damage: the other half goes on inward, unless armor is in the way (p. 205). */
function spareStructure({ armor, structure }, from, { structureHits, events, inside = false }) {
  let l = MECH_TRANSFER[from];
  while (l && num(structure[l]?.max) > 0 && num(structure[l].value) <= 0) l = MECH_TRANSFER[l];
  if (!l || !(num(structure[l]?.value) > 0) || (!inside && num(armor[l]?.value) > 0)) return;
  structure[l].value -= 1;
  structureHits.push(l);
  if (structure[l].value <= 0) events.push(`${MECH_LOC_LABEL[l]} destroyed`);
}

/**
 * An ammunition or weapon explosion inside a 'Mech (core rulebook pp. 95–97):
 * `base` points straight into the internal structure, 20 at most, moving on
 * inward from a destroyed location; what is over 20 also blows the armor (a
 * torso's rear armor) off the last location hit, if that still stands. With CASE
 * (`caseAt(loc)`: 1, CASE II: 2) a location takes 10 (1) inside and up to 10
 * more on its (rear) armor, and nothing goes any further.
 * Mutates `state`; returns { structureHits, events, destroyed (the center torso) }.
 */
export function explosionToState(state, startLoc, base, caseAt = () => 0) {
  const { armor, structure } = state, structureHits = [], events = [];
  const outer = (l) => armor[REAR_ARMOR_KEY[l]] ?? armor[l], side = (l) => REAR_ARMOR_KEY[l] ? ' (rear)' : '';
  let left = caseAt(startLoc) ? num(base) : Math.min(20, num(base)), destroyed = false;
  for (let l = startLoc; l && left > 0;) {
    const st = structure[l], label = MECH_LOC_LABEL[l];
    if (!st || num(st.max) <= 0) break;
    const kase = caseAt(l), cap = kase === 2 ? 1 : kase ? 10 : left, took = hurtStructure(st, Math.min(left, cap), state.kind), inside = took.lost;
    if (took.used) structureHits.push(l);
    if (st.value <= 0 && inside) events.push(`${label} destroyed`);
    if (kase) {
      const a = outer(l), off = st.value > 0 ? Math.min(10, Math.max(0, left - cap), num(a?.value)) : 0;
      if (off) a.value -= off;
      events.push(`CASE${kase === 2 ? ' II' : ''} holds it in the ${label}: ${inside} inside${off ? `, ${off} off its armor${side(l)}` : ''}`);
      if (st.value <= 0 && l === 'ct') destroyed = true;
      break;
    }
    left -= took.used;
    if (took.spare) spareStructure(state, l, { structureHits, events, inside: true });
    if (st.value > 0) {
      const a = outer(l);
      if (num(base) > 20 && num(a?.value) > 0) { events.push(`The blast blows the ${label}'s armor${side(l)} off (${a.value})`); a.value = 0; }
      break;
    }
    if (l === 'ct') { destroyed = true; break; }
    l = MECH_TRANSFER[l];
  }
  return { structureHits, events, destroyed };
}

/** Zero a location's armor + structure in memory (limb/head blown off). Returns true if the head. */
function blowOffLocationState(state, loc) {
  const { armor, structure } = state;
  if (armor[loc]) armor[loc].value = 0;
  const rearKey = REAR_ARMOR_KEY[loc];
  if (rearKey && armor[rearKey]) armor[rearKey].value = 0;
  if (structure[loc]) structure[loc].value = 0;
  return loc === 'head';
}

const MECH_TORSO = new Set(['ct', 'lt', 'rt']);

/* ------------------------------------------------------------------ */
/*  Mech critical slots                                                 */
/* ------------------------------------------------------------------ */

/** Component types selectable for a critical slot, with effect semantics. */
export const SLOT_TYPES = [
  { key: 'empty', label: '— empty —' },
  { key: 'engine', label: 'Engine' },
  { key: 'gyro', label: 'Gyro' },
  { key: 'sensors', label: 'Sensors' },
  { key: 'lifeSupport', label: 'Life Support' },
  { key: 'cockpit', label: 'Cockpit' },
  { key: 'actuator', label: 'Actuator' },
  { key: 'weapon', label: 'Weapon' },
  { key: 'ammo', label: 'Ammunition' },
  { key: 'heatSink', label: 'Heat Sink' },
  { key: 'case', label: 'CASE' },
  { key: 'jumpJet', label: 'Jump Jet' },
  { key: 'equipment', label: 'Equipment' }
];

/** Build the standard biped critical-slot layout (fixed components + empties). */
export function standardMechSlots() {
  const empty = (n) => Array.from({ length: n }, () => ({ name: '', type: 'empty', hit: false }));
  const c = (name, type) => ({ name, type, hit: false });
  const actu = (name) => c(name, 'actuator');
  return {
    head: [c('Life Support', 'lifeSupport'), c('Sensors', 'sensors'), c('Cockpit', 'cockpit'), ...empty(1), c('Sensors', 'sensors'), c('Life Support', 'lifeSupport')],
    ct: [c('Engine', 'engine'), c('Engine', 'engine'), c('Engine', 'engine'), c('Gyro', 'gyro'), c('Gyro', 'gyro'), c('Gyro', 'gyro'), c('Gyro', 'gyro'), c('Engine', 'engine'), c('Engine', 'engine'), c('Engine', 'engine'), ...empty(2)],
    lt: empty(12),
    rt: empty(12),
    la: [actu('Shoulder'), actu('Upper Arm Actuator'), actu('Lower Arm Actuator'), actu('Hand Actuator'), ...empty(8)],
    ra: [actu('Shoulder'), actu('Upper Arm Actuator'), actu('Lower Arm Actuator'), actu('Hand Actuator'), ...empty(8)],
    ll: [actu('Hip'), actu('Upper Leg Actuator'), actu('Lower Leg Actuator'), actu('Foot Actuator'), ...empty(2)],
    rl: [actu('Hip'), actu('Upper Leg Actuator'), actu('Lower Leg Actuator'), actu('Foot Actuator'), ...empty(2)]
  };
}

/** Roll which critical slot is struck in a location (1d6, or 1d6/1d6 for 12-slot). */
async function rollCritSlotIndex(count, rolls) {
  if (count <= 6) {
    const r = await rolled("1d6"); rolls.push(r);
    return r.total;
  }
  const g = await rolled("1d6"); rolls.push(g);
  const s = await rolled("1d6"); rolls.push(s);
  return (g.total <= 3 ? 0 : 6) + s.total;
}

/**
 * The warrior is killed (cockpit crit, head destroyed or blown off, center torso
 * destroyed by an ammunition explosion, reactor failure). A center torso destroyed
 * by ordinary damage leaves the warrior unharmed. House rule: a *linked* character is knocked
 * unconscious instead; a sheet-only pilot is marked killed on the hit ladder.
 */
function killWarrior(crew, state, cause) {
  state.destroyed = true;
  state.warriorOut = true;
  if (crew.actorId) { state.pilotUnconscious = true; return `${cause} — pilot knocked unconscious`; }
  crew.hits = 6;
  crew.unconscious = true;
  return `${cause} — PILOT KILLED`;
}

/** Apply a struck slot's effect to the mutable combat state (`state.critSlots`, `state.heavyGyro`). Returns effect text. */
function applyMechCritSlotEffect(slot, systemHits, heatSinks, weapons, crew, state) {
  switch (slot.type) {
    case 'engine':
      systemHits.engine = Math.min(3, (Number(systemHits.engine) || 0) + 1);
      if (systemHits.engine >= 3) { state.destroyed = true; return 'Engine (3rd hit) — DESTROYED'; }
      if (state.ice) { state.iceCheck = true; return `Engine hit ${systemHits.engine} (ICE / fuel cell: explosion check)`; }
      return `Engine hit ${systemHits.engine} (+${systemHits.engine === 1 ? 5 : 10} heat per turn)`;
    case 'jumpJet': return `${slot.name || 'Jump jet'} destroyed (−1 Jump MP)`;
    case 'gyro':
      systemHits.gyro = Math.min(state.heavyGyro ? 4 : 2, (Number(systemHits.gyro) || 0) + 1);
      return systemHits.gyro >= (state.heavyGyro ? 4 : 2) ? 'Gyro destroyed (falls, can\'t stand)' : `${state.heavyGyro ? 'Heavy-duty gyro' : 'Gyro'} hit (+piloting)`;
    case 'sensors':
      systemHits.sensors = Math.min(2, (Number(systemHits.sensors) || 0) + 1);
      return systemHits.sensors >= 2 ? 'Sensors destroyed — cannot fire weapons' : 'Sensors hit (+2 to hit)';
    case 'lifeSupport':
      systemHits.lifeSupport = Math.min(2, (Number(systemHits.lifeSupport) || 0) + 1);
      return 'Life Support hit';
    case 'cockpit':
      // The mech is out of action either way. A linked pilot (a character
      // actor) is knocked unconscious rather than killed — house ruling for
      // now; an unlinked sheet-only pilot is marked killed on the hit ladder.
      state.destroyed = true;
      return killWarrior(crew, state, 'Cockpit');
    case 'actuator': return `${slot.name || 'Actuator'} destroyed`;
    case 'weapon': {
      // Linked slot → that weapon; otherwise the first intact weapon of the same name.
      const w = slot.weaponId ? weapons.find(x => x.id === slot.weaponId)
        : weapons.find(x => !x.destroyed && slot.name && x.name === slot.name);
      // An autocannon takes two hits; the only slot of a small one takes both (core rulebook p. 183).
      if (w && !w.destroyed && !w.acHit && isAutocannon(w)) {
        w.acHit = true;
        if (Object.values(state.critSlots ?? {}).flat().filter(x => x?.type === 'weapon' && (x.weaponId ? x.weaponId === w.id : x.name === w.name)).length <= 1) slot.hit = false;
        return `${slot.name || w.name} hit: it still works (a second hit destroys it)`;
      }
      if (w) w.destroyed = true;
      return `${slot.name || w?.name || 'Weapon'} destroyed`;
    }
    case 'ammo': return `${slot.name || 'Ammunition'} hit`; // the explosion resolves after this crit
    case 'heatSink': heatSinks.count = Math.max(0, (Number(heatSinks.count) || 0) - 1); return 'Heat Sink destroyed';
    default: return `${slot.name || 'Equipment'} destroyed`;
  }
}

/** The weapon an ammunition slot feeds: the slot's link, else the one whose Ammo Type appears in its name. */
const slotWeapon = (slot, weapons) => (slot?.weaponId && weapons.find(x => x.id === slot.weaponId))
  || weapons.find(x => usesAmmo(x) && slot?.name && slot.name.includes(String(x.ammoType).trim())) || null;

/** What an ammunition slot's name says it holds: a special munition, 'cluster' (LB-X) or null (standard rounds). */
const slotRounds = (slot) => ammoMunition(slot?.name) ?? (/cluster/i.test(slot?.name ?? '') ? 'cluster' : null);

/**
 * An ammunition bin's explosion: the weapon it feeds, the shots in the bin (one
 * ton: Shots/Ton, or everything left if that's unset) and damage = shots ×
 * damage per shot (a full salvo for cluster weapons). `field` is the count the
 * shots come from: the munition the slot names, else the standard rounds — or,
 * when those are gone, rounds no other bin in `critSlots` is named for. Null if
 * no weapon matches.
 */
export function ammoExplosionDamage(slot, weapons, critSlots = null) {
  const w = slotWeapon(slot, weapons);
  if (!w) return null;
  const pools = ammoPools(w), rounds = slotRounds(slot);
  let pool = pools.find(p => p.key === rounds) ?? pools[0];
  if (!pool.key && !pool.shots) {
    const named = Object.values(critSlots ?? {}).flat().filter(x => x?.type === 'ammo' && x !== slot && slotWeapon(x, weapons) === w).map(slotRounds);
    pool = pools.find(p => p.shots > 0 && !named.includes(p.key)) ?? pool;
  }
  // Precision and armor-piercing rounds come at half the shots a ton.
  const perTon = ['precision', 'ap'].includes(pool.key) ? Math.floor(num(w.shotsPerTon) / 2) : num(w.shotsPerTon);
  const shots = perTon > 0 ? Math.min(pool.shots, perTon) : pool.shots;
  const inert = inertAmmo(w), perShot = inert ? 0 : num(w.damage) * Math.max(1, num(w.clusterSize));
  return { weapon: w, field: pool.field, shots, perShot, perTon, inert, damage: shots * perShot };
}

/**
 * A destroyed location loses everything in it (MegaMek destroyLocation): its
 * critical slots and the weapons mounted there stop working, its ammunition is
 * gone without exploding, its heat sinks no longer count, and a side torso's
 * engine slots (XL / light engines) are engine hits. Mutates the records passed;
 * returns { lost: [text], engine: engine slots lost }.
 */
export function destroyLocationContents(loc, { critSlots, systemHits, heatSinks, weapons }) {
  const slots = critSlots[loc] || [];
  const lost = [], hitWeapons = [];
  let engine = 0, sinks = 0;
  const loseWeapon = (w) => { if (w && !w.destroyed) { w.destroyed = true; hitWeapons.push(w.name || 'Weapon'); } };
  for (const slot of slots) {
    if (!slot || slot.type === 'empty' || slot.hit) continue;
    if (slot.type === 'weapon') loseWeapon(weapons.find(w => w.id === slot.weaponId));
    else if (slot.type === 'engine' && (loc === 'lt' || loc === 'rt')) engine++;
    // One sink, however many slots it fills (as for a critical hit).
    else if (slot.type === 'heatSink' && !(slot.name && slots.some(o => o !== slot && o?.hit && o.type === 'heatSink' && o.name === slot.name))) sinks++;
    else if (slot.type === 'ammo') {
      const ex = ammoExplosionDamage(slot, weapons, critSlots), w = ex?.weapon;
      // Shots are pooled per weapon: this bin's share of what's left, at most a ton.
      const bins = Object.values(critSlots).flat().filter(x => {
        if (x?.type !== 'ammo' || x.hit) return false;
        const o = ammoExplosionDamage(x, weapons, critSlots);
        return o?.weapon === w && o?.field === ex?.field;
      }).length;
      const shots = w ? Math.min(Math.ceil(Math.max(0, num(w[ex.field])) / Math.max(1, bins)), ex.perTon || Infinity) : 0;
      if (shots > 0) { w[ex.field] = num(w[ex.field]) - shots; lost.push(`${shots} shot${shots === 1 ? '' : 's'} of ${w.ammoType || w.name}`); }
    } else if (slot.type === 'equipment' && slot.name && !lost.includes(slot.name)) lost.push(slot.name);
    slot.hit = true;
  }
  for (const w of weapons) if (mechWeaponLocation(w) === loc) loseWeapon(w);
  if (sinks) {
    heatSinks.count = Math.max(0, num(heatSinks.count) - sinks);
    lost.push(`${sinks} heat sink${sinks === 1 ? '' : 's'}`);
  }
  if (engine) systemHits.engine = Math.min(3, num(systemHits.engine) + engine);
  return { lost: [...hitWeapons, ...lost], engine };
}

/**
 * Roll the Determining Critical Hits Table for a struck location.
 * @param {string} loc  Location key (drives torso vs limb/head handling on a 12).
 */
export async function rollDeterminingCrit(loc, mod = 0, { industrial = false } = {}) {
  const roll = await rolled("2d6");
  const t = roll.total + num(mod);
  const isTorso = MECH_TORSO.has(loc);
  let count = 0, blowOff = false, text = 'No critical hit';
  if (t >= 8 && t <= 9) { count = 1; text = '1 critical hit'; }
  else if (t >= 10 && t <= 11) { count = 2; text = '2 critical hits'; }
  else if (t >= 12) {
    if (isTorso) { count = industrial && t >= 14 ? 4 : 3; text = `${count} critical hits`; }
    else { blowOff = true; text = (loc === 'head' ? 'Head' : 'Limb') + ' Blown Off'; }
  }
  return { roll, total: t, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], count, blowOff, text, loc };
}

/* ------------------------------------------------------------------ */
/*  Cluster Hits Table (Total Warfare)                                  */
/* ------------------------------------------------------------------ */

const CLUSTER_SIZES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 40];
const CLUSTER_TABLE = {
  2:  [1, 1, 1, 1, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 9, 9, 9, 10, 10, 12],
  3:  [1, 1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 9, 9, 9, 10, 10, 12],
  4:  [1, 1, 2, 2, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12, 18],
  5:  [1, 2, 2, 3, 3, 4, 4, 5, 6, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 13, 14, 15, 16, 16, 17, 17, 17, 18, 18, 24],
  6:  [1, 2, 2, 3, 4, 4, 5, 5, 6, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 13, 14, 15, 16, 16, 17, 17, 17, 18, 18, 24],
  7:  [1, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 13, 14, 15, 16, 16, 17, 17, 17, 18, 18, 24],
  8:  [2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 13, 14, 15, 16, 16, 17, 17, 17, 18, 18, 24],
  9:  [2, 2, 3, 4, 5, 6, 6, 7, 8, 9, 10, 11, 11, 12, 13, 14, 14, 15, 16, 17, 18, 19, 20, 21, 21, 22, 23, 23, 24, 32],
  10: [2, 3, 3, 4, 5, 6, 6, 7, 8, 9, 10, 11, 11, 12, 13, 14, 14, 15, 16, 17, 18, 19, 20, 21, 21, 22, 23, 23, 24, 32],
  11: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 40],
  12: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 40]
};

/** Number of sub-munitions that hit for a given launcher size and 2d6 roll. */
export function clusterHits(size, roll2d6) {
  // A single missile has no column on the table: it simply hits.
  if (size <= 1) return Math.max(0, size);
  const r = Math.max(2, Math.min(12, roll2d6));
  // Snap to the nearest defined column.
  let col = CLUSTER_SIZES.indexOf(size);
  if (col < 0) {
    let best = 0, bestDiff = Infinity;
    CLUSTER_SIZES.forEach((s, i) => { const d = Math.abs(s - size); if (d < bestDiff) { bestDiff = d; best = i; } });
    col = best;
  }
  return CLUSTER_TABLE[r][col];
}

/**
 * An aimed shot's location: on 4+ (1D6) the one aimed at; otherwise the usual
 * hit location roll, again if it strikes the target's cover (core rulebook
 * p. 70). A locationRoller for resolveDamageAgainst.
 */
const aimedRoller = (aim) => async (direction, { covered = false } = {}) => {
  const aimRoll = await rolled("1d6"), hit = aimRoll.total >= 4;
  const note = `Aimed at the ${MECH_LOC_LABEL[aim] || aim}: ${aimRoll.total}, ${hit ? 'on target' : 'missed the mark (needs 4+)'}`;
  if (!hit) {
    let r = await rollMechLocation(direction);
    for (let i = 0; covered && ['ll', 'rl'].includes(r.loc) && i < 30; i++) r = await rollMechLocation(direction);
    return { ...r, aimRoll, note };
  }
  return { roll: aimRoll, total: aimRoll.total, dice: aimRoll.dice[0]?.results?.map(r => r.result) ?? [], loc: aim, label: MECH_LOC_LABEL[aim] || aim,
    crit: false, rear: direction === 'rear' && aim in REAR_ARMOR_KEY, note };
};

/** A locationRoller that rolls once and keeps to that place. */
function oneSpot(roller) {
  let at = null;
  return async (direction, o) => at ? { ...at, roll: null, aimRoll: null, dice: [], crit: false, note: '' } : at = roller ? await roller(direction, o) : await rollMechLocation(direction);
}
/** A locationRoller for a place that needs no roll. */
export const fixedSpot = (loc) => async () => ({ roll: null, total: '—', dice: [], loc, label: MECH_LOC_LABEL[loc] ?? loc, crit: false, rear: false });

/** Roll 2d6 for a mech hit location given attack direction. */
export async function rollMechLocation(direction) {
  const dir = direction === 'rear' ? 'front' : direction;
  const map = MECH_HIT_LOCATION[dir] || MECH_HIT_LOCATION.front;
  const roll = await rolled("2d6");
  const loc = map[roll.total];
  return {
    roll, total: roll.total,
    dice: roll.dice[0]?.results?.map(r => r.result) ?? [],
    loc, label: MECH_LOC_LABEL[loc] || loc,
    crit: roll.total === 2,
    rear: direction === 'rear' && loc in REAR_ARMOR_KEY
  };
}

/* ------------------------------------------------------------------ */
/*  Ground / VTOL Combat Vehicle combat (Total Warfare)                 */
/* ------------------------------------------------------------------ */

// Ground Combat Vehicle Hit Location Table. Tokens: front/rear/turret literal;
// 'side' = the side actually attacked; left/right = literal sides.
export const VEHICLE_HIT_LOCATION = {
  front: { 2: ['front', 'C'], 3: ['front', 'M'], 4: ['front', 'M'], 5: ['right', 'M'], 6: ['front'], 7: ['front'], 8: ['front'], 9: ['left', 'M'], 10: ['turret'], 11: ['turret'], 12: ['turret', 'C'] },
  rear:  { 2: ['rear', 'C'], 3: ['rear', 'M'], 4: ['rear', 'M'], 5: ['left', 'M'], 6: ['rear'], 7: ['rear'], 8: ['rear'], 9: ['right', 'M'], 10: ['turret'], 11: ['turret'], 12: ['turret', 'C'] },
  side:  { 2: ['side', 'C'], 3: ['side', 'M'], 4: ['side', 'M'], 5: ['front', 'M'], 6: ['side'], 7: ['side'], 8: ['side', 'C'], 9: ['rear', 'M'], 10: ['turret'], 11: ['turret'], 12: ['turret', 'C'] }
};

// VTOL Combat Vehicle Hit Location Table (TW p.196). Flags: C = critical,
// M = motive-system roll, R = rotor hit (damage ÷ 10 rounded up, −1 Cruise MP).
export const VTOL_HIT_LOCATION = {
  front: { 2: ['front', 'C'], 3: ['rotor', 'R'], 4: ['rotor', 'R'], 5: ['right'], 6: ['front'], 7: ['front'], 8: ['front'], 9: ['left'], 10: ['rotor', 'R'], 11: ['rotor', 'R'], 12: ['rotor', 'RC'] },
  rear:  { 2: ['rear', 'C'], 3: ['rotor', 'R'], 4: ['rotor', 'R'], 5: ['left'], 6: ['rear'], 7: ['rear'], 8: ['rear'], 9: ['right'], 10: ['rotor', 'R'], 11: ['rotor', 'R'], 12: ['rotor', 'RC'] },
  side:  { 2: ['side', 'C'], 3: ['rotor', 'R'], 4: ['rotor', 'R'], 5: ['front'], 6: ['side'], 7: ['side'], 8: ['side', 'C'], 9: ['rear'], 10: ['rotor', 'R'], 11: ['rotor', 'R'], 12: ['rotor', 'RC'] }
};

const VEHICLE_FACING_LABEL = { front: 'Front', rear: 'Rear', left: 'Left Side', right: 'Right Side', turret: 'Turret', rotor: 'Rotor' };

// Motive System Damage Table (2d6 + direction + vehicle-type modifiers).
const MOTIVE_TYPE_MOD = { tracked: 0, naval: 0, submarine: 0, wheeled: 2, hover: 3, hydrofoil: 3, wige: 4, vtol: 0 };
function motiveEffect(total) {
  if (total <= 5) return { level: 0, mp: 0, text: 'No effect' };
  if (total <= 7) return { level: 1, mp: 0, text: 'Minor: +1 to Driving Skill Rolls' };
  if (total <= 9) return { level: 2, mp: 1, text: 'Moderate: −1 Cruise MP, +2 Driving' };
  if (total <= 11) return { level: 3, mp: 0, text: 'Heavy: half Cruise MP, +3 Driving' };
  return { level: 4, mp: 0, text: 'Major: immobile for the rest of the game' };
}

// Ground Combat Vehicle Critical Hits Table (by facing column).
const GROUND_VEHICLE_CRITS = {
  front:  { 6: 'Driver Hit', 7: 'Weapon Malfunction', 8: 'Stabilizer', 9: 'Sensors', 10: 'Commander Hit', 11: 'Weapon Destroyed', 12: 'Crew Killed' },
  side:   { 6: 'Cargo/Infantry Hit', 7: 'Weapon Malfunction', 8: 'Crew Stunned', 9: 'Stabilizer', 10: 'Weapon Destroyed', 11: 'Engine Hit', 12: 'Fuel Tank' },
  rear:   { 6: 'Weapon Malfunction', 7: 'Cargo/Infantry Hit', 8: 'Stabilizer', 9: 'Weapon Destroyed', 10: 'Engine Hit', 11: 'Ammunition', 12: 'Fuel Tank' },
  turret: { 6: 'Stabilizer', 7: 'Turret Jam', 8: 'Weapon Malfunction', 9: 'Turret Locks', 10: 'Weapon Destroyed', 11: 'Ammunition', 12: 'Turret Blown Off' }
};
const VTOL_VEHICLE_CRITS = {
  front:  { 6: 'Co-Pilot Hit', 7: 'Weapon Malfunction', 8: 'Stabilizer', 9: 'Sensors', 10: 'Pilot Hit', 11: 'Weapon Destroyed', 12: 'Crew Killed' },
  side:   { 6: 'Weapon Malfunction', 7: 'Cargo/Infantry Hit', 8: 'Stabilizer', 9: 'Weapon Destroyed', 10: 'Engine Damage', 11: 'Ammunition', 12: 'Fuel Tank' },
  rear:   { 6: 'Cargo/Infantry Hit', 7: 'Weapon Malfunction', 8: 'Stabilizer', 9: 'Weapon Destroyed', 10: 'Sensors', 11: 'Engine Damage', 12: 'Fuel Tank' },
  rotor:  { 6: 'Rotor Damage', 7: 'Rotor Damage', 8: 'Rotor Damage', 9: 'Flight Stabilizer Hit', 10: 'Flight Stabilizer Hit', 11: 'Rotors Destroyed', 12: 'Rotors Destroyed' }
};

/** Resolve a hit-location token to a concrete armor facing. */
function resolveVehicleFacing(token, direction, hasTurret) {
  const attacked = direction === 'left' ? 'left' : direction === 'right' ? 'right' : direction === 'rear' ? 'rear' : 'front';
  if (token === 'side') return attacked;
  // No turret: a turret hit strikes the armor on the side attacked (TW p.193).
  if (token === 'turret') return hasTurret ? 'turret' : attacked;
  return token; // front / rear / left / right / rotor literal
}

/** The crit-table column for a facing. */
function vehicleCritColumn(facing) {
  if (facing === 'turret') return 'turret';
  if (facing === 'rotor') return 'rotor';
  if (facing === 'front') return 'front';
  if (facing === 'rear') return 'rear';
  return 'side'; // left/right
}

/**
 * Resolve a full attack against a Combat Vehicle: per damage group, roll hit
 * location, apply armor→structure damage, and roll motive/critical effects as
 * the location table dictates. Mutates and saves the target once.
 */
export async function resolveVehicleAttack(target, direction, groupSizes, rolls, { forceMotive = false, noIntercept = false, motiveSteps = 0, specialCrit = null, kind = '', aim = '', hullDown = false, fixed = '', below = false, jolt = false } = {}) {
  target = unitNow(target);
  const tracker = armorTracker('ground_vehicle', target.system, kind);
  const armor = foundry.utils.deepClone(target.system.armor || {});
  const structure = foundry.utils.deepClone(target.system.structure || { value: 0, max: 0 });
  const armorBefore = foundry.utils.deepClone(armor), structureBefore = num(structure.value);
  const crits = foundry.utils.deepClone(target.system.crits || {});
  const conditions = foundry.utils.deepClone(target.system.conditions || {});
  const crew = foundry.utils.deepClone(target.system.crew || {});
  const isVTOL = target.system.movementType === 'vtol';
  const hasTurret = !!target.system.hasTurret;
  const isICE = /\bice\b|internal combustion/i.test(target.system.engineType || '');
  const weapons = foundry.utils.deepClone(target.system.weapons || []);
  const col = direction === 'left' || direction === 'right' ? 'side' : direction === 'rear' ? 'rear' : 'front';

  const groups = [], motives = [], critResults = [], crewEvents = [];
  let destroyed = false;

  const hitTable = isVTOL ? VTOL_HIT_LOCATION : VEHICLE_HIT_LOCATION;
  const ctx = { target, facing: null, crits, conditions, crew, structure, armor, weapons, isICE, carriesAmmo: () => carriesAmmo(weapons), elevation: num(target.system.elevation) };
  // One roll on the Motive System Damage Table (2d6 + attack direction + motive type).
  const rollMotive = async () => {
    const mRoll = await rolled("2d6");
    rolls.push(mRoll);
    const dirMod = direction === 'rear' ? 1 : (direction === 'left' || direction === 'right') ? 2 : 0;
    const typeMod = MOTIVE_TYPE_MOD[target.system.movementType] ?? 0;
    const eff = motiveEffect(mRoll.total + dirMod + typeMod);
    motives.push({ roll: mRoll.total + dirMod + typeMod, text: eff.text });
    // Movement penalties are cumulative; each Driving modifier (+1 minor, +2
    // moderate, +3 heavy) applies only once, so at most +6 (TW p. 193).
    const lvlKey = { 1: 'motiveMinor', 2: 'motiveModerate', 3: 'motiveHeavy' }[eff.level];
    if (lvlKey) crits[lvlKey] = true;
    crits.motiveDriving = (crits.motiveMinor ? 1 : 0) + (crits.motiveModerate ? 2 : 0) + (crits.motiveHeavy ? 3 : 0);
    if (eff.level === 2) crits.motiveHits = num(crits.motiveHits) + 1;         // −1 Cruising MP
    if (eff.level === 3) crits.motiveHalvings = num(crits.motiveHalvings) + 1; // half Cruising MP
    if (eff.level === 4) Object.assign(conditions, { immobile: true, immobileCrew: false });
  };

  const icache = interceptCache(target);
  const infantryLines = [], hull = hullAtRisk(target, { below }), breaches = [];
  for (const g0 of groupSizes) {
    // An aimed shot strikes where it was aimed on a 4+ (1D6); otherwise the hit location is rolled as usual.
    let onAim = false, locRoll = null;
    if (aim) {
      const ar = await rolled("1d6");
      rolls.push(ar);
      onAim = ar.total >= 4;
      if (onAim) locRoll = ar;
      infantryLines.push(`Aimed at the ${VEHICLE_FACING_LABEL[aim] || aim}: ${ar.total}, ${onAim ? 'on target' : 'missed the mark (needs 4+)'}`);
    }
    if (!locRoll) { locRoll = await rolled("2d6"); rolls.push(locRoll); }
    const [token, flags = ''] = onAim ? [aim] : hitTable[col][locRoll.total];
    // Hull down, everything but a shot from behind strikes the turret.
    const low = hullDown && hasTurret && direction !== 'rear';
    // … and what comes from under the water never does.
    const facing = fixed ? fixed : low ? 'turret' : resolveVehicleFacing(token, direction, hasTurret && !below);

    // Swarming infantry (any location) and riding battle armor may be hit first.
    let g = g0;
    if (!noIntercept && (icache.riders.length || icache.swarmers.length)) {
      const ic = await interceptAt(target, { facing }, g0, rolls, icache);
      infantryLines.push(...ic.lines);
      g = ic.remaining;
      if (g <= 0) {
        groups.push({ damage: g0, facingLabel: `${VEHICLE_FACING_LABEL[facing] || facing}${g0 > 0 ? ' — absorbed by the infantry on it' : ''}`, dice: locRoll.dice[0]?.results?.map(r => r.result) ?? [], structureHit: false });
        continue;
      }
    }

    // VTOL rotor hit (†): the rotors take Damage Value ÷ 10 (round up), and each
    // hit costs 1 Cruising MP (tracked via motiveHits; Flank is re-derived).
    const rotorHit = flags.includes('R');
    const dealt = rotorHit ? Math.ceil(g / 10) : g;
    if (rotorHit && g0 > 0) crits.motiveHits = (Number(crits.motiveHits) || 0) + 1;

    // Damage: armor then single internal structure pool.
    let remaining = dealt, structureHit = false;
    const slot = armor[facing], armorHad = num(slot?.value);
    tracker.start();
    if (slot && slot.value > 0) remaining = tracker.hit(facing, slot, remaining);
    const notes = [...tracker.notes()];
    // An attack the armor reduced to nothing does nothing at all.
    const nothing = tracker.stopped;
    if (remaining > 0) { structure.value = Math.max(0, (structure.value || 0) - remaining); structureHit = true; if (structure.value <= 0) destroyed = true; }
    groups.push({
      damage: g, rotorDamage: rotorHit ? dealt : null,
      facingLabel: VEHICLE_FACING_LABEL[facing] || facing, dice: locRoll.dice[0]?.results?.map(r => r.result) ?? [], structureHit, notes
    });

    // A ship's hull, breached (tw-water.mjs).
    if (hull && dealt > 0 && !nothing && !destroyed && (hull.turret || facing !== 'turret')) {
      const none = num(slot?.value) <= 0, br = none ? null : await rolled("2d6");
      if (br) rolls.push(br);
      const open = none || br.total <= hull.need;
      if (open) { structure.value = 0; destroyed = true; }
      breaches.push(`${VEHICLE_FACING_LABEL[facing] || facing}: ${none ? 'no armor left' : `${br.total}, ${hull.need} or less breaches it`}${open ? ' — HULL BREACHED, it sinks' : ''}`);
    }

    // Motive system damage (†, ground vehicles). Not from a no-damage hit (infernos).
    if (flags.includes('M') && g0 > 0 && !nothing) await rollMotive();

    // Critical hit: the table's marked results (2/12, or 8 on side attacks)
    // AND any hit that penetrates to internal structure. The penetration crit
    // is an intentional house rule (confirmed by the user) beyond the vehicle
    // tables' footnotes -- do not remove it to "match the book".
    // Armor-piercing ammunition (a hit the armor stopped) and infernos (every
    // missile, wherever it lands) roll too, with their modifier (MegaMek).
    // Special armor changes some of these rolls, and a hit above the Barrier
    // Armor Rating of a support vehicle's armor adds one (tw-armor.mjs).
    const tableCrit = (flags.includes('C') && !nothing) || structureHit;
    const pierce = specialCrit && !specialCrit.always && !tableCrit && dealt > 0 && !nothing ? piercingMod('ground_vehicle', target.system, facing, slot?.value) : null;
    if (pierce?.blocked) notes.push(`No armor-piercing critical: ${pierce.label}`);
    const special = specialCrit && !pierce?.blocked && (specialCrit.always || (!tableCrit && dealt > 0 && !nothing));
    const overBar = !tableCrit && !special && armorHad > 0 && dealt > barrier('ground_vehicle', target.system, facing);
    if (tableCrit || special || overBar) {
      const plate = special ? (specialCrit.always ? (armorAt('ground_vehicle', target.system, facing) === 'hardened' && num(slot?.value) > 0 ? { value: -2, label: 'hardened armor' } : null) : pierce)
        : structureHit || overBar ? null : tableCritMod('ground_vehicle', target.system, facing, armorHad, slot?.value);
      const cRoll = await rolled("2d6");
      rolls.push(cRoll);
      const cTotal = cRoll.total + (special ? num(specialCrit.mod) : 0) + num(plate?.value);
      const table = isVTOL ? VTOL_VEHICLE_CRITS : GROUND_VEHICLE_CRITS;
      const column = table[vehicleCritColumn(facing)] || {};
      ctx.facing = facing; ctx.damage = g0;
      const pick = pickVehicleCrit(column, cTotal, ctx);
      const res = await applyVehicleCrit(pick.effect, ctx, rolls);
      if (res.destroyed) destroyed = true;
      critResults.push({ facingLabel: VEHICLE_FACING_LABEL[facing] || facing, roll: cTotal, effect: res.effect || pick.effect,
        note: [special ? `${specialCrit.label ?? 'special'} ${num(specialCrit.mod)}` : '', plate ? `${plate.label} ${plate.value > 0 ? '+' : ''}${plate.value}` : '', overBar ? `more than BAR ${barrier('ground_vehicle', target.system, facing)}` : '', pick.note, res.note].filter(Boolean).join('; ') });
      for (const ev of res.crewEvents || []) crewEvents.push(ev);
    }
  }

  // Charges force a motive roll on any vehicle involved (TW charging rules).
  if (forceMotive) await rollMotive();
  // A supercharger failure: motive damage one step at a time (minor → moderate → heavy → immobile; MegaMek).
  for (let i = 0; i < num(motiveSteps); i++) {
    const level = !crits.motiveMinor ? 1 : !crits.motiveModerate ? 2 : !crits.motiveHeavy ? 3 : 4;
    const lvlKey = { 1: 'motiveMinor', 2: 'motiveModerate', 3: 'motiveHeavy' }[level];
    if (lvlKey) crits[lvlKey] = true;
    crits.motiveDriving = (crits.motiveMinor ? 1 : 0) + (crits.motiveModerate ? 2 : 0) + (crits.motiveHeavy ? 3 : 0);
    if (level === 2) crits.motiveHits = num(crits.motiveHits) + 1;
    if (level === 3) crits.motiveHalvings = num(crits.motiveHalvings) + 1;
    if (level === 4) Object.assign(conditions, { immobile: true, immobileCrew: false });
    motives.push({ roll: '—', text: ['', 'Minor damage (+1 Driving)', 'Moderate damage (−1 Cruising MP, +2 Driving)', 'Heavy damage (½ Cruising MP, +3 Driving)', 'Immobilized'][level] });
  }

  // Immobilized: a hovercraft over water goes down; anyone else counts as immobile once this attack phase is over.
  if (conditions.immobile && !target.system.conditions?.immobile) {
    if (target.system.movementType === 'hover' && !destroyed && overWater(target)) {
      structure.value = 0; destroyed = true;
      infantryLines.push(`${target.name} can't move and is over water: it SINKS.`);
    } else if (!conditions.crewKilled && ['Weapon Attack', 'Physical Attack'].includes(game.combat?.phaseName)) conditions.immobileFrom = currentPhaseKey();
  }

  // Cruising MP can't drop below 0: cap the MP loss at the vehicle's cruise
  // (never below the 3-hit motive track the sheet already shows).
  const cruise = Number(target.system.movement?.cruise) || 0;
  crits.motiveHits = Math.min(Math.max(3, cruise), Number(crits.motiveHits) || 0);

  infantryLines.push(...breaches);
  if (destroyed && (icache.riders.length || icache.swarmers.length)) await carrierDestroyed(target, icache, rolls, infantryLines);
  // Troops inside: thrown about, or lost with it (tw-aboard.mjs).
  if (destroyed) infantryLines.push(...await insideLost(target, rolls)); else if (jolt || kind === 'fall') infantryLines.push(...await shakeInside(target, rolls));
  await flushIntercepts(icache, infantryLines);
  const applied = await writeUnit(target, { 'system.armor': armor, 'system.structure': structure, 'system.crits': crits, 'system.conditions': conditions, 'system.crew': crew, 'system.weapons': weapons, 'system.elevation': ctx.elevation });

  // Apply crew damage to a linked crew actor.
  const linked = target.system.crew?.actorId ? game.actors.get(target.system.crew.actorId) : null;
  if (applied && linked) for (const ev of crewEvents) await applyCrewDamage(linked, ev);

  return {
    vehicle: true, applied, hasTarget: true, targetId: target.uuid, targetName: target.name,
    groups, motives, critResults, destroyed, infantryLines, armorTotals: tracker.totals(),
    locChanges: [...facingChanges(armorBefore, armor, VEHICLE_FACING_LABEL), ...poolChange('Structure', structureBefore, structure.value)]
  };
}

/** Does the vehicle carry any ammunition that could explode? */
function carriesAmmo(weapons) {
  return weapons.some(w => usesAmmo(w) && !inertAmmo(w) && ammoPools(w).some(p => p.shots > 0));
}

/**
 * Working weapons in the struck location. If none of the vehicle's weapons has
 * a recognisable location, every working weapon counts (so crits still land).
 */
function weaponsInLocation(weapons, facing, filter = (w) => !w.destroyed) {
  const known = weapons.some(w => vehicleWeaponLocation(w));
  const loc = facing === 'rotor' ? 'rotor' : facing;
  return weapons.filter(w => filter(w) && (!known || vehicleWeaponLocation(w) === loc));
}

const STAB_KEY = { front: 'stabFront', rear: 'stabRear', left: 'stabLeft', right: 'stabRight', turret: 'stabTurret', rotor: 'stabRotor' };

/**
 * Is a critical result possible for this vehicle and location right now?
 * (TW p. 194: if not — the item doesn't exist, or only one such hit can occur —
 * move down the column.)
 */
function vehicleCritApplies(effect, c) {
  const { crits, conditions, facing, target } = c;
  switch (effect) {
    case 'No Critical Hit': return true;
    case 'Weapon Malfunction': return weaponsInLocation(c.weapons, facing, w => !w.destroyed && !w.malfunction).length > 0;
    case 'Weapon Destroyed': return weaponsInLocation(c.weapons, facing).length > 0;
    case 'Stabilizer': return !crits[STAB_KEY[facing]];
    case 'Flight Stabilizer Hit': return !crits.flightStabilizer;
    case 'Sensors': return num(crits.sensorHits) < 4;
    case 'Cargo/Infantry Hit': return !!target.system.hasCargo || insideOf(target).length > 0;
    case 'Engine Hit': case 'Engine Damage': return !crits.engineHit;
    case 'Crew Killed': return !conditions.crewKilled;
    case 'Turret Locks': case 'Turret Jam': return !crits.turretLocked;
    case 'Ammunition': return c.carriesAmmo();
    default: return true; // crew hits, Crew Stunned, Fuel Tank, Turret Blown Off, rotor results
  }
}

/**
 * The crit result for a roll: apply the table footnotes (Fuel Tank → Engine Hit
 * without an ICE engine; Ammunition → Weapon Destroyed with no ammo), then walk
 * down the column (wrapping from 12 back to 6) to the first applicable result.
 */
function pickVehicleCrit(column, roll, c) {
  const footnote = (e) => {
    if (e === 'Fuel Tank' && !c.isICE) return c.target.system.movementType === 'vtol' ? 'Engine Damage' : 'Engine Hit';
    if (e === 'Ammunition' && !c.carriesAmmo()) return 'Weapon Destroyed';
    return e;
  };
  const first = column[roll] || 'No Critical Hit';
  if (first === 'No Critical Hit') return { effect: first, note: '' };
  const order = [];
  for (let r = roll; r <= 12; r++) order.push(r);
  for (let r = 6; r < roll; r++) order.push(r);
  for (const r of order) {
    const e = footnote(column[r]);
    if (e && vehicleCritApplies(e, c)) {
      const notes = [];
      if (e !== first && footnote(first) === e) notes.push(`${first} → ${e} (table footnote)`);
      else if (r !== roll) notes.push(`${first} doesn't apply — moved down to ${e}`);
      return { effect: e, note: notes.join('') };
    }
  }
  return { effect: 'No Critical Hit', note: 'every result in this column already taken' };
}

/** Is a recorded stun from this combat? (Records made before the combat was stored count as this one.) */
const stunFromCombat = (conditions, combat) => !!conditions.stunned && num(conditions.stunnedThrough) > 0
  && (!conditions.stunCombat || conditions.stunCombat === combat.id);

/**
 * Stun the crew: no actions during the following turn(s); repeats extend it.
 * Outside a running combat there are no turns to lose, so nothing is recorded.
 */
function stunCrew(conditions) {
  if (workedOut()) { conditions.stunNext = true; return; } // (ground-sheets.mjs keeps count)
  const combat = game.combat;
  if (!combat?.started) return;
  const round = num(combat.round);
  const running = stunFromCombat(conditions, combat) && num(conditions.stunnedThrough) >= round;
  conditions.stunFrom = running && conditions.stunFrom ? conditions.stunFrom : round;
  conditions.stunnedThrough = Math.max(running ? num(conditions.stunnedThrough) : 0, round) + 1;
  conditions.stunCombat = combat.id;
  conditions.stunned = true;
}

/**
 * The crew spends this turn's Weapon Attack Phase clearing a weapon malfunction
 * or a turret jam: the vehicle makes no weapon attacks this turn, and only one
 * fix per phase.
 */
export async function clearVehicleProblem(actor, { weaponId = null, jam = false } = {}) {
  const key = currentTurnKey();
  if (key && actor.flags?.['mech-foundry']?.clearing?.key === key) { ui.notifications.warn(`${actor.name}'s crew already fixed something this turn.`); return false; }
  if (key && Object.keys(firedThisTurn(actor)).length) { ui.notifications.warn(`${actor.name} already fired this turn; clearing takes the whole Weapon Attack Phase.`); return false; }
  const update = {};
  if (weaponId) {
    const weapons = foundry.utils.deepClone(actor.system.weapons || []);
    const w = weapons.find(x => x.id === weaponId);
    if (!w?.malfunction) return false;
    w.malfunction = false;
    update['system.weapons'] = weapons;
  }
  if (jam) {
    if (!actor.system.conditions?.turretJammed) return false;
    update['system.conditions.turretJammed'] = false;
  }
  if (key) update['flags.mech-foundry.clearing'] = { key };
  await actor.update(update);
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="mech-foundry tw-attack-card"><header class="tw-atk-head"><i class="fas fa-screwdriver-wrench"></i> ${jam ? 'Turret jam cleared' : 'Weapon malfunction cleared'}</header><div class="tw-hl-event">▸ The crew spends the Weapon Attack Phase on repairs: no weapon attacks this turn.</div></div>` });
  return true;
}

/**
 * Is a vehicle's crew stunned right now (a turn after the one it was stunned in)?
 * The stun ends with those turns, and with the combat it happened in.
 */
export function crewStunnedNow(actor) {
  const c = actor?.system?.conditions || {}, combat = game.combat;
  if (!combat?.started || !stunFromCombat(c, combat)) return false;
  const round = num(combat.round);
  return round > num(c.stunFrom) && round <= num(c.stunnedThrough);
}

/** A vehicle crew's Driving rating (linked character's skill when present). */
function vehicleDriving(target, crew) {
  const linked = crew.actorId ? game.actors?.get(crew.actorId) : null;
  if (linked) { const r = actorSkillRating(linked, VEHICLE_DRIVING_SKILLS); if (r) return r.rating; }
  return num(crew.driving ?? 5);
}

/** Driving modifiers other than a pilot hit being applied right now. */
function drivingModSum(c) {
  return num(c.crits.motiveDriving) + (c.crew.commanderHit ? 1 : 0) + (c.crits.flightStabilizer ? 3 : 0);
}

/**
 * Apply a Ground Combat Vehicle critical hit effect (TW pp. 194–195) to the
 * mutable state, with the VTOL variants (TW p. 197): Pilot Hit, Co-Pilot Hit,
 * Engine Damage, Flight Stabilizer, Rotor Damage, Rotors Destroyed.
 * @returns {Promise<{destroyed?:boolean, note?:string, effect?:string, crewEvents?:object[]}>}
 */
async function applyVehicleCrit(effect, c, rolls) {
  const { crits, conditions, crew, structure, armor, weapons, facing } = c;
  const out = { crewEvents: [] };
  const crewKilled = () => {
    conditions.crewKilled = true;
    // (Only until there is a crew again, if it could move.)
    if (!conditions.immobile) conditions.immobileCrew = true;
    conditions.immobile = true;
    out.crewEvents.push(CREW_DAMAGE.vehicleKilled);
    out.note = ['vtol', 'wige'].includes(c.target.system.movementType) ? 'crew killed — it crashes and is destroyed' : 'crew killed — immobile, out of the fight';
    out.destroyed = true;
  };
  const stunned = () => {
    if (crew.driverHit && crew.commanderHit) { out.effect = 'Crew Killed'; crewKilled(); out.note = `Crew Stunned after Driver and Commander hits → ${out.note}`; return; }
    stunCrew(conditions);
    out.crewEvents.push(CREW_DAMAGE.vehicleStunned);
  };
  /** An explosion inside: into the structure, or with CASE the rear armor (the crew is stunned). */
  const blast = (total, what) => {
    if (c.target.system.hasCASE) {
      if (armor.rear) armor.rear.value = Math.max(0, num(armor.rear.value) - total);
      stunCrew(conditions);
      out.crewEvents.push(CREW_DAMAGE.vehicleStunned);
      return `${what} (${total}); CASE: into the rear armor, excess ignored; crew stunned`;
    }
    structure.value = Math.max(0, num(structure.value) - total);
    if (structure.value <= 0) out.destroyed = true;
    return `${what}: ${total} to internal structure${out.destroyed ? ' — DESTROYED' : ''}`;
  };
  switch (effect) {
    case 'Driver Hit':
      if (crew.driverHit) { out.effect = 'Crew Stunned'; out.note = 'second driver hit → Crew Stunned'; stunned(); break; }
      crew.driverHit = true; out.note = '+2 to all Driving Skill Rolls';
      out.crewEvents.push(CREW_DAMAGE.vehicleCrewHit);
      break;
    case 'Pilot Hit': {
      // VTOL (TW p. 197): +2 Driving; an immediate Driving roll or it drops one
      // elevation (which may crash it); a second Pilot Hit is Crew Killed.
      if (crew.driverHit) { out.effect = 'Crew Killed'; crewKilled(); out.note = `second pilot hit → ${out.note}`; break; }
      crew.driverHit = true;
      out.crewEvents.push(CREW_DAMAGE.vehicleCrewHit);
      const tn = vehicleDriving(c.target, crew) + 2 + drivingModSum(c);
      const dr = await rolled("2d6");
      rolls.push(dr);
      if (dr.total >= tn) out.note = `+2 Driving; Driving roll ${dr.total} vs ${tn}: holds altitude`;
      else {
        c.elevation = Math.max(0, num(c.elevation) - 1);
        out.note = `+2 Driving; Driving roll ${dr.total} vs ${tn}: DROPS ONE ELEVATION (now ${c.elevation}) — if that puts it into terrain it crashes (use Crash on the sheet)`;
      }
      break;
    }
    case 'Co-Pilot Hit':
      // VTOL: +1 to all to-hit rolls; a second Co-Pilot Hit is Crew Killed.
      if (crew.coPilotHit) { out.effect = 'Crew Killed'; crewKilled(); out.note = `second co-pilot hit → ${out.note}`; break; }
      crew.coPilotHit = true;
      out.crewEvents.push(CREW_DAMAGE.vehicleCrewHit);
      out.note = '+1 to all to-hit rolls for the rest of the game';
      break;
    case 'Commander Hit':
      if (crew.commanderHit) { out.effect = 'Crew Stunned'; out.note = 'second commander hit → Crew Stunned'; stunned(); break; }
      crew.commanderHit = true; stunCrew(conditions);
      out.note = 'crew stunned next turn; +1 to all to-hit and Driving rolls for the rest of the game';
      out.crewEvents.push(CREW_DAMAGE.vehicleCrewHit);
      break;
    case 'Crew Stunned': stunned(); if (!out.note) out.note = 'no movement faster than Cruising and no other actions next turn'; break;
    case 'Crew Killed': crewKilled(); break;
    case 'Sensors':
      crits.sensorHits = Math.min(4, num(crits.sensorHits) + 1);
      out.note = crits.sensorHits >= 4 ? 'fourth sensor hit — cannot fire weapons' : `+${crits.sensorHits} to hit`;
      break;
    case 'Flight Stabilizer Hit':
      crits.flightStabilizer = true;
      out.note = 'no faster than Cruising for the rest of the game; +3 Driving; +1 to hit';
      break;
    case 'Stabilizer':
      crits[STAB_KEY[facing]] = true;
      out.note = `attacker movement modifier doubled for weapons in the ${VEHICLE_FACING_LABEL[facing] || facing}`;
      break;
    case 'Turret Jam':
      if (num(crits.turretJams) >= 1) { crits.turretLocked = true; out.effect = 'Turret Locks'; out.note = 'second turret jam → Turret Locks'; break; }
      crits.turretJams = 1; conditions.turretJammed = true;
      out.note = 'turret stuck until the crew spends a Weapon Attack Phase clearing it (no firing that phase)';
      break;
    case 'Turret Locks': crits.turretLocked = true; out.note = 'turret locked in its current facing for the game'; break;
    case 'Turret Blown Off': structure.value = 0; out.destroyed = true; out.note = 'the vehicle is effectively destroyed'; break;
    case 'Engine Hit':
      crits.engineHit = true; crits.turretLocked = true; Object.assign(conditions, { immobile: true, immobileCrew: false });
      out.note = 'immobile, turret locked; direct-fire energy and pulse weapons stop working';
      break;
    case 'Engine Damage': {
      // VTOL (TW p. 197): landed → can't move again. Flying → Driving roll +4 to
      // land (then immobile) or be destroyed; over terrain other than clear,
      // paved, rough or a building it is destroyed outright.
      crits.engineHit = true; Object.assign(conditions, { immobile: true, immobileCrew: false });
      if (num(c.elevation) <= 0) { out.note = 'landed: cannot move for the rest of the game'; break; }
      const tn = vehicleDriving(c.target, crew) + 4 + drivingModSum(c);
      const dr = await rolled("2d6");
      rolls.push(dr);
      if (dr.total >= tn) { c.elevation = 0; out.note = `Driving roll ${dr.total} vs ${tn}: lands in its hex, immobile (destroyed instead if the hex isn't clear, paved, rough or a building)`; }
      else { structure.value = 0; out.destroyed = true; out.note = `Driving roll ${dr.total} vs ${tn}: fails to land — DESTROYED`; }
      break;
    }
    case 'Fuel Tank': structure.value = 0; out.destroyed = true; out.note = 'fuel tank breached — the vehicle explodes'; break;
    case 'Ammunition': {
      // All ammunition explodes (TW p. 194): total damage into internal
      // structure, or with CASE into the rear armor (excess ignored) + Crew Stunned.
      let total = 0;
      for (const w of weapons) {
        if (!usesAmmo(w) || inertAmmo(w)) continue;
        for (const p of ammoPools(w)) {
          total += p.shots * num(w.damage) * Math.max(1, num(w.clusterSize));
          if (p.shots > 0) w[p.field] = 0;
        }
      }
      out.note = blast(total, 'all ammunition explodes');
      break;
    }
    case 'Cargo/Infantry Hit': out.note = await cargoHit(c.target, c.damage, rolls); break;
    case 'Weapon Malfunction': {
      const cands = weaponsInLocation(weapons, facing, w => !w.destroyed && !w.malfunction);
      const r = await rolled(`1d${cands.length}`);
      rolls.push(r);
      const w = cands[r.total - 1] || cands[0];
      w.malfunction = true;
      out.note = `${w.name || 'weapon'} malfunctions — the crew must spend a Weapon Attack Phase clearing it`;
      break;
    }
    case 'Weapon Destroyed': {
      const cands = weaponsInLocation(weapons, facing);
      let w = cands[0], who = '';
      if (cands.length > 1) {
        // 1-3 the target's player picks, 4-6 the attacker's: the weakest or the strongest (as MegaMek plays it).
        const r = await rolled("1d6"), power = (x) => num(x.damage) * Math.max(1, num(x.clusterSize)), mine = r.total <= 3;
        rolls.push(r);
        w = cands.reduce((a, b) => (mine ? power(b) < power(a) : power(b) > power(a)) ? b : a);
        who = ` (${r.total}: the ${mine ? "target's" : "attacker's"} player picks; change it on the sheet for ${cands.filter(x => x !== w).map(x => x.name || 'weapon').join(' / ')})`;
      }
      w.destroyed = true;
      const boom = weaponExplosion(w);
      out.note = `${w.name || 'weapon'} destroyed${who}${boom ? `; ${blast(boom, 'it explodes')}` : ''}`;
      break;
    }
    case 'Rotor Damage': crits.motiveHits = num(crits.motiveHits) + 1; out.note = '−1 more Cruising MP (with the rotor hit itself, −2)'; break;
    case 'Rotors Destroyed': structure.value = 0; conditions.immobile = true; out.destroyed = true; out.note = 'rotors destroyed — the VTOL is destroyed'; break;
    default: break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/*  Aerospace / Small Craft combat (Total Warfare)                      */
/* ------------------------------------------------------------------ */

// Aerospace Units Hit Location Table. Each cell = [facingToken, system].
// Facing tokens: nose/aft/leftWing/rightWing/wing(=attacked side)/side(=attacked side).
const AERO_HIT_FIGHTER = {
  nose: { 2: ['nose', 'Weapon'], 3: ['nose', 'Sensors'], 4: ['rightWing', 'Heat Sink'], 5: ['rightWing', 'Weapon'], 6: ['nose', 'Avionics'], 7: ['nose', 'Control'], 8: ['nose', 'FCS'], 9: ['leftWing', 'Weapon'], 10: ['leftWing', 'Heat Sink'], 11: ['nose', 'Gear'], 12: ['nose', 'Weapon'] },
  aft:  { 2: ['aft', 'Weapon'], 3: ['aft', 'Heat Sink'], 4: ['rightWing', 'Fuel'], 5: ['rightWing', 'Weapon'], 6: ['aft', 'Engine'], 7: ['aft', 'Control'], 8: ['aft', 'Engine'], 9: ['leftWing', 'Weapon'], 10: ['leftWing', 'Fuel'], 11: ['aft', 'Heat Sink'], 12: ['aft', 'Weapon'] },
  side: { 2: ['nose', 'Weapon'], 3: ['wing', 'Gear'], 4: ['nose', 'Sensors'], 5: ['nose', 'Crew'], 6: ['wing', 'Weapon'], 7: ['wing', 'Avionics'], 8: ['wing', 'Bomb'], 9: ['aft', 'Control'], 10: ['aft', 'Engine'], 11: ['wing', 'Gear'], 12: ['aft', 'Weapon'] },
  above: { 2: ['nose', 'Weapon'], 3: ['wing', 'Gear'], 4: ['nose', 'Sensors'], 5: ['nose', 'Crew'], 6: ['wing', 'Weapon'], 7: ['nose', 'Avionics'], 8: ['wing', 'Weapon'], 9: ['aft', 'Control'], 10: ['aft', 'Engine'], 11: ['wing', 'Gear'], 12: ['aft', 'Weapon'] }
};
const AERO_HIT_DROPSHIP = {
  nose: { 2: ['nose', 'Crew'], 3: ['nose', 'Avionics'], 4: ['rightWing', 'Weapon'], 5: ['rightWing', 'Thruster'], 6: ['nose', 'FCS'], 7: ['nose', 'Weapon'], 8: ['nose', 'Control'], 9: ['leftWing', 'Thruster'], 10: ['leftWing', 'Weapon'], 11: ['nose', 'Sensors'], 12: ['nose', 'K-F Boom'] },
  aft:  { 2: ['aft', 'Life Support'], 3: ['aft', 'Control'], 4: ['rightWing', 'Weapon'], 5: ['rightWing', 'Door'], 6: ['aft', 'Engine'], 7: ['aft', 'Weapon'], 8: ['aft', 'Docking Collar'], 9: ['leftWing', 'Door'], 10: ['leftWing', 'Weapon'], 11: ['aft', 'Gear'], 12: ['aft', 'Fuel'] },
  side: { 2: ['nose', 'Weapon'], 3: ['nose', 'FCS'], 4: ['nose', 'Sensors'], 5: ['side', 'Thruster'], 6: ['side', 'Cargo'], 7: ['side', 'Weapon'], 8: ['side', 'Door'], 9: ['side', 'Thruster'], 10: ['aft', 'Avionics'], 11: ['aft', 'Engine'], 12: ['aft', 'Weapon'] },
  above: { 2: ['nose', 'Weapon'], 3: ['nose', 'FCS'], 4: ['nose', 'Sensors'], 5: ['side', 'Thruster'], 6: ['side', 'Cargo'], 7: ['side', 'Weapon'], 8: ['side', 'Door'], 9: ['side', 'Thruster'], 10: ['aft', 'Avionics'], 11: ['aft', 'Engine'], 12: ['aft', 'Weapon'] }
};
/** WarShips, JumpShips and stations (Strategic Operations p. 83): `fore` and `after` are the front and aft side that was attacked. */
const AERO_HIT_WARSHIP = {
  nose: { 2: ['nose', 'Life Support'], 3: ['nose', 'Control'], 4: ['right', 'Weapon'], 5: ['right', 'Thruster'], 6: ['nose', 'CIC'], 7: ['nose', 'Weapon'], 8: ['nose', 'Sensors'], 9: ['left', 'Thruster'], 10: ['left', 'Weapon'], 11: ['nose', 'Crew'], 12: ['nose', 'K-F Drive'] },
  aft:  { 2: ['aft', 'Fuel'], 3: ['aft', 'Avionics'], 4: ['aftRight', 'Weapon'], 5: ['aftRight', 'Thruster'], 6: ['aft', 'Engine'], 7: ['aft', 'Weapon'], 8: ['aft', 'Engine'], 9: ['aftLeft', 'Thruster'], 10: ['aftLeft', 'Weapon'], 11: ['aft', 'Control'], 12: ['aft', 'K-F Drive'] },
  side: { 2: ['nose', 'Avionics'], 3: ['fore', 'Sensors'], 4: ['fore', 'Weapon'], 5: ['fore', 'Docking Collar'], 6: ['fore', 'K-F Drive'], 7: ['after', 'Broadside Weapon'], 8: ['after', 'Grav Deck'], 9: ['after', 'Door'], 10: ['after', 'Weapon'], 11: ['aft', 'Cargo'], 12: ['aft', 'Engine'] }
};
const BIG_FACING_LABEL = { nose: 'Nose', aft: 'Aft', left: 'Fore Left', right: 'Fore Right', aftLeft: 'Aft Left', aftRight: 'Aft Right' };
const AERO_FACING_LABEL = { nose: 'Nose', aft: 'Aft', leftWing: 'Left Wing', rightWing: 'Right Wing', left: 'Left Side', right: 'Right Side' };
/** A ship's armor calls its sides something else. */
const SHIP_SIDE = { leftWing: 'left', rightWing: 'right' };

function resolveAeroFacing(token, direction) {
  if (token === 'wing' || token === 'side') return direction === 'right' ? 'rightWing' : 'leftWing';
  return token; // nose / aft / leftWing / rightWing
}

/**
 * Apply a critical hit to `c` { target, crits, conditions, crew, weapons, facing, damage, capital, si, crewEvents, rolls }, which are copies of the
 * unit's data (Total Warfare pp. 239-240). Returns what there is to say about it.
 */
async function applyAeroCrit(system, c) {
  const { crits, target } = c, ship = isShip(target), big = ship && !isDropShip(target), up = (key, max) => { crits[key] = Math.min(max, num(crits[key]) + 1); return crits[key]; };
  switch (system) {
    case 'Sensors': up('sensors', 3); return '';
    case 'Avionics': up('avionics', 3); return '';
    case 'CIC': case 'FCS': return up('fcs', 3) >= 3 ? 'it can no longer fire' : '';
    case 'Engine': {
      const most = target.type === 'aerospace_fighter' ? 3 : 6;
      if (up('engine', most) < most) return `Safe Thrust ${target.type === 'aerospace_fighter' ? 2 : 1} lower`;
      if (!ship) c.conditions.shutdown = true;
      return 'the engine is destroyed';
    }
    case 'Gear': crits.landingGear = true; return '';
    case 'Bomb': {
      const w = c.wings ?? {}, bombs = bombCount(w), tanks = num(w.tanks), kinds = BOMB_KINDS.filter(k => num(w[k.field]) > 0);
      if (!bombs && !tanks) return 'nothing hangs there';
      const r = kinds.length + (tanks ? 1 : 0) > 1 ? await rolled(`1d${bombs + tanks}`) : null;
      if (r) c.rolls.push(r);
      if (r ? r.total <= bombs : bombs) { let at = r?.total ?? 1; const k = kinds.find(x => (at -= num(w[x.field])) <= 0) ?? kinds[0]; w[k.field] = num(w[k.field]) - 1; return `a ${k.short} is useless`; }
      const fuel = Math.round(num(w.tankFuel) / tanks);
      w.tanks = tanks - 1; w.tankFuel = Math.max(0, num(w.tankFuel) - fuel);
      return `an external tank is lost, and ${fuel} points of fuel with it`;
    }
    case 'Life Support': crits.lifeSupport = true; return '';
    case 'Crew':
      if (!ship) { c.crewEvents.push(CREW_DAMAGE.pilotHit); return ''; } // hit ladder + consciousness after the loop
      c.crew.hits = Math.min(CREW_BOXES, num(c.crew.hits) + 1);
      return c.crew.hits >= CREW_BOXES ? 'the crew is out of action' : `${c.crew.hits} of ${CREW_BOXES} crew boxes`;
    case 'Broadside Weapon': case 'Weapon': {
      // 1-3 its owner picks which, 4-6 the attacker: the least or the most of them.
      const list = (ship ? baysBehind(c.weapons, system === 'Weapon' ? c.facing : /right/i.test(c.facing) ? 'rightBroadside' : 'leftBroadside', big) : c.weapons.filter(w => String(w.location ?? '').replace(/\s*\(rear\)$/i, '') === AERO_FACING_LABEL[c.facing])).filter(w => !w.destroyed && (!ship || bayStrength(w) > 0));
      if (!list.length) return 'no weapon there to lose';
      const r = await rolled("1d6"), power = ship ? bayStrength : (w) => num(w.damage) * Math.max(1, num(w.clusterSize) * 0.6), by = [...list].sort((a, b) => power(a) - power(b));
      c.rolls.push(r);
      const w = r.total <= 3 ? by[0] : by.at(-1);
      w.destroyed = true;
      return `${w.name} destroyed (rolled ${r.total}: ${r.total <= 3 ? 'its owner\'s choice, the weakest' : 'the attacker\'s choice, the strongest'})`;
    }
    default: break;
  }
  // (A small craft has thrusters and a door of its own.)
  if (ship || system === 'Heat Sink' || (target.type === 'small_craft' && ['Thruster', 'Door'].includes(system))) switch (system) {
    case 'Heat Sink': crits.heatSinks = num(crits.heatSinks) + (c.capital ? 10 : 1); return `${c.capital ? '10 heat sinks' : 'a heat sink'} lost`;
    case 'Thruster': { const right = /right/i.test(c.facing); return up(right ? 'thrusterRight' : 'thrusterLeft', 4) >= 4 ? `it can no longer turn ${right ? 'left' : 'right'}` : `turning ${right ? 'left' : 'right'} costs 1 more`; }
    case 'Door': crits.doors = num(crits.doors) + 1; return 'a bay door is stuck for the rest of the battle';
    case 'Docking Collar': {
      const all = num(target.system.dockingCollars);
      if (!big || !all) { crits.dockingCollar = true; return big ? 'it has no docking collars' : 'it can\'t dock'; }
      crits.collars = Math.min(all, num(crits.collars) + 1); crits.dockingCollar = crits.collars >= all;
      return `${all - crits.collars} of ${all} docking collars left`;
    }
    case 'K-F Drive': { const kf = c.kf; if (!num(kf?.max)) return 'it has no K-F drive'; kf.value = Math.max(0, num(kf.value) - 1); return kf.value ? `drive integrity ${kf.value} of ${num(kf.max)}` : 'it can no longer jump'; }
    case 'Grav Deck': return target.system.gravDecks ? 'one of its grav decks is out of order' : 'it has no grav deck';
    case 'K-F Boom': crits.kfBoom = true; return 'it can\'t be carried through hyperspace';
    case 'Cargo': {
      const r = await rolled("1d6"), pct = Math.min(100, Math.ceil(c.damage / (2 * Math.max(1, num(c.si.value))) * 100));
      c.rolls.push(r);
      crits.cargoHit = `${pct}:${r.total <= 3 ? 'general' : 'units'}:${foundry.utils.randomID()}`; // (tw-crash.mjs askCargo)
      return `${pct}% of ${r.total <= 3 ? 'its general cargo' : 'the units in its bays'} is lost (rolled ${r.total}): the GM is asked which`;
    }
    default: break;
  }
  return ''; // Control forces a Control Roll, Fuel is rolled for in resolveAeroAttack. A small craft's Cargo, Docking Collar and K-F Boom: reported only.
}

/** Roll the Aerospace Units Hit Location Table: { locRoll, facing, system }. */
async function rollAeroLocation(target, direction, rolls) {
  if (isShip(target) && !isDropShip(target)) {
    const locRoll = await rolled("2d6"), [at, system] = AERO_HIT_WARSHIP[direction === 'rear' ? 'aft' : ['left', 'right', 'above'].includes(direction) ? 'side' : 'nose'][locRoll.total];
    rolls.push(locRoll);
    return { locRoll, facing: at === 'fore' ? direction === 'right' ? 'right' : 'left' : at === 'after' ? direction === 'right' ? 'aftRight' : 'aftLeft' : at, system };
  }
  const table = target.type === 'small_craft' || isShip(target) ? AERO_HIT_DROPSHIP : AERO_HIT_FIGHTER;
  const col = direction === 'above' ? 'above' : direction === 'left' || direction === 'right' ? 'side' : direction === 'rear' ? 'aft' : 'nose';
  const locRoll = await rolled("2d6");
  rolls.push(locRoll);
  const [token, system] = table[col][locRoll.total];
  // From above / below a "Wing" / "Side" result has no attack side: 1D6 picks it (1–3 left, 4–6 right).
  if (direction === 'above' && (token === 'wing' || token === 'side')) {
    const sr = await rolled("1d6");
    rolls.push(sr);
    return { locRoll, facing: sr.total <= 3 ? 'leftWing' : 'rightWing', system };
  }
  return { locRoll, facing: resolveAeroFacing(token, direction), system };
}

/** Heat that reaches a unit from outside: none past heat-dissipating armor. */
const heatPastArmor = (target, heat) => shedsHeat(target.type, target.system) ? { heat: 0, note: `${target.name}'s heat-dissipating armor keeps the heat out.` } : { heat, note: '' };

/** Heat from an enemy weapon waits for the target's heat phase: { heat, applied, note }. */
async function enemyHeat(target, heat, what, notes) {
  const struck = heatPastArmor(target, heat), key = currentTurnKey();
  if (struck.note) notes.push(struck.note);
  const before = externalHeat(target, key), after = Math.min(EXTERNAL_HEAT_CAP, before + struck.heat);
  const applied = key && struck.heat ? await writeUnit(target, { 'flags.mech-foundry.externalHeat': { key, value: after } }) : true;
  return { heat: struck.heat, applied, note: key ? `${what}: +${struck.heat} heat to ${target.name} in its heat phase (${after} external heat this turn${after < before + struck.heat ? ', capped at 15' : ''}).`
    : `${what}: +${struck.heat} heat to ${target.name} — no combat running: add it to its heat by hand.` };
}

/**
 * Resolve a full attack against a fighter, small craft or DropShip: per damage group roll its hit location, take it off the struck facing's
 * armor, then half of what's left (rounded down) off Structural Integrity. For a critical hit 2D6 are rolled, 8+, once each for damage past the
 * facing's threshold, for damage to the structure and for a natural 12 on the attack (`lucky`, the first group); a capital missile has a number of
 * its own (`missileCrit`). Total Warfare pp. 238-239. `capital`: the damage is a capital weapon's, times ten already. Saves the target once.
 */
export async function resolveAeroAttack(target, direction, groupSizes, rolls, { kind = '', lucky = false, capital = false, missileCrit = 0, by = '', crush = false } = {}) {
  target = unitNow(target);
  const ship = isShip(target), big = ship && !isDropShip(target), kf = foundry.utils.deepClone(target.system.kfDrive || {}), tracker = armorTracker(target.type, target.system, kind);
  const armor = foundry.utils.deepClone(target.system.armor || {});
  const si = foundry.utils.deepClone(target.system.structuralIntegrity || { value: 0, max: 0 });
  const crits = foundry.utils.deepClone(target.system.crits || {});
  const conditions = foundry.utils.deepClone(target.system.conditions || {});
  const crew = foundry.utils.deepClone(target.system.crew || {});
  const weapons = foundry.utils.deepClone(target.system.weapons || []), weaponsBefore = JSON.stringify(weapons);
  const armorBefore = foundry.utils.deepClone(armor), siBefore = num(si.value), { tanks = 0, tankFuel = 0 } = target.system, hung = Object.fromEntries(BOMB_KINDS.map(k => [k.field, num(target.system[k.field])])), wings = { ...hung, tanks, tankFuel };

  const groups = [], critResults = [], crewEvents = [];
  let destroyed = false;
  // Capital armor: what one attacker does to a facing in a turn is added up, then a tenth of it counts, .5 up (Total Warfare p. 238).
  const turnNow = currentTurnKey(), scale = target.flags?.['mech-foundry']?.capitalScale, soFar = big && turnNow && scale?.key === turnNow && scale.by === by ? { ...scale.at } : {};
  const toCapital = (facing, points) => { const had = num(soFar[facing]); soFar[facing] = had + points; return Math.round((had + points) / 10) - Math.round(had / 10); };

  for (const [n, g] of groupSizes.entries()) {
    const { locRoll, facing: at, system } = await rollAeroLocation(target, direction, rolls), facing = ship ? SHIP_SIDE[at] ?? at : at;
    const slot = armor[facing], label = (big ? BIG_FACING_LABEL : AERO_FACING_LABEL)[facing] || facing;

    // A collision that does more than twice the place's full armor leaves nothing.
    if (crush && slot && g > 2 * num(slot.max) * (big ? 10 : 1)) { si.value = 0; slot.value = 0; destroyed = true; groups.push({ damage: g, facingLabel: label, dice: locRoll.dice[0]?.results?.map(r => r.result) ?? [], siHit: true, notes: [`more than twice its full armor of ${num(slot.max)}${big ? ' (capital)' : ''}: it breaks up`] }); continue; }
    let remaining = big ? toCapital(facing, g) : g;
    const points = remaining;
    const threshold = ship ? shipThreshold(slot) : Number(slot?.threshold) || 0;
    tracker.start();
    if (slot && slot.value > 0) remaining = tracker.hit(facing, slot, remaining);
    const notes = [...(big ? [`${points} on the capital scale`] : []), ...tracker.notes()], done = big ? g / 10 : tracker.effective + remaining;
    remaining = Math.floor(remaining / 2);
    const siHit = remaining > 0;
    if (siHit) { si.value = Math.max(0, num(si.value) - remaining); if (si.value <= 0) destroyed = true; }
    groups.push({ damage: g, facingLabel: label, dice: locRoll.dice[0]?.results?.map(r => r.result) ?? [], siHit, notes });
    if (destroyed) continue;

    // A standard hit is measured against the full threshold (a tenth of 234 is 24 capital, or 234 standard points).
    const edge = big && !capital ? num(slot?.max) / 10 : threshold;
    const checks = [edge > 0 && done > edge && [`${big ? g : done} damage, more than ${big ? Math.round(edge * 10) : threshold}`, 8], siHit && ['structure hit', 8], lucky && !n && ['a natural 12', 8], missileCrit && !n && ['a capital missile', missileCrit]].filter(Boolean);
    for (const [why, need] of checks) {
      const r = await rolled("2d6");
      rolls.push(r);
      if (r.total < need) { notes.push(`${why}: rolled ${r.total}, no critical hit (${need}+)`); continue; }
      const crit = { facingLabel: label, system, note: await applyAeroCrit(system, { target, crits, conditions, crew, weapons, wings, facing, damage: big ? points : g, capital, si, kf, crewEvents, rolls }) };
      // A fuel tank goes up on a 10+.
      if (system === 'Fuel') {
        crit.system = 'Fuel tank';
        const roll = await rolled("2d6");
        rolls.push(roll);
        crit.note = roll.total >= 10 ? `rolled ${roll.total}: the fuel explodes` : `rolled ${roll.total}: it holds, 10+ would have set it off`;
        if (roll.total >= 10) { si.value = 0; destroyed = true; }
      }
      crit.note = [`${why}, rolled ${r.total}`, crit.note].filter(Boolean).join('; ');
      critResults.push(crit);
      if (destroyed) break;
    }
  }

  // Control Rolls (TW p. 93): an Avionics or Control critical, and any damage
  // taken in an atmosphere (+1 per 20 points).
  const controlReasons = [];
  for (const c of critResults) {
    if (c.system === 'Avionics') controlReasons.push({ key: 'avionics', label: 'Avionics critical', mod: 0 });
    if (c.system === 'Control') controlReasons.push({ key: 'control', label: 'Control critical', mod: 0 });
  }
  const dealt = groupSizes.reduce((a, b) => a + b, 0);
  if (target.system.flight?.inAtmosphere && dealt > 0) {
    // One roll for all the damage of the phase, not one for each hit (MegaMek): what is still to be rolled for adds up.
    const when = globalThis.game?.combat?.started ? `${currentTurnKey()}:${game.combat.phaseName}` : '', due = pendingPSR(target)?.reasons.find(r => r.key === 'atmoDamage' && (r.when ?? '') === when), amount = num(due?.amount) + dealt;
    controlReasons.push({ key: 'atmoDamage', label: `Damaged in atmosphere (${amount})`, mod: Math.floor(amount / 20), amount, when });
  }

  // Crew hits: advance the hit ladder; a sheet-only pilot rolls consciousness,
  // and an unconscious pilot's craft goes out of control.
  const linked = crew.actorId ? game.actors.get(crew.actorId) : null;
  const warriorLines = [];
  for (let i = 0; i < crewEvents.length; i++) {
    warriorLines.push(...await warriorDamage(crew, 1, { linked: !!linked, rolls, source: 'crew hit' }));
  }
  if (!linked && crew.unconscious) conditions.outOfControl = true;

  const applied = await writeUnit(target, {
    ...(big && turnNow ? { 'flags.mech-foundry.capitalScale': { key: turnNow, by, at: soFar } } : {}), ...(big && num(kf.max) ? { 'system.kfDrive': kf } : {}),
    'system.armor': armor, 'system.structuralIntegrity': si, 'system.crits': crits, 'system.conditions': conditions, 'system.crew': crew, ...(JSON.stringify(weapons) === weaponsBefore ? {} : { 'system.weapons': weapons }),
    ...bombWrite(target.system, Object.fromEntries(BOMB_KINDS.map(k => [k.key, hung[k.field] - wings[k.field]]))), ...(wings.tanks !== tanks ? { 'system.tanks': wings.tanks, 'system.tankFuel': wings.tankFuel, 'system.tankLoad': Math.max(num(target.system.tankLoad), num(tanks)) } : {}),
    ...(controlReasons.length && !destroyed ? { 'flags.mech-foundry.psr': queuePSR(target, controlReasons) } : {})
  });
  if (applied && linked) for (const ev of crewEvents) await applyCrewDamage(linked, ev);

  return {
    aero: true, applied, hasTarget: true, targetId: target.uuid, targetName: target.name, groups, critResults, destroyed, warriorLines, armorTotals: tracker.totals(),
    psrReasons: destroyed ? [] : controlReasons.map(r => r.label), controlRoll: true,
    locChanges: [...facingChanges(armorBefore, armor, big ? BIG_FACING_LABEL : AERO_FACING_LABEL), ...poolChange('SI', siBefore, si.value)]
  };
}

/** Critical hit rolls (8+) from inside a ship (tw-boarding.mjs): `system`, or whatever a random spot has. Returns what there is to say. */
export async function inflictCrits(target, n, rolls, { system = '' } = {}) {
  const sys = foundry.utils.deepClone(target.system), c = { target, crits: sys.crits ?? {}, conditions: sys.conditions ?? {}, crew: sys.crew ?? {}, weapons: sys.weapons ?? [], capital: false, si: sys.structuralIntegrity ?? {}, kf: sys.kfDrive ?? {}, crewEvents: [], rolls, damage: 10 }, lines = [], due = [];
  for (let i = 0; i < n; i++) {
    const r = await rolled("2d6"), side = await rolled("1d6");
    rolls.push(r, side);
    const spot = await rollAeroLocation(target, ['front', 'left', 'left', 'right', 'right', 'rear'][side.total - 1], rolls), what = system || spot.system;
    if (r.total < 8) { lines.push(`rolled ${r.total}, nothing (8+)`); continue; }
    if (what === 'Fuel') { const f = await rolled("2d6"); rolls.push(f); if (f.total >= 10) c.si.value = 0; lines.push(`rolled ${r.total}: a fuel tank, ${f.total >= 10 ? 'and it explodes' : 'which holds'}`); continue; }
    const note = await applyAeroCrit(what, { ...c, facing: isShip(target) ? SHIP_SIDE[spot.facing] ?? spot.facing : spot.facing });
    if (what === 'Avionics' || what === 'Control') due.push({ key: what === 'Avionics' ? 'avionics' : 'control', label: `${what} critical`, mod: 0 });
    lines.push(`rolled ${r.total}: ${what}${note ? `, ${note}` : ''}`);
  }
  await writeUnit(target, { 'system.crits': c.crits, 'system.conditions': c.conditions, 'system.crew': c.crew, 'system.weapons': c.weapons, 'system.structuralIntegrity': c.si, ...(num(c.kf.max) ? { 'system.kfDrive': c.kf } : {}), ...(due.length ? { 'flags.mech-foundry.psr': queuePSR(target, due) } : {}) });
  return lines;
}

/* ------------------------------------------------------------------ */
/*  Heat phase (Total Warfare Heat Point Table)                         */
/* ------------------------------------------------------------------ */

/**
 * Heat from a 'Mech's movement (core rulebook p. 102): 1 walking, 2 running, 1 a
 * hex jumped, at least 3. Improved jump jets make half (rounded up, at least 3); an XXL engine runs
 * hotter (2 standing, 4, 6, 2 a hex and at least 6; with improved jets as
 * usual); super-cooled myomer makes none on the ground, nor does an IndustrialMech.
 */
export function movementHeat(sys, mode, hexes = 0) {
  const slots = Object.values(sys?.critSlots ?? {}).flat(), named = (re, type) => slots.some(x => x && (!type || x.type === type) && re.test(x.name ?? ''));
  const xxl = /\bXXL\b/i.test(sys?.engineType ?? ''), improved = named(/improved/i, 'jumpJet'), h = num(hexes);
  if (mode === 'jumped') return xxl === improved ? Math.max(3, h) : xxl ? Math.max(6, 2 * h) : Math.max(3, Math.ceil(h / 2));
  if (named(/super-?\s?cooled|\bSCM\b/i) || structureKind(sys) === 'industrial') return 0;
  return (xxl ? { stationary: 2, walked: 4, ran: 6 } : { walked: 1, ran: 2 })[mode] ?? 0;
}

/** What its heat adds to a 'Mech's to-hit numbers. */
export const heatToHit = (heat) => [8, 13, 17, 24].filter(t => num(heat) >= t).length;
/** Full mech heat-scale effects for the end-of-turn report. */
function mechHeatEffects(h) {
  const mp = Math.min(5, Math.floor(h / 5));
  const toHit = heatToHit(h);
  const pick = (rows) => { let hit = null; for (const r of rows) if (h >= r.at) hit = r; return hit; };
  const sd = pick([{ at: 14, text: 'avoid 4+' }, { at: 18, text: 'avoid 6+' }, { at: 22, text: 'avoid 8+' }, { at: 26, text: 'avoid 10+' }, { at: 30, text: 'automatic' }]);
  const ammo = pick([{ at: 19, text: 'avoid 4+' }, { at: 23, text: 'avoid 6+' }, { at: 28, text: 'avoid 8+' }]);
  return { mp, toHit, shutdown: sd?.text || '—', ammo: ammo?.text || '—', auto: h >= 30 };
}

/**
 * Extra cooling from standing in water (TW; MegaMek Mek.sinksUnderwater): each
 * heat sink under water works twice over, up to 6 more. Depth 1 covers the legs
 * of a standing 'Mech, depth 2 (or lying down) all of it.
 */
export function waterCooling(actor) {
  const token = actor?.getActiveTokens?.()[0];
  const regions = token?.center ? terrainRegions(token.document?.parent ?? globalThis.canvas?.scene) : [];
  if (!regions.length || unitElevation(actor, token.document) > 0) return 0;
  const hex = hexAt(token.center, regions);
  if (!hex.water || hex.ice || !(hex.depth > 0)) return 0;
  const sys = actor.system, each = sys.heatSinks?.type === 'double' ? 2 : 1;
  if (hex.depth >= 2 || sys.conditions?.prone) return Math.min(6, num(sys.heatSinks?.count) * each);
  const inLegs = ['ll', 'rl'].reduce((t, leg) => locationGone(actor, leg) ? t
    : t + (sys.critSlots?.[leg] ?? []).filter((s, i, all) => s?.type === 'heatSink' && !s.hit && (!s.name || !/\d/.test(s.name) || all.findIndex(o => o?.name === s.name) === i)).length, 0);
  return Math.min(6, inLegs * each);
}

/** Weapons a critical hit sets off: Gauss rifles, improved heavy lasers. */
const EXPLOSIVE = /gauss|magshot|\bHAG\b|improved (large |medium |small )?heavy .*laser|improved .*heavy laser/i;
/**
 * Damage a weapon does when a critical hit sets it off, or 0: 2 for each
 * critical slot it fills in a 'Mech (core rulebook p. 96); without `slots`
 * (other units), what Total Warfare gives it.
 */
export function weaponExplosion(weapon, slots = 0) {
  const n = String(weapon?.name ?? '');
  if (!EXPLOSIVE.test(n)) return 0;
  if (slots) return 2 * slots;
  const hag = /\bHAG\s*\/?\s*(\d+)|hyper-?assault gauss rifle\s*\/?\s*(\d+)/i.exec(n);
  if (hag) return Math.floor(num(hag[1] ?? hag[2]) / 2);
  if (/laser/i.test(n)) return /large/i.test(n) ? 8 : /medium/i.test(n) ? 5 : 3;
  if (/magshot/i.test(n)) return 3;
  if (/\bAP\b|anti-?personnel/i.test(n)) return 3;
  if (/heavy/i.test(n)) return /improved/i.test(n) ? 30 : 25;
  return /light/i.test(n) ? 16 : 20;
}

/** Can it make aimed (called) shots at this target: '' or why it can. Only at 'Mechs and vehicles, immobile ones or with a targeting computer (core rulebook p. 70). */
export const aimsAt = (actor, target) => !['mech', 'ground_vehicle'].includes(target?.type) || flies(actor) ? '' : isImmobile(target) ? 'it can\'t move' : unitGear(actor).tc?.working ? 'targeting computer' : '';

/**
 * What a 'Mech has made of heat so far this turn, and what it gets rid of: { move, weapons (vibroblades and capacitors in it), engine (with faulty repairs), external, stealth,
 * sinks, water, made (all of it) }. Nothing more is made once the Heat Phase has dealt with it.
 */
export function turnHeat(actor) {
  const sys = actor.system, engineHits = num(sys.systemHits?.engine), moved = movedThisTurn(actor);
  // Fusion engine shielding: +5 heat after one hit, +10 after two. ICE and fuel
  // cell engines add no heat (their hits roll for an explosion instead).
  const ice = /\bice\b|internal combustion|fuel[\s-]?cell/i.test(sys.engineType || ''), engine = (ice ? 0 : engineHits >= 2 ? 10 : engineHits === 1 ? 5 : 0) + faultHeat(actor, moved.mode === 'jumped');
  // Only weapons actually fired this turn (via their Attack buttons) generate heat.
  const vibro = physicalHeat(actor, currentTurnKey()), capacitors = capacitorHeat(actor), weapons = Object.values(firedThisTurn(actor)).reduce((t, h) => t + num(h), 0) + vibro + capacitors;
  // Heat from enemy flamers etc. this turn (capped at 15).
  const external = Math.min(EXTERNAL_HEAT_CAP, externalHeat(actor, currentTurnKey())), stealth = stealthOn(actor) ? STEALTH_HEAT : 0, move = movementHeat(sys, moved.mode, moved.mode === 'jumped' ? moved.hexes : 0);
  return { move, weapons, vibro, capacitors, engine, external, stealth, sinks: num(sys.heatSinks?.count) * (sys.heatSinks?.type === 'double' ? 2 : 1), water: waterCooling(actor), made: heatResolvedThisTurn(actor) ? 0 : move + weapons + engine + external + stealth };
}

/**
 * End-of-turn heat resolution for a mech: prompt for this turn's heat sources,
 * net them against heat-sink dissipation, update system.heat, auto-shutdown at
 * 30+, and post a breakdown card. Heat Point Table (core rulebook p. 102).
 */
export async function resolveMechHeat(actor, preset = null, { quiet = false } = {}) {
  if (!actor) return;
  const sys = actor.system;
  const current = num(sys.heat?.value), fired = firedThisTurn(actor), firedCount = Object.keys(fired).length;
  const { sinks: dissipation, water, engine: engineHeat, vibro, capacitors: capHeat, weapons: weaponsHeatTotal, external: extHeat, stealth: stealthHeat } = turnHeat(actor);
  // Movement defaults to this turn's record (token moves / the sheet's selector).
  const moved = movedThisTurn(actor);
  const moveOpts = [['stationary', 'Stationary'], ['walked', 'Walked (+1)'], ['ran', 'Ran (+2)'], ['jumped', 'Jumped (+1/hex, min 3)']]
    .map(([k, l]) => `<option value="${k}"${k === moved.mode ? ' selected' : ''}>${l}</option>`).join('');

  const content = `
    <div class="tw-attack-dialog">
      <div class="form-group"><label>Movement</label><select name="move">${moveOpts}</select></div>
      <div class="form-group"><label>Jump hexes</label><input type="number" name="hexes" value="${moved.mode === 'jumped' ? moved.hexes : 0}" /></div>
      <div class="form-group"><label>Weapons heat <span class="tw-hint">${firedCount} fired this turn${vibro ? `, vibroblade ${vibro}` : ''}${capHeat ? `, capacitors ${capHeat}` : ''}</span></label><input type="number" name="weapons" value="${weaponsHeatTotal}" /></div>
      <div class="form-group"><label>Engine hits and faulty repairs</label><input type="number" name="engine" value="${engineHeat}" /></div>
      <div class="form-group"><label>Heat from enemy weapons <span class="tw-hint">flamers, infernos, plasma …, at most 15</span></label><input type="number" name="external" value="${extHeat}" /></div>
      ${stealthHeat ? `<div class="form-group"><label>Stealth armor</label><input type="number" name="stealth" value="${stealthHeat}" /></div>` : ''}
      <div class="form-group"><label>Heat-sink dissipation</label><input type="number" name="sinks" value="${dissipation}" /></div>
      <div class="form-group"><label>Other cooling <span class="tw-hint">heat sinks under water, at most 6</span></label><input type="number" name="cooling" value="${water}" /></div>
    </div>`;

  // preset === true: resolve with the defaults (the Heat Phase does this for every unit).
  const defaults = { move: moved.mode, hexes: moved.mode === 'jumped' ? moved.hexes : 0, weapons: weaponsHeatTotal, engine: engineHeat, external: extHeat, stealth: stealthHeat, sinks: dissipation, cooling: water };
  const r = preset === true ? defaults : preset ?? await DialogV2.wait({
    window: { title: `Resolve Heat — ${actor.name}`, icon: "fa-solid fa-fire" },
    content,
    buttons: [
      {
        action: "resolve", label: "Resolve", icon: "fa-solid fa-fire", default: true,
        callback: (ev, b) => ({
          move: b.form.elements.move.value,
          hexes: num(b.form.elements.hexes.value),
          weapons: num(b.form.elements.weapons.value),
          engine: num(b.form.elements.engine.value),
          external: Math.min(EXTERNAL_HEAT_CAP, Math.max(0, num(b.form.elements.external?.value))),
          stealth: num(b.form.elements.stealth?.value),
          sinks: num(b.form.elements.sinks.value),
          cooling: num(b.form.elements.cooling?.value)
        })
      },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
    ],
    rejectClose: false
  });
  if (!r || r === "cancel") return;

  const moveHeat = movementHeat(sys, r.move, r.hexes);
  const taserHeat = num(taserState(actor)?.heat);
  const gain = moveHeat + r.weapons + r.engine + num(r.external) + num(r.stealth) + taserHeat;
  const newHeat = Math.max(0, current + gain - r.sinks - num(r.cooling));
  const effects = mechHeatEffects(newHeat);

  if (!quiet) beginRecording();
  // Shutdown: automatic at 30+, otherwise an avoid roll from 14+ (Heat Scale).
  // A 'Mech already shut down tries to restart instead: automatic below 14 heat,
  // otherwise a roll against the same avoid number (never at 30+, and not
  // with an unconscious warrior).
  const heatRolls = [];
  let shutdownCheck = null, shutsDown = false, startupCheck = null, restarts = false;
  const avoidAt = (h) => [[26, 10], [22, 8], [18, 6], [14, 4]].find(([t]) => h >= t)?.[1] ?? null;
  if (sys.conditions?.shutdown) {
    if (num(sys.systemHits?.engine) >= 3) startupCheck = { text: 'engine destroyed — cannot restart' };
    else if (taserDown(actor)) startupCheck = { text: `shut down by a taser through round ${taserState(actor).until}` };
    else if (pilotUnconscious(actor)) startupCheck = { text: 'warrior unconscious — cannot restart' };
    else if (newHeat >= 30) startupCheck = { text: 'heat 30+ — stays shut down' };
    else if (newHeat < 14) { restarts = true; startupCheck = { text: 'heat below 14 — restarts automatically' }; }
    else {
      const need = avoidAt(newHeat);
      const sr = await rolled("2d6");
      heatRolls.push(sr);
      restarts = sr.total >= need;
      startupCheck = { text: `startup roll ${sr.total} vs ${need}+: ${restarts ? 'restarts' : 'stays shut down'}` };
    }
  } else {
    if (effects.auto) shutsDown = true;
    else if (newHeat >= 14) {
      const avoid = avoidAt(newHeat);
      const sr = await rolled("2d6");
      heatRolls.push(sr);
      shutsDown = sr.total < avoid;
      shutdownCheck = { total: sr.total, avoid, shutsDown, dice: sr.dice[0]?.results?.map(x => x.result) ?? [] };
    }
  }

  // Heat is resolved: this turn's fired-weapon record is spent.
  const update = { 'system.heat.value': newHeat, 'flags.mech-foundry.fired': { key: currentTurnKey(), list: [] }, 'flags.mech-foundry.heatDone': { key: currentTurnKey() } };
  if (shutsDown) update['system.conditions.shutdown'] = true;
  if (restarts) update['system.conditions.shutdown'] = false;
  if (actor.isOwner || game.user.isGM) await writeDoc(actor, update);

  // Ammunition explosion avoid roll at 19+ (4+ / 6+ at 23 / 8+ at 28): on a
  // failure the bin with the most destructive shots explodes, the fullest of them first.
  let ammoCheck = null, ammoFrag = null;
  if (newHeat >= 19) {
    const need = newHeat >= 28 ? 8 : newHeat >= 23 ? 6 : 4;
    const bins = [];
    for (const [loc, slots] of Object.entries(sys.critSlots || {})) {
      if (locationGone(actor, loc)) continue; // ammunition lost with its location
      (slots || []).forEach((slot, index) => {
        if (slot?.type !== 'ammo' || slot.hit) return;
        const ex = ammoExplosionDamage(slot, sys.weapons || [], sys.critSlots);
        if (ex?.damage > 0) bins.push({ loc, index, perShot: ex.perShot, shots: ex.shots, name: slot.name });
      });
    }
    if (bins.length) {
      const ar = await rolled("2d6");
      heatRolls.push(ar);
      const explodes = ar.total < need;
      ammoCheck = { total: ar.total, avoid: need, explodes, dice: ar.dice[0]?.results?.map(x => x.result) ?? [] };
      if (explodes) {
        const bin = bins.sort((a, b) => b.perShot - a.perShot || b.shots - a.shots)[0];
        ammoFrag = await resolveDamageAgainst(actor, 'front', [], heatRolls, actor.name, { explode: { loc: bin.loc, index: bin.index } });
      }
    } else ammoCheck = { none: true };
  }

  // Overheating with Life Support damaged injures the warrior: 1 point at 15+,
  // 2 at 25+ — the A Time of War MechWarrior/Pilot/Crew Damage Table's bands
  // (15+ 0E/2D*, 25+ 0E/4D*), chosen over Total Warfare's 26+ by the user so the
  // hit ladder and a linked character's AToW damage always agree.
  let pilotDamage = '';
  let warriorLines = [];
  if (num(sys.systemHits?.lifeSupport) > 0 && newHeat >= 15) {
    const ev = newHeat >= 25 ? CREW_DAMAGE.overheat25 : CREW_DAMAGE.overheat15;
    const linked = sys.pilot?.actorId ? game.actors.get(sys.pilot.actorId) : null;
    const crew = foundry.utils.deepClone(actor.system.pilot || {}); // fresh: an ammo explosion may have hurt them
    warriorLines = await warriorDamage(crew, newHeat >= 25 ? 2 : 1, { linked: !!linked, rolls: heatRolls, source: 'life support' });
    await writeDoc(actor, { 'system.pilot': crew });
    if (linked) {
      pilotDamage = (await applyCrewDamage(linked, ev)) ? `${linked.name} takes ${ev.bd} damage (${ev.label})`
        : `${linked.name} takes ${ev.bd} damage (${ev.label}) — apply manually`;
    }
  }

  const lines = [
    { label: 'Start of turn', value: current },
    { label: r.move === 'jumped' ? `Jump (${r.hexes} hex)` : `Movement (${r.move})`, value: moveHeat },
    { label: 'Weapons fire', value: r.weapons },
    { label: 'Engine hits', value: r.engine },
    { label: 'Enemy weapons (flamers …)', value: num(r.external) },
    { label: 'Stealth armor', value: num(r.stealth) },
    { label: 'Taser', value: taserHeat },
    { label: `Heat sinks (${num(sys.heatSinks?.count)} ${sys.heatSinks?.type === 'double' ? 'double' : 'single'})`, value: -r.sinks },
    { label: r.cooling === water ? 'Water' : 'Other cooling', value: -num(r.cooling) }
  ].filter(l => l.value !== 0 || l.label === 'Start of turn');

  if (quiet) return { heat: newHeat, shutsDown, restarts, exploded: !!ammoCheck?.explodes };
  const hc = heatCard({ round: roundLabel(), lines, newHeat, effects, autoShutdown: effects.auto && shutsDown, shutdownCheck, startupCheck, restarts, ammoCheck, ammoFrag, pilotDamage, warriorLines }, actor.name);
  const cardContent = await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-heat.hbs", hc);
  await ChatMessage.create({
    flags: { 'mech-foundry': withSummary(endRecording(), rollSummary(hc, { ...summaryContext(), kind: 'heat', actor })) },
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: "Heat Phase",
    content: cardContent,
    rolls: heatRolls
  });
}

/**
 * Apply an already-grouped damage total to a target of any unit type, rolling
 * the appropriate hit-location / motive / critical tables. Returns a chat-card
 * fragment (without the cluster/total wrapper the caller adds). `kind`: the kind
 * of damage, for special armor (tw-armor.mjs damageKind).
 */
export async function resolveDamageAgainst(targetActor, direction, groupSizes, rolls, targetName = '', {
  noPSR = false, locationRoller = null, extraPSR = [], forceMotive = false, partialCover = false, explode = null,
  areaEffect = false, autoCrit = false, noIntercept = false, platoonHit = null,
  forceCrits = [], engineHits = 0, motiveSteps = 0, specialCrit = null, lance = null, kind = areaEffect ? 'area' : '', aim = '', hullDown = false, fixed = '', below = false,
  noShield = false, spikesOut = false, sameSpot = false, shake = null, fell = null, air = {}, jolt = false
} = {}) {
  targetActor = unitNow(targetActor);
  // A squadron of the quick air battle: Destroy Checks at the end of the phase.
  if (wingOf(targetActor)) return wingHit(targetActor, groupSizes);
  // A tele-operated missile on the space map.
  if (targetActor?.rock) return (await import("./tw-rocks.mjs")).hitRock(targetActor, groupSizes);
  if (targetActor?.missile) return (await import("./tw-missiles.mjs")).hitMissile(targetActor, groupSizes);
  // Fighters that fly as one.
  if (!air.alone && targetActor?.type === 'aerospace_fighter' && squadOf(targetActor).length) return hitSquad(targetActor, direction, groupSizes, rolls, { noPSR, kind, air });
  // Attacking a building (no unit): the building takes it all (tw-buildings.mjs).
  if (!targetActor && activeBuildingTarget()) return buildingTargetHit(groupSizes);
  const tt = targetActor?.type;
  // A unit inside a building: the building takes its share of each hit first (tw-buildings.mjs).
  if (!areaEffect && tt !== 'infantry') groupSizes = shieldGroups(targetActor, groupSizes);
  if (aim && tt === 'mech') locationRoller = aimedRoller(aim);
  // Every hit in one place (a machine gun array): a 'Mech takes them one by one, anything else as one.
  if (sameSpot && groupSizes.length > 1) {
    if (tt === 'mech') locationRoller = oneSpot(locationRoller);
    else groupSizes = [groupSizes.reduce((a, b) => a + b, 0)];
  }
  // Falling: groups of five, each on any side; there is nothing to fall from (Strategic Operations p. 20).
  if (kind !== 'fall' && fallingOf(targetActor) && !['infantry', 'battle_armor'].includes(tt)) {
    groupSizes = groupSizes.flatMap(g => [...Array(Math.floor(g / 5)).fill(5), ...(g % 5 ? [g % 5] : [])]); noPSR = true;
    const any = async () => { const r = await rolled("1d6"); rolls.push(r); return ['front', 'front', 'left', 'right', 'rear', 'rear'][r.total - 1]; };
    if (tt === 'mech') locationRoller = async () => await rollMechLocation(await any()); else direction = await any();
  }
  if (tt === 'protomech') return await resolveProtoDamage(targetActor, groupSizes, rolls, { pierce: specialCrit && !specialCrit.always ? num(specialCrit.mod) : null });
  if (tt === 'battle_armor') return await resolveBattleArmorDamage(targetActor, groupSizes, rolls, { areaEffect, kind, pierce: specialCrit === TANDEM });
  // Conventional infantry: troopers eliminated per the Non-Infantry Weapon Damage table
  // (callers that know the weapon pass `platoonHit`; otherwise direct fire / physical).
  if (tt === 'infantry') {
    const dv = groupSizes.reduce((a, b) => a + b, 0);
    return await resolvePlatoonHit(targetActor, areaEffect ? { dv, cls: 'ae' } : (platoonHit ?? { dv, cls: 'direct' }), rolls);
  }
  if (tt === 'mech') {
    const groups = [];
    const critChecks = [];
    const setOff = []; // locations whose reactive armor exploded
    const critSlots = foundry.utils.deepClone(targetActor.system.critSlots || {});
    const systemHits = foundry.utils.deepClone(targetActor.system.systemHits || {});
    const heatSinks = foundry.utils.deepClone(targetActor.system.heatSinks || { count: 0, type: 'single' });
    const weapons = foundry.utils.deepClone(targetActor.system.weapons || []);
    const crew = foundry.utils.deepClone(targetActor.system.pilot || {});
    // All damage for this attack accumulates here and is saved in one write.
    const dmgState = {
      armor: foundry.utils.deepClone(targetActor.system.armor || {}),
      structure: foundry.utils.deepClone(targetActor.system.structure || {}),
      kind: structureKind(targetActor.system)
    };
    const frame = structureCrit(dmgState.kind);
    const shields = foundry.utils.deepClone(targetActor.system.shields ?? {}), raised = raisedShield(targetActor);
    let shieldHit = false, spiked = 0;
    const state = {
      destroyed: false, pilotUnconscious: false, engineExploded: false,
      ice: /\bice\b|internal combustion|fuel[\s-]?cell/i.test(targetActor.system.engineType || ''),
      critSlots, heavyGyro: /heavy[\s-]*duty/i.test(targetActor.system.gyroType ?? '')
    };
    // With its cockpit in the torso, the head is just another place to be hit.
    const torsoPit = /torso/i.test(targetActor.system.cockpitType ?? '');
    const structureBefore = foundry.utils.deepClone(targetActor.system.structure || {});
    const armorBefore = foundry.utils.deepClone(targetActor.system.armor || {});
    const deathNotes = [];
    const newCrits = [];   // actuator crits this attack (leg ones trigger PSRs)
    let headHits = 0;      // every hit on the head injures the warrior
    const explosions = []; // struck ammunition bins, exploded after the crits: { loc, slot }
    const explosionLines = [], warriorLines = [];
    let explosionCount = 0;
    // What counts for the 20-point Piloting roll: armor and structure marked off (p. 111).
    let marked = 0;
    const pips = () => [dmgState.armor, dmgState.structure].reduce((t, o) => t + Object.values(o).reduce((n, x) => n + num(x?.value), 0), 0);
    const marking = (fn) => { const was = pips(), out = fn(); marked += was - pips(); return out; };
    const ensureSlots = (loc) => {
      if (!Array.isArray(critSlots[loc]) || critSlots[loc].length === 0) critSlots[loc] = standardMechSlots()[loc];
      return critSlots[loc];
    };

    // Slots a critical hit can't strike: empty ones, armor and structure, CASE, TSM.
    const inert = (x) => !x || x.type === 'empty' || x.type === 'case' || (x.type === 'equipment' && /\bCASE\b|TSM|triple[\s-]?strength/i.test(x.name ?? ''));
    const phase = currentPhaseKey(), struck = new Set();
    // Criticals on a place that had nothing left to hit when the phase began go on inward (p. 95).
    const critPlace = (l) => {
      const had = (k) => ensureSlots(k).some(x => !inert(x) && (!x.hit || struck.has(x) || (phase && x.hitKey === phase)));
      while (!had(l) && MECH_TRANSFER[l] && l !== 'head') l = MECH_TRANSFER[l];
      return l;
    };
    const explosive = (x) => x?.type === 'ammo' || ((x?.type === 'weapon' || isCapacitor(x)) && gunExplosion(x) > 0);
    // A charged capacitor and its PPC: what they fill, and what goes up with either (p. 188).
    const gear = { critSlots, weapons }, charged = (g) => capacitor({ type: 'mech', system: { ...gear, structure: dmgState.structure } }, g)?.state === 'charged';
    const capSlots = (g) => [...Object.values(critSlots).flat().filter(x => x?.type === 'weapon' && (x.weaponId ? x.weaponId === g.id : x.name === g.name)), capacitorSlot(gear, g)];
    const gunOf = (slot) => isCapacitor(slot) ? weapons.find(w => capacitorSlot(gear, w) === slot) ?? null : weapons.find(w => slot.weaponId ? w.id === slot.weaponId : slot.name && w.name === slot.name && !w.destroyed) ?? null;
    const gunExplosion = (slot) => { const g = gunOf(slot); if (g && charged(g)) return 2 * capSlots(g).length; return !isCapacitor(slot) && g && !g.destroyed ? weaponExplosion(g, Object.values(critSlots).flat().filter(x => x?.type === 'weapon' && (x.weaponId ? x.weaponId === g.id : x.name === g.name)).length) : 0; };
    // A critical on a reactive armor slot can set the location's armor off.
    const SET_OFF = 'REACTIVE ARMOR EXPLODES: all armor there is gone, 1 internal damage';
    const setsOff = async (l, slot) => {
      if (slot?.type !== 'empty' || !/reactive/i.test(slot.name || '') || armorAt('mech', targetActor.system, l) !== 'reactive' || num(dmgState.armor[l]?.value) <= 0) return false;
      const xr = await rolled("2d6");
      rolls.push(xr);
      if (xr.total > 2) return false;
      marking(() => {
        dmgState.armor[l].value = 0;
        if (dmgState.armor[REAR_ARMOR_KEY[l]]) dmgState.armor[REAR_ARMOR_KEY[l]].value = 0;
        if (dmgState.structure[l]) hurtStructure(dmgState.structure[l], 1, dmgState.kind);
      });
      setOff.push(l);
      return true;
    };
    /** One critical hit on a location: rolls until it finds something that can be hit; null when nothing is left. */
    const strikeSlot = async (l) => {
      const slots = ensureSlots(l);
      for (let tries = 0; tries < 40 && slots.some(x => !inert(x) && !x.hit); tries++) {
        const idx = await rollCritSlotIndex(slots.length, rolls), slot = slots[idx - 1];
        if (await setsOff(l, slot)) return { index: idx, text: SET_OFF };
        if (!inert(slot) && !slot.hit) return { index: idx, slot };
      }
      return null;
    };

    // Determining Critical Hits for each location whose structure was struck.
    // `forced`: { count, text } — critical hits without the Determining roll.
    // `mod`: a modifier on the Determining roll (armor-piercing ammunition, special armor) and its `why`.
    // `only`: a location just destroyed, where only what explodes still matters.
    const tracker = armorTracker('mech', targetActor.system, kind);
    const critCheck = async (checkLocs, always = false, forced = null, mod = 0, why = '', { only = false } = {}) => {
      for (const from of checkLocs) {
        const cl = only ? from : critPlace(from);
        const cc = forced ? { count: forced.count, total: '—', text: forced.text, blowOff: false } : await rollDeterminingCrit(cl, mod + num(frame?.value), { industrial: dmgState.kind === 'industrial' });
        if (mod || why) cc.text = `${cc.text} (${why || 'modified'} ${mod > 0 ? '+' : ''}${mod})`;
        if (frame && !forced) cc.text = `${cc.text} (${frame.label} ${frame.value > 0 ? '+' : ''}${frame.value})`;
        if (cl !== from) cc.text = `${cc.text} (nothing left to hit in the ${MECH_LOC_LABEL[from]})`;
        if (!forced) rolls.push(cc.roll);
        if (cc.blowOff) {
          if (only) continue; // gone already, and it takes its ammunition along
          const head = blowOffLocationState(dmgState, cl);
          critChecks.push({ locLabel: MECH_LOC_LABEL[cl] || cl, total: cc.total, text: head ? `Head Blown Off${torsoPit ? '' : ` — ${killWarrior(crew, state, 'Head blown off')}`}` : cc.text, slots: [] });
          continue;
        }
        if (cc.count > 0) {
          const slotResults = [];
          // Nothing but reactive armor there: it gets one roll before the criticals go on inward.
          const plate = cl === from ? null : ensureSlots(from).find(x => /reactive/i.test(x?.name ?? ''));
          if (plate && await setsOff(from, plate)) { critChecks.push({ locLabel: MECH_LOC_LABEL[from], total: cc.total, text: cc.text, slots: [{ index: '—', text: SET_OFF }] }); continue; }
          for (let i = 0; i < cc.count; i++) {
            const at = await strikeSlot(cl), idx = at?.index ?? '—', slot = at?.slot;
            if (!at) { slotResults.push({ index: idx, text: 'nothing left there to hit' }); break; }
            if (!slot) { slotResults.push(at); continue; }
            if (only && !explosive(slot)) { slotResults.push({ index: idx, text: `${slot.name || slot.type} (lost with the location)` }); slot.hit = true; continue; }
            const blast = slot.type === 'weapon' || isCapacitor(slot) ? gunExplosion(slot) : 0, gun = blast ? gunOf(slot) : null, loaded = !!gun && charged(gun);
            slot.hit = true;
            struck.add(slot);
            if (phase) slot.hitKey = phase;
            if (slot.type === 'actuator') newCrits.push({ loc: cl, name: slot.name });
            if (slot.type === 'ammo') explosions.push({ loc: cl, slot });
            // A working Gauss rifle blows up when it is hit.
            if (loaded) {
              // … and so does a charged capacitor, with its PPC.
              explosions.push({ loc: cl, name: `${gun.name} with its charged capacitor`, damage: blast });
              for (const x of capSlots(gun)) x.hit = true;
              Object.assign(gun, { destroyed: true, capCharge: '' });
              slotResults.push({ index: idx, text: `${slot.name} — the charged capacitor blows up` });
              continue;
            }
            if (gun) explosions.push({ loc: cl, name: gun.name, damage: blast });
            // A multi-slot heat sink is destroyed by its first hit; more hits do nothing.
            if (slot.type === 'heatSink' && slot.name && ensureSlots(cl).some(o => o !== slot && o.hit && o.type === 'heatSink' && o.name === slot.name)) {
              slotResults.push({ index: idx, text: `${slot.name} (already destroyed)` });
              continue;
            }
            let text = applyMechCritSlotEffect(slot, systemHits, heatSinks, weapons, crew, state);
            // ICE / fuel cell engine hit: 2D6 (+3 second hit, +6 third) — 10+ explodes.
            if (state.iceCheck) {
              state.iceCheck = false;
              const n = num(systemHits.engine);
              const er = await rolled("2d6");
              rolls.push(er);
              const total = er.total + (n === 2 ? 3 : n >= 3 ? 6 : 0);
              if (total >= 10) { state.destroyed = state.engineExploded = true; text += ` — rolled ${total}: ENGINE EXPLODES, unit destroyed`; }
              else text += ` — rolled ${total}: no explosion`;
            }
            slotResults.push({ index: idx, text });
          }
          critChecks.push({ locLabel: MECH_LOC_LABEL[cl] || cl, total: cc.total, text: cc.text, slots: slotResults });
        } else if (always) critChecks.push({ locLabel: MECH_LOC_LABEL[cl] || cl, total: cc.total, text: cc.text, slots: [] });
      }
      // The internal damage of a reactive armor explosion can cause criticals of its own.
      while (setOff.length) await critCheck(new Set([setOff.pop()]));
    };
    // Structure struck: a location that still stands rolls for criticals, a destroyed one only for what may explode in it.
    const structureCrits = async (locs, modAt = () => 0, why = '') => {
      for (const l of new Set(locs)) {
        if (num(dmgState.structure[l]?.value) > 0) await critCheck(new Set([l]), false, null, modAt(l), modAt(l) ? why : '');
        else if (ensureSlots(l).some(x => !x?.hit && explosive(x))) await critCheck(new Set([l]), false, null, modAt(l), modAt(l) ? why : '', { only: true });
      }
    };

    // Locations destroyed by this attack: a side torso takes its arm with it, and
    // everything in a destroyed location is lost at once, so later hits and
    // explosions can't find it working. Locations gone before the attack only
    // get their slots marked (their losses were counted at the time).
    const gone = (k) => num(dmgState.structure[k]?.max) > 0 && num(dmgState.structure[k]?.value) <= 0;
    const lostLocs = new Set(Object.keys(MECH_LOC_LABEL).filter(gone));
    for (const k of lostLocs) for (const slot of critSlots[k] || []) if (slot && slot.type !== 'empty') slot.hit = true;
    const loseLocations = () => {
      for (const [torso, arm] of [['lt', 'la'], ['rt', 'ra']]) {
        if (!gone(torso) || lostLocs.has(torso) || num(dmgState.structure[arm]?.value) <= 0) continue;
        blowOffLocationState(dmgState, arm);
        deathNotes.push(`${MECH_LOC_LABEL[arm]} lost with the ${MECH_LOC_LABEL[torso]}`);
      }
      for (const k of Object.keys(MECH_LOC_LABEL)) {
        if (!gone(k) || lostLocs.has(k)) continue;
        lostLocs.add(k);
        // Head or center torso gone: the 'Mech is destroyed, and with the head its warrior.
        if ((k === 'head' && !torsoPit) || k === 'ct') state.destroyed = true;
        if (k === 'head' && !torsoPit && !state.warriorOut) warriorLines.push(killWarrior(crew, state, 'Head destroyed'));
        const { lost, engine } = destroyLocationContents(k, { critSlots, systemHits, heatSinks, weapons });
        if (lost.length) deathNotes.push(`Lost with the ${MECH_LOC_LABEL[k]}: ${lost.join(', ')}`);
        if (engine) {
          const dead = systemHits.engine >= 3;
          if (dead) state.destroyed = true;
          deathNotes.push(`${MECH_LOC_LABEL[k]} engine slots lost (${engine}) — engine hits ${systemHits.engine}${dead ? ': DESTROYED' : ''}`);
        }
      }
    };
    // Under water (tw-water.mjs): a damaged location may be breached, and one without armor floods.
    const wet = new Set(wetLocations(targetActor)), breached = new Set(targetActor.flags?.['mech-foundry']?.breached ?? []), breachedBefore = breached.size;
    const breach = (l, why) => {
      if (breached.has(l) || gone(l)) return;
      breached.add(l);
      const where = MECH_LOC_LABEL[l];
      deathNotes.push(`HULL BREACH — ${where} floods (${why})`);
      if (LEGS.includes(l)) { dmgState.structure[l].value = 0; return; } // counts as destroyed
      const { lost, engine } = destroyLocationContents(l, { critSlots, systemHits, heatSinks, weapons });
      if (lost.length) deathNotes.push(`Out of action with the ${where}: ${lost.join(', ')}`);
      if (l === 'ct') { systemHits.engine = 3; state.destroyed = state.flooded = true; deathNotes.push("The reactor is flooded: 'MECH DESTROYED"); }
      else if (engine) { deathNotes.push(`${where} engine slots flooded (${engine}) — engine hits ${systemHits.engine}`); if (systemHits.engine >= 3) state.destroyed = state.flooded = true; }
      if (l === 'head') warriorLines.push(killWarrior(crew, state, 'Cockpit flooded'));
      if (l === 'lt') breach('la', 'with its torso');
      if (l === 'rt') breach('ra', 'with its torso');
    };
    const checkBreach = async (l) => {
      if (!wet.has(l) || breached.has(l) || gone(l)) return;
      if (unarmored(dmgState.armor, l)) { breach(l, 'no armor left'); return; }
      const seal = (critSlots[l] || []).find(x => x && !x.hit && /harjel/i.test(x.name ?? '')), better = /harjel\s*(ii|2|3)/i.test(seal?.name ?? '');
      if (seal && !better) return;
      const r = await rolled("2d6"), need = better ? 2 : 4;
      rolls.push(r);
      if (r.total <= need) breach(l, `${r.total}, ${need} or less`);
    };
    // A hit on a location already destroyed goes to the next one in, critical chance included.
    const liveLoc = (k) => { while (gone(k) && MECH_TRANSFER[k]) k = MECH_TRANSFER[k]; return k; };

    // Swarming infantry and riding mechanized battle armor may take hits first.
    const icache = interceptCache(targetActor);
    const infantryLines = [];
    let firstLoc = null;
    for (const g of groupSizes) {
      const locRoll = locationRoller ? await locationRoller(direction, { covered: partialCover }) : await rollMechLocation(direction);
      if (locRoll.aimRoll) rolls.push(locRoll.aimRoll);
      if (locRoll.roll) rolls.push(locRoll.roll);
      const hitLoc = liveLoc(locRoll.loc);
      firstLoc ??= hitLoc;
      // Partial cover: leg hits strike the cover instead.
      if (partialCover && (locRoll.loc === 'll' || locRoll.loc === 'rl')) {
        groups.push({ damage: g, locLabel: `${locRoll.label} — hits the cover`, locDice: locRoll.dice, crit: false, events: [], covered: true });
        continue;
      }
      let amount = g;
      if (!noIntercept && (icache.riders.length || icache.swarmers.length)) {
        const ic = await interceptAt(targetActor, { loc: locRoll.loc, rear: locRoll.rear }, g, rolls, icache);
        infantryLines.push(...ic.lines);
        amount = ic.remaining;
      }
      // Water takes half the force out of a physical attack.
      if (kind === 'physical' && wet.has(hitLoc) && amount > 0) { const half = Math.floor(amount / 2); amount = half; infantryLines.push(`${MECH_LOC_LABEL[hitLoc]} is under water: half damage (${half})`); }
      // A shield takes its share (pp. 195–196): never from behind, nor of a mine.
      let screened = null;
      if (amount > 0 && !noShield && direction !== 'rear' && !locRoll.rear) for (const arm of ['la', 'ra']) {
        if (screened || gone(arm) || !shielded(arm, raised === arm).includes(hitLoc)) continue;
        const sh = shieldState(ensureSlots(arm), shields[arm]);
        if (!sh?.works) continue;
        const off = Math.min(sh.da, amount), rec = shields[arm] = { used: num(shields[arm]?.used) + 1, floating: num(shields[arm]?.floating) };
        // A floating critical strikes the shield.
        if (locRoll.crit) rec.floating++;
        amount -= off;
        shieldHit = true;
        const now = shieldState(ensureSlots(arm), rec);
        screened = `The ${sh.size} shield takes ${off}${locRoll.crit ? ' and the critical' : ''}${now.works ? ` (${now.da} a hit, ${now.dc} left)` : ' and is finished'}`;
      }
      // Spikes blunt a blow, and tell on whatever struck it (p. 196).
      let spikeNote = '';
      if (amount > 0 && kind === 'physical' && !gone(hitLoc) && spikesIn(ensureSlots(hitLoc)).length) {
        spiked++;
        spikeNote = `Spikes: ${amount} − 4`;
        amount = Math.max(1, amount - 4);
        spikeNote += ` = ${amount}`;
        if (spikesOut) {
          const sr = await rolled("1d6");
          rolls.push(sr);
          if (sr.total === 1) { spikesIn(ensureSlots(hitLoc))[0].hit = true; spikeNote += '; they break off (1)'; }
        }
      }
      if (amount <= 0) {
        groups.push({ damage: g, locLabel: locRoll.label + (locRoll.rear ? ' (rear)' : ''), locDice: locRoll.dice, crit: false, events: screened ? [screened] : g > 0 ? ['absorbed by the infantry on it'] : [] });
        continue;
      }
      const faceOf = () => num(dmgState.armor[(locRoll.rear && hitLoc === locRoll.loc && REAR_ARMOR_KEY[hitLoc]) || hitLoc]?.value);
      const armorHad = faceOf();
      tracker.start();
      const dmg = marking(() => applyMechDamageToState(dmgState, locRoll.loc, amount, { rear: locRoll.rear, tracker }));
      const notes = [screened, spikeNote, ...tracker.notes()].filter(Boolean);
      if (locRoll.note) infantryLines.push(locRoll.note);
      // An attack the armor reduced to nothing does nothing at all.
      const nothing = tracker.stopped;
      if (locRoll.loc === 'head' && !nothing && !torsoPit) headHits++;
      groups.push({
        damage: amount, locLabel: locRoll.label + (locRoll.rear ? ' (rear)' : ''),
        locDice: locRoll.dice, crit: locRoll.crit && !nothing, notes,
        events: dmg.events, destroyed: dmg.destroyed, overflow: dmg.overflow
      });
      const checkLocs = new Set(dmg.structureHits);
      // A "2" on the table comes on top of whatever the damage itself causes (p. 91).
      const onTable = locRoll.crit && !nothing && !screened && !gone(hitLoc);
      await structureCrits(checkLocs);
      if (onTable) {
        const m = tableCritMod('mech', targetActor.system, hitLoc, armorHad, faceOf());
        if (m?.blocked) notes.push(`No through-armor critical: ${m.label}`);
        else await critCheck(new Set([hitLoc]), !!m, null, num(m?.value), m?.label);
      }
      if (!checkLocs.size && !nothing && !dmg.destroyed) {
        // Armor-piercing: a hit the armor stopped still rolls for a critical hit, at a penalty.
        const pierce = screened ? null : specialCrit, m = pierce ? piercingMod('mech', targetActor.system, hitLoc, faceOf()) : null;
        if (m?.blocked) notes.push(`No armor-piercing critical: ${m.label}`);
        else if (pierce) await critCheck(new Set([hitLoc]), true, null, num(specialCrit.mod) + num(m?.value), [specialCrit.label ?? 'modified', m?.label].filter(Boolean).join(', '));
        // Commercial armor: a hit above its Barrier Armor Rating.
        else if (!onTable && armorHad > 0 && amount > barrier('mech', targetActor.system, hitLoc)) await critCheck(new Set([hitLoc]), true, null, 0, `more than BAR ${barrier('mech', targetActor.system, hitLoc)}`);
      }
      // A lance the armor stopped may still get through it (p. 194).
      if (lance && !screened && g === groupSizes[0] && groups.length === 1 && !checkLocs.size && !nothing && faceOf() > 0) {
        if (armorAt('mech', targetActor.system, hitLoc) === 'ablative') notes.push('No armor-piercing: ablative armor');
        else for (let i = 0; i < lance.checks && !gone(hitLoc); i++) {
          const lr = await rolled("2d6");
          rolls.push(lr);
          infantryLines.push(`Lance: ${lr.total}, ${lr.total >= lance.need ? 'it pierces the armor for 1 internal damage' : 'it doesn\'t get through'} (needs ${lance.need}+)`);
          if (lr.total < lance.need) continue;
          marking(() => hurtStructure(dmgState.structure[hitLoc], 1, dmgState.kind));
          await structureCrits([hitLoc]);
        }
      }
      loseLocations();
      if (wet.size && !nothing) { for (const l of new Set([hitLoc, ...dmg.structureHits])) await checkBreach(l); loseLocations(); }
    }
    // Whatever has no armor left floods, damaged just now or not.
    for (const l of wet) if (unarmored(dmgState.armor, l)) breach(l, 'no armor left');
    loseLocations();
    // Leg / swarm attacks: one automatic Determining Critical Hits roll on the
    // struck location, on top of any the damage itself caused.
    if (autoCrit && firstLoc && !gone(firstLoc)) {
      const hard = armorAt('mech', targetActor.system, firstLoc) === 'hardened';
      await critCheck(new Set([firstLoc]), true, null, hard ? -2 : 0, hard ? 'hardened armor' : '');
    }
    // An IndustrialMech shaken by a fall or a blow this turn (tw-industrial.mjs).
    if (shake) {
      const at = await rollMechLocation('front');
      rolls.push(at.roll);
      await critCheck(new Set([liveLoc(at.loc)]), true, null, num(shake.mod), num(shake.mod) ? 'levels fallen' : '');
    }
    // Forced critical hits (a MASC failure: one on each leg) and engine hits (a supercharger failure).
    for (const fc of forceCrits) if (!locationGone(targetActor, fc.loc)) await critCheck(new Set([fc.loc]), true, { count: fc.count ?? 1, text: fc.text ?? 'Critical hit' });
    if (num(engineHits) > 0) {
      const slotResults = [];
      for (let i = 0; i < num(engineHits); i++) {
        const loc = ['ct', 'lt', 'rt'].find(l => ensureSlots(l).some(x => x.type === 'engine' && !x.hit));
        const slot = loc ? ensureSlots(loc).find(x => x.type === 'engine' && !x.hit) : null;
        if (slot) slot.hit = true;
        slotResults.push({ index: '—', text: applyMechCritSlotEffect(slot ?? { type: 'engine' }, systemHits, heatSinks, weapons, crew, state) });
      }
      critChecks.push({ locLabel: MECH_LOC_LABEL.ct || 'Center Torso', total: '—', text: `${engineHits} engine hit${engineHits === 1 ? '' : 's'}`, slots: slotResults });
    }

    // A heat-induced explosion names its bin up front.
    if (explode) {
      const slot = ensureSlots(explode.loc)[explode.index];
      if (slot && !slot.hit) { slot.hit = true; explosions.push({ loc: explode.loc, slot }); }
    }

    // Ammunition explosions: the bin's shots × damage per shot into the location (explosionToState).
    // Their structure damage can cause further criticals (and further explosions).
    let guard = 0;
    while (explosions.length && guard++ < 20) {
      const { loc, slot, name, damage: blast } = explosions.shift();
      const ex = blast ? { damage: blast } : ammoExplosionDamage(slot, weapons, critSlots);
      const where = MECH_LOC_LABEL[loc] || loc;
      if (!ex) { explosionLines.push(`${slot.name || 'Ammunition'} (${where}): not linked to a weapon — resolve the explosion manually`); continue; }
      if (ex.inert) { explosionLines.push(`${slot.name || 'Ammunition'} (${where}): this ammunition doesn't explode`); continue; }
      if (ex.damage <= 0) { explosionLines.push(`${slot.name || 'Ammunition'} (${where}): bin empty — no explosion`); continue; }
      if (!blast) ex.weapon[ex.field] = Math.max(0, num(ex.weapon[ex.field]) - ex.shots);
      explosionCount++;
      const caseAt = (l) => locationHasCase({ critSlots, caseLocations: targetActor.system.caseLocations }, l) ? (critSlots[l] ?? []).some(x => x?.type === 'case' && /ii/i.test(x.name ?? '')) ? 2 : 1 : 0;
      const res = marking(() => explosionToState(dmgState, loc, ex.damage, caseAt));
      explosionLines.push(blast ? `WEAPON EXPLOSION — ${name} (${where}): ${blast} internal damage` : `AMMUNITION EXPLOSION — ${slot.name || ex.weapon.ammoType} (${where}): ${ex.shots} shot${ex.shots === 1 ? '' : 's'} × ${ex.perShot} = ${ex.damage}${ex.damage > 20 ? ', 20 at most' : ''} internal damage`);
      for (const ev of res.events) explosionLines.push(ev);
      if (res.destroyed) {
        state.destroyed = true;
        explosionLines.push(killWarrior(crew, state, 'Center torso destroyed by the explosion'));
      }
      await structureCrits(res.structureHits, (l) => caseAt(l) === 2 ? -1 : 0, 'CASE II');
      loseLocations();
    }
    loseLocations();
    // House rule: a reactor failing under this attack (third engine hit, or an engine explosion) takes the warrior with it.
    if (!state.warriorOut && !state.flooded && (state.engineExploded || (num(systemHits.engine) >= 3 && num(targetActor.system.systemHits?.engine) < 3))) {
      warriorLines.push(killWarrior(crew, state, 'Reactor failure'));
    }

    // Warrior damage: 1 per head hit and 1 per explosion. A linked
    // pilot takes the matching A Time of War damage after the save.
    const linkedPilot = crew.actorId ? game.actors.get(crew.actorId) : null;
    const crewEvents = [], later = rollsLater();
    if (headHits) warriorLines.push(...await warriorDamage(crew, headHits, { linked: !!linkedPilot, rolls, source: headHits > 1 ? `${headHits} head hits` : 'head hit', later }));
    if (explosionCount) warriorLines.push(...await warriorDamage(crew, explosionCount, { linked: !!linkedPilot, rolls, source: 'explosion', later }));
    if (linkedPilot) crewEvents.push(...Array(headHits).fill(CREW_DAMAGE.pilotHit), ...Array(explosionCount).fill(CREW_DAMAGE.ammoExplosion));

    // Piloting Skill Rolls this damage forces (queued on the target, rolled from its sheet).
    let psr = { updates: {}, reasons: [] };
    if (!noPSR && !state.destroyed && !gone('ct') && !gone('head')) {
      psr = damagePSRUpdate(targetActor, { structure: dmgState.structure, systemHits }, newCrits, marked, extraPSR);
    }

    // Mechanized troopers riding on a torso location destroyed now die with it; if
    // the 'Mech is destroyed, riders roll to survive and swarmers drop off.
    if (icache.riders.length || icache.swarmers.length) {
      killRidersOn(['ct', 'lt', 'rt'].filter(k => gone(k) && num(structureBefore[k]?.value) > 0), icache, infantryLines);
      if (state.destroyed || gone('ct') || gone('head') || num(systemHits.engine) >= 3) await carrierDestroyed(targetActor, icache, rolls, infantryLines);
    }
    await flushIntercepts(icache, infantryLines);
    const applied = await writeUnit(targetActor, {
      'system.armor': dmgState.armor, 'system.structure': dmgState.structure,
      'system.critSlots': critSlots, 'system.systemHits': systemHits,
      'system.heatSinks': heatSinks, 'system.weapons': weapons, 'system.pilot': crew,
      ...(shieldHit ? { 'system.shields': shields } : {}),
      ...(dmgState.kind === 'industrial' && currentTurnKey() && (fell !== null || (kind === 'physical' && !noIntercept && groups.some(g => g.damage > 0)))
        ? { 'flags.mech-foundry.shaken': { key: currentTurnKey(), levels: Math.max(num(fell), targetActor.flags?.['mech-foundry']?.shaken?.key === currentTurnKey() ? num(targetActor.flags['mech-foundry'].shaken.levels) : 0) } } : {}),
      ...(breached.size > breachedBefore ? { 'flags.mech-foundry.breached': [...breached] } : {}),
      ...psr.updates
    });
    if (applied && linkedPilot) for (const ev of crewEvents) await applyCrewDamage(linkedPilot, ev);
    // Cockpit crit: knock a linked pilot unconscious (same pattern the system
    // uses when fatigue drops a character).
    let pilotNote = '';
    if (state.pilotUnconscious) {
      const linked = game.actors.get(crew.actorId);
      if (linked && await writeDoc(linked, { 'system.unconscious': true })) {
        ui.notifications.warn(`${linked.name} has fallen unconscious!`);
        pilotNote = `${linked.name} is unconscious`;
      } else if (linked) {
        pilotNote = `${linked.name} is unconscious — couldn't update them, mark manually`;
      }
    }
    return {
      isMech: true, groups, critChecks, spiked, destroyedByCrit: state.destroyed, ammoExplosion: explosionCount > 0,
      explosionLines: [...explosionLines, ...deathNotes], pilotNote,
      warriorLines, psrReasons: psr.reasons.map(r => r.label), infantryLines,
      locChanges: mechLocChanges(armorBefore, structureBefore, dmgState), armorTotals: tracker.totals(),
      applied, hasTarget: true, targetId: targetActor.uuid, targetName: targetActor.name
    };
  } else if (tt === 'ground_vehicle') {
    return await resolveVehicleAttack(targetActor, direction, groupSizes, rolls, { forceMotive, noIntercept, motiveSteps, specialCrit, kind, aim, hullDown, fixed, below, jolt });
  } else if (tt === 'aerospace_fighter' || tt === 'small_craft' || isShip(targetActor)) {
    // On a fuel line a hit may strike another of them (tw-refuel.mjs).
    const other = air.by && !air.crush && game.combat?.flags?.['mech-foundry']?.air?.on ? await (await import("./tw-refuel.mjs")).strayShot(targetActor, rolls) : null;
    const out = await resolveAeroAttack(other ?? targetActor, direction, groupSizes, rolls, { kind, ...air });
    if (other) out.warriorLines.unshift(`On a 6 the shot strikes ${other.name} instead of ${targetActor.name}: they are on a fuel line.`);
    return out;
  }
  return {
    isMech: false, groups: groupSizes.map(g => ({ damage: g })),
    applied: false, hasTarget: !!targetActor, targetId: targetActor?.uuid, targetName: targetActor?.name || targetName
  };
}

/* ------------------------------------------------------------------ */
/*  Weapon fire: to-hit preview, the fire dialog, and resolving shots   */
/* ------------------------------------------------------------------ */

const TWO_D6_WAYS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };

/** Chance (whole percent) of rolling tn or better on 2D6. */
export function hitChance(tn) {
  if (tn <= 2) return 100;
  if (tn > 12) return 0;
  let ways = 0;
  for (let t = tn; t <= 12; t++) ways += TWO_D6_WAYS[t];
  return Math.round((ways / 36) * 100);
}

/** Modifiers that belong to one weapon rather than the whole attack. */
const WEAPON_SPECIFIC = ['actuators', 'aes', 'stabilizer', 'weaponMod'];

/**
 * A prone 'Mech props itself up on one arm to fire (core rulebook p. 67): it
 * needs one, and neither that arm's weapons nor its legs' can fire. `others`: ids of the weapons
 * it fires, or fired, this turn. The reason a weapon can't join them, or null.
 */
export function proneBlock(actor, weapon, others = []) {
  if (actor?.type !== 'mech' || !actor.system?.conditions?.prone) return null;
  const loc = mechWeaponLocation(weapon), breached = actor.flags?.['mech-foundry']?.breached ?? [];
  const arms = ['la', 'ra'].filter(a => !locationGone(actor, a) && !breached.includes(a));
  if (!arms.length) return `${actor.name} is prone without an arm to prop itself up on: it can't fire.`;
  if (['ll', 'rl'].includes(loc)) return `${actor.name} is prone: its leg weapons can't fire.`;
  if (!['la', 'ra'].includes(loc)) return null;
  const prop = arms.filter(a => a !== loc && !(actor.system.weapons ?? []).some(w => others.includes(w.id) && mechWeaponLocation(w) === a));
  return prop.length ? null : `${actor.name} is prone and props itself up on ${arms.length > 1 ? 'one arm: only the weapons of the other can fire' : 'its only arm'}.`;
}

/** Why a weapon can't fire right now, or null. */
export function weaponBlock(actor, weapon) { return blockOf(actor, weapon); }
function blockOf(actor, weapon) {
  const wName = weapon?.name || 'Weapon';
  if (actor?.system?.conditions?.shutdown) return `${actor.name} is shut down and can't fire.`;
  if (actor?.type === 'mech' && num(actor.system?.systemHits?.sensors) >= 2) return `${actor.name}'s sensors are destroyed: it can't fire weapons.`;
  if (isIndustrial(actor) && num(actor.system.systemHits?.sensors) >= 1) return `${actor.name}'s sensors are out: an IndustrialMech has no others to fire by.`;
  if (weapon?.destroyed) return `${wName} is destroyed and can't fire.`;
  if (behindShield(actor, weapon)) return `${wName} is behind the raised shield this phase.`;
  if (capacitor(actor, weapon)?.state === 'charging') return `${wName} is charging its capacitor this turn.`;
  if (isArray(weapon) && !arrayReady(actor, weapon, currentTurnKey() ? firedThisTurn(actor) : {}).length) return arrayGuns(actor, weapon).length ? `None of the machine guns in ${wName} can fire.` : `${wName} has no machine guns of its kind in its location.`;
  const aeroWhy = aeroFireBlock(actor);
  if (aeroWhy) return aeroWhy;
  if (currentTurnKey() && actor?.flags?.['mech-foundry']?.crashed?.key === currentTurnKey()) return `${actor.name} crashed this turn and can't attack.`;
  if (currentTurnKey() && actor?.flags?.['mech-foundry']?.clearing?.key === currentTurnKey()) return `${actor.name}'s crew is clearing a jam / malfunction this turn: no weapon attacks.`;
  if (actor?.type === 'ground_vehicle') {
    const c = actor.system?.conditions || {}, crits = actor.system?.crits || {};
    if (c.crewKilled) return `${actor.name}'s crew is dead.`;
    if (crewStunnedNow(actor)) return `${actor.name}'s crew is stunned this turn.`;
    if (num(crits.sensorHits) >= 4) return `${actor.name}'s sensors are destroyed: it can't fire weapons.`;
    if (weapon?.malfunction) return `${wName} has malfunctioned — clear it first (a Weapon Attack Phase).`;
    if (crits.engineHit && !usesAmmo(weapon)) return `Engine hit: ${wName} (direct-fire energy) no longer works.`;
  }
  if (actor?.type === 'mech') {
    const loc = mechWeaponLocation(weapon);
    if (loc && locationGone(actor, loc)) return `${wName}'s location (${MECH_LOC_LABEL[loc]}) is destroyed.`;
    if (loc && riderLocations(actor).has(loc)) return `A battle armor trooper is riding on the ${MECH_LOC_LABEL[loc]}: ${wName} can't fire.`;
    const down = proneBlock(actor, weapon, currentTurnKey() ? Object.keys(firedThisTurn(actor)) : []);
    if (down) return down;
  }
  if (actor?.type === 'ground_vehicle') {
    const side = vehicleWeaponLocation(weapon);
    if (side && side !== 'turret' && riderLocations(actor).has(side)) return `A battle armor trooper is riding on that side: ${wName} can't fire.`;
  }
  if (isProto(actor)) {
    const why = protoWeaponBlock(actor, weapon, Object.keys(firedThisTurn(actor)));
    if (why) return why;
  }
  if (justDropped(actor)) return `${actor.name} has only just come down and can't attack this turn.`;
  if (isInfantry(actor) && attachment(actor)?.mode === 'inside') return `${untargetableReason(actor)} Troops inside can't fire.`;
  if (isInfantry(actor) && currentTurnKey() && actor.flags?.['mech-foundry']?.dismounted?.key === currentTurnKey()) return `${actor.name} came off its carrier this turn and can't attack.`;
  if (isInfantry(actor) && currentTurnKey() && actor.flags?.['mech-foundry']?.antiMech?.key === currentTurnKey()) {
    return `${actor.name} made an anti-'Mech attack this turn instead of weapon attacks.`;
  }
  if (actor?.type === 'infantry') {
    if (liveTroopers(actor) <= 0) return `${actor.name} has no troopers left.`;
    // 0 Ground MP platoons either move or attack in a turn.
    if (!num(actor.system?.movement?.ground) && !num(actor.system?.movement?.jump) && movedThisTurn(actor).hexes > 0) return `${actor.name} (0 MP) moved this turn and can't attack.`;
    // Field guns: a crew, no movement, and not together with the platoon's own weapons (TO:AUE p. 123).
    const shot = currentTurnKey() ? Object.keys(firedThisTurn(actor)) : [];
    if (weapon?.fieldGun) {
      if (!crewedGuns(actor).has(weapon.id)) return `${wName} needs a crew of ${fieldGunCrew(weapon)}: too few troopers are left.`;
      if (movedThisTurn(actor).hexes > 0) return `${actor.name} moved this turn and can't fire its field guns.`;
      if (shot.includes('platoon')) return `${actor.name} fired its own weapons this turn: not its field guns too.`;
    } else if (shot.some(id => id !== 'platoon')) return `${actor.name} fired its field guns this turn: not its own weapons too.`;
  }
  if (isBattleArmor(actor)) {
    if (liveTroopers(actor) <= 0) return `${actor.name} has no troopers left.`;
    if (weapon?.jettisoned) return `${wName} has been jettisoned.`;
    if (weapon?.support && !baTroopers(actor)[0]?.alive) return `${wName} is a squad support weapon: trooper 1, who carries it, is gone.`;
    if (weapon?.ap && apFiredThisTurn(actor, firedThisTurn(actor))) return `${actor.name} has already made its anti-personnel attack this turn.`;
  }
  const kind = weaponKind(weapon);
  if (isDispenser(weapon)) return `${wName}: use Lay mines…`;
  if (/bomb\s*rack|micro\s*bomb/i.test(wName) && isBattleArmor(actor)) return `${wName}: use Drop bombs.`;
  if (kind === 'ams') return `${wName} fires automatically at incoming missile attacks.`;
  if (weapon.jammed) return `${wName} is jammed${kind === 'rotary' ? ' — clear it with Unjam on the Combat tab' : ' for the rest of the battle'}.`;
  if (taserDown(actor)) return `${actor.name} is shut down by a taser.`;
  if (weapon.oneShot && weapon.spent) return `${wName} is a one-shot weapon and has been fired.`;
  if (currentTurnKey() && actor.flags?.['mech-foundry']?.findingClub?.key === currentTurnKey()) return `${actor.name} is picking up a club this turn and can't fire.`;
  if (!isArray(weapon) && weaponTracksAmmo(actor, weapon) && !hasAnyAmmo(weapon)) return `${wName} is out of ammunition (set its Rds on the Combat tab to reload).`;
  if (currentTurnKey() && firedThisTurn(actor)[weapon.id] !== undefined) return `${wName} has already fired this turn.`;
  return null;
}

/**
 * Attached-infantry targeting rules: swarming and riding units can't be
 * targeted; a swarming unit may only shoot the mechanized battle armor riding
 * the unit it swarms, and riding battle armor only the infantry swarming its
 * carrier (both ignoring target movement and terrain). Returns a reason or null.
 */
export function targetBlock(actor, targetActor) {
  if (isAero(actor) && landed(actor) && flies(targetActor) && !landed(targetActor)) return `${actor.name} is on the ground: it can't fire at what flies.`;
  const mine = attachment(actor), theirs = attachment(targetActor);
  if (['infantry', 'battle_armor'].includes(actor?.type) && flies(targetActor) && !landed(targetActor) && num(targetActor.system?.flight?.altitude) > 0) { if (!unitWeapons(actor).some(w => reachesUp(actor, w))) return `${actor.name} has nothing that reaches what flies: it takes missiles, anti-aircraft weapons or field guns.`; }
  if (mine?.mode === 'swarm') {
    return theirs?.mode === 'ride' && theirs.uuid === mine.uuid ? null
      : `${actor.name} is swarming: it attacks its target with Swarm Damage, or may shoot the battle armor riding it.`;
  }
  if (mine?.mode === 'inside') return `${untargetableReason(actor)} Troops inside can't fire.`;
  if (mine?.mode === 'ride') {
    return theirs?.mode === 'swarm' && theirs.uuid === mine.uuid ? null
      : `${actor.name} is riding a unit: mounted infantry can't fire, except at infantry swarming their carrier.`;
  }
  return theirs ? untargetableReason(targetActor) : null;
}

/** Shots between a swarming unit and the battle armor riding its target ignore target movement and terrain. */
const closeQuarters = (actor, targetActor) => !!attachment(actor) && !!attachment(targetActor);
const CLOSE_QUARTERS_DROP = ['targetMove', 'targetSkid'];
const CLOSE_QUARTERS_TERRAIN = { lightWoods: 0, heavyWoods: 0, targetWoods: 'none', partialCover: false, extras: [] };

/** The weapons a unit attacks with (a conventional platoon has a single platoon attack). */
export function unitWeapons(actor) {
  return actor?.type === 'infantry' ? [platoonWeapon(actor), ...(actor.system?.weapons ?? []).map(w => ({ ...w, fieldGun: true }))] : isProto(actor) ? protoWeapons(actor).map(w => faultyWeapon(actor, w)) : (actor?.system?.weapons || []).map(w => faultyWeapon(actor, fittedWeapon(actor, w, currentTurnKey() ? firedThisTurn(actor) : {})));
}

/** Does firing this weapon spend ammunition? (Battle armor: missile launchers only.) */
export function weaponTracksAmmo(actor, weapon) {
  if (isBattleArmor(actor)) return (baWeaponKind(weapon) === 'missile' || isDispenser(weapon) || isArtillery(weapon)) && usesAmmo(weapon);
  return usesAmmo(weapon);
}

/**
 * Ground range bracket for a weapon: infantry attacks into their own hex count
 * as range 1, except anti-personnel weapons, which use the Conventional
 * Infantry Range Modifier Table (Rifle, Ballistic) from range 0.
 */
function groundRange(range, weapon, infantryAttacker) {
  if (infantryAttacker && weapon?.ciType) return ciRangeBracket(weapon.ciType, range, weapon.wet);
  if (infantryAttacker && weapon?.ap) return ciRangeBracket('rifleBallistic', range, weapon.wet);
  return rangeBracket(infantryAttacker && range === 0 ? 1 : range, weapon);
}

/** Per-weapon data the target-number preview needs (browser and server share previewTN). */
/** An infantry weapon against what flies: { weapon (as it is aimed then), no: true if it can't }. */
function skyward(actor, weapon, targetActor) {
  if (!isInfantry(actor) || !targetActor || !flies(targetActor) || landed(targetActor) || !(num(targetActor.system?.flight?.altitude) > 0)) return { weapon, no: false };
  return { weapon: aimedUp(weapon), no: !reachesUp(actor, weapon) };
}

function weaponPreviewRow(actor, weapon, targetActor, mode = attackMode(actor, targetActor)) {
  const up = skyward(actor, weapon, targetActor);
  weapon = up.weapon;
  const fixed = autoAttackMods(actor, weaponAtRange(weapon, 'Short'), null).filter(m => WEAPON_SPECIFIC.includes(m.key)).reduce((t, m) => t + m.value, 0)
    + aeroWeaponMods(weapon, targetActor).reduce((t, m) => t + m.value, 0);
  return {
    no: up.no, id: weapon.id, fixed, mode, maxB: aeroMaxBracket(weapon), capital: !!weapon.capital,
    s: num(weapon.rangeS ?? weapon.short), m: num(weapon.rangeM ?? weapon.medium),
    l: num(weapon.rangeL ?? weapon.long), e: num(weapon.rangeE ?? weapon.ext),
    min: num(weapon.rangeMin),
    prone: targetActor?.type === 'mech' && !!targetActor.system?.conditions?.prone,
    inf: isInfantry(actor), ap: !!weapon.ap, ciType: weapon.ciType || null, wet: !!weapon.wet, stealth: stealthRow(targetActor, actor),
    byRange: toHitByRange(weapon)?.map((v, i, all) => v - all[0]) ?? null // what longer range adds to `fixed`
  };
}

/**
 * Target number for one weapon from the dialog's shared values.
 * @returns {{tn:number, oor:boolean, bracket:string, chance:number}}
 */
export function previewTN(v, row) {
  if (row.no) return { tn: 99, oor: true, bracket: 'doesn\'t reach what flies', chance: 0 };
  const wr = { rangeS: row.s, rangeM: row.m, rangeL: row.l, rangeE: row.e, aeroRange: row.maxB, capital: row.capital, ap: row.ap, ciType: row.ciType, wet: row.wet };
  const rb = shotRange(row.mode, bracketRange(v.range, v.c3Range, wr, row.mode, row.inf), wr, row.inf);
  let tn = num(v.gunnery) + num(v.autoSum) + num(v.heat) + num(v.other) + num(v.terrain) + row.fixed + rb.mod;
  if (v.c3Jammed) tn += c3Toll({ range: v.range, ew: v }, bracketRange(v.range, v.c3Range, wr, row.mode, row.inf), wr, row.mode, row.inf);
  tn += stealthAt(row.stealth, rb.bracket) + stealthAt(row.byRange, rb.bracket);
  if (row.mode === 'ground' && v.range != null && row.min > 0 && v.range <= row.min) tn += row.min - v.range + 1;
  if (row.mode === 'ground' && row.prone && v.range != null) tn += v.range <= 1 ? -2 : 1;
  return { tn, oor: !rb.inRange, bracket: rb.bracket, chance: rb.inRange ? hitChance(tn) : 0 };
}

/**
 * How an attack is resolved: 'aero' (aerospace unit vs aerospace unit — the
 * Aerospace Range and Attack Modifier tables), 'a2g' (aerospace unit vs ground
 * target — strafing / striking / bombing) or 'ground'.
 */
export function attackMode(actor, targetActor) {
  if (isAero(actor) && !landed(actor) && flies(targetActor) && !landed(targetActor)) return 'aero';
  if (isAirToGround(actor, targetActor)) return 'a2g';
  return 'ground';
}

/** Do these weapons, with those fired already, point both ahead and to the rear? */
function mixesRear(picked, fired = []) {
  const rear = [...picked, ...fired].filter(Boolean).map(w => /\((r|rear)\)\s*$|^rear$/i.test(String(w.location ?? '').trim()));
  return rear.includes(true) && rear.includes(false);
}

/** The terrain an attack from the air meets: only what its target stands in. */
function fromAbove(targetActor, target) {
  const map = mapAttackTerrain(null, targetActor, target.center, target.center, { targetElevation: unitElevation(targetActor, target.document) });
  return map ? { ...map, lightWoods: 0, heavyWoods: 0, partialCover: false, solidCover: false, extras: [], line: { ...map.line, heightBlocked: false, woodsBlocked: false }, attackerCover: false } : null;
}

/** The attacker's view for fire that goes over whatever is in the way. */
const lobbed = (map) => map ? { ...map, attackerCover: false, line: { ...map.line, heightBlocked: false, woodsBlocked: false } } : map;

/** Range bracket for a shot by attack mode (air-to-ground attacks have no range modifier). */
/**
 * The distance a weapon's range bracket is read at: a C3 spotter's when it is
 * closer, as long as the weapon reaches the target from where it is (tw-ecm.mjs).
 */
function bracketRange(range, c3Range, weapon, mode, infantryAttacker = false) {
  if (mode !== 'ground' || infantryAttacker || c3Range == null || range == null || c3Range >= range) return range;
  return shotRange(mode, range, weapon, infantryAttacker).inRange ? Math.max(0, c3Range) : range;
}

/** An active probe that reaches the target sees through the smoke on the way (tw-ecm.mjs). */
function probeMods(r) {
  const smoke = num(r?.terrain?.smoke);
  return r?.ew?.probe && smoke ? [{ label: `Active probe${r.ew.probeName ? ` (${r.ew.probeName})` : ''}: sees through smoke`, value: -smoke }] : [];
}

function shotRange(mode, range, weapon, infantryAttacker = false) {
  if (mode === 'aero') return aeroRangeBracket(range, weapon);
  if (mode === 'a2g') return { bracket: 'air-to-ground', mod: 0, inRange: true };
  return groundRange(range, weapon, infantryAttacker);
}

/** Shared modifiers that don't apply to bombing (target movement, immobile). */
const BOMB_EXCLUDED = ['targetMove', 'immobile', 'airborneVTOL', 'targetSkid'];

/**
 * The situational modifiers from the fire dialog, by attack mode: terrain /
 * cover / secondary target (ground); atmospheric and screen hexes, secondary
 * target and angle of attack (aero); the air-to-ground attack type, plus
 * terrain except when bombing (a2g).
 */
function situationalMods(r, mode, actor, targetActor) {
  if (mode === 'aero') {
    const mods = [];
    if (r.atmoHexes) mods.push({ label: `Atmospheric hexes ×${r.atmoHexes}`, value: 2 * r.atmoHexes });
    if (r.screen) mods.push({ label: 'Into / out of a screen hex', value: 2 });
    mods.push(...terrainMods({ secondary: r.terrain?.secondary }));
    const angle = aeroAngleMod(targetActor, r.direction);
    if (angle) mods.push(angle);
    return mods;
  }
  if (mode === 'a2g') {
    return [...airToGroundMods(actor, r.a2gType), ...(r.a2gType === 'bomb' ? [] : terrainMods(r.terrain || {}))];
  }
  // Fired at from the ground, a fighter shows its nose, tail or side too.
  const angle = airborne(targetActor) ? skyMod(targetActor, r.direction) : null;
  return [...terrainMods(r.terrain || {}), ...hullDownMods(targetActor, r.terrain || {}, r.direction), ...probeMods(r), ...(angle ? [angle] : [])];
}

/** Sum of the shared automatic modifiers the attack uses (bombing drops target movement). */
function autoSumFor(r, mode) {
  return (r.auto || []).filter(m => !(mode === 'a2g' && r.a2gType === 'bomb' && BOMB_EXCLUDED.includes(m.key))).reduce((t, m) => t + m.value, 0);
}

/**
 * The token a unit acts from: its only one on the scene, or the selected one
 * when several share the actor. `ambiguous`: several, and not exactly one selected.
 */
export function actorToken(actor) {
  const tokens = actor?.getActiveTokens?.() ?? [];
  const selected = tokens.filter(t => t.controlled);
  const token = selected.length === 1 ? selected[0] : tokens[0] ?? null;
  return { token, ambiguous: tokens.length > 1 && selected.length !== 1 };
}

/**
 * To-hit preview for every weapon against the user's current target, for the
 * weapon rows on the sheet: { weaponId: {text, title, oor} }. Terrain comes
 * from the map's terrain regions when the scene has them (else open ground).
 */
/** `at`: a token to look at in place of the user's target. */
export function weaponToHitPreview(actor, at = null) {
  const picked = at ?? ([...(game.user?.targets ?? [])][0] || null), shot = at ? null : airShot(actor, airTarget(actor) ?? picked?.actor); // (on the air map)
  const target = shot?.to ?? picked, targetActor = target?.actor || null;
  if (!targetActor || targetActor === actor || targetBlock(actor, targetActor)) return {};
  const { token: attackerToken, ambiguous } = shot ? { token: shot.from } : actorToken(actor);
  if (ambiguous) return {}; // which token's range?
  const sky = skyShot(attackerToken, target), no = shot?.why || sky?.why;
  if (no) return Object.fromEntries(unitWeapons(actor).map(w => [w.id, { text: 'N/A', oor: true, title: no }]));
  const mode = attackMode(actor, targetActor);
  const close = closeQuarters(actor, targetActor);
  const range = shot ? shot.range : sky ? sky.range : attackerToken ? measureHexes(attackerToken, target, mode === 'aero' ? AERO_HEX_M : GROUND_HEX_M) : null;
  const shared = [...autoAttackMods(actor, null, targetActor).filter(m => !WEAPON_SPECIFIC.includes(m.key)), ...aeroAttackMods(actor, targetActor)]
    .filter(m => !(close && CLOSE_QUARTERS_DROP.includes(m.key)));
  const map = mode === 'a2g' && target?.center ? fromAbove(targetActor, target) : mode === 'ground' && !sky && attackerToken?.center && target?.center ? mapAttackTerrain(actor, targetActor, attackerToken.center, target.center, { attackerElevation: unitElevation(actor, attackerToken.document), targetElevation: unitElevation(targetActor, target.document) }) : null;
  if (map && close) Object.assign(map, CLOSE_QUARTERS_TERRAIN);
  const ew = mode === 'ground' && attackerToken?.center && target?.center && !isInfantry(actor) ? electronicWarfare(attackerToken, target) : null;
  const mapMods = map ? [...terrainMods(map), ...hullDownMods(targetActor, map, facingContext(actor, attackerToken, target, targetActor)?.side), ...probeMods({ terrain: map, ew: { probe: !!ew?.probe, probeName: ew?.probe?.name } })] : [];
  const v = { gunnery: gunneryFor(actor), autoSum: shared.reduce((t, m) => t + m.value, 0), heat: heatToHitMod(actor), range, c3Range: ew?.c3?.range ?? null, c3Jammed: ew?.c3?.jammed, other: 0, terrain: mapMods.reduce((t, m) => t + m.value, 0) };
  const out = {};
  const facing = facingContext(actor, attackerToken, sky ? { document: target.document, center: sky.at } : target, targetActor), angle = shot || sky ? skyMod(targetActor, (shot ?? sky).side) : null;
  if (angle) v.terrain += angle.value;
  for (const w of unitWeapons(actor)) {
    const wet = mode === 'ground' ? waterShot(map, actor, w) : null, row = weaponPreviewRow(actor, wet?.weapon ?? w, targetActor, mode);
    // The ammunition the fire dialog starts with (armor-piercing rounds: +1 …).
    const mode0 = fireModes(w, targetActor)[0]?.value ?? '';
    const roundMods = [{ label: 'Cluster ammunition', value: modeToHit(w, mode0) }, ...munitionMods(w, mode0, { auto: shared, terrain: map ?? {}, ew }, targetActor), ...targetingMods(w, mode0, { computer: unitGear(actor).tc.working }), { label: 'Only its legs are under water: no cover', value: wet?.legsOnly && map.partialCover ? -1 : 0 }].filter(m => m.value);
    const p = previewTN({ ...v, other: roundMods.reduce((t, m) => t + m.value, 0) }, row);
    const arc = facing && !sky ? arcCheck({ actor, weapon: w, from: facing.from, facing: facing.attackerFacing, twist: facing.twist, to: facing.to }) : null;
    if (arc && !arc.ok) { out[w.id] = { text: 'ARC', oor: true, title: `Out of arc vs ${target.name}: ${arc.why}` }; continue; }
    const blocked = terrainRowBlock(map, actor, w);
    if (blocked) { out[w.id] = { text: map.line.blocked ? 'LOS' : 'N/A', oor: true, title: `Can't fire at ${target.name}: ${blocked}` }; continue; }
    const parts = [`Gunnery ${v.gunnery}`, ...shared.map(m => `${m.label} ${m.value >= 0 ? '+' : ''}${m.value}`)];
    if (row.fixed) parts.push(`Weapon mods +${row.fixed}`);
    for (const m of roundMods) parts.push(`${m.label} ${m.value > 0 ? '+' : ''}${m.value}`);
    for (const m of mapMods) parts.push(`${m.label} +${m.value}`);
    if (mode === 'a2g') parts.push('air-to-ground: pick strafe / strike / bomb in the fire dialog');
    if (mode === 'aero' && !angle) parts.push(shot ? 'from behind' : 'angle of attack added in the fire dialog');
    if (angle) parts.push(`${angle.label} +${angle.value}`);
    if (v.heat) parts.push(`Heat +${v.heat}`);
    parts.push(range == null ? 'range unknown (no token on the map)' : `Range ${range} (${p.bracket})`);
    out[w.id] = p.oor
      ? { text: 'OOR', oor: true, title: `Out of range vs ${target.name} (${range} hexes)` }
      : { text: `${p.tn}+`, oor: false, tn: p.tn, mode: mode0, cover: !!map?.partialCover, title: `vs ${target.name}: needs ${p.tn}+ (${p.chance}%) · ${parts.join(' · ')} · ${map ? 'terrain from the map' : 'terrain not included'}` };
  }
  return out;
}

/**
 * Facing data for an attack, or null without both tokens:
 * { from, to, attackerFacing (legs), twist (torso), side } — side = attack direction from the
 * target's facing ('Mech or vehicle / aerospace table).
 */
export function facingContext(actor, attackerToken, target, targetActor) {
  if (!attackerToken?.center || !target?.center) return null;
  // (On the air map a craft can have rolled over: tw-air.mjs airShot.)
  const from = attackerToken.center, to = target.bears ?? target.center;
  const targetFacing = tokenFacing(target.document ?? target);
  return {
    from, to, attackerFacing: tokenFacing(attackerToken.document ?? attackerToken), twist: twistOf(attackerToken.document ?? attackerToken),
    side: target.side ?? attackSide(targetActor, targetFacing, target.center, from)
  };
}

/**
 * Try to unjam a Rotary AC (core rulebook p. 183): 2D6 ≥ Gunnery + 3, once a turn for
 * each, in a turn the unit stands or walks. It may fire its other weapons.
 */
export async function unjamWeapon(actor, weaponId) {
  const weapon = (actor?.system?.weapons || []).find(w => w.id === weaponId);
  if (!weapon?.jammed) return null;
  if (weaponKind(weapon) !== 'rotary') { ui.notifications.warn(`${weapon.name} stays jammed for the rest of the battle (only rotary autocannons can be unjammed).`); return null; }
  const key = currentTurnKey();
  if (key && ['ran', 'jumped'].includes(movedThisTurn(actor).mode)) { ui.notifications.warn(`${actor.name} ran or jumped this turn: a rotary autocannon is cleared standing or walking.`); return null; }
  const tried = actor.flags?.['mech-foundry']?.unjam, ids = key && tried?.key === key ? tried.ids ?? [] : [];
  if (ids.includes(weaponId)) { ui.notifications.warn(`${actor.name} has already tried to clear ${weapon.name} this turn.`); return null; }
  beginRecording();
  const gun = skillMod(actor, 'gunnery');
  const mods = [gun, ...crewConditionMods(actor), { label: 'Unjam', value: 3 }];
  const tn = mods.reduce((t, m) => t + m.value, 0);
  const roll = await rolled("2d6");
  const success = roll.total >= tn;
  const upd = {};
  if (success) {
    const weapons = foundry.utils.deepClone(actor.system.weapons || []);
    const w = weapons.find(x => x.id === weaponId);
    if (w) w.jammed = false;
    upd['system.weapons'] = weapons;
  }
  if (key) upd['flags.mech-foundry.unjam'] = { key, ids: [...ids, weaponId] };
  if (Object.keys(upd).length) await writeDoc(actor, upd);
  const card = rollCard({ title: `Unjam ${weapon.name}`, icon: 'fa-screwdriver-wrench', round: roundLabel(),
    results: [{ label: `Unjam ${weapon.name}`, mods, tn, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success }],
    notes: [success ? `${weapon.name} is cleared and can fire next turn.` : `${weapon.name} is still jammed.`] }, actor.name);
  await ChatMessage.create({ flags: { 'mech-foundry': withSummary(endRecording(), rollSummary(card, { ...summaryContext(), kind: 'roll', actor })) }, speaker: ChatMessage.getSpeaker({ actor }), flavor: card.title,
    content: await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-psr.hbs", card), rolls: [roll] });
  return success;
}

/**
 * Open the GATOR to-hit dialog for one weapon (a fire group of one).
 * @param {Actor} actor   The attacking unit.
 * @param {object} weapon The weapon entry from the actor's system.weapons.
 */
export async function weaponAttack(actor, weapon) {
  if (!actor || !weapon) return;
  return fireWeapons(actor, [weapon.id]);
}

/**
 * The fire dialog: shared modifiers once, a checklist of the weapons able to
 * fire with each one's live target number, then every checked weapon is rolled
 * and resolved in turn and posted as one chat card. Total Warfare declares all
 * of a unit's shots together; this is that declaration.
 * @param {Actor} actor
 * @param {string[]} preselect  weapon ids checked when the dialog opens
 * @param {object} [opts.target]  fire at this instead of the targeted unit (the ground: tw-fire.mjs)
 * @param {object} [opts.run]  a fighter's attack on the ground (tw-air-runs.mjs): { type, from (where it comes from), auto (no
 *   dialog: fire what is preselected), repeat (the same shots at the next target: no more heat or ammunition) }
 */
/** `auto`: these weapons at the target given, without the window (a unit that plays itself: tw-ground-orders.mjs); or { aim (a location), secondary (not its primary target) }. */
export async function fireWeapons(actor, preselect = [], { target: at = null, run = null, auto = false } = {}) {
  if (!actor) return;
  // A squadron fires as one, whoever of it was asked: these weapons and their like, or whatever its sinks allow.
  if (!at && !run && squadOf(actor).length && airState(actor)) {
    const lead = squadOf(actor)[0], prey = airTarget(lead) ?? airTarget(actor) ?? [...(game.user?.targets ?? [])][0]?.actor, { kinds } = squadGuns(lead, prey ?? null);
    if (!prey) { ui.notifications.warn('Pick a target on the map first.'); return; }
    const keys = new Set(kinds.filter(k => k.rows.some(r => r.m === actor && preselect.includes(r.w.id))).map(k => k.key));
    return fireSquad(lead, prey, keys.size ? keys : bestKinds(lead, kinds));
  }
  const all = unitWeapons(actor), weaponBlock = (a, w) => { const why = blockOf(a, w); return run?.repeat && why && preselect.includes(w?.id) && firedThisTurn(a)[w.id] !== undefined && !w.destroyed ? null : why; };
  if (preselect.length === 1) {
    const why = weaponBlock(actor, all.find(w => w.id === preselect[0]));
    if (why) { ui.notifications.warn(why); return; }
  }
  if (actor.system?.conditions?.shutdown) { ui.notifications.warn(`${actor.name} is shut down and can't fire.`); return; }
  const ready = all.filter(w => !weaponBlock(actor, w) && (!at?.ground || (at.ground.mines ? num(munitionShots(w, 'thunder')) > 0 : at.ground.smoke ? isMissileAttack(w) && num(munitionShots(w, 'smoke')) > 0 : at.ground.sweep ? isMissileAttack(w) && num(w.clusterSize) * num(w.damage) >= 15 : fireTN(w) !== null || munitionKeys(w).includes('inferno'))) && !isArtillery(w) && !isDispenser(w));
  if (!ready.length) { ui.notifications.warn(`${actor.name} has no weapons able to ${at?.ground ? (at.ground.mines || at.ground.smoke || at.ground.sweep ? 'do that' : 'start a fire') : 'fire'}.`); return; }

  const gunnery = gunneryFor(actor);
  const heatMod = heatToHitMod(actor);
  // On the air map: from there, at the fighter picked there (tw-air.mjs).
  const picked = at ?? [...(game.user?.targets ?? [])][0] ?? null, shot = at ? null : airShot(actor, airTarget(actor) ?? picked?.actor);
  if (shot?.why) { ui.notifications.warn(shot.why); return; }
  const { token: attackerToken, ambiguous } = shot ? { token: shot.from } : run?.from ? { token: run.from } : actorToken(actor);
  if (ambiguous) { ui.notifications.warn(`${actor.name} has several tokens on this scene: select the one that is firing.`); return; }
  let target = shot?.to ?? picked;
  // From the ground at a fighter overhead: firing arcs don't matter (core rulebook p. 173).
  const sky = skyShot(attackerToken, target);
  if (sky?.why) { ui.notifications.warn(sky.why); return; }
  // No unit targeted: offer the buildings in reach (tw-buildings.mjs).
  if (!target && attackerToken) {
    const b = await chooseBuildingTarget(actor, attackerToken);
    if (b === 'cancel') return;
    target = b;
  }
  const building = target?.building ?? null;
  const targetName = target?.name || '';
  const targetActor = target?.actor || null;
  const tb = targetBlock(actor, targetActor);
  if (tb) { ui.notifications.warn(tb); return; }
  const mode = attackMode(actor, targetActor);
  // Squadrons fight in the quick air battle; only the ground fires at their tokens.
  if (wingOf(actor) || (isAero(actor) && wingOf(targetActor))) { ui.notifications.warn(`${(wingOf(actor) ? actor : targetActor).name} is a squadron: its fights are settled in the air battle's window.`); return; }
  // A fighter on the air map attacks the ground in a run.
  if (mode === 'a2g' && !run && airState(actor) && airBattle().mode === 'fly') { ui.notifications.warn(`${actor.name} attacks the ground in a run: strafe, strike or bomb from the air map.`); return; }
  const autoDist = run ? null : shot ? shot.range : sky ? sky.range : attackerToken && target ? measureHexes(attackerToken, target, mode === 'aero' ? AERO_HEX_M : GROUND_HEX_M) : null;
  const close = closeQuarters(actor, targetActor);
  const shared = [...autoAttackMods(actor, null, targetActor).filter(m => !WEAPON_SPECIFIC.includes(m.key)), ...aeroAttackMods(actor, targetActor)]
    .filter(m => !(close && CLOSE_QUARTERS_DROP.includes(m.key)));
  // A building is an immobile target (−4); adjacent or from inside, every shot hits.
  if (building && !building.autoHit) shared.push({ key: 'immobileBuilding', label: 'Building (immobile target)', value: -4 });
  if (target?.ground) shared.push({ key: 'immobileGround', label: 'The ground (immobile target)', value: -4 });
  const esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
  const dirList = flies(targetActor)
    ? [...ATTACK_DIRECTIONS.map(d => d.key === 'front' ? { ...d, label: 'Nose' } : d.key === 'rear' ? { ...d, label: 'Aft' } : d), { key: 'above', label: 'Above / Below' }]
    : ATTACK_DIRECTIONS;
  // Facing: the attack direction from where the attacker stands against the
  // target's facing, and whether each weapon's firing arc bears on the target.
  // (Firing at the building it stands in, a unit has no arc to worry about.)
  const facing = building?.inside ? null : sky ? { ...facingContext(actor, attackerToken, { ...target, name: target.name, document: target.document, center: sky.at }, targetActor), side: sky.side } : facingContext(actor, attackerToken, target, targetActor);
  // Terrain from the map's terrain regions (ground attacks): woods / smoke
  // between, what the target stands in, water cover, line of sight.
  const map = mode === 'ground' && !sky && attackerToken?.center && target?.center ? mapAttackTerrain(actor, targetActor, attackerToken.center, target.center, { attackerElevation: unitElevation(actor, attackerToken.document), targetElevation: unitElevation(targetActor, target.document) })
    : mode === 'a2g' && target?.center ? fromAbove(targetActor, target) : null;
  if (map && close) Object.assign(map, CLOSE_QUARTERS_TERRAIN);
  if (map && building) {
    // The target is the building's nearest wall: drop what it "stands in"; say what it is.
    map.summary = map.summary.filter(x => !/^target (in|inside) |^both inside/.test(x));
    map.summary.unshift(`${building.cls} building, CF ${building.cf}${building.autoHit ? (building.inside ? ' — from inside: every shot hits' : ' — adjacent: every shot hits') : ' — immobile target (−4)'}`);
    map.targetWoods = 'none';
  }
  const fromMap = map ? ' <span class="tw-hint">(from map)</span>' : '';
  // Under water (tw-water.mjs): other ranges, and only the legs of a target standing in depth 1, without cover.
  const sea = (w) => mode === 'ground' ? waterShot(map, actor, w) : null;
  const seaMod = (w, cover) => cover && sea(w)?.legsOnly ? -1 : 0;
  const rows = ready.map(w => weaponPreviewRow(actor, sea(w)?.weapon ?? w, targetActor, mode));
  // Electronic warfare (tw-ecm.mjs): enemy ECM against Artemis / Narc, active probe, C3 spotter.
  const ew = mode === 'ground' && attackerToken?.center && target?.center && !isInfantry(actor) ? electronicWarfare(attackerToken, target) : null;
  const gear = ['mech', 'ground_vehicle'].includes(actor.type) ? unitGear(actor) : null;
  const guided = (g) => ready.some(w => w.guidance === g || (g === 'artemis' && /^artemis/.test(w.guidance || '')));
  const ewFields = mode !== 'ground' || isInfantry(actor) ? '' : [
    gear?.c3?.has || ew?.c3 ? `<div class="form-group"><label>C3 spotter range (hexes)${ew?.c3 ? ` <span class="tw-hint">${esc(ew.c3.name)} is ${ew.c3.range} from the target</span>` : ' <span class="tw-hint">blank: no network mate closer</span>'}</label><input type="number" name="c3Range" value="${ew?.c3?.range ?? ''}" min="0" /><input type="hidden" name="c3Name" value="${esc(ew?.c3?.name ?? '')}" /></div>
      <div class="form-group"><label>C3 link jammed by enemy ECM (+1 for each range bracket gained)${ew?.c3?.jammed ? ` <span class="tw-hint">${esc(ew.c3.jammed)}</span>` : ''}</label><input type="checkbox" name="c3Jam"${ew?.c3?.jammed ? ' checked' : ''} /></div>` : '',
    gear?.probe?.has || ew?.probe ? `<div class="form-group"><label>Active probe reaches the target (sees through smoke)${ew?.probe ? ` <span class="tw-hint">${esc(ew.probe.owner)}'s ${esc(ew.probe.name)}</span>` : ''}</label><input type="checkbox" name="probe"${ew?.probe ? ' checked' : ''} /><input type="hidden" name="probeName" value="${esc(ew?.probe?.name ?? '')}" /></div>` : '',
    guided('artemis') || ew?.artemisECM ? `<div class="form-group"><label>Enemy ECM covers the attacker or the target (no Artemis bonus)${ew?.artemisECM ? ` <span class="tw-hint">${esc(ew.artemisECM)}</span>` : ''}</label><input type="checkbox" name="ecmArtemis"${ew?.artemisECM ? ' checked' : ''} /></div>` : '',
    guided('narc') || ew?.narcECM ? `<div class="form-group"><label>Enemy ECM covers the target (no Narc bonus)${ew?.narcECM ? ` <span class="tw-hint">${esc(ew.narcECM)}</span>` : ''}</label><input type="checkbox" name="ecmNarc"${ew?.narcECM ? ' checked' : ''} /></div>` : '',
    ready.some(w => w.streak) && ew?.angelECM ? `<div class="form-group"><label>Enemy Angel ECM (Streak launchers roll for how many missiles hit) <span class="tw-hint">${esc(ew.angelECM)}</span></label><input type="checkbox" name="ecmAngel" checked /></div>` : ''
  ].filter(Boolean).join('');
  // A unit inside a building, fired on from next to it: missed shots hit the building (TW p. 171).
  const missIntoBuilding = !building && mode === 'ground' && targetActor && targetActor.type !== 'infantry' && autoDist != null && autoDist <= 1;
  const dirOpts = dirList.map(d => `<option value="${d.key}"${d.key === facing?.side ? ' selected' : ''}>${d.label}${d.key === facing?.side ? ' (from facing)' : ''}</option>`).join('');
  const modRows = shared.map(x => `
      <div class="form-group"><label>${esc(x.label)}${x.hint ? ` <span class="tw-hint">${esc(x.hint)}</span>` : ''}</label><input type="number" name="auto_${x.key}" value="${x.value}" /></div>`).join('');
  const v0 = { gunnery, autoSum: shared.reduce((t, m) => t + m.value, 0), heat: heatMod, range: autoDist, c3Range: ew?.c3?.range ?? null, c3Jammed: ew?.c3?.jammed, other: 0,
    terrain: mode === 'aero' ? num(aeroAngleMod(targetActor, facing?.side ?? 'front')?.value) : mode === 'a2g' ? [...airToGroundMods(actor, run?.type ?? 'strafe'), ...(map && run?.type !== 'bomb' ? terrainMods(map) : [])].reduce((t, m) => t + m.value, 0)
      : sky ? num(skyMod(targetActor, sky.side)?.value)
      : map ? [...terrainMods(map), ...hullDownMods(targetActor, map, facing?.side), ...probeMods({ terrain: map, ew: { probe: !!ew?.probe } })].reduce((t, m) => t + m.value, 0) : 0 };
  // Indirect fire (tw-indirect.mjs): offered whenever a weapon can, and picked when nothing else reaches.
  const lobs = mode === 'ground' && attackerToken?.center && target?.center && !building ? ready.filter(firesIndirectly) : [];
  const spotters = lobs.length ? spottersFor(attackerToken, target) : [];
  const blind = lobs.some(w => isMortar(w) || w.guidance === 'narc' || munitionKeys(w).includes('semiguided'));
  const blocked = !!map && (map.line.heightBlocked || map.line.woodsBlocked);
  const spotter0 = !blocked ? '' : spotters[0]?.id ?? (blind ? 'none' : '');
  const terrainOf = (r) => terrainMods({ ...r.terrain, secondary: 'none' }).reduce((t, m) => t + m.value, 0);
  const indirect = (w, fmode, id, terrain) => !id || !firesIndirectly(w) ? null
    : indirectShot(w, munitionOf(w, fmode), targetActor, { spotter: spotters.find(s => s.id === id) ?? null, map, terrain, narcECM: !!ew?.narcECM });
  /** What firing directly or indirectly adds to a weapon's number; NaN when it can't be done that way. */
  const lobMod = (w, fmode, id, terrain) => { const s = indirect(w, fmode, id, terrain); return s ? (s.why ? NaN : s.mods.reduce((t, m) => t + m.value, 0)) : isMortar(w) ? 3 : 0; };
  // Why a weapon can't bear (unchecked, but the player / GM may fire anyway).
  const rowBlock = (w) => {
    const arc = facing && !sky ? arcCheck({ actor, weapon: w, from: facing.from, facing: facing.attackerFacing, twist: facing.twist, to: facing.to }) : null;
    if (arc && !arc.ok) return `Out of arc: ${arc.why}`;
    const t = terrainRowBlock(spotter0 && firesIndirectly(w) ? lobbed(map) : map, actor, w);
    return t ? `Can't fire: ${t}` : '';
  };
  const tnCell = (p) => Number.isNaN(p.tn) ? '— <span class="tw-hint">no spotter</span>' : p.oor ? 'OOR' : building?.autoHit ? 'auto <span class="tw-hint">hits</span>' : `${p.tn}+ <span class="tw-hint">${p.chance}%</span>`;
  // Aimed shots: with a targeting computer, or at an immobile target ('Mechs and vehicles on the ground).
  const immobile = !!targetActor && isImmobile(targetActor), computer = unitGear(actor).tc.working;
  const canAimAt = mode === 'ground' && ['mech', 'ground_vehicle'].includes(targetActor?.type) && (computer || immobile);
  const hidden = { front: 'rear', rear: 'front', left: 'right', right: 'left' }[facing?.side];
  const aimLocs = !canAimAt ? [] : targetActor.type === 'mech'
    ? Object.entries(MECH_LOC_LABEL).filter(([k]) => (k !== 'head' || immobile) && !locationGone(targetActor, k))
    : ['front', 'left', 'right', 'rear', ...(targetActor.system.hasTurret ? ['turret'] : [])].filter(k => k !== hidden).map(k => [k, VEHICLE_FACING_LABEL[k]]);
  const tcMods = (w, fmode, aim) => targetingMods(w, fmode, { computer, aim, immobile }).reduce((t, m) => t + m.value, 0);
  // Fired at the ground to lay mines: only the rounds that do.
  const modesOf = (w) => target?.ground?.mines ? [{ value: 'thunder', label: `Thunder (${shotsLeft(w, 'thunder')})` }]
    : target?.ground?.smoke ? [{ value: 'smoke', label: `Smoke (${shotsLeft(w, 'smoke')})` }] : target?.ground?.sweep ? [] : fireModes(w, targetActor);
  const weaponRows = ready.map((w, i) => {
    const fmode0 = modesOf(w)[0]?.value ?? '';
    const p = previewTN({ ...v0, other: tcMods(w, fmode0, '') + seaMod(w, map?.partialCover) + lobMod(w, fmode0, spotter0, map ? terrainMods(map).reduce((t, m) => t + m.value, 0) : 0) }, rows[i]);
    const r = rows[i];
    const ranges = mode === 'aero' ? `${r.capital ? 'capital, ' : ''}to ${r.maxB}` : `${r.min ? `Min ${r.min} · ` : ''}${r.s}/${r.m}/${r.l}${r.e ? `/${r.e}` : ''}`;
    const modes = modesOf(w);
    const modeCell = modes.length ? `<select name="m_${w.id}">${modes.map(m => `<option value="${m.value}">${esc(m.label)}</option>`).join('')}</select>` : '';
    const special = Object.entries(MUNITIONS).filter(([, m]) => m.applies(w) && w[m.field] !== undefined && String(w[m.field]).trim() !== '').map(([, m]) => ` + ${num(w[m.field])} ${m.short}`).join('');
    const ammoText = usesAmmo(w) ? ` · ${num(w.ammo)} rds${w.clusterAmmo !== undefined && w.clusterAmmo !== '' ? ` + ${num(w.clusterAmmo)} cluster` : ''}${special}` : '';
    const why = rowBlock(w);
    return `<tr${why ? ' class="tw-fw-oa"' : ''}>
        <td><input type="checkbox" name="w_${w.id}" ${preselect.includes(w.id) && !why ? 'checked' : ''} /></td>
        <td class="tw-fw-name">${esc(w.name || 'Weapon')}<span class="tw-hint">${esc(w.location || w.arc || '')} · ${ranges}${ammoText}</span>${why ? `<span class="tw-hint tw-fw-arc">${esc(why)} — check to fire anyway</span>` : ''}</td>
        <td class="tw-fw-mode">${modeCell}</td>
        <td class="tw-fw-heat">${num(w.heat) ? `${num(w.heat)}H` : ''}</td>
        <td class="tw-fw-tn" data-wid="${w.id}">${tnCell(p)}</td>
      </tr>`;
  }).join('');

  const content = `
    <div class="tw-attack-dialog tw-fire-dialog">
      <p class="tw-atk-target">${targetName ? `Target: <strong>${esc(targetName)}</strong>` : 'No target selected — enter range manually.'}</p>
      ${armorLine(targetActor) ? `<p class="tw-fire-armor"><i class="fa-solid fa-shield-halved"></i> ${esc(armorLine(targetActor))}</p>` : ''}
      ${map ? `<p class="tw-fire-map"><i class="fa-solid fa-tree"></i> From the map: ${esc(map.summary.join(' · '))}</p>` : ''}
      ${facing?.twist ? `<p class="tw-fire-twist">Torso twisted ${facing.twist > 0 ? 'right' : 'left'}: head, torso and arm weapons fire from the torso's facing, leg weapons from the legs'.</p>` : ''}
      <details class="tw-fold" data-fold="weapons" open><summary>Weapons</summary>
      <table class="tw-fire-weapons"><thead><tr><th></th><th>Weapon</th><th>Mode</th><th>Heat</th><th>To-hit</th></tr></thead><tbody>${weaponRows}</tbody></table></details>
      <p class="tw-fire-heat">Heat from checked weapons: <strong class="tw-fire-heatsum">${ready.filter(w => preselect.includes(w.id)).reduce((t, w) => t + num(w.heat), 0)}</strong></p>
      <details class="tw-fold" data-fold="numbers" open><summary>Range, skill and modifiers</summary>
      <div class="form-group"><label>Gunnery rating <span class="tw-hint">${esc(skillHint(actor, 'gunnery'))}</span></label><input type="number" name="gunnery" value="${gunnery}" /></div>
      <div class="form-group"><label>Range (hexes)</label><input type="number" name="range" value="${autoDist ?? ''}" /></div>
      ${!aimLocs.length && mode === 'ground' && ['mech', 'ground_vehicle'].includes(targetActor?.type) ? '<p class="tw-hint tw-no-aim"><i class="fa-solid fa-bullseye"></i> No aimed (called) shots: they take a targeting computer, or a target that can\'t move.</p>' : ''}
      ${aimLocs.length ? `<div class="form-group tw-aimed"><label>Aimed shot <span class="tw-hint">${immobile ? 'the target is immobile; at the head +3 instead of −4' : 'targeting computer: +3 instead of −1; not with pulse lasers, missiles or several shots'}. A 4+ on 1D6 strikes there</span></label><select name="aim"><option value="">No</option>${aimLocs.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>` : ''}
      ${modRows}
      <div class="form-group"><label>Heat</label><input type="number" name="heat" value="${heatMod}" /></div>
      <div class="form-group"><label>Other modifier <span class="tw-hint">+ makes the roll harder, − easier</span></label><input type="number" name="other" value="0" /></div>
      <div class="form-group"><label>Attack Direction</label><select name="direction">${dirOpts}</select></div>
      </details>
      ${mode === 'a2g' ? `<details class="tw-fold" data-fold="terrain" open><summary>Air-to-ground attack</summary>
        <div class="form-group"><label>Attack type</label><select name="a2gType"><option value="strafe"${run?.type === 'strafe' ? ' selected' : ''}>Strafing (+4; +2 more at NOE)</option><option value="strike"${run?.type === 'strike' ? ' selected' : ''}>Striking (+2)</option><option value="bomb">Bombing (+2, + altitude; no terrain / target movement)</option></select></div>
      </details>` : ''}
      ${mode === 'aero' ? `<details class="tw-fold" data-fold="terrain" open><summary>Aerospace</summary>
        <div class="form-group"><label>Atmospheric hexes fired through (+2 each)</label><input type="number" name="atmoHexes" value="0" min="0" /></div>
        <div class="form-group"><label>Firing into / out of a screen hex (+2)</label><input type="checkbox" name="screen" /></div>
        <div class="form-group"><label>Secondary target</label><select name="secondary"><option value="none">No (primary)</option><option value="front">Yes, forward arc (+1)</option><option value="side">Yes, side/rear arc (+2)</option></select></div>
      </details>` : `<details class="tw-fold" data-fold="terrain" open><summary>Terrain &amp; target</summary>
        <div class="form-group"><label>Light woods / smoke hexes between${fromMap}</label><input type="number" name="lightWoods" value="${map?.lightWoods ?? 0}" min="0" /></div>
        <div class="form-group"><label>Heavy woods / smoke hexes between${fromMap}</label><input type="number" name="heavyWoods" value="${map?.heavyWoods ?? 0}" min="0" /></div>
        <div class="form-group"><label>Target standing in${fromMap}${targetActor?.type === 'infantry' ? ` <span class="tw-hint">conventional infantry in the open take double damage${map && !map.inOpen ? ' (not in the open here)' : ''}</span>` : ''}</label><select name="targetWoods">${[['none', 'Open'], ['light', 'Light woods / smoke (+1)'], ['heavy', 'Heavy woods / smoke (+2)'], ['ultra', 'Ultra-heavy woods / jungle (+3)']].map(([k, l]) => `<option value="${k}"${k === (map?.targetWoods ?? 'none') ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        ${map?.extras?.length ? `<div class="form-group"><label>Other terrain${fromMap} <span class="tw-hint">${esc(map.extras.map(m => `${m.label} +${m.value}`).join(', '))}</span></label><input type="number" name="terrainExtra" value="${map.extras.reduce((t, m) => t + m.value, 0)}" /></div>` : ''}
        <div class="form-group"><label>Partial cover (+1; leg hits strike the cover)${map?.partialCover ? ` <span class="tw-hint">(from map: ${esc(map.coverWhy)})</span>` : ''}</label><input type="checkbox" name="partialCover"${map?.partialCover ? ' checked' : ''} /></div>
        <div class="form-group"><label>Secondary target</label><select name="secondary"><option value="none">No (primary)</option><option value="front">Yes (+1)</option></select></div>
      </details>`}
      ${lobs.length ? `<details class="tw-fold tw-indirect" data-fold="indirect" open><summary>Indirect fire</summary>
        <div class="form-group"><label>Spotter <span class="tw-hint">${blocked ? 'the target is out of sight; ' : ''}for ${esc(lobs.map(w => w.name).join(', '))}. +1, and the spotter pays +1 on its own attacks this turn</span></label><select name="spotter"><option value="">None — fire directly</option>${spotters.map(s => `<option value="${esc(s.id)}"${s.id === spotter0 ? ' selected' : ''}>${esc(s.name)}${s.mods.length ? ` (${esc(s.mods.map(m => `${m.label.toLowerCase()} +${m.value}`).join(', '))})` : ''}</option>`).join('')}${blind ? `<option value="none"${spotter0 === 'none' ? ' selected' : ''}>No spotter (TAG, Narc or mortar)</option>` : ''}</select></div>
        ${blocked && !spotters.length ? '<p class="tw-hint">No friendly unit on the map can see the target.</p>' : ''}
      </details>` : ''}
      ${ewFields ? `<details class="tw-fold tw-ew" data-fold="ew" open><summary>Electronics</summary>${ewFields}</details>` : ''}
    </div>`;

  const read = (f) => ({
    mode,
    gunnery: num(f.gunnery.value),
    auto: shared.map(x => ({ key: x.key, label: x.label, value: num(f[`auto_${x.key}`]?.value) })),
    range: f.range.value === '' ? null : num(f.range.value),
    heat: num(f.heat.value),
    terrain: {
      lightWoods: Math.max(0, num(f.lightWoods?.value)),
      heavyWoods: Math.max(0, num(f.heavyWoods?.value)),
      targetWoods: f.targetWoods?.value ?? 'none',
      partialCover: !!f.partialCover?.checked,
      secondary: f.secondary?.value ?? 'none',
      inOpen: map ? map.inOpen : true, solidCover: !!map?.solidCover, smoke: num(map?.smoke),
      extras: map?.extras ?? [], extra: f.terrainExtra ? num(f.terrainExtra.value) : null, targetFortified: !!map?.targetFortified
    },
    a2gType: f.a2gType?.value ?? 'strafe',
    atmoHexes: Math.max(0, num(f.atmoHexes?.value)),
    screen: !!f.screen?.checked,
    other: num(f.other.value),
    direction: f.direction.value,
    aim: f.partialCover?.checked && ['ll', 'rl'].includes(f.aim?.value) ? '' : f.aim?.value ?? '',
    ids: ready.filter(w => f[`w_${w.id}`]?.checked).map(w => w.id),
    building: building ? { autoHit: !!building.autoHit, name: building.name } : null,
    spotter: f.spotter?.value ?? '',
    missIntoBuilding,
    ew: {
      c3Range: f.c3Range && String(f.c3Range.value).trim() !== '' ? Math.max(0, num(f.c3Range.value)) : null, c3Name: f.c3Name?.value ?? '', c3Jammed: f.c3Jam?.checked ? ew?.c3?.jammed || 'enemy ECM' : '',
      probe: !!f.probe?.checked, probeName: f.probeName?.value ?? '',
      artemisECM: !!f.ecmArtemis?.checked, narcECM: !!f.ecmNarc?.checked, angelECM: !!f.ecmAngel?.checked
    },
    modes: Object.fromEntries(ready.filter(w => f[`m_${w.id}`]).map(w => [w.id, f[`m_${w.id}`].value]))
  });

  // Live preview: recompute every weapon's target number (and the checked
  // weapons' heat) as the form changes. Best-effort; the static values above
  // stand if the dialog doesn't expose its element.
  const wire = (root) => {
    const form = root?.querySelector?.('form') ?? root;
    if (!form?.querySelectorAll) return;
    const refresh = () => {
      const r = read(form.elements);
      const v = { gunnery: r.gunnery, autoSum: autoSumFor(r, mode), heat: r.heat, range: r.range, c3Range: r.ew?.c3Range ?? null, c3Jammed: r.ew?.c3Jammed, other: r.other, terrain: situationalMods(r, mode, actor, targetActor).reduce((t, m) => t + m.value, 0) };
      rows.forEach((row, i) => {
        const cell = form.querySelector(`.tw-fw-tn[data-wid="${row.id}"]`);
        if (!cell) return;
        const p = previewTN({ ...v, other: v.other + modeToHit(ready[i], r.modes[row.id]) + munitionMods(ready[i], r.modes[row.id], r, targetActor).reduce((t, m) => t + m.value, 0) + tcMods(ready[i], r.modes[row.id], r.aim) + seaMod(ready[i], r.terrain.partialCover) + lobMod(ready[i], r.modes[row.id], r.spotter, terrainOf(r)) }, row);
        cell.innerHTML = tnCell(p);
      });
      const heat = ready.filter(w => r.ids.includes(w.id)).reduce((t, w) => t + num(w.heat) * shotsFor(w, r.modes[w.id]), 0);
      const hs = form.querySelector('.tw-fire-heatsum');
      if (hs) hs.textContent = String(heat);
      Hooks.callAll("mechFoundryAim", actor, r.ids, heat); // (the command bar's heat gauge follows)
    };
    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);
    refresh();
    keepFolds(form);
  };

  const plain = run?.auto || auto ? read(formOf(content)) : null;
  // Settled beforehand (tw-fire-plan.mjs): where to aim, and whether it is a secondary target.
  if (plain && auto?.secondary) plain.terrain.secondary = 'front';
  if (plain && auto?.aim && aimLocs.some(([k]) => k === auto.aim) && !(plain.terrain.partialCover && ['ll', 'rl'].includes(auto.aim))) plain.aim = auto.aim;
  const result = plain ?? await DialogV2.wait({
    window: { title: `Fire Weapons — ${actor.name}`, icon: "fa-solid fa-crosshairs", resizable: true, minimizable: true },
    position: { width: 560 },
    content,
    render: (event, dialog) => wire(dialog?.element ?? event?.target?.element ?? (dialog instanceof HTMLElement ? dialog : null)),
    buttons: [
      { action: "roll", label: "Fire", icon: "fa-solid fa-dice", default: true, callback: (ev, button) => read(button.form.elements) },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
    ],
    rejectClose: false
  });
  if (!run?.auto && !auto) Hooks.callAll("mechFoundryAim", actor, null, 0);
  if (!result || result === "cancel") return;
  const ids = result.ids ?? preselect;
  if (!ids.length) { ui.notifications.info("No weapons checked."); return; }
  if (stealthActive(targetActor) && (result.terrain?.secondary ?? 'none') !== 'none') {
    ui.notifications.warn(`${targetName}'s stealth armor is on: it can't be a secondary target.`);
    return;
  }
  // Lying down, it can't fire both arms.
  const props = ids.map(id => all.find(w => w.id === id)).map(w => proneBlock(actor, w, ids)).find(Boolean);
  if (props) { ui.notifications.warn(props); return; }
  if (sky && mixesRear(ids.map(id => all.find(w => w.id === id)), all.filter(w => firedThisTurn(actor)[w.id] !== undefined))) { ui.notifications.warn(`${actor.name} can't fire both rear and other weapons at fighters in the same turn.`); return; }
  if (isProto(actor) && protoVolleyConflict(all.filter(w => ids.includes(w.id)))) {
    ui.notifications.warn(`${actor.name} can't fire its main gun and its arm weapons in the same turn.`);
    return;
  }

  const rolls = [];
  const shots = [];
  const fired = []; // { weapon, shot } for the animations (tw-animate.mjs)
  let shielded = null, hitBuilding = null, recorded = {};
  flakFrom(actor);
  beginUnsaved(beginRecording());
  try {
    // A target inside a building is shielded by it (ground attacks).
    if (mode === 'ground') beginShield(targetActor, target, actor, attackerToken);
    if (building) beginBuildingTarget(target);
    for (const id of ids) {
      const weapon = all.find(w => w.id === id);
      if (!weapon || weaponBlock(actor, weapon)) continue;
      const fmode = result.modes?.[id] ?? modesOf(weapon)[0]?.value ?? '';
      const lob = indirect(weapon, fmode, result.spotter, terrainOf(result));
      if (lob?.why) { ui.notifications.warn(`${weapon.name || 'Weapon'} holds its fire: ${lob.why}.`); continue; }
      const now = unitWeapons(actor).find(w => w.id === id) ?? weapon; // its ammunition may have changed since the dialog opened
      if (weaponTracksAmmo(actor, now) && !shotsLeft(now, fmode)) { ui.notifications.warn(`${weapon.name || 'Weapon'} has none of that ammunition left.`); continue; }
      let shot;
      const spotter = lob ? spotters.find(s => s.id === result.spotter && s.name === lob.by) ?? null : null;
      const wet = sea(weapon), dry = wet?.hull ? { hull: true } : wet?.legsOnly ? { legsOnly: true, terrain: { ...result.terrain, partialCover: false } } : {};
      try { shot = await resolveWeaponShot(actor, wet?.weapon ?? weapon, target, { ...result, ...dry, repeat: !!run?.repeat, modes: { ...result.modes, [id]: fmode }, lob, spotterMap: spotter?.map ?? null }, rolls); }
      catch (e) {
        // The other weapons' results (and their Undo) still get their card.
        console.error(`mech-foundry | Resolving ${weapon.name} failed`, e);
        ui.notifications.error(`${weapon.name || 'Weapon'} couldn't be resolved: ${e.message}`);
        continue;
      }
      if (spotter) {
        await markSpotting(spotter.actor);
        (shot.notes ??= []).push(`Fired indirectly: ${spotter.name} spots (+1 on its own attacks for the rest of the turn).`);
      } else if (lob) (shot.notes ??= []).push(`Fired indirectly${lob.by === 'nobody' ? ' without a spotter' : `, guided by ${lob.by === 'TAG' ? 'TAG' : lob.by}`}.`);
      const arc = facing && !sky ? arcCheck({ actor, weapon, from: facing.from, facing: facing.attackerFacing, twist: facing.twist, to: facing.to }) : null;
      const seen = lob ? lobbed(map) : map;
      if (arc && !arc.ok) (shot.notes ??= []).push(`Fired outside its ${arc.label} (${arc.why}) — allowed by the firing player / GM.`);
      else if (terrainRowBlock(seen, actor, weapon)) (shot.notes ??= []).push(`Fired although ${terrainRowBlock(seen, actor, weapon)} — allowed by the firing player / GM.`);
      shots.push(shot, ...(shot.more ?? [])); // … and the units its swarm missiles flew on to
      fired.push({ weapon, shot });
    }
    shielded = await endShield();
    hitBuilding = building ? await endBuildingTarget(rolls) : null;
  } finally {
    setShield(null);
    setBuildingTarget(null);
    endUnsaved();
    recorded = endRecording();
  }
  if (!shots.length) return;
  // Weapon-fire animations, on the scene or on the air and space map; visual only.
  if (shot) await animateAir(actor, targetActor, fired); else await animateVolley(attackerToken, target, fired);
  // One condensed card for the whole volley (tw-cards.mjs / tw-volley.hbs).
  const dir = dirList.find(d => d.key === result.direction)?.label;
  const tracksHeat = buildsHeat(actor);
  const card = volleyCard({
    title: run ? { strafe: 'Strafing Run', strike: 'Strike' }[run.type] ?? 'Attack Run' : shots.length === 1 ? `${shots[0].weaponName} Attack` : 'Weapons Fire',
    icon: 'fa-crosshairs',
    attackerName: actor.name, targetName,
    ctxLine: [result.range != null ? `Range ${result.range}` : '', targetName ? dir : '', facing?.twist ? `twisted ${facing.twist > 0 ? 'R' : 'L'}` : '', result.heat ? `heat +${result.heat}` : ''].filter(Boolean).join(' · '),
    round: roundLabel(),
    baseMods: shots[0].baseMods,
    shots,
    heat: tracksHeat ? shots.reduce((t, s) => t + num(s.heat), 0) : null,
    footer: ammoFooter(shots),
    alerts: [shielded?.alert, hitBuilding?.alert].filter(Boolean)
  });
  await ChatMessage.create({
    flags: { 'mech-foundry': withSummary(recorded, volleySummary(card, { ...summaryContext(), kind: 'fire', attacker: actor, target: targetActor })) },
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: card.title,
    content: await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-volley.hbs", card),
    rolls
  });
  if (fired.some(f => isArtilleryCannon(f.weapon))) await (await import("./tw-artillery.mjs")).settleBlasts();
  if (hitBuilding?.occupants) await postOccupantCard(building.name, hitBuilding.occupants);
  const collapse = shielded?.collapse ?? hitBuilding?.collapse;
  if (collapse) await collapseBuilding(collapse.uuid, { cfBefore: collapse.cfBefore });
}

const folded = new Set(); // sections closed in the fire dialog, for the next one this session
function keepFolds(form) {
  for (const d of form.querySelectorAll('details[data-fold]')) {
    if (folded.has(d.dataset.fold)) d.open = false;
    d.addEventListener('toggle', () => { folded[d.open ? 'delete' : 'add'](d.dataset.fold); });
  }
}

/**
 * Roll and resolve one weapon's shot with the fire dialog's values: spends
 * ammunition and records the shot for the heat phase, then on a hit rolls the
 * cluster table and hit locations. Returns the shot context (one line of the
 * volley card; see tw-cards.mjs). `swarm`: { size, seen } when these are swarm
 * missiles that missed their target and fly on (already paid for).
 */
async function resolveWeaponShot(actor, fired, target, result, rolls, swarm = null) {
  const up = skyward(actor, fired, unitNow(target?.actor) || null);
  let weapon = swarm ? { ...fired, clusterSize: swarm.size } : up.weapon;
  let targetName = target?.name || '';
  let targetActor = unitNow(target?.actor) || null;
  const mode = result.mode || attackMode(actor, targetActor);
  const baAttacker = isBattleArmor(actor);
  // How this weapon fires (Ultra / Rotary rate, LB-X ammunition, flamer mode).
  const kind = weaponKind(weapon);
  const fmode = result.modes?.[weapon.id] ?? fireModes(weapon, targetActor)[0]?.value ?? '';
  // Special munitions (inferno, semi-guided, precision, armor-piercing; see tw-weapons.mjs).
  const munition = munitionOf(weapon, fmode);
  // C3: the range bracket from the network mate closest to the target (the minimum range stays the attacker's own).
  const bRange = bracketRange(result.range, result.ew?.c3Range, weapon, mode, isInfantry(actor));
  const rb = up.no ? { bracket: 'doesn\'t reach what flies', mod: 0, inRange: false } : shotRange(mode, bRange, weapon, isInfantry(actor));
  weapon = weaponAtRange(weapon, rb.bracket);
  // An aimed shot: only with a weapon that can make one.
  const immobile = !!targetActor && isImmobile(targetActor), computer = unitGear(actor).tc.working;
  const aim = result.aim && canAim(weapon, fmode, immobile) ? result.aim : '';
  const stealth = stealthMod(targetActor, rb.bracket, actor);
  const weaponMods = [...autoAttackMods(actor, weapon, null).filter(m => WEAPON_SPECIFIC.includes(m.key)), ...aeroWeaponMods(weapon, targetActor)]
    .map(m => ({ label: m.label, value: m.value }));
  const autos = (result.auto || []).filter(m => !(mode === 'a2g' && result.a2gType === 'bomb' && BOMB_EXCLUDED.includes(m.key)))
    .map(m => ({ label: m.label, value: m.value }));
  // Modifiers shared by every weapon in the volley (the card's base to-hit) …
  const baseMods = [
    skillMod(actor, 'gunnery', result.gunnery),
    ...autos,
    { label: "Heat", value: result.heat },
    ...situationalMods(result, mode, actor, targetActor),
    { label: "Other", value: result.other }
  ].filter(m => m.value !== 0 || m.key === 'gunnery');
  // … and this weapon's own (the range bracket is always shown).
  const rangeLabel = `Range (${rb.bracket}${bRange !== result.range ? `, C3: ${result.ew?.c3Name || 'network'} at ${bRange}` : ''})`;
  const ownMods = [
    ...weaponMods,
    { label: rangeLabel, value: rb.mod },
    { label: `C3 through enemy ECM (${result.ew?.c3Jammed || 'jammed'})`, value: c3Toll(result, bRange, weapon, mode, isInfantry(actor), rb) },
    // An aimed shot picks a place above the cover.
    { label: 'Aimed above the cover', value: aim && targetActor?.type === 'mech' && result.terrain?.partialCover ? -1 : 0 },
    { label: 'Stealth armor', value: stealth },
    { label: 'Cluster ammunition', value: modeToHit(weapon, fmode) },
    ...munitionMods(weapon, fmode, result, targetActor),
    ...targetingMods(weapon, fmode, { computer, aim, immobile }),
    ...(result.lob?.mods ?? (isMortar(weapon) && mode === 'ground' ? [{ label: 'Mortar fired directly', value: 3 }] : [])),
    ...(mode === 'ground' ? rangeDependentMods(weapon, targetActor, result.range) : [])
  ].filter(m => m.value !== 0 || m.label === rangeLabel);
  const mods = [...baseMods, ...ownMods].filter(m => m.value !== 0 || m.key === 'gunnery');
  const baseTN = baseMods.reduce((t, x) => t + x.value, 0);
  const tn = mods.reduce((t, x) => t + x.value, 0);
  // Shells that come down on the target meet the cover its spotter sees, not what stands in front of the launcher.
  if (result.lob) result = { ...result, terrain: { ...result.terrain, partialCover: !!result.spotterMap?.partialCover } };
  // Semi-guided missiles come down past the cover of a TAG-designated target.
  else if (munition === 'semiguided' && !result.terrain?.solidCover && taggedThisTurn(targetActor, currentTurnKey())) result = { ...result, terrain: { ...result.terrain, partialCover: false } };

  // (A squadron rolls once for all its weapons of a kind: `given`; `astray`: one of those that miss; `plain`: the others of them.)
  const roll = result.given ?? await rolled("2d6");
  if (!result.given) rolls.push(roll);
  const dice = roll.dice[0]?.results?.map(r => r.result) ?? [];
  // Rotary autocannons jam on a low natural roll, after the shots fired; a failing caseless feed (`dud`) fires nothing.
  let balks = false;
  if (weapon.faultFail && rb.inRange && !result.repeat) { const fr = await rolled("2d6"); rolls.push(fr); balks = fr.total >= 9; }
  const jammed = !balks && rb.inRange && !result.plain && (jams(weapon, fmode, roll.total) || (!!weapon.faultJam && roll.total <= 3)), dud = balks || (jammed && (kind !== 'rotary' || (!!weapon.faultJam && !jams(weapon, fmode, roll.total))));
  const autoHit = !!result.building?.autoHit;
  const hit = rb.inRange && !dud && !result.astray && (autoHit || roll.total >= tn);
  const margin = roll.total - tn;
  const notes = [];
  if (result.aim && !aim) notes.push(`${weapon.name || 'This weapon'} can't make an aimed shot: fired normally.`);
  if (autoHit && rb.inRange && !jammed) notes.push(`${result.building.name}: automatic hit${num(weapon.clusterSize) > 0 ? ', every missile hits' : ''}.`);
  if (balks) notes.push(`${weapon.name} fails to fire: it is worn (9+ on 2D6).`);
  let wrecked = false;
  if (jammed && munition === 'caseless') {
    const br = await rolled("2d6");
    rolls.push(br);
    wrecked = br.total >= 8;
    notes.push(`Natural 2: the caseless feed breaks down. ${weapon.name} is ${wrecked ? 'destroyed' : 'out of action for the rest of the battle'} (${br.total}, 8+ destroys it).`);
  } else if (jammed) notes.push(`Natural ${roll.total}: ${weapon.name} JAMS${kind === 'rotary' ? ' after these shots — Unjam on the Combat tab (2D6 ≥ Gunnery + 3)' : ' for the rest of the battle'}.`);

  // The weapon fired (an out-of-range shot can't be declared, so it doesn't
  // count): spend its shots of ammunition and record the heat for the heat phase.
  let ammoLine = null, ammoLeft = null;
  // A Streak launcher that misses never fires: no ammunition, no heat.
  let shots = balks || (weapon.streak && !hit) ? 0 : shotsFor(weapon, fmode);
  if (rb.inRange && !swarm && !result.repeat) {
    const upd = {};
    const weapons = foundry.utils.deepClone(actor.system.weapons || []);
    const w = weapons.find(x => x.id === weapon.id);
    if (w && shots > 0 && weaponTracksAmmo(actor, weapon)) {
      // LB-X cluster rounds and special munitions come from their own counts when the sheet tracks them.
      const field = ammoField(w, fmode);
      const before = num(w[field]);
      keepLoad(w);
      shots = Math.max(1, Math.min(shots, before));
      w[field] = Math.max(0, before - shots);
      const ammoName = munition ? `${w.ammoType || weapon.name} ${MUNITIONS[munition].label}` : field === 'clusterAmmo' ? `${w.ammoType || weapon.name} cluster` : w.ammoType;
      ammoLine = `${ammoName}: ${before} → ${w[field]} shots left${shots > 1 ? ` (${shots} fired)` : ''}`;
      ammoLeft = w[field];
      // The air battle tells what each side used (tw-air.mjs).
      if (isAero(actor) && currentTurnKey()) upd['flags.mech-foundry.shots'] = shotsFlag(actor, currentTurnKey(), munition ? roundName(w, munition) : roundName(w, field === 'clusterAmmo' ? 'cluster' : null), shots);
    }
    if (w && jammed) w.jammed = true;
    if (w && wrecked) w.destroyed = true;
    if (w && weapon.oneShot) w.spent = true;
    if (w && weapon.charged) { w.capCharge = ''; notes.push('The capacitor lets go: +5 damage, +5 heat.'); }
    // An array: a round from each of its machine guns, which have fired with it.
    for (const id of weapon.array ?? []) { const g = weapons.find(x => x.id === id); if (g) g.ammo = Math.max(0, num(g.ammo) - 1); }
    if (weapon.array) ammoLine = `${weapon.array.length} machine guns, 1 round each`;
    if (w && ((shots > 0 && weaponTracksAmmo(actor, weapon)) || jammed || weapon.oneShot || weapon.charged || weapon.array)) upd['system.weapons'] = weapons;
    if (weapon.streak && !hit) notes.push('No lock: the Streak launcher doesn\'t fire (no ammunition or heat).');
    const list = Object.entries(firedThisTurn(actor)).map(([id, heat]) => ({ id, heat }));
    list.push({ id: weapon.id, heat: num(weapon.heat) * shots }, ...(weapon.array ?? []).map(id => ({ id, heat: 0 })));
    upd['flags.mech-foundry.fired'] = { key: currentTurnKey(), list };
    // An air-to-ground attacker is easier to hit this turn (−3 for its targets).
    if (mode === 'a2g' && currentTurnKey()) upd['flags.mech-foundry.aeroTurn'] = { ...aeroTurnState(actor), airToGround: true, key: currentTurnKey() };
    if (actor.isOwner || game.user.isGM) await writeDoc(actor, upd);
  }

  // Guided missiles go for a unit of their own side that carries a Nemesis pod and stands in the way.
  if (hit && targetActor && mode === 'ground' && (munition === 'semiguided' || (!munition && ['artemis4', 'narc'].includes(weapon.guidance)))) {
    const lured = nemesisBetween(actor, target);
    if (lured) {
      notes.push(`${lured.name} carries a Nemesis pod in the line of fire: the missiles meant for ${targetName} strike it instead.`);
      const c = actorToken(actor).token.center;
      target = lured; targetActor = unitNow(lured.actor); targetName = lured.name || lured.actor.name;
      result = { ...result, direction: attackSide(targetActor, tokenFacing(lured.document ?? lured), lured.center, c), terrain: { ...result.terrain, partialCover: false }, aim: '' };
    }
  }

  // On a hit: cluster weapons roll the Cluster Hits Table for the number of
  // sub-munitions, then group damage by the weapon's type (5-point groups or
  // each missile); each group rolls its own hit location.
  let hitResult = null;
  const perHit = num(weapon.damage);
  const clusterSize = num(weapon.clusterSize);
  // Swarm missiles: those that don't strike this target fly on (a platoon takes them all).
  const swarmOf = munition === 'swarm' && rb.inRange && targetActor && mode === 'ground' ? { left: hit ? 0 : clusterSize * (baAttacker ? liveTroopers(actor) : 1) } : null;
  // Conventional infantry targets take trooper losses rather than location
  // damage; standing in Clear terrain (no terrain to-hit modifier) doubles them.
  const platoonTarget = targetActor?.type === 'infantry', plasma = plasmaEffect(weapon);
  const clear = platoonTarget && mode !== 'aero' && (result.terrain?.targetWoods ?? 'none') === 'none' && !result.terrain?.partialCover && result.terrain?.inOpen !== false;
  // Fired at the ground: does it burn (tw-fire.mjs)?
  if (munition === 'thunder' && target?.ground?.mines && rb.inRange) {
    const { thunder } = await import("./tw-mines.mjs");
    const line = await thunder(target, clusterSize * (baAttacker ? liveTroopers(actor) : 1), { hit, margin }, rolls);
    if (hit) hitResult = { special: 'mines', hasTarget: false, targetName, applied: true, groups: [], note: line };
    else notes.push(line);
  } else if (target?.ground?.smoke && rb.inRange) {
    const { missileSmoke } = await import("./tw-smoke.mjs");
    const line = await missileSmoke(target, clusterSize * perHit * (baAttacker ? liveTroopers(actor) : 1), { hit }, rolls);
    if (hit) hitResult = { special: 'smoke', hasTarget: false, targetName, applied: true, groups: [], note: line };
    else notes.push(line);
  } else if (hit && target?.ground?.sweep) {
    const { sweepFields } = await import("./tw-mines.mjs");
    const lines = await sweepFields(target.ground.scene, target.ground.p, 5, rolls);
    hitResult = { special: 'mines', hasTarget: false, targetName, applied: true, groups: [], note: lines.join(' ') || 'No mines go up.' };
  } else if (hit && target?.ground) {
    hitResult = { special: 'fire', hasTarget: false, targetName, applied: true, groups: [], note: await tryIgnite(target.ground.scene, target.ground.p, weapon, munition, rolls) };
  // Narc / TAG: no damage — a pod attaches, or the target is designated this turn.
  } else if (hit && kind === 'narc' && targetActor && await shotDown(targetActor, targetName, rolls, notes)) {
    hitResult = { special: 'narc', hasTarget: true, targetName, applied: true, groups: [], note: 'The pod is shot down.' };
  } else if (hit && (kind === 'narc' || kind === 'tag') && targetActor) {
    const key = currentTurnKey(), pod = kind === 'narc' ? POD_KINDS[fmode] ? fmode : 'homing' : '';
    if (pod === 'explosive') {
      const damage = isINarc(weapon) ? 6 : 4;
      hitResult = { total: damage, ...await resolveDamageAgainst(targetActor, result.direction, [damage], rolls, targetName, { kind: 'missile', partialCover: !!result.terrain?.partialCover && targetActor.type === 'mech' }) };
    } else {
      let applied = true, where = '';
      if (pod) {
        // A pod on a 'Mech sits on a location, and goes with it.
        let loc = '';
        if (targetActor.type === 'mech') {
          const lr = await rollMechLocation(result.direction);
          rolls.push(lr.roll);
          loc = lr.loc;
          while (locationGone(targetActor, loc) && MECH_TRANSFER[loc]) loc = MECH_TRANSFER[loc];
          where = ` (${MECH_LOC_LABEL[loc].toLowerCase()})`;
        }
        applied = await writeUnit(targetActor, { 'flags.mech-foundry.narc': [...narcPods(targetActor, null), { by: actor.name, weapon: weapon.name, kind: pod, ...(loc ? { loc } : {}) }] });
      } else if (key) applied = await writeUnit(targetActor, { 'flags.mech-foundry.tagged': { key, by: actor.name } });
      hitResult = { special: kind, hasTarget: true, targetName, applied, groups: [],
        note: pod ? `${/^[aeiou]/i.test(POD_KINDS[pod].label) ? 'An' : 'A'} ${POD_KINDS[pod].label.replace(/^(Homing|Explosive|Haywire|Nemesis)/, (m) => m === 'Nemesis' ? m : m.toLowerCase())} attaches to ${targetName}${where}: ${POD_KINDS[pod].tip}.`
          : `${targetName} is TAG-designated this turn (semi-guided / homing munitions).` };
    }
  } else if (hit && plasma?.noDamage && tracksHeat(targetActor)) {
    // A plasma cannon only heats up a unit that tracks heat.
    const p = await plasmaHeat(targetActor, plasma, rolls, notes);
    hitResult = { special: 'heat', heat: p.heat, hasTarget: true, targetName, applied: p.applied, groups: [], note: p.note };
  } else if (hit && munition === 'inferno') {
    hitResult = await infernoHit(actor, weapon, target, result, rolls, notes);
  } else if (hit && isMineLauncher(weapon) && targetActor) {
    hitResult = await mineHit(actor, weapon, targetActor, targetName, rolls, notes);
  } else if (hit && actor.type === 'infantry' && !weapon.fieldGun && fmode === 'heat' && tracksHeat(targetActor)) {
    // Flame-based infantry weapons: heat instead of damage.
    const pd = await platoonAttackDamage(actor, rolls, clusterHits), h = await enemyHeat(targetActor, pd.total, 'Flames', notes);
    hitResult = { special: 'heat', heat: h.heat, baFire: pd, hasTarget: true, targetName, applied: h.applied, groups: [], note: h.note };
  } else if (hit && actor.type === 'infantry' && !weapon.fieldGun) {
    // A platoon: Cluster Hits Table by troopers → Generic Conventional Infantry Damage Table.
    const pd = await platoonAttackDamage(actor, rolls, clusterHits), ride = result.range === 0 ? beastOf(actor) : null; // animals fight in their own hex
    let frag;
    if (ride?.extra && !platoonTarget) {
      pd.total += ride.extra;
      pd.groups = twoGroups(pd.total);
      notes.push(`${ride.label}s: +${ride.extra} damage.`);
    }
    if (platoonTarget) {
      let dmg = pd.total;
      if (ride?.burst) {
        const r = await rolled(`${ride.burst}d6`);
        rolls.push(r);
        dmg += r.total;
        notes.push(`${ride.label}s against infantry: +${ride.burst}D6 = ${r.total}.`);
      }
      const extra = [];
      const own = platoonProfile(actor.system);
      if (own ? own.burst : actor.system?.weaponType === 'mg') {
        const r = await rolled("1d6");
        rolls.push(r);
        dmg += r.total;
        extra.push(`${own ? 'Heavy burst weapons' : 'Machine gun platoon'} against infantry: +1D6 = ${r.total}`);
      }
      frag = await resolvePlatoonHit(targetActor, { infantryDamage: dmg, clear }, rolls);
      frag.lines = [...extra, ...frag.lines];
    } else {
      const stopped = !!platoonProfile(actor.system)?.nonPen;
      if (stopped) notes.push(`${actor.name}'s weapons can't penetrate armor: no damage.`);
      frag = pd.groups.length && !stopped
        ? await resolveDamageAgainst(targetActor, result.direction, pd.groups, rolls, targetName, { partialCover: !!result.terrain?.partialCover && targetActor?.type === 'mech' })
        : { groups: [], applied: true, hasTarget: !!targetActor, targetName };
    }
    hitResult = { baFire: pd, total: pd.total, ...frag };
  } else if (hit && platoonTarget) {
    hitResult = await platoonHitFrom(actor, weapon, targetActor, clear, rolls, munition);
  } else if (hit && munition === 'frag') {
    hitResult = { total: 0, groups: [], applied: true, hasTarget: !!targetActor, targetName };
    notes.push('Fragmentation missiles only hurt conventional infantry.');
  } else if (hit && baAttacker && (perHit > 0 || weapon.ap)) {
    // Battle armor: every live trooper fires; the Cluster Hits Table (by troopers,
    // or troopers × launcher size for missiles) says how many hit.
    const ba = await baAttackHits(actor, weapon, rolls, clusterHits);
    const frag = ba.groups.length
      ? await resolveDamageAgainst(targetActor, result.direction, ba.groups, rolls, targetName, {
        partialCover: !!result.terrain?.partialCover && targetActor?.type === 'mech', kind: weapon.ap ? '' : damageKind(weapon, munition ?? ''),
        specialCrit: munition === 'tandem' ? TANDEM : null
      })
      : { groups: [], applied: true, hasTarget: !!targetActor, targetName };
    hitResult = { baFire: ba, total: ba.total, ...frag };
    if (kind === 'flamer' && tracksHeat(targetActor) && ba.hits) notes.push((await enemyHeat(targetActor, flamerHeat(weapon) * ba.hits, 'Flamers', notes)).note);
  } else if (hit && (perHit > 0 || (plasma && targetActor))) {
    const kindOf = damageKind(weapon, munition ?? '');
    let clusterInfo = null;
    // Fléchettes do half damage to anything but conventional infantry.
    let total = munition === 'flechette' ? Math.floor(perHit / 2) : perHit;
    if (munition === 'flechette') notes.push(`Fléchettes: half damage (${total}) to anything but conventional infantry.`);
    let groupSizes = [total];
    // Plasma against anything that doesn't track heat: more damage, in 5-point groups (fire-resistant suits get none of the extra).
    if (plasma && targetActor && !tracksHeat(targetActor) && !(targetActor.type === 'battle_armor' && fireResistant(targetActor.system))) {
      const pr = await rolled(plasma.extra);
      rolls.push(pr);
      total += pr.total;
      groupSizes = groupDamage(total);
      notes.push(`Plasma against a unit that doesn't track heat: ${perHit ? `${perHit} + ` : ''}${plasma.extra} = ${total} damage.`);
    }
    // What rolls on the Cluster Hits Table: missiles, Ultra / Rotary shots, LB-X pellets.
    const autoShots = (kind === 'ultra' || kind === 'rotary') && shots > 1;
    const flak = munition === 'flak', pellets = (kind === 'lbx' && fmode === 'cluster') || flak;
    const size = autoShots ? shots : flak ? acSize(weapon) : pellets ? lbxSize(weapon) : clusterSize;
    const noun = weapon.array ? 'machine guns' : autoShots ? 'shots' : flak ? 'fragments' : pellets ? 'pellets' : 'missiles';
    if (size > 0 && (autoShots || pellets || clusterSize > 0)) {
      // Cluster-roll modifiers: Artemis / Narc guidance, then the target's AMS.
      // Artemis needs to see the target: no bonus for indirect fire.
      const blind = !!result.lob && !munition && (/^artemis/.test(weapon.guidance || '') || (weapon.guidance === 'narc' && narcPods(targetActor).length > 0));
      const cMods = guidanceMods(weapon, targetActor, result.ew, munition, { indirect: !!result.lob, tagged: taggedThisTurn(targetActor, currentTurnKey()), apollo: hasApollo(actor, weapon) });
      const lost = blind ? `${/^artemis/.test(weapon.guidance) ? 'Artemis' : 'A Narc pod'} gives no bonus to indirect fire.` : guidanceLost(weapon, targetActor, result.ew, munition);
      if (lost) notes.push(lost);
      if (weapon.array) cMods.push({ label: 'Machine gun array', value: 2 });
      if (weapon.faultCluster) cMods.push({ label: 'Jury-rigged', value: weapon.faultCluster });
      if (munition === 'acid') cMods.push({ label: 'Acid missiles', value: -1 });
      let ams = null;
      const hull = isShip(targetActor);
      // A lone missile is shot down or it isn't.
      const lone = size === 1 && isMissileAttack(weapon), downed = lone && !hull && await shotDown(targetActor, targetName, rolls, notes);
      if (!lone && !hull && isMissileAttack(weapon) && (ams = readyAMS(targetActor, currentTurnKey()))) cMods.push({ label: `${targetName}'s ${ams.name}`, value: -4 });
      // An Angel suite breaks a Streak launcher's lock: it hits like any other (core rulebook p. 187).
      const locked = !!weapon.streak && !result.ew?.angelECM;
      if (weapon.streak && !locked) notes.push('Enemy Angel ECM: the Streak missiles roll for how many hit.');
      let missiles, cRoll = null;
      if (downed) missiles = 0;
      else if ((locked && !ams) || autoHit) {
        // Streak launchers only fire on a lock: every missile hits (and every shot at an adjacent building).
        missiles = size;
      } else {
        const natural = locked ? 11 : (cRoll = await rolled("2d6"), rolls.push(cRoll), cRoll.total);
        // Anti-missile fire that takes the roll below 2 leaves nothing of the salvo.
        missiles = ams && natural + cMods.reduce((t, m) => t + m.value, 0) < 2 ? 0 : clusterHits(size, clusterRollTotal(natural, cMods));
      }
      const each = pellets ? 1 : perHit;
      total = missiles * each;
      clusterInfo = { size, missiles, perHit: each, total, noun, streak: locked && !ams, mods: cMods,
        rollTotal: cRoll?.total ?? (locked ? 11 : null), modifiedTotal: cRoll || locked ? clusterRollTotal(cRoll?.total ?? 11, cMods) : null,
        dice: cRoll?.dice[0]?.results?.map(r => r.result) ?? [] };
      groupSizes = autoShots ? Array(missiles).fill(perHit) : pellets && !flak ? Array(missiles).fill(1) : groupDamage(total, flak ? 5 : ['acid', 'tandem'].includes(munition) ? Math.max(1, perHit) : clusterGroupSize(weapon));
      if (swarmOf) swarmOf.left = Math.max(0, size - missiles);
      if (ams) await spendAMS(targetActor, ams, notes);
    }
    // A ship's point defense takes points off a missile attack.
    if (isShip(targetActor) && isMissileAttack(weapon)) {
      const pd = pointDefense(targetActor, airShot(targetActor, actor)?.angle ?? ''), spend = pointDefenseUpdate(targetActor, pd);
      if (spend) { await writeUnit(targetActor, spend); notes.push(`Point defense stops ${Math.min(pd.points, total)} of ${total} (${pd.bays.map(b => b.name).join(', ')}).`); total = Math.max(0, total - pd.points); groupSizes = total ? groupDamage(total) : []; }
    }
    const frag = await resolveDamageAgainst(targetActor, result.direction, groupSizes, rolls, targetName, {
      partialCover: mode !== 'aero' && !!result.terrain?.partialCover && targetActor?.type === 'mech', kind: kindOf, aim,
      below: !!result.hull, sameSpot: !!weapon.array, air: { lucky: roll.total === 12 && !result.plain, capital: !!weapon.capital, by: actor?.uuid ?? '' },
      ...(result.legsOnly && targetActor?.type === 'mech' ? { locationRoller: (await import("./tw-physical.mjs")).rollKickLocation } : {}),
      hullDown: mode === 'ground' && !!result.terrain?.targetFortified && !!targetActor?.system?.conditions?.hullDown,
      specialCrit: munition === 'ap' ? { mod: apCritMod(weapon), label: 'Armor-piercing' } : munition === 'tandem' ? TANDEM : null
    });
    hitResult = { cluster: !!clusterInfo, clusterInfo, total, ...frag };
    // … and heat to one that does (not when it struck the cover).
    if (plasma && tracksHeat(targetActor) && !frag.groups?.some(g => g.covered)) notes.push((await plasmaHeat(targetActor, plasma, rolls, notes)).note);
    // A flamer burns and heats at once.
    if (kind === 'flamer' && tracksHeat(targetActor) && !frag.groups?.some(g => g.covered)) notes.push((await enemyHeat(targetActor, flamerHeat(weapon), weapon.name || 'Flamer', notes)).note);
  }

  if (hit && isTaser(weapon) && targetActor && hitResult && !hitResult.lines) await taserEffect(targetActor, { suit: baAttacker, troopers: (hitResult.groups ?? []).map(g => g.trooper).filter(Boolean), rolls, notes });

  // An artillery cannon's shell goes off where it lands: on the target's hex, or half its margin of failure away.
  if (rb.inRange && !dud && isArtilleryCannon(weapon) && mode === 'ground' && target?.center) {
    const { cannonShell } = await import("./tw-artillery.mjs");
    hitResult = await cannonShell(actor, weapon, target, { hit, margin }, rolls, notes);
  }
  // A miss from next to a unit inside a building hits the building (TW p. 171).
  // (A Streak without a lock never fired.)
  if (!hit && rb.inRange && !dud && !weapon.streak && result.missIntoBuilding && perHit > 0 && activeShield()) {
    // Inferno missiles do 2 to a building each.
    const each = munition === 'inferno' ? 2 : perHit;
    let dmg = each * Math.max(1, shotsFor(weapon, fmode));
    if (clusterSize > 0) {
      const cr = await rolled("2d6");
      rolls.push(cr);
      dmg = clusterHits(clusterSize, cr.total) * each;
    }
    if (shieldMiss(targetActor, dmg)) notes.push(`Missed: the building takes ${dmg}.`);
  }

  // … and one at a unit standing in woods or fields can set them alight.
  if (!hit && rb.inRange && !dud && !weapon.streak && mode === 'ground' && targetActor && !airborne(targetActor)) {
    const line = await strayFire(target, weapon, munition, rolls);
    if (line) notes.push(line);
  }

  const more = swarmOf?.left > 0 ? await swarmOn(actor, fired, target, result, rolls, { size: swarmOf.left, seen: [...(swarm?.seen ?? []), target.actor.uuid] }, notes) : [];

  return {
    more, weaponName: `${weapon.name || 'Weapon'}${swarm ? ` (${swarm.size} swarm missile${swarm.size === 1 ? '' : 's'} left)` : ''}`,
    location: weapon.location || weapon.arc || '',
    targetName, mods, baseMods, weaponMods: ownMods, baseTN, tn, dice, rollTotal: roll.total,
    hit, automatic: autoHit && hit, margin: Math.abs(margin), outOfRange: !rb.inRange, jammed, fireMode: fmodeLabel(weapon, fmode, targetActor),
    damage: perHit, heat: rb.inRange && !swarm && !result.repeat ? num(weapon.heat) * shots : 0, ammoLine, ammoLeft, hitResult, notes
  };
}

/** One fighter's shot at another from there (tw-air-detail.mjs): what resolveWeaponShot returns. */
export function aeroShot(actor, weapon, target, { range, side, rolls = [] }) {
  const auto = [...autoAttackMods(actor, null, target).filter(m => !WEAPON_SPECIFIC.includes(m.key)), ...aeroAttackMods(actor, target)];
  return resolveWeaponShot(actor, weapon, { name: target.name, actor: target }, { mode: 'aero', auto, heat: heatToHitMod(actor), range, direction: side, terrain: {}, other: 0, modes: {}, ew: {} }, rolls);
}

/** One weapon of a squadron's volley (tw-squad.mjs), its roll given. */
export const squadShot = (actor, weapon, target, result, rolls) => resolveWeaponShot(actor, weapon, { name: target.name, actor: target }, result, rolls);

/** One weapon of a landed DropShip against a target (tw-landed.mjs): what resolveWeaponShot returns. Her bays see to rounds and heat. */
export function groundShot(actor, weapon, target, { range, side, map = null, auto = [], other = 0, strike = false }, rolls = []) {
  return resolveWeaponShot(actor, weapon, target, { mode: strike ? 'a2g' : 'ground', a2gType: strike || 'strike', repeat: true, auto, heat: 0, range, direction: side, other, modes: {}, ew: {},
    terrain: map ? { lightWoods: map.lightWoods, heavyWoods: map.heavyWoods, targetWoods: map.targetWoods, partialCover: map.partialCover, solidCover: map.solidCover, secondary: 'none', inOpen: map.inOpen, extras: map.extras ?? [], extra: null, targetFortified: !!map.targetFortified } : {} }, rolls);
}
/** One weapon in a battle that is worked out (ground-sheets.mjs), with its rounds and heat. `auto`: what every weapon shares. */
export function fieldShot(actor, weapon, target, { range, side, auto = [], terrain = {}, other = 0 }, rolls = []) {
  return resolveWeaponShot(actor, weapon, target, { mode: 'ground', auto, heat: heatToHitMod(actor), range, direction: side, other, modes: {}, ew: {}, terrain: { secondary: 'none', extras: [], extra: null, ...terrain } }, rolls);
}
/** The modifiers of an attack that every weapon shares. */
export const sharedMods = (actor, targetActor) => autoAttackMods(actor, null, targetActor).filter(m => !WEAPON_SPECIFIC.includes(m.key));
/** What it needs: { tn, oor, bracket, chance }; `extra`: what every weapon shares. */
export function groundNumber(actor, weapon, targetActor, { range, extra = 0, strike = false }) {
  return previewTN({ gunnery: gunneryFor(actor), autoSum: extra, heat: 0, range, other: 0, terrain: 0 }, weaponPreviewRow(actor, weapon, targetActor, strike ? 'a2g' : 'ground'));
}

const TANDEM = { mod: -2, label: 'Tandem-charge' };

/** A unit of the attacker's own side with a Nemesis pod, on the line to the target; the closest one, or null. */
function nemesisBetween(actor, target) {
  const { token } = actorToken(actor), a = token?.center, b = target?.center, px = pxPerHexNow();
  if (!a || !b) return null;
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  return (canvas.tokens?.placeables ?? []).filter(t => t !== token && t !== target && t.actor && t.center && !opposed(t, token) && narcPods(t.actor, 'nemesis').length).map(t => {
    const at = L ? ((t.center.x - a.x) * (b.x - a.x) + (t.center.y - a.y) * (b.y - a.y)) / L : 0, off = L ? Math.abs((t.center.x - a.x) * (b.y - a.y) - (t.center.y - a.y) * (b.x - a.x)) / L : 0;
    return { t, at, off };
  }).filter(x => x.at > 0 && x.at < L && x.off <= px / 2).sort((p, q) => p.at - q.at)[0]?.t ?? null;
}
const pxPerHexNow = () => sceneHexPixels(canvas.scene);

/**
 * Swarm missiles that missed look for another unit: one in the target's hex,
 * else one next to it, friend or foe, at random; each unit once. Enemy ECM over
 * the hex ends their flight. The new target's own movement and terrain count.
 */
async function swarmOn(actor, weapon, target, result, rolls, swarm, notes) {
  const { token } = actorToken(actor), px = pxPerHexNow(), c = target.center, n = `${swarm.size} swarm missile${swarm.size === 1 ? '' : 's'}`;
  if (!token?.center || !c) return [];
  const near = (canvas.tokens?.placeables ?? []).filter(t => t !== token && t.actor && t.center && !swarm.seen.includes(t.actor.uuid) && ['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry'].includes(t.actor.type)
    && !attachment(t.actor) && !unitDestroyed(t.actor)).map(t => ({ t, d: Math.hypot(t.center.x - c.x, t.center.y - c.y) })).filter(x => x.d <= px * 1.5);
  const pool = near.some(x => x.d <= px / 2) ? near.filter(x => x.d <= px / 2) : near;
  if (!pool.length) { notes.push(`${n} find nothing else to strike.`); return []; }
  if (result.ew?.narcECM) { notes.push(`Enemy ECM over the target: the other ${n} are lost.`); return []; }
  let pick = 0;
  if (pool.length > 1) { const r = await rolled(`1d${pool.length}`); rolls.push(r); pick = Math.min(pool.length, r.total) - 1; }
  const next = pool[pick].t, own = new Set(autoAttackMods(actor, null, null).map(m => m.key));
  const map = mapAttackTerrain(actor, next.actor, token.center, next.center, { attackerElevation: unitElevation(actor, token.document), targetElevation: unitElevation(next.actor, next.document) });
  notes.push(`${n} fly on to ${next.name || next.actor.name}.`);
  const shot = await resolveWeaponShot(actor, weapon, next, {
    ...result, aim: '', missIntoBuilding: false, building: null, spotterMap: null, lob: result.lob ? { ...result.lob, mods: result.lob.mods.filter(m => !/terrain/i.test(m.label)) } : null,
    auto: [...result.auto.filter(m => own.has(m.key)), ...autoAttackMods(actor, null, next.actor).filter(m => !own.has(m.key) && !WEAPON_SPECIFIC.includes(m.key)).map(({ key, label, value }) => ({ key, label, value }))],
    direction: attackSide(next.actor, tokenFacing(next.document ?? next), next.center, token.center),
    terrain: map ? { lightWoods: map.lightWoods, heavyWoods: map.heavyWoods, targetWoods: map.targetWoods, partialCover: map.partialCover, secondary: 'none', inOpen: map.inOpen, extras: map.extras ?? [], extra: null, targetFortified: !!map.targetFortified } : result.terrain,
    ew: { ...result.ew, narcECM: !!electronicWarfare(token, next)?.narcECM }
  }, rolls, swarm);
  return [shot, ...(shot.more ?? [])];
}

/** "Double rate" / "4 shots" / "Cluster (−1)" / "Inferno" for the card, or ''. */
function fmodeLabel(weapon, fmode, targetActor) {
  const m = munitionOf(weapon, fmode);
  if (m) return MUNITIONS[m].label;
  if (weaponKind(weapon) === 'lbx') return fmode === 'cluster' ? 'Cluster (−1)' : '';
  const modes = fireModes(weapon, targetActor);
  return modes.length > 1 && fmode !== modes[0].value && fmode !== 'std' ? (modes.find(m => m.value === fmode)?.label ?? '').replace(/\s*\(\d+\)$/, '') : '';
}

/** To-hit modifiers from a weapon's special munition in this attack (tw-weapons.mjs munitionToHit). */
function munitionMods(weapon, fmode, result, targetActor) {
  const targetMove = (result?.auto || []).filter(m => m.key === 'targetMove').reduce((t, m) => t + num(m.value), 0);
  const flying = !!targetActor && ((isAero(targetActor) && num(targetActor.system.flight?.altitude) > 0) || (targetActor.type === 'ground_vehicle' && targetActor.system.movementType === 'vtol' && num(targetActor.system.elevation) >= 1));
  const t = result?.terrain ?? {}, cover = !!t.partialCover && !t.solidCover;
  return munitionToHit(weapon, fmode, { targetMove, flying, tagged: taggedThisTurn(targetActor, currentTurnKey()), cover, target: targetActor, ew: result?.ew,
    terrain: terrainMods({ ...t, partialCover: false, secondary: 'none' }).reduce((n, m) => n + m.value, 0), indirect: !!result?.lob || (!!result?.spotter && firesIndirectly(weapon)) });
}

/** +1 for every range bracket a C3 network gains while enemy ECM jams it. */
function c3Toll(result, c3At, weapon, mode, infantry, rb = shotRange(mode, c3At, weapon, infantry)) {
  if (!result.ew?.c3Jammed || c3At === result.range) return 0;
  return Math.max(0, Math.round((shotRange(mode, result.range, weapon, infantry).mod - rb.mod) / 2));
}

/** Apollo fire control working next to an MRM launcher? */
const hasApollo = (actor, weapon) => (actor.system?.critSlots?.[mechWeaponLocation(weapon)] ?? []).some(x => /apollo/i.test(x?.name ?? '') && !x.hit);

/** An anti-missile system takes on a lone missile (Thunderbolt, Narc pod): 4+ on 1D6 brings it down. */
async function shotDown(targetActor, targetName, rolls, notes) {
  const ams = readyAMS(targetActor, currentTurnKey());
  if (!ams) return false;
  const r = await rolled("1d6"), down = r.total >= 4;
  rolls.push(r);
  await spendAMS(targetActor, ams, notes, `rolls ${r.total}: the missile ${down ? 'is shot down' : 'gets through'} (4+)`);
  return down;
}

/** Heat a plasma weapon adds to the unit it hits: { heat, applied, note }. */
async function plasmaHeat(targetActor, plasma, rolls, notes) {
  const r = await rolled(plasma.heat);
  rolls.push(r);
  return enemyHeat(targetActor, plasma.half ? Math.ceil(r.total / 2) : r.total, 'Plasma', notes);
}

/**
 * Inferno SRMs hit (MegaMek deliverInfernoMissiles): the cluster roll gives the
 * missiles (all of them against conventional infantry or an automatic hit), a
 * battle armor unit's troopers all firing theirs; no damage — heat to a 'Mech or fighter, critical rolls at −2 on a vehicle,
 * 1 damage per 3 missiles to battle armor, a location of a ProtoMech per 3 missiles, 3 troopers per missile, 2 damage per
 * missile to a building.
 */
export async function infernoHit(actor, weapon, target, result, rolls, notes) {
  const targetActor = unitNow(target?.actor) || null;
  const targetName = target?.name || '';
  const troopers = isBattleArmor(actor) ? firingTroopers(actor, weapon) : 1;
  const size = (num(weapon.clusterSize) || 1) * troopers;
  if (troopers > 1) notes.push(`${troopers} troopers × ${num(weapon.clusterSize) || 1} = ${size} missiles.`);
  const cMods = [];
  let ams = null;
  if (!result.mines && (ams = readyAMS(targetActor, currentTurnKey()))) cMods.push({ label: `${targetName}'s ${ams.name}`, value: -4 });
  let missiles = size;
  const cRolls = [];
  if (!result.building?.autoHit && targetActor?.type !== 'infantry') {
    // More than 30 missiles (a battle armor volley) roll on more than one column.
    missiles = 0;
    for (const column of missileColumns(size)) {
      const cr = await rolled("2d6");
      rolls.push(cr);
      cRolls.push(cr);
      missiles += ams && cr.total - 4 < 2 ? 0 : clusterHits(column, clusterRollTotal(cr.total, cMods));
    }
  }
  if (ams) await spendAMS(targetActor, ams, notes);
  const clusterInfo = { size, missiles, perHit: 0, total: 0, noun: 'inferno missiles', streak: false, mods: cMods,
    rollTotal: cRolls.map(r => r.total).join(' / ') || null, modifiedTotal: cRolls.map(r => clusterRollTotal(r.total, cMods)).join(' / ') || null,
    dice: cRolls.flatMap(r => r.dice[0]?.results?.map(x => x.result) ?? []) };
  const base = { cluster: true, clusterInfo, total: 0, hasTarget: !!targetActor, targetName, applied: true, groups: [] };
  // A building: 2 per missile.
  if (!targetActor) {
    if (!activeBuildingTarget()) return base;
    const frag = await resolveDamageAgainst(null, result.direction, [2 * missiles], rolls, targetName);
    return { ...base, ...frag, total: 2 * missiles };
  }
  const tt = targetActor.type;
  if (tracksHeat(targetActor)) {
    // 2 heat a missile, wherever it strikes (no hit location: cover doesn't help).
    const h = await enemyHeat(targetActor, 2 * missiles, 'Infernos', notes);
    return { ...base, special: 'heat', heat: h.heat, applied: h.applied, note: missiles ? h.note : `No inferno missiles reach ${targetName}.` };
  }
  // A conventional fighter: a point of its structure for every three missiles (Total Warfare p. 142).
  if (targetActor.system.conventional) {
    const si = targetActor.system.structuralIntegrity ?? {}, lost = Math.floor(missiles / 3), value = Math.max(0, num(si.value) - lost), applied = lost ? await writeUnit(targetActor, { 'system.structuralIntegrity': { ...si, value } }) : true;
    return { ...base, special: 'heat', heat: 0, applied, note: `${missiles} inferno missile${missiles === 1 ? '' : 's'}: ${lost} off ${targetName}'s Structural Integrity${lost && !value ? ', and it breaks up' : ''}.` };
  }
  if (tt === 'ground_vehicle') {
    notes.push(`Infernos: ${missiles} critical roll${missiles === 1 ? '' : 's'} at −2 against ${targetName}.`);
    const frag = await resolveDamageAgainst(targetActor, result.direction, Array(missiles).fill(0), rolls, targetName, { noIntercept: true, specialCrit: { mod: -2, always: true, label: 'Inferno' } });
    return { ...base, ...frag, total: 0 };
  }
  if (tt === 'protomech') {
    const burn = Math.floor(missiles / 3);
    notes.push(`Infernos: ${missiles} missile${missiles === 1 ? '' : 's'} — ${burn} location${burn === 1 ? '' : 's'} burned away (1 per 3 missiles).`);
    if (!burn) return base;
    return { ...base, ...await resolveProtoDamage(targetActor, [], rolls, { burn }), total: 0 };
  }
  if (tt === 'battle_armor') {
    if (fireResistant(targetActor.system)) { notes.push(`Infernos have no effect on ${targetName}: fire-resistant armor.`); return base; }
    const pts = Math.floor(missiles / 3);
    notes.push(`Infernos: ${missiles} missile${missiles === 1 ? '' : 's'} — ${pts} point${pts === 1 ? '' : 's'} of damage (1 per 3 missiles).`);
    if (!pts) return base;
    const frag = await resolveDamageAgainst(targetActor, result.direction, Array(pts).fill(1), rolls, targetName);
    return { ...base, ...frag, total: pts };
  }
  if (tt === 'infantry') {
    const frag = await resolvePlatoonHit(targetActor, { infantryDamage: 3 * missiles }, rolls);
    frag.lines = [`Infernos: all ${missiles} missiles hit, 3 each`, ...(frag.lines || [])];
    return { ...base, ...frag, total: 3 * missiles };
  }
  notes.push(`Infernos have no effect on ${targetName}.`);
  return base;
}

/**
 * The target's anti-missile system engages: one shot of its ammunition (laser
 * AMS need none), its heat added to the target's heat phase, and used for the turn.
 */
async function spendAMS(targetActor, ams, notes, what = '−4 on the cluster roll') {
  const key = currentTurnKey();
  const upd = {};
  if (!/laser/i.test(ams.name || '') && String(ams.ammoType || '').trim()) {
    const weapons = foundry.utils.deepClone(targetActor.system.weapons || []);
    const w = weapons.find(x => x.id === ams.id);
    if (w) { w.ammo = Math.max(0, num(w.ammo) - 1); upd['system.weapons'] = weapons; }
  }
  if (key) {
    upd['flags.mech-foundry.amsUsed'] = { key, ids: [...amsUsedThisTurn(targetActor, key), ams.id] };
    if (tracksHeat(targetActor) && num(ams.heat)) {
      const list = Object.entries(firedThisTurn(targetActor)).map(([id, heat]) => ({ id, heat })), before = list.find(x => x.id === ams.id);
      upd['flags.mech-foundry.fired'] = { key, list: before ? list.map(x => x === before ? { ...x, heat: num(x.heat) + num(ams.heat) } : x) : [...list, { id: ams.id, heat: num(ams.heat) }] };
    }
  }
  await writeUnit(targetActor, upd);
  notes.push(`${targetActor.name}'s ${ams.name} engages: ${what}${upd['system.weapons'] ? ', 1 shot spent' : ''}${num(ams.heat) && tracksHeat(targetActor) ? `, +${num(ams.heat)} heat` : ''}.`);
}

/** A battle armor pop-up mine launcher. */
const isMineLauncher = (w) => /pop-?\s?up mine|mine launcher/i.test(w?.name || '');
/** Each pop-up mine that strikes: 4 damage to a 'Mech's center torso, a vehicle's front or a grounded fighter's nose, and a critical roll (TW p. 229). */
async function mineHit(actor, weapon, target, targetName, rolls, notes) {
  if (!['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft'].includes(target.type) || (isAero(target) && num(target.system.flight?.altitude) > 0)) {
    notes.push("Pop-up mines only work against 'Mechs, vehicles and grounded aerospace units.");
    return { total: 0, groups: [], applied: true, hasTarget: true, targetName };
  }
  const ba = await baAttackHits(actor, { ...weapon, clusterSize: 0, damage: 4 }, rolls, clusterHits);
  notes.push(`${ba.hits} mine${ba.hits === 1 ? '' : 's'} strike${ba.hits === 1 ? 's' : ''}: 4 damage and a critical roll each.`);
  const at = async () => { const roll = await rolled("1d6"); return { roll, total: roll.total, dice: [], loc: 'ct', label: MECH_LOC_LABEL.ct, crit: false, rear: false }; };
  const frag = await resolveDamageAgainst(target, 'front', ba.groups, rolls, targetName, target.type === 'mech'
    ? { locationRoller: at, specialCrit: { mod: 0, always: true, label: 'Pop-up mine' } } : { fixed: 'front', specialCrit: { mod: 0, always: true, label: 'Pop-up mine' } });
  return { baFire: ba, total: ba.total, ...frag };
}

/**
 * A 'Mech, vehicle, aerospace or battle armor weapon hitting a conventional
 * platoon: burst-fire weapons roll their dice; others eliminate troopers by
 * the Non-Infantry Weapon Damage table using the weapon's maximum damage
 * (cluster weapons don't roll the Cluster Hits Table). Battle armor: each
 * trooper hit counts separately, missiles use the whole volley, AP weapons
 * deal infantry damage from the Rifle, Ballistic column.
 */
async function platoonHitFrom(actor, weapon, target, clear, rolls, munition = null) {
  const plasma = plasmaEffect(weapon);
  if (isTaser(weapon)) return { total: 1, ...await resolvePlatoonHit(target, { infantryDamage: 1 }, rolls) }; // one trooper, whatever it stands in
  // Fragmentation missiles and fléchettes do all their damage to troopers in the open or not.
  if (munition === 'frag' || munition === 'flechette') {
    const points = munition === 'frag' ? num(weapon.clusterSize) * num(weapon.damage) * (isBattleArmor(actor) ? firingTroopers(actor, weapon) : 1) : num(weapon.damage);
    return { total: points, ...await resolvePlatoonHit(target, { infantryDamage: points, clear }, rolls) };
  }
  if (munition === 'flak') return { total: acSize(weapon), ...await resolvePlatoonHit(target, { dv: acSize(weapon), cls: 'clusterBallistic', clear }, rolls) };
  if (plasma) return { total: 0, ...await resolvePlatoonHit(target, { burst: plasma.burst, clear }, rolls) };
  // An array: its machine guns' burst dice for each that hits.
  if (weapon.array) {
    const r = weapon.array.length > 1 ? await rolled("2d6") : null;
    if (r) rolls.push(r);
    const hits = r ? clusterHits(weapon.array.length, Math.min(12, r.total + 2)) : 1;
    return { total: 0, ...await resolvePlatoonHit(target, { burst: burstDice(weapon, actor) || '2d6', hits, clear }, rolls) };
  }
  const cls = infantryDamageClass(weapon, actor);
  if (isBattleArmor(actor)) {
    const kind = baWeaponKind(weapon);
    if (kind === 'missile') {
      const dv = firingTroopers(actor, weapon) * num(weapon.clusterSize) * num(weapon.damage);
      const frag = await resolvePlatoonHit(target, { dv, cls: cls === 'burst' ? 'clusterMissile' : cls, clear }, rolls);
      return { total: dv, ...frag };
    }
    const ba = await baAttackHits(actor, weapon, rolls, clusterHits);
    const hit = kind === 'ap' ? { infantryDamage: ba.total, clear }
      : cls === 'burst' ? { burst: burstDice(weapon, actor) || '2d6', hits: ba.hits, clear }
        : { dv: num(weapon.damage), cls, hits: ba.hits, clear };
    return { baFire: ba, total: ba.total, ...await resolvePlatoonHit(target, hit, rolls) };
  }
  if (cls === 'burst') return { total: 0, ...await resolvePlatoonHit(target, { burst: burstDice(weapon, actor) || '2d6', clear }, rolls) };
  const dv = num(weapon.clusterSize) > 0 ? num(weapon.clusterSize) * num(weapon.damage) : num(weapon.damage);
  return { total: dv, ...await resolvePlatoonHit(target, { dv, cls, clear }, rolls) };
}

/* ------------------------------------------------------------------ */
/*  Area-effect attacks via Scene Regions (v14; MeasuredTemplate gone)  */
/* ------------------------------------------------------------------ */

/**
 * Fire an area attack centred on the targeted (or selected) token: prompt for
 * damage / radius, drop a circular Scene Region for the blast, and apply damage
 * to every unit whose token centre falls inside it. GM tool. The card can undo
 * the damage and remove the region (tw-chat.mjs).
 */
export async function areaAttack() {
  const anchor = [...(game.user?.targets ?? [])][0] || canvas.tokens?.controlled?.[0];
  if (!anchor) { ui.notifications.warn("Target or select a token to mark the blast centre."); return; }

  const r = await DialogV2.wait({
    window: { title: "Area Attack", icon: "fa-solid fa-burst" },
    content: `
      <div class="tw-attack-dialog">
        <p class="tw-atk-target">Blast centred on <strong>${foundry.utils.escapeHTML?.(anchor.name) ?? anchor.name}</strong></p>
        <div class="form-group"><label>Damage (per unit)</label><input type="number" name="damage" value="5" /></div>
        <div class="form-group"><label>Radius (hexes of 30 m)</label><input type="number" name="radius" value="1" /></div>
        <div class="form-group"><label>Cluster size (0 = direct)</label><input type="number" name="cluster" value="0" /></div>
      </div>`,
    buttons: [
      { action: "fire", label: "Fire", icon: "fa-solid fa-burst", default: true, callback: (e, b) => ({ damage: num(b.form.elements.damage.value), radius: num(b.form.elements.radius.value), cluster: num(b.form.elements.cluster.value) }) },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
    ],
    rejectClose: false
  });
  if (!r || r === "cancel" || r.damage <= 0) return;

  const cx = anchor.center.x, cy = anchor.center.y;
  const radiusPx = (r.radius + 0.5) * GROUND_HEX_M * pixelsPerMeter(); // hexes of 30 m, including the centre hex

  // Drop a Scene Region to visualise the blast (best-effort; v14 API).
  let region = null;
  try {
    const created = await canvas.scene.createEmbeddedDocuments("Region", [{
      name: `Blast (${r.damage})`,
      color: "#f2a53a",
      visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2, // v14 regions start hidden
      flags: { 'mech-foundry': { blast: true } },
      shapes: [{ type: "circle", x: cx, y: cy, radius: radiusPx, hole: false }]
    }]);
    region = created?.[0] ?? null;
  } catch (e) { /* region is cosmetic; continue without it */ }

  // Units whose token centre lies within the blast.
  // Swarming / riding infantry aren't hit directly: they take damage through their carrier's hits.
  const affected = (canvas.tokens?.placeables ?? []).filter(t => t.actor && !attachment(t.actor) && Math.hypot(t.center.x - cx, t.center.y - cy) <= radiusPx);

  const rolls = [];
  const lines = [];
  let recorded = {};
  beginUnsaved(beginRecording());
  try {
    for (const t of affected) {
      const groupSizes = [];
      if (r.cluster > 0) {
        const cRoll = await rolled("2d6"); rolls.push(cRoll);
        groupSizes.push(...groupDamage(clusterHits(r.cluster, cRoll.total) * r.damage));
      } else groupSizes.push(r.damage);
      const frag = await resolveDamageAgainst(t.actor, 'front', groupSizes, rolls, t.name, { areaEffect: true });
      lines.push({ name: t.name, destroyed: !!(frag.destroyed || frag.destroyedByCrit), applied: frag.applied });
    }
  } finally {
    endUnsaved();
    recorded = endRecording();
  }

  const body = lines.length
    ? lines.map(l => `<div class="tw-hl-event">▸ ${foundry.utils.escapeHTML?.(l.name) ?? l.name}: hit${l.destroyed ? ' — DESTROYED' : ''}${l.applied ? '' : ' (apply manually)'}</div>`).join('')
    : '<div class="tw-atk-dmg">No units in the blast.</div>';
  await ChatMessage.create({
    flags: { 'mech-foundry': { ...recorded, ...(region ? { blast: region.uuid } : {}) } },
    speaker: ChatMessage.getSpeaker(),
    flavor: "Area Attack",
    content: `<div class="mech-foundry tw-attack-card"><header class="tw-atk-head"><i class="fas fa-burst"></i> Area Attack — ${r.damage} dmg, radius ${r.radius}</header>${body}</div>`,
    rolls
  });

  return region;
}
