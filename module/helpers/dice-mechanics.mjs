/**
 * Dice Mechanics Helper
 * Handles Fumble, Stunning Success, and Miraculous Feat special roll outcomes
 *
 * Based on A Time of War rules:
 * - Fumble: Both dice show 1 (snake eyes) = automatic failure
 * - Stunning Success: Both dice show 6 (boxcars) = roll extra d6, keep rolling on 6s
 * - Miraculous Feat: Stunning Success with 3+ consecutive bonus 6s (total=30) = auto-pass
 */
export class DiceMechanics {

  /**
   * Evaluate a 2d6 roll for special mechanics (Fumble, Stunning Success, Miraculous Feat)
   * @param {number[]} diceResults - The two d6 results [die1, die2]
   * @returns {Promise<Object>} - Special roll info
   */
  static async evaluateSpecialRoll(diceResults) {
    const [die1, die2] = diceResults;

    // Check for Fumble (both dice show 1 - snake eyes)
    if (die1 === 1 && die2 === 1) {
      return {
        isFumble: true,
        isStunningSuccess: false,
        isMiraculousFeat: false,
        bonusDice: [],
        bonusTotal: 0,
        displayText: game.i18n.localize("MECHFOUNDRY.Fumble")
      };
    }

    // Check for Stunning Success (both dice show 6 - boxcars)
    if (die1 === 6 && die2 === 6) {
      const bonusDice = [];
      let currentRoll = 6;
      let sixCount = 0;

      // Keep rolling while we get 6s, capped at 3 bonus 6s. Per the rules the
      // maximum unmodified total is 30 (5 sixes: the boxcars plus 3 bonus 6s).
      while (currentRoll === 6 && sixCount < 3) {
        const bonusRoll = await new Roll("1d6").evaluate();
        currentRoll = bonusRoll.total;
        bonusDice.push(currentRoll);
        if (currentRoll === 6) sixCount++;
      }

      const bonusTotal = bonusDice.reduce((sum, d) => sum + d, 0);

      // Miraculous Feat: 3+ consecutive bonus 6s from the start (total 30).
      let consecutiveSixes = 0;
      for (const d of bonusDice) {
        if (d === 6) consecutiveSixes++;
        else break;
      }
      const isMiraculousFeat = consecutiveSixes >= 3;

      return {
        isFumble: false,
        isStunningSuccess: true,
        isMiraculousFeat: isMiraculousFeat,
        bonusDice: bonusDice,
        bonusTotal: bonusTotal,
        displayText: game.i18n.localize(isMiraculousFeat ? "MECHFOUNDRY.MiraculousFeat" : "MECHFOUNDRY.StunningSuccess")
      };
    }

    // Normal roll - no special mechanics
    return {
      isFumble: false,
      isStunningSuccess: false,
      isMiraculousFeat: false,
      bonusDice: [],
      bonusTotal: 0,
      displayText: null
    };
  }

  /**
   * Determine final success considering special mechanics
   * @param {number} rollTotal - Original 2d6 + modifiers total
   * @param {number} targetNumber - Target number to beat
   * @param {Object} specialRoll - Result from evaluateSpecialRoll
   * @returns {Object} - Final success/failure info with adjusted totals
   */
  static determineSuccess(rollTotal, targetNumber, specialRoll) {
    // Fumble always fails, regardless of modifiers
    if (specialRoll.isFumble) {
      return {
        success: false,
        autoResult: true,
        finalTotal: rollTotal,
        mos: rollTotal - targetNumber // Still calculate MoS for reference
      };
    }

    // Miraculous Feat always succeeds (if physically possible)
    if (specialRoll.isMiraculousFeat) {
      const finalTotal = rollTotal + specialRoll.bonusTotal;
      return {
        success: true,
        autoResult: true,
        finalTotal: finalTotal,
        mos: finalTotal - targetNumber
      };
    }

    // Stunning Success - add bonus dice to total, then check normally
    if (specialRoll.isStunningSuccess) {
      const finalTotal = rollTotal + specialRoll.bonusTotal;
      return {
        success: finalTotal >= targetNumber,
        autoResult: false,
        finalTotal: finalTotal,
        mos: finalTotal - targetNumber
      };
    }

    // Normal roll - standard success check
    return {
      success: rollTotal >= targetNumber,
      autoResult: false,
      finalTotal: rollTotal,
      mos: rollTotal - targetNumber
    };
  }

  /**
   * Format bonus dice for display
   * @param {number[]} bonusDice - Array of bonus die results
   * @returns {string} - Formatted string like "+6, +6, +3"
   */
  static formatBonusDice(bonusDice) {
    if (!bonusDice || bonusDice.length === 0) return '';
    return bonusDice.map(d => `+${d}`).join(', ');
  }
}

/** Post a chat message with the chat log's current visibility (public, GM only, blind, self). */
export function postRoll(data) {
  let messageMode;
  try { messageMode = game.settings.get("core", "messageMode"); } catch { /* setting unavailable: public */ }
  return ChatMessage.create(data, messageMode ? { messageMode } : {});
}
