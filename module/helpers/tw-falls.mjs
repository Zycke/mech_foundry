/**
 * Rolling Piloting Skill Rolls, falls, standing up and waking up
 * (core rulebook pp. 51, 110–117).
 */
import { shake } from "./tw-faults.mjs";
import {
  applyCrewDamage, CREW_DAMAGE
} from "./atow-conversion.mjs";
import { beginRecording, endRecording, writeDoc } from "./gm-relay.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { isImmobile, legDamage, linkedCrew, moveRecord, pilotUnconscious } from "./tw-movement.mjs";
import { consciousnessNumber, consciousnessRoll, gyroState, pendingPSR, phaseDamageSoFar, psrDamageMods, rollsLater, standsThisTurn, warriorDamage, psrRolled } from "./tw-psr.mjs";
import { wetLocations } from "./tw-water.mjs";
import { locationGone } from "./tw-mech-locations.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { knockOff, ridersOf, swarmersOf } from "./tw-infantry.mjs";
import { rollCard, rollSummary, roundLabel, summaryContext, withSummary } from "./tw-cards.mjs";
import { pilotingMods, skillSource } from "./tw-skills.mjs";
import { groundMods } from "./tw-terrain.mjs";
import { unitNow, writeUnit } from "./tw-shield.mjs";

const { DialogV2 } = foundry.applications.api;
const num = (v) => Number(v) || 0;
const sum = (mods) => mods.reduce((t, m) => t + num(m.value), 0);
const diceOf = (roll) => roll?.dice?.[0]?.results?.map(r => r.result) ?? [];

/** Facing After Fall Table (1D6; Total Warfare, for vehicles): hexside turn, and the hit-location column used. */
export const FACING_AFTER_FALL = {
  1: { turn: 0, label: 'Same direction', dir: 'front', loc: 'Front' },
  2: { turn: 1, label: '1 hexside right', dir: 'right', loc: 'Right Side' },
  3: { turn: 2, label: '2 hexsides right', dir: 'right', loc: 'Right Side' },
  4: { turn: 3, label: 'Opposite direction', dir: 'rear', loc: 'Rear' },
  5: { turn: -2, label: '2 hexsides left', dir: 'left', loc: 'Left Side' },
  6: { turn: -1, label: '1 hexside left', dir: 'left', loc: 'Left Side' }
};

/** The unit warrior's Piloting (or Driving) rating, from a linked character when present. */
export function pilotingFor(actor) {
  return skillSource(actor, 'piloting').rating;
}

/** Split damage into 5-point groups plus one smaller remainder group. */
export function fiveGroups(total) {
  const groups = [];
  let t = Math.max(0, num(total));
  while (t > 0) { groups.push(Math.min(5, t)); t -= 5; }
  return groups;
}

export async function postCard(actor, flavor, ctx, rolls) {
  const card = rollCard({ title: flavor, round: roundLabel(), ...ctx }, ctx.who ?? (actor?.name || ''));
  const content = await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-psr.hbs", card);
  await ChatMessage.create({ flags: { 'mech-foundry': withSummary(endRecording(), rollSummary(card, { ...summaryContext(), kind: 'roll', actor })) }, speaker: ChatMessage.getSpeaker({ actor }), flavor, content, rolls });
}

/**
 * A 'Mech falls (core rulebook pp. 115, 117): 1 point per 10 tons (round up) ×
 * (levels + 1), half that (round down) in water, in 5-point groups on the Front
 * column, or the Rear on a 1 (1D6); it ends prone, facing as it did. Then the
 * warrior makes the seatbelt check: Piloting, +1 for each level fallen and no
 * other modifier, or 1 hit (a hit for sure when unconscious, immobile or the
 * target number is over 12).
 * @param {object} opts
 * @param {number} opts.levels     levels fallen (0 for a fall in place / after jumping)
 * @param {boolean} opts.rearOnly  always on its back (failed death from above)
 */
export async function resolveFall(actor, { levels = 0, rearOnly = false, rolls = [] } = {}) {
  levels = Math.max(0, num(levels));
  const wet = wetLocations(actor).length > 0, full = Math.ceil(num(actor.system.tonnage) / 10) * (levels + 1);
  const damage = wet ? Math.floor(full / 2) : full;
  const fr = await new Roll("1d6").evaluate();
  rolls.push(fr);
  const dir = rearOnly || fr.total === 1 ? 'rear' : 'front';

  await writeUnit(actor, { 'system.conditions': { ...(unitNow(actor).system.conditions || {}), prone: true } });
  const groups = fiveGroups(damage);
  const frag = groups.length ? await resolveDamageAgainst(actor, dir, groups, rolls, '', { noPSR: true, noIntercept: true, kind: 'fall', fell: levels }) : null;

  // The seatbelt check: Piloting and the height, nothing else.
  const mods = [...pilotingMods(actor)];
  if (levels) mods.push({ label: `Fell ${levels} level${levels === 1 ? '' : 's'}`, value: levels });
  const tn = sum(mods);
  const warrior = { tn, mods };
  if (pilotUnconscious(actor)) warrior.auto = 'warrior unconscious — automatic damage';
  else if (isImmobile(actor)) warrior.auto = "'Mech immobile — automatic damage";
  else if (tn > 12) warrior.auto = 'target over 12 — automatic damage';
  if (warrior.auto) warrior.success = false;
  else {
    const r = await new Roll("2d6").evaluate();
    rolls.push(r);
    Object.assign(warrior, { total: r.total, dice: diceOf(r), success: r.total >= tn });
  }

  let warriorLines = [];
  if (!warrior.success) {
    const crew = foundry.utils.deepClone(unitNow(actor).system.pilot || {});
    const linked = linkedCrew(actor);
    warriorLines = await warriorDamage(crew, 1, { linked: !!linked, rolls, source: 'fall', later: rollsLater() });
    await writeUnit(actor, { 'system.pilot': crew });
    if (linked) await applyCrewDamage(linked, CREW_DAMAGE.falling);
  }

  // Infantry swarming or riding the 'Mech fall off: one 2D6 hit each, as from
  // an infantry attack; they can't move or fire for the rest of the turn.
  const attached = [...swarmersOf(actor), ...ridersOf(actor)];
  const infantryLines = attached.length ? await knockOff(attached, { dice: '2d6', why: 'falls off' }, rolls) : [];
  await shake(actor);

  return {
    damage, levels, wet, sideRoll: fr.total, dir,
    location: dir === 'rear' ? 'Rear' : 'Front', frag, warrior, warriorLines, infantryLines
  };
}

/** The Piloting Skill Rolls a 'Mech owes, not yet rolled: [{ label, mods, tn, auto }]. */
export function pendingRolls(actor) {
  const p = pendingPSR(actor);
  if (!p) return [];
  const base = [...pilotingMods(actor), ...psrDamageMods(actor.system), ...groundMods(actor)];
  const unconscious = pilotUnconscious(actor), { shutdown, prone } = actor.system.conditions ?? {};
  // What else happened in the phase makes every roll harder (core rulebook p. 110); ground crossed and bonuses count for their own roll only.
  const shared = p.reasons.filter(r => num(r.mod) > 0 && !r.own && !r.move);
  if (p.plus20 && !p.reasons.some(r => r.key === 'dmg20')) shared.push({ key: 'dmg20', label: '20+ damage this phase', mod: 1 });
  return p.reasons.map(r => {
    if (prone) return { label: r.label, auto: 'already prone — no roll needed', success: true };
    const mods = [...base, ...(num(r.mod) && !shared.includes(r) ? [r] : []), ...shared].map(m => m.mod === undefined ? m : { label: m.label, value: m.mod });
    const auto = r.auto ? 'automatic fall' : unconscious ? 'warrior unconscious — automatic failure' : shutdown ? 'reactor shut down — automatic fall' : isImmobile(actor) ? "'Mech immobile — automatic fall" : '';
    return { label: r.label, mods, tn: sum(mods), levels: num(r.levels), ...(auto ? { auto } : {}) };
  });
}

/** Roll every Piloting Skill Roll queued on a 'Mech, in order; the first failure falls. */
export async function rollPendingPSR(actor, { quiet = false } = {}) {
  const p = pendingPSR(actor);
  if (!p) { if (!quiet) ui.notifications.info(`${actor.name} has no Piloting Skill Roll pending.`); return; }
  if (!quiet) beginRecording();
  const rolls = [], results = [];
  const prone = !!actor.system.conditions?.prone;
  let fell = null;

  for (const res of pendingRolls(actor)) {
    if (prone) { results.push(res); continue; }
    if (res.auto) res.success = false;
    else {
      const roll = await new Roll("2d6").evaluate();
      rolls.push(roll);
      Object.assign(res, { total: roll.total, dice: diceOf(roll), success: roll.total >= res.tn });
    }
    results.push(res);
    if (!res.success) { fell = res; break; }
  }

  await writeDoc(actor, { 'flags.mech-foundry.psr': psrRolled(actor) });
  const fall = fell ? await resolveFall(actor, { levels: num(fell.levels), rolls }) : null;
  if (!quiet) await postCard(actor, 'Piloting Skill Roll', { notes: prone ? [] : ['To avoid falling.'], results, fall, stays: !fell && !prone }, rolls);
  return { results, fall };
}

/** Attempt to stand a prone 'Mech (a Piloting Skill Roll at −1); failure is another fall in place. */
export async function standUp(actor) {
  const sys = actor.system;
  if (!sys.conditions?.prone) { ui.notifications.info(`${actor.name} isn't prone.`); return; }
  const { gone } = legDamage(actor), arms = ['la', 'ra'].filter(a => locationGone(actor, a)).length;
  if (gone > 1 || (gone && arms > 1)) { ui.notifications.warn(`${actor.name} hasn't the limbs left to stand.`); return; }
  if (gyroState(sys).destroyed) { ui.notifications.warn(`${actor.name} has a destroyed gyro and can't stand.`); return; }
  if (sys.conditions?.shutdown) { ui.notifications.warn(`${actor.name} is shut down and can't stand.`); return; }
  if (pilotUnconscious(actor)) { ui.notifications.warn(`${actor.name}'s warrior is unconscious.`); return; }

  beginRecording();
  const rolls = [];
  const key = currentTurnKey();
  const update = key ? { 'flags.mech-foundry.stands': { key, count: standsThisTurn(actor) + 1 } } : {};
  const plus20 = phaseDamageSoFar(actor) >= 20;
  const mods = [...pilotingMods(actor), { label: 'Attempt to stand', value: -1 }, ...psrDamageMods(sys), ...groundMods(actor)];
  if (plus20) mods.push({ label: '20+ damage this phase', value: 1 });
  const res = { label: 'Attempt to stand', mods, tn: sum(mods) };
  const roll = await new Roll("2d6").evaluate();
  rolls.push(roll);
  Object.assign(res, { total: roll.total, dice: diceOf(roll), success: roll.total >= res.tn });
  if (res.success) {
    update['system.conditions'] = { ...(sys.conditions || {}), prone: false };
    // It gets up facing whichever way it likes: turns are free until it moves on (tw-movement.mjs).
    if (key) update['flags.mech-foundry.justStood'] = { key, meters: moveRecord(actor).meters };
  }
  if (Object.keys(update).length) await writeDoc(actor, update);
  const fall = res.success ? null : await resolveFall(actor, { levels: 0, rolls });
  await postCard(actor, 'Stand Up', { results: [res], fall, stood: res.success }, rolls);
  return { res, fall };
}

/** GM/owner tool: resolve a fall of N levels (e.g. a failed roll while moving into a lower hex). */
export async function manualFall(actor) {
  // Displaced into a lower hex this turn (from the map): the drop is filled in.
  const drop = actor.flags?.['mech-foundry']?.fallDrop;
  const levels0 = drop && drop.key && drop.key === currentTurnKey() ? num(drop.levels) : 0;
  const r = await DialogV2.wait({
    window: { title: `Fall — ${actor.name}`, icon: "fa-solid fa-person-falling" },
    content: `
      <div class="tw-attack-dialog">
        <div class="form-group"><label>Levels fallen <span class="tw-hint">${levels0 ? `from map: displaced ${levels0} levels down` : "0 = in place; a 'Mech that jumped this turn counts 0"}</span></label><input type="number" name="levels" value="${levels0}" min="0" /></div>
      </div>`,
    buttons: [
      { action: "fall", label: "Fall", icon: "fa-solid fa-person-falling", default: true, callback: (e, b) => ({ levels: num(b.form.elements.levels.value) }) },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
    ],
    rejectClose: false
  });
  if (!r || r === "cancel") return;
  beginRecording();
  const rolls = [];
  const fall = await resolveFall(actor, { levels: r.levels, rolls });
  if (levels0) await writeDoc(actor, { 'flags.mech-foundry.fallDrop': null });
  await postCard(actor, 'Fall', { results: [], fall }, rolls);
}

/**
 * Consciousness recovery roll for a sheet-only warrior: 2D6 ≥ the consciousness
 * number for current damage wakes them. With `auto`, skips warriors knocked out
 * this turn (End Phase of a later turn only). Linked characters recover under
 * A Time of War instead.
 */
export async function wakeRoll(actor, { auto = false } = {}) {
  const path = actor.system.pilot ? 'system.pilot' : 'system.crew';
  const crew = foundry.utils.deepClone(actor.system.pilot || actor.system.crew || {});
  if (linkedCrew(actor) || !crew.unconscious) return null;
  if (num(crew.hits) >= 6) return null;
  if (auto && crew.unconsciousKey && crew.unconsciousKey === currentTurnKey()) return null;
  const tn = consciousnessNumber(crew.hits);
  beginRecording();
  const roll = await new Roll("2d6").evaluate();
  const success = roll.total >= tn;
  if (success) { crew.unconscious = false; crew.unconsciousKey = ''; await writeDoc(actor, { [path]: crew }); }
  await postCard(actor, 'Consciousness Recovery', {
    results: [{ label: `${crew.name || 'Warrior'} (${num(crew.hits)} hits) wakes on ${tn}+`, mods: [], tn, total: roll.total, dice: diceOf(roll), success }],
    woke: success
  }, [roll]);
  return success;
}

/** As a phase ends: every warrior hurt in it rolls once to stay conscious (GM client). */
export async function consciousnessChecks(combat) {
  if (!game.user.isGM) return;
  const seen = new Set();
  for (const c of combat?.combatants ?? []) {
    const a = c.actor;
    if (a?.type !== 'mech' || seen.has(a.uuid) || !a.system.pilot?.checkDue) continue;
    seen.add(a.uuid);
    const crew = foundry.utils.deepClone(a.system.pilot), rolls = [];
    if (crew.unconscious || num(crew.hits) >= 6 || linkedCrew(a)) { await writeDoc(a, { 'system.pilot': { ...crew, checkDue: false } }); continue; }
    beginRecording();
    const { roll, total, tn, awake } = await consciousnessRoll(crew, rolls);
    await writeDoc(a, { 'system.pilot': crew });
    await postCard(a, 'Consciousness Roll', {
      results: [{ label: `${crew.name || 'Warrior'} (${num(crew.hits)} hit${num(crew.hits) === 1 ? '' : 's'}) stays conscious on ${tn}+`, mods: [], tn, total, dice: diceOf(roll), success: awake }],
      notes: awake ? [] : [`${crew.name || 'The warrior'} is knocked UNCONSCIOUS`]
    }, rolls);
  }
}

/** End Phase: every unconscious sheet-only warrior in the combat rolls to wake. GM client only. */
export async function endPhaseRecovery(combat) {
  if (!game.user.isGM) return;
  const seen = new Set();
  for (const c of combat?.combatants ?? []) {
    const a = c.actor;
    if (!a || seen.has(a.uuid) || !['mech', 'protomech', 'aerospace_fighter', 'small_craft'].includes(a.type)) continue;
    seen.add(a.uuid);
    await wakeRoll(a, { auto: true });
  }
}
