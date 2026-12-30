import { AMMO_SEED } from '../data/ammo.mjs';
import { makeFolderedSeeder, writeEntries } from './pack-seeder.mjs';

/**
 * Seeds the `mech-foundry.ammunition` compendium with the A Time of War
 * ammunition catalogue (specialty rounds, standard reloads, power packs, and
 * ordnance) as GM-editable `ammo` Items, foldered by kind and, for ordnance, by
 * ordnance type.
 */
export const seedAmmo = makeFolderedSeeder('mech-foundry.ammunition', () => AMMO_SEED, 'Ammunition', { correct: correctAmmo });

const GDPC = 'GDPC Rounds (Gauss)';
/** GDPC rounds were seeded as sabots; they are gas canisters (p. 285). Only an unedited copy is changed. */
export async function correctAmmo(pack) {
  const old = (await pack.getDocuments()).filter(d => d.name === GDPC && d.system.ammoCategory === 'ballistics' && d.system.notes?.includes('discarding-sabot'));
  if (!old.length) return [];
  const { ammoCategory, ordnanceClass, ap, bd, damageType, bdFactorOverride, specialEffects, notes } = AMMO_SEED.find(e => e.item.name === GDPC).item.system;
  await writeEntries(pack, 'mech-foundry.ammunition', [], old.map(d => ({ _id: d.id, system: { ammoCategory, ordnanceClass, ap, bd, damageType, bdFactorOverride, specialEffects, notes } })));
  return [GDPC];
}
