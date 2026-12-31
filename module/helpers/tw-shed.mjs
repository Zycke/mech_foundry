/**
 * What hangs under a fighter's wings and how it gets rid of it (Total Warfare p. 246, Strategic Operations p. 33): bombs and external fuel tanks.
 *
 * - At once: a Control Roll; failed, everything goes. Without one: said now, gone at the end of the next turn, in which it keeps to its Safe Thrust.
 *   Outside a battle it is simply taken off. What is dropped does no damage. Flag `dump` { combat, since (round), bombs, tanks }.
 */
import { BOMB_KINDS, bombCount, bombText, bombWrite, bombsHeld, takeBombs } from "./tw-bombs.mjs";
import { aeroTurnState, isAero, podFuel, safeThrust } from "./tw-aero.mjs";
import { askForm } from "./form-dialog.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { controlRoll, controlRollMods } from "./tw-aero-flight.mjs";
import { hitChance } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { skillMod } from "./tw-skills.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0, many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** "2 bombs, 3 external tanks (120 points)", or ''. */
export function wingsText(actor) { const s = actor.system; return [bombText(bombsHeld(s)), num(s.tanks) && `${many(num(s.tanks), 'external tank')} (${Math.floor(num(s.tankFuel))} points)`].filter(Boolean).join(', '); }
/** Take so many off: the emptiest tanks first. Returns { bombs, tanks, fuel } as they went. */
async function shed(actor, bombs, tanks, more = {}) {
  const s = actor.system, b = takeBombs(bombsHeld(s), bombs), t = Math.min(num(tanks), num(s.tanks)), left = num(s.tanks) - t, room = left * podFuel(s), fuel = Math.min(num(s.tankFuel), room);
  await writeDoc(actor, { ...bombWrite(s, b), 'system.tanks': left, 'system.tankFuel': fuel, 'system.tankLoad': Math.max(num(s.tankLoad), num(s.tanks)), ...more });
  return { bombs: b.he + b.cluster + b.laser, kinds: b, tanks: t, fuel: num(s.tankFuel) - fuel };
}

const gone = (x) => `${[bombText(x.kinds), x.tanks && many(x.tanks, 'external tank')].filter(Boolean).join(' and ') || 'Nothing'} dropped${x.fuel ? `, with ${Math.round(x.fuel)} points of fuel` : ''}.`;

/** Drop them. `slow`: at the end of next turn, without a roll. */
export async function dropStores(actor, { bombs = 0, tanks = 0, slow = false } = {}) {
  if (!currentTurnKey()) return shed(actor, bombs, tanks);
  if (slow) { await writeDoc(actor, { 'flags.mech-foundry.dump': { combat: game.combat.id, since: num(game.combat.round), bombs, tanks } }); await postCard(actor, 'Dropping stores', { results: [], notes: [`${actor.name} gets ready to drop ${[bombText(takeBombs(bombsHeld(actor.system), bombs)), tanks && many(tanks, 'external tank')].filter(Boolean).join(' and ')}: gone at the end of round ${num(game.combat.round) + 1}, if it keeps to its Safe Thrust.`], icon: 'fa-parachute-box' }, []); return null; }
  beginRecording();
  const rolls = [], r = await controlRoll(actor, 'Emergency drop', [], rolls), x = await shed(actor, r.success ? bombs : Infinity, r.success ? tanks : Infinity);
  await postCard(actor, 'Dropping stores', { results: [r], notes: [`${r.success ? '' : 'Everything goes: '}${gone(x)}`], icon: 'fa-parachute-box' }, rolls);
  return x;
}
/** End Phase (GM): what was to be dropped. */
export async function shedEndPhase(combat) {
  if (!game.user.isGM) return;
  for (const c of combat.combatants ?? []) {
    const a = c.actor, d = a?.flags?.['mech-foundry']?.dump;
    if (!d?.combat || !isAero(a) || unitDestroyed(a)) continue;
    if (d.combat !== combat.id) { await writeDoc(a, { 'flags.mech-foundry.dump': null }); continue; }
    if (num(combat.round) <= num(d.since)) continue;
    if (num(aeroTurnState(a).thrust) > safeThrust(a.system)) { await postCard(a, 'Dropping stores', { results: [], notes: [`${a.name} went over its Safe Thrust: nothing is dropped. It can try again next turn.`], icon: 'fa-parachute-box' }, []); await writeDoc(a, { 'flags.mech-foundry.dump': { ...d, since: num(combat.round) } }); continue; }
    beginRecording();
    await postCard(a, 'Dropping stores', { results: [], notes: [gone(await shed(a, d.bombs, d.tanks, { 'flags.mech-foundry.dump': null }))], icon: 'fa-parachute-box' }, []);
  }
}
/** Ask what to drop. */
export async function askShed(actor) {
  const s = actor.system, held = bombsHeld(s), bombs = bombCount(s), tanks = num(s.tanks), fight = !!currentTurnKey();
  if (!bombs && !tanks) return void ui.notifications.info(`Nothing hangs under ${actor.name}'s wings.`);
  const tn = num(skillMod(actor, 'piloting').value) + controlRollMods(actor).reduce((t, m) => t + num(m.value), 0), field = (name, label, n, on) => n ? `<div class="form-group"><label>${label}</label><input type="number" name="${name}" min="0" max="${n}" value="${on}" /> of ${n}</div>` : '';
  const r = await askForm({ title: `${actor.name}: drop stores`, label: 'Drop them', icon: 'fa-solid fa-parachute-box', content: `<div class="tw-attack-dialog mf-landing">${field('tanks', 'External tanks', tanks, tanks)}${BOMB_KINDS.map(k => field(k.field, k.key === 'he' ? 'Bombs' : `${k.label} bombs`, held[k.key], tanks ? 0 : held[k.key])).join('')}
      ${fight ? `<div class="form-group"><label>When</label><select name="when"><option value="now">At once: Control Roll ${Math.max(2, tn)}+ (${hitChance(tn)}%)</option><option value="next">At the end of next turn, no roll</option></select></div><p class="tw-hint">Fail the roll and everything goes. Without a roll it has to keep to its Safe Thrust next turn.</p>` : ''}
      ${num(s.tankFuel) ? `<p>There are ${Math.floor(num(s.tankFuel))} points of fuel in the tanks: what doesn't fit into those that stay is lost.</p>` : ''}</div>`,
    read: (f) => ({ bombs: takeBombs(held, Object.fromEntries(BOMB_KINDS.map(k => [k.key, Math.max(0, num(f[k.field]?.value))]))), tanks: Math.min(tanks, Math.max(0, num(f.tanks?.value))), slow: f.when?.value === 'next' }) });
  return r && r.bombs.he + r.bombs.cluster + r.bombs.laser + r.tanks ? dropStores(actor, r) : null;
}
