/**
 * Shared cargo / bay / supply definitions and helpers: company sheet, the sheets
 * of its locations (ships, installations, small craft), and transfers.
 *
 * Supplies are stored on the location actor (`system.cargoSupplies`) and each
 * unit of supply weighs 1 ton; items (stores.mjs) weigh what their sheets say. A ship's cargo capacity is the tonnage its
 * cubicles leave; used tonnage is the sum of all stored supplies.
 */
import { unitDestroyed } from "./tw-status.mjs";
import { moveEntry } from "./stores.mjs";
import { wrecked } from "./tw-upkeep.mjs";
import { coverOf, peopleOf, strength, troopActors } from "./ranks.mjs";
import { PLATOON_TYPES, cargoUse, componentTons, isClanShip, shipMasses } from "./ship-tonnage.mjs";

/** Ship-supply categories (numeric, tons). */
export const SHIP_SUPPLY_FIELDS = [
  { key: 'fuel', label: 'Ship Fuel' },
  { key: 'consumables', label: 'Ship Consumables' },
  { key: 'lifeSupport', label: 'Life Support' },
  { key: 'medicalSustainment', label: 'Medical Sustainment' },
  { key: 'emergencyMedical', label: 'Emergency Medical' },
  { key: 'spareParts', label: 'Ship Spare Parts' }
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
  return { ship, ground, shipAmmo: [], groundAmmo: [], items: [] };
}

const tidy = (v) => Math.round(v * 10) / 10;

/**
 * How a ship's tonnage for bays is used. The space is
 *  - `entered`: the figure on its sheet (`system.baySpace.tons`; imported ships have their file's), or
 *  - `estimate`: its tonnage less everything else on the sheet (see shipMasses), or
 *  - `holds`: on a ship from before the space was tracked, its cubicles plus the cargo holds typed in.
 * Cubicles come off it, and the rest is cargo. A cargo hold with a size of its
 * own keeps it; those without share what is left. Special holds carry less than
 * they weigh (see CARGO_KINDS).
 * @returns {{space, source, estimate, masses, unknown, cubicles, cargo, over, rest}} tons; `cargo`: what can be
 *   carried; `rest`: tonnage for each hold without a size
 */
export function bayPlan(actor) {
  const sys = actor.system, clan = isClanShip(sys), parts = bayList(actor).flatMap(b => b.components || []);
  const holds = parts.filter(c => c.type === 'cargo'), size = (c) => Math.max(0, Number(c.tonnage) || 0);
  const cubicles = parts.reduce((t, c) => t + componentTons(c, clan), 0), fixed = holds.reduce((t, c) => t + size(c) / cargoUse(c), 0);
  const { masses, unknown } = shipMasses(sys);
  const estimate = Math.floor(Math.max(0, (Number(sys.tonnage) || 0) - masses.reduce((t, m) => t + m.tons, 0)));
  const entered = sys.baySpace?.tons;
  const source = (entered ?? '') !== '' ? 'entered' : sys.baySpace?.auto || !fixed ? 'estimate' : 'holds';
  const space = source === 'entered' ? Math.max(0, Number(entered) || 0) : source === 'estimate' ? estimate : cubicles + fixed;
  const left = Math.max(0, space - cubicles - fixed), open = holds.filter(c => !size(c)), share = open.length ? left / open.length : 0;
  // What a hold with a size of its own no longer has room for is lost; space without a hold is plain cargo space.
  const kept = fixed > 0 ? Math.min(1, Math.max(0, space - cubicles) / fixed) : 1;
  const cargo = holds.reduce((t, c) => t + size(c), 0) * kept + (open.length ? open.reduce((t, c) => t + share * cargoUse(c), 0) : left);
  return {
    space: tidy(space), source, estimate, masses, unknown, cubicles: tidy(cubicles), cargo: tidy(cargo),
    over: tidy(Math.max(0, cubicles + fixed - space)), rest: tidy(share)
  };
}

/**
 * Total cargo tonnage available on an actor: what a naval ship's cubicles leave
 * (see bayPlan). An installation has the storage entered on its sheet, or no
 * limit when that is blank; a small craft what is entered, else none.
 */
export function cargoCapacity(actor) {
  if (!actor) return 0;
  if (actor.type === 'naval_ship') return bayPlan(actor).cargo;
  const max = actor.system?.cargoCapacity;
  if (actor.type === 'installation' && (max ?? '') === '') return Infinity;
  return Math.max(0, Number(max) || 0);
}

/** Total tonnage currently stored on an actor. */
export function cargoUsed(actor) {
  const cs = actor?.system?.cargoSupplies || {};
  let used = 0;
  for (const k of Object.keys(cs.ship || {})) used += Number(cs.ship[k]) || 0;
  for (const k of Object.keys(cs.ground || {})) used += Number(cs.ground[k]) || 0;
  for (const a of (cs.shipAmmo || [])) used += Number(a.value) || 0;
  for (const a of (cs.groundAmmo || [])) used += Number(a.value) || 0;
  for (const e of (cs.items || [])) used += (Number(e.kg) || 0) * (Number(e.qty) || 0) / 1000;
  return Math.round(used * 1e5) / 1e5;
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

/** Everything in store on an actor: [{ group, key | name, label, tons }]. */
export function cargoStock(actor) {
  const cs = actor?.system?.cargoSupplies || {}, tons = (v) => Math.max(0, Number(v) || 0), out = [];
  for (const f of SHIP_SUPPLY_FIELDS) out.push({ group: 'ship', key: f.key, label: f.label, tons: tons(cs.ship?.[f.key]) });
  for (const g of GROUND_SUPPLY_GROUPS) for (const f of g.fields) {
    out.push({ group: 'ground', key: f.key, label: g.fields.length > 1 ? `${g.label}: ${f.label}` : f.label, tons: tons(cs.ground?.[f.key]) });
  }
  for (const group of ['shipAmmo', 'groundAmmo']) {
    for (const a of cs[group] || []) {
      if (!a.name) continue;
      const same = out.find(o => o.group === group && o.name === a.name);
      if (same) same.tons += tons(a.value);
      else out.push({ group, name: a.name, label: `${group === 'shipAmmo' ? 'Ship' : 'Ground'} ammo: ${a.name}`, tons: tons(a.value) });
    }
  }
  // Items by the piece: `tons` is how many there are, `kg` what one weighs.
  for (const e of cs.items || []) out.push({ group: 'items', key: e.id, label: e.name, tons: Math.max(0, Math.trunc(Number(e.qty) || 0)), kg: Number(e.kg) || 0, pieces: true });
  return out.filter(o => o.tons > 0);
}

/**
 * What moving supplies between two actors would write. Each line is
 * { group: 'ship'|'ground', key, amount }, { group: 'shipAmmo'|'groundAmmo', name, amount } or { group: 'items', key, amount (pieces) },
 * clamped to what the source holds and what still fits at the destination.
 * @returns {{moved: number, items: {label, moved}[], updates}} updates: for Actor.updateDocuments
 */
export function cargoTransferPlan(from, to, lines) {
  const stock = cargoStock(from), items = [], writes = [{}, {}];
  let free = from === to ? 0 : Math.max(0, cargoCapacity(to) - cargoUsed(to));
  const held = (i, group) => writes[i][`system.cargoSupplies.${group}`]
    ?? foundry.utils.deepClone([from, to][i].system.cargoSupplies?.[group] || []);
  for (const { group, key, name, amount } of lines) {
    const line = stock.find(o => o.group === group && (key ? o.key === key : !!name && o.name === name));
    if (group === 'items') {
      const n = Math.max(0, Math.min(Math.trunc(Number(amount) || 0), line?.tons ?? 0, line?.kg ? Math.floor(free * 1000 / line.kg + 1e-6) : Infinity));
      if (!n || from === to) continue;
      free -= n * line.kg / 1000; line.tons -= n;
      items.push({ label: line.label, moved: n, pieces: true });
      const left = held(0, group), got = held(1, group);
      moveEntry(left, got, key, n);
      writes[0]['system.cargoSupplies.items'] = left.filter(e => e.qty > 0);
      writes[1]['system.cargoSupplies.items'] = got;
      continue;
    }
    let take = Math.max(0, Math.min(Math.trunc(Number(amount) || 0), line?.tons ?? 0, free));
    if (!take) continue;
    free -= take; line.tons -= take;
    items.push({ label: line.label, moved: take });
    if (key) {
      const path = `system.cargoSupplies.${group}.${key}`, now = Number(to.system.cargoSupplies?.[group]?.[key]) || 0;
      writes[0][path] = line.tons;
      writes[1][path] = (writes[1][path] ?? now) + take;
      continue;
    }
    const left = held(0, group), got = held(1, group), row = got.find(a => a.name === name), moved = take;
    if (row) row.value = (Number(row.value) || 0) + moved;
    else got.push({ ...left.find(a => a.name === name), id: foundry.utils.randomID(), value: moved });
    for (const a of left) if (a.name === name) { const n = Math.min(take, Math.max(0, Number(a.value) || 0)); a.value = (Number(a.value) || 0) - n; take -= n; }
    writes[0][`system.cargoSupplies.${group}`] = left;
    writes[1][`system.cargoSupplies.${group}`] = got;
  }
  return {
    moved: items.reduce((t, i) => t + i.moved, 0), items,
    updates: items.length ? [{ _id: from.id, ...writes[0] }, { _id: to.id, ...writes[1] }] : []
  };
}

/* -------------------------------------------- */
/*  Unit condition                              */
/* -------------------------------------------- */

/**
 * A combat unit's condition from its own data: Destroyed by the rule the combat
 * code uses (but not for a dead crew: the machine only waits for another), Damaged when armor or structure is below max, else Undamaged. Null
 * when the actor has no armor / structure totals (its manual status counts).
 */
export function unitDamageStatus(actor) {
  if (['mech', 'ground_vehicle'].includes(actor?.type) ? wrecked(actor) : unitDestroyed(actor)) return 'Destroyed';
  let ar = actor?.system?.derived?.armorTotal, st = actor?.system?.derived?.structureTotal;
  if (actor?.type === 'naval_ship') {
    const arcs = Object.values(actor.system.armor || {}), sum = (k) => arcs.reduce((t, a) => t + (Number(a?.[k]) || 0), 0);
    ar = { value: sum('value'), max: sum('max') };
    st = actor.system.structuralIntegrity;
  }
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
  ground_vehicle: ['superVeeCubicle', 'heavyVeeCubicle', 'lightVeeCubicle'],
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

/** Every MTOE vehicle currently assigned to a ship (by any company), grouped by vehicle type. */
export function mtoeVehiclesAtShip(shipId) {
  const out = {};
  for (const vt of Object.keys(VEHICLE_CUBICLE_TYPES)) out[vt] = [];
  for (const company of game.actors) {
    if (company.type !== 'company') continue;
    for (const box of (company.system?.mtoe || [])) {
      if (box.locationId !== shipId) continue;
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

/* -------------------------------------------- */
/*  Space for units                             */
/* -------------------------------------------- */

/** People in a full platoon (mechanized: a squad), [Inner Sphere, Clan]. */
const PLATOON_SIZE = { foot: [28, 25], jump: [21, 20], motorized: [28, 25], mechanized: [7, 5] };

/**
 * Tons of infantry compartment an infantry unit takes: by its people, of the kind its platoon is (else on foot); without people, by
 * the troopers of its platoons. People in battle armor are in their squad bays. `boxes`: the units of its company.
 */
function infantryTons(box, clan, boxes) {
  const share = (kind, people) => { const type = PLATOON_TYPES.find(p => p.key === kind) ?? PLATOON_TYPES[0]; return type.tons * people / (PLATOON_SIZE[type.key][clan ? 1 : 0]); };
  const cover = coverOf(boxes, box), actors = troopActors(cover), platoons = actors.filter(a => a.type === 'infantry'), people = (box.personnel || []).filter(p => p.status !== 'KIA').length;
  if (cover === box && !peopleOf(boxes, box).length) return platoons.reduce((t, a) => t + share(a.system.platoonType, strength(a).max), 0);
  const all = actors.reduce((t, a) => t + strength(a).max, 0), onFoot = all ? platoons.reduce((t, a) => t + strength(a).max, 0) / all : 1;
  return share(platoons[0]?.system.platoonType ?? 'foot', people * onFoot);
}

const SPACES = {
  mech: 'Mech cubicle', protomech: 'ProtoMech cubicle', aerospace_fighter: 'fighter cubicle', battle_armor: 'battle armor squad bay',
  super: 'superheavy vehicle cubicle', heavy: 'heavy vehicle cubicle', light: 'light vehicle cubicle', infantry: 'infantry compartment'
};

/**
 * What a place lacks to hold the given MTOE blocks besides those already based
 * there: [{ label, plural, need, have, short }]. Only kinds of space the given
 * blocks use count. An installation has room for all; a small craft carries
 * troops only. A vehicle fits a cubicle for its weight or heavier.
 */
export function spaceLacking(place, boxes) {
  if (!place || place.type === 'installation') return [];
  const ship = place.type === 'naval_ship', clan = isClanShip(place.system);
  const parts = ship ? bayList(place).flatMap(b => b.components || []) : [];
  // A cubicle with a unit put in it by hand is taken (by that unit, should it be in one of these blocks).
  const byHand = new Set(parts.map(c => game.actors.get(c.unitId)?.id).filter(Boolean));
  const have = (...types) => parts.filter(c => types.includes(c.type) && !game.actors.get(c.unitId)).length;
  const companies = [...game.actors].filter(c => c.type === 'company').map(c => (c.system.mtoe || []).map(b => boxes.find(x => x.id === b.id) ?? b)), family = (box) => companies.find(l => l.includes(box)) ?? boxes;
  const count = (list) => {
    const n = { mech: 0, protomech: 0, aerospace_fighter: 0, battle_armor: 0, super: 0, heavy: 0, light: 0, infantry: 0 };
    for (const box of list) {
      for (const u of box.units || []) {
        const a = game.actors.get(u.actorId);
        if (!a || byHand.has(a.id)) continue;
        const tons = Number(a.system.tonnage) || 0;
        const kind = a.type === 'ground_vehicle' ? (tons > 100 ? 'super' : tons > 50 ? 'heavy' : 'light') : a.type;
        if (kind !== 'infantry' && kind in n) n[kind]++;
      }
      if (!box.type || box.type === 'infantry') n.infantry += infantryTons(box, clan, family(box));
    }
    return n;
  };
  const ids = new Set(boxes.map(b => b.id)), others = [];
  for (const c of game.actors) if (c.type === 'company') others.push(...(c.system.mtoe || []).filter(b => b.locationId === place.id && !ids.has(b.id)));
  const added = count(boxes), need = count([...others, ...boxes]);

  const out = [];
  const lack = (kind, needed, has) => {
    if (!added[kind] || needed <= has) return;
    out.push({ kind, label: SPACES[kind], plural: `${SPACES[kind]}s`, need: needed, have: has, short: needed - has });
  };
  for (const [kind, type] of [['mech', 'mechCubicle'], ['protomech', 'protoCubicle'], ['aerospace_fighter', 'aeroCubicle']]) lack(kind, need[kind], have(type));
  const heavySpare = Math.max(0, have('superVeeCubicle') - need.super), heavy = have('heavyVeeCubicle') + heavySpare;
  lack('super', need.super, have('superVeeCubicle'));
  lack('heavy', need.heavy, heavy);
  lack('light', need.light, have('lightVeeCubicle') + Math.max(0, heavy - need.heavy));
  if (ship) {
    lack('battle_armor', need.battle_armor, have('baSquadBay'));
    const tons = parts.filter(c => c.type === 'infantryCompartment' && !game.actors.get(c.unitId)).reduce((t, c) => t + componentTons(c, clan), 0);
    // In foot platoon compartments, the usual kind.
    if (need.infantry > tons + 1e-6) lack('infantry', Math.ceil(need.infantry / PLATOON_TYPES[0].tons - 1e-6), Math.floor(tons / PLATOON_TYPES[0].tons));
  }
  return out;
}
