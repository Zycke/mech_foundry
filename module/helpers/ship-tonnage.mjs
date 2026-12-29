/**
 * What a ship's tonnage goes to: its bays and cubicles, and an estimate of
 * everything else on its record sheet, so that what is left over can be cargo.
 *
 * Masses are the construction rules' (TechManual for DropShips, Strategic
 * Operations for larger ships), as MegaMek's unit verifier applies them:
 * TestSmallCraft, TestAdvancedAerospace, TestAero, ArmorType and the bay classes.
 */
import { findAmmo, findWeapon } from "./megamek-import.mjs";

/* -------------------------------------------- */
/*  Bays                                        */
/* -------------------------------------------- */

/** Infantry compartments by platoon type → tons a platoon (mechanized: a squad). */
export const PLATOON_TYPES = [
  { key: 'foot', label: 'Foot', tons: 5 }, { key: 'jump', label: 'Jump', tons: 6 },
  { key: 'motorized', label: 'Motorized', tons: 7 }, { key: 'mechanized', label: 'Mechanized (per squad)', tons: 8 }
];

/**
 * Bay component types (a bay panel holds any number of these). `tons`: what one
 * takes of the ship's tonnage (the construction rules' masses, as in MegaMek's
 * bay classes). A battle armor bay takes 2 tons per trooper; an infantry
 * compartment goes by its platoon type; cargo takes what is left (see bayPlan).
 */
export const BAY_COMPONENT_TYPES = [
  { key: 'aeroCubicle', label: 'Aerospace Fighter Cubicle', unitType: 'aerospace_fighter', tons: 150 },
  { key: 'smallCraftCubicle', label: 'Small Craft Cubicle', unitType: 'small_craft', tons: 200 },
  { key: 'mechCubicle', label: 'Battlemech Cubicle', unitType: 'mech', tons: 150 },
  { key: 'superVeeCubicle', label: 'Superheavy Vehicle Cubicle', unitType: 'ground_vehicle', tons: 200 },
  { key: 'heavyVeeCubicle', label: 'Heavy Vehicle Cubicle', unitType: 'ground_vehicle', tons: 100 },
  { key: 'lightVeeCubicle', label: 'Light Vehicle Cubicle', unitType: 'ground_vehicle', tons: 50 },
  { key: 'baSquadBay', label: 'Battle Armor Squad Bay', unitType: 'battle_armor', hasSquadSize: true },
  { key: 'protoCubicle', label: 'ProtoMech Cubicle', unitType: 'protomech', tons: 10 },
  { key: 'infantryCompartment', label: 'Infantry Compartment', unitType: 'infantry', hasPlatoon: true },
  { key: 'cargo', label: 'Cargo', hasTonnage: true }
];

/** Troopers in a battle armor squad bay: as entered, else the tech base's usual squad. */
export const baSquad = (component, clan) => Math.max(0, Number(component.squadSize) || 0) || (clan ? 5 : 4);

/** Tons one bay component takes (cargo: none of its own). */
export function componentTons(component, clan = false) {
  const def = bayComponentDef(component.type);
  if (def?.hasSquadSize) return 2 * baSquad(component, clan);
  if (def?.hasPlatoon) return (PLATOON_TYPES.find(p => p.key === component.platoon) ?? PLATOON_TYPES[0]).tons;
  return def?.tons ?? 0;
}

export function bayComponentDef(key) {
  return BAY_COMPONENT_TYPES.find(t => t.key === key) || null;
}

/** Whether a ship is built with Clan technology (its bays, engine and armor differ). */
export const isClanShip = (system) => /clan/i.test(system?.techBase || '') && !/mixed/i.test(system?.techBase || '');

/** The largest cargo hold gives up its own size, and takes what the others and the cubicles leave. */
export function openLargestHold(bays) {
  const holds = bays.flatMap(b => b.components || []).filter(c => c.type === 'cargo');
  if (!holds.length || holds.some(c => !(Number(c.tonnage) > 0))) return;
  holds.reduce((a, b) => Number(b.tonnage) > Number(a.tonnage) ? b : a).tonnage = 0;
}

/* -------------------------------------------- */
/*  Everything else                             */
/* -------------------------------------------- */

const n = (v) => Math.max(0, Number(v) || 0);
const half = (v) => Math.ceil(v * 2 - 1e-6) / 2; // up to the next half ton
const total = (group, key) => Object.values(group || {}).reduce((t, x) => t + n(x?.[key]), 0);

/** Armor points per ton of standard armor: [up to this ship tonnage, Inner Sphere, Clan]. */
const POINTS_PER_TON = {
  dropship_spheroid: [[12500, 16, 20], [20000, 14, 17], [35000, 12, 14], [50000, 10, 12], [65000, 8, 10], [Infinity, 6, 7]],
  dropship_aerodyne: [[6000, 16, 20], [9500, 14, 17], [12500, 12, 14], [17500, 10, 12], [25000, 8, 10], [Infinity, 6, 7]],
  big: [[150000, 0.8, 1], [250000, 0.6, 0.7], [Infinity, 0.4, 0.5]]
};
/** Fuel points per ton: [up to this ship tonnage, points]. */
const DROPSHIP_FUEL = [[400, 80], [800, 70], [1200, 60], [1900, 50], [3000, 40], [20000, 30], [40000, 20], [Infinity, 10]];
const BIG_FUEL = [[110000, 10], [250000, 5], [Infinity, 2.5]];
const row = (table, tons) => table.find(([limit]) => tons < limit);

/** "2× LRM 20 (Artemis IV), ER PPC" → [{ count, name }]. */
const readList = (text) => String(text || '').split(/[,;+]\s+/).map(s => s.trim()).filter(Boolean).map(s => {
  const m = /^(\d+)\s*[×x*]?\s+(.+)$/i.exec(s) ?? /^(\d+)[×x*]\s*(.+)$/i.exec(s);
  return m ? { count: Number(m[1]), name: m[2] } : { count: 1, name: s };
});

/** A weapon by the name on the ship's sheet, where naval weapons go by their short names ("NAC/40", "Kraken"). */
const shipWeapon = (name, clan) => [name, `Naval Autocannon (${name})`, `Capital Missile Launcher (${name})`, `Sub-Capital Missile Launcher (${name})`]
  .map(k => findWeapon(k, { clan })).find(Boolean);

/** Tons of a ship's weapons and their ammunition, and the names the catalog doesn't know. */
export function weaponTonnage(weapons, clan) {
  let tons = 0;
  const unknown = new Set();
  for (const bay of weapons || []) {
    for (const { count, name } of readList(bay.name)) {
      const artemis = /artemis/i.test(name), plain = name.replace(/\s*\(artemis[^)]*\)|\s*\+?\s*artemis.*$/i, '').trim();
      const w = shipWeapon(plain, clan);
      if (w) tons += count * (w.tons + (artemis ? 1 : 0));
      else unknown.add(name);
    }
    for (const part of String(bay.ammo || '').split(/,\s+/)) {
      const m = /^(.*\S)\s*[×x]\s*(\d+)$/i.exec(part.trim()), a = m && (findAmmo(`${m[1]} Ammo`, { clan }) ?? findAmmo(m[1], { clan }));
      if (a?.shots) tons += half(Number(m[2]) / a.shots * a.tons);
    }
  }
  return { tons, unknown: [...unknown] };
}

/** An estimate of what everything but the bays weighs, from the ship's sheet: [{ label, tons }], and unknown weapons. */
export function shipMasses(system) {
  const s = system, tons = n(s.tonnage), type = s.shipType || 'dropship_spheroid', clan = isClanShip(s);
  const drop = type.startsWith('dropship'), jump = type === 'jumpship', war = type === 'warship', station = type === 'station';
  const safe = n(s.movement?.safeThrust), si = n(s.structuralIntegrity?.max), c = s.complement || {};

  // JumpShips and stations have a station-keeping drive.
  const engine = drop ? half(tons * safe * (clan ? 0.061 : 0.065)) : war ? half(tons * safe * 0.06) : half(tons * 0.012);
  const controls = Math.ceil(tons * (drop ? 0.0075 : station ? 0.001 : 0.0025));
  const structure = half(drop ? si * tons / (type === 'dropship_spheroid' ? 500 : 200) : station ? tons / 100 : war ? si * tons / 1000 : tons / 150);
  const [, inner, clanPoints] = row(POINTS_PER_TON[drop ? type : 'big'] ?? POINTS_PER_TON.big, tons);
  const free = drop ? si * 4 : Math.round(si / 10) * 6; // armor that comes with the structure
  const armor = half(Math.max(0, total(s.armor, 'max') - free) / (clan ? clanPoints : inner));
  const points = n(s.movement?.initialFuel), fuel = half(points / row(drop ? DROPSHIP_FUEL : BIG_FUEL, tons)[1] * 1.02);
  const freeSinks = Math.floor(!drop ? 45 + Math.sqrt(engine * 2) : type === 'dropship_spheroid' ? Math.sqrt(engine * 6.8) : engine / 20);
  const sinks = Math.max(0, n(s.movement?.heatSinks) - freeSinks);
  const weapons = weaponTonnage(s.weapons, clan);
  const crew = n(c.crew), officers = Math.min(crew, n(c.officers));
  // Quarters by the record sheet; else 10 t an officer, 7 t for crew and passengers, 5 t for troops.
  const quarters = (s.quarters ?? '') !== '' ? n(s.quarters) : officers * 10 + (crew - officers) * 7 + n(c.passengers) * 7 + (n(c.marines) + n(c.battleArmor)) * 5;
  const boats = (n(c.lifeBoats) + n(c.escapePods)) * 7;
  // K-F drive core and sail (compact core on a WarShip), docking hardpoints, grav decks by diameter.
  const drive = jump ? tons * 0.95 : war ? tons * 0.4525 : 0;
  const sail = n(s.sail?.max) ? Math.ceil(tons / (war ? 20000 : 7500)) + 30 : 0;
  const collars = drop ? 0 : n(s.dockingCollars) * 1000;
  const decks = String(s.gravDecks || '').match(/\d+(?=\s*m)/g)?.map(Number) ?? [];
  const grav = drop ? 0 : decks.reduce((t, d) => t + (d >= 250 ? 500 : d >= 100 ? 100 : 50), 0);
  return {
    masses: [
      { label: 'Engine', tons: engine }, { label: 'Controls', tons: controls }, { label: 'Structure', tons: structure }, { label: 'Armor', tons: armor },
      { label: 'Fuel', tons: fuel }, { label: 'Heat sinks', tons: sinks }, { label: 'Weapons and ammunition', tons: weapons.tons }, { label: 'Quarters', tons: quarters },
      { label: 'Life boats and escape pods', tons: boats }, { label: 'K-F drive', tons: drive }, { label: 'Jump sail', tons: sail },
      { label: 'Docking collars', tons: collars }, { label: 'Grav decks', tons: grav }
    ].filter(m => m.tons > 0),
    unknown: weapons.unknown
  };
}
