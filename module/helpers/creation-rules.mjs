/**
 * creation-rules.mjs
 * ------------------
 * Checks a character build against the affiliations' and modules' written rules
 * (data/creation-rules.mjs). Pure functions over a CharacterBuilder state, whose
 * `rules` hold the entries of the affiliation(s) that apply (`rulesFor`).
 */
import { AFFILIATION_RULES, MODULE_RULES, VARIANT_RULES } from "../data/creation-rules.mjs";

const TP = 100; // XP per Trait Point
const list = (names, word = 'or') => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}`;
const subNames = (keys) => list(keys.map(k => k.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')));
const traitLabel = (t) => t.replace('Citizenship/', '');

/** The rules of an affiliation and one of its sub-affiliations. */
export function rulesFor(name, subKey) {
  const main = AFFILIATION_RULES[name];
  return main ? [main, main.subs?.[subKey]].filter(Boolean) : [];
}
export const moduleRule = (name, stage) => MODULE_RULES[`${Number(stage)}:${name}`] ?? {};

/** XP in a Trait or Skill; without a subskill, all of its kinds together. */
export function xpIn(state, name) {
  const sum = (pool) => Object.entries(pool ?? {}).filter(([k]) => k === name || k.startsWith(`${name}/`)).reduce((t, [, xp]) => t + xp, 0);
  return sum(state.traits) + sum(state.skills);
}
const holds = (state, trait, limitOf) => trait.includes('/')
  ? xpIn(state, trait) >= (limitOf?.(trait)?.level || 1) * TP
  : Object.entries(state.traits).filter(([k]) => k.split('/')[0] === trait).reduce((t, [, xp]) => t + xp, 0) >= (limitOf?.(trait)?.level || 1) * TP;
/** Is a limit that a Trait would lift still in force? */
const inForce = (state, rule, limitOf) => !rule.unlessTrait || !holds(state, rule.unlessTrait, limitOf);
const unless = (rule) => rule.unlessTrait ? ` without the ${traitLabel(rule.unlessTrait)} Trait` : '';

/** Why this affiliation can't take a module, or ''. */
export function moduleBan(state, name, stage, limitOf) {
  for (const r of state.rules ?? []) for (const b of r.bans ?? []) {
    const hit = b.modules?.includes(name) || (b.stages?.includes(Number(stage)) && !b.except?.includes(name));
    if (hit && inForce(state, b, limitOf)) return `not open to your affiliation${unless(b)}`;
  }
  return '';
}

/** Why this character can't take a caste or branch, or ''. */
export function variantBan(state, key, limitOf, { subKeys = [], casteGroup = '' } = {}) {
  const own = VARIANT_RULES[key];
  if (own?.subs && !own.subs.some(k => subKeys.includes(k))) return `open only to ${subNames(own.subs)}`;
  if (own?.castes && !own.castes.includes(casteGroup)) return `open only to the ${list(own.castes)} castes`;
  for (const t of own?.forbidTraits ?? []) if (xpIn(state, t)) return `not open with the ${t} Trait`;
  for (const r of state.rules ?? []) for (const v of r.variants ?? []) {
    if (v.keys.includes(key) && inForce(state, v, limitOf)) return v.unlessTrait ? `not open to your Clan${unless(v)}` : 'not trained by your Clan';
  }
  return '';
}

/** Why this affiliation can't take a Skill Field, or ''. */
export function fieldBan(state, { name, type }, limitOf) {
  for (const r of state.rules ?? []) for (const f of r.fields ?? []) {
    const hit = f.only ? type === f.type && !f.only.includes(name) : f.names.includes(name);
    if (hit && inForce(state, f, limitOf)) return `not open to your affiliation${unless(f)}`;
  }
  return '';
}

/** Is a Clan freeborn's childhood what this character has (Ghost Bear Dominion)? */
export const asFreeborn = (state, stage) => [1, 2].includes(Number(stage)) && (state.rules ?? []).some(r => r.asFreeborn);
/** Stage 4 modules this affiliation may take in place of a Stage 2 one. */
export const stage2Alternatives = (rules) => [...new Set(rules.flatMap(r => r.stage2 ?? []))];

/** What a module still asks for, as readable phrases. `taken` holds the build's module names. */
export function unmetModuleRules(state, name, stage, { limitOf = null, category = '', casteGroup = '', subKeys = [], phenotypeKey, taken = [], stage1 = '', hasTraining = true } = {}) {
  const r = moduleRule(name, stage), out = [];
  const short = (xp) => Object.entries(xp ?? {}).filter(([n, min]) => xpIn(state, n) < min);
  const want = (xp) => list(xp.map(([n, min]) => `${min} XP in ${n} (have ${xpIn(state, n)})`), 'and');
  const own = r.byCategory?.[category] ?? {};
  for (const xp of [r.xp, own.xp]) if (short(xp).length) out.push(`requires ${want(short(xp))}`);
  if (r.orXP && !hasTraining && short(r.orXP).length) out.push(`requires its Field or module, or ${want(short(r.orXP))}`);
  if (r.total) {
    const tp = r.total.names.reduce((t, n) => t + Math.trunc(xpIn(state, n) / TP), 0);
    if (tp < r.total.tp) out.push(`requires ${r.total.tp} TP in all across ${list(r.total.names, 'and')} (have ${tp})`);
  }
  if (r.anyOf && !r.anyOf.modules.some(m => taken.includes(m)) && xpIn(state, r.anyOf.trait) < TP) out.push(`requires ${list(r.anyOf.modules)}, or ${r.anyOf.trait} at 1 TP`);
  if (r.notAfter?.includes(stage1)) out.push(`not open after ${stage1}`);
  for (const t of r.needsTrait ?? []) if (!holds(state, t, limitOf)) out.push(`requires the ${traitLabel(t)} Trait`);
  if (r.subs && !r.subs.some(k => subKeys.includes(k))) out.push(`open only to ${subNames(r.subs)}`);
  if (phenotypeKey !== undefined && r.phenotypes && !r.phenotypes.includes(phenotypeKey)) out.push(`requires the ${r.phenotypes.join(' or ')} phenotype`);
  if (own.castes && !own.castes.includes(casteGroup)) out.push(`requires the ${list(own.castes)} caste`);
  if (own.modules && !own.modules.some(m => taken.includes(m))) out.push(`requires the ${list(own.modules)} module first`);
  return out;
}

/** What the build itself holds against its affiliation's rules: Traits, Fields, castes and branches (`variants`: { key, name }), phenotype, attributes. */
export function affiliationBreaches(state, { limitOf = null, derived = null, phenotypeKey, variants = [], stage1 = '', subKeys = [], casteGroup = '' } = {}) {
  const out = [];
  for (const r of state.rules ?? []) {
    for (const t of r.traits ?? []) if (inForce(state, t, limitOf)) {
      for (const n of t.names) if (xpIn(state, n) > 0) out.push(`the ${n} Trait isn't open to your affiliation${unless(t)}`);
    }
    if (phenotypeKey && r.phenotypes?.includes(phenotypeKey)) out.push(`the ${phenotypeKey} phenotype isn't open to your affiliation`);
    for (const [k, min] of Object.entries(r.attributes ?? {})) {
      const have = derived?.attributes[k]?.total ?? 0;
      if (have < min) out.push(`${k.toUpperCase()} must be at least ${min} (have ${have})`);
    }
    if (r.rankWithinTitle && Math.trunc(xpIn(state, 'Rank') / TP) > Math.trunc(xpIn(state, 'Title') / TP)) out.push("the Rank Trait can't be higher than the Title Trait");
    const need = r.needsStage1;
    if (need && stage1 && stage1 !== need.module && inForce(state, need, limitOf) && (!need.withFieldType || state.fields.some(f => f.type === need.withFieldType))) {
      out.push(`must take the ${need.module} module in Stage 1${need.withFieldType ? ' to become a warrior' : unless(need)}`);
    }
  }
  for (const f of state.fields ?? []) {
    const why = fieldBan(state, f, limitOf);
    if (why) out.push(`the ${f.name} Field is ${why}`);
  }
  for (const { key, name } of variants) {
    const why = variantBan(state, key, limitOf, { subKeys, casteGroup });
    if (why) out.push(`${name} is ${why}`);
    for (const [k, min] of Object.entries(VARIANT_RULES[key]?.attributes ?? {})) {
      const have = derived?.attributes[k]?.total ?? 0;
      if (have < min) out.push(`${name} requires ${k.toUpperCase()} ${min} (have ${have})`);
    }
  }
  return out;
}

/** Add the Trait XP that a Trait brings along for this affiliation; each effect once. Notes what was added in `state.ruleEffects`. */
export function applyRuleEffects(state) {
  state.ruleEffects ??= [];
  for (const r of state.rules ?? []) for (const e of r.effects ?? []) {
    if (state.ruleEffects.some(x => x.effect === e)) continue;
    const held = Object.entries(state.traits).find(([k, xp]) => e.trait.test(k) && (e.max === undefined ? xp !== 0 : xp <= e.max));
    if (!held) continue;
    if (e.erase) delete state.traits[e.erase];
    for (const [k, xp] of Object.entries(e.traits)) state.traits[k] = (state.traits[k] || 0) + xp;
    state.ruleEffects.push({ effect: e, text: `${held[0]}: ${Object.entries(e.traits).map(([k, xp]) => `${k} ${xp}`).join(', ')}${e.erase ? `, ${e.erase} lost` : ''}` });
  }
  return state;
}
