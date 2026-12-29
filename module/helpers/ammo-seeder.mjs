import { AMMO_SEED } from '../data/ammo.mjs';
import { makeFolderedSeeder } from './pack-seeder.mjs';

/**
 * Seeds the `mech-foundry.ammunition` compendium with the A Time of War
 * ammunition catalogue (specialty rounds, standard reloads, power packs, and
 * ordnance) as GM-editable `ammo` Items, foldered by kind and, for ordnance, by
 * ordnance type.
 */
export const seedAmmo = makeFolderedSeeder('mech-foundry.ammunition', () => AMMO_SEED, 'Ammunition');
