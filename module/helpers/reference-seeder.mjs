import { skillSeedItems, traitSeedItems, ATOW_SUBSKILLS, TRAIT_TP_CORRECTIONS } from '../data/atow-lists.mjs';
import { makeFolderedSeeder, writeEntries } from './pack-seeder.mjs';

export { registerSeedSettings as registerReferenceSeederSettings } from './pack-seeder.mjs';

/**
 * reference-seeder.mjs
 * --------------------
 * Seeds the editable Skills and Traits reference compendia (M7 item #7) from the
 * A Time of War master lists, and rebuilds the runtime config lists
 * (`game.mechfoundry.config.skillsList / traitsList / traitDescriptions`) FROM
 * the compendia so a GM's edits/additions flow through to the character wizard
 * without breaking any existing consumer.
 *
 * The config lists keep the exact shape the wizard/grant already expect
 * (skills: {name, links, tnc}; traits: {name, type, tp, desc}), reconstructed
 * losslessly from the seed's stored flags, or derived from the item's own
 * fields for GM-added entries that have no flags.
 */

const SKILLS_PACK = 'mech-foundry.skills';
const TRAITS_PACK = 'mech-foundry.traits';

const seedSkills = makeFolderedSeeder(SKILLS_PACK, () => skillSeedItems().map(item => ({ item })), 'Skills');
const seedTraits = makeFolderedSeeder(TRAITS_PACK, () => traitSeedItems().map(item => ({ item })), 'Traits', { correct: correctTraitRanges });

/** Correct Trait TP ranges earlier versions seeded wrongly, where they still hold the old value. */
async function correctTraitRanges(pack) {
  const updates = [], names = [];
  for (const doc of await pack.getDocuments()) {
    const fix = TRAIT_TP_CORRECTIONS.find(c => c.name === doc.name && c.from === doc.getFlag('mech-foundry', 'tp'));
    if (fix) { updates.push({ _id: doc.id, 'flags.mech-foundry.tp': fix.to }); names.push(doc.name); }
  }
  if (updates.length) await writeEntries(pack, TRAITS_PACK, [], updates);
  return names;
}

/** Seed both reference packs (GM only); see makeFolderedSeeder for the options. */
export async function seedReferenceCompendia(options = {}) {
  return await seedSkills(options) + await seedTraits(options);
}

const stripHtml = (s) => String(s || '').replace(/<[^>]+>/g, '').trim();
const reconstructLinks = (sys) =>
  [sys.linkedAttribute1, sys.linkedAttribute2].filter(Boolean).map(a => String(a).toUpperCase()).join('+');

/**
 * Rebuild the runtime config reference lists from the compendia. Falls back to
 * the imported master lists (already set at init) if a pack is unavailable.
 */
export async function rebuildReferenceConfig() {
  const cfg = game.mechfoundry?.config;
  if (!cfg) return;

  const skillsPack = game.packs?.get(SKILLS_PACK);
  if (skillsPack) {
    const docs = await skillsPack.getDocuments();
    if (docs.length) {
      cfg.skillsList = docs
        .filter(d => d.type === 'skill')
        .map(d => ({
          name: d.name,
          links: d.getFlag('mech-foundry', 'links') || reconstructLinks(d.system),
          tnc: d.getFlag('mech-foundry', 'tnc') || `${d.system.targetNumber}/${d.system.complexity}`,
          subskills: Array.isArray(d.system.subskills) && d.system.subskills.length
            ? d.system.subskills
            : (ATOW_SUBSKILLS[d.name] || [])
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  const traitsPack = game.packs?.get(TRAITS_PACK);
  if (traitsPack) {
    const docs = await traitsPack.getDocuments();
    if (docs.length) {
      cfg.traitsList = docs
        .filter(d => d.type === 'trait')
        .map(d => ({
          name: d.name,
          type: d.getFlag('mech-foundry', 'category') || d.system.traitType || 'positive',
          tp: d.getFlag('mech-foundry', 'tp') || String(d.system.cost ?? ''),
          desc: d.getFlag('mech-foundry', 'summary') || stripHtml(d.system.description),
          longDesc: d.system.description
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      cfg.traitDescriptions = Object.fromEntries(
        cfg.traitsList.map(t => [t.name, `${t.desc} (${t.type}, ${t.tp} TP)`])
      );
    }
  }
}
