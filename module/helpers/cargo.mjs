/**
 * Shared cargo / bay / supply definitions and helpers used by both the company
 * sheet (Logistics tab) and the naval ship sheet (Bay tab).
 *
 * Supplies are stored on the location actor (`system.cargoSupplies`) and each
 * unit of supply weighs 1 ton. A ship's cargo capacity is the summed tonnage of
 * its Cargo bay components; used tonnage is the sum of all stored supplies.
 */
import { unitDestroyed } from "./tw-status.mjs";

/** Ship-supply categories (numeric, tons). */
export const SHIP_SUPPLY_FIELDS = [
  { key: 'fuel', label: 'Ship Fuel' },
  { key: 'consumables', label: 'Ship Consumables' },
  { key: 'lifeSupport', label: 'Life Support' },
  { key: 'medicalSustainment', label: 'Medical Sustainment' },
  { key: 'emergencyMedical', label: 'Emergency Medical' },
  { key: 'spareParts', label: 'Spare Parts' }
];

/** Ground-forces supply categories, grouped for display (numeric, tons). */
export const GROUND_SUPPLY_GROUPS = [
  {
    label: 'Spare Parts', fields: [
      { key: 'sparePartsMech', label: 'Mechs' },
      { key: 'sparePartsAero', label: 'Aerospace' },
      { key: 'sparePartsVehicle', label: 'Vehicles' },
      { key: 'sparePartsBA', label: 'Battle Armor' }
    ]
  },
  {
    label: 'Maintenance Consumables', fields: [
      { key: 'maintMech', label: 'Mechs' },
      { key: 'maintAero', label: 'Aerospace' },
      { key: 'maintVehicle', label: 'Vehicles' },
      { key: 'maintBA', label: 'Battle Armor' },
      { key: 'maintTroops', label: 'Troops' }
    ]
  },
  {
    label: 'Fuel', fields: [
      { key: 'fuel', label: 'Ground Fuel' }
    ]
  }
];

export const GROUND_SUPPLY_FIELDS = GROUND_SUPPLY_GROUPS.flatMap(g => g.fields);

/** Bay component types (a bay panel holds any number of these). */
export const BAY_COMPONENT_TYPES = [
  { key: 'aeroCubicle', label: 'Aerospace Fighter Cubicle', unitType: 'aerospace_fighter' },
  { key: 'smallCraftCubicle', label: 'Small Craft Cubicle', unitType: 'small_craft' },
  { key: 'mechCubicle', label: 'Battlemech Cubicle', unitType: 'mech' },
  { key: 'heavyVeeCubicle', label: 'Heavy Vehicle Cubicle', unitType: 'ground_vehicle' },
  { key: 'lightVeeCubicle', label: 'Light Vehicle Cubicle', unitType: 'ground_vehicle' },
  { key: 'baSquadBay', label: 'Battle Armor Squad Bay', unitType: 'battle_armor', hasSquadSize: true },
  { key: 'protoCubicle', label: 'ProtoMech Cubicle', unitType: 'protomech' },
  { key: 'infantryCompartment', label: 'Infantry Compartment', unitType: 'infantry' },
  { key: 'cargo', label: 'Cargo', hasTonnage: true }
];

export function bayComponentDef(key) {
  return BAY_COMPONENT_TYPES.find(t => t.key === key) || null;
}

/**
 * A location actor's bays as an array. Older ship actors stored `bays` as an
 * object ({bay1, bay2, bay3}); those are treated as no bays until re-saved.
 */
export function bayList(actor) {
  const b = actor?.system?.bays;
  return Array.isArray(b) ? b : [];
}

/** A fresh, zeroed cargo-supplies structure. */
export function blankCargoSupplies() {
  const ship = {};
  for (const f of SHIP_SUPPLY_FIELDS) ship[f.key] = 0;
  const ground = {};
  for (const f of GROUND_SUPPLY_FIELDS) ground[f.key] = 0;
  return { ship, ground, shipAmmo: [], groundAmmo: [] };
}

/**
 * Total cargo tonnage available on an actor. Naval ships derive it from their
 * Cargo bay components; other location actors (e.g. installations) are treated
 * as unlimited for now (their bay model isn't built yet).
 */
export function cargoCapacity(actor) {
  if (!actor) return 0;
  if (actor.type !== 'naval_ship') return Infinity;
  let cap = 0;
  for (const bay of bayList(actor)) {
    for (const c of (bay.components || [])) {
      if (c.type === 'cargo') cap += Number(c.tonnage) || 0;
    }
  }
  return cap;
}

/** Total supply tonnage currently stored on an actor (1 ton per unit). */
export function cargoUsed(actor) {
  const cs = actor?.system?.cargoSupplies || {};
  let used = 0;
  for (const k of Object.keys(cs.ship || {})) used += Number(cs.ship[k]) || 0;
  for (const k of Object.keys(cs.ground || {})) used += Number(cs.ground[k]) || 0;
  for (const a of (cs.shipAmmo || [])) used += Number(a.value) || 0;
  for (const a of (cs.groundAmmo || [])) used += Number(a.value) || 0;
  return used;
}

/**
 * The most a supply now at `current` tons can be set to on an actor. Never less
 * than `current`: a ship whose bays shrank below its load can still be emptied
 * a bit at a time.
 */
export function cargoLimit(actor, current) {
  const cap = cargoCapacity(actor);
  if (cap === Infinity) return Infinity;
  return Math.max(current, cap - (cargoUsed(actor) - current));
}

/**
 * What moving up to `amount` tons of a supply between two actors would write.
 * `supply` is { group: 'ship'|'ground', key } or { group: 'shipAmmo'|'groundAmmo', name }.
 * Clamped to what the source holds and what fits at the destination.
 * @returns {{moved, fromBefore, toBefore, label, updates}} updates: for Actor.updateDocuments
 */
export function cargoTransferPlan(from, to, { group, key, name } = {}, amount) {
  const isAmmo = group === 'shipAmmo' || group === 'groundAmmo';
  const field = (group === 'ship' ? SHIP_SUPPLY_FIELDS : group === 'ground' ? GROUND_SUPPLY_FIELDS : []).find(f => f.key === key);
  const none = { moved: 0, fromBefore: 0, toBefore: 0, label: field?.label ?? name ?? '', updates: [] };
  if (from === to || (isAmmo ? !name : !field)) return none;

  const stock = (actor) => actor.system.cargoSupplies?.[group];
  const rows = (actor) => foundry.utils.deepClone(stock(actor) || []);
  const tons = (v) => Math.max(0, Number(v) || 0);
  const held = (actor) => isAmmo
    ? rows(actor).filter(a => a.name === name).reduce((t, a) => t + tons(a.value), 0)
    : tons(stock(actor)?.[key]);

  const fromBefore = held(from), toBefore = held(to);
  const free = cargoCapacity(to) - cargoUsed(to);
  const moved = Math.max(0, Math.min(Math.trunc(Number(amount) || 0), fromBefore, free));
  if (!moved) return { ...none, fromBefore, toBefore };

  let writes;
  if (isAmmo) {
    const left = rows(from), got = rows(to);
    let take = moved;
    for (const a of left) if (a.name === name) { const n = Math.min(take, tons(a.value)); a.value = tons(a.value) - n; take -= n; }
    const row = got.find(a => a.name === name);
    if (row) row.value = tons(row.value) + moved;
    else got.push({ ...left.find(a => a.name === name), id: foundry.utils.randomID(), value: moved });
    writes = [left, got];
  } else {
    writes = [fromBefore - moved, toBefore + moved];
  }
  const path = `system.cargoSupplies.${group}${isAmmo ? '' : `.${key}`}`;
  return { ...none, moved, fromBefore, toBefore, updates: [{ _id: from.id, [path]: writes[0] }, { _id: to.id, [path]: writes[1] }] };
}

/* -------------------------------------------- */
/*  Unit condition                              */
/* -------------------------------------------- */

/**
 * A combat unit's condition from its own data: Destroyed by the rule the combat
 * code uses, Damaged when armor or structure is below max, else Undamaged. Null
 * when the actor has no armor / structure totals (its manual status counts).
 */
export function unitDamageStatus(actor) {
  if (unitDestroyed(actor)) return 'Destroyed';
  const ar = actor?.system?.derived?.armorTotal, st = actor?.system?.derived?.structureTotal;
  if (!ar || !st) return null;
  if ((ar.max || 0) <= 0 && (st.max || 0) <= 0) return null;
  if ((st.max || 0) > 0 && (st.value || 0) <= 0) return 'Destroyed';
  if ((ar.value || 0) < (ar.max || 0) || (st.value || 0) < (st.max || 0)) return 'Damaged';
  return 'Undamaged';
}

/* -------------------------------------------- */
/*  Cubicle occupancy (MTOE units ↔ ship bays)  */
/* -------------------------------------------- */

/** Each combat vehicle actor type → the cubicle component types that hold it. */
// Cubicle types auto-filled from MTOE units. Small Craft Cubicles are deliberately
// absent: small craft aren't MTOE-assignable, so they use the bay's manual dropdown.
export const VEHICLE_CUBICLE_TYPES = {
  aerospace_fighter: ['aeroCubicle'],
  mech: ['mechCubicle'],
  protomech: ['protoCubicle'],
  ground_vehicle: ['heavyVeeCubicle', 'lightVeeCubicle'],
  battle_armor: ['baSquadBay']
};

/** Ship cubicles grouped by the vehicle type they accept. */
export function shipCubiclesByVehicle(actor) {
  const out = {};
  for (const vt of Object.keys(VEHICLE_CUBICLE_TYPES)) out[vt] = [];
  for (const bay of bayList(actor)) {
    for (const c of (bay.components || [])) {
      for (const vt of Object.keys(VEHICLE_CUBICLE_TYPES)) {
        if (VEHICLE_CUBICLE_TYPES[vt].includes(c.type)) {
          // A hand-assigned unit that has been deleted no longer takes up the cubicle.
          out[vt].push({ bayId: bay.id, bayName: bay.name, compId: c.id, manualUnitId: game.actors.get(c.unitId)?.id || '' });
        }
      }
    }
  }
  return out;
}

/**
 * Every MTOE vehicle currently assigned to a ship (by any company), grouped by
 * vehicle type. Optionally exclude one MTOE box (used when re-checking that box).
 */
export function mtoeVehiclesAtShip(shipId, excludeBoxId = null) {
  const out = {};
  for (const vt of Object.keys(VEHICLE_CUBICLE_TYPES)) out[vt] = [];
  for (const company of game.actors) {
    if (company.type !== 'company') continue;
    for (const box of (company.system?.mtoe || [])) {
      if (box.locationId !== shipId) continue;
      if (excludeBoxId && box.id === excludeBoxId) continue;
      for (const u of (box.units || [])) {
        const a = game.actors.get(u.actorId);
        const vt = a?.type;
        if (out[vt]) out[vt].push({
          actorId: u.actorId, name: a?.name || 'Unit', status: unitDamageStatus(a) ?? u.status ?? 'Undamaged',
          unitName: box.name || 'Unit', companyName: company.name
        });
      }
    }
  }
  return out;
}

/** Count a box's vehicles by actor type. */
export function boxVehicleNeeds(box) {
  const need = {};
  for (const u of (box.units || [])) {
    const a = game.actors.get(u.actorId);
    const vt = a?.type;
    if (vt) need[vt] = (need[vt] || 0) + 1;
  }
  return need;
}

/**
 * Free cubicles of a vehicle type on a ship (total − manual − other MTOE).
 * Unlimited at locations that aren't ships (no bay model yet, see cargoCapacity)
 * and for unit types no cubicle holds (conventional infantry).
 */
export function freeCubicles(shipActor, vehicleType, excludeBoxId = null) {
  if (!shipActor) return 0;
  if (shipActor.type !== 'naval_ship' || !VEHICLE_CUBICLE_TYPES[vehicleType]) return Infinity;
  const cubs = shipCubiclesByVehicle(shipActor)[vehicleType] || [];
  const manual = cubs.filter(c => c.manualUnitId).length;
  const mtoe = (mtoeVehiclesAtShip(shipActor.id, excludeBoxId)[vehicleType] || []).length;
  return cubs.length - manual - mtoe;
}

/**
 * Whether a ship has room for a box's equipment. Returns {ok} or
 * {ok:false, vehicleType, need, free} describing the shortfall.
 */
export function canFitBoxAtShip(shipActor, box, excludeBoxId = null) {
  if (!shipActor) return { ok: false, reason: 'no-ship' };
  const need = boxVehicleNeeds(box);
  for (const vt of Object.keys(need)) {
    const free = freeCubicles(shipActor, vt, excludeBoxId);
    if (need[vt] > free) return { ok: false, vehicleType: vt, need: need[vt], free };
  }
  return { ok: true };
}
