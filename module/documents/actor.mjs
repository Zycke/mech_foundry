import { faultEffects } from "../helpers/tw-faults.mjs";
import { isAero } from "../helpers/tw-aero.mjs";
import { OpposedRollHelper } from '../helpers/opposed-rolls.mjs';
import { SocketHandler, SOCKET_EVENTS } from '../helpers/socket-handler.mjs';
import { DiceMechanics, postRoll } from '../helpers/dice-mechanics.mjs';
import { ItemEffectsHelper } from '../helpers/effects-helper.mjs';
import { AOEHelper } from '../helpers/aoe-helper.mjs';
import { AnimationHelper } from '../helpers/animation-helper.mjs';
import * as XP from '../helpers/xp-math.mjs';
import { baTroopers } from '../helpers/tw-infantry.mjs';
import { writePatient } from '../helpers/gm-relay.mjs';
import { ATTRIBUTE_KEYS } from '../helpers/character-builder.mjs';
import { BARRIERS, LIGHT, barrierOf, hasGuidance, lightMod, misfires, throughBarrier } from '../helpers/personal-shots.mjs';

/**
 * Up to 0.10.146 a ship's sheet saved armor and Structural Integrity as a list of two (one field on each of two tabs). The larger number of the list is the one typed in; where none
 * is left, what was there is lost and the location counts as whole. The next save of the sheet stores it as a number again.
 */
export function mendArmor(system) {
  for (const slot of [...Object.values(system.armor ?? {}), system.structuralIntegrity, system.kfDrive, system.sail]) {
    if (!slot || !Array.isArray(slot.value)) continue;
    const typed = slot.value.map(Number).filter(n => n > 0);
    slot.value = typed.length ? Math.max(...typed) : Number(slot.max) || 0;
  }
}

/**
 * Extend the base Actor document for Mech Foundry system
 * Based on A Time of War mechanics
 * @extends {Actor}
 */
export class MechFoundryActor extends Actor {

  /** @override */
  prepareData() {
    super.prepareData();
  }

  /** @override */
  prepareBaseData() {
    if (this.type === 'naval_ship') mendArmor(this.system);
    // Every character / NPC has all eight attributes, whatever its stored data
    // holds: actors made before template.json nested them under `attributes`
    // have none, and derived data and rolls read them unconditionally.
    if (["character", "npc"].includes(this.type)) {
      const attributes = this.system.attributes ??= {};
      for (const key of ATTRIBUTE_KEYS) {
        attributes[key] = { value: 5, xp: 0, modifier: 0, ...(attributes[key] ?? {}) };
      }
    }
  }

  /** @override */
  prepareDerivedData() {
    const actorData = this;
    const systemData = actorData.system;

    // Combat units (mech / ground vehicle / aerospace fighter): derive the
    // Total Armor / Total Structure sums used by the token bars and MTOE status.
    if (["mech", "protomech", "ground_vehicle", "aerospace_fighter", "small_craft"].includes(this.type)) {
      this._prepareUnitDerived(systemData);
      if (isAero(this)) { const f = faultEffects(this); systemData.derived = { ...(systemData.derived ?? {}), faultThrust: f.thrust + f.mp + (Number(systemData.crits?.engine) || 0) * (this.type === 'small_craft' ? 1 : 2) }; }
      return;
    }
    // Battle armor: live troopers for the token bar.
    if (this.type === "battle_armor") {
      const troopers = baTroopers(this);
      systemData.derived = { troopers: { value: troopers.filter(t => t.alive).length, max: troopers.length } };
      return;
    }

    // Skip character-specific calculations for non-character actor types
    if (!["character", "npc"].includes(this.type)) return;

    // Calculate total attribute scores (base + modifier, capped at 9)
    this._calculateAttributeTotals(systemData);

    // Apply active effect modifiers to attributes
    this._applyActiveEffectModifiers(systemData, 'attribute');

    // Apply item effect modifiers to attributes
    this._applyItemEffectModifiers(systemData, 'attribute');

    // Calculate Link Attribute Modifiers for all attributes
    this._calculateLinkModifiers(systemData);

    // Calculate derived values
    this._calculateDerivedStats(systemData);

    // Apply active effect modifiers to movement
    this._applyActiveEffectModifiers(systemData, 'movement');

    // Apply item effect modifiers to movement
    this._applyItemEffectModifiers(systemData, 'movement');

    // Calculate total XP (available + spent)
    if (systemData.xp) {
      systemData.xp.total = (systemData.xp.value || 0) + (systemData.xp.spent || 0);
    }

    // Store active skill modifiers for use in rolls
    systemData.activeSkillModifiers = this._getActiveSkillModifiers();

    // Store vision effects from equipped items
    systemData.visionEffects = ItemEffectsHelper.getVisionEffects(this);
  }

  /**
   * Derive combat-unit totals: Total Armor and Total Structure as {value, max}.
   * These back the two token bars and the MTOE damage-status roll-up. Sums every
   * {value, max} sub-object (per-location armor/structure) or, for a single pool
   * (e.g. a vehicle's structure), uses that pool directly.
   * @param {Object} systemData
   */
  _prepareUnitDerived(systemData) {
    systemData.derived = systemData.derived || {};
    const sum = (obj) => {
      if (!obj || typeof obj !== "object") return { value: 0, max: 0 };
      // Single {value, max} pool with no nested bar objects.
      const hasNested = Object.values(obj).some(v => v && typeof v === "object");
      if (!hasNested && Number.isFinite(Number(obj.max))) {
        return { value: Number(obj.value) || 0, max: Number(obj.max) || 0 };
      }
      let value = 0, max = 0;
      for (const key in obj) {
        const loc = obj[key];
        if (loc && typeof loc === "object" && Number.isFinite(Number(loc.max))) {
          value += Number(loc.value) || 0;
          max += Number(loc.max) || 0;
        }
      }
      return { value, max };
    };
    systemData.derived.armorTotal = sum(systemData.armor);
    // Aerospace fighters track Structural Integrity in place of an internal
    // structure pool; use it for the second (structure) token bar.
    const structSource = ["aerospace_fighter", "small_craft"].includes(this.type)
      ? systemData.structuralIntegrity
      : systemData.structure;
    systemData.derived.structureTotal = sum(structSource);
  }

  /**
   * On creation, give combat units token bars that track their derived Total
   * Armor / Total Structure instead of the character-oriented system defaults.
   * @override
   */
  async _preCreate(data, options, user) {
    const allowed = await super._preCreate(data, options, user);
    if (allowed === false) return false;
    const hasBars = foundry.utils.getProperty(data, "prototypeToken.bar1.attribute")
      || foundry.utils.getProperty(data, "prototypeToken.bar2.attribute");
    if (["mech", "protomech", "ground_vehicle", "aerospace_fighter", "small_craft"].includes(this.type) && !hasBars) {
      this.updateSource({
        "prototypeToken.bar1.attribute": "derived.armorTotal",
        "prototypeToken.bar2.attribute": "derived.structureTotal",
        "prototypeToken.displayBars": CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER
      });
    }
    // A player character's token is the character: damage on either shows on both.
    if (this.type === "character" && foundry.utils.getProperty(data, "prototypeToken.actorLink") === undefined) {
      this.updateSource({ "prototypeToken.actorLink": true });
    }
    // Infantry: one bar of active troopers.
    if (["battle_armor", "infantry"].includes(this.type) && !hasBars) {
      this.updateSource({
        "prototypeToken.bar1.attribute": this.type === "infantry" ? "troopers" : "derived.troopers",
        "prototypeToken.displayBars": CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER
      });
    }
  }

  /**
   * Calculate total attribute scores (base value + modifier, capped at 9)
   * @param {Object} systemData
   */
  _calculateAttributeTotals(systemData) {
    for (const attr of Object.values(systemData.attributes || {})) {
      const baseValue = attr.value || 0;
      const modifier = attr.modifier || 0;
      // Total is base + modifier. A Time of War attributes normally run 1-8,
      // reach 10 for exceptional humans, and can exceed 10 via advancement, so
      // no artificial ceiling is applied (the old cap of 9 made the +2 link
      // modifier at 10 unreachable).
      attr.total = baseValue + modifier;
    }
  }

  /**
   * Calculate Link Attribute Modifiers based on A Time of War rules.
   * Uses the total score (base + modifier).
   * @param {Object} systemData
   */
  _calculateLinkModifiers(systemData) {
    for (const attr of Object.values(systemData.attributes || {})) {
      attr.linkMod = MechFoundryActor.getLinkModifier(attr.total);
    }
  }

  /**
   * A Time of War Attribute Link Modifier table (Action Check Modifiers, p.41):
   *   0 -> -4, 1 -> -2, 2-3 -> -1, 4-6 -> +0, 7-9 -> +1, 10 -> +2,
   *   11+ -> floor(score / 3), capped at +5.
   * @param {number} value The (total) attribute score
   * @returns {number} The link modifier
   */
  /**
   * A Time of War XP / progression math is defined once in helpers/xp-math.mjs
   * (dependency-free so the character-creation engine can share and unit-test
   * it). These statics re-expose that module so the document's many call sites
   * (rolls, sheet, effects) keep using MechFoundryActor.* unchanged.
   */
  static SKILL_XP_COSTS = XP.SKILL_XP_COSTS;
  static ATTRIBUTE_XP_PER_POINT = XP.ATTRIBUTE_XP_PER_POINT;
  static TRAIT_XP_PER_TP = XP.TRAIT_XP_PER_TP;

  static getLinkModifier(value) { return XP.getLinkModifier(value); }
  static getSkillLevelFromXP(xp, learner = '') { return XP.getSkillLevelFromXP(xp, learner); }
  static getTraitTP(xp) { return XP.getTraitTP(xp); }
  static getTraitXPForTP(tp) { return XP.getTraitXPForTP(tp); }
  static getAttributeXPCost(score) { return XP.getAttributeXPCost(score); }
  static getAttributeScoreFromXP(xp) { return XP.getAttributeScoreFromXP(xp); }
  static getAttributeNextCost(currentScore, max = Infinity) {
    return XP.getAttributeNextCost(currentScore, max);
  }

  /**
   * Calculate derived statistics
   * Uses total attribute scores (base + modifier, capped at 9)
   * @param {Object} systemData
   */
  _calculateDerivedStats(systemData) {
    // Use total (base + modifier) for derived stats
    const str = systemData.attributes.str?.total ?? 5;
    const bod = systemData.attributes.bod?.total ?? 5;
    const rfl = systemData.attributes.rfl?.total ?? 5;
    const wil = systemData.attributes.wil?.total ?? 5;

    // Calculate wound effects FIRST before other derived stats
    const woundEffects = this._calculateWoundEffects(systemData);
    systemData.woundEffects = woundEffects;

    // Apply wound attribute modifiers to linkMod
    if (woundEffects.attributeModifiers) {
      for (const [attr, penalty] of Object.entries(woundEffects.attributeModifiers)) {
        if (systemData.attributes[attr]) {
          systemData.attributes[attr].woundMod = penalty;
          systemData.attributes[attr].linkMod += penalty;
        }
      }
    }

    // Base Damage Capacity = BOD x 2
    const baseDamageCapacity = bod * 2;
    // Base Fatigue Capacity = WIL x 2
    const baseFatigueCapacity = wil * 2;

    // Apply wound capacity penalties
    systemData.lockedDamage = woundEffects.lockedDamage;
    systemData.lockedFatigue = woundEffects.lockedFatigue;
    systemData.damageCapacity = Math.max(0, baseDamageCapacity - woundEffects.lockedDamage);
    systemData.fatigueCapacity = Math.max(0, baseFatigueCapacity - woundEffects.lockedFatigue);
    systemData.baseDamageCapacity = baseDamageCapacity;
    systemData.baseFatigueCapacity = baseFatigueCapacity;

    // Set damage.max for token bar compatibility
    if (systemData.damage) systemData.damage.max = systemData.damageCapacity;
    // Set fatigue.max for token bar compatibility
    if (systemData.fatigue) systemData.fatigue.max = systemData.fatigueCapacity;

    // Check for death (effective max standard damage <= 0)
    if (systemData.damageCapacity <= 0) {
      systemData.dead = true;
    }

    // Check for coma (effective max fatigue <= 0)
    if (systemData.fatigueCapacity <= 0) {
      systemData.coma = true;
      systemData.unconscious = true;
    }

    // Calculate carried weight for encumbrance
    const carriedWeight = this._calculateCarriedWeight();
    const encumbrance = this._calculateEncumbrance(str, carriedWeight);
    systemData.encumbrance = encumbrance;

    // Movement rates (meters per turn) - base values
    systemData.movement = systemData.movement || {};

    // Walk = STR + RFL
    let baseWalk = str + rfl;

    // Run/Evade = 10 + STR + RFL (+ Running Skill if applicable)
    const runningSkill = this._getSkillLevel("running") || 0;
    let baseRun = 10 + str + rfl + runningSkill;

    // Sprint = Run x 2
    let baseSprint = baseRun * 2;

    // Climb = based on Climbing skill, default is Walk/4
    const climbingSkill = this._getSkillLevel("climbing") || 0;
    let baseClimb = Math.floor(baseWalk / 4) + climbingSkill;

    // Crawl = Walk / 4
    let baseCrawl = Math.floor(baseWalk / 4);

    // Swim = based on Swimming skill, default is Walk/4
    const swimmingSkill = this._getSkillLevel("swimming") || 0;
    let baseSwim = Math.floor(baseWalk / 4) + swimmingSkill;

    // Apply encumbrance penalties
    if (encumbrance.level === 'overloaded') {
      // Overloaded: All movement = 1 (crawl only)
      systemData.movement.walk = 1;
      systemData.movement.run = 1;
      systemData.movement.sprint = 1;
      systemData.movement.climb = 1;
      systemData.movement.crawl = 1;
      systemData.movement.swim = 1;
    } else if (encumbrance.level === 'veryEncumbered') {
      // Very Encumbered: Divide by 3
      systemData.movement.walk = Math.floor(baseWalk / 3);
      systemData.movement.run = Math.floor(baseRun / 3);
      systemData.movement.sprint = Math.floor(baseSprint / 3);
      systemData.movement.climb = Math.floor(baseClimb / 3);
      systemData.movement.crawl = Math.floor(baseCrawl / 3);
      systemData.movement.swim = Math.floor(baseSwim / 3);
    } else if (encumbrance.level === 'encumbered') {
      // Encumbered: Divide by 2
      systemData.movement.walk = Math.floor(baseWalk / 2);
      systemData.movement.run = Math.floor(baseRun / 2);
      systemData.movement.sprint = Math.floor(baseSprint / 2);
      systemData.movement.climb = Math.floor(baseClimb / 2);
      systemData.movement.crawl = Math.floor(baseCrawl / 2);
      systemData.movement.swim = Math.floor(baseSwim / 2);
    } else {
      // Unencumbered: No penalty
      systemData.movement.walk = baseWalk;
      systemData.movement.run = baseRun;
      systemData.movement.sprint = baseSprint;
      systemData.movement.climb = baseClimb;
      systemData.movement.crawl = baseCrawl;
      systemData.movement.swim = baseSwim;
    }

    // Apply wound movement penalty (Severe Strain: -50%)
    if (woundEffects.movementMultiplier < 1) {
      systemData.movement.walk = Math.floor(systemData.movement.walk * woundEffects.movementMultiplier);
      systemData.movement.run = Math.floor(systemData.movement.run * woundEffects.movementMultiplier);
      systemData.movement.sprint = Math.floor(systemData.movement.sprint * woundEffects.movementMultiplier);
      systemData.movement.climb = Math.floor(systemData.movement.climb * woundEffects.movementMultiplier);
      systemData.movement.crawl = Math.max(1, Math.floor(systemData.movement.crawl * woundEffects.movementMultiplier));
      systemData.movement.swim = Math.floor(systemData.movement.swim * woundEffects.movementMultiplier);
    }

    // Calculate Injury Modifier (-1 per 25% of damage capacity) - use effective capacity
    const effectiveCapacity = systemData.damageCapacity > 0 ? systemData.damageCapacity : 1;
    const damagePercent = (systemData.damage?.value || 0) / effectiveCapacity;
    systemData.injuryModifier = -Math.floor(damagePercent * 4);
    if (systemData.injuryModifier > 0) systemData.injuryModifier = 0;

    // Calculate Fatigue Modifier (-(Fatigue - WIL), minimum 0)
    const fatigueDiff = (systemData.fatigue?.value || 0) - wil;
    systemData.fatigueModifier = fatigueDiff > 0 ? -fatigueDiff : 0;

    // Calculate Critical Injury threshold (>75% of effective damage capacity)
    const criticalThreshold = Math.ceil(systemData.damageCapacity * 0.75);
    systemData.criticalThreshold = criticalThreshold;

    // Dying while damage exceeds effective capacity, until stabilized
    if (!systemData.stabilized && systemData.damageCapacity > 0 && (systemData.damage?.value || 0) > systemData.damageCapacity) {
      systemData.dying = true;
    }

    // Current Edge (total - burned)
    if (systemData.attributes.edg) {
      systemData.attributes.edg.current =
        systemData.attributes.edg.total - (systemData.attributes.edg.burned || 0);
    }
  }

  /**
   * Calculate wound effects from all active wounds
   * @param {Object} systemData
   * @returns {Object} Wound effects summary
   */
  _calculateWoundEffects(systemData) {
    const wounds = systemData.wounds || [];
    const effects = {
      lockedDamage: 0,
      lockedFatigue: 0,
      attributeModifiers: {},
      movementMultiplier: 1,
      woundCount: wounds.length
    };

    // Wound type definitions
    const woundTypes = {
      dazed: { capacityPenalty: 1 },
      concussion: { capacityPenalty: 1, attributePenalties: { int: -2, wil: -2 } },
      hemorrhage: { capacityPenalty: 1 },
      traumaticImpact: { capacityPenalty: 1 },
      nerveDamage: { capacityPenalty: 1, attributePenalties: { dex: -2, rfl: -2 } },
      severeStrain: { capacityPenalty: 1, movementPenalty: 0.5 },
      severelyWounded: { capacityPenalty: 3 }
    };

    for (const wound of wounds) {
      const woundDef = woundTypes[wound.type];
      if (!woundDef) continue;

      // Apply capacity penalties
      effects.lockedDamage += woundDef.capacityPenalty || 0;
      effects.lockedFatigue += woundDef.capacityPenalty || 0;

      // Apply attribute penalties (don't stack - just use highest penalty per attribute)
      if (woundDef.attributePenalties) {
        for (const [attr, penalty] of Object.entries(woundDef.attributePenalties)) {
          if (!effects.attributeModifiers[attr] || penalty < effects.attributeModifiers[attr]) {
            effects.attributeModifiers[attr] = penalty;
          }
        }
      }

      // Apply movement penalty (multiplicative)
      if (woundDef.movementPenalty) {
        effects.movementMultiplier *= woundDef.movementPenalty;
      }
    }

    return effects;
  }

  /**
   * Calculate total carried weight from all items
   * @returns {number} Total weight in kg
   */
  _calculateCarriedWeight() {
    let totalWeight = 0;

    for (const item of this.items) {
      // Skip items that are stored (not carried or equipped)
      const status = item.system.carryStatus || 'carried';
      if (status === 'stored') continue;

      // Skip vehicles - they carry you, not the other way around
      if (item.type === 'vehicle') continue;

      // Field gear is listed with the mass of one and a quantity.
      const count = item.type === 'supplies' ? Number(item.system.quantity ?? 1) || 0 : 1;
      totalWeight += (parseFloat(item.system.mass) || 0) * count;
    }

    return totalWeight;
  }

  /**
   * Calculate encumbrance level based on STR and carried weight
   * @param {number} str Character's STR score
   * @param {number} weight Total carried weight in kg
   * @returns {Object} Encumbrance data
   */
  _calculateEncumbrance(str, weight) {
    // Encumbrance thresholds based on STR
    const thresholds = {
      0: { encumbered: 0.1, veryEncumbered: 0.5, overloaded: 1 },
      1: { encumbered: 5, veryEncumbered: 10, overloaded: 15 },
      2: { encumbered: 10, veryEncumbered: 20, overloaded: 25 },
      3: { encumbered: 15, veryEncumbered: 30, overloaded: 50 },
      4: { encumbered: 20, veryEncumbered: 40, overloaded: 75 },
      5: { encumbered: 30, veryEncumbered: 60, overloaded: 100 },
      6: { encumbered: 40, veryEncumbered: 80, overloaded: 125 },
      7: { encumbered: 55, veryEncumbered: 110, overloaded: 150 },
      8: { encumbered: 70, veryEncumbered: 140, overloaded: 200 },
      9: { encumbered: 85, veryEncumbered: 170, overloaded: 250 },
      10: { encumbered: 100, veryEncumbered: 200, overloaded: 300 }
    };

    let limits;
    if (str <= 10) {
      limits = thresholds[str] || thresholds[5];
    } else {
      // STR 11+: (STR x 15)kg, (STR x 30)kg, (STR x 45)kg
      limits = {
        encumbered: str * 15,
        veryEncumbered: str * 30,
        overloaded: str * 45
      };
    }

    // Determine encumbrance level
    let level = 'unencumbered';
    let effects = '';

    if (weight >= limits.overloaded) {
      level = 'overloaded';
      effects = 'Movement = 1 (crawl only)';
    } else if (weight >= limits.veryEncumbered) {
      level = 'veryEncumbered';
      effects = 'Movement ÷3, +1 fatigue/turn';
    } else if (weight >= limits.encumbered) {
      level = 'encumbered';
      effects = 'Movement ÷2, +1 fatigue if sprint/melee';
    }

    return {
      level,
      label: level === 'veryEncumbered' ? 'Very Encumbered' :
             level === 'unencumbered' ? 'Unencumbered' :
             level.charAt(0).toUpperCase() + level.slice(1),
      effects,
      limits,
      carriedWeight: weight
    };
  }

  /**
   * Apply active effect modifiers to system data
   * @param {Object} systemData The actor's system data
   * @param {string} targetType The type of modifier to apply ('attribute', 'movement', or 'skill')
   */
  _applyActiveEffectModifiers(systemData, targetType) {
    // Get all active persistent effects
    const activeEffects = this.items.filter(i =>
      i.type === 'activeEffect' &&
      i.system.active &&
      i.system.effectType === 'persistent'
    );

    // Collect modifiers by target, separating additive and multiplicative
    const modifiersByTarget = {};

    for (const effect of activeEffects) {
      // Ensure persistentModifiers is an array (may be {} from old data)
      const modifiers = Array.isArray(effect.system.persistentModifiers)
        ? effect.system.persistentModifiers
        : [];
      for (const mod of modifiers) {
        if (mod.targetType !== targetType) continue;

        const target = mod.target;
        const value = mod.value || 0;
        const operation = mod.operation || 'add';

        if (!modifiersByTarget[target]) {
          modifiersByTarget[target] = { additive: [], multiplicative: [] };
        }

        if (operation === 'multiply') {
          modifiersByTarget[target].multiplicative.push(value);
        } else {
          modifiersByTarget[target].additive.push(value);
        }
      }
    }

    // Apply modifiers: additive first, then multiplicative
    for (const [target, mods] of Object.entries(modifiersByTarget)) {
      if (targetType === 'attribute' && systemData.attributes[target]) {
        // Apply additive modifiers first
        let totalAdditive = mods.additive.reduce((sum, v) => sum + v, 0);
        systemData.attributes[target].total += totalAdditive;

        // Track effect modifier separately for display
        if (!systemData.attributes[target].effectMod) {
          systemData.attributes[target].effectMod = 0;
        }
        systemData.attributes[target].effectMod += totalAdditive;

        // Apply multiplicative modifiers (multiply sequentially)
        for (const multiplier of mods.multiplicative) {
          systemData.attributes[target].total *= multiplier;
        }

        // Round to integer
        systemData.attributes[target].total = Math.round(systemData.attributes[target].total);

      } else if (targetType === 'movement' && systemData.movement && systemData.movement[target] !== undefined) {
        // Apply additive modifiers first
        let totalAdditive = mods.additive.reduce((sum, v) => sum + v, 0);
        systemData.movement[target] += totalAdditive;

        // Apply multiplicative modifiers (multiply sequentially)
        for (const multiplier of mods.multiplicative) {
          systemData.movement[target] *= multiplier;
        }

        // Round to integer and ensure movement doesn't go below 0
        systemData.movement[target] = Math.max(0, Math.round(systemData.movement[target]));
      }
    }
  }

  /**
   * Apply modifiers from equipped item effects
   * @param {Object} systemData The actor's system data
   * @param {string} targetType The type of target to apply modifiers to ('attribute' or 'movement')
   */
  _applyItemEffectModifiers(systemData, targetType) {
    if (targetType === 'attribute') {
      const attrModifiers = ItemEffectsHelper.getAttributeModifiers(this);
      for (const [attr, modData] of Object.entries(attrModifiers)) {
        if (systemData.attributes[attr]) {
          systemData.attributes[attr].total += modData.additive;
          // Track item effect modifier separately for display
          if (!systemData.attributes[attr].itemEffectMod) {
            systemData.attributes[attr].itemEffectMod = 0;
          }
          systemData.attributes[attr].itemEffectMod += modData.additive;
        }
      }
    } else if (targetType === 'movement') {
      const moveModifiers = ItemEffectsHelper.getMovementModifiers(this);
      for (const [moveType, modData] of Object.entries(moveModifiers)) {
        if (systemData.movement && systemData.movement[moveType] !== undefined) {
          systemData.movement[moveType] += modData.additive;
          systemData.movement[moveType] = Math.max(0, Math.round(systemData.movement[moveType]));
        }
      }
    }
  }

  /**
   * Get active skill modifiers from persistent effects
   * @returns {Object} Map of skill name to modifier object with additive and multiplicative arrays
   */
  _getActiveSkillModifiers() {
    const skillModifiers = {};

    // Get all active persistent effects
    const activeEffects = this.items.filter(i =>
      i.type === 'activeEffect' &&
      i.system.active &&
      i.system.effectType === 'persistent'
    );

    for (const effect of activeEffects) {
      // Ensure persistentModifiers is an array (may be {} from old data)
      const modifiers = Array.isArray(effect.system.persistentModifiers)
        ? effect.system.persistentModifiers
        : [];
      for (const mod of modifiers) {
        if (mod.targetType !== 'skill') continue;

        const skillName = mod.target.toLowerCase();
        const value = mod.value || 0;
        const operation = mod.operation || 'add';

        if (!skillModifiers[skillName]) {
          skillModifiers[skillName] = { additive: 0, multiplicative: [] };
        }

        if (operation === 'multiply') {
          skillModifiers[skillName].multiplicative.push(value);
        } else {
          skillModifiers[skillName].additive += value;
        }
      }
    }

    return skillModifiers;
  }

  /**
   * Get a skill level by name/id
   * @param {string} skillName
   * @returns {number|null}
   */
  _getSkillLevel(skillName) {
    const skill = this.items.find(i =>
      i.type === 'skill' &&
      i.name.toLowerCase().includes(skillName.toLowerCase())
    );
    if (!skill) return null;
    // XP is the single source of truth for skill level (was reading the stale
    // system.level field, which diverged from the XP-derived level used in rolls).
    const level = MechFoundryActor.getSkillLevelFromXP(skill.system.xp, XP.learnerOf(this));
    return level >= 0 ? level : null;
  }

  /**
   * Get equipped armor by location
   * @param {string} location Optional location filter (uses coverage system)
   * @returns {Array} Array of equipped armor items
   */
  getEquippedArmor(location = null) {
    let armor = this.items.filter(i => i.type === 'armor' && i.isEquipped);
    if (location) {
      armor = armor.filter(a => a.coversLocation(location));
    }
    return armor;
  }

  /**
   * Get highest BAR value from equipped armor for a damage type
   * Uses current BAR values (after armor damage reduction)
   * @param {string} damageType 'm', 'b', 'e', or 'x'
   * @param {string} location Optional location filter
   * @returns {number}
   */
  getBAR(damageType = 'm', location = null) {
    const armor = this.getEquippedArmor(location);
    return armor.reduce((max, a) => {
      // Use current BAR (after damage reduction) instead of base BAR
      const currentBAR = a.getCurrentBAR();
      const bar = currentBAR[damageType] || 0;
      return Math.max(max, bar);
    }, 0);
  }

  /**
   * Apply damage to all equipped armor covering a specific location
   * @param {number} amount Amount of damage to apply
   * @param {string} location The hit location
   * @returns {Array} Array of damaged armor items with info
   */
  async applyArmorDamageAtLocation(amount, location) {
    const armor = this.getEquippedArmor(location);
    const damagedArmor = [];

    for (const armorItem of armor) {
      const previousDamage = armorItem.system.armorDamage || 0;
      await armorItem.applyArmorDamage(amount);
      damagedArmor.push({
        name: armorItem.name,
        damageApplied: amount,
        previousDamage: previousDamage,
        newDamage: previousDamage + amount
      });
    }

    return damagedArmor;
  }

  /**
   * Roll a skill check for this actor (A Time of War 2d6 system)
   * @param {string} skillId The ID of the skill item to roll
   * @param {object} options Additional options for the roll
   */
  async rollSkill(skillId, options = {}) {
    const skill = this.items.get(skillId);
    if (!skill || skill.type !== 'skill') return;

    const skillData = skill.system;
    const targetNumber = skillData.targetNumber || 7;

    const { level: skillLevel, linkMod, effectMod } = this.getSkillModifiers(skill);
    const injuryMod = this.system.injuryModifier || 0;
    const fatigueMod = this.system.fatigueModifier || 0;
    const inputMod = options.modifier || 0;

    // Calculate total modifier
    const totalMod = skillLevel + linkMod + injuryMod + fatigueMod + inputMod + effectMod;

    const rollFormula = `2d6 + ${totalMod}`;
    const roll = new Roll(rollFormula);
    await roll.evaluate();

    // Extract raw dice results for display
    const diceResults = roll.dice[0].results.map(r => r.result);

    // Check for special roll mechanics (Fumble, Stunning Success, Miraculous Feat)
    const specialRoll = await DiceMechanics.evaluateSpecialRoll(diceResults);
    const successInfo = DiceMechanics.determineSuccess(roll.total, targetNumber, specialRoll);

    const success = successInfo.success;
    const marginOfSuccess = successInfo.mos;
    const finalTotal = successInfo.finalTotal;

    // Create chat message
    const messageContent = await foundry.applications.handlebars.renderTemplate(
      "systems/mech-foundry/templates/chat/skill-roll.hbs",
      {
        skillName: skill.name,
        total: finalTotal,
        rawTotal: roll.total,
        targetNumber: targetNumber,
        success: success,
        marginOfSuccess: marginOfSuccess,
        diceResults: diceResults,
        // Broken down modifiers for display
        skillMod: skillLevel + linkMod,
        inputMod: inputMod,
        injuryMod: injuryMod,
        fatigueMod: fatigueMod,
        effectMod,
        // Special roll info
        specialRoll: specialRoll
      }
    );

    const messageData = {
      speaker: ChatMessage.getSpeaker({ actor: this }),
      flavor: `${skill.name} Skill Check`,
      content: messageContent,
      rolls: [roll]
    };

    postRoll(messageData);
    return { roll, success, marginOfSuccess, specialRoll };
  }

  /** Does a BD Factor include a letter? Factors may combine several ("BCS" = Burst + Continuous + Splash). */
  static hasFactor(code, letter) {
    return String(code || '').toUpperCase().includes(letter);
  }

  /** Personal combat resolves against characters and NPCs; other actors (units, companies) have no such damage. */
  static isPersonalTarget(actor) {
    return ['character', 'npc'].includes(actor?.type);
  }

  /**
   * A skill's modifiers, the same for every roll that uses it.
   * @param {Item|null} skill The skill item (null = untrained, no skill)
   * @returns {{level: number, linkMod: number, effectMod: number}} effectMod: active effects and equipped items
   */
  getSkillModifiers(skill) {
    if (!skill) return { level: 0, linkMod: 0, effectMod: 0 };
    // Skill level from XP (single source of truth, p. 60; Fast and Slow Learner count)
    const level = MechFoundryActor.getSkillLevelFromXP(skill.system.xp, XP.learnerOf(this));
    let linkMod = 0;
    for (const key of [skill.system.linkedAttribute1, skill.system.linkedAttribute2]) {
      if (key) linkMod += this.system.attributes[key]?.linkMod || 0;
    }
    const active = this.system.activeSkillModifiers?.[skill.name.toLowerCase()];
    let effectMod = active?.additive || 0;
    // Multipliers apply to the skill level.
    if (active?.multiplicative?.length) effectMod += Math.round(active.multiplicative.reduce((lvl, m) => lvl * m, level)) - level;
    effectMod += ItemEffectsHelper.getSkillModifier(this, skill.name).totalBonus;
    return { level, linkMod, effectMod };
  }

  /**
   * To-hit modifiers from the target and the attack options, shared by normal
   * and opposed attacks.
   */
  _targetModifiers(targetActor, isMelee, { aimedShot = false, aimedLocation = null, ignoreCover = false, friendlyInLoF = false } = {}) {
    const sys = MechFoundryActor.isPersonalTarget(targetActor) ? targetActor.system : null;
    const cover = { none: 0, light: -1, moderate: -2, heavy: -3, full: -4 };
    const aimed = { chest: -2, arm: -3, leg: -3, abdomen: -3, head: -5, hand: -5, foot: -5 };
    const size = { monstrous: 5, veryLarge: 3, large: 1, medium: 0, small: -1, verySmall: -2, extremelySmall: -3, tiny: -4 };
    return {
      coverMod: sys && !isMelee && !ignoreCover ? cover[sys.cover] || 0 : 0,
      proneMod: sys?.prone ? (isMelee ? 2 : -1) : 0,
      sizeMod: size[sys?.personalData?.size] ?? 0,
      friendlyInLoFMod: !isMelee && friendlyInLoF ? -1 : 0,
      aimedShotMod: aimedShot && aimedLocation ? aimed[aimedLocation] || 0 : 0
    };
  }

  /**
   * Check that a weapon can fire `shots` times. Returns null (after telling the
   * user) when it can't, else an object whose `spend()` uses up the ammunition.
   * A weapon with no ammunition family (bows, C8, a Tranq Gun …) is
   * self-contained: it uses its own magazine count and needs nothing loaded.
   */
  _ammoFor(weapon, shots = 1) {
    const sys = weapon.system;
    const loaded = sys.loadedAmmo ? this.items.get(sys.loadedAmmo) : null;
    const magazine = sys.ammo?.max > 0;
    if (!loaded && sys.ammoType && (magazine || sys.pps > 0)) {
      ui.notifications.warn(`${weapon.name} has no ammo loaded!`);
      return null;
    }
    if (loaded?.system.ammoCategory === 'energy') {
      // Energy weapons consume PPS from the power pack
      const needed = (sys.pps || 1) * shots;
      const available = loaded.system.quantity.value;
      if (available < needed) {
        ui.notifications.error(`Not enough power! Need ${needed} PP, have ${available} PP.`);
        return null;
      }
      return { loaded, spend: () => loaded.update({ 'system.quantity.value': Math.max(0, available - needed) }) };
    }
    if (!magazine) return { loaded, spend: async () => {} };
    const available = sys.ammo.value || 0;
    if (available < shots) {
      ui.notifications.error(`Not enough ammunition! Need ${shots}, have ${available}.`);
      return null;
    }
    return {
      loaded,
      spend: async () => {
        const left = Math.max(0, available - shots);
        await weapon.update({ 'system.ammo.value': left });
        // The loaded ammo item mirrors the magazine.
        if (loaded) await loaded.update({ 'system.quantity.value': left });
      }
    };
  }

  /**
   * Roll a weapon attack
   * @param {string} weaponId The weapon item ID
   * @param {Object} options Attack options
   */
  async rollWeaponAttack(weaponId, options = {}) {
    const weapon = this.items.get(weaponId);
    if (!weapon || weapon.type !== 'weapon') return;
    if (weapon.system.destroyed) { ui.notifications.warn(`${weapon.name} is destroyed (its item sheet can mark it repaired).`); return; }

    const { hasFactor } = MechFoundryActor;
    const weaponData = weapon.system;
    const weaponType = weaponData.weaponType || 'smallarms';
    const isMelee = weaponType === 'melee';

    // The weapon as loaded: ordnance launchers get their damage and factors from the munition.
    const stats = this.getWeaponEffectiveStats(weaponId);

    // AOE weapons use the dedicated AOE attack flow
    if (hasFactor(stats.bdFactor, 'A')) {
      const ammo = this._ammoFor(weapon);
      if (!ammo) return;
      return AOEHelper.initiateAOEAttack(this, weapon, { ...options, stats, ammo });
    }

    // Suppression fire: delegate to template placement if targets not yet detected
    const hasBurstFire = hasFactor(stats.bdFactor, 'B');
    const firingMode = hasBurstFire ? options.firingMode || 'single' : 'single';
    if (firingMode === 'suppression' && !options.suppressionTargets) {
      return AOEHelper.initiateSuppressionFire(this, weapon, options);
    }

    // Recoil is a penalty; the compendium lists it as a negative number, older weapons as a positive one.
    const recoil = Math.abs(Number(weaponData.recoil) || 0);
    const burstRating = weaponData.burstRating || 0;

    // Track modifiers separately for display
    let recoilMod = 0;
    let firingModeMod = 0;
    let rangeMod = 0;
    let rangeCategory = null;
    let measuredDistance = null;
    // Splash weapons get +2 to ranged attack rolls
    const splashMod = !isMelee && hasFactor(stats.bdFactor, 'S') ? 2 : 0;
    const inputMod = options.modifier || 0;
    const injuryMod = this.system.injuryModifier || 0;
    const fatigueMod = this.system.fatigueModifier || 0;

    const { aimedShot = false, aimedLocation = null, ignoreCover = false, friendlyInLoF = false } = options;
    const isSuppression = firingMode === 'suppression';
    // The tokens attacked: everyone in the suppressed area, else the one targeted.
    const targetTokens = isSuppression ? options.suppressionTargets.map(t => t.token) : [options.target ?? null];
    const isSubduing = weaponData.subduing || hasFactor(stats.bdFactor, 'D');
    const isBurst = firingMode === 'burst' || firingMode === 'controlled';

    // Determine attack type
    let attackType = 'Standard Ranged';
    if (isMelee) attackType = 'Standard Melee';
    else if (firingMode === 'burst') attackType = 'Burst Fire';
    else if (firingMode === 'controlled') attackType = 'Controlled Burst';
    else if (isSuppression) attackType = 'Suppression Fire';
    else if (splashMod) attackType = 'Splash Fire';
    if (isSubduing) attackType = attackType.startsWith('Standard') ? 'Subduing' : `${attackType} (Subduing)`;
    // Override with explicit attack type if provided
    if (options.attackType) attackType = options.attackType;

    // Calculate ammo consumption
    let ammoUsed = 1;
    if (firingMode === 'burst') {
      ammoUsed = options.burstShots || 1;
      recoilMod = recoil;
    } else if (firingMode === 'controlled') {
      ammoUsed = options.controlledShots || 2;
      firingModeMod = 1;  // Fixed -1 modifier (stored positive, applied negative)
    } else if (isSuppression) {
      ammoUsed = burstRating * 2;
      recoilMod = recoil;
      // Area penalty minus rounds benefit
      firingModeMod = (options.suppressionArea || 1) - (options.roundsPerSqm || 1);
    }

    const ammo = this._ammoFor(weapon, ammoUsed);
    if (!ammo) return;

    // Linked skill, equipped-item bonuses
    const skill = weaponData.skill ? this.items.find(i => i.type === 'skill' && i.name === weaponData.skill) : null;
    const skillMods = this.getSkillModifiers(skill);
    const skillMod = skillMods.level + skillMods.linkMod;
    const combatType = isMelee ? 'melee' : 'ranged';
    const itemCombatMod = ItemEffectsHelper.getCombatModifier(this, combatType, weaponId);
    const itemEffectMod = itemCombatMod.totalBonus + skillMods.effectMod;

    // Modifiers from the target. In suppressed ground they differ per token (below).
    const target = options.target?.actor ?? null;
    const aimOptions = { aimedShot, aimedLocation, ignoreCover, friendlyInLoF };
    const shownMods = this._targetModifiers(isSuppression ? null : target, isMelee, aimOptions);

    // Apply range modifier for ranged attacks
    if (!isMelee && !isSuppression && options.target) {
      const rangeResult = this._calculateRangeModifier(stats, options.target);
      if (rangeResult) {
        rangeMod = rangeResult.modifier;
        rangeCategory = rangeResult.category;
        measuredDistance = rangeResult.distance;
      }
    }

    // Darkness, and what the rounds loaded make of it (A Time of War pp. 236, 285).
    const light = LIGHT[options.light] ? options.light : 'day', effects = stats.specialEffects, notes = [];
    const visibilityMod = lightMod(light, isMelee || (measuredDistance !== null && measuredDistance <= 1));
    const tracerMod = effects.includes('tracer') && (isSuppression || LIGHT[light].mod < 0) ? 1 : 0;
    if (effects.includes('tracer')) notes.push('Tracer ammunition: +2 to Perception rolls to spot the shooter.');
    const guided = effects.includes('guided'), steered = guided && hasGuidance(this);
    const guidedMod = steered && ammo.loaded?.system.ammoType === 'gyrojet' ? 2 : 0;
    if (guided) notes.push(steered ? 'Guided rounds: the attack is a Complex Action.' : 'Guided rounds need a Guided Rifle Module, which the shooter doesn\'t carry: they fly like any other.');
    if (/subsonic/i.test(ammo.loaded?.name ?? '')) notes.push('Subsonic rounds: −1 to Perception rolls to hear the shot.');
    const barrier = barrierOf(options.barrier);

    const baseMod = skillMod + inputMod + injuryMod + fatigueMod + itemEffectMod + splashMod + rangeMod - recoilMod - firingModeMod + visibilityMod + tracerMod + guidedMod;
    const targetNumber = skill?.system.targetNumber || 7;

    // Damage values
    const baseDamage = stats.bd || 0;
    const itemDamageBonus = ItemEffectsHelper.getDamageModifier(this, combatType, weaponId).totalBonus;
    // Shots beyond the first cap a burst's extra damage
    const extraShots = isBurst ? ammoUsed - 1 : 0;

    // Make attack roll(s)
    const results = [];
    for (let i = 0; i < targetTokens.length; i++) {
      const targetToken = targetTokens[i];
      // Personal weapons don't resolve damage against 'Mechs, vehicles and other units.
      const targetActor = MechFoundryActor.isPersonalTarget(targetToken?.actor) ? targetToken.actor : null;
      const mods = isSuppression ? this._targetModifiers(targetActor, isMelee, aimOptions) : shownMods;
      const totalMod = baseMod + Object.values(mods).reduce((sum, m) => sum + m, 0);
      const roll = await new Roll(`2d6 + ${totalMod}`).evaluate();
      const diceResults = roll.dice[0].results.map(r => r.result);

      // Check for special roll mechanics (Fumble, Stunning Success, Miraculous Feat)
      const specialRoll = await DiceMechanics.evaluateSpecialRoll(diceResults);
      const successInfo = DiceMechanics.determineSuccess(roll.total, targetNumber, specialRoll);
      const { success, mos: marginOfSuccess } = successInfo;

      let damage = null;
      let hit = null;
      if (success && marginOfSuccess >= 0) {
        if (isMelee) {
          damage = OpposedRollHelper.calculateMeleeDamage(this, weapon, marginOfSuccess);
        } else {
          // Burst: +1 per MoS up to the extra shots. Otherwise + floor(MoS × 0.25).
          const mosDamage = isBurst ? Math.min(marginOfSuccess, extraShots) : Math.floor(marginOfSuccess * 0.25);
          const amount = Math.max(0, baseDamage + mosDamage + itemDamageBonus);
          damage = {
            isSubduing, baseDamage, strDamage: 0, mosDamage, itemDamage: itemDamageBonus, ap: stats.ap || 0, apFactor: stats.apFactor || '',
            damageType: OpposedRollHelper.damageTypeOf(stats.apFactor),
            standardDamage: isSubduing ? 0 : amount,
            fatigueDamage: isSubduing ? amount : amount > 0 ? 1 : 0
          };
        }
        if (barrier !== null) damage = throughBarrier(damage, barrier, effects, weapon.name);
        if (effects.includes('tagged')) notes.push(`${targetToken?.document?.hidden ? 'The target' : targetToken?.name ?? 'The target'} is tagged with a radioactive tracer: a tracker scanner finds it for a month.`);
        if (targetActor && damage.standardDamage + damage.fatigueDamage > 0) {
          hit = await OpposedRollHelper.resolveHit(damage, targetActor, diceResults, { targetToken, aimedLocation: aimedShot ? aimedLocation : null });
        }
      }

      results.push({
        roll,
        total: successInfo.finalTotal,
        rawTotal: roll.total,
        diceResults,
        success,
        marginOfSuccess,
        targetIndex: isSuppression ? i + 1 : null,
        targetName: isSuppression ? (targetToken?.document?.hidden ? 'Someone unseen' : targetToken?.name ?? null) : null,
        mods,
        damage,
        hit,
        specialRoll
      });
    }

    await ammo.spend();

    // Explosive and air-burst rounds: a Fumble blows the weapon up, with half its AP and BD to whoever fires it (p. 285).
    let misfire = null;
    if (misfires(ammo.loaded) && results.some(r => r.specialRoll?.isFumble)) {
      const amount = Math.floor((stats.bd || 0) / 2), own = AnimationHelper.getActorToken(this);
      const damage = { isSubduing: false, ap: Math.floor((stats.ap || 0) / 2), apFactor: 'X', damageType: OpposedRollHelper.damageTypeOf('X'), standardDamage: amount, fatigueDamage: amount > 0 ? 1 : 0 };
      misfire = { name: this.name, ap: damage.ap, bd: amount, hit: amount > 0 ? await OpposedRollHelper.resolveHit(damage, this, [1, 2], { targetToken: own }) : null };
      await weapon.update({ 'system.destroyed': true });
    }

    // Prepare aimed shot display info
    const aimedLocationLabels = {
      chest: 'Chest', arm: 'Arm', leg: 'Leg', abdomen: 'Abdomen',
      head: 'Head', hand: 'Hand', foot: 'Foot'
    };
    const coverLabels = { light: 'Light', moderate: 'Moderate', heavy: 'Heavy', full: 'Full' };
    const sizeLabels = {
      monstrous: 'Monstrous', veryLarge: 'Very Large', large: 'Large',
      small: 'Small', verySmall: 'Very Small', extremelySmall: 'Extremely Small', tiny: 'Tiny'
    };
    const personalTarget = MechFoundryActor.isPersonalTarget(target);

    const messageContent = await foundry.applications.handlebars.renderTemplate(
      "systems/mech-foundry/templates/chat/weapon-attack.hbs",
      {
        weaponName: weapon.name,
        attackType,
        firingMode,
        ammoUsed,
        targetNumber,
        results,
        targetName: isSuppression ? null : target?.name ?? null,
        unitTarget: !!target && !personalTarget && !isSuppression,
        noTargets: isSuppression && !results.length,
        regionId: options.suppressionRegion?.id ?? null,
        sceneId: canvas.scene?.id ?? null,
        // Loaded ammo info
        loadedAmmoName: ammo.loaded?.name || null,
        ammoSpecialEffects: stats.specialEffects,
        // Broken down modifiers for display
        skillMod,
        inputMod,
        recoilMod,
        firingModeMod,
        injuryMod,
        fatigueMod,
        itemEffectMod,
        splashMod,
        ...shownMods,
        coverLabel: shownMods.coverMod ? coverLabels[target.system.cover] : null,
        ignoreCover: ignoreCover && personalTarget && (target.system.cover ?? 'none') !== 'none',
        friendlyInLoF,
        aimedShot,
        aimedLocationLabel: aimedShot ? aimedLocationLabels[aimedLocation] : null,
        targetProne: !!shownMods.proneMod,
        targetSizeLabel: shownMods.sizeMod ? sizeLabels[target.system.personalData.size] : null,
        // Range modifier
        rangeMod,
        rangeCategory,
        measuredDistance,
        visibilityMod, lightLabel: visibilityMod ? LIGHT[light].label : '', tracerMod, guidedMod, notes: [...new Set(notes)], misfire,
        barrierLabel: barrier !== null ? `BAR ${barrier} (${BARRIERS[barrier]})` : ''
      }
    );

    await postRoll({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      flavor: `${weapon.name} Attack`,
      content: messageContent,
      rolls: results.map(r => r.roll)
    });

    // Visual only: the card never waits for it.
    this._animateAttack(weapon, options, { firingMode, ammoUsed, results });

    return results;
  }

  /** Play a ranged weapon's attack animation (if Sequencer is available and one is configured). Never throws. */
  async _animateAttack(weapon, options, { firingMode, ammoUsed, results }) {
    const file = weapon.system.animation;
    const sourceToken = AnimationHelper.getActorToken(this);
    if (!file || !sourceToken || weapon.system.weaponType === 'melee') return;
    const timing = { file, bulletDelay: weapon.system.animationDelay ?? 50, duration: weapon.system.animationDuration ?? 0 };
    const first = results[0];
    try {
      if (firingMode === 'suppression') {
        if (options.suppressionPlacement) await AnimationHelper.playSuppressionAnimation(sourceToken, options.suppressionPlacement, ammoUsed, timing);
      } else if (options.target && first) {
        if (firingMode === 'single') {
          await AnimationHelper.playSingleShotAnimation(sourceToken, options.target, first, timing);
        } else {
          // For burst, hits = base 1 + MoS (capped at extra shots)
          const hitsCount = first.success ? 1 + Math.min(first.marginOfSuccess, ammoUsed - 1) : 0;
          await AnimationHelper.playBurstAnimation(sourceToken, options.target,
            { totalBullets: ammoUsed, hitsCount, attackHit: first.success, marginOfSuccess: first.marginOfSuccess }, timing);
        }
      }
    } catch (err) {
      console.warn('mech-foundry | Attack animation failed', err);
    }
  }

  /**
   * Handle an opposed melee attack with a target
   * @param {string} weaponId The weapon item ID
   * @param {Token} target The target token
   * @param {Object} options Attack options
   */
  async rollOpposedMeleeAttack(weaponId, target, options = {}) {
    const weapon = this.items.get(weaponId);
    if (!weapon || weapon.type !== 'weapon') return;

    const targetActor = target.actor;
    if (!targetActor) return;
    // Only people can defend themselves in melee; against a unit it is a normal attack.
    if (!MechFoundryActor.isPersonalTarget(targetActor)) return this.rollWeaponAttack(weaponId, options);
    if (weapon.system.destroyed) { ui.notifications.warn(`${weapon.name} is destroyed (its item sheet can mark it repaired).`); return; }

    const ammo = this._ammoFor(weapon);
    if (!ammo) return;

    const rollId = OpposedRollHelper.generateRollId();

    // Make attacker's roll
    const attackerResult = await this._makeAttackRoll(weapon, targetActor, options);
    await ammo.spend();

    const prompt = {
      rollId,
      attackerUserId: game.user.id,
      attackerActorId: this.id,
      attackerName: this.name,
      targetActorId: targetActor.id,
      targetTokenId: target.id,
      sceneId: canvas.scene?.id || null,
      weaponName: weapon.name,
      attackType: 'melee',
      modifier: lightMod(options.light, true)
    };
    // The defender's player answers if they're here, else a GM, else whoever attacks.
    const responder = SocketHandler.responderFor(targetActor);
    let defenderResult;
    if (responder && responder.id !== game.user.id) {
      ui.notifications.info(`Waiting for ${responder.name} to defend ${targetActor.name}…`);
      SocketHandler.emit(SOCKET_EVENTS.DEFENDER_PROMPT, prompt);
      defenderResult = await SocketHandler.waitForDefenderResponse(rollId);
      if (defenderResult.timedOut) ui.notifications.warn(`${responder.name} didn't answer in time: ${targetActor.name} does not defend.`);
    } else {
      defenderResult = await OpposedRollHelper.showDefenderDialog(prompt);
    }

    // Resolve the opposed roll
    return this._resolveOpposedMelee(attackerResult, defenderResult, weapon, target, options);
  }

  /**
   * Make a melee attack roll and return the result
   * @param {Item} weapon The weapon item
   * @param {Actor} targetActor The defender
   * @param {Object} options Roll options
   * @returns {Object} Roll result
   */
  async _makeAttackRoll(weapon, targetActor, options = {}) {
    const inputMod = options.modifier || 0;
    const injuryMod = this.system.injuryModifier || 0;
    const fatigueMod = this.system.fatigueModifier || 0;
    const skillName = weapon.system.skill;
    const skill = skillName ? this.items.find(i => i.type === 'skill' && i.name === skillName) : null;
    const skillMods = this.getSkillModifiers(skill);
    const skillMod = skillMods.level + skillMods.linkMod;
    const itemEffectMod = ItemEffectsHelper.getCombatModifier(this, 'melee', weapon.id).totalBonus + skillMods.effectMod;
    const targetMods = this._targetModifiers(targetActor, true, options);

    const totalMod = skillMod + inputMod + injuryMod + fatigueMod + itemEffectMod + lightMod(options.light, true)
      + Object.values(targetMods).reduce((sum, m) => sum + m, 0);
    const targetNumber = skill?.system.targetNumber || 7;

    const roll = await new Roll(`2d6 + ${totalMod}`).evaluate();
    const diceResults = roll.dice[0].results.map(r => r.result);

    // Check for special roll mechanics (Fumble, Stunning Success, Miraculous Feat)
    const specialRoll = await DiceMechanics.evaluateSpecialRoll(diceResults);
    const successInfo = DiceMechanics.determineSuccess(roll.total, targetNumber, specialRoll);

    return {
      roll,
      total: successInfo.finalTotal,
      rawTotal: roll.total,
      diceResults,
      success: successInfo.success,
      mos: successInfo.mos,
      targetNumber,
      modifier: totalMod,
      specialRoll
    };
  }

  /**
   * Resolve an opposed melee roll and create chat message
   * @param {Object} attackerResult Attacker's roll result
   * @param {Object} defenderResult Defender's roll result
   * @param {Item} weapon Attacker's weapon
   * @param {Token} target Target token
   * @param {Object} options Attack options (aimed shot)
   */
  async _resolveOpposedMelee(attackerResult, defenderResult, weapon, target, options = {}) {
    const targetActor = target.actor;
    const resolution = OpposedRollHelper.resolveMeleeOpposed(attackerResult, defenderResult);
    // This actor's own token (not another unlinked token of the same actor)
    const attackerToken = this.token?.object ?? this.getActiveTokens()[0] ?? null;
    const barrier = barrierOf(options.barrier);

    const templateData = {
      attackerName: this.name,
      attackerWeaponName: weapon.name,
      attackerResult,
      defenderName: targetActor.name,
      defenderResult,
      resolution
    };

    // When the defender has the advantage, both sides' damage is worked out now
    // and counts only if they choose to trade blows.
    if (resolution.attackerDealsDefenderDamage || resolution.defenderChoice) {
      let damage = OpposedRollHelper.calculateMeleeDamage(this, weapon, Math.max(0, attackerResult.mos));
      if (barrier !== null) damage = throughBarrier(damage, barrier, [], weapon.name);
      templateData.attackerDamage = damage;
      templateData.attackerHit = await OpposedRollHelper.resolveHit(damage, targetActor, attackerResult.diceResults,
        { targetToken: target, aimedLocation: options.aimedShot ? options.aimedLocation : null });
    }
    if (resolution.defenderDealsAttackerDamage || resolution.defenderChoice) {
      let damage = OpposedRollHelper.calculateMeleeDamage(targetActor, OpposedRollHelper.getDefenderWeapon(targetActor), Math.max(0, defenderResult.mos));
      if (barrier !== null) damage = throughBarrier(damage, barrier);
      templateData.defenderDamage = damage;
      templateData.defenderHit = await OpposedRollHelper.resolveHit(damage, this, defenderResult.diceResults, { targetToken: attackerToken });
    }

    // Create chat message
    const messageContent = await foundry.applications.handlebars.renderTemplate(
      "systems/mech-foundry/templates/chat/opposed-roll.hbs",
      templateData
    );

    const rolls = [attackerResult.roll];
    if (defenderResult.roll) rolls.push(defenderResult.roll);

    await postRoll({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      flavor: "Opposed Melee Attack",
      content: messageContent,
      rolls: rolls
    });

    return { resolution, templateData };
  }

  /**
   * Roll an attribute check (single or double attribute)
   * Uses total attribute scores (base + modifier, capped at 9)
   * @param {string} attr1Key First attribute key
   * @param {string} attr2Key Optional second attribute key for double checks
   * @param {object} options Additional options
   */
  async rollAttribute(attr1Key, attr2Key = null, options = {}) {
    const attr1 = this.system.attributes[attr1Key];
    if (!attr1) return;

    // Use total (base + modifier) for attribute rolls
    let totalMod = attr1.total;
    let targetNumber = 12; // Single attribute check TN
    let checkName = attr1Key.toUpperCase();

    if (attr2Key) {
      const attr2 = this.system.attributes[attr2Key];
      if (attr2) {
        totalMod += attr2.total;
        targetNumber = 18; // Double attribute check TN
        checkName = `${attr1Key.toUpperCase()} + ${attr2Key.toUpperCase()}`;
      }
    }

    // Apply injury and fatigue modifiers
    totalMod += this.system.injuryModifier || 0;
    totalMod += this.system.fatigueModifier || 0;

    // Apply any additional modifiers
    totalMod += options.modifier || 0;

    const rollFormula = `2d6 + ${totalMod}`;
    const roll = new Roll(rollFormula);
    await roll.evaluate();

    // Extract raw dice results for display
    const diceResults = roll.dice[0].results.map(r => r.result);
    const rawDiceTotal = diceResults.reduce((a, b) => a + b, 0);

    // Check for special roll mechanics (Fumble, Stunning Success, Miraculous Feat)
    const specialRoll = await DiceMechanics.evaluateSpecialRoll(diceResults);
    const successInfo = DiceMechanics.determineSuccess(roll.total, targetNumber, specialRoll);

    const success = successInfo.success;
    const marginOfSuccess = successInfo.mos;
    const finalTotal = successInfo.finalTotal;

    // Build special roll display
    let specialRollHtml = '';
    if (specialRoll.isFumble) {
      specialRollHtml = `<div class="special-roll fumble">${specialRoll.displayText}</div>`;
    } else if (specialRoll.isStunningSuccess) {
      const bonusDiceStr = DiceMechanics.formatBonusDice(specialRoll.bonusDice);
      specialRollHtml = `<div class="special-roll ${specialRoll.isMiraculousFeat ? 'miraculous-feat' : 'stunning-success'}">
        ${specialRoll.displayText}
        <span class="bonus-dice">(Bonus: ${bonusDiceStr})</span>
      </div>`;
    }

    const messageData = {
      speaker: ChatMessage.getSpeaker({ actor: this }),
      flavor: `${checkName} Attribute Check (TN ${targetNumber})`,
      content: `
        <div class="mech-foundry roll-result">
          ${specialRollHtml}
          <div class="dice-raw">Dice: ${diceResults.join(' + ')} = ${rawDiceTotal}</div>
          <div class="dice-formula">${rawDiceTotal} ${totalMod >= 0 ? '+' : ''}${totalMod}${specialRoll.bonusTotal ? ` + ${specialRoll.bonusTotal} bonus` : ''} = ${finalTotal}</div>
          <div class="dice-result">
            <strong>Roll:</strong> ${finalTotal}
            <span class="target">(Target: ${targetNumber})</span>
          </div>
          <div class="result ${success ? 'success' : 'failure'}">
            ${success ? 'Success' : 'Failure'}${successInfo.autoResult ? ' (Auto)' : ''}
            <span class="margin">(MoS: ${marginOfSuccess >= 0 ? '+' : ''}${marginOfSuccess})</span>
          </div>
        </div>
      `,
      rolls: [roll]
    };

    postRoll(messageData);
    return { roll, success, marginOfSuccess, specialRoll };
  }

  /**
   * Burn Edge points
   * @param {number} points Number of Edge points to burn
   * @param {string} timing 'before' or 'after' the roll
   * @returns {number} The modifier to apply (or 0 if after with reroll)
   */
  async burnEdge(points, timing = 'before') {
    const edg = this.system.attributes?.edg;
    if (!edg) return 0;
    const available = (edg.total || 0) - (edg.burned || 0);
    points = Math.trunc(Number(points));
    if (!(points > 0)) {
      ui.notifications.warn("Enter how many Edge points to burn.");
      return 0;
    }
    if (points > available) {
      ui.notifications.warn("Not enough Edge points available!");
      return 0;
    }

    // Update burned Edge
    await this.update({
      "system.attributes.edg.burned": (edg.burned || 0) + points
    });

    // Before roll: double the points as modifier
    if (timing === 'before') {
      return points * 2;
    }

    // After roll: single point modifier
    return points;
  }

  /**
   * Apply one attack's damage to this actor, armor first.
   * @param {number} damage Amount of damage
   * @param {number} ap Armor Penetration of the attack
   * @param {string} damageType Type of damage ('m', 'b', 'e', 'x')
   * @param {string} location Hit location
   * @param {boolean} isSubduing Whether this is subduing damage
   * @param {boolean} isExplosive Always check for knockdown
   * @param {number|null} rawDamageForKnockdown The damage before armor, when `damage` is already reduced by it
   */
  async applyDamage(damage, ap = 0, damageType = 'm', location = null, isSubduing = false, isExplosive = false, rawDamageForKnockdown = null) {
    let final = damage;
    if (rawDamageForKnockdown === null) final = Math.max(0, damage - Math.max(0, this.getBAR(damageType, location) - ap));
    await this.takeDamage({
      standard: isSubduing ? 0 : final,
      fatigue: isSubduing ? final : final > 0 ? 1 : 0, // standard damage also causes 1 Fatigue
      raw: rawDamageForKnockdown ?? damage, location, explosive: isExplosive
    });
  }

  /**
   * Take damage that armor and hit location have already been applied to.
   * @param {object} hit
   * @param {number} hit.standard  Standard damage
   * @param {number} hit.fatigue   Fatigue, everything the hit causes (subduing damage, the 1 point of a standard hit, Dazed)
   * @param {number} hit.raw       The damage before armor, for the knockdown check
   * @param {string} hit.location  Armor location struck
   * @param {boolean} hit.explosive Always check for knockdown
   */
  async takeDamage({ standard = 0, fatigue = 0, raw = standard || fatigue, location = null, explosive = false } = {}) {
    // Apply armor damage: 1 point per 5 damage dealt to location (after reduction)
    const dealt = standard || fatigue;
    if (dealt >= 5 && location) await this.applyArmorDamageAtLocation(Math.floor(dealt / 5), location);

    // Check for knockdown (based on raw damage before armor)
    // Explosive weapons always trigger knockdown check
    // Non-explosive only trigger if raw damage > STR
    const str = this.system.attributes.str?.total ?? 5;
    if (explosive || raw > str) await this._checkKnockdown(raw, str, explosive);

    if (dealt <= 0) {
      ui.notifications.info("Attack absorbed by armor!");
      return;
    }

    const wasCriticallyInjured = this.system.criticallyInjured || false;
    const update = { "system.fatigue.value": (this.system.fatigue.value || 0) + fatigue, "system.stun": true };
    if (standard > 0) update["system.damage.value"] = (this.system.damage.value || 0) + standard;
    await this.update(update);

    if (standard > 0) {
      if (this.system.criticallyInjured && !wasCriticallyInjured) {
        ui.notifications.warn(`${this.name} is critically injured! Consciousness check required.`);
      }
      // Check for bleeding: if standard damage >= ceil(BOD/2) and not already bleeding
      await this._checkBleedingFromDamage(standard);
    }
    await this._checkCondition();
  }

  /**
   * Conditions that follow from standard damage, whatever changed it: critical
   * injury (75% of capacity), dying (beyond capacity, until stabilized) and, on
   * fresh damage, no longer stabilized. Healing doesn't end dying; Stabilize does.
   * @override
   */
  async _preUpdate(changed, options, user) {
    const allowed = await super._preUpdate(changed, options, user);
    if (allowed === false) return false;
    const damage = foundry.utils.getProperty(changed, "system.damage.value");
    if (damage === undefined || !MechFoundryActor.isPersonalTarget(this)) return allowed;
    const set = (key, value) => { if (changed.system[key] === undefined) changed.system[key] = value; };
    set('criticallyInjured', damage > 0 && damage >= this.system.criticalThreshold);
    if (damage > (this.system.damage?.value || 0)) {
      set('stabilized', false);
      if (damage > this.system.damageCapacity) set('dying', true);
    }
    return allowed;
  }

  /**
   * Check if heavy standard damage should trigger a BOD check for bleeding
   * If damage >= ceil(BOD/2) and not already bleeding, roll BOD check
   * @param {number} damageDealt The amount of standard damage dealt
   */
  async _checkBleedingFromDamage(damageDealt) {
    // Skip if already bleeding
    if (this.system.bleeding) return;

    const bod = this.system.attributes.bod?.total ?? 5;
    const threshold = Math.ceil(bod / 2);

    if (damageDealt < threshold) return;

    // Perform BOD attribute check (single attribute, TN 12)
    const injuryMod = this.system.injuryModifier || 0;
    const fatigueMod = this.system.fatigueModifier || 0;
    const totalMod = bod + injuryMod + fatigueMod;

    const roll = await new Roll(`2d6 + ${totalMod}`).evaluate();
    const diceResults = roll.dice[0].results.map(r => r.result);
    const targetNumber = 12;
    const success = roll.total >= targetNumber;
    const mos = roll.total - targetNumber;

    // Check for auto-fail on snake eyes
    const isFumble = diceResults[0] === 1 && diceResults[1] === 1;
    const finalSuccess = isFumble ? false : success;

    // Create chat message for the BOD check
    const resultText = finalSuccess ? 'Success' : 'Failure - Bleeding!';
    const resultClass = finalSuccess ? 'success' : 'failure';

    await postRoll({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      content: `<div class="mech-foundry roll-result bod-bleeding-check">
        <div class="roll-title">BOD Check - Heavy Damage</div>
        <div class="check-reason">${this.name} took ${damageDealt} standard damage (threshold: ${threshold})</div>
        <div class="roll-formula">[${diceResults[0]}]+[${diceResults[1]}] + ${totalMod} = ${roll.total}</div>
        <div class="roll-tn">TN: ${targetNumber}</div>
        <div class="roll-mos ${resultClass}">MoS: ${mos} [${resultText}]</div>
        ${!finalSuccess ? '<div class="bleeding-result"><i class="fas fa-tint"></i> <strong>Bleeding status applied!</strong></div>' : ''}
        ${isFumble ? '<div class="special-roll fumble">FUMBLE! (Auto-fail)</div>' : ''}
      </div>`,
      rolls: [roll]
    });

    // If failed, apply bleeding
    if (!finalSuccess) {
      await this.update({ "system.bleeding": true });
    }
  }

  /**
   * Calculate range modifier for a ranged attack
   * Measures distance between attacker and target tokens, compares to weapon range brackets
   * @param {Object} weaponData The weapon's system data
   * @param {Token} targetToken The target token
   * @returns {Object|null} Range info {modifier, category, distance} or null if unmeasurable
   */
  _calculateRangeModifier(weaponData, targetToken) {
    // Need canvas and tokens to measure distance
    if (!canvas?.ready || !canvas?.scene) return null;

    // Find attacker token on canvas (this actor's own, linked or not)
    const attackerToken = this.token?.object ?? this.getActiveTokens()[0];
    if (!attackerToken || !targetToken) return null;

    // Measure distance using Foundry's grid system
    let distance;
    try {
      // v14: Ray + measureDistances removed; use canvas.grid.measurePath
      distance = canvas.grid.measurePath([attackerToken.center, targetToken.center]).distance;
    } catch (e) {
      return null;
    }

    if (distance == null || isNaN(distance)) return null;

    // Round distance up to nearest whole number
    distance = Math.ceil(distance);

    // Get weapon range brackets (values are in meters)
    const ranges = weaponData.range || {};
    const pb = Number(ranges.pointBlank) || 0;
    const short = Number(ranges.short) || 0;
    const medium = Number(ranges.medium) || 0;
    const long = Number(ranges.long) || 0;
    const extreme = Number(ranges.extreme) || 0;

    // If no ranges defined, cannot determine modifier
    if (pb === 0 && short === 0 && medium === 0 && long === 0 && extreme === 0) return null;

    // Determine range category (compare rounded-up distance to range brackets)
    let category, modifier;
    if (pb > 0 && distance <= pb) {
      category = 'Point Blank';
      modifier = 1;
    } else if (short > 0 && distance <= short) {
      category = 'Short';
      modifier = 0;
    } else if (medium > 0 && distance <= medium) {
      category = 'Medium';
      modifier = -2;
    } else if (long > 0 && distance <= long) {
      category = 'Long';
      modifier = -4;
    } else if (extreme > 0 && distance <= extreme) {
      category = 'Extreme';
      modifier = -6;
    } else {
      // Beyond extreme range
      category = 'Out of Range';
      modifier = -6;
    }

    return { modifier, category, distance };
  }

  /**
   * Check for dying or unconsciousness
   */
  async _checkCondition() {
    const damage = this.system.damage.value || 0;
    const fatigue = this.system.fatigue.value || 0;
    const damageCapacity = this.system.damageCapacity;
    const fatigueCapacity = this.system.fatigueCapacity;

    if (damage > damageCapacity) {
      if (!this.system.stabilized) ui.notifications.error(`${this.name} is dying! Stabilization required immediately.`);
    } else if (fatigue >= fatigueCapacity) {
      ui.notifications.warn(`${this.name} has fallen unconscious!`);
      await this.update({ "system.unconscious": true });
      // Excess fatigue becomes standard damage
      const excessFatigue = fatigue - fatigueCapacity;
      if (excessFatigue > 0) {
        await this.update({
          "system.damage.value": damage + excessFatigue,
          "system.fatigue.value": fatigueCapacity
        });
      }
    }
  }

  /**
   * Check if the character is knocked down from damage
   * Knockdown is a RFL attribute check with modifier based on damage vs STR
   * @param {number} damage The raw damage dealt (before armor)
   * @param {number} str The character's STR total
   * @param {boolean} isExplosive Whether the damage is from an explosive weapon
   */
  async _checkKnockdown(damage, str, isExplosive) {
    // Calculate modifier: negative if damage > str, positive if damage < str
    const modifier = str - damage;
    const modifierText = modifier >= 0 ? `+${modifier}` : `${modifier}`;

    // Perform RFL attribute check (single attribute, TN 12)
    const rfl = this.system.attributes.rfl?.total ?? 5;
    const injuryMod = this.system.injuryModifier || 0;
    const fatigueMod = this.system.fatigueModifier || 0;
    const totalMod = rfl + modifier + injuryMod + fatigueMod;

    const roll = await new Roll(`2d6 + ${totalMod}`).evaluate();
    const diceResults = roll.dice[0].results.map(r => r.result);
    const targetNumber = 12;
    const success = roll.total >= targetNumber;
    const mos = roll.total - targetNumber;

    // Check for auto-fail on snake eyes
    const isFumble = diceResults[0] === 1 && diceResults[1] === 1;

    // Create chat message for knockdown check
    const explosiveText = isExplosive ? ' (Explosive)' : '';
    const messageContent = `
      <div class="mech-foundry roll-result">
        <h3>Knockdown Check${explosiveText}</h3>
        <div class="roll-details">
          <span class="roll-formula">2d6 + ${totalMod} (RFL ${rfl}, Damage vs STR ${modifierText}${injuryMod ? `, Injury ${injuryMod}` : ''}${fatigueMod ? `, Fatigue ${fatigueMod}` : ''})</span>
          <span class="roll-result">[${diceResults.join('] [')}] + ${totalMod} = <strong>${roll.total}</strong></span>
          <span class="roll-target">TN: ${targetNumber}</span>
          <span class="roll-mos ${success && !isFumble ? 'success' : 'failure'}">
            ${isFumble ? 'FUMBLE - Auto-Fail!' : (success ? `SUCCESS (MoS: ${mos})` : `FAILURE (MoS: ${mos})`)}
          </span>
          ${!success || isFumble ? '<br><strong style="color: #c44536;">Knocked Prone!</strong>' : ''}
        </div>
      </div>
    `;

    postRoll({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      content: messageContent,
      rolls: [roll]
    });

    // If failed, set prone
    if (!success || isFumble) {
      await this.update({ "system.prone": true });
      ui.notifications.warn(`${this.name} has been knocked prone!`);
    }
  }

  /**
   * Recover fatigue (Complex Action)
   * Recovers fatigue points equal to BOD score (total)
   */
  async recoverFatigue() {
    const bod = this.system.attributes?.bod?.total || 0;
    const currentFatigue = this.system.fatigue?.value || 0;
    const newFatigue = Math.max(0, currentFatigue - bod);

    await this.update({
      "system.fatigue.value": newFatigue
    });

    postRoll({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      content: `${this.name} recovers ${Math.min(bod, currentFatigue)} Fatigue points.`
    });
  }

  /**
   * Clear stun effect (Simple Action)
   */
  async clearStun() {
    if (!this.system.stun) {
      ui.notifications.info("Not currently stunned.");
      return;
    }

    await this.update({
      "system.stun": false
    });

    postRoll({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      content: `${this.name} shakes off the stun effect.`
    });
  }

  /**
   * Damage at the end of a round from bleeding and continuous effects: no armor,
   * knockdown or stun.
   * @returns {Promise<{standard: number[], fatigue: number[]}>} [before, after] of each track
   */
  async takeRoundDamage({ standard = 0, fatigue = 0 } = {}) {
    const read = () => [this.system.damage?.value || 0, this.system.fatigue?.value || 0];
    const before = read();
    await this.update({ "system.damage.value": before[0] + standard, "system.fatigue.value": before[1] + fatigue });
    await this._checkCondition();
    const after = read();
    return { standard: [before[0], after[0]], fatigue: [before[1], after[1]] };
  }

  /**
   * Roll consciousness check (TN 7)
   */
  async rollConsciousness() {
    const wil = this.system.attributes?.wil;
    let totalMod = wil?.linkMod || 0;
    totalMod += this.system.injuryModifier || 0;
    totalMod += this.system.fatigueModifier || 0;
    const targetNumber = 7;

    const roll = new Roll(`2d6 + ${totalMod}`);
    await roll.evaluate();

    // Extract raw dice results for display
    const diceResults = roll.dice[0].results.map(r => r.result);

    // Check for special roll mechanics (Fumble, Stunning Success, Miraculous Feat)
    const specialRoll = await DiceMechanics.evaluateSpecialRoll(diceResults);
    const successInfo = DiceMechanics.determineSuccess(roll.total, targetNumber, specialRoll);

    const success = successInfo.success;
    const finalTotal = successInfo.finalTotal;

    if (!success) {
      await this.update({ "system.unconscious": true });
    } else if (this.system.unconscious && !this.system.coma) {
      await this.update({ "system.unconscious": false });
    }

    // Build special roll display
    let specialRollHtml = '';
    if (specialRoll.isFumble) {
      specialRollHtml = `<div class="special-roll fumble">${specialRoll.displayText}</div>`;
    } else if (specialRoll.isStunningSuccess) {
      const bonusDiceStr = DiceMechanics.formatBonusDice(specialRoll.bonusDice);
      specialRollHtml = `<div class="special-roll ${specialRoll.isMiraculousFeat ? 'miraculous-feat' : 'stunning-success'}">
        ${specialRoll.displayText}
        <span class="bonus-dice">(Bonus: ${bonusDiceStr})</span>
      </div>`;
    }

    postRoll({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      flavor: "Consciousness Check (TN 7)",
      content: `
        <div class="mech-foundry roll-result">
          ${specialRollHtml}
          <div class="dice-formula">[${diceResults.join(']+[')}] + ${totalMod}${specialRoll.bonusTotal ? ` + ${specialRoll.bonusTotal} bonus` : ''} = ${finalTotal}</div>
          <div class="dice-result">
            <strong>Roll:</strong> ${finalTotal}
          </div>
          <div class="result ${success ? 'success' : 'failure'}">
            ${success ? 'Remains Conscious!' : 'Falls Unconscious!'}${successInfo.autoResult ? ' (Auto)' : ''}
          </div>
        </div>
      `,
      rolls: [roll]
    });

    return success;
  }

  /**
   * Check if ammo is compatible with a weapon.
   *
   * Compatibility is a single controlled match: the weapon and ammo must share
   * the same `ammoType` family (e.g. both "ballistic"), and for ordnance
   * families (grenade / mortar / missile / recoilless) their ordnance class
   * (A-E) must also match. Weapon ammoType is auto-derived from the seed, so no
   * per-item tagging is needed.
   * @param {Item} weapon The weapon item
   * @param {Item} ammo The ammo item
   * @returns {boolean} True if compatible
   */
  _isAmmoCompatible(weapon, ammo) {
    const wType = weapon.system.ammoType || '';
    const aType = ammo.system.ammoType || '';
    // A weapon (or ammo) with no family doesn't take loose ammo (single-use).
    if (!wType || !aType) return false;
    const ordFam = game.mechfoundry?.config?.ordnanceAmmoTypes || ['grenade', 'mortar', 'missile', 'recoilless'];
    // Ordnance weapons take generic ordnance ammo (ATOW ordnance is classified
    // by class, not weapon type): any ordnance family (or the "ordnance"
    // catch-all) whose ordnance class matches the weapon's.
    if (ordFam.includes(wType)) {
      const ammoIsOrdnance = aType === 'ordnance' || ordFam.includes(aType) || ammo.system.ammoCategory === 'ordnance';
      if (!ammoIsOrdnance) return false;
      return (weapon.system.ordnanceClass || '') === (ammo.system.ordnanceClass || '');
    }
    // Non-ordnance weapons: exact ammo-family match.
    return wType === aType;
  }

  /**
   * Load ammo into a weapon. Automatically unloads existing ammo first.
   * @param {string} weaponId The weapon item ID
   * @param {string} ammoId The ammo item ID to load
   * @returns {Promise<boolean>} True if successful
   */
  async loadAmmoIntoWeapon(weaponId, ammoId) {
    const weapon = this.items.get(weaponId);
    const ammo = this.items.get(ammoId);

    if (!weapon || !ammo) {
      ui.notifications.error("Invalid weapon or ammo.");
      return false;
    }

    if (weapon.type !== 'weapon') {
      ui.notifications.error("Target is not a weapon.");
      return false;
    }

    if (ammo.type !== 'ammo') {
      ui.notifications.error("Item is not ammunition.");
      return false;
    }

    // Validate compatibility
    if (!this._isAmmoCompatible(weapon, ammo)) {
      ui.notifications.warn(`${ammo.name} is not compatible with ${weapon.name}.`);
      return false;
    }

    if (this.getWeaponHolding(ammo)) {
      ui.notifications.warn(`${ammo.name} is already loaded in ${this.getWeaponHolding(ammo).name}.`);
      return false;
    }

    // Unload existing ammo first (handles all categories appropriately)
    if (weapon.system.loadedAmmo) {
      await this.unloadAmmoFromWeapon(weaponId);
    }

    const ammoCategory = ammo.system.ammoCategory;
    const magazineCapacity = weapon.system.ammo.max;
    const available = ammo.system.quantity.value;

    if (available <= 0) {
      ui.notifications.warn(`${ammo.name} is empty.`);
      return false;
    }

    switch (ammoCategory) {
      case 'energy':
        // Link power pack to weapon (pack tracks its own PP)
        await weapon.update({
          'system.loadedAmmo': ammoId,
          'system.loadedAmmoName': ammo.name,
          'system.loadedAmmoCategory': 'energy'
        });
        // Mark the ammo as loaded in this weapon
        await ammo.update({ 'system.loadedInWeapon': weaponId });
        ui.notifications.info(
          `Attached ${ammo.name} to ${weapon.name} (${available} PP available).`
        );
        break;

      case 'ballistics':
      case 'ordnance':
        // Load rounds into weapon's magazine
        const toLoad = Math.min(magazineCapacity, available);
        const remaining = available - toLoad;

        await weapon.update({
          'system.loadedAmmo': ammoId,
          'system.loadedAmmoName': ammo.name,
          'system.loadedAmmoCategory': ammoCategory,
          'system.ammo.value': toLoad
        });

        // Update ammo item to show loaded amount and link to weapon
        await ammo.update({
          'system.quantity.value': toLoad,
          'system.loadedInWeapon': weaponId
        });

        // If there were remaining rounds, create a new partial stack in inventory
        if (remaining > 0) {
          const partialData = ammo.toObject();
          partialData.system.quantity.value = remaining;
          partialData.system.loadedInWeapon = null;
          delete partialData._id;
          await this.createEmbeddedDocuments('Item', [partialData]);
          ui.notifications.info(
            `Loaded ${toLoad} ${ammo.name} into ${weapon.name}. ${remaining} rounds remain in inventory.`
          );
        } else {
          ui.notifications.info(
            `Loaded ${toLoad} ${ammo.name} into ${weapon.name}.`
          );
        }
        break;
    }

    return true;
  }

  /**
   * Unload ammo from a weapon, returning it to inventory.
   * The ammo item already exists in inventory (marked as loaded), just clear the references.
   * @param {string} weaponId The weapon item ID
   */
  async unloadAmmoFromWeapon(weaponId) {
    const weapon = this.items.get(weaponId);
    if (!weapon) return;

    const loadedAmmoId = weapon.system.loadedAmmo;
    if (!loadedAmmoId) {
      ui.notifications.info(`${weapon.name} has no ammo loaded.`);
      return;
    }

    const loadedAmmo = this.items.get(loadedAmmoId);
    if (!loadedAmmo) {
      // Orphaned reference, just clear it
      await weapon.update({
        'system.loadedAmmo': null,
        'system.loadedAmmoName': '',
        'system.loadedAmmoCategory': '',
        'system.ammo.value': 0
      });
      return;
    }

    const ammoCategory = loadedAmmo.system.ammoCategory;
    const remainingRounds = weapon.system.ammo.value;

    switch (ammoCategory) {
      case 'energy':
        // Power pack remains in inventory with current PP
        await loadedAmmo.update({ 'system.loadedInWeapon': null });
        ui.notifications.info(
          `Detached ${loadedAmmo.name} (${loadedAmmo.system.quantity.value}/${loadedAmmo.system.quantity.max} PP remaining).`
        );
        break;

      case 'ballistics':
      case 'ordnance':
        // The ammo item already has the current quantity (synced during firing)
        // Just clear the loaded reference
        await loadedAmmo.update({ 'system.loadedInWeapon': null });

        if (remainingRounds > 0) {
          ui.notifications.info(
            `Unloaded ${loadedAmmo.name} (${remainingRounds} rounds remaining).`
          );
        } else {
          ui.notifications.info(`${weapon.name} unloaded (empty).`);
        }
        break;
    }

    // Clear weapon's ammo reference
    await weapon.update({
      'system.loadedAmmo': null,
      'system.loadedAmmoName': '',
      'system.loadedAmmoCategory': '',
      'system.ammo.value': 0
    });
  }

  /**
   * Reload a weapon. A spare stack of the ammunition already loaded tops up the
   * magazine; any other compatible ammunition is swapped in. The loaded ammo
   * item mirrors the magazine, so it is never a source of rounds itself.
   * @param {string} weaponId The weapon item ID
   * @param {string} [ammoId] The spare to draw from (default: every spare stack of the loaded kind, until full)
   * @returns {Promise<boolean>} True if any rounds were loaded
   */
  async reloadWeapon(weaponId, ammoId = null) {
    const weapon = this.items.get(weaponId);
    if (!weapon) return false;

    // No ammunition family: the weapon carries its own (bows, a Tranq Gun …); charges and grenades are used up.
    if (!weapon.system.ammoType) {
      const { value, max } = weapon.system.ammo ?? {};
      if (!(max > 0) || value >= max) {
        ui.notifications.info(`${weapon.name} doesn't need reloading.`);
        return false;
      }
      if (weapon.system.weaponType === 'explosives') {
        ui.notifications.warn(`${weapon.name} is used up.`);
        return false;
      }
      await weapon.update({ 'system.ammo.value': max });
      ui.notifications.info(`Reloaded ${weapon.name}.`);
      return true;
    }

    const spares = this.getCompatibleAmmo(weaponId);
    const loaded = this.items.get(weapon.system.loadedAmmo);
    const sameAsLoaded = (a) => !!loaded && a.name === loaded.name && a.system.ammoCategory === loaded.system.ammoCategory;
    const chosen = ammoId ? spares.find(a => a.id === ammoId) : null;
    if (ammoId && !chosen) {
      ui.notifications.warn('That ammunition is not available to load.');
      return false;
    }
    // Nothing loaded yet, or different ammunition (and power packs, always swapped whole).
    if (chosen && (!sameAsLoaded(chosen) || chosen.system.ammoCategory === 'energy')) return this.loadAmmoIntoWeapon(weaponId, chosen.id);
    if (loaded?.system.ammoCategory === 'energy') {
      ui.notifications.info('Swap power packs using Load Ammo.');
      return false;
    }

    const inMagazine = weapon.system.ammo.value;
    let needed = weapon.system.ammo.max - inMagazine;
    if (needed <= 0) {
      ui.notifications.info('Magazine is already full.');
      return false;
    }
    const sources = chosen ? [chosen] : spares.filter(sameAsLoaded);
    if (!sources.length) {
      ui.notifications.warn('No ammo available to reload.');
      return false;
    }

    let taken = 0;
    for (const source of sources) {
      if (needed <= 0) break;
      const n = Math.min(needed, source.system.quantity.value);
      needed -= n;
      taken += n;
      if (n >= source.system.quantity.value) await source.delete();
      else await source.update({ 'system.quantity.value': source.system.quantity.value - n });
    }
    await weapon.update({ 'system.ammo.value': inMagazine + taken });
    await loaded.update({ 'system.quantity.value': inMagazine + taken });
    ui.notifications.info(`Reloaded ${taken} rounds into ${weapon.name}.`);
    return true;
  }

  /** The weapon an ammo item is loaded in, or null (also when that weapon is gone or holds something else now). */
  getWeaponHolding(ammo) {
    const weapon = this.items.get(ammo?.system?.loadedInWeapon);
    return weapon && weapon.system.loadedAmmo === ammo.id ? weapon : null;
  }

  /**
   * Ammunition in inventory a weapon could be loaded or reloaded from: compatible,
   * not empty, and not already loaded in a weapon (this one included).
   * @param {string} weaponId The weapon item ID
   * @returns {Item[]} Array of compatible spare ammo items
   */
  getCompatibleAmmo(weaponId) {
    const weapon = this.items.get(weaponId);
    if (!weapon) return [];

    return this.items.filter(item =>
      item.type === 'ammo' &&
      this._isAmmoCompatible(weapon, item) &&
      item.system.quantity.value > 0 &&
      !this.getWeaponHolding(item)
    );
  }

  /**
   * Get effective weapon stats including ammo modifications.
   * @param {string} weaponId The weapon item ID
   * @returns {Object} Effective stats (ap, apFactor, bd, bdFactor, range, specialEffects)
   */
  getWeaponEffectiveStats(weaponId) {
    const weapon = this.items.get(weaponId);
    if (!weapon) return null;

    const base = {
      ap: weapon.system.ap,
      apFactor: weapon.system.apFactor,
      bd: weapon.system.bd,
      bdFactor: weapon.system.bdFactor,
      range: { ...weapon.system.range },
      specialEffects: []
    };

    const loadedAmmoId = weapon.system.loadedAmmo;
    if (!loadedAmmoId) return base;

    const loadedAmmo = this.items.get(loadedAmmoId);
    if (!loadedAmmo) return base;

    const ammoData = loadedAmmo.system;
    // Ammo saved by an old item sheet can hold a [ballistics, ordnance] pair here.
    let bdFactorOverride = ammoData.bdFactorOverride;
    if (Array.isArray(bdFactorOverride)) bdFactorOverride = bdFactorOverride[ammoData.ammoCategory === 'ordnance' ? 1 : 0];

    // The ammo's codes replace the weapon's, but a burst-fire weapon keeps its B (AToW p. 284).
    const burst = MechFoundryActor.hasFactor(base.bdFactor, 'B') && !MechFoundryActor.hasFactor(bdFactorOverride, 'B') ? 'B' : '';

    if (ammoData.ammoCategory === 'ballistics') {
      // Apply modifiers, to a minimum of 0
      base.ap = Math.max(0, (Number(base.ap) || 0) + (Number(ammoData.apModifier) || 0));
      base.bd = Math.max(0, (Number(base.bd) || 0) + (Number(ammoData.bdModifier) || 0));

      // Override factors if specified
      if (ammoData.apFactorOverride) base.apFactor = ammoData.apFactorOverride;
      if (bdFactorOverride) base.bdFactor = burst + bdFactorOverride;

      // Apply range modifier
      if (ammoData.rangeModifier && ammoData.rangeModifier !== 1.0) {
        for (const band of ['pointBlank', 'short', 'medium', 'long', 'extreme']) {
          if (base.range[band]) {
            base.range[band] = Math.floor(Number(base.range[band]) * ammoData.rangeModifier);
          }
        }
      }

      // Add special effects
      base.specialEffects = ammoData.specialEffects || [];

    } else if (ammoData.ammoCategory === 'ordnance') {
      // Ordnance completely replaces weapon stats
      base.ap = ammoData.ap;
      base.apFactor = ammoData.damageType;
      base.bd = ammoData.bd;
      base.bdFactor = burst + (bdFactorOverride || '');
      base.specialEffects = ammoData.specialEffects || [];
    }
    // Energy weapons: no stat modification, just power consumption

    return base;
  }

  /**
   * Inflict a wound (critical hit effect) on this actor
   * Wound types: dazed, deafened, blinded, internalDamage, shatteredLimb
   * @param {string} woundType The type of wound
   * @param {string} location The hit location (head, torso, arm, leg)
   * @param {string} source Description of what caused the wound
   */
  async inflictWound(woundType, location = null, source = 'Critical Hit') {
    const validTypes = ['dazed', 'concussion', 'hemorrhage', 'traumaticImpact', 'nerveDamage', 'severeStrain', 'severelyWounded'];
    if (!validTypes.includes(woundType)) {
      console.warn(`Invalid wound type: ${woundType}`);
      return;
    }

    const wounds = [...(this.system.wounds || [])];

    // Check if character already has this wound type (except severelyWounded which can stack)
    const hasDuplicate = woundType !== 'severelyWounded' &&
      wounds.some(w => w.type === woundType);

    let actualWoundType = woundType;
    if (hasDuplicate) {
      // Convert to Severely Wounded instead of duplicating
      actualWoundType = 'severelyWounded';
      ui.notifications.warn(`${this.name} already has ${this._getWoundName(woundType)}! Inflicting Severely Wounded instead.`);
    }

    wounds.push({
      type: actualWoundType,
      location: location,
      source: source,
      timestamp: Date.now(),
      severity: 5 // Default severity rating - requires surgery to reduce to 0 to heal
    });

    // Apply immediate effects based on wound type
    const updates = { "system.wounds": wounds };

    // Hemorrhage causes automatic bleeding
    if (actualWoundType === 'hemorrhage') {
      updates["system.bleeding"] = true;
    }

    await this.update(updates);

    const locationText = location ? ` (${location})` : '';
    ui.notifications.warn(`${this.name} suffers ${this._getWoundName(actualWoundType)}${locationText}!`);

    // Check for death/coma after wound is applied (will be calculated in derived stats)
    // Force a re-render to trigger the checks
    this.prepareData();

    if (this.system.dead) {
      ui.notifications.error(`${this.name} has died from their wounds!`);
    } else if (this.system.coma) {
      ui.notifications.error(`${this.name} has fallen into a coma from their wounds!`);
    }

    return actualWoundType;
  }

  /**
   * Get display name for wound type
   * @param {string} woundType
   * @returns {string}
   */
  _getWoundName(woundType) {
    const woundNames = {
      dazed: 'Dazed',
      concussion: 'Concussion',
      hemorrhage: 'Hemorrhage',
      traumaticImpact: 'Traumatic Impact',
      nerveDamage: 'Nerve Damage',
      severeStrain: 'Severe Strain',
      severelyWounded: 'Severely Wounded'
    };
    return woundNames[woundType] || woundType;
  }

  /**
   * Remove a wound from this actor
   * @param {number} woundIndex The index of the wound to remove
   */
  /**
   * Reduce a wound's severity rating
   * @param {number} woundIndex The index of the wound to reduce
   * @param {number} amount The amount to reduce severity by
   */
  async reduceWoundSeverity(woundIndex, amount) {
    const wounds = foundry.utils.deepClone(this.system.wounds || []);
    if (woundIndex < 0 || woundIndex >= wounds.length) {
      console.warn(`Invalid wound index: ${woundIndex}`);
      return;
    }

    const wound = wounds[woundIndex];
    const currentSeverity = wound.severity ?? 5;
    wound.severity = Math.max(0, currentSeverity - amount);

    // The surgeon may not own the patient (gm-relay.mjs).
    if (!await writePatient(this, { "system.wounds": wounds })) return;
    return wound;
  }

  async healWound(woundIndex) {
    const wounds = foundry.utils.deepClone(this.system.wounds || []);
    if (woundIndex < 0 || woundIndex >= wounds.length) {
      console.warn(`Invalid wound index: ${woundIndex}`);
      return;
    }

    const removedWound = wounds.splice(woundIndex, 1)[0];

    // If hemorrhage is removed, check if bleeding should stop
    const updates = { "system.wounds": wounds };
    if (removedWound.type === 'hemorrhage') {
      // Only stop bleeding if no other hemorrhage wounds exist
      const hasOtherHemorrhage = wounds.some(w => w.type === 'hemorrhage');
      if (!hasOtherHemorrhage) {
        updates["system.bleeding"] = false;
      }
    }

    if (!await writePatient(this, updates)) return;

    ui.notifications.info(`${this.name}'s ${this._getWoundName(removedWound.type)} wound has been healed.`);
    return removedWound;
  }
}
