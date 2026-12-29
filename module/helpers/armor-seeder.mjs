import { ARMOR_SEED } from '../data/armor.mjs';
import { makeFolderedSeeder } from './pack-seeder.mjs';

/**
 * Seeds the `mech-foundry.armor` compendium with the A Time of War personal-armor
 * catalogue as GM-editable `armor` Items, foldered by armor type (Flak,
 * Ablative, Ballistic Plate, Concealed, …).
 */
export const seedArmor = makeFolderedSeeder('mech-foundry.armor', () => ARMOR_SEED, 'Armor');
