import { WEAPON_SEED } from '../data/weapons.mjs';
import { makeFolderedSeeder } from './pack-seeder.mjs';

/**
 * Seeds the `mech-foundry.weapons` compendium with the A Time of War weapon
 * catalogue as GM-editable `weapon` Items, foldered by Skill and weapon
 * sub-category, e.g. Small Arms › Ballistic.
 */
const weaponSeed = () => WEAPON_SEED.map(e => ({ folder: e.skill, subfolder: e.category, item: e.item }));

export const seedWeapons = makeFolderedSeeder('mech-foundry.weapons', weaponSeed, 'Weapons');
