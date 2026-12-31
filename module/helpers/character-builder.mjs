import * as XP from './xp-math.mjs';
import { affiliationBreaches, asFreeborn, moduleBan, moduleRule, unmetModuleRules } from './creation-rules.mjs';
import { SKILL_ALIASES, TRAIT_ALIASES, computeStartingWealth } from '../data/atow-lists.mjs';

/**
 * character-builder.mjs
 * ---------------------
 * Framework-agnostic computation engine for the A Time of War life-module
 * character-creation wizard (see docs/CHARACTER_CREATION_PLAN.md, milestone M1).
 *
 * This file contains NO UI and NO Foundry-document mutation. It maintains an
 * in-memory "builder state" (a plain object), applies life modules to it,
 * tracks flexible-XP decisions, and can derive a preview character and validate
 * it. The wizard (a later milestone) drives this engine and, only at the very
 * end, writes the result to an Actor.
 *
 * All XP math delegates to the single source of truth in helpers/xp-math.mjs
 * (ATTRIBUTE_XP_PER_POINT, SKILL_XP_COSTS, get*FromXP). Anything a GM might want
 * to tune (starting pool, universal-allotment cost, per-point cost) is exposed
 * via BUILDER_DEFAULTS and overridable per state so it can be driven from world
 * settings rather than hard-coded.
 */

/**
 * Rulebook defaults (A Time of War, Character Creation chapter). Every value is
 * overridable when a state is created so a GM setting can supersede it.
 */
export const BUILDER_DEFAULTS = Object.freeze({
  startingXP: 5000,           // baseline human XP pool (ATOW p.49)
  universalCost: 850,         // mandatory Stage 0 universal allotment cost
  attributeXpPerPoint: 100    // mirrors XP.ATTRIBUTE_XP_PER_POINT
});

/** The eight ATOW attribute keys, in canonical order. */
export const ATTRIBUTE_KEYS = Object.freeze(['str', 'bod', 'rfl', 'dex', 'int', 'wil', 'cha', 'edg']);

/** Mandatory single-module stages that every character must fill. */
export const MANDATORY_STAGES = Object.freeze([0, 1, 2]);

/** Severity levels for validation issues. */
export const SEVERITY = Object.freeze({ ERROR: 'error', WARNING: 'warning' });

/** Higher-Education Skill Field economics (ATOW p.82): each Field Skill grants
 * +30 XP but is bought at a reduced 24 XP. */
export const FIELD_SKILL_XP = 30;
export const FIELD_SKILL_COST = 24;

const ATTR_XP = XP.ATTRIBUTE_XP_PER_POINT;   // 100 XP per attribute point
const TRAIT_XP = XP.TRAIT_XP_PER_TP;         // 100 XP per Trait Point

/** Exceptional Attribute is a +2 TP Trait: it only lifts a cap once fully paid. */
const EXCEPTIONAL_ATTRIBUTE_XP = 2 * TRAIT_XP;

/** Subskills the player must name: "Any", "Choose either X or Y", "Land or Sea"… */
const WILDCARD_RE = /\b(any|choose|either|various|secondary|nearest|or)\b/i;
export const isWildcard = (sub) => WILDCARD_RE.test(String(sub || ''));

/** Traits that mean nothing without a named attribute / skill. */
const TRAITS_NEEDING_TARGET = ['Exceptional Attribute', 'Natural Aptitude'];

/** Opposed Trait pairs (ATOW p.96): [positive, negative]. Their XP is merged at
 * finalization — the net keeps whichever side wins. Illiterate is handled
 * separately (opposed by Language Skill level, not a Trait). */
export const OPPOSED_TRAITS = Object.freeze([
  ['Animal Empathy', 'Animal Antipathy'], ['Attractive', 'Unattractive'],
  ['Combat Sense', 'Combat Paralysis'], ['Fast Learner', 'Slow Learner'],
  ['Fit', 'Handicap'], ['Good Hearing', 'Poor Hearing'], ['Good Vision', 'Poor Vision'],
  ['Gregarious', 'Introvert'], ['Patient', 'Impatient'], ['Tech Empathy', 'Gremlins'],
  ['Toughness', 'Glass Jaw']
]);

/** Clearly-negative Trait names, for the "negative Trait with positive XP" cleanup. */
const NEGATIVE_TRAIT_RE = /^(Enemy|Dark Secret|Compulsion|In For Life|Dependent|Bloodmark|Unlucky|Slow Learner|Glass Jaw|Combat Paralysis|Illiterate|Impatient|Introvert|Gremlins|Poor Hearing|Poor Vision|Handicap|Unattractive|Animal Antipathy|Lost Limb)\b/i;

/** Affiliation categories used by Stage-4 modules (ATOW p.91): Inner Sphere
 * includes the Great Houses, Rasalhague, ComStar/Word of Blake and Terra;
 * Periphery includes the Periphery realms and Independents; Clan the Clans. */
export const AFFILIATION_CATEGORIES = Object.freeze({
  innerSphere: ['capellan', 'kurita', 'davion', 'marik', 'steiner', 'rasalhague', 'comstar', 'terran'],
  periphery: ['periphery-minor', 'periphery-major', 'periphery-deep', 'independent'],
  clan: ['clan']
});

/** The category ('innerSphere' | 'periphery' | 'clan' | '') for an affiliation key. */
export function affiliationCategory(key) {
  for (const [cat, keys] of Object.entries(AFFILIATION_CATEGORIES)) {
    if (keys.includes(key)) return cat;
  }
  return '';
}

/** What a "/Affiliation" Protocol or Streetwise grant is called for each realm —
 * the same names the affiliations' own grants use, so the XP lands on one Skill. */
const AFFILIATION_SUBSKILL = {
  capellan: 'Capellan', kurita: 'Combine', davion: 'FedSuns', marik: 'Free Worlds', steiner: 'Lyran',
  rasalhague: 'Rasalhague', comstar: 'ComStar', clan: 'Clan',
  'periphery-minor': 'Periphery', 'periphery-major': 'Periphery', 'periphery-deep': 'Periphery'
};
/** Sub-affiliations whose own grants use a more specific name. */
const SUB_AFFILIATION_SUBSKILL = {
  'franklin-fiefs': { Protocol: 'Novo Franklin' }, 'rim-collection': { Streetwise: 'Rim Collection' },
  'magistracy-of-canopus': { Streetwise: 'Magistracy' }, 'marian-hegemony': { Protocol: 'Marian' },
  'outworlds-alliance': { Streetwise: 'Outworlds' }, 'taurian-concordat': { Streetwise: 'Taurian' },
  'hanseatic-league': { Protocol: 'Hanseatic' }, 'castilian-principalities': { Protocol: 'Castilian' },
  'umayyad-caliphate': { Protocol: 'Umayyad' }, jarnfolk: { Protocol: 'JàrnFòlk Families' },
  antallos: { Streetwise: 'Periphery' }, astrokaszy: { Protocol: 'Astrokaszy', Streetwise: 'Periphery' },
  mercenary: { Protocol: 'Mercenary' }, tortuga: { Streetwise: 'Periphery' }
};

export class CharacterBuilder {
  /* ---------------------------------------------------------------------- */
  /*  State construction                                                     */
  /* ---------------------------------------------------------------------- */

  /**
   * Create a fresh builder state.
   * @param {object} [options]
   * @param {number} [options.startingXP]  Override the XP pool (GM setting).
   * @param {boolean} [options.isClan]     Clan origin.
   * @param {object} [options.config]      Partial override of BUILDER_DEFAULTS.
   * @returns {object} builder state
   */
  static createState({ startingXP, isClan = false, config = {} } = {}) {
    const cfg = { ...BUILDER_DEFAULTS, ...config };
    const pool = Number.isFinite(startingXP) ? startingXP : cfg.startingXP;
    return {
      config: cfg,
      isClan,
      // Identity / choices
      affiliation: '',
      affiliationKey: '',       // machine key of the cultural origin
      affiliationKeys: [],      // every key held (ComStar + birth), for module legality
      originSubKey: '',         // sub-affiliation key of the cultural origin
      changedAffiliation: false, // born into one affiliation, ending in another
      rules: [],                // the affiliation's written rules (creation-rules.mjs)
      affiliationLanguages: null, // { primary, secondary[] }
      subAffiliation: '',
      phenotype: '',
      // Economy
      startingXP: pool,
      spent: 0,                 // XP paid out of the pool for modules & free spend
      poolBonus: 0,             // XP returned to the pool: optimization reclaim,
                                // stripped positive-XP negatives, bought negatives
      // Age accumulates from each module's `time` (years lived), starting at
      // birth. A standard 5-module build lands around the ATOW baseline (21).
      age: 0,
      universalApplied: false,
      // Accumulated stat XP (the character being built)
      attributes: Object.fromEntries(ATTRIBUTE_KEYS.map(k => [k, 0])),
      skills: {},               // keyed by "Skill" or "Skill/Subskill" -> xp
      traits: {},               // keyed by trait name -> xp (may be negative)
      // Bookkeeping
      modules: [],              // [{ id, stage, name, xpCost, source }]
      flexiblePending: [],      // unresolved flexible-XP pools
      subskillPending: [],      // "Skill/Any" grants awaiting a subskill
      fields: [],               // Skill Fields held (see registerField)
      clampedTraits: []         // XP lost to Trait maximums (see clampTraits)
    };
  }

  /** Remaining, unspent XP in the pool (including any reclaimed / bought XP). */
  static remaining(state) {
    return state.startingXP - state.spent + (state.poolBonus || 0);
  }

  /* ---------------------------------------------------------------------- */
  /*  Low-level accumulation (never touches the pool by themselves)          */
  /* ---------------------------------------------------------------------- */

  static addAttributeXP(state, key, xp) {
    if (!ATTRIBUTE_KEYS.includes(key)) throw new Error(`Unknown attribute: ${key}`);
    state.attributes[key] = (state.attributes[key] || 0) + (Number(xp) || 0);
  }

  /** Skill key is the display name, optionally "Root/Subskill". */
  static skillKey(name, subskill) {
    return subskill ? `${name}/${subskill}` : String(name);
  }

  static addSkillXP(state, name, xp, subskill) {
    const raw = CharacterBuilder.skillKey(name, subskill);
    const key = SKILL_ALIASES[raw] || raw;
    state.skills[key] = (state.skills[key] || 0) + (Number(xp) || 0);
  }

  static addTraitXP(state, rawName, xp) {
    const name = TRAIT_ALIASES[rawName] || rawName;
    state.traits[name] = (state.traits[name] || 0) + (Number(xp) || 0);
  }

  /* ---------------------------------------------------------------------- */
  /*  Modules                                                                */
  /* ---------------------------------------------------------------------- */

  /**
   * Apply the mandatory universal allotment (ATOW p.63): pay `universalCost`
   * and gain +100 XP to each attribute, primary-language XP, English XP and
   * Perception XP. Idempotent — a second call is a no-op.
   * @param {object} state
   * @param {object} [opts]
   * @param {string} [opts.primaryLanguageName]  Language/<Affiliation> label.
   */
  static applyUniversalFixedXP(state, { primaryLanguageName = 'Affiliation Primary' } = {}) {
    if (state.universalApplied) return state;
    const perAttr = state.config.attributeXpPerPoint; // +100 to each attribute
    for (const k of ATTRIBUTE_KEYS) CharacterBuilder.addAttributeXP(state, k, perAttr);
    // A culture whose primary language is open ("Any") leaves it to the player.
    if (isWildcard(primaryLanguageName)) queueSubskill(state, { sourceKey: PRIMARY_LANGUAGE_KEY, name: 'Language', xp: 20, hint: 'primary language' });
    else CharacterBuilder.addSkillXP(state, `Language/${primaryLanguageName}`, 20);
    CharacterBuilder.addSkillXP(state, 'Language/English', 20);
    CharacterBuilder.addSkillXP(state, 'Perception', 10);
    state.spent += state.config.universalCost;
    state.universalApplied = true;
    return state;
  }

  /**
   * Apply a structured life module to the state. Pays the module's XP cost,
   * accumulates its fixed XP, queues its flexible-XP pools, and advances age.
   *
   * @param {object} state
   * @param {object} module   A lifeModule item's system data (see the
   *                          template.json lifeModule schema / plan §3a).
   * @param {object} [meta]   { id, name, uuid } identifying the source document;
   *                          `part` marks a bundle that belongs to another module
   *                          (variant, sub-affiliation, Field), not one of its own.
   * @returns {object} state
   */
  static applyModule(state, module, meta = {}, opts = {}) {
    const m = module || {};
    const entry = {
      id: meta.id || foundryRandomId(),
      stage: Number(m.stage) || 0,
      name: meta.name || m.name || '(unnamed module)',
      xpCost: Number(m.xpCost) || 0,
      source: meta.uuid || null,
      repeat: !!opts.repeat,
      part: !!meta.part
    };

    // Pay the cost (unchanged on a repeat).
    state.spent += entry.xpCost;

    // Stage-4 repeat rule (ATOW p.84): a repeated module re-awards only Skill
    // and Flexible XP — Attribute and Trait XP are granted once only.
    const skipAttrTrait = !!opts.repeat;

    // Fixed attribute XP.
    if (!skipAttrTrait) {
      const fa = m.fixedXP?.attributes || {};
      for (const [k, xp] of Object.entries(fa)) {
        if (ATTRIBUTE_KEYS.includes(k)) CharacterBuilder.addAttributeXP(state, k, xp);
      }
    }
    // Fixed skill XP (array of {name, subskill, xp}). A wildcard subskill needs a
    // player choice (queued); "Affiliation" auto-resolves.
    asArray(m.fixedXP?.skills).forEach((s, i) => {
      const sub = String(s.subskill || '');
      if (isWildcard(sub)) {
        const { base, hint } = splitWildcard(`${s.name}/${sub}`);
        queueSubskill(state, { sourceKey: `${entry.id}#sk${i}`, moduleId: entry.id, name: base, xp: s.xp, hint });
      } else if (/affiliation/i.test(sub)) {
        CharacterBuilder.addAffiliationSkillXP(state, s.name, s.xp);
      } else {
        CharacterBuilder.addSkillXP(state, s.name, s.xp, s.subskill);
      }
    });
    // Fixed trait XP (array of {name, xp}); "Compulsion/Any" is the player's pick.
    if (!skipAttrTrait) {
      asArray(m.fixedXP?.traits).forEach((t, i) => {
        if (isWildcard(String(t.name).split('/').slice(1).join('/'))) {
          const { base, hint } = splitWildcard(t.name);
          queueSubskill(state, { sourceKey: `${entry.id}#tr${i}`, moduleId: entry.id, name: base, xp: t.xp, hint, kind: 'trait' });
        } else CharacterBuilder.addTraitXP(state, t.name, t.xp);
      });
    }

    // Queue flexible-XP pools. Some Stage-4 modules award no Flexible XP on a
    // repeat (e.g. Ne'er-do-well); skip them then.
    const skipFlex = opts.repeat && opts.noFlexOnRepeat;
    if (!skipFlex) asArray(m.flexibleXP).forEach((pool, i) => {
      const choices = asArray(pool.choices);
      const count = Number(pool.count) || 1;
      state.flexiblePending.push({
        id: foundryRandomId(),
        // Deterministic across rebuilds (moduleId is the source doc id, i is the
        // pool's index in the module): lets a caller re-apply saved assignments.
        sourceKey: `${entry.id}#${i}`,
        moduleId: entry.id,
        lump: !!pool.lump,
        amount: Number(pool.amount) || 0,   // per-assignment XP (count) or total (lump)
        // Number of assignments, each to a different target (count pools). "Up to
        // ten of your Field Skills" can't ask for more Skills than there are.
        count: pool.fromFields && choices.length ? Math.min(count, choices.length) : count,
        targets: pool.targets || 'any',     // 'attributes' | 'skills' | 'traits' | 'any'
        choices,                            // constrained option list (empty = open)
        note: pool.note || '',
        pairs: pool.pairs || null,          // { choice: [Trait, XP] } that comes with it
        limits: asArray(pool.limits),       // what a lump may go to: { kinds, max, each? }
        assigned: [],                       // [{ target, amount }]  (count pools)
        allocated: 0                        // total XP placed so far (lump pools)
      });
    });

    // Age / time.
    state.age += Number(m.time) || 0;

    state.modules.push(entry);
    return state;
  }

  /**
   * Add XP to "<name>/<the character's own affiliation>": the primary language
   * for Language, the realm's name for Protocol and Streetwise.
   */
  static addAffiliationSkillXP(state, name, xp) {
    const own = state.affiliationLanguages?.primary;
    if (name === 'Language' && own) {
      if (!isWildcard(own)) return CharacterBuilder.addSkillXP(state, name, xp, own);
      // Primary language not chosen yet: it joins the grant waiting for that choice.
      const waiting = state.subskillPending.find(p => p.sourceKey === PRIMARY_LANGUAGE_KEY);
      if (waiting) { waiting.xp += Number(xp) || 0; return; }
    }
    const key = state.affiliationKey;
    const label = SUB_AFFILIATION_SUBSKILL[state.originSubKey]?.[name] || AFFILIATION_SUBSKILL[key]
      || (key ? key.charAt(0).toUpperCase() + key.slice(1)
        : (state.affiliation || '').replace(/\s*\(.*\)\s*$/, '').trim() || 'Affiliation');
    CharacterBuilder.addSkillXP(state, name, xp, label);
  }

  /* ---------------------------------------------------------------------- */
  /*  Stage 3: Higher Education (schools & Skill Fields)                      */
  /* ---------------------------------------------------------------------- */

  /**
   * Apply one Higher-Education Skill Field (ATOW p.82): the character gains
   * +FIELD_SKILL_XP to each of the Field's Skills, bought at the reduced
   * FIELD_SKILL_COST per Skill, and ages by the Field's `time`.
   * @param {object} state
   * @param {string[]} skills  Field Skill specs ("Name" or "Name/Subskill").
   * @param {number} time      Years this Field adds (from the school's tier).
   * @param {object} [meta]    { id, name } for the module record, plus the Field's
   *                           { field, def, waived } to have it registered.
   */
  static applyField(state, skills, time, meta = {}) {
    const parsed = asArray(skills).map(parseFieldSkill);
    CharacterBuilder.applyModule(state, {
      stage: 3,
      xpCost: FIELD_SKILL_COST * parsed.length,
      time: Number(time) || 0,
      fixedXP: { skills: parsed.map(p => ({ name: p.name, subskill: p.subskill, xp: FIELD_SKILL_XP })) }
    }, { ...meta, part: true });
    if (meta.field) CharacterBuilder.registerField(state, meta.field, meta.def, { moduleId: meta.id, label: meta.name, waived: meta.waived, validate: true });
    return state;
  }

  /**
   * Record a Skill Field the character holds, after the module granting it was
   * applied. Its Skills are kept as concrete keys, or as a link to the pending
   * choice for a "/Any" one, so pools limited to Field Skills offer the real ones.
   */
  static registerField(state, name, def, { moduleId = '', label = '', waived = false, validate = false } = {}) {
    if (!def) return;
    const open = state.subskillPending.filter(p => p.moduleId === moduleId);
    const skills = asArray(def.skills).map(spec => {
      const { name: root, subskill } = parseFieldSkill(spec);
      if (isWildcard(subskill)) {
        const i = open.findIndex(p => p.name === root);
        return i === -1 ? {} : { pending: open.splice(i, 1)[0].sourceKey };
      }
      if (/affiliation/i.test(subskill || '')) return { affiliation: root };
      const key = CharacterBuilder.skillKey(root, subskill);
      return { key: SKILL_ALIASES[key] || key };
    });
    state.fields.push({ name, as: def.as || '', type: def.type, req: def.req || {}, label: label || name, waived, validate, skills });
  }

  /** The concrete Skills of the held Fields, optionally only of given type(s). */
  static fieldSkillKeys(state, types = []) {
    const wanted = asArray(types), out = new Set();
    for (const f of state.fields) {
      if (wanted.length && !wanted.includes(f.type)) continue;
      for (const s of f.skills) {
        const p = s.pending && state.subskillPending.find(x => x.sourceKey === s.pending);
        const probe = { ...state, skills: {}, subskillPending: [] };
        if (s.key) out.add(s.key);
        else if (p?.resolved) CharacterBuilder.addSkillXP(probe, p.name, 1, p.resolved);
        else if (s.affiliation) CharacterBuilder.addAffiliationSkillXP(probe, s.affiliation, 1);
        for (const k of Object.keys(probe.skills)) out.add(k);
      }
    }
    return [...out];
  }

  /** Whether one of the named Fields is held (a Clan Field counts as its equivalent). */
  static hasField(state, names) {
    return state.fields.some(f => names.includes(f.name) || names.includes(f.as));
  }

  /**
   * Apply a school's conditional penalty XP (e.g. University's surcharge when
   * the character skipped Prep School). The penalty applies only when NONE of
   * `unlessModules` is already in the build. These are forced fixed-XP grants
   * (an opportunity cost), not a pool charge — the school's base xpCost stands.
   */
  static applyConditionalXP(state, conditional) {
    if (!conditional) return state;
    const unless = asArray(conditional.unlessModules);
    if (unless.length) {
      const names = state.modules.map(m => String(m.name || ''));
      if (unless.some(want => names.some(have => have.includes(want)))) return state; // satisfied
    }
    const fx = conditional.fixedXP || {};
    for (const [k, xp] of Object.entries(fx.attributes || {})) {
      if (ATTRIBUTE_KEYS.includes(k)) CharacterBuilder.addAttributeXP(state, k, xp);
    }
    for (const s of asArray(fx.skills)) CharacterBuilder.addSkillXP(state, s.name, s.xp, s.subskill);
    for (const t of asArray(fx.traits)) CharacterBuilder.addTraitXP(state, t.name, t.xp);
    return state;
  }

  /**
   * Validate a single school's Field selection against the ATOW rules:
   *   • exactly one Basic Field,
   *   • at least one Advanced Field before any Special Field,
   *   • at most three Fields total.
   * @param {object} selection  { basic, advanced: string[], special: string[] }
   * @returns {string[]} human-readable problems (empty = valid)
   */
  static validateFieldSelection(selection = {}) {
    const issues = [];
    const basic = selection.basic ? 1 : 0;
    const advanced = asArray(selection.advanced).filter(Boolean);
    const special = asArray(selection.special).filter(Boolean);
    if (basic !== 1) issues.push('Choose exactly one Basic Training Field.');
    if (special.length && !advanced.length) issues.push('A Special Field requires at least one Advanced Field.');
    const total = basic + advanced.length + special.length;
    if (total > 3) issues.push(`A school may grant at most three Fields (you chose ${total}).`);
    return issues;
  }

  /** School types (Civilian / Intelligence / Military) taken more than once —
   * repeating a type is illegal (Officer Training is exempt). */
  static duplicateSchoolTypes(schoolTypes) {
    const seen = new Set(), dupes = new Set();
    for (const t of asArray(schoolTypes)) {
      if (!t || t === 'officer') continue;
      if (seen.has(t)) dupes.add(t); else seen.add(t);
    }
    return [...dupes];
  }

  /* ---------------------------------------------------------------------- */
  /*  Finalization (post-Stage-4): opposed traits, optimization, buying XP)  */
  /* ---------------------------------------------------------------------- */

  /**
   * Resolve opposed Trait pairs, the Illiterate exception, and negative Traits
   * that ended up with positive XP (ATOW p.96). Mutates state; must run before
   * optimization. Positive-XP stripped from negative Traits returns to the pool.
   */
  static resolveOpposedTraits(state) {
    CharacterBuilder.mergeOpposedTraits(state);
    // Illiterate is erased (no XP change) if any Language Skill is level 4+.
    if (isLiterate(state)) for (const k of Object.keys(state.traits)) if (/^illiterate/i.test(k)) delete state.traits[k];
    // A negative Trait left with positive XP is stricken; its XP returns to the pool.
    for (const [k, xp] of Object.entries(state.traits)) {
      if (xp > 0 && isNegativeTrait(k)) { state.poolBonus += xp; delete state.traits[k]; }
    }
    return state;
  }

  /** Merge each opposed pair present into a single surviving Trait. */
  static mergeOpposedTraits(state) {
    for (const [pos, neg] of OPPOSED_TRAITS) {
      const pKeys = matchingTraitKeys(state, pos);
      const nKeys = matchingTraitKeys(state, neg);
      if (!pKeys.length || !nKeys.length) continue;
      const pXP = pKeys.reduce((s, k) => s + state.traits[k], 0);
      const nXP = nKeys.reduce((s, k) => s + state.traits[k], 0);
      const net = pXP + nXP;
      for (const k of [...pKeys, ...nKeys]) delete state.traits[k];
      if (net > 0) state.traits[pKeys[0]] = net;
      else if (net < 0) state.traits[nKeys[0]] = net;
      // net === 0 → both cancel entirely.
    }
  }

  /**
   * Optimize leftover points (ATOW p.97): shave XP a stat holds ABOVE its
   * highest fully-attained level back into the pool. Positive stats only —
   * negative Traits keep their "free" XP. `categories` selects which groups to
   * optimize. A stat's highest attainable level is its maximum, so XP above a
   * Trait's limit or an attribute's cap (`attributeCaps`) is reclaimed too.
   * Returns { attributes, traits, skills } reclaimed totals.
   */
  static optimize(state, categories = {}, { limitOf = null, attributeCaps = {}, learner = XP.learnerFrom(state.traits) } = {}) {
    const reclaimed = { attributes: 0, traits: 0, skills: 0 };
    if (categories.attributes) {
      for (const k of ATTRIBUTE_KEYS) {
        const xp = state.attributes[k] || 0;
        const kept = Math.min(attributeCaps[k] ?? Infinity, Math.max(0, Math.floor(xp / ATTR_XP))) * ATTR_XP;
        if (xp > kept) { reclaimed.attributes += xp - kept; state.attributes[k] = kept; }
      }
    }
    if (categories.skills) {
      for (const [k, xp] of Object.entries(state.skills)) {
        const lvl = XP.getSkillLevelFromXP(xp, learner);
        const kept = lvl < 0 ? 0 : (XP.skillXPCosts(learner)[lvl] || 0);
        if (xp > kept) {
          reclaimed.skills += xp - kept;
          if (kept === 0) delete state.skills[k]; else state.skills[k] = kept;
        }
      }
    }
    if (categories.traits) {
      for (const [k, xp] of Object.entries(state.traits)) {
        if (xp <= 0) continue; // negatives keep their XP; handled by canceling
        const kept = attainedTP(xp / TRAIT_XP, limitOf?.(k)) * TRAIT_XP;
        if (xp > kept) {
          reclaimed.traits += xp - kept;
          if (kept === 0) delete state.traits[k]; else state.traits[k] = kept;
        }
      }
    }
    const total = reclaimed.attributes + reclaimed.traits + reclaimed.skills;
    state.poolBonus += total;
    return reclaimed;
  }

  /**
   * No Attribute may end up at 0 or less (ATOW p. 95): such a one gets a score of 1, paid for from the pool (which
   * that may overdraw: validate() says so). What was raised is noted in `state.minimums`: [{ key, xp }].
   */
  static raiseToMinimum(state, phenotype = null) {
    state.minimums = [];
    for (const k of ATTRIBUTE_KEYS) {
      const xp = state.attributes[k] || 0, modifier = phenotype?.modifiers?.[k] ?? 0;
      if (XP.getAttributeScoreFromXP(xp) + modifier >= 1) continue;
      const cost = (1 - modifier) * ATTR_XP - xp;
      state.attributes[k] = xp + cost;
      state.spent += cost;
      state.minimums.push({ key: k, xp: cost });
    }
    return state.minimums;
  }

  /** Max XP a character may buy via negative Traits (10% of starting XP). */
  static additionalXPCap(state) {
    return Math.floor((state.startingXP || 0) * 0.1);
  }

  /**
   * Buy additional XP by taking negative Traits (ATOW p.97). Each entry is
   * { name, tp } with tp < 0; the Trait gains tp×100 XP and |tp×100| returns to
   * the pool, capped at 10% of starting XP. A `limitOf(name)` lookup returning
   * `{ min, max }` (in TP) caps how negative a Trait may go — the deepening is
   * clamped so the Trait never passes its maximum negative level. Returns the XP
   * actually gained. If `detail` is an array it is filled with one
   * `{ name, tp, requestedXP, appliedXP, reason }` row per input row, so a caller
   * can show what each purchase granted and what held it back: 'cap' (the 10%
   * limit), 'limit' (the Trait's own) or 'literate' (Illiterate with a Language
   * Skill at level 4+, which would erase it).
   */
  static applyBoughtTraits(state, bought = [], limitOf = null, detail = null) {
    const cap = CharacterBuilder.additionalXPCap(state);
    let gained = 0;
    for (const b of asArray(bought)) {
      const requested = Math.min(0, Number(b?.tp) || 0);
      const row = { name: b?.name || '', tp: requested, requestedXP: Math.abs(requested * TRAIT_XP), appliedXP: 0, reason: '' };
      if (Array.isArray(detail)) detail.push(row);
      if (!row.name || !requested) continue;       // ignore blank rows
      if (/^illiterate/i.test(row.name) && isLiterate(state)) { row.reason = 'literate'; continue; }
      let tp = requested;
      // Clamp against the Trait's minimum (most-negative) level.
      const lim = limitOf ? limitOf(row.name) : null;
      if (lim && Number.isFinite(lim.min)) {
        const currentTP = XP.getTraitTP(state.traits[row.name] || 0);
        const allowed = Math.min(0, lim.min - currentTP); // ≤ 0 additional TP
        if (tp < allowed) { tp = allowed; row.reason = 'limit'; } // don't pass the limit
      }
      const xp = Math.abs(tp * TRAIT_XP);  // 0 if fully clamped
      if (!xp) continue;
      if (gained + xp > cap) { row.reason = 'cap'; continue; }
      CharacterBuilder.addTraitXP(state, row.name, -xp);
      state.poolBonus += xp;
      gained += xp;
      row.appliedXP = xp;
    }
    return gained;
  }

  /** Cap every Trait to its allowed [min, max] TP range. XP cut off above a
   * maximum is noted in `state.clampedTraits` so validate() can report it.
   * `limitOf(name)` → { min, max } in TP; missing = unlimited. */
  static clampTraits(state, limitOf) {
    if (typeof limitOf !== 'function') return state;
    for (const [k, xp] of Object.entries(state.traits)) {
      const lim = limitOf(k);
      if (!lim) continue;
      const hi = Number.isFinite(lim.max) ? lim.max * TRAIT_XP : Infinity;
      const lo = Number.isFinite(lim.min) ? lim.min * TRAIT_XP : -Infinity;
      if (xp > hi) { state.clampedTraits.push({ name: k, max: lim.max, wastedXP: xp - hi }); state.traits[k] = hi; }
      else if (xp < lo) state.traits[k] = lo;
    }
    return state;
  }

  /* ---------------------------------------------------------------------- */
  /*  Flexible XP resolution                                                 */
  /* ---------------------------------------------------------------------- */

  /**
   * Assign one increment of a flexible pool to a concrete target.
   * @param {object} state
   * @param {string} poolId
   * @param {object} target  { kind: 'attribute'|'skill'|'trait', key, subskill?, slot? }
   *                         A wildcard key ("Survival/Any") queues a subskill choice;
   *                         `slot` keeps that choice's sourceKey stable across rebuilds.
   * @returns {object} state
   */
  static assignFlexible(state, poolId, target) {
    const pool = state.flexiblePending.find(p => p.id === poolId);
    if (!pool) throw new Error(`No pending flexible pool: ${poolId}`);
    if (pool.assigned.length >= pool.count) {
      throw new Error(`Flexible pool already fully assigned`);
    }
    if (pool.choices.length && target.key && !pool.choices.includes(target.key)) {
      throw new Error(`"${target.key}" is not an allowed choice for this pool`);
    }
    // Each pick goes to a different target. ("Interest/Any" may repeat: validate()
    // compares what those picks end up as.)
    if (!needsSubskill(target)
      && pool.assigned.some(a => a.kind === target.kind && a.key === target.key && a.subskill === target.subskill)) {
      throw new Error(`"${target.key}" was already chosen for this pool`);
    }
    const slot = target.slot ?? pool.assigned.length;
    CharacterBuilder.addPick(state, { ...target, xp: pool.amount, sourceKey: `${pool.sourceKey}~${slot}`, moduleId: pool.moduleId });
    const pair = pool.pairs?.[target.key];
    if (pair) CharacterBuilder.addTraitXP(state, pair[0], pair[1]);
    pool.assigned.push({ ...target, slot, amount: pool.amount });
    return state;
  }

  /**
   * Add XP to something the player picked. A pick that still needs naming
   * ("Survival/Any", bare "Natural Aptitude") waits as a subskill choice instead.
   * @param {object} state
   * @param {object} pick  { kind, key, subskill?, xp, sourceKey, moduleId? }
   */
  static addPick(state, { kind, key, subskill, xp, sourceKey, moduleId = null }) {
    switch (kind) {
      case 'attribute': return CharacterBuilder.addAttributeXP(state, key, xp);
      case 'skill':
      case 'trait': {
        if (needsSubskill({ kind, key, subskill })) {
          const { base, hint } = splitWildcard(key);
          return queueSubskill(state, { sourceKey, moduleId, name: base, xp, hint, kind });
        }
        if (kind === 'skill' && !subskill && key.endsWith('/Affiliation')) return CharacterBuilder.addAffiliationSkillXP(state, key.slice(0, -'/Affiliation'.length), xp);
        return kind === 'skill' ? CharacterBuilder.addSkillXP(state, key, xp, subskill) : CharacterBuilder.addTraitXP(state, key, xp);
      }
      default: throw new Error(`Unknown flexible target kind: ${kind}`);
    }
  }

  /** True once every queued flexible pool is fully assigned/allocated. */
  static flexibleResolved(state) {
    return state.flexiblePending.every(p =>
      p.lump ? (p.allocated || 0) >= p.amount : p.assigned.length >= p.count);
  }

  /**
   * Resolve a pending "Skill/Any" subskill choice: records the choice and adds
   * the queued XP under the concrete subskill.
   * @returns {boolean} whether a pending entry was resolved
   */
  static resolveSubskill(state, sourceKey, subskill) {
    const p = state.subskillPending.find(x => x.sourceKey === sourceKey);
    if (!p || !subskill) return false;
    if (p.resolved === subskill) return true;                              // idempotent
    // Re-selection: reverse the XP granted under the previously-chosen subskill
    // before applying the new one, so a changed choice never double-counts.
    const add = (xp, sub) => p.kind === 'trait'
      ? CharacterBuilder.addTraitXP(state, `${p.name}/${sub}`, xp)
      : CharacterBuilder.addSkillXP(state, p.name, xp, sub);
    if (p.resolved) add(-p.xp, p.resolved);
    p.resolved = subskill;
    add(p.xp, subskill);
    return true;
  }

  /**
   * Is a module legal for the given affiliation key(s)?
   * A module with an empty `restrictedToAffiliations` list is available to all;
   * otherwise an affiliation key must be in the list (a ComStar character holds
   * both ComStar's and the birth affiliation's).
   * @param {object} moduleSystem  a lifeModule's system data
   * @param {string|string[]} affiliationKeys
   * @returns {boolean}
   */
  static isModuleLegal(moduleSystem, affiliationKeys) {
    const restricted = asArray(moduleSystem?.restrictedToAffiliations);
    if (!restricted.length) return true;
    return asArray(affiliationKeys).some(k => restricted.map(String).includes(String(k || '')));
  }

  /** The affiliation category a module excludes this character for, or ''. Of several affiliations, one that may take it is enough. */
  static forbiddenCategory(moduleSystem, affiliationKeys) {
    const cats = asArray(affiliationKeys).map(affiliationCategory), forbidden = asArray(moduleSystem?.prerequisites?.forbidCategories);
    return cats.length && cats.every(c => c && forbidden.includes(c)) ? cats[0] : '';
  }

  /**
   * Why a module isn't open to this character's affiliation, or null.
   * @returns {{code: string, reason: string}|null}  `reason` is empty when the module
   *   is limited to other affiliations (its own list says which)
   */
  static moduleBar(state, system, name, limitOf = null) {
    const freeborn = asFreeborn(state, system?.stage), keys = freeborn ? ['clan'] : CharacterBuilder.affiliationKeys(state);
    if (!CharacterBuilder.isModuleLegal(system, keys)) return { code: 'affiliation-illegal', reason: '' };
    const cat = CharacterBuilder.forbiddenCategory(system, freeborn || state.changedAffiliation ? keys : [state.affiliationKey]);
    if (cat) return { code: 'category-forbidden', reason: `not available to ${CATEGORY_LABELS[cat]} characters` };
    if (freeborn && /^Trueborn/.test(name)) return { code: 'affiliation-ban', reason: 'open to trueborn Clan characters only' };
    const ban = moduleBan(state, name, system?.stage, limitOf);
    return ban ? { code: 'affiliation-ban', reason: ban } : null;
  }

  /** Does the build hold one of the Fields, Field types or earlier modules a module asks for (or does it ask for none)? */
  static hasTraining(state, pre = {}) {
    const fields = asArray(pre.fields), types = asArray(pre.fieldTypes), wanted = asArray(pre.modules);
    if (!fields.length && !types.length && !wanted.length) return true;
    const names = state.modules.map(m => String(m.name || ''));
    return (fields.length > 0 && CharacterBuilder.hasField(state, fields)) || state.fields.some(f => types.includes(f.type))
      || wanted.some(w => names.some(n => n.includes(w) || w.includes(n)));
  }

  /** Halve everything an affiliation costs and grants, for a character who changed affiliation (ATOW p. 63). */
  static halve(bundle) {
    const h = (xp) => Math.floor((Number(xp) || 0) / 2), fx = bundle.fixedXP ?? {};
    return {
      ...bundle, xpCost: h(bundle.xpCost),
      fixedXP: {
        attributes: Object.fromEntries(Object.entries(fx.attributes ?? {}).map(([k, xp]) => [k, h(xp)])),
        skills: asArray(fx.skills).map(s => ({ ...s, xp: h(s.xp) })), traits: asArray(fx.traits).map(t => ({ ...t, xp: h(t.xp) }))
      },
      flexibleXP: asArray(bundle.flexibleXP).map(p => ({ ...p, amount: h(p.amount) }))
    };
  }

  /** Every affiliation key the character holds. */
  static affiliationKeys(state) {
    return state.affiliationKeys?.length ? state.affiliationKeys : [state.affiliationKey];
  }

  /** Starting C-bills and gear rating for the build. */
  static startingWealth(state) {
    return computeStartingWealth(state.traits, {
      isClan: !!state.isClan, isPeriphery: affiliationCategory(state.affiliationKey) === 'periphery'
    });
  }

  /** Trait Points held in a Trait, or in one that may stand in for it (`orTrait`: { name: [names] }). */
  static traitTP(state, name, orTrait = null) {
    return Math.max(...[name, ...(orTrait?.[name] ?? [])].map(n => XP.getTraitTP(state.traits[n] ?? 0)));
  }

  /** Whether a Trait is held: at least its lowest level is fully paid for. */
  static hasTrait(state, name, limitOf = null) {
    const xp = Object.entries(state.traits)
      .filter(([k]) => k.split('/')[0].toLowerCase() === name.toLowerCase())
      .reduce((sum, [, v]) => sum + v, 0);
    return Math.abs(xp) >= (limitOf?.(name)?.level || 1) * TRAIT_XP;
  }

  /**
   * Map attribute key -> extra cap from "Exceptional Attribute/<ATTR>" traits
   * (each such trait, once its 2 TP are paid, raises that attribute's cap by 1).
   * @param {object} state
   * @returns {Object<string, number>}
   */
  static exceptionalAttributeBonuses(state) {
    const bonuses = {};
    for (const [name, xp] of Object.entries(state.traits || {})) {
      const m = /^exceptional attribute\/([a-z]{3})/i.exec(name);
      if (m && (Number(xp) || 0) >= EXCEPTIONAL_ATTRIBUTE_XP) {
        const k = m[1].toLowerCase();
        if (ATTRIBUTE_KEYS.includes(k)) bonuses[k] = (bonuses[k] || 0) + 1;
      }
    }
    return bonuses;
  }

  /* ---------------------------------------------------------------------- */
  /*  Free spend (leftover pool / point-buy cleanup)                         */
  /* ---------------------------------------------------------------------- */

  /**
   * Spend leftover pool XP directly (point-buy). Deducts from the pool AND
   * accumulates the stat XP. Returns false if the pool can't cover it.
   * `sourceKey` identifies the subskill choice of a "/Any" key.
   */
  static spendPool(state, { kind, key, subskill, xp, sourceKey }) {
    const cost = Number(xp) || 0;
    if (!key) return false;
    if (kind === 'attribute' && !ATTRIBUTE_KEYS.includes(key)) return false;
    if (cost > CharacterBuilder.remaining(state)) return false;
    if (!['attribute', 'skill', 'trait'].includes(kind)) return false;
    CharacterBuilder.addPick(state, { kind, key, subskill, xp: cost, sourceKey });
    state.spent += cost;
    return true;
  }

  /* ---------------------------------------------------------------------- */
  /*  Derivation                                                             */
  /* ---------------------------------------------------------------------- */

  /**
   * Produce a preview of the finished character from accumulated XP.
   * @param {object} state
   * @param {object} [phenotype]  A CONFIG.mechfoundry.phenotypes entry
   *                              ({ modifiers, maxValues, bonusTraits }).
   * @returns {object} derived character preview
   */
  static derive(state, phenotype = null) {
    // "Exceptional Attribute/<ATTR>" traits raise that attribute's cap by 1.
    const exceptional = CharacterBuilder.exceptionalAttributeBonuses(state);

    const attributes = {};
    for (const k of ATTRIBUTE_KEYS) {
      const xp = state.attributes[k] || 0;
      const rawScore = XP.getAttributeScoreFromXP(xp);
      const baseCap = phenotype?.maxValues?.[k] ?? Infinity;
      const cap = baseCap === Infinity ? Infinity : baseCap + (exceptional[k] || 0);
      const value = Math.min(rawScore, cap);
      const modifier = phenotype?.modifiers?.[k] ?? 0;
      const total = value + modifier;
      attributes[k] = {
        xp,
        value,
        modifier,
        total,
        linkMod: XP.getLinkModifier(total),
        cappedBy: rawScore > cap ? cap : null,
        wastedXP: rawScore > cap ? xp - XP.getAttributeXPCost(cap) : 0
      };
    }

    const learner = XP.learnerFrom(state.traits), skills = Object.entries(state.skills).map(([key, xp]) => {
      const { name, subskill } = parseFieldSkill(key);
      return { key, name, subskill: subskill || '', xp, level: XP.getSkillLevelFromXP(xp, learner) };
    }).sort((a, b) => a.key.localeCompare(b.key));

    const traits = Object.entries(state.traits).map(([name, xp]) => ({
      name, xp, tp: XP.getTraitTP(xp), type: xp < 0 ? 'negative' : 'positive'
    })).sort((a, b) => a.name.localeCompare(b.name));

    return {
      affiliation: state.affiliation,
      subAffiliation: state.subAffiliation,
      phenotype: state.phenotype,
      age: state.age,
      startingXP: state.startingXP,
      spent: state.spent,
      remaining: CharacterBuilder.remaining(state),
      moduleCount: state.modules.filter(m => !m.part).length,
      attributes,
      skills,
      traits,
      learner
    };
  }

  /* ---------------------------------------------------------------------- */
  /*  Validation                                                             */
  /* ---------------------------------------------------------------------- */

  /**
   * Validate the current state. Returns an array of issues; the wizard decides
   * whether ERROR blocks "Finish" (strict) or is merely surfaced (permissive).
   *
   * @param {object} state
   * @param {object} [opts]
   * @param {object} [opts.phenotype]  phenotype entry for cap checks
   * @param {Array}  [opts.modules]    the applied modules' full system data,
   *                                   keyed to state.modules by id, for prereqs
   * @param {boolean} [opts.strict]    report Field, phenotype and excluded-affiliation
   *                                   breaches as errors rather than warnings
   * @param {string} [opts.phenotypeKey]  chosen phenotype; undefined = don't check
   * @param {Array} [opts.schools]     Stage-3 schools: { name, type, selection }
   * @param {Function} [opts.limitOf]  Trait-limit lookup, for forbidden Traits
   * @param {string} [opts.casteGroup]   Clan caste family
   * @param {string[]} [opts.subKeys]    chosen sub-affiliations
   * @param {object[]} [opts.variants]   chosen castes and branches: { key, name }
   * @returns {Array<{severity, code, message, moduleId?}>}
   */
  static validate(state, { phenotype = null, modules = {}, strict = false, phenotypeKey, schools = [], limitOf = null, casteGroup = '', subKeys = [], variants = [] } = {}) {
    const issues = [];
    const ruleSeverity = strict ? SEVERITY.ERROR : SEVERITY.WARNING;
    const breach = (code, message, moduleId) => issues.push({ severity: ruleSeverity, code, message, moduleId });
    const derived = CharacterBuilder.derive(state, phenotype);

    // Pool math.
    if (derived.remaining < 0) {
      issues.push({
        severity: SEVERITY.ERROR, code: 'pool-overspent',
        message: `XP pool overspent by ${Math.abs(derived.remaining)}.`
      });
    }

    // Mandatory stages present.
    const stagesPresent = new Set(state.modules.map(m => m.stage));
    for (const stage of MANDATORY_STAGES) {
      if (!stagesPresent.has(stage)) {
        issues.push({
          severity: SEVERITY.ERROR, code: 'missing-stage',
          message: `Missing a mandatory Stage ${stage} module.`
        });
      }
    }
    if (!state.universalApplied) {
      issues.push({
        severity: SEVERITY.ERROR, code: 'missing-universal',
        message: 'The universal Stage 0 allotment has not been applied.'
      });
    }

    // Stage-3 count guidance (book recommends no more than two).
    const stage3count = state.modules.filter(m => m.stage === 3 && !m.part).length;
    if (stage3count > 2) {
      issues.push({
        severity: SEVERITY.WARNING, code: 'too-many-stage3',
        message: `${stage3count} Stage 3 (Higher Education) modules — the book recommends no more than two.`
      });
    }

    // Affiliation legality of each selected module.
    for (const rec of state.modules) {
      const sys = rec.part ? null : modules[rec.id];
      const bar = sys && CharacterBuilder.moduleBar(state, { ...sys, stage: rec.stage }, rec.name, limitOf);
      if (bar?.reason) breach(bar.code, `${rec.name}: ${bar.reason}.`, rec.id);
      else if (bar) {
        issues.push({
          severity: SEVERITY.ERROR, code: 'affiliation-illegal',
          message: `${rec.name}: not available to ${state.affiliation || 'this affiliation'}.`,
          moduleId: rec.id
        });
      }
    }

    // Unresolved flexible XP.
    for (const pool of state.flexiblePending) {
      if (pool.lump) {
        const left = pool.amount - (pool.allocated || 0);
        if (left > 0) {
          issues.push({
            severity: SEVERITY.ERROR, code: 'flexible-unassigned',
            message: `${left} of ${pool.amount} flexible XP still to distribute${pool.note ? ` (${pool.note})` : ''}.`,
            moduleId: pool.moduleId
          });
        }
      } else {
        const remaining = pool.count - pool.assigned.length;
        if (remaining > 0) {
          issues.push({
            severity: SEVERITY.ERROR, code: 'flexible-unassigned',
            message: `${remaining} unassigned flexible-XP allocation(s)${pool.note ? ` (${pool.note})` : ''}.`,
            moduleId: pool.moduleId
          });
        }
      }
    }

    // "/Any" picks of one pool that were named the same thing.
    for (const pool of state.flexiblePending) {
      const seen = new Set();
      for (const a of pool.assigned) {
        const p = state.subskillPending.find(x => x.resolved && x.sourceKey === `${pool.sourceKey}~${a.slot}`);
        const key = p ? `${p.name}/${p.resolved}` : a.key;
        if (seen.has(key)) {
          issues.push({
            severity: SEVERITY.ERROR, code: 'duplicate-pick',
            message: `${key} was chosen more than once for the same flexible XP${pool.note ? ` (${pool.note})` : ''}.`,
            moduleId: pool.moduleId
          });
        }
        seen.add(key);
      }
    }

    // Unresolved subskill choices.
    for (const p of (state.subskillPending || [])) {
      if (!p.resolved) {
        issues.push({
          severity: SEVERITY.ERROR, code: 'subskill-unresolved',
          message: `Choose a subskill for ${p.name} (${p.hint}).`,
          moduleId: p.moduleId
        });
      }
    }

    // Phenotype attribute caps (wasted XP over the cap).
    for (const [k, a] of Object.entries(derived.attributes)) {
      if (a.cappedBy != null && a.wastedXP > 0) {
        issues.push({
          severity: SEVERITY.WARNING, code: 'attribute-over-cap',
          message: `${k.toUpperCase()} exceeds the phenotype cap of ${a.cappedBy}; ${a.wastedXP} XP is wasted.`
        });
      }
    }

    // XP above a Trait's maximum.
    for (const t of state.clampedTraits) {
      issues.push({
        severity: SEVERITY.WARNING, code: 'trait-over-max',
        message: `${t.name} exceeds its maximum of ${t.max} TP; ${t.wastedXP} XP is wasted unless you optimize Traits.`
      });
    }

    // Phenotype: one is mandatory, and the engineered ones are Clan-only.
    if (phenotypeKey !== undefined) {
      if (!phenotype) breach('phenotype-missing', 'No phenotype chosen (non-Clan and freeborn characters are Normal Human).');
      else if (phenotype.clanOnly && !state.isClan && !CharacterBuilder.affiliationKeys(state).includes('clan')) breach('phenotype-clan-only', `${phenotype.label || phenotypeKey}: this phenotype is for Clan trueborn characters only.`);
    }

    // Stage-3 schools: Field selection and one school per type.
    for (const s of asArray(schools)) {
      for (const msg of CharacterBuilder.validateFieldSelection(s.selection)) breach('field-selection', `${s.name}: ${msg}`);
    }
    for (const t of CharacterBuilder.duplicateSchoolTypes(asArray(schools).map(s => s.type))) {
      breach('school-repeat', `More than one ${t} school was taken.`);
    }
    for (const f of state.fields) if (f.validate) {
      for (const need of CharacterBuilder.unmetFieldPrereqs(state, f, derived, limitOf)) breach('prereq-field', `${f.label}: ${need}.`);
    }

    // The written rules of the affiliation and the modules (creation-rules.mjs).
    const own = state.modules.filter(m => !m.part), stage1 = own.find(m => m.stage === 1)?.name ?? '';
    for (const text of affiliationBreaches(state, { limitOf, derived, phenotypeKey, variants, stage1, subKeys, casteGroup })) breach('affiliation-rule', `${text[0].toUpperCase()}${text.slice(1)}.`);
    const told = new Set();
    for (const rec of own) {
      const sys = modules[rec.id];
      if (!sys || told.has(rec.name)) continue;
      told.add(rec.name);
      const context = {
        limitOf, casteGroup, subKeys, phenotypeKey, stage1, category: affiliationCategory(state.affiliationKey),
        taken: own.map(m => m.name), hasTraining: CharacterBuilder.hasTraining(state, sys.prerequisites)
      };
      for (const need of unmetModuleRules(state, rec.name, sys.homeStage ?? rec.stage, context)) breach('module-rule', `${rec.name}: ${need}.`, rec.id);
    }

    // Module prerequisites (checked at the end, most-restrictive-wins is handled
    // implicitly by checking every module's own minimums against final values).
    for (const rec of state.modules) {
      const pre = rec.part ? null : modules[rec.id]?.prerequisites;
      if (!pre) continue;
      for (const t of asArray(pre.forbidTraits)) {
        if (CharacterBuilder.hasTrait(state, t, limitOf)) breach('forbidden-trait', `${rec.name}: not open to a character with the ${t} Trait.`, rec.id);
      }
      if (phenotypeKey !== undefined && asArray(pre.phenotypes).length && !pre.phenotypes.includes(phenotypeKey)) {
        breach('prereq-phenotype', `${rec.name}: requires the ${pre.phenotypes.join(', ')} phenotype.`, rec.id);
      }
      for (const [k, min] of Object.entries(pre.attributes || {})) {
        const have = derived.attributes[k]?.total ?? 0;
        if (have < min) {
          issues.push({
            severity: SEVERITY.ERROR, code: 'prereq-attribute',
            message: `${rec.name}: requires ${k.toUpperCase()} ≥ ${min} (have ${have}).`,
            moduleId: rec.id
          });
        }
      }
      for (const [name, min] of Object.entries(pre.skills || {})) {
        const found = derived.skills.find(s => s.key === name || s.name === name);
        const have = found?.level ?? -1;
        if (have < min) {
          issues.push({
            severity: SEVERITY.ERROR, code: 'prereq-skill',
            message: `${rec.name}: requires ${name} ≥ ${min} (have ${have < 0 ? 'untrained' : have}).`,
            moduleId: rec.id
          });
        }
      }
      for (const [name, min] of Object.entries(pre.traits || {})) {
        // Prerequisites are in Trait Points; each TP = 100 XP (ATOW p.66).
        const haveTP = CharacterBuilder.traitTP(state, name, moduleRule(rec.name, rec.stage).orTrait);
        if (haveTP < min) {
          issues.push({
            severity: SEVERITY.ERROR, code: 'prereq-trait',
            message: `${rec.name}: requires ${name} ≥ ${min} TP (have ${haveTP}).`,
            moduleId: rec.id
          });
        }
      }
    }

    return issues;
  }

  /**
   * What a Skill Field asks for that the character lacks, as readable phrases.
   * @param {object} state
   * @param {object} field    { req, waived } — `waived` skips the Field prerequisite
   * @param {object} derived  CharacterBuilder.derive() result
   * @param {Function} [limitOf]
   */
  static unmetFieldPrereqs(state, { req = {}, waived = false }, derived, limitOf = null) {
    const out = [];
    const short = (attrs) => Object.entries(attrs || {}).filter(([k, min]) => (derived.attributes[k]?.total ?? 0) < min);
    // Some Fields accept lower attributes with another Field ("Or INT 3, WIL 4 with…").
    const alt = req.alt && CharacterBuilder.hasField(state, asArray(req.alt.fields)) && !short(req.alt.attrs).length;
    if (!alt) for (const [k, min] of short(req.attrs)) out.push(`requires ${k.toUpperCase()} ≥ ${min} (have ${derived.attributes[k]?.total ?? 0})`);
    const fields = asArray(req.fields);
    if (fields.length && !waived && !CharacterBuilder.hasField(state, fields)) out.push(`requires the ${fields.join(' or ')} Field`);
    for (const t of asArray(req.traits)) if (!CharacterBuilder.hasTrait(state, t, limitOf)) out.push(`requires the ${t} Trait`);
    for (const t of asArray(req.forbidTraits)) if (CharacterBuilder.hasTrait(state, t, limitOf)) out.push(`not open to a character with the ${t} Trait`);
    const affs = asArray(req.affiliations);
    if (affs.length && !CharacterBuilder.affiliationKeys(state).some(k => affs.includes(k))) out.push(`requires a ${affs.join(' or ')} affiliation`);
    return out;
  }
}

/* -------------------------------------------------------------------------- */
/*  Small utilities (kept local so the engine has no Foundry hard dependency  */
/*  beyond the shared XP tables in xp-math.mjs).                              */
/* -------------------------------------------------------------------------- */

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v == null) return [];
  if (typeof v === 'object') return Object.values(v);
  return [v];
}

/** Trait keys in state matching an opposed-Trait base name (exact, ignoring case). */
function matchingTraitKeys(state, base) {
  const b = base.toLowerCase();
  return Object.keys(state.traits).filter(k => k.toLowerCase() === b);
}

/** sourceKey of the choice of an open primary language. */
export const PRIMARY_LANGUAGE_KEY = 'universal#lang';

/** Readable names of the affiliation categories. */
const CATEGORY_LABELS = { innerSphere: 'Inner Sphere', periphery: 'Periphery', clan: 'Clan' };

/** Queue XP that waits for the player to name a subskill (or Trait target). */
function queueSubskill(state, { sourceKey, moduleId = null, name, xp, hint, kind = 'skill' }) {
  state.subskillPending.push({ sourceKey, moduleId, name, xp: Number(xp) || 0, hint, kind, resolved: null });
}

/** "Natural Aptitude/Gunnery/Any" -> base "Natural Aptitude/Gunnery", hint "Any". */
function splitWildcard(key) {
  const str = String(key);
  if (!str.includes('/')) return { base: str, hint: 'Any' };
  // "Art" + "Any or Interest/Any": the slash is inside the hint, not a level.
  const i = /\bor\b/i.test(str) ? str.indexOf('/') : str.lastIndexOf('/');
  return { base: str.slice(0, i), hint: str.slice(i + 1) };
}

/** The highest level of a positive Trait that this many TP pay for in full: 0 when they don't reach its lowest. */
function attainedTP(tp, lim) {
  const whole = Math.min(lim?.max ?? Infinity, Math.floor(tp));
  if (lim?.levels) return Math.max(0, ...lim.levels.filter(l => l <= whole));
  return whole >= (lim?.level ?? 1) ? whole : 0;
}

/** Whether a flexible pick still needs a subskill or target named. */
function needsSubskill({ kind, key, subskill }) {
  if (subskill || kind === 'attribute') return false;
  return isWildcard(String(key).split('/').slice(1).join('/')) || TRAITS_NEEDING_TARGET.includes(key);
}

/** Whether any Language Skill is level 4+ (which erases Illiterate). */
function isLiterate(state) {
  return Object.entries(state.skills).some(([k, xp]) => /^language\//i.test(k) && XP.getSkillLevelFromXP(xp, XP.learnerFrom(state.traits)) >= 4);
}

/** Whether a Trait name is clearly negative (for the positive-XP strip). */
function isNegativeTrait(name) {
  return NEGATIVE_TRAIT_RE.test(String(name));
}

/** Split a Field Skill spec ("Name" or "Name/Subskill") into {name, subskill}.
 * Only the first "/" separates the root skill from its subskill. */
function parseFieldSkill(spec) {
  if (spec && typeof spec === 'object') return { name: spec.name, subskill: spec.subskill };
  const str = String(spec);
  const i = str.indexOf('/');
  return i === -1 ? { name: str.trim() } : { name: str.slice(0, i).trim(), subskill: str.slice(i + 1).trim() };
}

/** Use Foundry's randomID when present; fall back to a simple id otherwise. */
function foundryRandomId() {
  try {
    if (typeof foundry !== 'undefined' && foundry.utils?.randomID) return foundry.utils.randomID();
  } catch (_e) { /* not in Foundry */ }
  return 'id' + Math.abs(hashCounter++).toString(36) + (idSeed++).toString(36);
}
let hashCounter = 0x9e3779b1;
let idSeed = 1;
