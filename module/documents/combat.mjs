import { leaderOf, leaderOut } from "../helpers/tw-leader.mjs";
import { shedEndPhase } from "../helpers/tw-shed.mjs";
import { refuelEndPhase } from "../helpers/tw-refuel.mjs";
import { landDrops } from "../helpers/tw-drop.mjs";
import { landUpshots } from "../helpers/tw-upfire.mjs";
import { missilesStrike } from "../helpers/tw-missiles.mjs";
import { follows } from "../helpers/tw-squad.mjs";
import { rollsOwed } from "../helpers/tw-orders.mjs";
import { groundRollsOwed } from "../helpers/tw-ground-orders.mjs";
import { moveRocks } from "../helpers/tw-rocks.mjs";
import { gravityEndPhase } from "../helpers/tw-planet.mjs";
import { dockingEndPhase, resolveRams } from "../helpers/tw-contact.mjs";
import { boardingEndPhase } from "../helpers/tw-boarding.mjs";
import { spiritRolls } from "../helpers/spirit.mjs";
import { pendingPSR, psrLine, queuePSR } from "../helpers/tw-psr.mjs";
import { consciousnessChecks, endPhaseRecovery } from "../helpers/tw-falls.mjs";
import { movementPSRReasons } from "../helpers/tw-movement.mjs";
import { heatResolvedThisTurn, resolveMechHeat } from "../helpers/tw-combat.mjs";
import { endPhaseAero, resolveAeroHeat } from "../helpers/tw-aero-flight.mjs";
import { flies, isAero } from "../helpers/tw-aero.mjs";
import { landed } from "../helpers/tw-ship.mjs";
import { groundHeatPhase, spreadFires, tryUnstick } from "../helpers/tw-ground.mjs";
import { taserPhase } from "../helpers/tw-taser.mjs";
import { thinSmoke } from "../helpers/tw-smoke.mjs";
import { floodPhase } from "../helpers/tw-water.mjs";
import { lowestFirst, oneAtATime } from "../helpers/tw-phase-lock.mjs";
import { landArtillery } from "../helpers/tw-artillery.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";
import { currentTurnKey } from "../helpers/tw-turn.mjs";
import { straightenTorsos } from "../helpers/tw-facing.mjs";
import { probeSweep } from "../helpers/tw-hidden.mjs";
import { industrialEndPhase } from "../helpers/tw-industrial.mjs";
import { airBattle, airEndPhase, airState, flightRank, hasFlown } from "../helpers/tw-air.mjs";
import { flakChecks } from "../helpers/tw-wings.mjs";
import { registerRelayHandler, relayRequest } from "../helpers/gm-relay.mjs";

/** Unit actor types whose initiative is their linked pilot / crew character's. */
const UNIT_TYPES = new Set(['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech', 'battle_armor', 'infantry', 'naval_ship']);

/**
 * The actor whose A Time of War traits and attributes govern initiative: a
 * combat unit uses its linked pilot / crew character; anything else itself.
 * @param {Actor} actor
 */
export function initiativeActor(actor) {
  if (!actor || !UNIT_TYPES.has(actor.type)) return actor;
  const crew = actor.system?.pilot || actor.system?.crew || {};
  const c = (crew.actorId && game.actors?.get(crew.actorId)) || null;
  return c && !(leaderOf(actor) && leaderOut(c)) ? c : actor;
}

/** Does this actor (or a unit's linked warrior) have the Combat Sense trait? One still being paid for (4 TP, 400 XP) doesn't work yet. */
export function hasCombatSense(actor) {
  const a = initiativeActor(actor);
  return !!a?.items?.some(i => i.type === 'trait' && i.name.toLowerCase().includes('combat sense') && !(i.system?.xp > 0 && i.system.xp < 400));
}

/**
 * Extend the base Combat document for the Mech Foundry system.
 *
 * A Time of War breaks initiative ties in favor of the higher Reflexes (RFL)
 * score (kept with the roll, so that every client sorts alike). Foundry determines turn order through {@link Combat#_sortCombatants},
 * so the tiebreak must live there — sorting the derived `combat.turns` array
 * elsewhere has no persistent effect.
 *
 * @extends {Combat}
 */
export class MechFoundryCombat extends Combat {

  /** Total Warfare turn phase order. */
  static TW_PHASES = ['Initiative', 'Movement', 'Weapon Attack', 'Physical Attack', 'Heat', 'End'];

  get phaseIndex() { return this.getFlag('mech-foundry', 'phase') ?? 0; }
  get phaseName() { return MechFoundryCombat.TW_PHASES[this.phaseIndex] || 'Initiative'; }

  /** Do combat units take part? (A characters-only fight has turns and rounds, but no phases to step through.) */
  get hasUnits() { return this.combatants.some(c => UNIT_TYPES.has(c.actor?.type)); }

  /** Is no combatant left to act after the current one? */
  get isLastTurn() { return this._nextIndex() < 0; }

  /** Whose turn comes after this one in the phase (an index), or -1. Nobody in flight is passed over: a craft still to fly has its turn, wherever in the order it stands. */
  _nextIndex() {
    const skip = this.settings?.skipDefeated, can = (c) => !(skip && c.isDefeated) && !this.isIdle(c), later = this.turns.findIndex((c, i) => i > (this.turn ?? -1) && can(c));
    return later >= 0 || !oneAtATime() ? later : this.turns.findIndex((c, i) => i !== this.turn && can(c) && this.owesFlight(c));
  }
  /** Does it still have to fly this turn? What is up in the air or in space can't stand still. */
  owesFlight(c) {
    const air = airBattle(this), state = c?.actor && air.on && air.mode === 'fly' && this.phaseName === 'Movement' && flies(c.actor) && !landed(c.actor) ? airState(c.actor, this) : null;
    return !!state && !state.docked && !hasFlown(c.actor) && !unitDestroyed(c.actor);
  }

  /**
   * Has this combatant nothing to do in the phase? What flies has no physical attacks; a docked ship moves with the
   * other, and what has just left a ship may have flown already; and in the quick air battle everybody's flying is settled together.
   */
  isIdle(c, phase = this.phaseName) {
    const a = c?.actor;
    if (!flies(a) || landed(a) || !['Movement', 'Weapon Attack', 'Physical Attack'].includes(phase)) return false;
    if (airBattle(this).on && airBattle(this).mode === 'fly' && follows(a)) return true; // (its squadron has one turn: the leader's)
    if (phase === 'Weapon Attack') return false;
    if (phase === 'Physical Attack') return true;
    const air = airBattle(this), state = airState(a, this);
    return air.on && !!state && (air.mode === 'quick' || !!state.docked || hasFlown(a));
  }

  /** The first turn of a phase. */
  _firstTurn(phase) {
    const skip = this.settings?.skipDefeated, can = (idle) => this.turns.findIndex(c => !(skip && c.isDefeated) && !(idle && this.isIdle(c, phase))), i = can(true);
    return Math.max(0, i >= 0 ? i : can(false));
  }

  /**
   * With combat units, every combatant acts once per phase: ending the last
   * turn moves on to the next phase (and from the End Phase to the next round).
   * That writes to units and combatants a player may not own, so a player's
   * client has the GM's do it.
   * @override
   */
  async nextTurn() {
    if (!this.started || !this.hasUnits) return super.nextTurn();
    // A craft that hasn't flown: its turn isn't over by mistake.
    if (oneAtATime() && this.combatant && this.owesFlight(this.combatant) && !await (await import("../helpers/tw-air.mjs")).askUnflown(this.combatant)) return this;
    if (!this.isLastTurn) {
      // Past those with nothing to do in one step: after the first the turn may no longer be this user's to pass on.
      const skip = this.settings?.skipDefeated, from = (this.turn ?? -1) + 1, usual = this.turns.findIndex((c, i) => i >= from && !(skip && c.isDefeated)), next = this._nextIndex();
      if (next === usual) return super.nextTurn();
      await this.update({ round: this.round, turn: next }, { direction: 1 });
      return this;
    }
    if (game.user.isGM) await this.nextPhase();
    else if (!await relayRequest('combatNextPhase', { combatId: this.id, round: this.round, turn: this.turn, phase: this.phaseIndex })) {
      ui.notifications.warn(`That was the last turn of the ${this.phaseName} Phase. The GM needs to start the next phase.`);
    }
    return this;
  }

  /** Advance to the next Total Warfare phase, rolling into the next round after End. */
  async nextPhase() {
    if (this._changingPhase) return; // a second click while the first is still resolving
    this._changingPhase = true;
    try { return await this._nextPhase(); } finally { this._changingPhase = false; }
  }

  async _nextPhase() {
    // Leaving the Movement Phase: queue the end-of-movement Piloting Skill Rolls
    // for 'Mechs that ran or jumped on damaged legs / gyros.
    if (this.phaseName === 'Movement') { await this._queueMovementPSRs(); await probeSweep(this); await missilesStrike(this); await landDrops(this); }
    if (this.phaseName === 'Weapon Attack' && airBattle(this).on) await rollsOwed(this);
    if (['Weapon Attack', 'Physical Attack'].includes(this.phaseName)) await groundRollsOwed(this);
    await consciousnessChecks(this);
    if (airBattle(this).on) await flakChecks(this);
    if (airBattle(this).on && airBattle(this).mode === 'fly' && this.phaseName === 'Weapon Attack') await resolveRams(this);
    // Initiative is rolled once and kept: nobody leaves its phase without one.
    if (this.phaseName === 'Initiative' && this.hasUnits) await this._rollMissingInitiative();
    const i = this.phaseIndex + 1;
    if (i >= MechFoundryCombat.TW_PHASES.length) return this.nextRound();
    // The phase starts with the first combatant (whose turn that is may depend on the phase).
    if (lowestFirst(MechFoundryCombat.TW_PHASES[i]) !== lowestFirst(this.phaseName) || (airBattle(this).on && [MechFoundryCombat.TW_PHASES[i], this.phaseName].includes('Movement'))) { await this.update({ 'flags.mech-foundry.phase': i }); this.setupTurns?.(); }
    const first = this._firstTurn(MechFoundryCombat.TW_PHASES[i]);
    await this.update({ 'flags.mech-foundry.phase': i, ...(this.started && this.hasUnits && this.turn !== null && this.turn !== first ? { turn: first } : {}) });
    await this._announcePhase();
    // Heat Phase: every 'Mech and aerospace unit resolves its heat.
    if (this.phaseName === 'Movement') { await tryUnstick(this); await moveRocks(this); }
    // Artillery: shells land as the Weapon Attack Phase starts, homing rounds once TAG has had its turn.
    if (this.phaseName === 'Weapon Attack') { await floodPhase(this); await landArtillery(this); await landUpshots(this); }
    if (this.phaseName === 'Physical Attack') await landArtillery(this, { homing: true });
    if (this.phaseName === 'Heat') { await groundHeatPhase(this); await this._resolveHeat(); }
    // End Phase: unconscious (sheet-only) warriors roll to wake.
    if (this.phaseName === 'End') { await this._straighten(); await endPhaseRecovery(this); await endPhaseAero(this); await refuelEndPhase(this); await shedEndPhase(this); await dockingEndPhase(this); await boardingEndPhase(this); await gravityEndPhase(this); await airEndPhase(this); await spreadFires(this); await thinSmoke(this); await floodPhase(this, { end: true }); await industrialEndPhase(this); await taserPhase(this); }
  }

  /** Twisted torsos come back in line with the legs. */
  _straighten() { return straightenTorsos([...this.combatants].map(c => c.token)); }

  /** The phase a round starts in: Movement once the initiative has been rolled in round 1. */
  get firstPhase() { return this.round > 1 && this.hasUnits ? 1 : 0; }

  /**
   * With the roll the tie-breaker is kept: the RFL of whoever governs initiative.
   * @override
   */
  async rollInitiative(ids, options) {
    const list = (typeof ids === 'string' ? [ids] : [...(ids ?? [])]), out = await super.rollInitiative(ids, options);
    const due = list.map(id => this.combatants.get(id)).filter(c => c && (c.isOwner || game.user.isGM)).map(c => ({ _id: c.id, flags: { 'mech-foundry': { rfl: initiativeActor(c.actor)?.system?.attributes?.rfl?.total ?? 0 } } }));
    if (due.length) await this.updateEmbeddedDocuments('Combatant', due);
    return out;
  }

  /** Roll initiative for every combatant still without one. */
  async _rollMissingInitiative() {
    const ids = [...this.combatants].filter(c => !Number.isFinite(c.initiative)).map(c => c.id);
    if (ids.length) await this.rollInitiative(ids);
  }

  /** Step back one phase (from a round's first to the End Phase of the round before). No effects are undone. */
  async previousPhase() {
    const i = this.phaseIndex - 1;
    if (i >= this.firstPhase) {
      await this.setFlag('mech-foundry', 'phase', i);
    } else {
      if (this.round <= 1) return;
      await super.previousRound();
      await this.setFlag('mech-foundry', 'phase', MechFoundryCombat.TW_PHASES.length - 1);
    }
    await this._announcePhase(' (back)');
  }

  /**
   * House rule: initiative is rolled once and kept for the whole fight, so with
   * combat units a new round goes straight to the Movement Phase. Core calls
   * this on one GM's client however the round was advanced, so a player ending
   * the last turn works too.
   * @override
   */
  async _onStartRound(context) {
    await super._onStartRound(context);
    if ((context?.round ?? this.round) <= 1) return; // starting the combat keeps the initiative rolled for it
    if (this.phaseIndex !== this.firstPhase) await this.setFlag('mech-foundry', 'phase', this.firstPhase);
    await this._straighten(); // (the End Phase may have been skipped)
    await this._announcePhase();
    if (this.phaseName === 'Movement') { await tryUnstick(this); await moveRocks(this); }
  }

  /** Heat Phase: resolve heat for each 'Mech / aerospace unit that hasn't yet (GM client). */
  async _resolveHeat() {
    if (!game.user.isGM) return;
    const seen = new Set();
    for (const c of this.combatants) {
      const a = c.actor;
      if (!a || seen.has(a.uuid) || unitDestroyed(a) || heatResolvedThisTurn(a)) continue;
      seen.add(a.uuid);
      if (a.type === 'mech') await resolveMechHeat(a, true);
      else if (isAero(a)) await resolveAeroHeat(a, true);
    }
  }

  /** End-of-movement Piloting Skill Rolls, once per unit and turn even if the GM steps back into the Movement Phase. */
  async _queueMovementPSRs() {
    const key = currentTurnKey();
    const seen = new Set();
    for (const c of this.combatants) {
      const a = c.actor;
      if (!a || seen.has(a.uuid)) continue;
      seen.add(a.uuid);
      if (key && a.flags?.['mech-foundry']?.moveEndPSR === key) continue;
      const reasons = movementPSRReasons(a);
      if (reasons.length && (a.isOwner || game.user.isGM)) await a.update({ 'flags.mech-foundry.psr': queuePSR(a, reasons), 'flags.mech-foundry.moveEndPSR': key });
    }
  }

  async _announcePhase(suffix = '') {
    // Remind the table of Piloting Skill Rolls still waiting to be rolled.
    const pending = [...new Set(this.combatants.map(c => c.actor).filter(a => a && pendingPSR(a)))];
    const note = pending.length
      ? `<div class="tw-phase-psr"><i class="fas fa-person-falling"></i> Piloting / Control Roll pending: ${pending.map(a => foundry.utils.escapeHTML?.(psrLine(a)) ?? psrLine(a)).join('; ')}</div>`
      : '';
    await ChatMessage.create({
      content: `<div class="mech-foundry tw-phase-banner"><i class="fas fa-flag"></i> <strong>${this.phaseName}</strong> Phase${suffix} — Round ${this.round}${note}</div>`
    });
  }

  /** @override The order of turns changes with the phase (tw-phase-lock.mjs lowestFirst). */
  _onUpdate(changed, options, userId) {
    const has = (k) => foundry.utils.hasProperty(changed, `flags.mech-foundry.${k}`);
    if (has('phase') && this.hasUnits) this.setupTurns?.();
    // An air battle that begins or ends changes the order too: whoever is up stays up.
    else if ((has('air.on') || has('air.mode')) && this.hasUnits && this.started) {
      const up = this.combatant?.id;
      this.setupTurns?.();
      const i = this.turns.findIndex(c => c.id === up);
      if (i >= 0 && i !== this.turn && game.users.activeGM?.isSelf) this.update({ turn: i });
    }
    super._onUpdate?.(changed, options, userId);
  }

  /**
   * The order of turns. Foundry hands this function to Array#sort by itself (Combat#setupTurns), so there is no `this` in it:
   * the combat is the combatants'.
   * @override
   */
  _sortCombatants(a, b) {
    const combat = a.combat ?? a.parent ?? b.combat ?? b.parent ?? null, phase = combat?.phaseName ?? 'Initiative', air = airBattle(combat);
    // What flies moves once everything on the ground has, the heaviest first (tw-air.mjs).
    const late = air.on && air.mode === 'fly' && phase === 'Movement' ? flightRank(a.actor) - flightRank(b.actor) : 0;
    if (late) return late;
    return lowestFirst(phase) && combat.hasUnits && Number.isFinite(a.initiative) && Number.isFinite(b.initiative) ? -byInitiative(a, b) : byInitiative(a, b);
  }
}

/** The highest initiative first. */
function byInitiative(a, b) {
  const ia = Number.isFinite(a.initiative) ? a.initiative : null;
  const ib = Number.isFinite(b.initiative) ? b.initiative : null;

  // Combatants without a rolled initiative sort last.
  if (ia === null && ib !== null) return 1;
  if (ib === null && ia !== null) return -1;

  // Higher initiative goes first.
  if (ia !== null && ib !== null && ia !== ib) return ib - ia;

  // Tie: the higher RFL when it was rolled (A Time of War), then the id. Both are the same on every client: what an actor's RFL is at the moment isn't, as each client
  // works it out for itself and sorts at a different time.
  const rfl = (c) => Number(c.flags?.['mech-foundry']?.rfl) || 0;
  if (rfl(a) !== rfl(b)) return rfl(b) - rfl(a);
  const x = a.id ?? "", y = b.id ?? "";
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Combatant: A Time of War initiative is 2D6, or 3D6 keeping the highest two
 * with Combat Sense. A combat unit rolls with its linked warrior's traits.
 * @extends {Combatant}
 */
export class MechFoundryCombatant extends Combatant {
  /** @override */
  _getInitiativeFormula() {
    const base = hasCombatSense(this.actor) ? "3d6kh2" : super._getInitiativeFormula(), spirit = -(spiritRolls(this.actor)[0]?.value ?? 0);
    return spirit ? `${base} ${spirit < 0 ? '-' : '+'} ${Math.abs(spirit)}` : base;
  }
}

/** GM side: a player ended the last turn of a phase (only the current combatant's owner may, and only once). */
registerRelayHandler('combatNextPhase', async (payload, userId) => {
  const combat = game.combats?.get(payload?.combatId);
  const user = game.users?.get(userId);
  if (!combat?.started || !combat.hasUnits || !combat.isLastTurn) throw new Error("Not the last turn of a phase");
  if (combat.round !== payload.round || combat.turn !== payload.turn || combat.phaseIndex !== payload.phase) throw new Error("The combat has already moved on");
  if (!user || !combat.combatant?.actor?.testUserPermission(user, "OWNER")) throw new Error("Not this user's turn");
  // Not awaited: heat and End Phase rolls can outlast the relay's reply time.
  combat.nextPhase().catch(err => console.error("mech-foundry | next phase", err));
  return true;
});
