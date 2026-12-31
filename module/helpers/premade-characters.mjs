import { PREMADE_CHARACTERS } from '../data/premade-characters.mjs';
import { AMMO_SEED } from '../data/ammo.mjs';
import { ARMOR_SEED } from '../data/armor.mjs';
import { ELECTRONICS_SEED } from '../data/electronics.mjs';
import { FIELD_GEAR_SEED } from '../data/field-gear.mjs';
import { MEDICAL_SEED } from '../data/medical.mjs';
import { WEAPON_SEED } from '../data/weapons.mjs';
import { buildPhenotypeTraits, buildSkillItem, buildTraitItem } from './character-grant.mjs';
import { makeFolderedSeeder } from './pack-seeder.mjs';

/**
 * The ready-made characters: `data/premade-characters.mjs` holds what the character wizard made of the recipes in
 * tools/premade-recipes.mjs; here each becomes a full `character` Actor in the "Ready-made Characters" compendium.
 */
const CATALOG = [WEAPON_SEED, ARMOR_SEED, AMMO_SEED, ELECTRONICS_SEED, FIELD_GEAR_SEED, MEDICAL_SEED];

/** A catalogue entry's Item data, by name. */
export function catalogItem(name) {
  const entry = CATALOG.flatMap(list => list).find(e => e.item.name === name);
  if (!entry) throw new Error(`No ${name} in the equipment catalogue`);
  return foundry.utils.deepClone(entry.item);
}

/** The Items for one line of gear: [name, how many, { worn, stored, load }]. */
function gearItems([name, count = 1, { worn = false, stored = false, load = '' } = {}], issued) {
  const make = () => {
    const item = { ...catalogItem(name), _id: foundry.utils.randomID() };
    item.system.carryStatus = worn ? 'equipped' : stored ? 'stored' : 'carried';
    if (issued) item.system.notes = [item.system.notes === '*' ? '' : item.system.notes, 'Issued: belongs to the employer.'].filter(Boolean).join(' ');
    return item;
  };
  // Field gear has a quantity; anything else is one Item each.
  const first = make();
  if (first.type === 'supplies') first.system.quantity = count;
  const items = first.type === 'supplies' ? [first] : [first, ...Array.from({ length: count - 1 }, make)];
  return load ? [...items, ...loadWeapon(first, load, issued)] : items;
}

/** Load a weapon from a fresh box or power pack, as loadAmmoIntoWeapon does: what is in the magazine is one stack, the rest another. */
function loadWeapon(weapon, name, issued) {
  const ammo = () => {
    const item = { ...catalogItem(name), _id: foundry.utils.randomID() };
    if (issued) item.system.notes = 'Issued: belongs to the employer.';
    return item;
  };
  const loaded = ammo(), { ammoCategory, quantity } = loaded.system;
  Object.assign(weapon.system, { loadedAmmo: loaded._id, loadedAmmoName: loaded.name, loadedAmmoCategory: ammoCategory });
  loaded.system.loadedInWeapon = weapon._id;
  if (ammoCategory === 'energy') return [loaded];
  const rounds = Math.min(weapon.system.ammo.max, quantity.value), rest = quantity.value - rounds;
  weapon.system.ammo.value = quantity.value = rounds;
  if (!rest) return [loaded];
  const spare = ammo();
  spare.system.quantity.value = rest;
  return [loaded, spare];
}

/** The Actor data of one ready-made character. */
export function characterData(p) {
  const { issued, bought } = p.gear;
  return {
    name: p.name, type: 'character', img: p.img,
    system: foundry.utils.deepClone({ ...p.system, biography: `<p><strong>${p.role}.</strong> ${p.blurb}</p>` }),
    items: [
      ...Object.entries(p.skills).map(([key, xp]) => buildSkillItem(key, xp)),
      ...Object.entries(p.traits).map(([name, xp]) => buildTraitItem(name, xp)),
      ...buildPhenotypeTraits({ label: p.phenotypeLabel, bonusTraits: Object.keys(p.phenotypeTraits) }, {}, name => Math.abs(p.phenotypeTraits[name])),
      ...issued.flatMap(g => gearItems(g, true)), ...bought.flatMap(g => gearItems(g, false))
    ],
    prototypeToken: { name: p.name, actorLink: true, texture: { src: p.img } },
    flags: { 'mech-foundry': { creation: foundry.utils.deepClone(p.creation) } }
  };
}

const premadeSeed = () => PREMADE_CHARACTERS.map(p => ({ folder: p.role, item: characterData(p) }));

export const seedCharacters = makeFolderedSeeder('mech-foundry.characters', premadeSeed, 'Ready-made Characters');
