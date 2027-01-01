/**
 * Aerospace combat rules (Total Warfare): the Aerospace Weapon Range Table
 * (p. 235), Aerospace Attack Modifiers (p. 237), Evasive Action Modifiers
 * (p. 77) and the Air-to-Ground Attack Modifier Table (p. 243).
 *
 * Aerospace fighters and small craft fight each other on their own map with
 * range brackets by hexes (standard / capital scale); against ground targets
 * they make strafing, striking or bombing attacks (air-to-ground).
 *
 * Per-turn aerospace state lives in the actor flag `mech-foundry.aeroTurn`
 * = { key, evading, airToGround, thrust } and reads as empty on another turn.
 */
import { strainMods } from "./tw-strain.mjs";
import { bombCount } from "./tw-bombs.mjs";
import { shipFuelPerTon } from "./ship-tonnage.mjs";
import { crewOut, isShip, landed, shipThrust, rounded } from "./tw-ship.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;

export const AERO_TYPES = new Set(['aerospace_fighter', 'small_craft']);
export const isAero = (actor) => AERO_TYPES.has(actor?.type);
/** Anything that flies: fighters, small craft and ships (tw-ship.mjs). */
export const flies = (actor) => isAero(actor) || isShip(actor);
/** A conventional fighter: it only flies in an atmosphere, turns sooner, needs a strip unless it has VSTOL gear, and sheds its heat at once (Total Warfare pp. 74, 84, 86-88, 158). */
export const conventional = (actor) => isAero(actor) && !!actor.system?.conventional;
export const vstol = (actor) => isAero(actor) && !!actor.system?.vstol;
/** Can it hang in the air, or land and take off straight up and down, in an atmosphere? */
export const hangs = (actor) => isShip(actor) ? rounded(actor) : isAero(actor) && (!conventional(actor) || vstol(actor));
/** Does it build up heat? */
export const buildsHeat = (actor) => actor?.type === 'mech' || (isAero(actor) && !conventional(actor));

/* ------------------------------------------------------------------ */
/*  Range                                                               */
/* ------------------------------------------------------------------ */

const BRACKETS = ['short', 'medium', 'long', 'extreme'];
const BRACKET_LABEL = { short: 'Short', medium: 'Medium', long: 'Long', extreme: 'Extreme' };
const BRACKET_MOD = { short: 0, medium: 2, long: 4, extreme: 6 };
/** Aerospace Weapon Range Table: upper hex of each bracket. */
const AERO_RANGE = {
  standard: { short: 6, medium: 12, long: 20, extreme: 25 },
  capital: { short: 12, medium: 24, long: 40, extreme: 50 }
};

/**
 * A weapon's longest aerospace range bracket: its "Range" pick on the aero
 * sheet, else the longest of its S / M / L / E entries that is set.
 */
export function aeroMaxBracket(weapon) {
  if (BRACKETS.includes(weapon?.aeroRange)) return weapon.aeroRange;
  if (num(weapon?.rangeE)) return 'extreme';
  if (num(weapon?.rangeL)) return 'long';
  if (num(weapon?.rangeM)) return 'medium';
  return 'short';
}

/** Range bracket on the aerospace map: { bracket, mod, inRange }. */
export function aeroRangeBracket(distance, weapon) {
  if (distance == null) return { bracket: '—', mod: 0, inRange: true, unknown: true };
  const table = weapon?.capital ? AERO_RANGE.capital : AERO_RANGE.standard;
  const at = BRACKETS.find(b => distance <= table[b]);
  if (!at) return { bracket: 'Out of range', mod: 0, inRange: false };
  const max = aeroMaxBracket(weapon);
  if (BRACKETS.indexOf(at) > BRACKETS.indexOf(max)) return { bracket: `${BRACKET_LABEL[at]} (beyond ${BRACKET_LABEL[max]})`, mod: 0, inRange: false };
  return { bracket: BRACKET_LABEL[at], mod: BRACKET_MOD[at], inRange: true };
}

/* ------------------------------------------------------------------ */
/*  Per-turn state                                                      */
/* ------------------------------------------------------------------ */

/** Safe Thrust with what hangs under the wings: 1 less for every 5 bombs and external tanks or part of them, and what engine hits (2 each on a fighter, 1 on a small craft; p. 240) and faulty repairs take (derived.faultThrust, documents/actor.mjs). */
export const safeThrust = (sys) => sys?.movement && 'safeThrust' in sys.movement ? shipThrust(sys) : Math.max(0, num(sys?.thrust?.safe) - Math.ceil((bombCount(sys) + num(sys?.tanks)) / 5) - num(sys?.derived?.faultThrust));

/** A fighter's Thrust value in the quick battle and against fire from the ground at squadrons (3 for a Safe Thrust of 10, 1 for 5). */
/** MP on the ground (Total Warfare p. 88): half the Safe Thrust, for landed craft with wheels; none for round ships. */
export const taxiMP = (actor) => landed(actor) && (!isShip(actor) || actor.system.shipType === 'dropship_aerodyne') ? Math.floor(safeThrust(actor.system) / 2) : 0;
export const thrustValue = (sys) => Math.max(0, Math.floor((safeThrust(sys) - 1) / 3));

/**
 * Fuel (as MegaMek's getFuelUsed): a point for each point of thrust, two for each above
 * Safe Thrust; an internal combustion engine burns half as much. `system.fuel` is what is left,
 * `system.fuelMax` a full tank; a fighter with neither isn't tracked. A ship keeps hers in `system.movement` (currentFuel, initialFuel).
 */
const shipTank = (sys) => !!sys?.movement && 'initialFuel' in sys.movement;
/** The points it has left. */
export const fuelHeld = (sys) => shipTank(sys) ? num(sys.movement.currentFuel) : num(sys?.fuel) + num(sys?.tankFuel);
export const fuelTank = (sys) => shipTank(sys) ? Math.max(num(sys.movement.initialFuel), num(sys.movement.currentFuel)) : Math.max(num(sys?.fuelMax), num(sys?.fuel)) + num(sys?.tanks) * podFuel(sys);
/** What the heat sinks of a fighter or small craft get rid of in a turn: less those shot out (`crits.heatSinks`, Total Warfare p. 240). */
export const aeroSinks = (sys) => Math.max(0, num(sys?.heatSinks?.count) - num(sys?.crits?.heatSinks)) * (sys?.heatSinks?.type === 'double' ? 2 : 1);
/** Is its engine gone for good? 3 hits on a fighter, 6 on a small craft. */
export const engineGone = (actor) => num(actor?.system?.crits?.engine) >= (actor?.type === 'aerospace_fighter' ? 3 : 6);
/** The points in a full external tank: half a ton (Strategic Operations p. 33). `system.tanks` hang under the wings, with `system.tankFuel` in all of them. */
export const podFuel = (sys) => fuelType(sys).perTon / 2;
/** What hanging so many bombs or (full) external tanks under the wings writes. */
export const hang = (sys, field, n) => field === 'tanks' ? { 'system.tanks': num(sys.tanks) + n, 'system.tankFuel': num(sys.tankFuel) + n * podFuel(sys) } : { [`system.${field}`]: num(sys[field]) + n };
/** What to write to leave it with so many points. */
export function fuelData(sys, left) {
  const n = Math.max(0, Math.round(num(left) * 100) / 100);
  if (shipTank(sys)) return { 'system.movement.currentFuel': n, 'system.movement.initialFuel': fuelTank(sys) };
  // The external tanks are emptied first, and filled last.
  const own = num(sys.fuel), size = Math.max(num(sys.fuelMax), own), more = n - fuelHeld(sys), fuel = more > 0 ? Math.min(size, own + more) : Math.min(own, n), rest = Math.round((n - fuel) * 100) / 100;
  return { 'system.fuel': fuel, 'system.fuelMax': size, ...(num(sys.tanks) || num(sys.tankFuel) ? { 'system.tankFuel': rest } : {}) };
}
export const tracksFuel = (sys) => fuelTank(sys) > 0;
const combustion = (sys) => /\bice\b|internal combustion|turbine/i.test(sys?.engineType ?? '');
/** What it burns: { kind: whose supply ('ship' or 'ground' fuel), perTon: points in a ton }. */
export const fuelType = (sys) => shipTank(sys) ? { kind: 'ship', perTon: shipFuelPerTon(sys) } : combustion(sys) ? { kind: 'ground', perTon: 160 } : { kind: 'ship', perTon: sys?.conventional ? 160 : 80 };
export function fuelFor(sys, thrust) {
  if (shipTank(sys) && !safeThrust(sys)) return 0; // (station-keeping)
  const safe = Math.min(num(thrust), safeThrust(sys)), over = Math.max(0, num(thrust) - safe);
  return combustion(sys) ? Math.floor(safe / 2) + over : safe + 2 * over;
}
/** What a round of the quick battle burns: a turn at Safe Thrust. */
export const roundFuel = (sys) => Math.max(1, fuelFor(sys, safeThrust(sys)));
/** The rounds of the quick battle there is fuel for, or null when it isn't tracked. */
export const fuelRounds = (sys, fuel = fuelHeld(sys)) => tracksFuel(sys) ? Math.ceil(fuel / roundFuel(sys)) : null;
/** This turn's thrust paid in fuel: { update (fields to write), burned, left }, or null. Declared again, it replaces what was paid. */
export function burnFuel(actor, thrust) {
  const sys = actor.system;
  if (!tracksFuel(sys)) return null;
  const paid = currentTurnKey() ? num(aeroTurnState(actor).burned) : 0, had = fuelHeld(sys) + paid, burned = Math.min(had, fuelFor(sys, thrust));
  return { burned, left: had - burned, update: fuelData(sys, had - burned) };
}

/** This turn's aerospace state: { evading, airToGround, thrust }. */
export function aeroTurnState(actor) {
  const rec = actor?.flags?.['mech-foundry']?.aeroTurn;
  const key = currentTurnKey();
  // In combat, thrust not declared this turn is 0: the sheet's "Thrust Spent" may be from an earlier turn.
  const fresh = { evading: false, airToGround: false, thrust: key ? 0 : num(actor?.system?.flight?.thrustSpent) };
  if (!key || !rec || rec.key !== key) return fresh;
  return { ...fresh, ...rec, thrust: num(rec.thrust) };
}

/** Merge into this turn's aerospace state (no-op outside combat). */
export async function setAeroTurn(actor, patch) {
  const key = currentTurnKey();
  if (!actor || !key) return;
  const cur = aeroTurnState(actor);
  await actor.update({ 'flags.mech-foundry.aeroTurn': { ...cur, ...patch, key } });
}

/* ------------------------------------------------------------------ */
/*  Attack modifiers                                                    */
/* ------------------------------------------------------------------ */

/** Evasive Action Modifiers: target's modifier by unit type. */
export function targetEvasiveMod(actor) {
  if (actor?.type === 'aerospace_fighter') return 3;
  if (actor?.type === 'small_craft' || isShip(actor)) return 2;
  return 0;
}

/** What holds a craft on a fuel line (tw-refuel.mjs): why it neither thrusts nor fires, or ''. */
var fuelLines;
export function setFuelLines(fn) { fuelLines = fn; }
export const onFuelLine = (actor) => fuelLines?.(actor) || '';

/** Why an aerospace unit can't fire right now, or null. */
export function aeroFireBlock(actor) {
  const line = (isShip(actor) || isAero(actor)) && onFuelLine(actor);
  if (line) return `${line}: no shots until the turn is over.`;
  const ram = actor?.flags?.['mech-foundry']?.ram;
  if (ram?.uuid && ram.key === currentTurnKey()) return `${actor.name} is going to ram: it can't fire.`;
  if (isShip(actor)) return crewOut(actor) ? `${actor.name}'s crew is out of action.` : num(actor.system?.crits?.fcs) >= 3 ? `${actor.name}'s fire control is destroyed: it can't fire weapons.` : actor.system?.conditions?.shutdown ? `${actor.name} is shut down.` : null;
  if (!isAero(actor)) return null;
  // Evasive Action: fighters and small craft have no attacker modifier ("N/A") —
  // an evading fighter or small craft makes no attacks.
  if (aeroTurnState(actor).evading) return `${actor.name} is taking evasive action this turn and can't attack.`;
  if (num(actor.system?.crits?.fcs) >= 3) return `${actor.name}'s fire control system is destroyed: it can't fire weapons.`;
  return null;
}

/**
 * Aerospace Attack Modifiers that don't depend on the chosen attack direction
 * or range, as {key, label, value, hint}.
 */
/** What the air or space map adds (screens, air in between): set by tw-air.mjs. */
// (These two files import each other: tw-air.mjs may be there first, so `var`, and no value here.)
var mapMods;
export function setMapMods(fn) { mapMods = fn; }

export function aeroAttackMods(attacker, targetActor) {
  const mods = [...(mapMods?.(attacker, targetActor) ?? [])];
  const add = (key, label, value, hint = '') => { if (value) mods.push({ key, label, value, hint }); };
  if (flies(attacker)) {
    const sys = attacker.system || {};
    const crits = sys.crits || {};
    add('aeroPilot', 'Pilot/crew damage', num(sys.crew?.hits), '+1 per box');
    for (const m of strainMods(attacker)) add(m.key, m.label, m.value, 'it wears off in a day or so at 1 G');
    add('aeroFCS', 'FCS damage', 2 * num(crits.fcs), '+2 per box');
    const sensors = num(crits.sensors);
    add('aeroSensors', sensors >= 3 ? 'Sensors destroyed' : 'Sensor damage', sensors >= 3 ? 5 : sensors, sensors >= 3 ? '' : '+1 per box');
    const t = aeroTurnState(attacker);
    if (isShip(attacker) && t.evading) add('aeroEvading', 'Evading itself', 2);
    if (t.thrust > safeThrust(sys) && num(sys.thrust?.safe ?? sys.movement?.safeThrust) > 0) add('aeroThrust', 'Exceeded Safe Thrust', 2, `${t.thrust} thrust`);
    if (sys.conditions?.outOfControl) add('aeroOOC', 'Attacker out of control', 2);
    // A fighter or small craft on the ground is no gun platform (p. 249).
    if (isAero(attacker) && landed(attacker)) add('aeroGround', 'Firing from the ground', 2);
    else if (num(sys.flight?.altitude) === 1 && flies(targetActor)) add('aeroNOE', 'Attacker at NOE (altitude 1)', sys.omni ? 1 : 2, sys.omni ? 'OmniFighter' : '');
  }
  if (targetActor?.type === 'small_craft' && landed(targetActor)) add('largeTarget', 'Landed small craft', -1);
  if (flies(targetActor) && !landed(targetActor)) {
    const tsys = targetActor.system || {};
    if (num(tsys.flight?.velocity) === 0) add('targetVel0', 'Target at 0 velocity', -2);
    const tt = aeroTurnState(targetActor);
    if (tt.evading) add('targetEvading', 'Target evading', targetEvasiveMod(targetActor));
    if (tt.airToGround) add('targetA2G', 'Target made an air-to-ground attack', -3);
  }
  return mods;
}

/** Angle of Attack (aerospace target): aft +0, nose +1, side +2. */
export function aeroAngleMod(targetActor, direction) {
  if (!flies(targetActor) || targetActor.rock) return null;
  if (direction === 'front') return { label: 'Angle: nose', value: 1 };
  if (direction === 'left' || direction === 'right') return { label: 'Angle: side', value: 2 };
  return null; // aft, above / below
}

/** Weapon-specific aerospace modifier: a capital weapon against a unit under 500 tons (+5). */
export function aeroWeaponMods(weapon, targetActor) {
  // Capital missiles are made for small targets; sub-capital weapons do better (Strategic Operations p. 87).
  const mods = weapon?.barracuda ? [{ key: 'barracuda', label: 'Barracuda missile', value: -2 }] : [];
  if (weapon?.capital && !weapon.capitalMissile && targetActor && num(targetActor.system?.tonnage) < 500) mods.push({ key: 'capitalSmall', label: `${weapon.subCapital ? 'Sub-capital' : 'Capital'} weapon vs. <500 t`, value: weapon.subCapital ? 3 : 5 });
  return mods;
}

/* ------------------------------------------------------------------ */
/*  Air-to-ground                                                       */
/* ------------------------------------------------------------------ */

export const AIR_TO_GROUND = {
  strafe: { label: 'Strafing', mod: 4 },
  strike: { label: 'Striking', mod: 2 },
  bomb: { label: 'Bombing', mod: 2 },
  dive: { label: 'Dive bombing', mod: 2 }
};

/**
 * Air-to-Ground Attack Modifier Table: strafing +4 (+2 more at NOE altitude 1),
 * striking +2, bombing +2 (+ the attacker's altitude). Terrain and target
 * movement modifiers (including −4 immobile) don't apply to bombing.
 */
export function airToGroundMods(attacker, attackType) {
  const a = AIR_TO_GROUND[attackType];
  if (!a) return [];
  const mods = [{ label: a.label, value: a.mod }];
  const alt = num(attacker?.system?.flight?.altitude);
  if (attackType === 'strafe' && alt === 1) mods.push({ label: 'Strafing at NOE (altitude 1)', value: 2 });
  if (attackType === 'bomb' && alt > 0) mods.push({ label: `Altitude bombing (altitude ${alt})`, value: alt });
  return mods;
}

/** Is this an air-to-ground attack (aerospace attacker, ground target)? */
export function isAirToGround(attacker, targetActor) {
  return isAero(attacker) && !landed(attacker) && !!targetActor && (!flies(targetActor) || !!landed(targetActor));
}
