import { LIFE_MODULE_SEED, correctSeededLifeModules } from '../data/life-modules.mjs';
import { makeFolderedSeeder } from './pack-seeder.mjs';

/**
 * life-module-seeder.mjs
 * ----------------------
 * Seeds the `mech-foundry.life-modules` compendium with the starter set.
 * Everything it creates is a normal, fully GM-editable `lifeModule` Item.
 *
 * The seed content is generated at runtime rather than shipped as a compiled
 * LevelDB (no Foundry CLI in this workflow), so the on-disk pack is empty on a
 * fresh checkout/update; see pack-seeder.mjs for when entries are added.
 */
export const seedLifeModules = makeFolderedSeeder('mech-foundry.life-modules', () => LIFE_MODULE_SEED.map(item => ({ item })), 'Life Modules',
  { correct: correctSeededLifeModules, distinct: 'stage' }); // Farm is both an Early Childhood and a Late Childhood module
