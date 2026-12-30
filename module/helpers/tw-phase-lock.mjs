/**
 * Which actions belong to which Total Warfare phase. During a running combat a
 * player can only act in the right phase; the GM is asked first. The world
 * setting "Hold Units to the Phases" turns it off.
 */
const PHASED = new Set(['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech', 'battle_armor', 'infantry']);

/** Sheet buttons by phase: { selector: phase }. */
export const PHASE_ACTIONS = {
  '.weapon-attack, .fire-weapons, .set-fire, .fire-artillery, .platoon-attack, .weapon-unjam, .anti-mech-attack, .swarm-attack, .release-swarm, .clear-jam, .clear-malfunction, .find-club': 'Weapon Attack',
  '.physical-attack, .remove-swarmers, .vibro-attack': 'Physical Attack',
  '.boost-arm, .stand-up, .skid-check, .sideslip-check, .jump-shakeoff, .drop-prone-shakeoff, .vehicle-shakeoff, .takeoff-shakeoff, .mount-carrier, .dismount-carrier, .aero-maneuver, .aero-landing': 'Movement',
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

/** Why something that belongs to `phase` can't be done now, or null. */
export function phaseBlock(actor, phase) {
  const now = phaseHolding(actor);
  return !now || now === phase ? null : `That belongs to the ${phase} Phase (now: ${now} Phase).`;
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
