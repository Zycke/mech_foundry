/**
 * Turn-phase discipline for unit-scale combat:
 * - movement limits: a warning when a unit's movement this turn goes past what
 *   its (current, damage- and heat-reduced) MP allow;
 * - phase enforcement: players can't move their units' tokens outside the
 *   Movement Phase (attacks: tw-phase-lock.mjs; the GM can; a physical attack that displaces units lets the
 *   units involved move once that turn; a world setting turns it off);
 * - the GM phase checklist in the combat tracker: what each unit has done in the
 *   current phase, what's still pending, with a manual "done" tick per unit.
 */
import { follows } from "./tw-squad.mjs";
import { isShip, landed, shipTurn } from "./tw-ship.mjs";
import { currentPhaseKey, currentTurnKey, fallingOf, justDropped } from "./tw-turn.mjs";
import { onlyTwists } from "./tw-facing.mjs";
import { overWater } from "./tw-water.mjs";
import { MOVE_MODES, mayMoveOutOfPhase, mechEffectiveMP, movedThisTurn, mpBreakdown, vehicleEffectiveCruise } from "./tw-movement.mjs";
import { moveHolding, turnBlock } from "./tw-phase-lock.mjs";
import { taserDown } from "./tw-taser.mjs";
import { actorToken, crewStunnedNow, firedThisTurn, heatResolvedThisTurn } from "./tw-combat.mjs";
import { physicalThisTurn } from "./tw-physical.mjs";
import { pendingPSR, psrPurpose } from "./tw-psr.mjs";
import { onUnitUpdate } from "./unit-updates.mjs";
import { flies, isAero, taxiMP, buildsHeat } from "./tw-aero.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { GROUND_HEX_M } from "./tw-scale.mjs";
import { boostArmed, boostedRun, unitGear } from "./tw-gear.mjs";
import { attachedCarrier, attachment, infantryMP } from "./tw-infantry.mjs";
import { isProto, protoEffectiveMP } from "./tw-proto.mjs";
import { hexAt, terrainRegions, tokenCenter, unitBase, unitElevation } from "./tw-terrain.mjs";
import { airBattle, airState, hasFlown } from "./tw-air.mjs";

const num = (v) => Number(v) || 0;
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Unit types that follow the Total Warfare turn phases. */
export const PHASED_TYPES = new Set(['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech', 'battle_armor', 'infantry', 'naval_ship']);

/**
 * What a unit may move this turn, in hexes:
 * { walk, run, jump, limit, limitLabel } — `limit` is for the declared mode
 * (jumping uses Jumping MP), otherwise the most it can move on the ground.
 */
export function movementLimit(actor, mode = movedThisTurn(actor).mode) {
  let walk = 0, run = 0, jump = 0, walkLabel = 'Walking', runLabel = 'Running';
  if (actor?.type === 'mech') {
    const e = mechEffectiveMP(actor);
    ({ walk, run, jump } = e);
  } else if (actor?.type === 'ground_vehicle') {
    walk = vehicleEffectiveCruise(actor);
    // A supercharger (or MASC) armed this turn: Flanking = Cruising × 2 (× 2.5 with both).
    const gear = unitGear(actor);
    run = boostedRun(walk, gear.masc.working && boostArmed(actor, 'masc'), gear.supercharger.working && boostArmed(actor, 'supercharger')) ?? Math.ceil(walk * 1.5);
    walkLabel = 'Cruising'; runLabel = 'Flanking';
    // A stunned crew, or a VTOL without its flight stabilizer, goes no faster than Cruising (TW pp. 194, 197).
    if (cruiseOnly(actor)) { run = walk; runLabel = walkLabel; }
    // A turn spent entirely on pavement: 1 MP more (tracked, wheeled and hover vehicles).
    if (['tracked', 'wheeled', 'hover'].includes(actor.system?.movementType) && movedThisTurn(actor).road) { walk += 1; run += 1; }
  } else if (isProto(actor)) {
    ({ walk, run, jump } = protoEffectiveMP(actor));
  } else if (actor?.type === 'infantry' || actor?.type === 'battle_armor') {
    const e = infantryMP(actor);
    // Swimmers use their UMU in the water and walk ashore.
    const swims = e.umu > 0 && overWater(actor);
    walk = run = swims ? e.umu : Math.max(e.ground, e.vtol, actorToken(actor).token ? 0 : e.umu);
    jump = swims ? 0 : e.jump;
    walkLabel = runLabel = swims ? 'UMU' : e.vtol > e.ground ? 'VTOL' : 'Ground';
  } else if (landed(actor)) {
    walk = run = taxiMP(actor); walkLabel = runLabel = 'Taxiing';
  } else return null;
  if (mode === 'jumped') return { walk, run, jump, limit: jump, limitLabel: 'Jumping' };
  return { walk, run, jump, limit: run, limitLabel: runLabel, walkLabel };
}

/** Is this vehicle held to its Cruising MP? */
export const cruiseOnly = (actor) => actor?.type === 'ground_vehicle' && (!!actor.system?.crits?.flightStabilizer || crewStunnedNow(actor));

/** A warning when the unit's movement this turn is past its limit, or null. */
export function movementWarning(actor) {
  const mv = movedThisTurn(actor);
  const lim = movementLimit(actor, mv.mode);
  if (!lim) return null;
  // However dear the ground, a unit that can walk at all can always go one hex (tw-range.mjs).
  if (mv.hexes === 1 && !mv.turns && !mv.stand && mv.mode !== 'jumped' && num(lim.walk) > 0) return null;
  const spent = mv.mp === mv.hexes ? `${mpBreakdown(mv)} (${mv.hexes * GROUND_HEX_M} m)` : mpBreakdown(mv);
  // Units can't run (flank) while backing up.
  if (mv.backward > 0 && mv.mode === 'ran' && mv.mp > lim.walk && ['mech', 'ground_vehicle'].includes(actor.type)) {
    return `${actor.name} moved backward this turn, so it can't use ${lim.limitLabel} MP: ${spent} is more than its ${lim.walkLabel} MP of ${lim.walk}.`;
  }
  // A declared walk (cruise) is held to Walking MP.
  if (mv.modeSet && mv.mode === 'walked' && mv.mp > lim.walk && mv.mp <= lim.limit) {
    return `${actor.name} is set to ${lim.walkLabel.toLowerCase()} but has spent ${spent} — more than its ${lim.walkLabel} MP of ${lim.walk}. Set its movement to Auto or ${lim.limitLabel === 'Flanking' ? 'Flanked' : 'Ran'} on the sheet.`;
  }
  if (mv.mp <= lim.limit) return null;
  const over = `${actor.name} has spent ${spent} this turn — more than its ${lim.limitLabel} MP of ${lim.limit}`;
  // Moving past Running MP but within Jumping MP: probably a jump that wasn't declared.
  if (mv.mode !== 'jumped' && lim.jump >= mv.hexes) return `${over}. If it jumped, set "Jumped" on its sheet.`;
  return `${over}.`;
}

/** "7 MP: 5 hexes + 2 turns" / "5 hexes" for this turn's movement. */
export function mpText(mv) {
  return mpBreakdown(mv);
}

/**
 * Why a player can't move this token now, or null. Only units in a running
 * combat are held to the Movement Phase; the GM is never blocked.
 */
export function moveBlockReason(doc, user = game.user) {
  const actor = doc?.actor, { phase, outside } = user?.isGM ? { phase: '' } : moveHolding(actor, doc?.parent?.id);
  const stuck = actor?.flags?.['mech-foundry']?.stuck?.why;
  if (phase && taserDown(actor)) return `${actor.name} is shut down by a taser and can't move.`;
  if (phase === 'Movement' && stuck) return `${actor.name} is bogged down in the ${stuck} and can't move this turn. It tries to get free at the start of each Movement Phase.`;
  if (phase && attachment(actor)) return `${actor.name} is on ${attachedCarrier(actor)?.name ?? 'another unit'} and moves with it.`;
  if (phase && actor?.flags?.['mech-foundry']?.dismounted?.key === currentTurnKey()) return `${actor.name} came off its carrier this turn and can't move.`;
  if (phase && fallingOf(actor)) return `${actor.name} is falling and can't steer.`;
  if (phase && justDropped(actor)) return `${actor.name} has only just come down and can't move this turn.`;
  if (phase && landed(actor) && !taxiMP(actor)) return `${actor.name} can't taxi${isShip(actor) && actor.system.shipType !== 'dropship_aerodyne' ? ': a round ship stays where she landed' : ''}.`;
  if (phase === 'Movement' && actor?.flags?.['mech-foundry']?.found?.key === currentTurnKey()) return `${actor.name} was found in its hiding place this turn and can't move.`;
  if (!phase || mayMoveOutOfPhase(actor)) return null;
  if (phase === 'Movement') return turnBlock(actor);
  return `${actor.name} can only move or turn in the Movement Phase (now: ${phase} Phase). ${outside ? 'It isn\'t in the encounter yet: add it in the combat tracker.' : 'Ask the GM to move it.'}`;
}

/** Why a player can't twist this 'Mech's torso now, or null: that goes with its movement, even for one that can't move. */
export function twistBlockReason(doc, user = game.user) {
  const actor = doc?.actor, { phase } = user?.isGM ? { phase: '' } : moveHolding(actor, doc?.parent?.id);
  if (!phase) return null;
  if (taserDown(actor)) return `${actor.name} is shut down by a taser and can't twist its torso.`;
  return phase === 'Movement' ? turnBlock(actor) : `${actor.name} can only twist its torso in the Movement Phase (now: ${phase} Phase).`;
}

/* ------------------------------------------------------------------ */
/*  GM phase checklist                                                  */
/* ------------------------------------------------------------------ */

/** Manually ticked combatants for the current phase. */
function ticked(combat) {
  const rec = combat?.getFlag?.('mech-foundry', 'checklist');
  return rec && rec.key === currentPhaseKey() ? (rec.ids || []) : [];
}

/** Toggle a combatant's "done" tick for the current phase (GM). */
export async function toggleChecklist(combat, combatantId) {
  const ids = new Set(ticked(combat));
  if (ids.has(combatantId)) ids.delete(combatantId); else ids.add(combatantId);
  await combat.setFlag('mech-foundry', 'checklist', { key: currentPhaseKey(), ids: [...ids] });
}

/**
 * One row per unit combatant for the current phase:
 * { id, name, status, done, warn, pending }.
 */
export function checklistRows(combat) {
  const phase = combat?.phaseName;
  const manual = ticked(combat);
  const seen = new Set();
  const rows = [];
  for (const c of combat?.combatants ?? []) {
    const a = c.actor;
    if (!a || !PHASED_TYPES.has(a.type) || seen.has(c.id) || follows(a)) continue; // (a squadron is one: its leader's line)
    seen.add(c.id);
    const row = { id: c.id, name: c.name || a.name, status: '', done: false, warn: '', pending: '' };
    if (unitDestroyed(a)) { rows.push({ ...row, status: 'destroyed', done: true }); continue; }
    if (attachment(a)?.mode === 'inside') { rows.push({ ...row, status: `inside ${attachedCarrier(a)?.name ?? 'a vehicle'}`, done: true }); continue; }
    const psr = pendingPSR(a);
    if (psr?.reasons?.length) row.pending = `${psrPurpose(flies(a))}: ${psr.reasons.map(r => r.label).join(', ')}`;
    if (phase === 'Initiative') {
      row.done = Number.isFinite(c.initiative);
      row.status = row.done ? `initiative ${c.initiative}` : 'not rolled';
    } else if (phase === 'Movement') {
      const mv = movedThisTurn(a);
      const lim = movementLimit(a, mv.mode);
      const mode = MOVE_MODES.find(m => m.key === mv.mode);
      const label = a.type === 'ground_vehicle' ? mode?.vlabel : mode?.label;
      const air = airBattle(combat).mode === 'fly' ? airState(a, combat) : null;
      row.done = air ? hasFlown(a) : mv.mp > 0 || mv.modeSet;
      row.status = air ? (row.done ? `flew ${Math.max(0, (air.trail?.length ?? 1) - 1)} hexes` : 'to fly on the map') : row.done ? `${label}, ${mpText(mv)}${lim ? ` of ${lim.limit} MP` : ''}` : landed(a) ? 'on the ground' : flies(a) ? 'moves by velocity' : 'not moved';
      if (lim && mv.mp > lim.limit) row.warn = `over ${lim.limitLabel} MP ${lim.limit}`;
    } else if (phase === 'Weapon Attack') {
      const fired = isShip(a) ? shipTurn(a).fired.size : Object.keys(firedThisTurn(a)).length;
      const unjam = a.flags?.['mech-foundry']?.unjam?.key === currentTurnKey();
      const antiMech = a.flags?.['mech-foundry']?.antiMech?.key === currentTurnKey();
      row.done = fired > 0 || unjam || antiMech;
      row.status = unjam ? 'unjamming' : antiMech ? "anti-'Mech attack" : fired ? `${fired} weapon${fired === 1 ? '' : 's'} fired` : 'no attacks yet';
    } else if (phase === 'Physical Attack') {
      const list = physicalThisTurn(a);
      row.done = list.length > 0;
      row.status = list.length ? list.join(', ') : (['mech', 'ground_vehicle'].includes(a.type) ? 'no physical attack' : '—');
      if (!['mech', 'ground_vehicle'].includes(a.type)) row.done = true;
    } else if (phase === 'Heat') {
      const tracks = buildsHeat(a);
      row.done = !tracks || heatResolvedThisTurn(a);
      row.status = !tracks ? '—' : row.done ? `heat ${num(a.system?.heat?.value)}` : 'heat not resolved';
    } else {
      row.done = !row.pending;
      row.status = row.pending ? 'rolls pending' : 'ready';
    }
    if (manual.includes(c.id)) row.done = true;
    rows.push(row);
  }
  return rows;
}

/** The checklist panel for the combat tracker (GM only). */
export function checklistHTML(combat) {
  const rows = checklistRows(combat);
  if (!rows.length) return '';
  const done = rows.filter(r => r.done).length;
  const phase = combat.phaseName;
  const items = rows.map(r => `
    <li class="${r.done ? 'done' : ''}${r.warn ? ' warn' : ''}">
      <a class="tw-check-tick" data-combatant-id="${esc(r.id)}" title="Mark done / not done for this phase"><i class="far ${r.done ? 'fa-square-check' : 'fa-square'}"></i></a>
      <span class="n">${esc(r.name)}</span>
      <span class="s">${esc(r.status)}${r.warn ? ` · <b>${esc(r.warn)}</b>` : ''}</span>
      ${r.pending ? `<span class="p"><i class="fas fa-person-falling"></i> ${esc(r.pending)} <button type="button" class="tw-rs-act" data-action="roll" data-combatant-id="${esc(r.id)}">Roll</button></span>` : ''}
    </li>`).join('');
  const heatBtn = phase === 'Heat' && rows.some(r => !r.done)
    ? '<button type="button" class="tw-check-heat"><i class="fas fa-fire"></i> Resolve heat for all</button>' : '';
  return `<details class="tw-phase-checklist" open>
    <summary>${esc(phase)} checklist · ${done} / ${rows.length} done</summary>
    <ul>${items}</ul>${heatBtn}
  </details>`;
}

/* ------------------------------------------------------------------ */
/*  Hooks                                                               */
/* ------------------------------------------------------------------ */

/** Tell the mover and the GMs (a whisper). */
async function tell(actor, text, icon) {
  ui.notifications.warn(text);
  const gms = game.users?.filter?.(u => u.isGM).map(u => u.id) ?? [];
  await ChatMessage.create({ whisper: [...new Set([game.user.id, ...gms])], speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="mech-foundry tw-phase-psr"><i class="fas ${icon}"></i> ${esc(text)}</div>` });
}

/**
 * A unit displaced by a physical attack (pushed, charged, death from above) has
 * moved: that uses up its out-of-phase move. Displaced into a hex more than one
 * level lower it falls (core rulebook p. 113).
 */
async function displaced(doc, from) {
  const actor = doc.actor;
  const regions = terrainRegions(doc.parent ?? globalThis.canvas?.scene);
  let drop = 0;
  if (regions.length) {
    const elev = unitElevation(actor, doc);
    const a = hexAt(tokenCenter(doc, from), regions), b = hexAt(tokenCenter(doc, doc._source ?? doc), regions);
    drop = unitBase(actor, a, elev) - unitBase(actor, b, elev);
  }
  const falls = drop > 1 && !(actor.type === 'ground_vehicle' && ['vtol', 'wige'].includes(actor.system?.movementType));
  await actor.update({ 'flags.mech-foundry.mayMove': null, ...(falls ? { 'flags.mech-foundry.fallDrop': { key: currentTurnKey(), levels: drop } } : {}) });
  if (falls) await tell(actor, `${actor.name} was displaced ${drop} levels down and falls: use Fall… on its sheet (${drop} levels filled in).`, 'fa-person-falling');
  if (regions.length) await (await import("./tw-ground.mjs")).arrival(doc);
}

export function registerPhaseEnforcement() {
  Hooks.on("preUpdateToken", (doc, changes, options, userId) => {
    if (userId !== game.user.id || options.mfSystem) return;
    if (!('x' in changes) && !('y' in changes) && !('rotation' in changes)) return;
    const why = (onlyTwists(doc, changes) ? twistBlockReason : moveBlockReason)(doc);
    if (why) { ui.notifications.warn(why); return false; }
  });
  // A displacing physical attack's move, once the token has arrived (a drag
  // through waypoints can come as several moves: `origins` is where it began).
  const origins = new Map();
  Hooks.on("moveToken", (doc, movement, options, user) => {
    if ((user?.id ?? user) !== game.user.id || options.mfSystem) return;
    const actor = doc.actor;
    if (!actor || !currentTurnKey() || game.combat?.phaseName === 'Movement' || !mayMoveOutOfPhase(actor) || !(actor.isOwner || game.user.isGM)) return;
    const from = origins.get(doc.id) ?? movement.origin;
    if (movement.pending?.waypoints?.length) { origins.set(doc.id, from); return; }
    origins.delete(doc.id);
    return displaced(doc, from);
  });
  // A move was added to the unit's record (tw-movement.mjs): past its MP, or through prohibited terrain?
  Hooks.on("mechFoundryUnitMoved", async (actor, terrain) => {
    const warns = [movementWarning(actor)];
    if (terrain?.prohibited?.length) warns.push(`${actor.name} moved through prohibited terrain: ${terrain.prohibited.join('; ')}.`);
    const warn = warns.filter(Boolean).join(' ');
    if (!warn) return;
    ui.notifications.warn(warn);
    const gms = game.users?.filter(u => u.isGM).map(u => u.id) ?? [];
    if (!game.user.isGM && gms.length) {
      await ChatMessage.create({ whisper: gms, speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-shoe-prints"></i> ${esc(warn)}</div>` });
    }
  });
  // Keep the GM checklist current as units move, fire and resolve heat.
  let pending = null;
  onUnitUpdate((actor) => {
    if (!game.user.isGM || !game.combat?.started || !PHASED_TYPES.has(actor.type)) return;
    clearTimeout(pending);
    pending = setTimeout(() => ui.combat?.render?.(), 150);
  });
}
