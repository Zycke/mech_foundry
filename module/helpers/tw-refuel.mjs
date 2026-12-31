/**
 * Refueling in space (Strategic Operations pp. 32-33), on the space map.
 *
 * - On a line: a fighter or small craft in the hex of a ship of its side that has bays for them, on her heading and with her velocity. Through the next turn
 *   neither spends thrust nor fires; as it ends, a Control Roll: 1 ton, and one more for each point above. One craft for every six cubicles, six at most.
 *   Made to thrust, or out of control, they break off and may collide. A shot that hits one of them strikes another of them on a 6 (1D6).
 * - Aboard: a ton a turn once it has landed in her bay. Docked ships: a ton a turn too (house decision: the book has no rate for them).
 * - The fuel comes from her holds or out of her own tank, as chosen.
 *
 * Air flag `refuel` { to (uuid), since (round), from: 'holds' | 'tank', way: 'line' | 'dock' }; for a craft in a bay, which isn't on the map, the flag
 * `pump` { combat, to, since, from }.
 */
import { airBattle, airState, airUnits, hasFlown } from "./tw-air.mjs";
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
const LINES = { aerospace_fighter: 1, small_craft: 1 };

/* ---------------- Who gives, and how much ---------------- */

/** The tons a ship can give: { holds, tank }. */
export function fuelAboard(ship) { return { holds: cents(num(ship.system.cargoSupplies?.ship?.fuel)), tank: tracksFuel(ship.system) ? Math.floor(fuelHeld(ship.system) / fuelType(ship.system).perTon * 100) / 100 : 0 }; }
/** How many craft can hang on her lines at once: one for every six cubicles for fighters and small craft, six at most. */
export const linesOf = (ship) => { const n = bayList(ship).flatMap(b => b.components ?? []).filter(c => ['aeroCubicle', 'smallCraftCubicle'].includes(c.type)).length; return n ? Math.min(6, Math.max(1, Math.floor(n / 6))) : 0; };
/** Those on her lines. */
export const onLines = (ship) => airUnits().filter(u => u.state?.refuel?.way === 'line' && u.state.refuel.to === ship.uuid && !u.lost);
const wants = (actor) => tracksFuel(actor.system) && fuelNeed(actor).points > 0 && fuelType(actor.system).kind === 'ship';
const together = (a, b) => { const x = airState(a), y = airState(b); return !!x && !!y && x.q === y.q && x.r === y.r && x.head === y.head && speedOf(a) === speedOf(b); };
/** Ships it could take fuel from: [{ ship, name, way, why }]. */
export function tankers(actor) {
  const me = unitOf(actor), at = me?.state;
  if (!at || !airBattle().space || at.entering || at.refuel || at.dock || unitDestroyed(actor) || !wants(actor)) return [];
  const ours = airUnits().filter(u => u.state && !u.lost && u.actor !== actor && isShip(u.actor) && (u.side < 0) === (me.side < 0));
  if (isShip(actor)) return ours.filter(u => at.docked?.to === u.actor.uuid || u.state.docked?.to === actor.uuid).map(u => ({ ship: u.actor, name: u.name, way: 'dock', why: empty(u.actor) }));
  if (!LINES[actor.type]) return [];
  return ours.filter(u => u.state.q === at.q && u.state.r === at.r && linesOf(u.actor)).map(u => {
    const s = u.actor, loose = [actor, s].find(a => a.system.conditions?.outOfControl);
    return { ship: s, name: u.name, way: 'line', why: loose ? `${loose.name} is out of control.` : at.head !== u.state.head ? 'It has to be on her heading.' : speedOf(actor) !== speedOf(s) ? `It has to have her velocity, ${speedOf(s)}.` : !hasFlown(actor) || !hasFlown(s) ? 'When both have flown.' : onLines(s).length >= linesOf(s) ? 'All her lines are taken.' : empty(s) };
  });
}
const empty = (ship) => { const f = fuelAboard(ship); return f.holds > 0 || f.tank > 0 ? '' : 'She has no fuel to give.'; };

/** Move up to so many tons from a ship to a craft: { points, tons }. */
async function pour(ship, actor, from, most) {
  const { points, perTon } = fuelNeed(actor), have = fuelAboard(ship)[from === 'tank' ? 'tank' : 'holds'], got = Math.min(points, Math.floor(Math.min(most, have) * perTon + 1e-6));
  if (got <= 0) return { points: 0, tons: 0 };
  const tons = Math.min(have, Math.ceil(got / perTon * 100 - 1e-6) / 100);
  await writeDoc(ship, from === 'tank' ? fuelData(ship.system, fuelHeld(ship.system) - tons * fuelType(ship.system).perTon) : { 'system.cargoSupplies.ship.fuel': cents(have - tons) });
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
  await lay(actor, { to: ship.uuid, since: round(), from, way: t.way });
  await postCard(actor, 'Refueling', { results: [], notes: [t.way === 'line' ? `${actor.name} takes a fuel line from ${ship.name}. Until the end of round ${round() + 1} neither may spend thrust or fire.` : `${actor.name} takes on fuel from ${ship.name}, a ton a turn.`], icon: 'fa-gas-pump' }, []);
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
  if (r?.way === 'line') { const ship = unitOf({ uuid: r.to })?.actor; return ship ? [ship, ...onLines(ship).map(u => u.actor).filter(a => a.uuid !== actor.uuid)] : []; }
  return isShip(actor) ? onLines(actor).map(u => u.actor) : [];
}
/** Why it holds still and its fire, or ''. The turn it began in is its own. */
export function lineBlock(actor) {
  const held = (r) => r?.way === 'line' && round() > num(r.since);
  if (held(airState(actor)?.refuel)) return `${actor.name} is on a fuel line`;
  const list = isShip(actor) && airBattle().on ? onLines(actor).filter(u => held(u.state.refuel)) : [];
  return list.length ? `${list.map(u => u.name).join(', ')} ${list.length === 1 ? 'is' : 'are'} on ${actor.name}'s fuel lines` : '';
}
setFuelLines(lineBlock);
/** A hit on one of those on a line: on a 6 it strikes another of them. */
export async function strayShot(target, rolls) {
  const others = tiedTo(target).filter(a => !unitDestroyed(a));
  if (!others.length) return null;
  const r = await new Roll("1d6").evaluate(), pick = r.total === 6 && others.length > 1 ? await new Roll(`1d${others.length}`).evaluate() : null;
  rolls.push(r, ...(pick ? [pick] : []));
  return r.total === 6 ? others[pick ? pick.total - 1 : 0] : null;
}

/* ---------------- The End Phase ---------------- */

/** Fuel flows (GM). */
export async function refuelEndPhase(combat) {
  if (!game.user.isGM || !airBattle(combat).space) return;
  for (const u of airUnits(combat).filter(x => x.state?.refuel && !x.lost)) {
    const { actor, name } = u, r = airState(actor)?.refuel, to = airUnits(combat).find(x => x.actor.uuid === r?.to), ship = to?.actor;
    if (!r) continue;
    if (r.way === 'dock') {
      const linked = u.state.docked?.to === r.to || to?.state?.docked?.to === actor.uuid, p = linked && !to.lost ? await pour(ship, actor, r.from, 1) : { tons: 0 };
      if (!p.tons || !wants(actor)) { await lay(actor, null); await postCard(actor, 'Refueling', { results: [], notes: [p.tons ? poured(actor, ship, p, r.from) : `${name} stops taking on fuel: ${linked ? `${to.name} has no more to give` : 'they are no longer docked'}.`], icon: 'fa-gas-pump' }, []); }
      continue;
    }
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
  const mods = [{ label: 'Piloting', value: num(skillMod(actor, 'piloting').value) }, ...controlRollMods(actor)], tn = sum(mods);
  const r = await askForm({ title: `${actor.name}: fuel from ${ship.name}`, label: t.way === 'line' ? 'Take the line' : 'Take on fuel', icon: 'fa-solid fa-gas-pump', content: `<div class="tw-attack-dialog mf-landing"><p>It has ${tankText(actor)}, and takes ${need.points.toLocaleString()} more: ${need.tons} t.</p>
      <div class="form-group"><label>From</label><select name="from"><option value="holds" ${f.holds ? '' : 'disabled'}>Her holds: ${f.holds} t</option><option value="tank" ${f.holds ? '' : 'selected'} ${f.tank ? '' : 'disabled'}>Her own tank: ${f.tank} t</option></select></div>
      ${t.way === 'line' ? `<div class="odds"><p class="roll">Control Roll <b>${Math.max(2, tn)}+</b> (${hitChance(tn)}%)</p><ul>${mods.map((m, i) => `<li><span>${esc(m.label)}</span><b>${i && m.value > 0 ? '+' : ''}${m.value}</b></li>`).join('')}</ul></div><p>1 t, and one more for each point above. Neither of them may spend thrust or fire until the end of round ${round() + 1}.</p>` : `<p>${instant ? 'Nothing is running: the tank is filled at once.' : 'A ton at the end of every turn, from the next one on.'}</p>`}</div>`,
    read: (x) => ({ from: x.from.value }) });
  if (!r) return null;
  return bay ? startPump(actor, ship, r.from) : startRefuel(actor, ship, r.from);
}
/** What the panel of the space map says about fuel, or null. */
export function refuelContext(actor) {
  const r = airState(actor)?.refuel, lines = isShip(actor) ? onLines(actor) : [], name = (uuid) => unitOf({ uuid })?.name ?? 'a ship';
  const out = { on: r ? { name: name(r.to), line: r.way === 'line', until: num(r.since) + 1 } : null, lines: lines.map(u => u.name).join(', '), from: r ? [] : tankers(actor).map(t => ({ uuid: t.ship.uuid, name: t.name, why: t.why })) };
  return out.on || out.lines || out.from.length ? out : null;
}
