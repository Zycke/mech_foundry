/**
 * Refueling in flight (Strategic Operations pp. 32-33), on the space map and the air map.
 *
 * - On a line: a fighter or small craft in the hex of a ship of its side that has bays for them, on her heading and with her velocity. Through the next turn
 *   neither spends thrust nor fires; as it ends, a Control Roll: 1 ton, and one more for each point above. One craft for every six cubicles, six at most.
 *   Made to thrust, or out of control, they break off and may collide. A shot that hits one of them strikes another of them on a 6 (1D6).
 * - Aboard: a ton a turn once it has landed in her bay. Docked ships: a ton a turn too (house decision: the book has no rate for them).
 * - In the air (p. 33): behind a tanker of its side, a craft with refueling drogues (`system.drogues`), one craft each. Six turns in its hex, on its heading, at
 *   its altitude and velocity and with the same thrust; from the sixth End Phase on a Control Roll each turn: 1 ton, and one more for every 2 points above.
 *   Failed by 3 or more they start over. A hit on one of them strikes another on a 4 or more.
 * - The fuel comes from her holds or out of her own tank, as chosen.
 *
 * Air flag `refuel` { to (uuid), since (round), from: 'holds' | 'tank', way: 'line' | 'dock' | 'drogue', n (turns in step) }; for a craft in a bay, which isn't on the map, the flag
 * `pump` { combat, to, since, from }.
 */
import { rolled } from "./dice.mjs";
import { airBattle, airState, airUnits, altitudeOf, hasFlown, inSpace, sameMap } from "./tw-air.mjs";
import { aboard } from "./tw-space.mjs";
import { askForm } from "./form-dialog.mjs";
import { controlRoll, controlRollMods } from "./tw-aero-flight.mjs";
import { aeroTurnState, fuelData, fuelHeld, fuelType, setFuelLines, tracksFuel } from "./tw-aero.mjs";
import { bayList } from "./cargo.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { collide } from "./tw-contact.mjs";
import { fuelNeed } from "./locations.mjs";
import { hitChance } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { isShip } from "./tw-ship.mjs";
import { skillMod } from "./tw-skills.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, m) => t + num(m.value), 0), esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t), cents = (n) => Math.round(n * 100) / 100;
const speedOf = (a) => num(a.system.flight?.velocity), round = () => num(game.combat?.round), unitOf = (actor) => airUnits().find(u => u.actor.uuid === actor?.uuid);
const LINES = { aerospace_fighter: 1, small_craft: 1 }, IN_STEP = 6;

/* ---------------- Who gives, and how much ---------------- */

/** The tons a ship or a tanker can give: { holds (a tanker's `system.giveFuel`), tank }. */
const HOLDS = (s) => s.type === 'aerospace_fighter' ? 'system.giveFuel' : 'system.cargoSupplies.ship.fuel';
export function fuelAboard(ship) { return { holds: cents(num(foundry.utils.getProperty(ship, HOLDS(ship)))), tank: tracksFuel(ship.system) ? Math.floor(fuelHeld(ship.system) / fuelType(ship.system).perTon * 100) / 100 : 0 }; }
/** How many craft can hang on her lines at once: one for every six cubicles for fighters and small craft, six at most. */
export const linesOf = (ship) => { const n = bayList(ship).flatMap(b => b.components ?? []).filter(c => ['aeroCubicle', 'smallCraftCubicle'].includes(c.type)).length; return n ? Math.min(6, Math.max(1, Math.floor(n / 6))) : 0; };
/** Those on her lines. */
export const onLines = (ship) => airUnits().filter(u => ['line', 'drogue'].includes(u.state?.refuel?.way) && u.state.refuel.to === ship.uuid && !u.lost);
const wants = (actor) => tracksFuel(actor.system) && fuelNeed(actor).points > 0;
const together = (a, b) => { const x = airState(a), y = airState(b); return !!x && !!y && x.q === y.q && x.r === y.r && x.head === y.head && speedOf(a) === speedOf(b) && sameMap(a, b) && (inSpace(a) || altitudeOf(a) === altitudeOf(b)); };
/** Ships it could take fuel from: [{ ship, name, way, why }]. */
export function tankers(actor) {
  const me = unitOf(actor), at = me?.state;
  if (!at || airBattle().mode !== 'fly' || at.entering || at.refuel || at.dock || unitDestroyed(actor) || !wants(actor)) return [];
  const side = airUnits().filter(u => u.state && !u.lost && u.actor !== actor && (u.side < 0) === (me.side < 0) && sameMap(u.actor, actor)), kind = fuelType(actor.system).kind;
  if (!inSpace(actor)) return !LINES[actor.type] ? [] : side.filter(u => LINES[u.actor.type] && num(u.actor.system.drogues) > 0 && !u.state.refuel && u.state.q === at.q && u.state.r === at.r).map(u => {
    const s = u.actor, loose = [actor, s].find(a => a.system.conditions?.outOfControl);
    return { ship: s, name: u.name, way: 'drogue', why: loose ? `${loose.name} is out of control.` : fuelType(s.system).kind !== kind && !fuelAboard(s).holds ? 'It carries another kind of fuel.' : altitudeOf(actor) !== altitudeOf(s) ? `It has to be at its altitude, ${altitudeOf(s)}.` : at.head !== u.state.head ? 'It has to be on its heading.' : speedOf(actor) !== speedOf(s) ? `It has to have its velocity, ${speedOf(s)}.` : !hasFlown(actor) || !hasFlown(s) ? 'When both have flown.' : onLines(s).length >= num(s.system.drogues) ? 'All its drogues are taken.' : empty(s) };
  });
  if (kind !== 'ship') return [];
  const ours = side.filter(u => isShip(u.actor));
  if (isShip(actor)) return ours.filter(u => at.docked?.to === u.actor.uuid || u.state.docked?.to === actor.uuid).map(u => ({ ship: u.actor, name: u.name, way: 'dock', why: empty(u.actor) }));
  if (!LINES[actor.type]) return [];
  return ours.filter(u => u.state.q === at.q && u.state.r === at.r && linesOf(u.actor)).map(u => {
    const s = u.actor, loose = [actor, s].find(a => a.system.conditions?.outOfControl);
    return { ship: s, name: u.name, way: 'line', why: loose ? `${loose.name} is out of control.` : at.head !== u.state.head ? 'It has to be on her heading.' : speedOf(actor) !== speedOf(s) ? `It has to have her velocity, ${speedOf(s)}.` : !hasFlown(actor) || !hasFlown(s) ? 'When both have flown.' : onLines(s).length >= linesOf(s) ? 'All her lines are taken.' : empty(s) };
  });
}
const empty = (ship) => { const f = fuelAboard(ship); return f.holds > 0 || f.tank > 0 ? '' : `${isShip(ship) ? 'She' : 'It'} has no fuel to give.`; };

/** Move up to so many tons from a ship to a craft: { points, tons }. */
async function pour(ship, actor, from, most) {
  const { points, perTon } = fuelNeed(actor), have = fuelAboard(ship)[from === 'tank' ? 'tank' : 'holds'], got = Math.min(points, Math.floor(Math.min(most, have) * perTon + 1e-6));
  if (got <= 0) return { points: 0, tons: 0 };
  const tons = Math.min(have, Math.ceil(got / perTon * 100 - 1e-6) / 100);
  await writeDoc(ship, from === 'tank' ? fuelData(ship.system, fuelHeld(ship.system) - tons * fuelType(ship.system).perTon) : { [HOLDS(ship)]: cents(have - tons) });
  await writeDoc(actor, fuelData(actor.system, fuelHeld(actor.system) + got));
  return { points: got, tons };
}
const tankText = (a) => `${Math.floor(fuelHeld(a.system)).toLocaleString()} points`;
const poured = (actor, ship, p, from) => `${actor.name} takes ${p.tons} t from ${ship.name}'s ${from === 'tank' ? 'tank' : 'holds'}: ${p.points} points, ${fuelNeed(actor).points ? `now ${tankText(actor)}` : 'and is full'}.`;

/* ---------------- Beginning and ending ---------------- */

const lay = (actor, refuel) => writeDoc(actor, { 'flags.mech-foundry.air': { ...airState(actor), refuel } });
export async function startRefuel(actor, ship, from = 'holds') {
  const t = tankers(actor).find(x => x.ship === ship || x.ship.uuid === ship?.uuid);
  if (!t || t.why) { ui.notifications.warn(t?.why || 'There is nobody to take fuel from.'); return false; }
  // Nothing is running: docked ships just fill up.
  if (t.way === 'dock' && !game.combat?.started) { const p = await pour(ship, actor, from, Infinity); await postCard(actor, 'Refueling', { results: [], notes: [p.tons ? poured(actor, ship, p, from) : `${ship.name} has nothing to give.`], icon: 'fa-gas-pump' }, []); return true; }
  await lay(actor, { to: ship.uuid, since: round(), from, way: t.way, n: 0 });
  await postCard(actor, 'Refueling', { results: [], notes: [t.way === 'line' ? `${actor.name} takes a fuel line from ${ship.name}. Until the end of round ${round() + 1} neither may spend thrust or fire.` : t.way === 'drogue' ? `${actor.name} falls in behind ${ship.name}: six turns in step, then the fuel flows.` : `${actor.name} takes on fuel from ${ship.name}, a ton a turn.`], icon: 'fa-gas-pump' }, []);
  return true;
}
/** Let go of the line, or stop the pump. */
export const stopRefuel = (actor) => airState(actor)?.refuel ? lay(actor, null) : writeDoc(actor, { 'flags.mech-foundry.pump': null });
/** Send everybody off her lines. */
export async function clearLines(ship) { for (const u of onLines(ship)) await stopRefuel(u.actor); }

/** The craft in her bays that could take fuel, and those that do: [{ actor, pct, pumping }]. */
const pumpOf = (actor) => { const p = actor.flags?.['mech-foundry']?.pump; return p?.to && p.combat === (game.combat?.id ?? '') ? p : null; };
export const inBay = (ship) => aboard(ship).filter(a => tracksFuel(a.system)).map(actor => ({ actor, pct: Math.floor(fuelHeld(actor.system) / Math.max(1, fuelHeld(actor.system) + fuelNeed(actor).points) * 100), pumping: pumpOf(actor)?.to === ship.uuid, wants: wants(actor) }));
export async function startPump(actor, ship, from = 'holds') { return writeDoc(actor, { 'flags.mech-foundry.pump': { combat: game.combat?.id ?? '', to: ship.uuid, since: round(), from } }); }

/** Is a unit on a fuel line now, or giving fuel through one? The units it is tied to. */
export function tiedTo(actor) {
  const r = airState(actor)?.refuel;
  if (['line', 'drogue'].includes(r?.way)) { const ship = unitOf({ uuid: r.to })?.actor; return ship ? [ship, ...onLines(ship).map(u => u.actor).filter(a => a.uuid !== actor.uuid)] : []; }
  return onLines(actor).map(u => u.actor);
}
/** Why it holds still and its fire, or ''. The turn it began in is its own. */
export function lineBlock(actor) {
  const held = (r) => r?.way === 'line' && round() > num(r.since);
  if (held(airState(actor)?.refuel)) return `${actor.name} is on a fuel line`;
  const list = isShip(actor) && airBattle().on ? onLines(actor).filter(u => held(u.state.refuel)) : [];
  return list.length ? `${list.map(u => u.name).join(', ')} ${list.length === 1 ? 'is' : 'are'} on ${actor.name}'s fuel lines` : '';
}
setFuelLines(lineBlock);
/** A hit on one of those on a line: on a 6 it strikes another of them (4 or more behind a tanker in the air). */
export async function strayShot(target, rolls) {
  const others = tiedTo(target).filter(a => !unitDestroyed(a));
  if (!others.length) return null;
  const r = await rolled("1d6"), need = airBattle().space ? 6 : 4, pick = r.total >= need && others.length > 1 ? await rolled(`1d${others.length}`) : null;
  rolls.push(r, ...(pick ? [pick] : []));
  return r.total >= need ? others[pick ? pick.total - 1 : 0] : null;
}

/* ---------------- The End Phase ---------------- */

/** A turn behind a tanker in the air. */
async function inStep(combat, { actor, name }, to, r) {
  const ship = to?.actor, thrust = (a) => num(aeroTurnState(a).thrust), loose = [actor, ship].find(a => a?.system.conditions?.outOfControl);
  const why = !to?.state || to.lost ? 'the tanker is gone' : loose ? `${loose.name} is out of control` : !together(actor, ship) ? 'they are no longer in step' : thrust(actor) !== thrust(ship) ? `it spent ${thrust(actor)} thrust and the tanker ${thrust(ship)}` : '', end = (notes, results = [], rolls = []) => postCard(actor, 'Refueling', { results, notes, icon: 'fa-gas-pump' }, rolls);
  if (why) { await lay(actor, null); return end([`${name} falls out of step: ${why}. No fuel flows.`]); }
  const n = Math.min(IN_STEP, num(r.n) + 1);
  if (n < IN_STEP) return lay(actor, { ...r, n });
  beginRecording();
  const rolls = [], res = await controlRoll(actor, `Behind ${to.name}`, [], rolls), p = res.success ? await pour(ship, actor, r.from, 1 + Math.floor(Math.max(0, num(res.total) - num(res.tn)) / 2)) : { tons: 0 }, over = res.success && (!p.tons || !wants(actor)), again = !res.success && num(res.mof) >= 3;
  await lay(actor, over ? null : { ...r, n: again ? 0 : n });
  return end([p.tons ? poured(actor, ship, p, r.from) : res.success ? `${to.name} has nothing to give.` : again ? 'No fuel flows, and they are out of step: six turns more.' : 'No fuel flows. It stays in step, and tries again next turn.'], [res], rolls);
}
/** Fuel flows (GM). */
export async function refuelEndPhase(combat) {
  if (!game.user.isGM || airBattle(combat).mode !== 'fly') return;
  for (const u of airUnits(combat).filter(x => x.state?.refuel && !x.lost)) {
    const { actor, name } = u, r = airState(actor)?.refuel, to = airUnits(combat).find(x => x.actor.uuid === r?.to), ship = to?.actor;
    if (!r) continue;
    if (r.way === 'dock') {
      const linked = u.state.docked?.to === r.to || to?.state?.docked?.to === actor.uuid, p = linked && !to.lost ? await pour(ship, actor, r.from, 1) : { tons: 0 };
      if (!p.tons || !wants(actor)) { await lay(actor, null); await postCard(actor, 'Refueling', { results: [], notes: [p.tons ? poured(actor, ship, p, r.from) : `${name} stops taking on fuel: ${linked ? `${to.name} has no more to give` : 'they are no longer docked'}.`], icon: 'fa-gas-pump' }, []); }
      continue;
    }
    if (r.way === 'drogue') { await inStep(combat, u, to, r); continue; }
    const loose = [actor, ship].find(a => a?.system.conditions?.outOfControl), pushed = [actor, ship].find(a => a && num(aeroTurnState(a).thrust) > 0), waiting = num(combat.round) <= num(r.since);
    const why = !to?.state || to.lost ? 'the ship is gone' : loose ? `${loose.name} is out of control` : pushed && !waiting ? `${pushed.name} had to use thrust` : !together(actor, ship) ? 'they have drifted apart' : '';
    if (why) {
      await lay(actor, null);
      await postCard(actor, 'Refueling', { results: [], notes: [`${name} breaks off: ${why}. No fuel flows.`], icon: 'fa-gas-pump' }, []);
      if ((loose || pushed) && to?.state && !to.lost) await collide(actor);
      continue;
    }
    if (waiting) continue;
    beginRecording();
    const rolls = [], res = await controlRoll(actor, `On ${to.name}'s fuel line`, [], rolls), p = res.success ? await pour(ship, actor, r.from, 1 + Math.max(0, num(res.total) - num(res.tn))) : { tons: 0 };
    await lay(actor, null);
    await postCard(actor, 'Refueling', { results: [res], notes: [p.tons ? poured(actor, ship, p, r.from) : res.success ? `${to.name} has nothing to give.` : 'No fuel flows. It can try again.'], icon: 'fa-gas-pump' }, rolls);
  }
  if (!airBattle(combat).space) return;
  // In the bays.
  for (const u of airUnits(combat).filter(x => x.state && !x.lost && isShip(x.actor))) for (const { actor } of inBay(u.actor).filter(x => x.pumping)) {
    const pump = pumpOf(actor);
    if (num(combat.round) <= num(pump.since)) continue;
    const p = await pour(u.actor, actor, pump.from, 1);
    if (p.tons && wants(actor)) continue;
    await stopRefuel(actor);
    await postCard(actor, 'Refueling', { results: [], notes: [p.tons ? poured(actor, u.actor, p, pump.from) : `${u.actor.name} has no more fuel for ${actor.name}: it has ${tankText(actor)}.`], icon: 'fa-gas-pump' }, []);
  }
}

/* ---------------- The window ---------------- */

/** Ask where the fuel comes from, and begin. `bay`: the craft is in one of her bays. */
export async function askRefuel(actor, ship, { bay = false } = {}) {
  const t = bay ? { way: 'bay', why: !wants(actor) ? 'Its tank is full.' : empty(ship) } : tankers(actor).find(x => x.ship.uuid === ship?.uuid), f = fuelAboard(ship), need = fuelNeed(actor), instant = t?.way === 'dock' && !game.combat?.started;
  if (!t || t.why) return void ui.notifications.warn(t?.why || 'There is nobody to take fuel from.');
  const mods = [{ label: 'Piloting', value: num(skillMod(actor, 'piloting').value) }, ...controlRollMods(actor)], tn = sum(mods), whose = isShip(ship) ? 'Her' : 'Its';
  const r = await askForm({ title: `${actor.name}: fuel from ${ship.name}`, label: t.way === 'line' ? 'Take the line' : t.way === 'drogue' ? 'Fall in behind it' : 'Take on fuel', icon: 'fa-solid fa-gas-pump', content: `<div class="tw-attack-dialog mf-landing"><p>It has ${tankText(actor)}, and takes ${need.points.toLocaleString()} more: ${need.tons} t.</p>
      <div class="form-group"><label>From</label><select name="from"><option value="holds" ${f.holds ? '' : 'disabled'}>${isShip(ship) ? 'Her holds' : 'What it carries to give away'}: ${f.holds} t</option><option value="tank" ${f.holds ? '' : 'selected'} ${f.tank && fuelType(ship.system).kind === fuelType(actor.system).kind ? '' : 'disabled'}>${whose} own tank: ${f.tank} t</option></select></div>
      ${['line', 'drogue'].includes(t.way) ? `<div class="odds"><p class="roll">Control Roll <b>${Math.max(2, tn)}+</b> (${hitChance(tn)}%)</p><ul>${mods.map((m, i) => `<li><span>${esc(m.label)}</span><b>${i && m.value > 0 ? '+' : ''}${m.value}</b></li>`).join('')}</ul></div><p>${t.way === 'line' ? `1 t, and one more for each point above. Neither of them may spend thrust or fire until the end of round ${round() + 1}.` : 'After six turns in step (same hex, heading, altitude, velocity and thrust) a roll at the end of every turn: 1 t, and one more for every 2 points above.'}</p>` : `<p>${instant ? 'Nothing is running: the tank is filled at once.' : 'A ton at the end of every turn, from the next one on.'}</p>`}</div>`,
    read: (x) => ({ from: x.from.value }) });
  if (!r) return null;
  return bay ? startPump(actor, ship, r.from) : startRefuel(actor, ship, r.from);
}
/** "Turn 3 of 6 behind Stork: ..." and what it takes to stay there. */
function stepText(actor, r) {
  const s = unitOf({ uuid: r.to })?.actor, flown = s && hasFlown(s);
  return `${num(r.n) >= IN_STEP ? 'In step' : `${num(r.n)} of ${IN_STEP} turns in step`} behind ${s?.name ?? 'the tanker'}. ${flown ? `It has flown: velocity ${speedOf(s)}, altitude ${altitudeOf(s)}, thrust ${num(aeroTurnState(s).thrust)}. Do the same.` : 'Let it fly first, then do the same: hex, heading, altitude, velocity and thrust.'}`;
}
/** What the panel of the map says about fuel, or null. */
export function refuelContext(actor) {
  const r = airState(actor)?.refuel, lines = onLines(actor), name = (uuid) => unitOf({ uuid })?.name ?? 'a ship';
  const out = { ship: isShip(actor), on: r ? { name: name(r.to), line: r.way === 'line', until: num(r.since) + 1, step: r.way === 'drogue' ? stepText(actor, r) : '' } : null, lines: lines.map(u => u.name).join(', '), from: r ? [] : tankers(actor).map(t => ({ uuid: t.ship.uuid, name: t.name, why: t.why })) };
  return out.on || out.lines || out.from.length ? out : null;
}
