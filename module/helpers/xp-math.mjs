/**
 * xp-math.mjs
 * -----------
 * Pure A Time of War XP / progression math with NO Foundry dependency, so it can
 * be shared by the Actor document, the sheets, and the character-creation engine
 * — and unit-tested in isolation. MechFoundryActor re-exposes these as static
 * members for its historical call sites; do not fork these tables elsewhere.
 */

/** Cumulative XP thresholds for skill levels 0-10 (ATOW p.60). */
export const SKILL_XP_COSTS = [20, 30, 50, 80, 120, 170, 230, 300, 380, 470, 570];
/** The same with the Fast Learner Trait (20% less) or Slow Learner (20% more). */
const LEARNER_COSTS = { fast: SKILL_XP_COSTS.map(x => Math.round(x * 0.8)), slow: SKILL_XP_COSTS.map(x => Math.round(x * 1.2)) };
/** What the skill levels 0-10 cost: `learner` is 'fast', 'slow' or ''. */
export const skillXPCosts = (learner = '') => LEARNER_COSTS[learner] ?? SKILL_XP_COSTS;

/** How a character learns, by its Traits' XP ({ name: xp }): both Traits take 3 TP, and cancel each other. */
export function learnerFrom(traits = {}) {
  const has = (name, sign) => Object.entries(traits).some(([k, xp]) => k.split('/')[0].trim().toLowerCase() === name && sign * (Number(xp) || 0) >= 3 * TRAIT_XP_PER_TP);
  const fast = has('fast learner', 1), slow = has('slow learner', -1);
  return fast === slow ? '' : fast ? 'fast' : 'slow';
}
/** The same for an actor. A Trait dropped on the sheet without XP counts as held; one still being paid for doesn't. */
export function learnerOf(actor) {
  const list = actor?.items?.filter?.(i => i.type === 'trait' && /^(fast|slow) learner/i.test(i.name)) ?? [];
  return learnerFrom(Object.fromEntries(list.map(i => [i.name, Number(i.system?.xp) || (/^slow/i.test(i.name) ? -300 : 300)])));
}

/** XP cost per attribute point; attribute scores are linear (ATOW p.60). */
export const ATTRIBUTE_XP_PER_POINT = 100;

/** XP cost per Trait Point; traits are linear too — "Each TP costs 100 XP" (ATOW p.66). */
export const TRAIT_XP_PER_TP = 100;

/** Trait Points from accumulated trait XP (may be fractional mid-build). */
export function getTraitTP(xp) {
  return (Number(xp) || 0) / TRAIT_XP_PER_TP;
}

/** XP required for a given Trait Point total. */
export function getTraitXPForTP(tp) {
  return (Number(tp) || 0) * TRAIT_XP_PER_TP;
}

/**
 * Link Attribute Modifier from an attribute total (ATOW Link Modifier table).
 * @param {number} value
 * @returns {number}
 */
export function getLinkModifier(value) {
  const v = Number(value) || 0;
  if (v <= 0) return -4;
  if (v === 1) return -2;
  if (v <= 3) return -1;
  if (v <= 6) return 0;
  if (v <= 9) return 1;
  if (v === 10) return 2;
  return Math.min(5, Math.floor(v / 3));
}

/**
 * Skill level (0-10) from accumulated XP; -1 = untrained (below level 0).
 * @param {number} xp
 * @param {string} [learner]  'fast', 'slow' or '' (learnerOf)
 * @returns {number}
 */
export function getSkillLevelFromXP(xp, learner = '') {
  const x = Number(xp) || 0, costs = skillXPCosts(learner);
  for (let i = costs.length - 1; i >= 0; i--) {
    if (x >= costs[i]) return i;
  }
  return -1;
}

/**
 * Total XP needed to reach the next skill level from the current one.
 * @param {number} currentLevel
 * @returns {number}
 */
export function getSkillNextCost(currentLevel, learner = '') {
  const lvl = Number(currentLevel);
  if (!Number.isFinite(lvl) || lvl >= 10) return 0;
  return skillXPCosts(learner)[lvl + 1] ?? 0;
}

/** Cumulative XP required for a given attribute score. */
export function getAttributeXPCost(score) {
  const s = Math.max(0, Number(score) || 0);
  return s * ATTRIBUTE_XP_PER_POINT;
}

/** Attribute score derived from accumulated XP (0 below one full point). */
export function getAttributeScoreFromXP(xp) {
  const x = Number(xp) || 0;
  if (x < ATTRIBUTE_XP_PER_POINT) return 0;
  return Math.floor(x / ATTRIBUTE_XP_PER_POINT);
}

/**
 * XP to raise an attribute one point from its current score.
 * @param {number} currentScore
 * @param {number} [max=Infinity]  Optional phenotype cap; 0 when at/over cap.
 * @returns {number}
 */
export function getAttributeNextCost(currentScore, max = Infinity) {
  const s = Math.max(0, Number(currentScore) || 0);
  if (s >= max) return 0;
  return ATTRIBUTE_XP_PER_POINT;
}
