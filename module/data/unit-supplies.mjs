/**
 * Seed of the Unit Ammunition & Supplies compendium: what a ship or installation keeps for 'Mechs, vehicles, fighters and
 * itself, by the ton. Ammunition comes from the Total Warfare catalog (tw-equipment.mjs), named as the unit sheets name their rounds,
 * with the special munitions of tw-weapons.mjs. Dropped on a place's Logistics tab it goes into the stores (helpers/stores.mjs).
 */
import { AMMO_ROWS } from "./tw-equipment.mjs";
import { GROUND_SUPPLY_GROUPS, SHIP_SUPPLY_FIELDS } from "../helpers/cargo.mjs";
import { MUNITIONS } from "../helpers/tw-weapons.mjs";

const IMG = { ammo: 'icons/weapons/ammunition/bullets-cartridge-brass.webp', bomb: 'icons/weapons/thrown/bomb-fuse-black.webp', parts: 'icons/commodities/tech/cog-brass.webp', stores: 'icons/tools/hand/hammer-and-nail.webp', fluid: 'icons/tools/laboratory/vial-blue.webp' };

/** What a ship's weapon bays fire, and nothing smaller. */
const SHIP = new Set(['BARRACUDA', 'BARRACUDA_T', 'KILLER_WHALE', 'KILLER_WHALE_T', 'KRAKENM', 'KRAKEN_T', 'WHITE_SHARK', 'WHITE_SHARK_T', 'MANTA_RAY', 'PIRANHA', 'STINGRAY', 'SWORDFISH', 'NAC', 'SCC', 'HMASS', 'LMASS', 'MMASS', 'HEAVY_NGAUSS', 'LIGHT_NGAUSS', 'MED_NGAUSS', 'SCREEN_LAUNCHER', 'CRUISE_MISSILE']);
const FOLDERS = [
  ['Artillery', /ARROW|LONG_TOM|SNIPER|THUMPER|CRUISE|MORTAR/], ['Autocannons', /^AC|^LAC|^GAC|^PAC|HYPER_VELOCITY|^RIFLE/], ['Gauss Rifles', /GAUSS|^HAG|MAGSHOT|RAIL_GUN/], ['Machine Guns', /^MG/],
  ['Missiles', /LRM|SRM|ATM|MML|MRM|NARC|TBOLT/]
];
const SIZES = { LRM: [5, 10, 15, 20], LRM_TORPEDO: [5, 10, 15, 20], LRM_STREAK: [5, 10, 15, 20], SRM: [2, 4, 6], SRM_TORPEDO: [2, 4, 6], SRM_STREAK: [2, 4, 6] };
/** Not rounds by the ton: launchers with one shot, pods, sizes no 'Mech carries, and prototypes. */
const LEFT_OUT = /^BA |^Advanced SRM|^MRM [1-5]$|^RL |Pod\b.*\(.-Pods\)|MPod|\[(Full|Half)\]|Half-ton|\(THB\)|Primitive|Prototype|Combo|Torpedo\/|Micro Bomb|Pop-up|\[VGL\]|Coolant|^Compact Narc|Remote Sensors|Alamo/i;
const FAMILIES_LEFT_OUT = new Set(['INFANTRY', 'TASER', 'BA_TUBE', 'AR10']); // (an AR10 fires the capital missiles listed by their own names)
const plain = (name) => name.replace(/\s*Ammo\b|\s*\[(IS|Clan)\]/gi, '').trim();

const ammo = (name, folder, subfolder, shots, tons, group, img = IMG.ammo) => ({
  folder, subfolder, item: {
    name, type: 'ammo', img,
    system: { description: '', ammoCategory: 'unit', ammoType: '', quantity: { value: shots, max: shots }, mass: Math.round(tons * 1000), cost: 0, notes: `${shots} shot${shots === 1 ? '' : 's'} in ${tons === 1 ? 'a ton' : `${tons} tons`}` },
    flags: { 'mech-foundry': { store: { group } } }
  }
});

function build() {
  const out = [], seen = new Set();
  for (const [full, , , shots, size, family, , tons] of AMMO_ROWS) {
    const name = plain(full);
    if (seen.has(name) || LEFT_OUT.test(name) || FAMILIES_LEFT_OUT.has(family) || !(tons > 0) || !(shots > 0) || (SIZES[family] && !SIZES[family].includes(size))) continue;
    seen.add(name);
    if (SHIP.has(family)) { out.push(ammo(name, 'Ship Ammunition', undefined, shots, tons, 'shipAmmo')); continue; }
    const kind = FOLDERS.find(([, re]) => re.test(family))?.[0] ?? 'Other Weapons';
    out.push(ammo(name, 'Unit Ammunition', kind, shots, tons, 'groundAmmo'));
    // The special rounds this weapon can fire.
    if (!['LRM', 'SRM', 'AC', 'ARROW_IV', 'LONG_TOM', 'SNIPER', 'THUMPER'].includes(family)) continue;
    for (const [key, m] of Object.entries(MUNITIONS)) {
      if (!m.applies({ name, clusterSize: size })) continue;
      const n = ['precision', 'ap'].includes(key) ? Math.floor(shots / 2) : shots * (key === 'caseless' ? 2 : 1);
      out.push(ammo(`${name} ${m.label}`, 'Special Munitions', kind, n, 1, 'groundAmmo'));
    }
  }
  for (const name of ['Bomb', 'Cluster Bomb', 'Laser-Guided Bomb']) out.push(ammo(name, 'Unit Ammunition', 'Other Weapons', 1, 1, 'groundAmmo', IMG.bomb));
  out.push(ammo('External Fuel Tank', 'Unit Ammunition', 'Other Weapons', 2, 1, 'groundAmmo', IMG.fluid));
  const supply = (name, folder, group, key, img) => out.push({ folder, item: { name, type: 'supplies', img, system: { description: '', supplyType: folder, quantity: 1, mass: 1000, cost: 0, notes: 'By the ton' }, flags: { 'mech-foundry': { store: { group, key } } } } });
  for (const f of SHIP_SUPPLY_FIELDS) supply(f.label, 'Ship Supplies', 'ship', f.key, f.key === 'fuel' ? IMG.fluid : f.key === 'spareParts' ? IMG.parts : IMG.stores);
  for (const g of GROUND_SUPPLY_GROUPS) for (const f of g.fields) supply(g.fields.length > 1 ? `${g.label}: ${f.label}` : f.label, 'Ground Forces Supplies', 'ground', f.key, g.label === 'Fuel' ? IMG.fluid : g.label === 'Spare Parts' ? IMG.parts : IMG.stores);
  return out;
}
let seed = null;
export const unitSupplySeed = () => seed ??= build();
