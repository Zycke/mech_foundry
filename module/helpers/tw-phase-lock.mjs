/**
 * Which actions belong to which Total Warfare phase. During a running combat a
 * player can only act in the right phase; the GM is asked first. The world
 * setting "Hold Units to the Phases" turns it off.
 *
 * With "Turn Order in a Phase" on (the default), units also act one at a time by
 * initiative: the lowest moves first, which is a disadvantage, and the highest
 * attacks first. (House rule: in the rulebooks whoever lost the initiative also
 * declares their attacks first, but there all damage counts at the end of the phase.)
 */
import { currentTurnKey } from "./tw-turn.mjs";

const PHASED = new Set(['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech', 'battle_armor', 'infantry', 'naval_ship']);

/** Sheet buttons by phase: { selector: phase }. */
export const PHASE_ACTIONS = {
  '.weapon-attack, .fire-weapons, .set-fire, .fire-artillery, .platoon-attack, .micro-bombs, .weapon-charge, .weapon-unjam, .anti-mech-attack, .swarm-attack, .release-swarm, .clear-jam, .clear-malfunction, .find-club': 'Weapon Attack',
  '.physical-attack, .remove-swarmers, .vibro-attack': 'Physical Attack',
  '.boost-arm, .twist-set, .sub-dive, .stand-up, .skid-check, .sideslip-check, .jump-shakeoff, .drop-prone-shakeoff, .vehicle-shakeoff, .takeoff-shakeoff, .mount-carrier, .dismount-carrier, .aero-maneuver, .aero-landing, .ship-land, .ship-lift, .aero-lift': 'Movement',
  '.resolve-heat': 'Heat'
};

/** World setting: are units held to the phases? (on by default) */
export function phaseRuleOn() {
  try { return game.settings.get("mech-foundry", "enforceMovementPhase") !== false; } catch { return true; }
}

/** The phase now, if this unit is in the running combat and held to its phases; else ''. */
export function phaseHolding(actor, combat = globalThis.game?.combat) {
  if (!combat?.started || !combat.phaseName || !phaseRuleOn() || !PHASED.has(actor?.type)) return '';
  return [...(combat.combatants ?? [])].some(c => c.actor && (c.actor === actor || c.actor.uuid === actor.uuid)) ? combat.phaseName : '';
}

/**
 * The phase that holds a unit's token in place, or ''. From the moment it is in an encounter, begun or not: until the Movement Phase nobody moves. One that isn't in the
 * encounter being fought on its scene waits for the Movement Phase like the others (`outside`).
 */
export function moveHolding(actor, sceneId = null, combat = globalThis.game?.combat) {
  if (!combat?.phaseName || combat.hasUnits === false || !phaseRuleOn() || !PHASED.has(actor?.type)) return { phase: '' };
  const all = [...(combat.combatants ?? [])], inside = all.some(c => c.actor && (c.actor === actor || c.actor.uuid === actor.uuid));
  if (inside) return { phase: combat.started ? combat.phaseName : 'Initiative' };
  const there = !!sceneId && all.some(c => c.sceneId === sceneId);
  return combat.started && there && combat.phaseName !== 'Movement' ? { phase: combat.phaseName, outside: true } : { phase: '' };
}

const TURN_PHASES = ['Movement', 'Weapon Attack', 'Physical Attack'];
/** World setting: do units act one at a time? (Worlds that had 'high' or 'low' chosen: yes.) */
export function oneAtATime() {
  try { return ['on', 'high', 'low'].includes(game.settings.get("mech-foundry", "turnOrder")); } catch { return false; }
}
/** Do units act from the lowest initiative up in this phase? They do when they move. */
export const lowestFirst = (phase) => phase === 'Movement';

/** Why a unit has to wait for its turn in this phase, or null. */
export function turnBlock(actor, combat = globalThis.game?.combat) {
  const now = phaseHolding(actor, combat), up = combat?.combatant?.actor;
  if (!TURN_PHASES.includes(now) || !oneAtATime() || !up || up === actor || up.uuid === actor?.uuid) return null;
  return `It is ${combat.combatant.name ?? up.name}'s turn: units act one at a time, ${now === 'Movement' ? 'the lowest initiative moves first' : 'the highest initiative attacks first'}.`;
}

/** The enemy a unit in ambush may fire on at once, having been found by it this Movement Phase (tw-hidden.mjs), or ''. */
export function ambushTarget(actor) {
  const f = actor?.flags?.['mech-foundry']?.found;
  return f?.target && f.key === currentTurnKey() && game.combat?.phaseName === 'Movement' ? f.target : '';
}

/** Why something that belongs to `phase` can't be done now, or null. */
export function phaseBlock(actor, phase) {
  const now = phaseHolding(actor);
  if (phase === 'Weapon Attack' && ambushTarget(actor)) return null;
  return !now ? null : now === phase ? turnBlock(actor) : `That belongs to the ${phase} Phase (now: ${now} Phase).`;
}

/**
 * Hold a unit sheet's buttons to the phases: out of phase they are dimmed, a
 * player can't use them, and the GM is asked before one goes ahead.
 */
export function holdToPhases(root, actor) {
  if (!root?.querySelectorAll) return;
  const blocked = (el) => {
    for (const [selector, phase] of Object.entries(PHASE_ACTIONS)) {
      const hit = el.closest?.(selector);
      if (hit) return { el: hit, why: phaseBlock(actor, phase) };
    }
    return null;
  };
  for (const [selector, phase] of Object.entries(PHASE_ACTIONS)) {
    const why = phaseBlock(actor, phase);
    if (!why) continue;
    for (const el of root.querySelectorAll(selector)) {
      el.classList.add('mf-off-phase');
      el.title = why;
      if (!game.user.isGM) el.disabled = true;
    }
  }
  // This turn's movement is declared in the Movement Phase; the GM can correct it later.
  if (!game.user.isGM && phaseBlock(actor, 'Movement')) for (const el of root.querySelectorAll('.turn-move-field')) el.disabled = true;
  if (root.dataset.mfPhases) return;
  root.dataset.mfPhases = '1';
  let allowed = null; // the button the GM has just agreed to
  root.addEventListener('click', async (ev) => {
    const b = blocked(ev.target);
    if (!b?.why || b.el === allowed) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (!game.user.isGM) { ui.notifications.warn(b.why); return; }
    const go = await foundry.applications.api.DialogV2.confirm({ window: { title: 'Out of phase' }, content: `<p>${b.why}</p><p>Do it anyway?</p>`, rejectClose: false });
    if (!go) return;
    allowed = b.el;
    try { b.el.click(); } finally { allowed = null; }
  }, true);
}

/** Is it this unit's turn in the combat tracker? */
export function isUp(actor, combat = globalThis.game?.combat) {
  const up = combat?.started ? combat.combatant?.actor : null;
  return !!up && !!actor && (up === actor || up.uuid === actor.uuid);
}
/** It is done: on to the next in the combat tracker, if it was its turn. */
export async function endTurn(actor) {
  if (!isUp(actor) || !(actor.isOwner || game.user.isGM)) return false;
  await game.combat.nextTurn();
  return true;
}
