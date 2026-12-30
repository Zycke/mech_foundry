/**
 * Repairing units between battles: what's damaged on a 'Mech, vehicle or
 * aerospace unit, and the update that puts the chosen parts right. Undoes what
 * combat marks (armor, structure, critical hits, destroyed or jammed weapons,
 * vehicle crew); ammunition isn't reloaded and a 'Mech pilot isn't healed.
 */
import { locationGone, mechWeaponLocation } from "./tw-mech-locations.mjs";

const num = (v) => Number(v) || 0;
const clone = (o) => foundry.utils.deepClone(o);

const MECH_LOCATIONS = { head: 'Head', ct: 'Center Torso', lt: 'Left Torso', rt: 'Right Torso', la: 'Left Arm', ra: 'Right Arm', ll: 'Left Leg', rl: 'Right Leg' };
const REAR = { ct: 'ctRear', lt: 'ltRear', rt: 'rtRear' };
const STABILIZERS = ['stabFront', 'stabLeft', 'stabRight', 'stabRear', 'stabTurret', 'flightStabilizer'];
/** Hit counters fed by a slot type on the Crits tab. */
const SYSTEM_SLOTS = ['engine', 'gyro', 'sensors', 'lifeSupport'];

const down = (x) => num(x?.value) < num(x?.max) || !!x?.half; // half: a hardened armor point half gone
export const weaponDown = (w) => !!(w.destroyed || w.jammed || w.malfunction || w.acHit);
export const restoreWeapon = (w) => { if (w.capCharge) w.capCharge = ''; w.destroyed = false; w.jammed = false; w.malfunction = false; w.acHit = false; };
const armorFull = (armor) => Object.fromEntries(Object.entries(armor ?? {}).map(([k, a]) => [k, { ...a, value: num(a?.max), ...(a?.half ? { half: false } : {}) }]));

/** Heat sinks combat took off the count for a location's hit slots: one per name (a double sink fills several slots). */
function sinksLost(slots) {
  const hit = (slots ?? []).filter(x => x?.type === 'heatSink' && x.hit);
  return hit.filter((x, i) => !x.name || hit.findIndex(y => y.name === x.name) === i).length;
}

function mechLocationDamaged(actor, loc) {
  const sys = actor.system;
  return !!(down(sys.armor?.[loc]) || down(sys.armor?.[REAR[loc]]) || down(sys.structure?.[loc])
    || num(sys.shields?.[loc]?.used) || num(sys.shields?.[loc]?.floating) || (sys.critSlots?.[loc] ?? []).some(x => x?.hit) || (sys.weapons ?? []).some(w => weaponDown(w) && mechWeaponLocation(w) === loc));
}

/** The damaged parts of a unit that can be repaired: [{ key, label }]. */
export function repairOptions(actor) {
  const sys = actor?.system ?? {}, c = sys.crits ?? {}, cond = sys.conditions ?? {}, crew = sys.crew ?? {};
  const out = [];
  const add = (when, key, label) => { if (when) out.push({ key, label }); };
  const gear = Object.values(sys.gear?.destroyed ?? {}).some(Boolean);
  if (actor?.type === 'mech') {
    for (const [loc, label] of Object.entries(MECH_LOCATIONS)) add(mechLocationDamaged(actor, loc), loc, `${label}${locationGone(actor, loc) ? ' (destroyed)' : ''}`);
    add(SYSTEM_SLOTS.some(k => num(sys.systemHits?.[k])) || gear || (sys.weapons ?? []).some(w => weaponDown(w) && !mechWeaponLocation(w)), 'systems', 'System hits, equipment and weapons without a location');
    return out;
  }
  add(Object.values(sys.armor ?? {}).some(down), 'armor', 'Armor');
  if (actor?.type === 'protomech') {
    add(Object.values(sys.structure ?? {}).some(down), 'structure', 'Internal structure');
    add(Object.values(c).some(Boolean) || num(sys.wingHits) || gear, 'crits', 'Critical hits, wings and equipment');
  } else if (actor?.type === 'ground_vehicle') {
    add(down(sys.structure), 'structure', 'Internal structure');
    add(num(c.motiveHits) || num(c.motiveHalvings) || num(c.motiveDriving) || c.motiveMinor || c.motiveModerate || c.motiveHeavy || (cond.immobile && !cond.immobileCrew), 'motive', 'Motive system (speed, driving modifier, immobile)');
    add(c.engineHit || num(c.sensorHits) || c.turretLocked || num(c.turretJams) || cond.turretJammed || STABILIZERS.some(k => c[k]) || gear, 'crits', 'Engine, sensors, turret, stabilizers and equipment');
    add(crew.driverHit || crew.commanderHit || crew.coPilotHit || cond.stunned || cond.crewKilled, 'crew', 'Crew (hits, stunned, killed)');
  } else {
    add(down(sys.structuralIntegrity), 'structure', 'Structural Integrity');
    add(Object.values(c).some(Boolean), 'crits', 'Critical hits');
  }
  add((sys.weapons ?? []).some(weaponDown), 'weapons', 'Destroyed and jammed weapons');
  return out;
}

/** A 'Mech's heat sinks once these locations are repaired (combat takes lost sinks off the count). */
export function repairedSinks(actor, keys) {
  const sys = actor.system;
  return num(sys.heatSinks?.count) + keys.reduce((t, loc) => t + sinksLost(sys.critSlots?.[loc]), 0);
}

function repairMech(actor, keys, heatSinks) {
  const sys = actor.system;
  const armor = clone(sys.armor ?? {}), structure = clone(sys.structure ?? {}), critSlots = clone(sys.critSlots ?? {}), weapons = clone(sys.weapons ?? []);
  const systemHits = { ...(sys.systemHits ?? {}) };
  const locs = keys.filter(k => k in MECH_LOCATIONS);
  for (const loc of locs) {
    for (const k of [loc, REAR[loc]]) if (armor[k]) Object.assign(armor[k], { value: num(armor[k].max), ...(armor[k].half ? { half: false } : {}) });
    if (structure[loc]) Object.assign(structure[loc], { value: num(structure[loc].max), ...(structure[loc].half ? { half: false } : {}) });
    for (const slot of critSlots[loc] ?? []) {
      if (!slot?.hit) continue;
      slot.hit = false;
      if (SYSTEM_SLOTS.includes(slot.type)) systemHits[slot.type] = Math.max(0, num(systemHits[slot.type]) - 1);
    }
  }
  if (keys.includes('systems')) for (const k of SYSTEM_SLOTS) systemHits[k] = 0;
  for (const w of weapons) {
    const loc = mechWeaponLocation(w);
    // A weapon split over two locations works again once both are repaired.
    const partDown = Object.values(critSlots).flat().some(x => x?.hit && x.weaponId === w.id);
    if (!partDown && (loc ? locs.includes(loc) : keys.includes('systems'))) restoreWeapon(w);
  }
  const flooded = actor.flags?.['mech-foundry']?.breached;
  return {
    ...(flooded?.some(l => locs.includes(l)) ? { 'flags.mech-foundry.breached': flooded.filter(l => !locs.includes(l)) } : {}),
    ...Object.fromEntries(locs.filter(l => sys.shields?.[l]).map(l => [`system.shields.${l}`, { used: 0, floating: 0 }])),
    'system.armor': armor, 'system.structure': structure, 'system.critSlots': critSlots, 'system.systemHits': systemHits, 'system.weapons': weapons,
    'system.heatSinks': { ...(sys.heatSinks ?? {}), count: Math.max(0, num(heatSinks ?? repairedSinks(actor, locs))) }
  };
}

/**
 * The update that repairs the chosen parts (keys from repairOptions).
 * @param {number} [heatSinks]  a 'Mech's heat sinks afterwards (default: the lost ones come back)
 */
export function repairUpdate(actor, keys, { heatSinks } = {}) {
  const sys = actor.system, has = (k) => keys.includes(k);
  const update = actor.type === 'mech' ? repairMech(actor, keys, heatSinks) : {};
  // Foundry merges objects, so each destroyed item is set back rather than dropped.
  if (has('systems') || has('crits')) for (const k of Object.keys(sys.gear?.destroyed ?? {})) update[`system.gear.destroyed.${k}`] = false;
  if (actor.type === 'mech') return update;
  if (has('armor')) update['system.armor'] = armorFull(sys.armor);
  if (has('weapons')) { const weapons = clone(sys.weapons ?? []); weapons.forEach(restoreWeapon); update['system.weapons'] = weapons; }
  if (actor.type === 'protomech') {
    if (has('structure')) update['system.structure'] = armorFull(sys.structure);
    if (has('crits')) {
      for (const k of Object.keys(sys.crits ?? {})) Object.assign(update, { [`system.crits.${k}`]: 0, [`system.pilotDamage.${k}`]: 0 });
      update['system.wingHits'] = 0;
    }
  } else if (actor.type === 'ground_vehicle') {
    if (has('structure')) update['system.structure.value'] = num(sys.structure?.max);
    if (has('motive')) {
      for (const k of ['motiveHits', 'motiveHalvings', 'motiveDriving']) update[`system.crits.${k}`] = 0;
      for (const k of ['motiveMinor', 'motiveModerate', 'motiveHeavy']) update[`system.crits.${k}`] = false;
      update['system.conditions.immobile'] = false;
    }
    if (has('crits')) {
      for (const k of ['sensorHits', 'turretJams']) update[`system.crits.${k}`] = 0;
      for (const k of ['engineHit', 'turretLocked', ...STABILIZERS]) update[`system.crits.${k}`] = false;
      update['system.conditions.turretJammed'] = false;
    }
    if (has('crew')) {
      for (const k of ['driverHit', 'commanderHit', 'coPilotHit']) update[`system.crew.${k}`] = false;
      Object.assign(update, { 'system.conditions.stunned': false, 'system.conditions.stunFrom': 0, 'system.conditions.stunnedThrough': 0, 'system.conditions.crewKilled': false });
    }
  } else {
    if (has('structure')) update['system.structuralIntegrity.value'] = num(sys.structuralIntegrity?.max);
    if (has('crits')) for (const [k, v] of Object.entries(sys.crits ?? {})) update[`system.crits.${k}`] = typeof v === 'boolean' ? false : 0;
  }
  return update;
}
