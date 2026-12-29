/**
 * Armor types of combat units and what their armor weighs. Points per ton and
 * kilograms per point are the construction rules', as in MegaMek's ArmorType;
 * `mm` is its number for the type in .blk files. Ships: see ship-tonnage.mjs.
 *
 * A unit stores `armorType` (a key below), `armorTech` ('is' / 'clan', '' = its
 * own tech base), for patchwork `armorByLoc` ({ location: key }) and, where its
 * sheet can't tell the weight, `armorTons`.
 */
import { SHIP_ARMOR, shipArmorPoints } from "./ship-tonnage.mjs";

/** 'Mechs, vehicles and fighters: 16 points per ton × the type's factor (Inner Sphere, and Clan where it differs). */
const PER_TON = 16;
const FACTORS = {
  standard: { label: 'Standard', mm: 0, factor: 1, for: 'gva' },
  ferroFibrous: { label: 'Ferro-Fibrous', mm: 1, factor: 1.12, clan: 1.2, for: 'gv' },
  lightFerro: { label: 'Light Ferro-Fibrous', mm: 5, factor: 1.06, for: 'gv' },
  heavyFerro: { label: 'Heavy Ferro-Fibrous', mm: 6, factor: 1.24, for: 'gv' },
  ferroPrototype: { label: 'Ferro-Fibrous Prototype', mm: 9, factor: 1.12, for: 'gv' },
  ferroAluminum: { label: 'Ferro-Aluminum', mm: 19, factor: 1.12, clan: 1.2, for: 'a' },
  lightAluminum: { label: 'Light Ferro-Aluminum', mm: 21, factor: 1.06, for: 'a' },
  heavyAluminum: { label: 'Heavy Ferro-Aluminum', mm: 20, factor: 1.24, for: 'a' },
  aluminumPrototype: { label: 'Prototype Ferro-Aluminum', mm: 27, factor: 1.12, for: 'a' },
  ferroLamellor: { label: 'Ferro-Lamellor', mm: 16, factor: 0.875, for: 'gva' },
  hardened: { label: 'Hardened', mm: 4, factor: 0.5, for: 'gv' },
  reactive: { label: 'Reactive', mm: 2, factor: 1, for: 'gva' },
  reflective: { label: 'Reflective', mm: 3, factor: 1, for: 'gva' },
  stealth: { label: 'Stealth', mm: 8, factor: 1, for: 'g' },
  vehicularStealth: { label: 'Vehicular Stealth', mm: 22, factor: 1, for: 'va' },
  ballistic: { label: 'Ballistic-Reinforced', mm: 26, factor: 0.75, for: 'gva' },
  ablative: { label: 'Anti-Penetrative Ablation', mm: 23, factor: 0.75, for: 'gva' },
  impact: { label: 'Impact-Resistant', mm: 25, factor: 0.875, for: 'g' },
  heatDissipating: { label: 'Heat-Dissipating', mm: 24, factor: 0.625, for: 'gv' },
  commercial: { label: 'Commercial', mm: 10, factor: 1.5, for: 'gv' },
  industrial: { label: 'Industrial', mm: 14, factor: 0.67, for: 'gv' },
  heavyIndustrial: { label: 'Heavy Industrial', mm: 15, factor: 1, for: 'gv' },
  primitive: { label: 'Primitive', mm: 17, factor: 0.67, for: 'gv' },
  primitiveFighter: { label: 'Primitive Fighter', mm: 39, factor: 0.67, for: 'a' }
};

/** Kilograms per point: ProtoMechs, and battle armor (Inner Sphere, Clan). */
const PROTO = { standard: { label: 'Standard ProtoMech', mm: 42, kg: 50 }, edp: { label: 'Electric Discharge ProtoMech', mm: 18, kg: 75 } };
const BATTLE_ARMOR = {
  standard: { label: 'Standard', mm: 28, kg: 50, clan: 25 }, prototype: { label: 'Standard (prototype)', mm: 29, kg: 100 }, advanced: { label: 'Advanced', mm: 30, kg: 40 },
  stealthPrototype: { label: 'Stealth (prototype)', mm: 34, kg: 100 }, stealthBasic: { label: 'Basic Stealth', mm: 31, kg: 55, clan: 30 },
  stealth: { label: 'Standard Stealth', mm: 32, kg: 60, clan: 35 }, stealthImproved: { label: 'Improved Stealth', mm: 33, kg: 60, clan: 35 },
  mimetic: { label: 'Mimetic', mm: 36, kg: 50 }, fireResistant: { label: 'Fire Resistant', mm: 35, kg: 30, clan: 30 },
  reactive: { label: 'Reactive', mm: 38, kg: 60, clan: 35 }, reflective: { label: 'Laser Reflective', mm: 37, kg: 55, clan: 30 }
};
const SMALL_CRAFT_MM = { 19: 'ferroAluminum', 20: 'heavyFerro', 21: 'lightFerro' };

/** Support vehicle armor: kilograms per point by its BAR and tech rating A–F (0: not made). */
const BAR_KG = {
  2: [40, 25, 16, 13, 12, 11], 3: [60, 38, 24, 19, 17, 16], 4: [0, 50, 32, 26, 23, 21], 5: [0, 63, 40, 32, 28, 26], 6: [0, 0, 48, 38, 34, 32],
  7: [0, 0, 56, 45, 40, 37], 8: [0, 0, 0, 51, 45, 42], 9: [0, 0, 0, 57, 51, 47], 10: [0, 0, 0, 63, 56, 52]
};
export const TECH_RATINGS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** Locations with armor, for patchwork (a torso's rear has the armor type of its front). */
export const PATCHWORK_LOCATIONS = {
  mech: { head: 'Head', ct: 'Center Torso', lt: 'Left Torso', rt: 'Right Torso', la: 'Left Arm', ra: 'Right Arm', ll: 'Left Leg', rl: 'Right Leg' },
  ground_vehicle: { front: 'Front', left: 'Left Side', right: 'Right Side', rear: 'Rear', turret: 'Turret', rotor: 'Rotor' },
  aerospace_fighter: { nose: 'Nose', leftWing: 'Left Wing', rightWing: 'Right Wing', aft: 'Aft' }
};

const FAMILY = { mech: 'g', ground_vehicle: 'v', aerospace_fighter: 'a' };
const num = (v) => Number(v) || 0;
const isClan = (sys) => sys.armorTech ? sys.armorTech === 'clan' : /^clan/i.test(sys.techBase || '');

/** The armor types a kind of unit can have: { key: { label, … } }. */
export function armorTypes(type) {
  if (type === 'protomech') return PROTO;
  if (type === 'battle_armor') return BATTLE_ARMOR;
  if (type === 'small_craft') return Object.fromEntries(Object.entries(SHIP_ARMOR).filter(([, a]) => a.drop));
  const family = FAMILY[type];
  if (!family) return {};
  const own = Object.fromEntries(Object.entries(FACTORS).filter(([, a]) => a.for.includes(family)));
  return { ...own, ...(family === 'v' ? { bar: { label: 'Support vehicle (by BAR)' } } : {}), patchwork: { label: 'Patchwork' } };
}

/** A unit's armor type. Battle armor once had it as free text: a type's name there still counts. */
export function armorTypeOf(type, sys) {
  const key = sys.armorType || 'standard';
  return key in armorTypes(type) ? key : armorKey(type, key);
}

/** Whether Clan armor of a type weighs something else (so its tech base matters). */
export function techMatters(type, key) {
  const a = armorTypes(type)[key];
  return !!a && (a.clan ? a.clan !== (a.factor ?? a.kg) : !!a.drop?.[1]);
}

/** Armor points on a unit's sheet (battle armor: of one trooper). */
export function armorPoints(type, sys) {
  if (type === 'battle_armor') return num(sys.armorValue);
  return Object.values(sys.armor || {}).reduce((t, a) => t + num(a?.max), 0);
}

/** Tons `points` of a type of armor weigh before rounding, or null when that can't be told. */
function rawTons(type, sys, key, points) {
  const a = armorTypes(type)[key], clan = isClan(sys);
  if (type === 'small_craft') return Math.max(0, points - 4 * num(sys.structuralIntegrity?.max)) / shipArmorPoints({ ...sys, armorType: key, shipType: 'dropship_spheroid', armorTech: clan ? 'clan' : 'is' });
  if (key === 'bar') {
    const kg = BAR_KG[num(sys.bar)]?.[TECH_RATINGS.indexOf(sys.armorRating)];
    return kg ? points * kg / 1000 : null;
  }
  if (a?.kg) return points * ((clan && a.clan) || a.kg) / 1000;
  return a?.factor ? points / (PER_TON * ((clan && a.clan) || a.factor)) : null;
}

/** Whether a unit's parts are weighed to the kilogram, not the half ton. */
const byKilogram = (type, sys) => ['protomech', 'battle_armor'].includes(type) || (type === 'ground_vehicle' && sys.armorType === 'bar' && num(sys.tonnage) < 5);
const roundUp = (tons, kg) => kg ? Math.ceil(tons * 1000 - 1e-6) / 1000 : Math.ceil(tons * 2 - 1e-6) / 2;

/** What a unit's armor weighs in tons (battle armor: one suit's), or null when its type isn't enough to tell. */
export function armorTons(type, sys, points = armorPoints(type, sys)) {
  if (num(sys.armorTons) > 0) return num(sys.armorTons);
  const raw = rawTons(type, sys, armorTypeOf(type, sys), points);
  return raw === null ? null : roundUp(raw, byKilogram(type, sys));
}

/** The same for armor of several types: [[key, tech ('is' / 'clan'), points]]. */
export function patchworkTons(type, sys, parts) {
  return roundUp(parts.reduce((t, [key, tech, points]) => t + (rawTons(type, { ...sys, armorTech: tech }, key, points) ?? 0), 0), byKilogram(type, sys));
}

/** A type's key from MegaMek's number for it, or its name in a .mtf file. */
export function armorKey(type, idOrName) {
  if (type === 'small_craft') return SMALL_CRAFT_MM[idOrName] ?? 'standard';
  const hit = Object.entries(armorTypes(type)).find(([, a]) => typeof idOrName === 'number' ? a.mm === idOrName : a.label.toLowerCase() === String(idOrName).trim().toLowerCase());
  return hit?.[0] ?? (idOrName === 7 || /^patchwork$/i.test(idOrName) ? 'patchwork' : 'standard');
}
