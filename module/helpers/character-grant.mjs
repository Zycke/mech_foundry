import { CharacterBuilder, ATTRIBUTE_KEYS, isWildcard } from './character-builder.mjs';
import { getSkillLevelFromXP, learnerFrom } from './xp-math.mjs';
import { ATOW_SKILLS, ATOW_TRAITS, parseSkillLinks, parseSkillTNC } from '../data/atow-lists.mjs';

/**
 * character-grant.mjs
 * -------------------
 * Turns a finished character-builder result into a real Actor (milestone M5).
 * This is the single write path the wizard uses on Finish; keeping it here means
 * any future "apply a module" button can reuse it.
 *
 * The grant is idempotent: items it creates are flagged `fromWizard`, so
 * re-running the wizard on the same actor removes the previous wizard items and
 * recreates them rather than duplicating. Manually-added items and languages are
 * left alone, and XP and C-bills gained in play since the last build are kept.
 */

const FLAG_SCOPE = 'mech-foundry';

/** Look up a master skill by its ROOT name (before any "/subskill"). */
function skillMeta(rootName) {
  const list = game.mechfoundry?.config?.skillsList || ATOW_SKILLS;
  return list.find(s => s.name.toLowerCase() === rootName.toLowerCase()) || null;
}

/** Look up a master trait by its BASE name (before any "/descriptor"). */
function traitMeta(baseName) {
  const list = game.mechfoundry?.config?.traitsList || ATOW_TRAITS;
  return list.find(t => t.name.toLowerCase() === baseName.toLowerCase()) || null;
}

/** Build the Item creation data for a granted skill. */
export function buildSkillItem(key, xp) {
  const root = key.split('/')[0].trim();
  const meta = skillMeta(root);
  const [linkedAttribute1, linkedAttribute2] = parseSkillLinks(meta?.links);
  const { targetNumber, complexity } = parseSkillTNC(meta?.tnc);
  return {
    name: key,
    type: 'skill',
    system: { xp, linkedAttribute1, linkedAttribute2, targetNumber, complexity },
    flags: { [FLAG_SCOPE]: { fromWizard: true } }
  };
}

/** Build the Item creation data for a granted trait. */
export function buildTraitItem(name, xp) {
  const base = name.split('/')[0].trim();
  const meta = traitMeta(base);
  // Flexible traits (Wealth, Reputation) take their sign from the awarded XP.
  let traitType = meta?.type || 'positive';
  if (traitType === 'flexible') traitType = xp < 0 ? 'negative' : 'positive';
  return {
    name,
    type: 'trait',
    // Each Trait Point costs 100 XP (ATOW p.66).
    system: { xp, cost: xp / 100, traitType, purchased: true, description: meta ? (meta.longDesc || `<p>${meta.desc}</p>`) : '' },
    flags: { [FLAG_SCOPE]: { fromWizard: true } }
  };
}

/** Items for the phenotype's own Traits, which cost no XP. One the build already
 * paid for is not repeated. */
export function buildPhenotypeTraits(phenotype, traits, traitLevel) {
  const held = new Set(Object.entries(traits).filter(([, xp]) => xp).map(([name]) => name.toLowerCase()));
  return (phenotype?.bonusTraits || []).filter(name => !held.has(name.toLowerCase())).map(name => {
    const item = buildTraitItem(name, 0);
    item.system.cost = (item.system.traitType === 'negative' ? -1 : 1) * traitLevel(name);
    item.system.description ||= `<p>Granted by the ${foundry.utils.escapeHTML(phenotype.label || '')} phenotype.</p>`;
    item.flags[FLAG_SCOPE].phenotype = true;
    return item;
  });
}

/**
 * XP pool after this build. On a rebuild, XP earned since the last one stays
 * available; what was then spent on wizard-made stats returns with them, while
 * XP spent on Skills and Traits added by hand (which are kept) stays spent.
 */
function xpAfterBuild(actor, derived, last) {
  if (last?.spent == null) return { value: derived.remaining, spent: derived.spent };
  const now = actor.system.xp || {};
  const value = Number(now.value) || 0, spent = Number(now.spent) || 0;
  const earned = Math.max(0, value + spent - (Number(last.remaining) || 0) - (Number(last.spent) || 0));
  const kept = actor.items
    .filter(i => ['skill', 'trait'].includes(i.type) && !i.getFlag(FLAG_SCOPE, 'fromWizard'))
    .reduce((sum, i) => sum + Math.max(0, Number(i.system.xp) || 0), 0);
  const onKept = Math.min(kept, Math.max(0, spent - last.spent));
  return { value: derived.remaining + earned - onKept, spent: derived.spent + onKept };
}

/**
 * The actor's languages after this build: those added by hand, plus one for each
 * trained Language Skill (they remain Skills too — Language is a Skill in ATOW).
 * @returns {{ languages: object, ids: string[] }} `ids` are the ones made here
 */
function languagesAfterBuild(actor, state, last) {
  // Builds before the ids were recorded: recognise theirs by the Skill items made.
  const oldNames = new Set(actor.items.filter(i => i.type === 'skill' && i.getFlag(FLAG_SCOPE, 'fromWizard'))
    .map(i => /^language\/(.+)$/i.exec(i.name)?.[1].trim().toLowerCase()).filter(Boolean));
  const mine = (id, lang) => last?.languageIds ? last.languageIds.includes(id) : oldNames.has(String(lang?.name).toLowerCase());
  const languages = Object.fromEntries(Object.entries(actor.system.languages || {}).filter(([id, lang]) => !mine(id, lang)));
  const names = new Set(Object.values(languages).map(l => String(l?.name).toLowerCase()));

  const ids = [], primary = String(state.affiliationLanguages?.primary || '').toLowerCase();
  for (const [key, xp] of Object.entries(state.skills)) {
    const name = /^language\/(.+)$/i.exec(key)?.[1].trim();
    if (!name || isWildcard(name) || getSkillLevelFromXP(xp, learnerFrom(state.traits)) < 0 || names.has(name.toLowerCase())) continue;
    const id = foundry.utils.randomID();
    languages[id] = { name, type: name.toLowerCase() === primary ? 'primary' : 'secondary' };
    ids.push(id);
  }
  return { languages, ids };
}

/**
 * Apply a completed build to an actor.
 * @param {Actor} actor
 * @param {object} args
 * @param {object} args.state     the builder state
 * @param {object} args.derived   CharacterBuilder.derive(state, phenotype)
 * @param {object} args.choices   the wizard's { name, player, ... } choices
 * @param {string} [args.phenotypeKey]
 * @param {object} [args.phenotype]     its config entry (for bonusTraits)
 * @param {object[]} [args.moduleRefs]  { id, name, stage } of the modules used
 * @param {Function} [args.traitLevel]  Trait name → size of its lowest level in TP
 * @returns {Promise<Actor>}
 */
export async function grantCharacter(actor, { state, derived, choices, phenotypeKey, phenotype = null, moduleRefs = [], traitLevel = () => 0 }) {
  const last = actor.getFlag(FLAG_SCOPE, 'creation');   // the previous build, on a rebuild
  const { ForcedReplacement } = foundry.data.operators; // updates would merge into the old object
  // 1. Attribute + core system data.
  const system = { attributes: {}, xp: xpAfterBuild(actor, derived, last) };
  for (const k of ATTRIBUTE_KEYS) {
    const a = derived.attributes[k];
    system.attributes[k] = { value: a.value, xp: a.xp - a.wastedXP, modifier: a.modifier };
  }
  system.affiliation = state.affiliation || '';
  system.phenotype = phenotypeKey || state.phenotype || '';
  if (choices?.player) system.personalData = { player: choices.player };

  // Starting cash from the Wealth Trait (ATOW p.128; default 1,000). The player
  // buys gear from this via the normal inventory; any unspent C-bills remain. A
  // rebuild only adds the difference: gear already bought is not refunded.
  const wealth = CharacterBuilder.startingWealth(state);
  if (!last) system.cbills = wealth.cbills;
  else if (last.cbills != null) system.cbills = Math.max(0, (Number(actor.system.cbills) || 0) + wealth.cbills - last.cbills);

  const { languages, ids: languageIds } = languagesAfterBuild(actor, state, last);
  system.languages = ForcedReplacement.create(languages);

  // 2. The previous build's items, replaced below.
  const oldWizardItems = actor.items.filter(i => i.getFlag(FLAG_SCOPE, 'fromWizard')).map(i => i.id);

  // 3. Build skill + trait items.
  const items = [];
  for (const [key, xp] of Object.entries(state.skills)) {
    if (!xp) continue;
    items.push(buildSkillItem(key, xp));
  }
  for (const [name, xp] of Object.entries(state.traits)) {
    if (!xp) continue;
    items.push(buildTraitItem(name, xp));
  }
  items.push(...buildPhenotypeTraits(phenotype, state.traits, traitLevel));

  // 4. Write the actor: name/system update, then swap the items. The old ones go
  // last, so a failure never leaves the character without either set.
  const update = { system };
  if (choices?.name && choices.name !== actor.name) update.name = choices.name;
  await actor.update(update);
  if (items.length) await actor.createEmbeddedDocuments('Item', items);
  if (oldWizardItems.length) await actor.deleteEmbeddedDocuments('Item', oldWizardItems);

  // 5. Record a creation snapshot for the sheet summary + wizard re-open.
  await actor.update({ [`flags.${FLAG_SCOPE}.creation`]: ForcedReplacement.create({
    created: true,
    affiliation: state.affiliation || '',
    subAffiliation: state.subAffiliation || '',
    phenotype: phenotypeKey || '',
    age: derived.age,
    spent: derived.spent,
    remaining: derived.remaining,
    cbills: wealth.cbills,
    equipmentRating: wealth.rating,
    modules: state.modules.map(m => ({ stage: m.stage, name: m.name, xp: Number(m.xpCost) || 0 })),
    moduleRefs, languageIds, choices
  }) });

  return actor;
}
