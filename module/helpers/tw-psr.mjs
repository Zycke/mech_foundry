/**
 * Warrior damage, Consciousness Rolls and Piloting Skill Roll bookkeeping (core
 * rulebook pp. 110–117: Piloting Skill Roll Table, Damaging a MechWarrior).
 *
 * Pure-ish helpers used while resolving damage: they mutate the in-memory crew
 * / pending-PSR state the damage resolver saves in its single write. Rolling a
 * pending PSR and resolving falls lives in tw-falls.mjs.
 *
 * Linked pilots: the hit ladder still advances, but consciousness is the linked
 * character's A Time of War condition (the crew-damage events apply AToW
 * damage), so the Total Warfare Consciousness Table is only rolled for
 * sheet-only pilots.
 */
import { rolled } from "./dice.mjs";
import { hasArmor } from "./tw-armor.mjs";
import { industrialTSM } from "./tw-mech-gear.mjs";
import { currentTurnKey, currentPhaseKey } from "./tw-turn.mjs";
import { hasAES } from "./tw-gear.mjs";
import { actuatorsInSlots } from "./tw-movement.mjs";

const num = (v) => Number(v) || 0;

/** Warrior Consciousness Table: total damage → consciousness number (6 = dead). */
export const CONSCIOUSNESS_TN = { 1: 3, 2: 5, 3: 7, 4: 10, 5: 11 };

/** Consciousness number for a warrior's current damage (a 0-hit unconscious pilot wakes on 3+). */
export function consciousnessNumber(hits) {
  return CONSCIOUSNESS_TN[Math.max(1, Math.min(5, num(hits)))];
}

/** In the attack phases a MechWarrior's Consciousness Roll waits for the end of the phase (core rulebook p. 117). */
export function rollsLater() {
  return ['Weapon Attack', 'Physical Attack'].includes(currentTurnKey() ? game.combat?.phaseName : '');
}

/**
 * Inflict warrior damage on in-memory crew state (`system.pilot` / `system.crew`).
 * Each point advances the hit ladder; an unlinked warrior then rolls once on the
 * Consciousness Table, at the number for all of its hits (skipped once
 * unconscious). With `later`, the roll waits for the end of the phase
 * (`crew.checkDue`, tw-falls.mjs consciousnessChecks). 6 points kills.
 * @returns {Promise<string[]>} card lines
 */
export async function warriorDamage(crew, points, { linked = false, rolls = [], source = '', later = false } = {}) {
  const who = crew.name || 'Pilot', tag = source ? ` (${source})` : '', before = num(crew.hits);
  crew.hits = Math.min(6, before + Math.max(0, num(points)));
  if (crew.hits === before) return [];
  const hits = `${crew.hits} hit${crew.hits > 1 ? 's' : ''}`;
  if (crew.hits >= 6) {
    crew.unconscious = true;
    crew.checkDue = false;
    return [`${who} takes damage${tag}: 6 hits — KILLED`];
  }
  if (linked) return [`${who} takes damage${tag}: ${hits} (A Time of War damage applied)`];
  if (crew.unconscious) return [`${who} takes damage${tag}: ${hits} (already unconscious)`];
  if (later) { crew.checkDue = true; return [`${who} takes damage${tag}: ${hits} — consciousness roll (${consciousnessNumber(crew.hits)}+) at the end of the phase`]; }
  const { total, tn, awake } = await consciousnessRoll(crew, rolls);
  return [`${who} takes damage${tag}: ${hits} — consciousness ${total} vs ${tn}, ${awake ? 'stays conscious' : 'knocked UNCONSCIOUS'}`];
}

/** Roll whether a warrior stays conscious with the hits it has; mutates `crew`. */
export async function consciousnessRoll(crew, rolls = []) {
  const tn = consciousnessNumber(crew.hits), roll = await rolled("2d6"), awake = roll.total >= tn;
  rolls.push(roll);
  crew.checkDue = false;
  if (!awake) { crew.unconscious = true; crew.unconsciousKey = currentTurnKey() ?? ''; }
  return { roll, total: roll.total, tn, awake };
}

/** A 'Mech's gyro: { hits, heavy (heavy-duty: 4 hits to destroy it), destroyed }. */
export function gyroState(sys) {
  const heavy = /heavy[\s-]*duty/i.test(sys?.gyroType ?? ''), hits = num(sys?.systemHits?.gyro);
  return { hits, heavy, destroyed: hits >= (heavy ? 4 : 2) };
}

/**
 * Standing Piloting Skill Roll modifiers (core rulebook p. 111, Preexisting
 * Damage and Special Cases): destroyed leg +4 (ignore that leg's actuators), hip
 * and upper / lower leg actuators +1 each (a foot none), gyro hit +2 (a
 * heavy-duty one +1 each); hardened armor +1, a small or torso-mounted cockpit
 * +1, AES in both legs −2. A destroyed gyro is an automatic fall.
 * The same values serve as the "Damage to 'Mech" trigger modifiers, so a
 * trigger adds nothing on top (no double counting).
 */
export function psrDamageMods(sys) {
  const mods = [];
  for (const [leg, label] of [['ll', 'Left leg'], ['rl', 'Right leg']]) {
    const st = sys?.structure?.[leg];
    if (st && num(st.max) > 0 && num(st.value) <= 0) { mods.push({ label: `${label} destroyed`, value: 4 }); continue; }
    const a = actuatorsInSlots(sys?.critSlots?.[leg]), n = a.hip + a.upperLeg + a.lowerLeg;
    if (n) mods.push({ label: `${label} actuator${n > 1 ? 's' : ''} ×${n}`, value: n });
  }
  if (sys?.structure?.ct && hasArmor('mech', sys, 'hardened')) mods.push({ label: 'Hardened armor', value: 1 });
  if (industrialTSM(sys)) mods.push({ label: 'Industrial TSM', value: 1 });
  if (/small|torso/i.test(sys?.cockpitType ?? '')) mods.push({ label: /torso/i.test(sys.cockpitType) ? 'Torso-mounted cockpit' : 'Small cockpit', value: 1 });
  if (hasAES({ type: 'mech', system: sys }, 'legs')) mods.push({ label: 'AES in the legs', value: -2 });
  const g = gyroState(sys);
  if (g.hits && !g.destroyed) mods.push({ label: g.heavy ? `Heavy-duty gyro hit${g.hits > 1 ? `s ×${g.hits}` : ''}` : 'Gyro hit', value: g.heavy ? g.hits : 2 });
  return mods;
}

/** Pending Piloting Skill Rolls on a unit: { reasons: [{key, label, mod, auto}], plus20 }. */
export function pendingPSR(actor) {
  const p = actor?.flags?.['mech-foundry']?.psr;
  return p?.reasons?.length ? p : null;
}

const AERO = new Set(['aerospace_fighter', 'small_craft']);

/** "Atlas: Piloting Skill Roll to avoid falling (20+ damage this phase)": what a unit's pending roll is for. */
export function psrLine(actor) {
  const why = (pendingPSR(actor)?.reasons ?? []).map(r => r.label);
  return why.length ? `${actor.name}: ${psrPurpose(AERO.has(actor.type))} (${why.join(', ')})` : '';
}

/** What a Piloting Skill Roll (or a Control Roll) is made for. */
export const psrPurpose = (control = false) => control ? 'Control Roll to avoid going out of control' : 'Piloting Skill Roll to avoid falling';

/** How many times this unit's pending rolls have been made: a chat card's Roll button is spent once this has moved on. */
export const psrRound = (actor) => num(actor?.flags?.['mech-foundry']?.psr?.round);

/** The flag value once the pending rolls have been made. */
export const psrRolled = (actor) => ({ reasons: [], plus20: false, round: psrRound(actor) + 1 });

/** Damage taken so far this phase (resets each phase; per attack outside combat). */
export function phaseDamageSoFar(actor) {
  const rec = actor?.flags?.['mech-foundry']?.phaseDamage;
  const key = currentPhaseKey();
  return key && rec?.key === key ? num(rec.total) : 0;
}

/**
 * Work out the PSRs a block of damage triggers on a 'Mech and merge them into
 * its pending list. Returns the flag updates to save with the damage.
 * @param {Actor} actor           the target, before this damage was saved
 * @param {object} after          { structure, systemHits } after this damage
 * @param {object[]} newCrits     actuator crits this attack: [{ loc, name }]
 * @param {number} damage         total damage this attack
 * @param {object[]} extra        further reasons from the attack itself (e.g. kicked, charged)
 */
export function damagePSRUpdate(actor, after, newCrits, damage, extra = []) {
  const key = currentPhaseKey();
  const before = phaseDamageSoFar(actor);
  const total = before + num(damage);
  const updates = key ? { 'flags.mech-foundry.phaseDamage': { key, total } } : {};
  if (actor.system?.conditions?.prone) return { updates, reasons: [] }; // already down

  const reasons = [...extra];
  const plus20 = total >= 20;
  if (plus20 && before < 20) reasons.push({ key: 'dmg20', label: '20+ damage this phase', mod: 1 });

  const { gyroType } = actor.system ?? {}, gBefore = gyroState(actor.system), gAfter = gyroState({ gyroType, systemHits: after.systemHits });
  if (gAfter.destroyed && !gBefore.destroyed) reasons.push({ key: 'gyroDestroyed', label: 'Gyro destroyed', mod: 0, auto: true });
  else if (gAfter.hits > gBefore.hits && !gAfter.heavy) reasons.push({ key: 'gyro', label: 'Gyro hit', mod: 0 });

  for (const leg of ['ll', 'rl']) {
    const b = actor.system?.structure?.[leg], a = after.structure?.[leg];
    const label = leg === 'll' ? 'Left' : 'Right';
    if (a && num(a.max) > 0 && num(a.value) <= 0 && num(b?.value) > 0) {
      reasons.push({ key: `legDestroyed_${leg}`, label: `${label} leg destroyed`, mod: 0, auto: true });
      continue;
    }
    // Hip and leg actuators: one roll a phase for each leg, however many are hit (a foot calls for none).
    const hits = newCrits.filter(x => x.loc === leg && /hip|leg/i.test(x.name ?? ''));
    if (hits.length && !(pendingPSR(actor)?.reasons ?? []).some(r => r.key === `act_${leg}`)) {
      reasons.push({ key: `act_${leg}`, label: `${label} ${hits.map(c => String(c.name).toLowerCase().replace(/ actuator$/, '')).join(' and ')} actuator destroyed`, mod: 0 });
    }
  }
  if (!reasons.length) {
    // Still carry the +1 for any PSR already pending this phase.
    const pend = pendingPSR(actor);
    if (pend && plus20 && !pend.plus20) updates['flags.mech-foundry.psr'] = { ...pend, plus20: true };
    return { updates, reasons };
  }
  updates['flags.mech-foundry.psr'] = queuePSR(actor, reasons, plus20);
  return { updates, reasons };
}

/** Merge new reasons into a unit's pending PSR list. */
export function queuePSR(actor, reasons, plus20 = false) {
  const pend = pendingPSR(actor) || { reasons: [], plus20: false };
  // One that adds up (`amount`) takes the place of the same one so far.
  const kept = pend.reasons.filter(r => !reasons.some(n => n.amount && n.key === r.key && n.when === (r.when ?? '')));
  return { reasons: [...kept, ...reasons], plus20: !!(pend.plus20 || plus20) };
}

/** Stand-up attempts this turn. */
export function standsThisTurn(actor) {
  const rec = actor?.flags?.['mech-foundry']?.stands;
  return rec && rec.key === currentTurnKey() ? num(rec.count) : 0;
}
