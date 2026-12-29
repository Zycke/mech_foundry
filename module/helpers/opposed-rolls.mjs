/**
 * Opposed Roll Helper
 * Handles targeting, opposed roll resolution, hit locations, and damage calculations
 */

import { DiceMechanics } from './dice-mechanics.mjs';
import { ItemEffectsHelper } from './effects-helper.mjs';
import { getSkillLevelFromXP } from './xp-math.mjs';

export class OpposedRollHelper {

  /**
   * Get the first targeted token
   * @returns {Token|null} The first targeted token or null
   */
  static getTarget() {
    const targets = game.user.targets;
    if (targets.size === 0) return null;
    return targets.first();
  }

  /**
   * Get defense skill options for a defender
   * @param {Actor} actor The defending actor
   * @returns {Array} Array of defense options
   */
  static getDefenseSkillOptions(actor) {
    const options = [];

    // Find Melee Weapons skill
    const meleeWeapons = actor.items.find(i =>
      i.type === 'skill' &&
      i.name.toLowerCase().includes('melee weapons')
    );
    if (meleeWeapons) {
      const level = getSkillLevelFromXP(meleeWeapons.system.xp);
      if (level >= 0) {
        options.push({
          id: meleeWeapons.id,
          name: meleeWeapons.name,
          level: level,
          type: 'skill'
        });
      }
    }

    // Find Martial Arts skill
    const martialArts = actor.items.find(i =>
      i.type === 'skill' &&
      i.name.toLowerCase().includes('martial arts')
    );
    if (martialArts) {
      const level = getSkillLevelFromXP(martialArts.system.xp);
      if (level >= 0) {
        options.push({
          id: martialArts.id,
          name: martialArts.name,
          level: level,
          type: 'skill'
        });
      }
    }

    // RFL + DEX attribute check (always available as fallback)
    const rfl = actor.system.attributes.rfl?.total || 0;
    const dex = actor.system.attributes.dex?.total || 0;
    options.push({
      id: 'attribute',
      name: "RFL+DEX Save (TN 18)",
      type: 'attribute',
      attrs: ['rfl', 'dex'],
      total: rfl + dex
    });

    // Option to decline defense
    options.push({
      id: 'decline',
      name: "Do Not Defend",
      type: 'decline'
    });

    return options;
  }

  /**
   * Resolve melee opposed roll outcome
   * @param {Object} attackerResult {success, mos, roll}
   * @param {Object} defenderResult {success, mos, roll, declined}
   * @returns {Object} Resolution result
   */
  static resolveMeleeOpposed(attackerResult, defenderResult) {
    const result = {
      outcome: null,
      attackerDealsDefenderDamage: false,
      defenderDealsAttackerDamage: false,
      defenderChoice: false,
      description: ""
    };

    // Declined defense = auto-fail with MoS -3
    if (defenderResult.declined) {
      defenderResult.success = false;
      defenderResult.mos = -3;
    }

    const attackerSuccess = attackerResult.success;
    const defenderSuccess = defenderResult.success;
    const attackerMoS = attackerResult.mos;
    const defenderMoS = defenderResult.mos;

    // Both succeed
    if (attackerSuccess && defenderSuccess) {
      // Tie goes to defender
      if (attackerMoS === defenderMoS) {
        result.outcome = "tie";
        result.description = "Tie - Defender blocks the attack!";
        return result;
      }

      // Attacker MoS > defender MoS - attacker hits
      if (attackerMoS > defenderMoS) {
        result.outcome = "attacker_hits";
        result.attackerDealsDefenderDamage = true;
        result.description = "Attacker lands the blow!";
        return result;
      }

      // Defender MoS > attacker MoS - defender chooses
      if (defenderMoS > attackerMoS) {
        result.outcome = "defender_choice";
        result.defenderChoice = true;
        result.description = "Defender has the advantage - choose to block or counter-attack!";
        return result;
      }
    }

    // Attacker succeeds, defender fails - attacker hits
    if (attackerSuccess && !defenderSuccess) {
      result.outcome = "attacker_hits";
      result.attackerDealsDefenderDamage = true;
      result.description = "Attacker lands the blow!";
      return result;
    }

    // Attacker fails, defender succeeds - counterstrike
    if (!attackerSuccess && defenderSuccess) {
      result.outcome = "counterstrike";
      result.defenderDealsAttackerDamage = true;
      result.description = "Defender counterstrikes!";
      return result;
    }

    // Both fail - mutual miss
    if (!attackerSuccess && !defenderSuccess) {
      result.outcome = "mutual_miss";
      result.description = "Both combatants miss.";
      return result;
    }

    return result;
  }

  /**
   * Roll hit location using 2d6 table
   * @returns {Promise<Object>} Hit location result
   */
  static async rollHitLocation() {
    const roll = await new Roll("2d6").evaluate();
    const total = roll.total;
    let location, displayLocation, armorLocation;
    let subRoll = null;

    if (total <= 2) {
      location = "head";
      displayLocation = "Head";
      armorLocation = "head";
    } else if (total === 3) {
      location = "leftFoot";
      displayLocation = "Left Foot";
      armorLocation = "legs";
    } else if (total === 4) {
      location = "leftHand";
      displayLocation = "Left Hand";
      armorLocation = "arms";
    } else if (total === 5) {
      location = "leftArm";
      displayLocation = "Left Arm";
      armorLocation = "arms";
    } else if (total === 6 || total === 8) {
      // Torso - roll 1d6 for chest vs abdomen
      const torsoRoll = await new Roll("1d6").evaluate();
      subRoll = torsoRoll.total;
      if (torsoRoll.total <= 4) {
        location = "chest";
        displayLocation = "Chest";
      } else {
        location = "abdomen";
        displayLocation = "Abdomen";
      }
      armorLocation = "torso";
    } else if (total === 7) {
      location = "legs";
      displayLocation = "Legs";
      armorLocation = "legs";
    } else if (total === 9) {
      location = "rightArm";
      displayLocation = "Right Arm";
      armorLocation = "arms";
    } else if (total === 10) {
      location = "rightHand";
      displayLocation = "Right Hand";
      armorLocation = "arms";
    } else if (total === 11) {
      location = "rightFoot";
      displayLocation = "Right Foot";
      armorLocation = "legs";
    } else { // 12+
      location = "head";
      displayLocation = "Head";
      armorLocation = "head";
    }

    return {
      roll: total,
      subRoll: subRoll,
      location,
      displayLocation,
      armorLocation
    };
  }

  /**
   * Create a hit location result from an aimed shot selection
   * @param {string} aimedLocation The aimed body part
   * @returns {Object} Hit location result matching rollHitLocation format
   */
  static getAimedHitLocation(aimedLocation) {
    const locationMap = {
      head: { location: 'head', displayLocation: 'Head (Aimed)', armorLocation: 'head' },
      chest: { location: 'chest', displayLocation: 'Chest (Aimed)', armorLocation: 'torso' },
      abdomen: { location: 'abdomen', displayLocation: 'Abdomen (Aimed)', armorLocation: 'torso' },
      arm: { location: 'rightArm', displayLocation: 'Arm (Aimed)', armorLocation: 'arms' },
      leg: { location: 'legs', displayLocation: 'Legs (Aimed)', armorLocation: 'legs' },
      hand: { location: 'rightHand', displayLocation: 'Hand (Aimed)', armorLocation: 'arms' },
      foot: { location: 'rightFoot', displayLocation: 'Foot (Aimed)', armorLocation: 'legs' }
    };

    const mapped = locationMap[aimedLocation] || locationMap.chest;
    return {
      roll: '—',
      subRoll: null,
      location: mapped.location,
      displayLocation: mapped.displayLocation,
      armorLocation: mapped.armorLocation
    };
  }

  /** Damage type ('m', 'b', 'e', 'x') of an AP Factor letter. */
  static damageTypeOf(apFactor, fallback = 'm') {
    return { M: 'm', B: 'b', E: 'e', X: 'x' }[apFactor] || fallback;
  }

  /**
   * Calculate damage after armor reduction (no location multiplier: blasts)
   * @param {number} damage Raw damage amount
   * @param {number} ap Armor penetration
   * @param {string} damageType 'm', 'b', 'e', or 'x'
   * @param {Actor} targetActor The target
   * @param {string} armorLocation The armor location
   * @returns {Object} Damage calculation result
   */
  static calculateDamageAfterArmor(damage, ap, damageType, targetActor, armorLocation) {
    const bar = targetActor.getBAR(damageType, armorLocation);
    const effectiveArmor = Math.max(0, bar - ap);
    const finalDamage = Math.max(0, damage - effectiveArmor);

    return {
      originalDamage: damage,
      armorValue: bar,
      apValue: ap,
      effectiveArmor,
      finalDamage,
      absorbed: damage - finalDamage,
      damageType,
      armorLocation
    };
  }

  /**
   * Resolve a hit on a character: location, armor and wound effect.
   * @param {Object} damage  From calculateMeleeDamage or a ranged attack ({ isSubduing, standardDamage, fatigueDamage, ap, damageType })
   * @param {Actor} target   The character hit
   * @param {number[]} diceResults The attack's dice (doubles cause a wound)
   * @param {Object} o
   * @param {Token|null} o.targetToken   The target's token, so an unlinked one takes its own damage
   * @param {string|null} o.aimedLocation Aimed shot location, if any
   * @returns {Promise<Object>} What the card shows, and { standard, fatigue, raw }: exactly what Apply Damage applies
   */
  static async resolveHit(damage, target, diceResults, { targetToken = null, aimedLocation = null } = {}) {
    const hitLocation = aimedLocation ? this.getAimedHitLocation(aimedLocation) : await this.rollHitLocation();
    const raw = damage.isSubduing ? damage.fatigueDamage : damage.standardDamage;
    const armorCalc = this.calculateDamageWithLocation(raw, damage.ap, damage.damageType, target, hitLocation.armorLocation, hitLocation.location);
    let standard = damage.isSubduing ? 0 : armorCalc.finalDamage;
    // A standard hit that gets through also causes 1 Fatigue.
    let fatigue = damage.isSubduing || armorCalc.finalDamage <= 0 ? armorCalc.finalDamage : 1;

    // Wound effects: doubles on a successful attack that does damage
    const isDoubles = this.isDoubles(diceResults);
    let woundEffect = null;
    if (isDoubles && armorCalc.finalDamage > 0) {
      woundEffect = await this.rollWoundEffect();
      standard += woundEffect.additionalStandard;
      fatigue += woundEffect.additionalFatigue;
    }

    return {
      hitLocation, armorCalc, woundEffect, isDoubles, standard, fatigue, raw,
      damageTypeName: this.getDamageTypeName(damage.damageType),
      actorId: target.id,
      tokenId: targetToken?.document?.id || targetToken?.id || null,
      sceneId: canvas.scene?.id || null
    };
  }

  /**
   * Calculate melee damage
   * @param {Actor} attacker The attacking actor
   * @param {Item|null} weapon The weapon item (null for unarmed)
   * @param {number} mos Margin of Success
   * @returns {Object} Damage calculation
   */
  static calculateMeleeDamage(attacker, weapon, mos) {
    const str = attacker.system.attributes.str?.total ?? 5;
    const baseDamage = weapon?.system.bd || 0;
    const ap = weapon?.system.ap || 0;
    const apFactor = weapon?.system.apFactor || 'M';
    const itemDamage = ItemEffectsHelper.getDamageModifier(attacker, 'melee', weapon?.id).totalBonus;

    const strDamage = Math.ceil(str / 4);
    const mosDamage = Math.ceil(mos * 0.25);
    const amount = Math.max(0, baseDamage + strDamage + mosDamage + itemDamage);

    // Unarmed or subduing: all fatigue. Armed: standard damage + 1 fatigue.
    const isSubduing = !!weapon?.system.subduing || String(weapon?.system.bdFactor || '').toUpperCase().includes('D') || baseDamage === 0;
    const standardDamage = isSubduing ? 0 : amount;
    const fatigueDamage = isSubduing ? amount : amount > 0 ? 1 : 0;
    const damageType = this.damageTypeOf(apFactor);

    return {
      standardDamage,
      fatigueDamage,
      baseDamage,
      strDamage,
      mosDamage,
      itemDamage,
      ap,
      apFactor,
      damageType,
      isSubduing,
      weaponName: weapon?.name || "Unarmed"
    };
  }

  /**
   * Get defender's melee weapon for counterstrike
   * @param {Actor} actor The defender
   * @returns {Item|null} The equipped melee weapon or null for unarmed
   */
  static getDefenderWeapon(actor) {
    const meleeWeapon = actor.items.find(i =>
      i.type === 'weapon' &&
      i.system.weaponType === 'melee' &&
      i.isEquipped
    );
    return meleeWeapon || null;
  }

  /**
   * Resolve the defending actor from prompt data, preferring the token's actor
   * so that unlinked tokens use their own (per-token) data rather than the
   * shared prototype actor.
   * @param {Object} data Dialog/prompt data (targetTokenId, sceneId, targetActorId)
   * @returns {Actor|null}
   */
  static resolveTargetActor(data) {
    if (data.targetTokenId) {
      const scene = data.sceneId ? game.scenes.get(data.sceneId) : game.scenes.current;
      const tokenDoc = scene?.tokens.get(data.targetTokenId);
      if (tokenDoc?.actor) return tokenDoc.actor;
    }
    return game.actors.get(data.targetActorId) || null;
  }

  /**
   * Show defender dialog for skill selection
   * @param {Object} data Dialog data
   * @returns {Promise<Object>} Defense roll result
   */
  static async showDefenderDialog(data) {
    const actor = this.resolveTargetActor(data);
    if (!actor) {
      return { declined: true, mos: -3, success: false };
    }

    const options = this.getDefenseSkillOptions(actor);

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/mech-foundry/templates/dialog/defender-prompt.hbs",
      {
        attackerName: data.attackerName,
        weaponName: data.weaponName || "Melee Attack",
        options: options
      }
    );

    // Store reference to options for use in callback
    const defenseOptions = options;
    const helper = this;

    return new Promise((resolve) => {
      let resolved = false;

      const dialog = new Dialog({
        title: "Defend Against Attack",
        content: content,
        buttons: {
          defend: {
            icon: '<i class="fas fa-shield-alt"></i>',
            label: "Defend",
            callback: async (html) => {
              if (resolved) return;
              resolved = true;

              // Get the form element - html is a jQuery object wrapping the dialog content
              const formElement = html[0].querySelector('form.defender-prompt-dialog');

              let selectedOption = null;
              let modifier = 0;

              if (formElement) {
                // Use FormData to extract values
                const formData = new FormData(formElement);
                selectedOption = formData.get('defenseOption');
                modifier = parseInt(formData.get('modifier')) || 0;
              }

              // Fallback: try direct query
              if (!selectedOption) {
                const checked = html[0].querySelector('input[name="defenseOption"]:checked');
                selectedOption = checked?.value;
              }

              // Fallback: try jQuery on entire html
              if (!selectedOption) {
                selectedOption = html.find('input[name="defenseOption"]:checked').val();
              }

              // Final fallback: use first non-decline option
              if (!selectedOption && defenseOptions.length > 0) {
                const firstNonDecline = defenseOptions.find(o => o.type !== 'decline');
                selectedOption = firstNonDecline ? firstNonDecline.id : defenseOptions[0].id;
              }

              const defenseResult = await helper._makeDefenseRoll(
                actor,
                selectedOption,
                modifier,
                defenseOptions
              );

              resolve(defenseResult);
            }
          }
        },
        default: "defend",
        close: () => {
          // If closed without clicking button, treat as declined
          if (!resolved) {
            resolved = true;
            resolve({ declined: true, mos: -3, success: false });
          }
        }
      }, { width: 400 });

      dialog.render(true);
    });
  }

  /**
   * Make a defense roll
   * @param {Actor} actor The defending actor
   * @param {string} optionId The selected option ID
   * @param {number} modifier Additional modifier
   * @param {Array} options Available options
   * @returns {Promise<Object>} Roll result
   */
  static async _makeDefenseRoll(actor, optionId, modifier, options) {
    const option = options.find(o => o.id === optionId);

    if (!option || option.type === 'decline') {
      return { declined: true, mos: -3, success: false };
    }

    if (option.type === 'attribute') {
      // RFL + DEX attribute check (TN 18)
      return this._rollAttributeDefense(actor, modifier);
    }

    // Skill roll
    return this._rollSkillDefense(actor, option.id, modifier);
  }

  /**
   * Roll an attribute-based defense (RFL + DEX, TN 18)
   * @param {Actor} actor The defending actor
   * @param {number} modifier Additional modifier
   * @returns {Promise<Object>} Roll result
   */
  static async _rollAttributeDefense(actor, modifier) {
    const rfl = actor.system.attributes.rfl?.total || 0;
    const dex = actor.system.attributes.dex?.total || 0;
    const injuryMod = actor.system.injuryModifier || 0;
    const fatigueMod = actor.system.fatigueModifier || 0;

    const totalMod = rfl + dex + injuryMod + fatigueMod + modifier;
    const targetNumber = 18;

    const roll = await new Roll(`2d6 + ${totalMod}`).evaluate();
    const diceResults = roll.dice[0].results.map(r => r.result);

    // Check for special roll mechanics (Fumble, Stunning Success, Miraculous Feat)
    const specialRoll = await DiceMechanics.evaluateSpecialRoll(diceResults);
    const successInfo = DiceMechanics.determineSuccess(roll.total, targetNumber, specialRoll);

    const success = successInfo.success;
    const mos = successInfo.mos;
    const finalTotal = successInfo.finalTotal;

    return {
      type: 'attribute',
      name: "RFL+DEX Save (TN 18)",
      roll: roll,
      total: finalTotal,
      rawTotal: roll.total,
      targetNumber: targetNumber,
      success: success,
      mos: mos,
      diceResults: diceResults,
      modifier: totalMod,
      declined: false,
      specialRoll: specialRoll
    };
  }

  /**
   * Roll a skill-based defense
   * @param {Actor} actor The defending actor
   * @param {string} skillId The skill item ID
   * @param {number} modifier Additional modifier
   * @returns {Promise<Object>} Roll result
   */
  static async _rollSkillDefense(actor, skillId, modifier) {
    const skill = actor.items.get(skillId);
    if (!skill || skill.type !== 'skill') {
      return { declined: true, mos: -3, success: false };
    }

    const targetNumber = skill.system.targetNumber || 7;
    const { level: skillLevel, linkMod, effectMod } = actor.getSkillModifiers(skill);

    const injuryMod = actor.system.injuryModifier || 0;
    const fatigueMod = actor.system.fatigueModifier || 0;

    const totalMod = skillLevel + linkMod + effectMod + injuryMod + fatigueMod + modifier;

    const roll = await new Roll(`2d6 + ${totalMod}`).evaluate();
    const diceResults = roll.dice[0].results.map(r => r.result);

    // Check for special roll mechanics (Fumble, Stunning Success, Miraculous Feat)
    const specialRoll = await DiceMechanics.evaluateSpecialRoll(diceResults);
    const successInfo = DiceMechanics.determineSuccess(roll.total, targetNumber, specialRoll);

    const success = successInfo.success;
    const mos = successInfo.mos;
    const finalTotal = successInfo.finalTotal;

    return {
      type: 'skill',
      name: skill.name,
      skillId: skillId,
      roll: roll,
      total: finalTotal,
      rawTotal: roll.total,
      targetNumber: targetNumber,
      success: success,
      mos: mos,
      diceResults: diceResults,
      modifier: totalMod,
      skillLevel: skillLevel,
      linkMod: linkMod,
      declined: false,
      specialRoll: specialRoll
    };
  }

  /**
   * Generate a unique roll ID
   * @returns {string}
   */
  static generateRollId() {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Get damage type display name
   * @param {string} damageType Single letter code (m, b, e, x)
   * @returns {string} Localized display name
   */
  static getDamageTypeName(damageType) {
    const keys = {
      'm': "MECHFOUNDRY.DamageType.Melee",
      'b': "MECHFOUNDRY.DamageType.Ballistic",
      'e': "MECHFOUNDRY.DamageType.Energy",
      'x': "MECHFOUNDRY.DamageType.Explosive"
    };
    const key = keys[damageType];
    return key ? game.i18n.localize(key) : String(damageType).toUpperCase();
  }

  /**
   * Get damage multiplier based on hit location
   * Per "A Time of War" rules, damage is modified based on where the hit lands
   * @param {string} location The specific hit location
   * @returns {Object} Multiplier info with value and display name
   */
  static getLocationDamageMultiplier(location) {
    const multipliers = {
      'head': { value: 2.0, display: 'x2' },
      'chest': { value: 1.0, display: 'x1' },
      'abdomen': { value: 1.0, display: 'x1' },
      'leftArm': { value: 0.5, display: 'x0.5' },
      'rightArm': { value: 0.5, display: 'x0.5' },
      'leftHand': { value: 0.25, display: 'x0.25' },
      'rightHand': { value: 0.25, display: 'x0.25' },
      'legs': { value: 0.75, display: 'x0.75' },
      'leftFoot': { value: 0.25, display: 'x0.25' },
      'rightFoot': { value: 0.25, display: 'x0.25' }
    };
    return multipliers[location] || { value: 1.0, display: 'x1' };
  }

  /**
   * Calculate damage after armor reduction AND location multiplier
   * @param {number} damage Raw damage amount
   * @param {number} ap Armor penetration
   * @param {string} damageType 'm', 'b', 'e', or 'x'
   * @param {Actor} targetActor The target
   * @param {string} armorLocation The armor location (head, torso, arms, legs)
   * @param {string} specificLocation The specific hit location (head, chest, leftArm, etc.)
   * @returns {Object} Damage calculation result with location modifier applied
   */
  static calculateDamageWithLocation(damage, ap, damageType, targetActor, armorLocation, specificLocation) {
    const bar = targetActor.getBAR(damageType, armorLocation);
    const effectiveArmor = Math.max(0, bar - ap);
    const damageAfterArmor = Math.max(0, damage - effectiveArmor);

    // Apply location damage multiplier (round up per rules)
    const locationMod = this.getLocationDamageMultiplier(specificLocation);
    const finalDamage = Math.ceil(damageAfterArmor * locationMod.value);

    return {
      originalDamage: damage,
      armorValue: bar,
      apValue: ap,
      effectiveArmor,
      damageAfterArmor,
      locationMultiplier: locationMod.value,
      locationMultiplierDisplay: locationMod.display,
      finalDamage,
      absorbed: damage - damageAfterArmor,
      damageType,
      armorLocation,
      specificLocation
    };
  }

  /**
   * Roll on the Specific Wound Effects table
   * Called when attack roll is doubles AND damage is dealt
   * @returns {Promise<Object>} Wound effect result
   */
  static async rollWoundEffect() {
    const roll = await new Roll("1d6").evaluate();
    const result = roll.total;

    const effects = {
      1: {
        name: 'Dazed',
        type: 'dazed',
        description: 'Character suffers 1D6 additional Fatigue damage',
        automated: true,
        fatigueRoll: true,
        isWound: true,
        capacityPenalty: 1
      },
      2: {
        name: 'Concussion',
        type: 'concussion',
        description: 'Character suffers -2 to INT and WIL attribute modifiers',
        automated: true,
        isWound: true,
        attributePenalties: { int: -2, wil: -2 },
        capacityPenalty: 1
      },
      3: {
        name: 'Hemorrhage',
        type: 'hemorrhage',
        description: 'Character begins bleeding uncontrollably',
        automated: true,
        causesBleeding: true,
        isWound: true,
        capacityPenalty: 1
      },
      4: {
        name: 'Traumatic Impact',
        type: 'traumaticImpact',
        description: 'Character suffers 1D6 additional Standard damage',
        automated: true,
        standardRoll: true,
        isWound: true,
        capacityPenalty: 1
      },
      5: {
        name: 'Nerve Damage',
        type: 'nerveDamage',
        description: 'Character suffers -2 to DEX and RFL attribute modifiers',
        automated: true,
        isWound: true,
        attributePenalties: { dex: -2, rfl: -2 },
        capacityPenalty: 1
      },
      6: {
        name: 'Severe Strain',
        type: 'severeStrain',
        description: 'Character suffers -50% to all movement rates',
        automated: true,
        isWound: true,
        movementPenalty: 0.5,
        capacityPenalty: 1
      }
    };

    const effect = effects[result];

    // Roll additional damage if applicable
    let additionalFatigue = 0;
    let additionalStandard = 0;
    let additionalRoll = null;

    if (effect.fatigueRoll) {
      additionalRoll = await new Roll("1d6").evaluate();
      additionalFatigue = additionalRoll.total;
    } else if (effect.standardRoll) {
      additionalRoll = await new Roll("1d6").evaluate();
      additionalStandard = additionalRoll.total;
    }

    return {
      roll: result,
      ...effect,
      additionalFatigue,
      additionalStandard,
      additionalRoll: additionalRoll ? additionalRoll.total : null
    };
  }

  /**
   * Check if attack roll is doubles (both dice show same value)
   * @param {Array} diceResults Array of individual dice results
   * @returns {boolean} True if doubles
   */
  static isDoubles(diceResults) {
    if (!diceResults || diceResults.length < 2) return false;
    return diceResults[0] === diceResults[1];
  }
}
