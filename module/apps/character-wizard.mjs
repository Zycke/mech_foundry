import { CharacterBuilder, ATTRIBUTE_KEYS, SEVERITY, FIELD_SKILL_COST, PRIMARY_LANGUAGE_KEY, affiliationCategory, isWildcard } from '../helpers/character-builder.mjs';
import * as XP from '../helpers/xp-math.mjs';
import { ATOW_SKILLS, ATOW_TRAITS, ATOW_TRAIT_DESCRIPTIONS, ATOW_SUBSKILLS, SUBSKILL_ROOTS } from '../data/atow-lists.mjs';
import { SKILL_FIELDS } from '../data/skill-fields.mjs';
import { withSeedDefaults } from '../data/life-modules.mjs';
import { applyRuleEffects, fieldBan, moduleRule, rulesFor, stage2Alternatives, unmetModuleRules, variantBan } from '../helpers/creation-rules.mjs';
import { grantCharacter } from '../helpers/character-grant.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const PACK_ID = 'mech-foundry.life-modules';

/**
 * The ordered wizard steps. Stages 1 & 2 are single-select; 3 & 4 are
 * multi-select. The flexible-XP step only has work when a chosen module
 * allocated flexible pools.
 */
const STEPS = [
  { id: 'concept', label: 'Concept' },
  { id: 'affiliation', label: 'Affiliation' },
  { id: 'phenotype', label: 'Phenotype' },
  { id: 'stage1', label: 'Childhood', stage: 1, multi: false },
  { id: 'stage2', label: 'Teen Years', stage: 2, multi: false },
  { id: 'stage3', label: 'Higher Ed', stage: 3, multi: true },
  { id: 'stage4', label: 'Real Life', stage: 4, multi: true },
  { id: 'flexible', label: 'Flexible XP' },
  { id: 'spend', label: 'Finalize' },
  { id: 'review', label: 'Review' }
];

/** Clan caste variant keys grouped by the caste families Stage-4 prereqs use. */
const CASTE_GROUPS = {
  warrior: ['mechwarrior', 'elemental', 'elemental-adv', 'aerospace', 'aerospace-naval', 'warrior-other'],
  scientist: ['scientist'], technician: ['technician'], merchant: ['merchant'], laborer: ['laborer']
};

/** Map a flexible pool's `targets` to a concrete builder kind (null = player picks). */
function kindForTargets(targets) {
  switch (targets) {
    case 'attributes': return 'attribute';
    case 'skills': return 'skill';
    case 'traits': return 'trait';
    default: return null; // 'any'
  }
}

/** The alternatives in a hint like "Land or Sea" or "Choose either FedSuns or Lyran"
 * ([] when it leaves the choice open, e.g. "Any Interest or Science"). */
function hintAlternatives(hint) {
  const list = String(hint || '').replace(/^choose\s+(?:either|one from)?\s*/i, '');
  if (!/\bor\b/i.test(list) || /\bany\b/i.test(list)) return [];
  return list.split(/,\s*|\s+or\s+/i).map(x => x.trim()).filter(Boolean);
}

/** Why a bought negative Trait gave less than its row asks for. */
const BOUGHT_REASONS = {
  cap: 'the 10% cap is reached', limit: "the Trait's own maximum",
  literate: 'a Language Skill at level 4+ rules it out'
};

/** What Fast and Slow Learner do to the cost of Skills (ATOW p. 95). */
const LEARNER_NOTES = {
  slow: 'Slow Learner: every Skill level costs 20% more XP. 300 XP in Fast Learner cancels it.',
  fast: 'Fast Learner: every Skill level costs 20% less XP.'
};

/** An empty set of wizard choices. */
const newChoices = (name = '') => ({
  name, player: '',
  affiliationId: '', subAffiliationKey: '',
  birthAffiliationId: '', birthSubAffiliationKey: '', // ComStar/WoB "birth" affiliation, or the one left
  changedAffiliation: false,               // born into another affiliation (all XP of both halved)
  phenotypeKey: '',
  modules: { 1: '', 2: '', 3: [], 4: [] }, // stage -> id | id[]
  variants: {},                            // moduleId -> chosen variant key
  fields: {},                              // stage-3 schoolId -> { basic, advanced[], special[] }
  flexible: {},                            // sourceKey -> [{ kind, key }]  (count pools)
  lumpFlexible: {},                        // sourceKey -> [{ id, kind, key, amount }] (lump pools)
  subskills: {},                           // subskill sourceKey -> chosen text
  optimize: { attributes: false, traits: false, skills: false }, // reclaim excess XP
  boughtTraits: [],                        // [{ name, tp }] negative traits bought for XP
  freeSpend: { attributes: {}, skills: [], traits: [] } // leftover-pool spend: { id, key, xp } rows
});

/** Subskill choices made on the Finalize step (the rest belong to Flexible XP). */
const isSpendChoice = (p) => p.sourceKey.startsWith('spend~');

/**
 * character-wizard.mjs
 * --------------------
 * Step-by-step A Time of War character-creation wizard (ApplicationV2).
 *
 * The player's choices are kept in #choices; every change rebuilds the builder
 * state from them. Finish writes the result with grantCharacter(), which also
 * stores the choices so the wizard reopens with them for a rebuild.
 */
export class CharacterWizard extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {object} CharacterBuilder state (rebuilt from #choices). */
  #state;
  /** @type {number} current step index into STEPS */
  #step = 0;
  #choices = newChoices();
  /** @type {Object<number, object[]>|null} cached modules ({ id, name, img, uuid, system }) grouped by stage */
  #modulesCache = null;
  /** @type {string|null} the choices as opened (JSON), to notice unsaved ones. */
  #baseline = null;
  /** @type {boolean} Finish is writing the character, or has done so. */
  #finishing = false;
  /** @type {Actor|null} the actor Finish writes to (null = a new one). */
  actor;

  constructor(options = {}) {
    super(options);
    this.actor = options.actor ?? null;
    if (this.actor?.name && this.actor.name !== 'New Actor') this.#choices.name = this.actor.name;
    this.#state = this.#freshState();
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'mf-character-wizard-{id}', // one window per actor (see uniqueId below)
    classes: ['mech-foundry', 'character-wizard'],
    tag: 'form',
    position: { width: 780, height: 740 },
    window: { title: 'MECHFOUNDRY.WizardTitle', icon: 'fa-solid fa-hat-wizard', resizable: true },
    form: { handler: CharacterWizard.#onFormChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      goToStep: CharacterWizard.#onGoToStep,
      startOver: CharacterWizard.#onStartOver,
      back: CharacterWizard.#onBack,
      next: CharacterWizard.#onNext,
      selectAffiliation: CharacterWizard.#onSelectAffiliation,
      selectSubAffiliation: CharacterWizard.#onSelectSubAffiliation,
      selectBirthAffiliation: CharacterWizard.#onSelectBirthAffiliation,
      selectBirthSubAffiliation: CharacterWizard.#onSelectBirthSubAffiliation,
      toggleChangedAffiliation: CharacterWizard.#onToggleChangedAffiliation,
      selectPhenotype: CharacterWizard.#onSelectPhenotype,
      selectStageModule: CharacterWizard.#onSelectStageModule,
      toggleStageModule: CharacterWizard.#onToggleStageModule,
      addStageModule: { handler: CharacterWizard.#onAddStageModule, buttons: [0, 2] },
      removeStageInstance: CharacterWizard.#onRemoveStageInstance,
      selectVariant: CharacterWizard.#onSelectVariant,
      selectFieldBasic: CharacterWizard.#onSelectFieldBasic,
      toggleFieldAdvanced: CharacterWizard.#onToggleField,
      toggleFieldSpecial: CharacterWizard.#onToggleField,
      spendAttr: CharacterWizard.#onSpendAttr,
      toggleOptimize: CharacterWizard.#onToggleOptimize,
      finish: CharacterWizard.#onFinish
    }
  };

  /** @override */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    options.uniqueId = options.actor?.uuid ? options.actor.uuid.replace(/\./g, '-') : 'new';
    return options;
  }

  /** @override — a wizard already open for the same character comes to the front
   * instead of being replaced by an empty one. */
  async render(options, _options) {
    const open = this.rendered ? null : foundry.applications.instances?.get(this.id);
    if (open && open !== this) {
      if (open.minimized) await open.maximize();
      open.bringToFront();
      return open;
    }
    return super.render(options, _options);
  }

  /** @override — closing throws the choices away, so ask first. */
  async close(options = {}) {
    if (!this.#finishing && this.#isDirty()) {
      const discard = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize('MECHFOUNDRY.WizardTitle') },
        content: '<p>Close the wizard and discard the choices you have made?</p>',
        rejectClose: false, modal: true
      });
      if (!discard) return this;
    }
    return super.close(options);
  }

  #isDirty() { return this.#baseline !== null && JSON.stringify(this.#choices) !== this.#baseline; }

  /** @override — `scrollable` keeps the body's scroll position across re-renders
   * (selecting an option re-renders the part, which would otherwise jump to top). */
  static PARTS = {
    body: {
      template: 'systems/mech-foundry/templates/apps/character-wizard.hbs',
      scrollable: ['.wizard-body']
    }
  };

  /** @override — after each render, force every stamped `<select>` to the value
   *  the state says it should hold. A submitOnChange re-render can otherwise
   *  leave a reused/refocused select showing a stale option (e.g. the flexible-XP
   *  kind reverting to "Attribute" when no target is picked yet). */
  _onRender(context, options) {
    super._onRender?.(context, options);
    for (const sel of this.element.querySelectorAll('select[data-value]')) {
      const want = sel.dataset.value ?? '';
      if (sel.value !== want) sel.value = want;
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  State & data                                                           */
  /* ---------------------------------------------------------------------- */

  #freshState() {
    let startingXP;
    try { startingXP = game.settings.get('mech-foundry', 'creationStartingXP'); } catch (_e) { /* pre-ready */ }
    return CharacterBuilder.createState({ startingXP });
  }

  /** Load all life modules once, grouped by stage (universal excluded). */
  async #loadModules() {
    if (this.#modulesCache) return this.#modulesCache;
    const byStage = { 0: [], 1: [], 2: [], 3: [], 4: [] };
    const pack = game.packs?.get(PACK_ID);
    if (pack) {
      const docs = await pack.getDocuments();
      for (const d of docs) {
        if (d.type !== 'lifeModule') continue;
        if (d.system.affiliationKey === 'universal') continue; // engine applies this
        const st = Number(d.system.stage);
        if (byStage[st]) byStage[st].push({ id: d.id, name: d.name, img: d.img, uuid: d.uuid, system: withSeedDefaults(d.name, d.system) });
      }
      for (const st of Object.keys(byStage)) byStage[st].sort((a, b) => a.name.localeCompare(b.name));
    }
    this.#modulesCache = byStage;
    return byStage;
  }

  /** First render: reopen with the choices this character was built from. */
  async #restoreChoices() {
    if (this.#baseline !== null) return;
    this.#baseline = JSON.stringify(this.#choices);
    const saved = this.actor?.getFlag?.('mech-foundry', 'creation');
    if (!saved?.choices) return;
    const byStage = await this.#loadModules();
    const docs = Object.values(byStage).flat();
    const known = new Set(docs.map(d => d.id));

    // A reseeded compendium has new ids: follow each module by name and stage.
    let json = JSON.stringify(saved.choices);
    for (const ref of this._asArray(saved.moduleRefs)) {
      const now = known.has(ref.id) ? null : (byStage[ref.stage] || []).find(d => d.name === ref.name);
      if (now) json = json.replaceAll(ref.id, now.id);
    }
    const old = JSON.parse(json), c = newChoices(), blank = newChoices();
    for (const k of Object.keys(c)) if (old[k] != null) c[k] = old[k];
    c.modules = { ...blank.modules, ...old.modules };
    c.optimize = { ...blank.optimize, ...old.optimize };
    c.freeSpend = { ...blank.freeSpend, ...old.freeSpend };
    c.name = this.actor.name;

    let lost = 0;
    const keep = (id) => { if (!id || known.has(id)) return id; lost += 1; return ''; };
    c.affiliationId = keep(c.affiliationId);
    c.birthAffiliationId = keep(c.birthAffiliationId);
    for (const st of [1, 2]) c.modules[st] = keep(c.modules[st]);
    c.modules[3] = this._asArray(c.modules[3]).filter(keep);
    c.modules[4] = this._asArray(c.modules[4]).filter(e => keep(e.id));
    if (lost) ui.notifications?.warn(`${lost} module(s) this character was built from are no longer in the Life Modules compendium. Choose replacements.`);

    this.#choices = c;
    this.#baseline = JSON.stringify(c);
    await this.#rebuildState();
  }

  async #getAffiliations() {
    const byStage = await this.#loadModules();
    return byStage[0].filter(d => d.system.moduleType === 'affiliation');
  }

  /** The rules of the chosen affiliation(s): `own` are in force, `all` also hold those of an affiliation since left. */
  #affiliationRules() {
    const of = (id, sub) => { const a = this.#modulesCache?.[0]?.find(d => d.id === id); return a ? rulesFor(a.name, sub) : []; };
    const c = this.#choices, own = of(c.affiliationId, c.subAffiliationKey);
    const birth = this.#needsBirthAffiliation() ? of(c.birthAffiliationId, c.birthSubAffiliationKey) : [];
    return { own: this.#hasChanged() ? own : [...birth, ...own], all: [...birth, ...own] };
  }

  /** The modules offered at a stage: some realms let a child go straight to work instead of Stage 2, up to age 18. */
  #stageList(stage) {
    const list = this.#modulesCache?.[stage] || [];
    if (Number(stage) !== 2) return list;
    const work = stage2Alternatives(this.#affiliationRules().all);
    return [...list, ...(this.#modulesCache?.[4] || []).filter(m => work.includes(m.name))
      .map(m => ({ ...m, system: { ...m.system, stage: 2, homeStage: 4, time: 8, notes: `In place of a Stage 2 module: the character starts work and is 18 at the end of it. ${m.system.notes || ''}`.trim() } }))];
  }

  /** Every currently-selected module doc (Stages 0-3), in application order.
   * Stage 4 is applied separately (repeat-aware) — see #applyStageFour. */
  async #selectedModuleDocs() {
    await this.#loadModules();
    const find = (st, id) => this.#stageList(st).find(m => m.id === id) || null;
    const docs = [];
    const aff = find(0, this.#choices.affiliationId);
    if (aff) docs.push(aff);
    for (const st of [1, 2]) { const m = find(st, this.#choices.modules[st]); if (m) docs.push(m); }
    for (const id of this.#choices.modules[3]) { const m = find(3, id); if (m) docs.push(m); }
    return docs;
  }

  /** Unique Stage-4 module docs currently taken (for review/validation/grant). */
  async #stageFourDocs() {
    const byStage = await this.#loadModules();
    const list = byStage[4] || [];
    const seen = new Set(), docs = [];
    for (const entry of this.#choices.modules[4]) {
      const id = entry.id;
      if (seen.has(id)) continue;
      const m = list.find(x => x.id === id);
      if (m) { seen.add(id); docs.push(m); }
    }
    return docs;
  }

  /** The compendium entries this build uses, to find them again after a reseed. */
  async #moduleRefs() {
    const byStage = await this.#loadModules();
    const birth = byStage[0].filter(d => d.id === this.#choices.birthAffiliationId);
    return [...await this.#selectedModuleDocs(), ...birth, ...await this.#stageFourDocs()]
      .map(d => ({ id: d.id, name: d.name, stage: Number(d.system.homeStage ?? d.system.stage) }));
  }

  /** Map every applied module *record id* to its source system data, so
   *  validate() can look up legality even for Stage-4 records whose ids are
   *  `s4:<iid>:<docId>[:sub|:var|:rep]` rather than a raw document id. */
  async #modulesByRecordId() {
    const docs = [...await this.#selectedModuleDocs(), ...await this.#stageFourDocs()];
    const byDocId = Object.fromEntries(docs.map(d => [d.id, d.system]));
    const map = { ...byDocId };
    for (const rec of this.#state.modules) {
      const id = String(rec.id);
      if (id.startsWith('s4:')) {
        const docId = id.split(':')[2];       // s4 : iid : docId : [sub|var|rep]
        if (byDocId[docId]) map[id] = byDocId[docId];
      }
    }
    return map;
  }

  /**
   * Aggregate the attribute minimums required by every currently-selected module
   * (most-restrictive-wins). Feeds the top bar so a player can see the target
   * each attribute must reach, even before it's met.
   * @returns {Promise<Record<string, number>>} lowercase attr → highest minimum
   */
  async #requiredAttributes() {
    const req = {};
    const bump = (obj) => {
      for (const [k, min] of Object.entries(obj || {})) {
        const n = Number(min) || 0;
        if (n > (req[k] || 0)) req[k] = n;
      }
    };
    // Module-level minimums (affiliation, Stage 1-4 modules).
    for (const sys of Object.values(await this.#modulesByRecordId())) bump(sys?.prerequisites?.attributes);
    // Stage-3 Skill Fields carry their own attribute minimums under `req.attrs`
    // (or the lower `req.alt` ones, when the Field those depend on is held).
    for (const f of this.#state.fields) if (f.validate) {
      const alt = f.req.alt;
      bump(alt && CharacterBuilder.hasField(this.#state, alt.fields) ? alt.attrs : f.req.attrs);
    }
    return req;
  }

  /** Stage-4 instances whose categorical prerequisite broke after they were
   *  added (their XP is not applied) — surfaced as errors on Review/Finish. */
  async #stageFourUnmetIssues() {
    return (this.#state.stage4Unmet || []).map(u => ({
      severity: SEVERITY.ERROR, code: 'stage4-prereq-unmet',
      message: `${u.name}: its prerequisite is no longer met — remove it or restore the requirement.`
    }));
  }

  /** Everything wrong with the build, as Review lists it and Finish checks it. */
  async #issues() {
    const byStage = await this.#loadModules();
    const schools = this.#choices.modules[3].map(id => byStage[3].find(m => m.id === id)).filter(Boolean)
      .map(m => ({ name: m.name, type: m.system.schoolType, selection: this.#choices.fields[m.id] }));
    return [...await this.#stageFourUnmetIssues(), ...CharacterBuilder.validate(this.#state, {
      phenotype: this.#phenotypeEntry(), phenotypeKey: this.#choices.phenotypeKey,
      modules: await this.#modulesByRecordId(), strict: this.#isStrict(), schools, limitOf: this.#traitLimitFn(),
      casteGroup: this.#characterCasteGroup(), subKeys: this.#subKeys(), variants: this.#takenVariants()
    })];
  }

  /** The sub-affiliations held. */
  #subKeys() { return [this.#choices.subAffiliationKey, this.#choices.birthSubAffiliationKey].filter(Boolean); }

  /** The castes and branches chosen, as { key, name }. */
  #takenVariants() {
    const all = Object.values(this.#modulesCache || {}).flat();
    return Object.entries(this.#choices.variants).filter(([id, key]) => key && this.#taken(id))
      .map(([id, key]) => ({ key, name: this._asArray(all.find(m => m.id === id)?.system.variants).find(v => v.key === key)?.name || key }));
  }

  /** Is a module part of the build? (Not the affiliation a character has left.) */
  #taken(id) {
    const { affiliationId, birthAffiliationId, modules } = this.#choices;
    return id === affiliationId || (id === birthAffiliationId && !this.#hasChanged()) || [modules[1], modules[2], ...modules[3], ...modules[4].map(e => e.id)].includes(id);
  }

  #isStrict() {
    try { return game.settings.get('mech-foundry', 'creationStrictness') === 'strict'; } catch (_e) { return false; /* pre-ready */ }
  }

  /** Name every "/Any" grant the player has already chosen a subskill for.
   * '__other__' is the "Other…" placeholder before a value is typed. */
  #resolveSubskills() {
    for (const p of this.#state.subskillPending) {
      const chosen = this.#choices.subskills[p.sourceKey];
      if (chosen && chosen !== '__other__' && !p.resolved) CharacterBuilder.resolveSubskill(this.#state, p.sourceKey, chosen);
    }
  }

  /** Rebuild the builder state from the current choices. */
  async #rebuildState() {
    this.#state = this.#freshState();
    this.#state.phenotype = this.#choices.phenotypeKey;

    const docs = await this.#selectedModuleDocs();
    const aff = docs.find(d => Number(d.system.stage) === 0);
    if (!aff) return; // no affiliation yet -> nothing else applies

    // ComStar / Word of Blake stacks a second "birth" affiliation (ATOW p.74):
    // the character is born elsewhere, then joins the order. The birth affiliation
    // is the cultural origin (drives the primary language and module legality);
    // ComStar's own grants and 50-XP cost apply on top, at full price, and its
    // own modules stay open to the character.
    const byStage = await this.#loadModules();
    // A character who changed affiliation holds two as well, but each at half its
    // cost and XP, and only the final one's restrictions apply (ATOW p. 63).
    const changed = this.#hasChanged();
    const birthAff = this.#needsBirthAffiliation()
      ? (byStage[0] || []).find(a => a.id === this.#choices.birthAffiliationId && !a.system.requiresBirthAffiliation)
      : null;
    const birthSub = birthAff
      ? this._asArray(birthAff.system.subAffiliations).find(s => s.key === this.#choices.birthSubAffiliationKey)
      : null;

    // The chosen sub-affiliation of the primary (ComStar / non-ComStar) affiliation.
    const sub = this._asArray(aff.system.subAffiliations)
      .find(s => s.key === this.#choices.subAffiliationKey);

    // Cultural origin: the birth affiliation when present, else the affiliation
    // itself. This drives module legality, Clan status, and the primary language.
    const origin = changed ? aff : birthAff || aff;
    const originSub = birthAff && !changed ? birthSub : sub;
    this.#state.affiliation = birthAff ? `${aff.name} (${changed ? 'born: ' : ''}${birthAff.name})` : aff.name;
    this.#state.changedAffiliation = changed && !!birthAff;
    this.#state.rules = this.#affiliationRules().own;
    const share = (bundle) => changed ? CharacterBuilder.halve(bundle) : bundle;
    this.#state.affiliationKey = origin.system.affiliationKey || '';
    this.#state.affiliationKeys = [...new Set([origin, aff, ...(birthAff ? [birthAff] : [])].map(d => d.system.affiliationKey || ''))];
    this.#state.originSubKey = originSub?.key || '';
    this.#state.isClan = this.#state.affiliationKey === 'clan';

    // Resolve languages before the universal grant. A sub-affiliation's own
    // languages override its affiliation's ("See sub-affiliation" realms). For a
    // ComStar character the birth affiliation supplies the primary language and
    // ComStar's own primary (English) is folded in as an extra secondary.
    const pairs = birthAff ? [{ a: birthAff, s: birthSub }, { a: aff, s: sub }] : [{ a: aff, s: sub }];
    const primaryOf = ({ a, s }) => s?.primaryLanguage || a.system.primaryLanguage || '';
    const primaryLang = pairs.map(primaryOf).find(Boolean) || '';
    const secondaryLang = [...new Set(pairs.flatMap(p => {
      const own = (p.s && this._asArray(p.s.secondaryLanguages).length)
        ? this._asArray(p.s.secondaryLanguages)
        : this._asArray(p.a.system.secondaryLanguages);
      const prim = primaryOf(p);
      return prim && prim !== primaryLang ? [...own, prim] : own; // e.g. ComStar's English
    }).filter(Boolean))];
    // A clean primary-language label: the resolved language, else the origin
    // key capitalised, else the display name without any "(...)" suffix.
    const langName = primaryLang
      || (origin.system.affiliationKey && origin.system.affiliationKey !== 'universal'
        ? origin.system.affiliationKey.charAt(0).toUpperCase() + origin.system.affiliationKey.slice(1)
        : origin.name.replace(/\s*\(.*\)\s*$/, '').trim());
    this.#state.affiliationLanguages = { primary: langName, secondary: secondaryLang };
    CharacterBuilder.applyUniversalFixedXP(this.#state, { primaryLanguageName: langName });
    // An open primary language ("Any") is the player's choice; settle it first so
    // later "Language/Affiliation" grants land on it.
    this.#resolveSubskills();
    const ownLang = this.#state.subskillPending.find(p => p.sourceKey === PRIMARY_LANGUAGE_KEY)?.resolved;
    if (ownLang) this.#state.affiliationLanguages.primary = ownLang;

    // Birth affiliation (ComStar only): full XP and full cost, applied first.
    if (birthAff) {
      // Leaving one Clan for another of the same affiliation: the two records need ids of their own.
      const birthId = birthAff.id === aff.id ? `birth:${birthAff.id}` : birthAff.id;
      CharacterBuilder.applyModule(this.#state, share(birthAff.system), { id: birthId, name: birthAff.name, uuid: birthAff.uuid });
      // Birth caste/variant (e.g. a ComStar acolyte born into a Clan).
      const birthVariant = this._asArray(birthAff.system.variants).find(v => v.key === this.#choices.variants[birthAff.id]);
      if (birthVariant) CharacterBuilder.applyModule(this.#state, share({
        stage: 0, xpCost: Number(birthVariant.xpCost) || 0, time: 0,
        fixedXP: birthVariant.fixedXP, flexibleXP: birthVariant.flexibleXP
      }), { id: `variant:${birthId}:${birthVariant.key}`, name: `${birthAff.name} — ${birthVariant.name}`, part: true });
      if (birthSub) CharacterBuilder.applyModule(this.#state, share({
        stage: 0, xpCost: 0, time: 0, fixedXP: birthSub.fixedXP, flexibleXP: birthSub.flexibleXP
      }), { id: `birthsub:${birthSub.key}`, name: `${birthAff.name} — ${birthSub.name}`, part: true });
    }

    // Main affiliation module.
    CharacterBuilder.applyModule(this.#state, share(aff.system), { id: aff.id, name: aff.name, uuid: aff.uuid });

    // Optional affiliation variant (e.g. a Clan Caste), picked alongside the
    // sub-affiliation in the Affiliation step.
    const affVariant = this._asArray(aff.system.variants).find(v => v.key === this.#choices.variants[aff.id]);
    if (affVariant) {
      CharacterBuilder.applyModule(this.#state, share({
        stage: 0, xpCost: Number(affVariant.xpCost) || 0, time: 0,
        fixedXP: affVariant.fixedXP, flexibleXP: affVariant.flexibleXP
      }), { id: `variant:${aff.id}:${affVariant.key}`, name: `${aff.name} — ${affVariant.name}`, part: true });
    }

    // Optional sub-affiliation: applied as an extra Stage 0 bundle (resolved above).
    if (sub) {
      this.#state.subAffiliation = sub.name;
      CharacterBuilder.applyModule(this.#state, share({
        stage: 0, xpCost: 0, time: 0, fixedXP: sub.fixedXP, flexibleXP: sub.flexibleXP
      }), { id: `subaff:${sub.key}`, name: `${aff.name} — ${sub.name}`, part: true });
    }

    // Remaining stage modules (everything except the affiliation doc), each
    // followed by its chosen variant (caste/branch) bundle, if any.
    for (const d of docs) {
      if (d.id === aff.id) continue;
      CharacterBuilder.applyModule(this.#state, d.system, { id: d.id, name: d.name, uuid: d.uuid });
      this.#registerModuleFields(d.system.grantsFields, d.id, d.name);
      const variant = this._asArray(d.system.variants).find(v => v.key === this.#choices.variants[d.id]);
      if (variant) {
        CharacterBuilder.applyModule(this.#state, {
          stage: d.system.stage, xpCost: Number(variant.xpCost) || 0, time: 0,
          fixedXP: variant.fixedXP, flexibleXP: variant.flexibleXP
        }, { id: `variant:${d.id}:${variant.key}`, name: `${d.name} — ${variant.name}`, part: true });
        this.#registerModuleFields(variant.grantsFields, `variant:${d.id}:${variant.key}`, `${d.name} — ${variant.name}`);
      }
      // Stage 3 schools: conditional penalty (if earlier modules were skipped)
      // and the player's chosen Skill Fields (each grants +30/skill at 24/skill).
      if (Number(d.system.stage) === 3) {
        CharacterBuilder.applyConditionalXP(this.#state, d.system.conditionalXP);
        this.#applyChosenFields(d);
      }
    }

    // Name the "/Any" grants so far: pools limited to Field Skills offer the
    // Skills those ended up as.
    this.#resolveSubskills();

    // Stage 4 (Real Life): apply each instance in order. The 2nd+ instance of
    // the same module is a repeat (Skill + Flexible XP only), still full cost.
    await this.#applyStageFour();

    // Re-apply saved flexible assignments against the freshly-created pools.
    for (const pool of this.#state.flexiblePending) {
      if (pool.lump) {
        // Lump pool: distribute saved {kind,key,amount} rows, never over the total.
        const allocs = this.#choices.lumpFlexible[pool.sourceKey] || [];
        let total = 0;
        const used = new Map(); // XP already placed under each limit
        pool.requested = 0;
        pool.blocked = [];
        for (const [i, a] of allocs.entries()) {
          const amt = Math.max(0, Number(a?.amount) || 0);
          if (!a?.key || amt <= 0) continue;
          pool.requested += amt;
          if (total + amt > pool.amount) continue;
          const kind = a.kind || kindForTargets(pool.targets) || 'attribute';
          const limit = pool.limits.find(l => l.kinds.includes(kind)), under = limit?.each ? `${kind}:${a.key}` : limit;
          if (limit && (used.get(under) || 0) + amt > limit.max) {
            pool.blocked.push(`${kind === 'attribute' ? a.key.toUpperCase() : a.key} +${amt}`);
            continue;
          }
          if (limit) used.set(under, (used.get(under) || 0) + amt);
          try {
            CharacterBuilder.addPick(this.#state, { kind, key: a.key, xp: amt, sourceKey: `${pool.sourceKey}~${a.id ?? i}`, moduleId: pool.moduleId });
            total += amt;
          } catch (_e) { /* invalid target */ }
        }
        pool.allocated = total;
        continue;
      }
      const saved = this.#choices.flexible[pool.sourceKey] || [];
      for (const [slot, raw] of saved.slice(0, pool.count).entries()) {
        if (!raw?.key) continue;
        const kind = raw.kind || kindForTargets(pool.targets);
        if (!kind) continue;
        try { CharacterBuilder.assignFlexible(this.#state, pool.id, { kind, key: raw.key, slot }); }
        catch (_e) { /* choice no longer valid after a module change */ }
      }
    }

    this.#resolveSubskills();

    // XP a Trait brings along for this affiliation.
    applyRuleEffects(this.#state);

    // Finalization post-pass (ATOW pp.96-97), in book order: resolve opposed
    // Traits, optimize (reclaim excess XP), then buy additional XP via negatives.
    CharacterBuilder.resolveOpposedTraits(this.#state);
    const pheno = this.#phenotypeEntry();
    this.#state.optimizeReclaimed = CharacterBuilder.optimize(this.#state, this.#choices.optimize,
      { limitOf: this.#traitLimitFn(), attributeCaps: this.#attributeCaps(pheno), learner: this.#learnerToBe() });
    const boughtDetail = [];
    this.#state.additionalXPGained = CharacterBuilder.applyBoughtTraits(this.#state, this.#choices.boughtTraits, this.#traitLimitFn(), boughtDetail);
    this.#state.boughtDetail = boughtDetail;
    // An Attribute at 0 is raised to 1, once nothing else is still to be handed out.
    if (this.#choices.modules[1] && this.#choices.modules[2] && CharacterBuilder.flexibleResolved(this.#state) && this.#subskillsDone(false)) CharacterBuilder.raiseToMinimum(this.#state, pheno);

    // Apply leftover-pool free spend (attributes at 100 XP/point, skills, traits).
    // Rows the pool can't afford are collected so the UI can flag them rather
    // than silently displaying a spend that never happened.
    const caps = this.#attributeCaps(pheno);
    const overspent = [], limited = [];
    for (const [key, count] of Object.entries(this.#choices.freeSpend.attributes || {})) {
      const n = Number(count) || 0;
      if (n <= 0) continue;
      const currentScore = XP.getAttributeScoreFromXP(this.#state.attributes[key] || 0);
      const buyable = Math.max(0, Math.min(n, (caps[key] ?? Infinity) - currentScore));
      if (buyable > 0 && !CharacterBuilder.spendPool(this.#state, { kind: 'attribute', key, xp: buyable * 100 })) {
        overspent.push({ kind: 'attribute', key: key.toUpperCase(), xp: buyable * 100 });
      }
    }
    for (const [i, s] of (this.#choices.freeSpend.skills || []).entries()) {
      const xp = Number(s?.xp) || 0;
      if (s?.key && xp > 0 && !CharacterBuilder.spendPool(this.#state, { kind: 'skill', key: s.key, xp, sourceKey: `spend~skill~${s.id ?? i}` })) {
        overspent.push({ kind: 'skill', key: s.key, xp });
      }
    }
    for (const [i, t] of (this.#choices.freeSpend.traits || []).entries()) {
      let xp = Number(t?.xp) || 0;
      if (!t?.key || xp <= 0) continue;
      // Don't let a spend push a Trait past its maximum (positive) level.
      const lim = this.#traitLimit(t.key);
      if (lim && Number.isFinite(lim.max)) {
        const room = Math.max(0, lim.max * XP.TRAIT_XP_PER_TP - (this.#state.traits[t.key] || 0));
        if (xp > room) { limited.push({ key: t.key, xp, applied: room }); xp = room; }
      }
      if (xp > 0 && !CharacterBuilder.spendPool(this.#state, { kind: 'trait', key: t.key, xp, sourceKey: `spend~trait~${t.id ?? i}` })) {
        overspent.push({ kind: 'trait', key: t.key, xp });
      }
    }
    this.#state.freeSpendOverspent = overspent;
    this.#state.freeSpendLimited = limited;
    this.#resolveSubskills();

    // Traits bought or spent on above may bring XP along too, and can't sit beside their opposites.
    applyRuleEffects(this.#state);
    CharacterBuilder.mergeOpposedTraits(this.#state);

    // A Trait's level can't leave its allowed range; validate() reports the loss.
    CharacterBuilder.clampTraits(this.#state, this.#traitLimitFn());
  }

  #phenotypeEntry(key = this.#choices.phenotypeKey) {
    const phenotypes = game.mechfoundry?.config?.phenotypes || {};
    return key ? phenotypes[key] || null : null;
  }

  /** How the character will learn once the Traits bought on the Finalize step count: Skills are optimized to those costs. */
  #learnerToBe() {
    const traits = { ...this.#state.traits }, add = (name, xp) => { if (name && xp) traits[name] = (traits[name] || 0) + xp; };
    for (const b of this.#choices.boughtTraits) add(b.name, (Number(b.tp) || 0) * 100);
    for (const t of this.#choices.freeSpend.traits || []) add(t.key, Number(t.xp) || 0);
    // The two cancel each other.
    if (traits['Fast Learner'] && traits['Slow Learner']) { const net = traits['Fast Learner'] + traits['Slow Learner']; traits['Fast Learner'] = Math.max(0, net); traits['Slow Learner'] = Math.min(0, net); }
    return XP.learnerFrom(traits);
  }

  /** Attribute maximums: the phenotype's, plus any Exceptional Attribute. */
  #attributeCaps(pheno) {
    const bonus = CharacterBuilder.exceptionalAttributeBonuses(this.#state);
    return Object.fromEntries(ATTRIBUTE_KEYS.filter(k => pheno?.maxValues?.[k] != null)
      .map(k => [k, pheno.maxValues[k] + (bonus[k] || 0)]));
  }

  /** Note the Skill Fields a module trains the character in (the Sibkos'). */
  #registerModuleFields(names, moduleId, label) {
    for (const name of this._asArray(names)) {
      CharacterBuilder.registerField(this.#state, name, SKILL_FIELDS[name], { moduleId, label });
    }
  }

  /** Apply a Stage-3 school's chosen Skill Fields (Basic + Advanced + Special). */
  #applyChosenFields(school) {
    const fc = this.#choices.fields[school.id];
    if (!fc) return;
    const f = school.system.fields || {};
    const waivers = this._asArray(school.system.fieldWaivers);
    const apply = (name, tier, kind) => {
      const def = SKILL_FIELDS[name];
      if (!def) return;
      CharacterBuilder.applyField(this.#state, def.skills, tier?.time || 0,
        { id: `field:${school.id}:${kind}:${name}`, name: `${school.name} — ${name}`, field: name, def, waived: waivers.includes(name) });
    };
    if (fc.basic) apply(fc.basic, f.basic, 'basic');
    for (const n of this._asArray(fc.advanced)) apply(n, f.advanced, 'advanced');
    for (const n of this._asArray(fc.special)) apply(n, f.special, 'special');
  }

  /** Total Fields chosen for a school (Basic + Advanced + Special). */
  #fieldCount(fc) {
    return (fc?.basic ? 1 : 0) + this._asArray(fc?.advanced).length + this._asArray(fc?.special).length;
  }

  /** Apply the Stage-4 instance list. Each entry is one "take" of a module; the
   * 2nd+ take of the same module is a repeat (attributes/traits granted once).
   * Also applies affiliation cost tiers, auto sub-modules and repeat effects. */
  async #applyStageFour() {
    const byStage = await this.#loadModules();
    const list = byStage[4] || [];
    const cat = affiliationCategory(this.#state.affiliationKey);
    const casteGroup = this.#characterCasteGroup();
    // Work taken in place of Stage 2 was the module's first time.
    const count = new Map([[this.#choices.modules[2], 1]]);
    const unmet = [];
    this.#choices.modules[4].forEach((entry) => {
      const { iid, id } = entry;
      const d = list.find(x => x.id === id);
      if (!d) return;
      const sys = d.system;
      // A categorical prerequisite that an earlier choice has since broken:
      // do NOT apply this instance's XP, and flag it for the Review step.
      if (!this.#stageFourPrereqStatus(d).met) { unmet.push({ id, name: d.name }); return; }
      const n = count.get(id) || 0;
      count.set(id, n + 1);
      const repeat = n > 0;
      // Affiliation-tiered cost (e.g. Tour of Duty 700/800/1,000).
      const cost = sys.costByCategory?.[cat] ?? sys.xpCost;
      CharacterBuilder.applyModule(this.#state, this.#prepareStage4Module(sys, cost),
        { id: `s4:${iid}:${d.id}`, name: d.name, uuid: d.uuid },
        { repeat, noFlexOnRepeat: !!sys.noFlexOnRepeat });
      // Auto sub-module matching the character's affiliation / caste.
      if (sys.variantAuto) {
        const v = this.#matchAutoVariant(sys, cat, casteGroup);
        if (v) CharacterBuilder.applyModule(this.#state,
          this.#prepareStage4Module({ stage: 4, xpCost: Number(v.xpCost) || 0, fixedXP: v.fixedXP, flexibleXP: v.flexibleXP }, Number(v.xpCost) || 0),
          { id: `s4:${iid}:${d.id}:sub`, name: `${d.name} — ${v.name}`, part: true }, { repeat });
      } else if (this._asArray(sys.variants).length) {
        // Player-selected variant (e.g. Clan Warrior Washout's new caste).
        const v = this._asArray(sys.variants).find(x => x.key === this.#choices.variants[id]);
        if (v) CharacterBuilder.applyModule(this.#state,
          this.#prepareStage4Module({ stage: 4, xpCost: Number(v.xpCost) || 0, fixedXP: v.fixedXP, flexibleXP: v.flexibleXP }, Number(v.xpCost) || 0),
          { id: `s4:${iid}:${d.id}:var`, name: `${d.name} — ${v.name}`, part: true }, { repeat });
      }
      // Repeat effect (e.g. Solaris modules' In For Life penalty) — repeats only.
      if (repeat && this.#hasRepeatEffect(sys.repeatEffect)) {
        CharacterBuilder.applyModule(this.#state, { stage: 4, xpCost: 0, fixedXP: sys.repeatEffect },
          { id: `s4:${iid}:${d.id}:rep`, name: `${d.name} (repeat effect)`, part: true });
      }
    });
    this.#state.stage4Unmet = unmet;
  }

  #hasRepeatEffect(re) {
    return !!re && (Object.keys(re.attributes || {}).length || this._asArray(re.skills).length || this._asArray(re.traits).length);
  }

  /** Override a Stage-4 module's cost and fill any field-constrained pool's
   * choices with the character's actual Field skills before applying it. */
  #prepareStage4Module(sys, cost) {
    const flexibleXP = this._asArray(sys.flexibleXP).map(pool =>
      pool.fromFields ? { ...pool, choices: [...new Set([...this._asArray(pool.choices), ...CharacterBuilder.fieldSkillKeys(this.#state, pool.fieldTypes)])] } : pool);
    return { ...sys, xpCost: cost, flexibleXP };
  }

  /** The auto sub-module whose `match` fits this character (or null). */
  #matchAutoVariant(sys, cat, casteGroup) {
    const key = this.#state.affiliationKey;
    const subKeys = this.#subKeys();
    const changed = this.#state.changedAffiliation;
    const affName = (changed ? this.#modulesCache?.[0]?.find(a => a.id === this.#choices.affiliationId)?.name : this.#state.affiliation) || '';
    const variants = this._asArray(sys.variants);
    // An order joined after birth (ComStar) has sub-modules of its own.
    const joined = changed ? [] : this.#state.affiliationKeys.filter(k => k !== key);
    return variants.find(v => this._asArray(v.match?.affiliationKeys).some(k => joined.includes(k)))
      || variants.find(v => {
        const m = v.match || {};
        if (this._asArray(m.categories).length && !m.categories.includes(cat)) return false;
        if (this._asArray(m.affiliationKeys).length && !m.affiliationKeys.includes(key)) return false;
        if (this._asArray(m.castes).length && !m.castes.includes(casteGroup)) return false;
        if (this._asArray(m.subAffiliations).length && !m.subAffiliations.some(k => subKeys.includes(k))) return false;
        if (this._asArray(m.affiliationNames).length && !m.affiliationNames.some(nm => affName.includes(nm))) return false;
        return true;
      }) || null;
  }

  /* ---------------------------------------------------------------------- */
  /*  Context                                                                */
  /* ---------------------------------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    await this.#loadModules();
    await this.#restoreChoices();
    const step = STEPS[this.#step];
    const stepId = step.id;
    const remaining = CharacterBuilder.remaining(this.#state);
    const derived = CharacterBuilder.derive(this.#state, this.#phenotypeEntry());
    const requiredAttrs = await this.#requiredAttributes();
    const context = {
      steps: STEPS.map((s, i) => ({
        ...s, index: i, number: i + 1, active: i === this.#step, done: i < this.#step,
        reachable: i !== this.#step && this.#canReach(i)
      })),
      canStartOver: JSON.stringify(this.#choices) !== JSON.stringify(newChoices(this.#choices.name)),
      stepId,
      stepLabel: step.label,
      isFirst: this.#step === 0,
      isLast: this.#step === STEPS.length - 1,
      canAdvance: this.#canAdvance(stepId, step),
      advanceHint: this.#advanceHint(stepId, step),
      choices: this.#choices,
      remaining,
      remainingClass: remaining < 0 ? 'over' : '',
      age: this.#state.age,
      // Live attribute totals for the top bar (so players can read prereqs).
      // `required` is the highest minimum any chosen module needs; `short` flags
      // attributes still below their target so the player knows what to raise.
      attributeBar: ATTRIBUTE_KEYS.map(k => {
        const a = derived.attributes[k];
        const required = requiredAttrs[k] || 0;
        return {
          key: k.toUpperCase(), total: a.total, capped: !!a.cappedBy,
          required, hasReq: required > 0, short: required > 0 && a.total < required
        };
      }),
      moduleCount: derived.moduleCount
    };

    if (stepId === 'affiliation') {
      const affiliations = await this.#getAffiliations();
      context.hasModules = affiliations.length > 0;
      context.modules = affiliations.map(a => this.#moduleCard(a, a.id === this.#choices.affiliationId, derived));
      context.emptyKind = 'affiliation';

      // Sub-affiliations of the chosen affiliation (required — each adds its own XP).
      const chosen = affiliations.find(a => a.id === this.#choices.affiliationId);
      context.subAffiliations = this.#subAffCards(chosen?.system.subAffiliations, this.#choices.subAffiliationKey);
      context.hasSubAffiliations = context.subAffiliations.length > 0;
      context.subAffRequired = context.hasSubAffiliations && !this.#choices.subAffiliationKey;

      // Affiliation variant (e.g. a Clan Caste) — same picker as the stage steps.
      context.variantPickers = this.#variantPickersFor(chosen ? [chosen] : []);
      context.hasVariantPickers = context.variantPickers.length > 0;

      // ComStar / Word of Blake: a second "birth" affiliation, chosen from every
      // other (non-ComStar) affiliation, plus its own sub-affiliations.
      // The same pickers serve a character who changed affiliation.
      context.changedAffiliation = this.#hasChanged();
      context.canChangeAffiliation = !!chosen && !chosen.system.requiresBirthAffiliation;
      if (chosen && this.#needsBirthAffiliation()) {
        context.needsBirthAffiliation = true;
        const options = affiliations.filter(a => !a.system.requiresBirthAffiliation);
        context.birthAffiliations = options.map(a => this.#moduleCard(a, a.id === this.#choices.birthAffiliationId, derived));
        const birth = options.find(a => a.id === this.#choices.birthAffiliationId);
        context.birthSubAffiliations = this.#subAffCards(birth?.system.subAffiliations, this.#choices.birthSubAffiliationKey);
        context.hasBirthSubAffiliations = context.birthSubAffiliations.length > 0;
        context.birthSubAffRequired = context.hasBirthSubAffiliations && !this.#choices.birthSubAffiliationKey;
        // Birth caste picker (e.g. a ComStar acolyte born into a Clan).
        context.birthVariantPickers = this.#variantPickersFor(birth && birth.id !== chosen.id ? [birth] : []);
        context.hasBirthVariantPickers = context.birthVariantPickers.length > 0;
      }
    }

    if (step.stage) {
      const list = this.#stageList(step.stage);
      const sel = this.#choices.modules[step.stage];
      // Stage 4's selections are an instance list of { iid, id } objects.
      const selectedIds = step.stage === 4
        ? this.#choices.modules[4].map(e => e.id)
        : (step.multi ? sel : (sel ? [sel] : []));
      context.stage = step.stage;
      context.multi = !!step.multi;
      context.hasModules = list.length > 0;
      context.mandatory = [1, 2].includes(step.stage);
      context.modules = list.map(m => this.#moduleCard(m, selectedIds.includes(m.id), derived));
      // Variant (caste/branch) pickers for any selected module that has variants.
      const uniqueSelected = [...new Set(selectedIds)].map(id => list.find(m => m.id === id));
      context.variantPickers = this.#variantPickersFor(uniqueSelected);
      context.hasVariantPickers = context.variantPickers.length > 0;
      context.emptyKind = 'stage';

      // Stage 3: Skill-Field pickers for each selected school + repeat advisory.
      if (step.stage === 3) {
        // Officer Candidate School locks until a prior Intelligence/Police/Military
        // school with a Basic + Advanced Field exists (ATOW p.83).
        const ocsMet = this.#ocsPrereqMet();
        for (const card of context.modules) {
          const m = list.find(x => x.id === card.id);
          if (m?.system.schoolType === 'officer' && !card.selected && !ocsMet) {
            card.locked = true;
            card.lockReason = 'Requires an Intelligence, Police or Military school with at least one Basic and one Advanced Field first.';
          }
        }
        const schools = selectedIds.map(id => list.find(m => m.id === id)).filter(Boolean);
        context.schoolFields = schools.map(m => this.#schoolFieldContext(m, derived));
        context.hasSchoolFields = context.schoolFields.length > 0;
        context.tooManyStage3 = selectedIds.length > 2; // GM soft cap (ATOW p.80)
      }

      // Stage 4: repeatable modules taken as an "instance list"; categorical
      // prerequisites lock a module, attribute/trait minimums only warn.
      if (step.stage === 4) {
        const instances = this.#choices.modules[4];
        const countById = {};
        for (const e of instances) countById[e.id] = (countById[e.id] || 0) + 1;
        for (const card of context.modules) {
          const m = list.find(x => x.id === card.id);
          card.count = countById[card.id] || 0;
          card.repeatable = m.system.repeatable !== false;
          card.maxedOut = !card.repeatable && card.count >= 1;
          const pre = this.#stageFourPrereqStatus(m);
          if (!pre.met && !card.count) { card.locked = true; card.lockReason = pre.reason; }
        }
        // An instance whose prereq broke after it was added is flagged (not applied).
        const unmetIds = new Set((this.#state.stage4Unmet || []).map(u => u.id));
        const seen = {};
        context.stage4Instances = instances.map((e, idx) => {
          const m = list.find(x => x.id === e.id);
          seen[e.id] = (seen[e.id] || 0) + 1;
          return {
            index: idx, name: m ? m.name : '(removed)', isRepeat: seen[e.id] > 1,
            unmet: unmetIds.has(e.id),
            unmetReason: unmetIds.has(e.id) ? this.#stageFourPrereqStatus(m).reason : ''
          };
        });
        context.hasStage4Instances = context.stage4Instances.length > 0;
      }
    }

    if (stepId === 'phenotype') {
      const phenotypes = game.mechfoundry?.config?.phenotypes || {};
      context.phenotypes = Object.entries(phenotypes).map(([key, p]) => ({
        key,
        label: p.label || key,
        selected: key === this.#choices.phenotypeKey,
        clanOnly: !!p.clanOnly,
        modifiers: ATTRIBUTE_KEYS
          .filter(k => (p.modifiers?.[k] ?? 0) !== 0)
          .map(k => `${k.toUpperCase()} ${p.modifiers[k] > 0 ? '+' : ''}${p.modifiers[k]}`)
          .join(', ') || 'No attribute modifiers',
        bonusTraits: (p.bonusTraits || []).join(', ')
      }));
    }

    if (stepId === 'flexible') {
      context.pools = this.#buildFlexibleContext();
      context.hasPools = context.pools.length > 0;
      context.lumpPools = this.#buildLumpContext();
      context.hasLumpPools = context.lumpPools.length > 0;
      context.subskills = this.#subskillRows(false);
      context.hasSubskills = context.subskills.length > 0;
      context.nothingToResolve = !context.hasPools && !context.hasLumpPools && !context.hasSubskills;
    }

    if (stepId === 'spend') {
      context.spend = this.#buildSpendContext(derived);
      context.subskills = this.#subskillRows(true);
      context.hasSubskills = context.subskills.length > 0;
    }

    if (stepId === 'review') {
      const pheno = this.#phenotypeEntry();
      const preview = CharacterBuilder.derive(this.#state, pheno);
      const issues = await this.#issues();
      context.preview = {
        ...preview,
        // Human-readable phenotype name (preview.phenotype is the raw key).
        phenotypeLabel: pheno?.label || '',
        attributeRows: ATTRIBUTE_KEYS.map(k => ({ key: k.toUpperCase(), ...preview.attributes[k] })),
        skillRows: preview.skills.map(s => ({ ...s, levelLabel: s.level < 0 ? 'Untrained' : `L${s.level}` })),
        traitRows: preview.traits.map(t => ({ ...t, tooltip: this.#traitTooltip(t.name) })),
        phenotypeTraits: this._asArray(pheno?.bonusTraits).join(', ')
      };
      context.issues = issues;
      context.errorCount = issues.filter(i => i.severity === SEVERITY.ERROR).length;
      context.warningCount = issues.filter(i => i.severity === SEVERITY.WARNING).length;
      context.targetName = this.actor?.name || this.#choices.name || 'a new character';
      context.wealth = CharacterBuilder.startingWealth(this.#state);
      const rec = this.#state.optimizeReclaimed || {};
      context.reclaimTotal = (rec.attributes || 0) + (rec.traits || 0) + (rec.skills || 0);
      context.additionalXP = this.#state.additionalXPGained || 0;
      context.minimums = this._asArray(this.#state.minimums).map(m => ({ key: m.key.toUpperCase(), xp: m.xp }));
      context.learnerNote = LEARNER_NOTES[preview.learner] || '';
      context.ruleEffects = this._asArray(this.#state.ruleEffects).map(e => e.text);
    }

    return context;
  }

  /** View models of the pending "/Any" choices of one step. */
  #subskillRows(spend) {
    return this.#state.subskillPending.filter(p => isSpendChoice(p) === spend).map(p => {
      const value = this.#choices.subskills[p.sourceKey] || '';
      const options = this.#subskillOptions(p.name, p);
      const hasOptions = options.length > 0;
      const isOther = value === '__other__' || (!!value && hasOptions && !options.includes(value));
      return {
        sourceKey: p.sourceKey, name: p.name, hint: p.hint, xp: `${p.xp > 0 ? '+' : ''}${p.xp}`,
        value, options, hasOptions, isOther,
        otherText: value && value !== '__other__' && !options.includes(value) ? value : ''
      };
    });
  }

  #moduleCard(doc, selected, derived) {
    const sys = doc.system;
    const bar = sys.stage > 0 ? CharacterBuilder.moduleBar(this.#state, sys, doc.name, this.#traitLimitFn()) : null;
    const legal = !bar, allowed = !bar || !!bar.reason;
    const byRule = selected ? unmetModuleRules(this.#state, doc.name, sys.homeStage ?? sys.stage, this.#ruleContext(sys)) : [];
    const pre = this.#prereqStatus(sys.prerequisites, derived, moduleRule(doc.name, sys.stage).orTrait);
    const affNames = this._asArray(sys.restrictedToAffiliations)
      .map(k => k.charAt(0).toUpperCase() + k.slice(1)).join(', ');
    return {
      id: doc.id,
      name: doc.name,
      img: doc.img,
      selected,
      cost: sys.costByCategory?.[affiliationCategory(this.#state.affiliationKey)] ?? sys.xpCost ?? 0,
      time: sys.time || 0,
      grants: this.#moduleGrants(sys),
      flexible: this.#flexibleSummaries(sys),
      prereq: this.#prereqSummary(sys.prerequisites),
      hasPrereq: pre.has,
      prereqMet: pre.met,
      ruleText: byRule.length ? `${byRule.join('; ')}.` : '',
      reqNote: sys.prerequisites?.note || '',
      notes: sys.notes || '',
      hasVariants: this._asArray(sys.variants).length > 0,
      legal,
      // Human-readable reason the module is unavailable to this character.
      restrictionText: legal ? ''
        : allowed ? `${bar.reason[0].toUpperCase()}${bar.reason.slice(1)} (${this.#state.affiliation}).`
        : `Available only to ${affNames || 'certain'} affiliation(s) — your affiliation (${this.#state.affiliation || 'none'}) cannot take it.${sys.notes ? ' ' + sys.notes : ''}`
    };
  }

  /** What the written module rules are checked against while choosing. */
  #ruleContext(sys) {
    const own = this.#state.modules.filter(m => !m.part);
    return {
      limitOf: this.#traitLimitFn(), category: affiliationCategory(this.#state.affiliationKey), casteGroup: this.#characterCasteGroup(), subKeys: this.#subKeys(),
      phenotypeKey: this.#choices.phenotypeKey || undefined, taken: own.map(m => m.name), stage1: own.find(m => m.stage === 1)?.name ?? '',
      hasTraining: CharacterBuilder.hasTraining(this.#state, sys.prerequisites)
    };
  }

  /** Build the Skill-Field picker view model for one Stage-3 school. */
  #schoolFieldContext(school, derived) {
    const sys = school.system;
    const fc = this.#choices.fields[school.id] || { basic: '', advanced: [], special: [] };
    const count = this.#fieldCount(fc);
    const atMax = count >= 3;
    const hasAdvanced = this._asArray(fc.advanced).length > 0;
    const waivers = new Set(this._asArray(sys.fieldWaivers)); // school-specific prereq waivers
    const tierCards = (tierObj, kind) => this._asArray(tierObj?.options).map(name => {
      const selected = kind === 'basic' ? fc.basic === name : this._asArray(fc[kind]).includes(name);
      // A Field prerequisite (needs another Field first) locks the option unless
      // the school waives it (e.g. Solaris MechWarrior needs no Basic Training).
      const waived = waivers.has(name), needed = this._asArray(SKILL_FIELDS[name]?.req?.fields);
      const fieldsMet = waived || !needed.length || CharacterBuilder.hasField(this.#state, needed);
      // Can't add once at the cap; Specials need an Advanced first; locked = prereq unmet.
      const disabled = !selected && (atMax || (kind === 'special' && !hasAdvanced) || !fieldsMet);
      return this.#fieldCard({ name, kind, moduleId: school.id, selected, disabled, fieldsMet, waived }, derived);
    });
    // Does this school's conditional penalty currently apply to the build?
    const cx = sys.conditionalXP;
    const penaltyApplies = cx && this._asArray(cx.unlessModules).length
      && !this._asArray(cx.unlessModules).some(w => this.#state.modules.some(m => String(m.name || '').includes(w)));
    return {
      moduleId: school.id, moduleName: school.name, schoolType: sys.schoolType,
      count, atMax,
      basicOptions: tierCards(sys.fields.basic, 'basic'),
      basicTime: sys.fields.basic.time,
      advancedOptions: tierCards(sys.fields.advanced, 'advanced'),
      advancedTime: sys.fields.advanced.time,
      hasAdvanced: this._asArray(sys.fields.advanced.options).length > 0,
      specialOptions: tierCards(sys.fields.special, 'special'),
      specialTime: sys.fields.special.time,
      hasSpecial: this._asArray(sys.fields.special.options).length > 0,
      needsBasic: !fc.basic,
      penaltyApplies,
      penaltyText: penaltyApplies ? this.#conditionalPenaltyText(cx) : ''
    };
  }

  /** One selectable Skill-Field card (skills, cost, prereqs). */
  #fieldCard({ name, kind, moduleId, selected, disabled, fieldsMet, waived }, derived) {
    const def = SKILL_FIELDS[name] || { skills: [], req: {} };
    const ban = fieldBan(this.#state, { name, type: def.type }, this.#traitLimitFn());
    const prereq = [this.#fieldPrereqText(def.req), ban].filter(Boolean).join('; ');
    return {
      name, kind, moduleId, selected, disabled,
      skills: def.skills.join(', '),
      skillCount: def.skills.length,
      cost: FIELD_SKILL_COST * def.skills.length,
      prereq,
      hasPrereq: !!prereq,
      prereqMet: !ban && !CharacterBuilder.unmetFieldPrereqs(this.#state, { req: def.req, waived }, derived, this.#traitLimitFn()).length,
      // A field is "locked" (greyed) when a *Field* prerequisite is unmet — e.g.
      // Doctor needs the Medical Assistant or Scientist Field first. Attribute
      // prereqs never lock (they only warn), per design.
      fieldLocked: !selected && !fieldsMet
    };
  }

  /** Human-readable prereq string for a Field. */
  #fieldPrereqText(req) {
    if (!req) return '';
    const bits = [];
    for (const [k, v] of Object.entries(req.attrs || {})) bits.push(`${k.toUpperCase()} ${v}`);
    if (req.fields?.length) bits.push(`${req.fields.join(' or ')} Field`);
    for (const t of this._asArray(req.traits)) bits.push(`${t} Trait`);
    for (const t of this._asArray(req.forbidTraits)) bits.push(`no ${t}`);
    let s = bits.join(', ');
    if (req.note) s += (s ? ' — ' : '') + req.note;
    return s;
  }

  /** Short description of a school's conditional penalty allotment. */
  #conditionalPenaltyText(cx) {
    const fx = cx.fixedXP || {};
    const parts = [];
    for (const [k, v] of Object.entries(fx.attributes || {})) parts.push(`${k.toUpperCase()} ${v > 0 ? '+' : ''}${v}`);
    for (const t of this._asArray(fx.traits)) parts.push(`${t.name} ${t.xp > 0 ? '+' : ''}${t.xp}`);
    return `Penalty applied (you skipped ${this._asArray(cx.unlessModules).join(' / ')}): ${parts.join(', ')}.`;
  }

  /** View models for a list of sub-affiliation bundles (main or birth). */
  #subAffCards(subs, selectedKey) {
    return this._asArray(subs).map(s => ({
      key: s.key,
      name: s.name,
      selected: s.key === selectedKey,
      grants: this.#moduleGrants(s),
      flexible: this.#flexibleSummaries(s),
      notes: s.notes || ''
    }));
  }

  /** Build variant-picker view models for any of the given module docs that
   * declare variants (shared by the affiliation and stage steps). */
  #variantPickersFor(docs) {
    return (docs || [])
      .filter(m => m && this._asArray(m.system.variants).length)
      .map(m => ({
        moduleId: m.id,
        moduleName: m.name,
        label: m.system.variantLabel || 'Variant',
        required: !!m.system.variantRequired,
        variants: this._asArray(m.system.variants).map(v => ({
          key: v.key,
          name: v.name,
          selected: this.#choices.variants[m.id] === v.key,
          grants: this.#moduleGrants({ fixedXP: v.fixedXP }),
          flexible: this.#flexibleSummaries({ flexibleXP: v.flexibleXP }),
          notes: v.notes || '',
          banned: this.#restriction(variantBan(this.#state, v.key, this.#traitLimitFn(), { subKeys: this.#subKeys(), casteGroup: this.#characterCasteGroup() }))
        }))
      }));
  }

  /** A rule's reason as a sentence, or ''. */
  #restriction(why) { return why ? `${why[0].toUpperCase()}${why.slice(1)}.` : ''; }

  /** Small array coercion (module fields may be arrays or objects). */
  _asArray(v) { return Array.isArray(v) ? v : (v == null ? [] : Object.values(v)); }

  /** Whether a module's prerequisites are currently met by the build. */
  #prereqStatus(pre, derived, orTrait = null) {
    if (!this.#prereqSummary(pre)) return { has: false, met: true };
    let met = !this._asArray(pre.forbidTraits).some(t => CharacterBuilder.hasTrait(this.#state, t, this.#traitLimitFn()));
    const chosen = this.#choices.phenotypeKey;
    if (chosen && this._asArray(pre.phenotypes).length && !pre.phenotypes.includes(chosen)) met = false;
    for (const [k, min] of Object.entries(pre.attributes || {})) {
      if ((derived.attributes[k]?.total ?? 0) < min) met = false;
    }
    for (const [k, min] of Object.entries(pre.skills || {})) {
      const s = derived.skills.find(x => x.key === k || x.name === k);
      if ((s?.level ?? -1) < min) met = false;
    }
    for (const [k, min] of Object.entries(pre.traits || {})) {
      if (CharacterBuilder.traitTP(this.#state, k, orTrait) < min) met = false;
    }
    return { has: true, met };
  }

  /** Structured, human-readable grants for a module card. */
  #moduleGrants(system) {
    const attributes = Object.entries(system.fixedXP?.attributes || {})
      .map(([k, v]) => `${k.toUpperCase()} ${v > 0 ? '+' : ''}${v}`);
    const skills = (system.fixedXP?.skills || []).map(s => ({
      label: `${s.subskill ? `${s.name}/${s.subskill}` : s.name} ${s.xp > 0 ? '+' : ''}${s.xp}`
    }));
    const traits = (system.fixedXP?.traits || []).map(t => ({
      label: `${t.name} ${t.xp > 0 ? '+' : ''}${t.xp}`,
      tooltip: this.#traitTooltip(t.name)
    }));
    return {
      attributes, skills, traits,
      empty: !attributes.length && !skills.length && !traits.length
    };
  }

  /** Short descriptions of a module's flexible-XP pools (for the card). Always
   * shows the XP amount, then the constraint note (a lump note like "may only
   * be applied to Skills" doesn't itself state the amount). */
  #flexibleSummaries(system) {
    return (system.flexibleXP || []).map(p => {
      if (p.lump) return `${p.amount} XP flexible${p.note ? ` — ${p.note}` : ''}`;
      const base = `${p.amount} XP × ${p.count || 1}`;
      return p.note ? `${base} — ${p.note}` : `${base} (${p.targets || 'any'})`;
    });
  }

  /** Tooltip text for a trait, resolved from its base name (before "/subskill"). */
  #traitTooltip(name) {
    const base = String(name).split('/')[0].trim();
    const map = game.mechfoundry?.config?.traitDescriptions || ATOW_TRAIT_DESCRIPTIONS;
    return map[base] || map[String(name)] || '';
  }

  /**
   * Skill dropdown options: the master list ∪ Skills already in the build. A Skill
   * that needs a subskill is offered with each known one, plus "other" (its "/Any"
   * key), which asks for the name.
   */
  #skillOptions() {
    const out = new Map();
    for (const { name } of (game.mechfoundry?.config?.skillsList || ATOW_SKILLS)) {
      if (!SUBSKILL_ROOTS.has(name)) { out.set(name, name); continue; }
      for (const sub of this.#subskillOptions(name)) out.set(`${name}/${sub}`, `${name}/${sub}`);
      out.set(`${name}/Any`, `${name}/other…`);
    }
    for (const key of Object.keys(this.#state.skills)) if (!out.has(key)) out.set(key, key);
    return this.#sortedOptions(out);
  }

  /** [value → label] as dropdown options, by label. */
  #sortedOptions(map) {
    return [...map].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }

  /**
   * Known subskills for a root skill (GM-edited compendium first, then master).
   * For a pending choice, `kind` says what `root` is and `hint` may name the alternatives.
   */
  #subskillOptions(root, { kind = 'skill', hint = '' } = {}) {
    const alternatives = hintAlternatives(hint);
    if (alternatives.length) return alternatives;
    if (kind === 'trait') {
      if (root === 'Exceptional Attribute') return ATTRIBUTE_KEYS.map(k => k.toUpperCase());
      if (root === 'Natural Aptitude') return this.#skillOptions().map(o => o.value).filter(v => !isWildcard(v));
      return root.startsWith('Natural Aptitude/') ? this.#subskillOptions(root.slice('Natural Aptitude/'.length)) : [];
    }
    // Language subskills: prefer the affiliation's own languages, then common ones.
    if (root === 'Language') {
      const langs = this.#state.affiliationLanguages || {};
      const affLangs = [langs.primary, ...(langs.secondary || [])].filter(l => l && !isWildcard(l));
      return [...new Set([...affLangs, ...ATOW_SUBSKILLS.Language])];
    }
    const entry = (game.mechfoundry?.config?.skillsList || []).find(s => s.name === root);
    if (entry?.subskills?.length) return entry.subskills;
    return ATOW_SUBSKILLS[root] || [];
  }

  /** Trait dropdown options: master list ∪ traits already in the build. Exceptional
   * Attribute and Natural Aptitude are offered for the attribute / skill they are for. */
  #traitOptions() {
    const out = new Map();
    for (const { name } of (game.mechfoundry?.config?.traitsList || ATOW_TRAITS)) {
      if (name === 'Exceptional Attribute') for (const k of ATTRIBUTE_KEYS) out.set(`${name}/${k.toUpperCase()}`, `${name}/${k.toUpperCase()}`);
      else if (name === 'Natural Aptitude') out.set(`${name}/Any`, `${name}/choose skill…`);
      else out.set(name, name);
    }
    for (const key of Object.keys(this.#state.traits)) if (!out.has(key)) out.set(key, key);
    return this.#sortedOptions(out);
  }

  /**
   * Parse a Trait's TP spec into its allowed { min, max } level range (in TP),
   * plus `level`, the size of its lowest level.
   * Handles single ('2', '-1', '0'), range ('1 to 10', '-5 to -1', '-9 to -2'),
   * discrete ('3 or 5') and dual-sign flexible ('-5 to 5') specs. Positive Traits
   * are floored at 0, negative Traits capped at 0; flexible Traits keep both signs.
   * Returns null when the Trait/spec is unknown (treated as unlimited).
   */
  #traitLimit(name) {
    if (!name) return null;
    const list = game.mechfoundry?.config?.traitsList || ATOW_TRAITS;
    let def = list.find(t => t.name === name);
    if (!def && name.includes('/')) {
      const base = name.slice(0, name.indexOf('/'));
      def = list.find(t => t.name === base);
    }
    if (!def) return null;
    const nums = String(def.tp || '').match(/-?\d+/g);
    if (!nums || !nums.length) return null;
    const vals = nums.map(Number);
    const level = Math.min(...vals.filter(Boolean).map(Math.abs));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (def.type === 'positive') lo = Math.min(0, lo);
    else if (def.type === 'negative') hi = Math.max(0, hi);
    // "3 or 5": those levels only.
    return { min: lo, max: hi, level: Number.isFinite(level) ? level : 1, ...(/\bor\b/.test(def.tp) ? { levels: vals } : {}) };
  }

  /** Bound Trait-limit lookup passed into the builder engine. */
  #traitLimitFn() {
    return (name) => this.#traitLimit(name);
  }

  /** Trait options limited to negatives — for the Buy Additional XP dropdown. */
  #negativeTraitOptions() {
    const list = game.mechfoundry?.config?.traitsList || ATOW_TRAITS;
    return list
      .filter(t => t.type === 'negative')
      .map(t => t.name)
      .sort((a, b) => a.localeCompare(b))
      .map(n => ({ value: n, label: n }));
  }

  #prereqSummary(pre) {
    if (!pre) return '';
    const bits = [];
    for (const [k, v] of Object.entries(pre.attributes || {})) bits.push(`${k.toUpperCase()} ≥ ${v}`);
    for (const [k, v] of Object.entries(pre.skills || {})) bits.push(`${k} ≥ ${v}`);
    for (const [k, v] of Object.entries(pre.traits || {})) bits.push(`${k} ≥ ${v}`);
    if (this._asArray(pre.phenotypes).length) {
      const known = game.mechfoundry?.config?.phenotypes || {};
      bits.push(`${pre.phenotypes.map(k => known[k]?.label || k).join(' or ')} phenotype`);
    }
    for (const t of this._asArray(pre.forbidTraits)) bits.push(`no ${t} Trait`);
    return bits.join(', ');
  }

  /** Build the count-based flexible-XP pools (fixed-size dropdown slots). */
  #buildFlexibleContext() {
    const skillOptions = this.#skillOptions();
    const traitOptions = this.#traitOptions();
    const attrAll = ATTRIBUTE_KEYS.map(k => ({ value: k, label: k.toUpperCase() }));
    const optionsFor = (kind) => kind === 'skill' ? skillOptions : kind === 'trait' ? traitOptions : attrAll;

    return this.#state.flexiblePending.filter(p => !p.lump).map(pool => {
      const baseKind = kindForTargets(pool.targets); // null = 'any'
      const attrChoices = (pool.choices.length ? pool.choices : ATTRIBUTE_KEYS)
        .map(k => ({ value: k, label: k.toUpperCase() }));
      const saved = this.#choices.flexible[pool.sourceKey] || [];
      const moduleName = this.#state.modules.find(m => m.id === pool.moduleId)?.name || '';

      // A constrained choice list (e.g. "choose one: Combat Sense or Pain
      // Resistance") drives the dropdown directly for skills/traits.
      const constrained = pool.choices.length && baseKind && baseKind !== 'attribute'
        ? pool.choices.map(c => ({ value: c, label: pool.pairs?.[c] ? `${c} (with ${pool.pairs[c][0]} ${pool.pairs[c][1]})` : c })) : null;
      const slots = Array.from({ length: pool.count }, (_, i) => {
        const kind = baseKind || saved[i]?.kind || 'attribute';
        // A saved pick the pool no longer accepts shows as still to choose.
        const key = pool.assigned.find(a => a.slot === i)?.key || '';
        // Each pick must differ: leave out what the pool's other slots took.
        const taken = new Set(pool.assigned.filter(a => a.slot !== i && a.kind === kind).map(a => a.key));
        const options = (baseKind === 'attribute' ? attrChoices : (constrained || optionsFor(kind)))
          .filter(o => !taken.has(o.value) || isWildcard(o.value));
        return { idx: i, isAny: baseKind === null, kind, key, options };
      });

      return { sourceKey: pool.sourceKey, note: pool.note || `${pool.amount} XP`, amount: pool.amount, count: pool.count, moduleName, slots };
    });
  }

  /** Build the lump flexible-XP pools (distribute a total across free-form rows). */
  #buildLumpContext() {
    const skillOptions = this.#skillOptions();
    const traitOptions = this.#traitOptions();
    const attrAll = ATTRIBUTE_KEYS.map(k => ({ value: k, label: k.toUpperCase() }));
    const optionsFor = (kind) => kind === 'skill' ? skillOptions : kind === 'trait' ? traitOptions : attrAll;

    return this.#state.flexiblePending.filter(p => p.lump).map(pool => {
      const baseKind = kindForTargets(pool.targets); // null = 'any'
      const saved = this.#choices.lumpFlexible[pool.sourceKey] || [];
      const moduleName = this.#state.modules.find(m => m.id === pool.moduleId)?.name || '';
      const allocated = pool.allocated || 0;
      const rows = [...saved, { kind: '', key: '', amount: '' }].map((a, i) => {
        const kind = baseKind || a.kind || 'attribute';
        return {
          idx: i, isAny: baseKind === null, kind,
          key: a.key || '', amount: a.amount || '',
          options: optionsFor(kind)
        };
      });
      return {
        sourceKey: pool.sourceKey,
        note: pool.note || `Distribute ${pool.amount} XP`,
        amount: pool.amount, allocated, remaining: pool.amount - allocated,
        over: pool.requested > pool.amount, requested: pool.requested, blocked: (pool.blocked || []).join(', '),
        moduleName, rows
      };
    });
  }

  /** Leftover-pool spend step context (attribute steppers + skill rows). */
  #buildSpendContext(derived) {
    const remaining = CharacterBuilder.remaining(this.#state);
    const caps = this.#attributeCaps(this.#phenotypeEntry());
    const attributes = ATTRIBUTE_KEYS.map(k => {
      const cap = caps[k] ?? Infinity;
      const value = derived.attributes[k].value;
      return {
        key: k, label: k.toUpperCase(),
        total: derived.attributes[k].total,
        bought: this.#choices.freeSpend.attributes[k] || 0,
        raised: this.#state.minimums?.find(m => m.key === k)?.xp || 0,
        atCap: value >= cap,
        canBuy: value < cap && remaining >= 100
      };
    });
    const saved = this.#choices.freeSpend.skills || [];
    const rows = [...saved, { key: '', xp: '' }].map((s, i) => ({ idx: i, key: s.key || '', xp: s.xp || '' }));
    const savedT = this.#choices.freeSpend.traits || [];
    const traitRows = [...savedT, { key: '', xp: '' }].map((t, i) => ({ idx: i, key: t.key || '', xp: t.xp || '' }));

    // Optimization: how much would be reclaimed per category (already applied).
    const opt = this.#choices.optimize;
    const reclaimed = this.#state.optimizeReclaimed || { attributes: 0, traits: 0, skills: 0 };

    // Buy Additional XP: negative Traits, capped at 10% of starting XP.
    const cap = CharacterBuilder.additionalXPCap(this.#state);
    const gained = this.#state.additionalXPGained || 0;
    // Per-row applied XP (after cap/limit clamping) so the display never
    // overstates a purchase that was reduced or skipped.
    const detail = this.#state.boughtDetail || [];
    const boughtRows = [...(this.#choices.boughtTraits || []), { name: '', tp: '' }]
      .map((b, i) => {
        const requested = Math.abs((Number(b.tp) || 0) * 100);
        const d = detail[i];
        const xp = d ? d.appliedXP : 0;
        const why = BOUGHT_REASONS[d?.reason] || '';
        return {
          idx: i, name: b.name || '', tp: b.tp || '', xp,
          note: !why ? '' : xp ? `reduced from +${requested} — ${why}` : `not applied — ${why}`
        };
      });

    return {
      attributes, learnerNote: LEARNER_NOTES[derived.learner] || '', skillOptions: this.#skillOptions(), skills: rows,
      traitOptions: this.#traitOptions(), traits: traitRows, remaining,
      optimize: opt, reclaimed,
      reclaimTotal: reclaimed.attributes + reclaimed.traits + reclaimed.skills,
      buyCap: cap, buyGained: gained, buyLeft: cap - gained, boughtRows,
      negativeTraitOptions: this.#negativeTraitOptions(),
      overspent: this.#state.freeSpendOverspent || [],
      hasOverspent: (this.#state.freeSpendOverspent || []).length > 0,
      limited: this.#state.freeSpendLimited || []
    };
  }

  /** Whether a step can be jumped to: any earlier one, or one with everything
   * before it complete. */
  #canReach(index) {
    return index < this.#step || STEPS.slice(0, index).every(s => this.#canAdvance(s.id, s));
  }

  /** Whether every "/Any" choice of the Flexible XP (or Finalize) step is made. */
  #subskillsDone(spend) {
    return this.#state.subskillPending.every(p => p.resolved || isSpendChoice(p) !== spend);
  }

  /** Whether the current step is complete enough to advance / finish. */
  #canAdvance(stepId, step) {
    if (stepId === 'affiliation') {
      if (!this.#choices.affiliationId) return false;
      if (this.#affiliationHasSubs() && !this.#choices.subAffiliationKey) return false;
      if (this.#missingRequiredVariantFor(this.#modulesCache?.[0], [this.#choices.affiliationId])) return false;
      if (this.#needsBirthAffiliation()) {
        if (!this.#choices.birthAffiliationId) return false;
        if (this.#birthAffiliationHasSubs() && !this.#choices.birthSubAffiliationKey) return false;
        // A birth affiliation that itself requires a variant (a Clan caste).
        if (this.#missingRequiredVariantFor(this.#modulesCache?.[0], [this.#choices.birthAffiliationId])) return false;
      }
      return true;
    }
    if (step.stage && [1, 2].includes(step.stage)) {
      return !!this.#choices.modules[step.stage] && !this.#missingRequiredVariant(step.stage);
    }
    if (step.stage === 3) return !this.#missingRequiredVariant(3) && !this.#schoolMissingBasic() && !this.#ocsSelectedButUnmet();
    if (step.stage) return !this.#missingRequiredVariant(step.stage);
    if (stepId === 'flexible') {
      return CharacterBuilder.flexibleResolved(this.#state) && this.#subskillsDone(false);
    }
    if (stepId === 'spend') return this.#subskillsDone(true);
    return true;
  }

  #advanceHint(stepId, step) {
    if (stepId === 'affiliation') {
      if (!this.#choices.affiliationId) return 'Choose an affiliation to continue.';
      if (this.#affiliationHasSubs() && !this.#choices.subAffiliationKey) return 'Choose a sub-affiliation to continue.';
      const a = this.#missingRequiredVariantFor(this.#modulesCache?.[0], [this.#choices.affiliationId]);
      if (a) return `Choose a ${a.label.toLowerCase()} for ${a.moduleName} to continue.`;
      if (this.#needsBirthAffiliation()) {
        if (!this.#choices.birthAffiliationId) return this.#hasChanged() ? 'Choose the affiliation the character was born into to continue.' : 'Choose a birth affiliation for ComStar / Word of Blake to continue.';
        if (this.#birthAffiliationHasSubs() && !this.#choices.birthSubAffiliationKey) return 'Choose a birth sub-affiliation to continue.';
        const b = this.#missingRequiredVariantFor(this.#modulesCache?.[0], [this.#choices.birthAffiliationId]);
        if (b) return `Choose a ${b.label.toLowerCase()} for your birth affiliation (${b.moduleName}) to continue.`;
      }
    }
    if (step.stage && [1, 2].includes(step.stage) && !this.#choices.modules[step.stage]) {
      return 'Choose a module for this required stage.';
    }
    if (step.stage) {
      const m = this.#missingRequiredVariant(step.stage);
      if (m) return `Choose a ${m.label.toLowerCase()} for ${m.moduleName} to continue.`;
    }
    if (step.stage === 3) {
      const s = this.#schoolMissingBasic();
      if (s) return `Choose a Basic Field for ${s} to continue (or deselect the school).`;
      if (this.#ocsSelectedButUnmet()) return 'Officer Candidate School needs an Intelligence/Police/Military school with a Basic and an Advanced Field (or deselect OCS).';
    }
    if (stepId === 'flexible') {
      if (!this.#subskillsDone(false)) return 'Choose all subskills to continue.';
      if (!CharacterBuilder.flexibleResolved(this.#state)) return 'Assign all flexible XP to continue.';
    }
    if (stepId === 'spend' && !this.#subskillsDone(true)) return 'Choose all subskills to continue.';
    return '';
  }

  #chosenAffiliation() { return this.#modulesCache?.[0]?.find(a => a.id === this.#choices.affiliationId); }

  /** Did the character end up in another affiliation than the one born into? (ComStar's members keep theirs.) */
  #hasChanged() {
    const aff = this.#chosenAffiliation();
    return !!aff && this.#choices.changedAffiliation && !aff.system.requiresBirthAffiliation;
  }

  /** Whether a second, "birth" affiliation has to be chosen (ComStar, or a change of affiliation). */
  #needsBirthAffiliation() { return !!this.#chosenAffiliation()?.system.requiresBirthAffiliation || this.#hasChanged(); }

  /** Whether the currently-chosen affiliation offers sub-affiliations (one is required). */
  #affiliationHasSubs() {
    const aff = this.#modulesCache?.[0]?.find(a => a.id === this.#choices.affiliationId);
    return !!aff && this._asArray(aff.system.subAffiliations).length > 0;
  }

  /** Whether the chosen ComStar "birth" affiliation offers sub-affiliations (one is required). */
  #birthAffiliationHasSubs() {
    const b = this.#modulesCache?.[0]?.find(a => a.id === this.#choices.birthAffiliationId);
    return !!b && this._asArray(b.system.subAffiliations).length > 0;
  }

  /** Name of the first selected Stage-3 school that still needs a Basic Field. */
  #schoolMissingBasic() {
    const list = this.#modulesCache?.[3] || [];
    for (const id of this.#choices.modules[3]) {
      const m = list.find(x => x.id === id);
      if (m && !this.#choices.fields[id]?.basic) return m.name;
    }
    return null;
  }

  /** Whether Officer Candidate School's prerequisite is satisfied: a selected
   * Intelligence/Police/Military school that has both a Basic and an Advanced
   * Field chosen (ATOW p.83). */
  #ocsPrereqMet() {
    const list = this.#modulesCache?.[3] || [];
    return this.#choices.modules[3].some(id => {
      const m = list.find(x => x.id === id);
      if (!m || !['intelligence', 'military'].includes(m.system.schoolType)) return false;
      const fc = this.#choices.fields[id];
      return !!fc?.basic && this._asArray(fc.advanced).length > 0;
    });
  }

  /** True if OCS is selected but its prerequisite is not (yet) satisfied. */
  #ocsSelectedButUnmet() {
    const list = this.#modulesCache?.[3] || [];
    const ocs = this.#choices.modules[3].some(id => list.find(x => x.id === id)?.system.schoolType === 'officer');
    return ocs && !this.#ocsPrereqMet();
  }

  /** The character's Clan caste family ('warrior'|'scientist'|…), or '' if none.
   * A ComStar character's caste is that of the birth affiliation. */
  #characterCasteGroup() {
    const { variants, affiliationId, birthAffiliationId } = this.#choices;
    const casteKey = variants[affiliationId] || variants[birthAffiliationId];
    if (!casteKey) return '';
    for (const [group, keys] of Object.entries(CASTE_GROUPS)) if (keys.includes(casteKey)) return group;
    return '';
  }

  /** Names of every module currently in the build (all stages). */
  #takenModuleNames() {
    return new Set(this.#state.modules.map(m => String(m.name || '')));
  }

  /** Evaluate a Stage-4 module's CATEGORICAL prerequisites (affiliation category,
   * caste, possessed Field, prior module) — these lock the module. Attribute /
   * trait minimums are handled separately (warn-only) by #moduleCard. */
  #stageFourPrereqStatus({ name, system: sys }) {
    const p = sys.prerequisites || {};
    const rule = moduleRule(name, 4);
    const cat = affiliationCategory(this.#state.affiliationKey);
    const reasons = [];
    const cats = this._asArray(p.affiliationCategories);
    if (cats.length && !cats.includes(cat)) reasons.push(`requires a ${cats.join(' or ')} affiliation`);
    const forbid = this._asArray(p.forbidCategories);
    if (forbid.length && forbid.includes(cat)) reasons.push(`not available to ${forbid.join('/')} characters`);
    const own = rule.byCategory?.[cat] ?? {};
    if (own.modules && !own.modules.some(w => this.#takenModuleNames().has(w))) reasons.push(`requires the ${own.modules.join(' or ')} module first`);
    if (rule.subs && !rule.subs.some(k => this.#subKeys().includes(k))) reasons.push('not open to your Clan');
    const castes = own.castes ?? this._asArray(p.castes);
    if (castes.length) {
      const group = this.#characterCasteGroup();
      if (!castes.includes(group)) reasons.push(`requires the ${castes.join(' or ')} caste`);
    }
    // Training requirement: a specific Field, a Field of a given type, OR a prior
    // module — any listed satisfies the requirement.
    const reqFields = this._asArray(p.fields), reqTypes = this._asArray(p.fieldTypes), reqModules = this._asArray(p.modules);
    if (reqFields.length || reqTypes.length || reqModules.length) {
      // XP that may stand in for the training is only known once every choice is made: validate() checks it.
      if (!rule.orXP && !CharacterBuilder.hasTraining(this.#state, p)) {
        const bits = [];
        if (reqFields.length) bits.push(`the ${reqFields.join('/')} Field`);
        if (reqTypes.length) bits.push(`a ${reqTypes.join('/')} Field`);
        if (reqModules.length) bits.push(`the ${reqModules.join(' or ')} module`);
        reasons.push(`requires ${bits.join(' or ')}`);
      }
    }
    return { met: reasons.length === 0, reason: reasons.length ? `Locked — ${reasons.join('; ')}.` : '' };
  }

  /** First selected module in a stage that requires a variant but has none chosen. */
  #missingRequiredVariant(stage) {
    const sel = this.#choices.modules[stage];
    let ids = Array.isArray(sel) ? sel : (sel ? [sel] : []);
    // Stage 4 stores { iid, id } instance objects; other stages store id strings.
    ids = ids.map(x => (x && typeof x === 'object') ? x.id : x);
    return this.#missingRequiredVariantFor(this.#stageList(stage), ids);
  }

  /** First module in `ids` (looked up in `list`) that requires a variant but has none chosen. */
  #missingRequiredVariantFor(list, ids) {
    const byId = list || [];
    for (const id of ids || []) {
      const m = byId.find(x => x.id === id);
      if (!m) continue;
      const variants = this._asArray(m.system.variants);
      if (variants.length && m.system.variantRequired && !this.#choices.variants[id]) {
        return { moduleId: id, moduleName: m.name, label: m.system.variantLabel || 'Variant' };
      }
    }
    return null;
  }

  /* ---------------------------------------------------------------------- */
  /*  Actions                                                                */
  /* ---------------------------------------------------------------------- */

  /** Capture free-text concept fields and flexible-XP selections on change. */
  static async #onFormChange(event, form, formData) {
    const data = formData.object;
    if ('name' in data) this.#choices.name = data.name;
    if ('player' in data) this.#choices.player = data.player;

    // Inputs of a list of rows: name = "<prefix>::<slot>::<field>" → rows by slot.
    const rowsOf = (prefix) => {
      const rows = [];
      for (const [k, v] of Object.entries(data)) {
        if (!k.startsWith(`${prefix}::`)) continue;
        const [slot, field] = k.slice(prefix.length + 2).split('::');
        (rows[Number(slot)] ??= {})[field] = v;
      }
      return rows;
    };
    // Pools have a list each: name = "<prefix>::<sourceKey>::<slot>::<field>".
    const poolKeys = (prefix) => new Set(Object.keys(data).filter(k => k.startsWith(`${prefix}::`)).map(k => k.split('::')[1]));
    const has = (prefix) => Object.keys(data).some(k => k.startsWith(`${prefix}::`));
    // A pick that changed drops the subskill named for the old one.
    const changed = (prev, key, sourceKey) => { if (prev?.key !== key) delete this.#choices.subskills[sourceKey]; };

    // Subskill choices: a "subskill::<key>" select (or text) plus, when the
    // select is on "Other…", a "subskillother::<key>" free-text field.
    let subChanged = false;
    const subSel = {}, subOther = {};
    for (const [k, v] of Object.entries(data)) {
      if (k.startsWith('subskillother::')) { subChanged = true; subOther[k.slice('subskillother::'.length)] = v; }
      else if (k.startsWith('subskill::')) { subChanged = true; subSel[k.slice('subskill::'.length)] = v; }
    }
    if (subChanged) {
      for (const key of new Set([...Object.keys(subSel), ...Object.keys(subOther)])) {
        const sel = subSel[key];
        let final;
        if (sel === '__other__') final = (subOther[key] || '').trim() || '__other__'; // keep marker until typed
        else if (sel !== undefined) final = sel;                                       // known option or plain text
        else final = (subOther[key] || '').trim();
        if (final) this.#choices.subskills[key] = final;
        else delete this.#choices.subskills[key];
      }
    }

    const flexKeys = poolKeys('flex'), lumpKeys = poolKeys('lump');
    for (const sk of flexKeys) {
      const prev = this.#choices.flexible[sk] || [];
      this.#choices.flexible[sk] = rowsOf(`flex::${sk}`).map((s, i) => {
        // Fall back to the previously-stored kind so a re-serialization that
        // omits the kind field never silently resets it to empty (→ Attribute).
        const kind = s?.kind || prev[i]?.kind || '';
        // If an 'any' pool's kind just changed, the old value no longer fits.
        const key = kind && prev[i]?.kind && prev[i].kind !== kind ? '' : s?.key || '';
        changed(prev[i], key, `${sk}~${i}`);
        return { kind, key };
      });
    }
    for (const sk of lumpKeys) {
      // Keep a row once it has a kind, a target, OR an amount, so any one of
      // the three dropdowns/fields sticks before the others are filled in.
      // Including `kind` is what lets the Attribute/Skill/Trait selector hold
      // its choice while the target is still empty (an 'any' pool renders that
      // extra select). #rebuildState only actually allocates a row when it has
      // both a key and amount > 0, so a kind-only row spends nothing.
      const prev = this.#choices.lumpFlexible[sk] || [];
      this.#choices.lumpFlexible[sk] = rowsOf(`lump::${sk}`)
        .map((r, i) => {
          const id = prev[i]?.id ?? foundry.utils.randomID(), kind = r?.kind || '';
          const key = kind && prev[i]?.kind && prev[i].kind !== kind ? '' : r?.key || '';
          changed(prev[i], key, `${sk}~${id}`);
          return { id, kind, key, amount: Number(r?.amount) || 0 };
        })
        .filter(r => r.kind || r.key || r.amount > 0);
    }
    // Keep a row once it has EITHER a target or an amount, so a dropdown choice
    // sticks before the XP/TP is typed (and vice-versa). #rebuildState only
    // actually spends a row when both the target and a positive amount exist.
    for (const [prefix, list, what] of [['spendskill', 'skills', 'skill'], ['spendtrait', 'traits', 'trait']]) {
      if (!has(prefix)) continue;
      const prev = this.#choices.freeSpend[list] || [];
      this.#choices.freeSpend[list] = rowsOf(prefix)
        .map((r, i) => {
          const id = prev[i]?.id ?? foundry.utils.randomID(), key = r?.key || '';
          changed(prev[i], key, `spend~${what}~${id}`);
          return { id, key, xp: Number(r?.xp) || 0 };
        })
        .filter(r => r.key || r.xp > 0);
    }
    if (has('buytrait')) {
      this.#choices.boughtTraits = rowsOf('buytrait')
        .map(b => ({ name: b?.name || '', tp: Number(b?.tp) || 0 }))
        .filter(b => b.name || b.tp < 0);
    }
    if (subChanged || flexKeys.size || lumpKeys.size || has('spendskill') || has('spendtrait') || has('buytrait')) {
      await this.#rebuildState();
      this.render();
    }
  }

  /** Toggle optimization for a category (attributes / traits / skills). */
  static async #onToggleOptimize(event, target) {
    const cat = target.dataset.cat;
    if (cat in this.#choices.optimize) this.#choices.optimize[cat] = !this.#choices.optimize[cat];
    await this.#rebuildState();
    this.render();
  }

  /** Jump to a step from the bar at the top. */
  static async #onGoToStep(event, target) {
    const index = Number(target.dataset.step);
    if (STEPS[index] && this.#canReach(index)) { this.#step = index; this.render(); }
  }

  /** Clear every choice but the names. */
  static async #onStartOver() {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize('MECHFOUNDRY.WizardTitle') },
      content: '<p>Clear every choice and start from the first step?</p>',
      rejectClose: false, modal: true
    });
    if (!confirmed) return;
    this.#choices = { ...newChoices(this.#choices.name), player: this.#choices.player };
    this.#step = 0;
    await this.#rebuildState();
    this.render();
  }

  static async #onBack() { if (this.#step > 0) { this.#step -= 1; this.render(); } }
  static async #onNext() {
    const step = STEPS[this.#step];
    if (!this.#canAdvance(step.id, step)) {
      const hint = this.#advanceHint(step.id, step);
      if (hint) ui.notifications?.warn(hint);
      return;
    }
    if (this.#step < STEPS.length - 1) { this.#step += 1; this.render(); }
  }

  /** Buy (+1) or refund (-1) an attribute point with leftover pool XP. */
  static async #onSpendAttr(event, target) {
    const key = target.dataset.key;
    const dir = target.dataset.dir === 'dec' ? -1 : 1;
    const cur = this.#choices.freeSpend.attributes[key] || 0;
    const next = Math.max(0, cur + dir);
    if (next === 0) delete this.#choices.freeSpend.attributes[key];
    else this.#choices.freeSpend.attributes[key] = next;
    await this.#rebuildState();
    this.render();
  }

  static async #onSelectAffiliation(event, target) {
    const prev = this.#choices.affiliationId;
    const prevBirth = this.#choices.birthAffiliationId;
    this.#choices.affiliationId = target.dataset.id || '';
    this.#choices.subAffiliationKey = ''; // sub-affiliations are affiliation-specific
    this.#choices.birthAffiliationId = '';       // ComStar birth is ComStar-specific
    this.#choices.birthSubAffiliationKey = '';
    if (prev) delete this.#choices.variants[prev]; // caste is affiliation-specific
    if (prevBirth) delete this.#choices.variants[prevBirth]; // birth caste too
    this.#dropStage2Work();
    await this.#rebuildState();
    this.render();
  }

  static async #onSelectSubAffiliation(event, target) {
    const key = target.dataset.key || '';
    this.#choices.subAffiliationKey = this.#choices.subAffiliationKey === key ? '' : key;
    await this.#rebuildState();
    this.render();
  }

  /** ComStar / Word of Blake: choose (or clear) the "birth" affiliation. */
  static async #onSelectBirthAffiliation(event, target) {
    const prev = this.#choices.birthAffiliationId;
    const id = target.dataset.id || '';
    this.#choices.birthAffiliationId = this.#choices.birthAffiliationId === id ? '' : id;
    this.#choices.birthSubAffiliationKey = ''; // birth sub is birth-affiliation-specific
    this.#dropStage2Work();
    if (prev && prev !== this.#choices.affiliationId) delete this.#choices.variants[prev]; // birth caste is birth-affiliation-specific
    await this.#rebuildState();
    this.render();
  }

  /** Work in place of Stage 2 goes with the affiliation that allowed it. */
  #dropStage2Work() {
    if (this.#choices.modules[2] && !this.#stageList(2).some(m => m.id === this.#choices.modules[2])) this.#choices.modules[2] = '';
  }

  /** The character was born into another affiliation (or wasn't, after all). */
  static async #onToggleChangedAffiliation() {
    const c = this.#choices, prev = c.birthAffiliationId;
    c.changedAffiliation = !c.changedAffiliation;
    c.birthAffiliationId = c.birthSubAffiliationKey = '';
    if (prev && prev !== c.affiliationId) delete c.variants[prev];
    this.#dropStage2Work();
    await this.#rebuildState();
    this.render();
  }

  static async #onSelectBirthSubAffiliation(event, target) {
    const key = target.dataset.key || '';
    this.#choices.birthSubAffiliationKey = this.#choices.birthSubAffiliationKey === key ? '' : key;
    await this.#rebuildState();
    this.render();
  }

  static async #onSelectPhenotype(event, target) {
    this.#choices.phenotypeKey = target.dataset.key || '';
    this.#state.phenotype = this.#choices.phenotypeKey;
    // Rebuild so the phenotype's attribute caps are re-applied to any leftover
    // free-spend (otherwise earlier spends stay clamped to the old caps).
    await this.#rebuildState();
    this.render();
  }

  /** Single-select stage (1 & 2): choosing the selected one again clears it. */
  static async #onSelectStageModule(event, target) {
    const stage = Number(target.dataset.stage);
    const id = target.dataset.id;
    const prev = this.#choices.modules[stage];
    this.#choices.modules[stage] = prev === id ? '' : id;
    // Clear any variant choice tied to a module that is no longer selected.
    if (prev && prev !== this.#choices.modules[stage]) delete this.#choices.variants[prev];
    await this.#rebuildState();
    this.render();
  }

  /** Multi-select stage (3 & 4): toggle membership. */
  static async #onToggleStageModule(event, target) {
    const stage = Number(target.dataset.stage);
    const id = target.dataset.id;
    const list = this.#choices.modules[stage];
    const i = list.indexOf(id);
    if (i === -1) {
      // Stage 3: block a second school of the same type (Officer is exempt).
      if (stage === 3 && await this.#stageThreeTypeConflict(id)) return;
      // Stage 3: block OCS until its prior-schooling prerequisite is met.
      if (stage === 3) {
        const byStage = await this.#loadModules();
        const m = (byStage[3] || []).find(x => x.id === id);
        if (m?.system.schoolType === 'officer' && !this.#ocsPrereqMet()) {
          ui.notifications?.warn('Officer Candidate School requires a prior Intelligence, Police or Military school with a Basic and an Advanced Field.');
          return;
        }
      }
      list.push(id);
    } else {
      list.splice(i, 1);
      delete this.#choices.variants[id];  // drop variant on deselect
      delete this.#choices.fields[id];    // drop Skill-Field choices on deselect
    }
    await this.#rebuildState();
    this.render();
  }

  /** True (and warns) if adding this Stage-3 school repeats an already-chosen
   * school type (Civilian / Intelligence / Military). Officer type is exempt. */
  async #stageThreeTypeConflict(id) {
    const byStage = await this.#loadModules();
    const list = byStage[3] || [];
    const adding = list.find(m => m.id === id);
    const type = adding?.system.schoolType;
    if (!type || type === 'officer') return false;
    const clash = this.#choices.modules[3]
      .map(sid => list.find(m => m.id === sid))
      .some(m => m && m.system.schoolType === type);
    if (clash) {
      ui.notifications?.warn(`You may not take two ${type} schools — choose a different type of schooling.`);
      return true;
    }
    return false;
  }

  /** Stage-3: pick (or clear) the single Basic Field for a school. */
  static async #onSelectFieldBasic(event, target) {
    const fc = this.#fieldChoice(target.dataset.module);
    const name = target.dataset.field;
    fc.basic = fc.basic === name ? '' : name;
    await this.#rebuildState();
    this.render();
  }

  /** Stage-3: toggle an Advanced or Special Field (respecting the 3-field cap). */
  static async #onToggleField(event, target) {
    const fc = this.#fieldChoice(target.dataset.module);
    const kind = target.dataset.kind; // 'advanced' | 'special'
    const name = target.dataset.field;
    const arr = fc[kind];
    const i = arr.indexOf(name);
    if (i !== -1) {
      arr.splice(i, 1);
      // Removing the last Advanced orphans any Specials — clear them.
      if (kind === 'advanced' && !arr.length) fc.special = [];
    } else {
      if (this.#fieldCount(fc) >= 3) { ui.notifications?.warn('A school may grant at most three Fields.'); return; }
      if (kind === 'special' && !fc.advanced.length) { ui.notifications?.warn('Choose an Advanced Field before a Special Field.'); return; }
      arr.push(name);
    }
    await this.#rebuildState();
    this.render();
  }

  /** Get (creating if needed) the Field-selection record for a school. */
  #fieldChoice(moduleId) {
    return (this.#choices.fields[moduleId] ??= { basic: '', advanced: [], special: [] });
  }

  /** Stage 4: add an instance of a Real Life module (repeatable → multiple). */
  static async #onAddStageModule(event, target) {
    const id = target.dataset.id;
    // Right-click removes one instance of this module (mirrors left-click adding
    // one), so players can dial a repeatable Stage-4 module up and down in place.
    if (event.type === 'contextmenu' || event.button === 2) {
      event.preventDefault();
      const taken = this.#choices.modules[4];
      for (let i = taken.length - 1; i >= 0; i--) {
        if (taken[i].id === id) { taken.splice(i, 1); await this.#rebuildState(); this.render(); return; }
      }
      return;
    }
    const list = (await this.#loadModules())[4] || [];
    const m = list.find(x => x.id === id);
    if (!m) return;
    // Categorical prerequisite gate.
    if (!this.#stageFourPrereqStatus(m).met) {
      ui.notifications?.warn(this.#stageFourPrereqStatus(m).reason.replace(/^Locked — /, ''));
      return;
    }
    // Non-repeatable modules can be taken only once.
    if (m.system.repeatable === false && this.#choices.modules[4].some(e => e.id === id)) {
      ui.notifications?.warn(`${m.name} cannot be repeated.`);
      return;
    }
    // Each instance carries a stable instance id (iid) so that removing one
    // instance never renumbers the others' derived pool/subskill sourceKeys.
    this.#choices.modules[4].push({ iid: foundry.utils.randomID(), id });
    await this.#rebuildState();
    this.render();
  }

  /** Stage 4: remove one taken instance by its position in the list. */
  static async #onRemoveStageInstance(event, target) {
    const idx = Number(target.dataset.index);
    if (Number.isInteger(idx) && idx >= 0 && idx < this.#choices.modules[4].length) {
      this.#choices.modules[4].splice(idx, 1);
      await this.#rebuildState();
      this.render();
    }
  }

  /** Choose (or clear) a module's variant (caste/branch sub-option). */
  static async #onSelectVariant(event, target) {
    const moduleId = target.dataset.module;
    const key = target.dataset.key || '';
    this.#choices.variants[moduleId] = this.#choices.variants[moduleId] === key ? '' : key;
    if (!this.#choices.variants[moduleId]) delete this.#choices.variants[moduleId];
    await this.#rebuildState();
    this.render();
  }

  static async #onFinish() {
    if (this.#finishing) return;
    const pheno = this.#phenotypeEntry();
    const derived = CharacterBuilder.derive(this.#state, pheno);
    const errors = (await this.#issues()).filter(i => i.severity === SEVERITY.ERROR);

    if (errors.length && this.#isStrict()) {
      ui.notifications?.error(`Cannot finish: ${errors.length} rule error(s) must be resolved (strict mode is on).`);
      this.#step = STEPS.length - 1;
      this.render();
      return;
    }

    const targetName = this.actor?.name || this.#choices.name || 'New Character';
    const warn = errors.length
      ? `<p style="color:var(--mf-danger)"><i class="fas fa-triangle-exclamation"></i> ${errors.length} unresolved issue(s) will be applied anyway (permissive mode).</p>`
      : '';
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize('MECHFOUNDRY.WizardTitle') },
      content: `<p>Write this character to <strong>${foundry.utils.escapeHTML?.(targetName) ?? targetName}</strong>?</p>`
        + `<p>Attributes, XP, affiliation and phenotype will be set, and skill/trait items (re)created. Previously wizard-generated items are replaced; anything you added by hand is left untouched.</p>`
        + `${this.actor?.getFlag?.('mech-foundry', 'creation') ? '<p>XP and C-bills gained since the last build are kept. XP spent since then on wizard-made attributes, Skills and Traits returns to the pool.</p>' : ''}${warn}`,
      rejectClose: false,
      modal: true
    });
    if (!confirmed || this.#finishing) return;

    this.#finishing = true;
    let actor = this.actor;
    try {
      if (!actor) {
        actor = await Actor.create({ name: this.#choices.name || 'New Character', type: 'character' });
        this.actor = actor;
      }
      await grantCharacter(actor, {
        state: this.#state, derived, choices: this.#choices, phenotypeKey: this.#choices.phenotypeKey,
        phenotype: pheno, moduleRefs: await this.#moduleRefs(), traitLevel: (name) => this.#traitLimit(name)?.level || 0
      });
      ui.notifications?.info(`Character "${actor.name}" generated.`);
      await this.close();
      actor.sheet?.render(true);
    } catch (err) {
      this.#finishing = false;
      console.error('mech-foundry | character grant failed:', err);
      ui.notifications?.error('Failed to write the character (see console).');
    }
  }
}
