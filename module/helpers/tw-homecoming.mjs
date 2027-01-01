/**
 * When a space battle ends: the fighters still out come home (this system's own; the books leave it to the players).
 *
 * The GM is asked once, as the encounter is deleted or the air battle ended. Everybody's own ship is suggested, or, when she is
 * destroyed or has left without them, another ship of their side in the battle with room. Whoever comes home is under control again.
 * - Home is the ship whose cubicle a craft was put in by hand, else the ship its MTOE unit is based on.
 * - On another ship they get a cubicle of their own; when all of a unit's craft go there, the unit is based there.
 */
import { bayList } from "./cargo.mjs";
import { askForm } from "./form-dialog.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { updateRoster } from "./roster.mjs";
import { airBattle } from "./tw-air.mjs";
import { actorMarks } from "./tw-air-detail.mjs";
import { fuelHeld, fuelTank, isAero, tracksFuel } from "./tw-aero.mjs";
import { postCard } from "./tw-falls.mjs";
import { loseUnit } from "./tw-ground.mjs";
import { isShip, landed } from "./tw-ship.mjs";
import { HANGAR, berthOf } from "./tw-space.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));
const sum = (armor, key) => Object.values(armor ?? {}).reduce((t, a) => t + num(a?.[key]), 0);
const companies = () => [...game.actors].filter(a => a.type === 'company');
/** A craft's MTOE unit: { company, box }, or null. */
const unitOf = (actor) => { for (const company of companies()) { const box = (company.system.mtoe ?? []).find(b => (b.units ?? []).some(u => u.actorId === actor.id)); if (box) return { company, box }; } return null; };
/** The ship a craft belongs on, or null. */
export const homeOf = (actor) => { const s = berthOf(actor) ?? game.actors.get(unitOf(actor)?.box.locationId); return isShip(s) ? s : null; };
/** Empty cubicles for this kind of craft. */
export function roomOn(ship, type) {
  const all = bayList(ship).flatMap(b => b.components ?? []).filter(c => c.type === HANGAR[type]);
  const based = new Set(companies().flatMap(c => c.system.mtoe ?? []).filter(b => b.locationId === ship.id).flatMap(b => b.units ?? []).map(u => game.actors.get(u.actorId)).filter(a => a?.type === type && !berthOf(a) && !unitDestroyed(a)));
  return Math.max(0, all.filter(c => !game.actors.get(c.unitId)).length - based.size);
}

/** Who is still out when a space battle ends: { rows: [{ actor, foe, home, gone ('' or why she can't take it), marks, fuel, armor, to }], ships: [{ ship, foe }] }. `to`: what is suggested. */
export function stillOut(combat) {
  const none = { rows: [], ships: [] }, list = [...(combat?.combatants ?? [])].filter(c => c.actor);
  if (!airBattle(combat).on || !airBattle(combat).space) return none;
  const side = (c) => num(c.flags?.['mech-foundry']?.side ?? c.token?.disposition ?? c.actor.prototypeToken?.disposition) < 0, seen = new Set(), rows = [];
  const ships = list.filter(c => isShip(c.actor) && !unitDestroyed(c.actor)).map(c => ({ ship: c.actor, foe: side(c) }));
  for (const c of list) {
    const actor = c.actor, at = actor.flags?.['mech-foundry']?.air;
    if (!isAero(actor) || actor.isToken || seen.has(actor.uuid) || unitDestroyed(actor) || landed(actor) || at?.combat !== combat.id || !Number.isFinite(at.q)) continue;
    seen.add(actor.uuid);
    const foe = side(c), home = homeOf(actor), here = home && list.some(x => x.actor.uuid === home.uuid);
    if (foe && !home) continue; // (theirs to worry about)
    const gone = !home ? 'no ship of its own' : unitDestroyed(home) ? `${home.name} is destroyed` : !here && at.from === home.uuid ? `${home.name} has left the battle` : '';
    rows.push({ actor, foe, home, gone, marks: actorMarks(actor), fuel: tracksFuel(actor.system) ? Math.round(fuelHeld(actor.system) / Math.max(1, fuelTank(actor.system)) * 100) : null, armor: Math.round(sum(actor.system.armor, 'value') / Math.max(1, sum(actor.system.armor, 'max')) * 100), to: gone ? '' : home.uuid });
  }
  // Those without a ship to go to: another one with room, if they had one.
  const free = new Map(), left = (s, t) => { const k = `${s.uuid} ${t}`; if (!free.has(k)) free.set(k, roomOn(s, t)); return free.get(k); };
  for (const r of rows.filter(x => x.gone && x.home)) { const s = ships.find(x => x.foe === r.foe && x.ship !== r.home && left(x.ship, r.actor.type) > 0)?.ship; if (s) { r.to = s.uuid; free.set(`${s.uuid} ${r.actor.type}`, left(s, r.actor.type) - 1); } }
  return { rows, ships };
}

/** Bring them home. `list`: [{ actor, to: a ship's uuid, '' (leaves by itself) or 'lost' }]. Returns { home: Map ship name → craft, away, lost, full }. */
export async function bringHome(list, { quiet = false } = {}) {
  const out = { home: new Map(), away: [], lost: [], full: [] }, moved = [];
  for (const { actor, to, foe } of list) {
    if (to === 'lost') { await loseUnit(actor); out.lost.push(actor); }
    let ship = to && to !== 'lost' ? globalThis.fromUuidSync?.(to) ?? null : null;
    const home = homeOf(actor);
    if (ship && ship !== home) {
      if (roomOn(ship, actor.type) < 1) { out.full.push({ actor, ship }); ship = null; }
      else {
        const old = berthOf(actor), put = (s, from, id) => { const bays = foundry.utils.deepClone(bayList(s)), spot = bays.flatMap(b => b.components ?? []).find(c => c.type === HANGAR[actor.type] && (from ? c.unitId === from : !game.actors.get(c.unitId))); if (spot) spot.unitId = id; return s.update({ 'system.bays': bays }); };
        if (old) await put(old, actor.id, '');
        await put(ship, '', actor.id);
        moved.push({ actor, ship });
      }
    }
    const sys = actor.system;
    await writeDoc(actor, { 'flags.mech-foundry.air': { combat: '' }, 'flags.mech-foundry.tumble': false, 'flags.mech-foundry.pump': null, 'system.flight.velocity': 0, ...(sys.conditions?.outOfControl ? { 'system.conditions': { ...sys.conditions, outOfControl: false } } : {}) });
    if (to !== 'lost') { if (ship) out.home.set(ship.name, [...(out.home.get(ship.name) ?? []), { actor, foe }]); else out.away.push({ actor, foe }); }
  }
  // A unit whose craft are all on one new ship is based there; they need no cubicle by name any more.
  for (const { company, box } of new Map(moved.map(m => unitOf(m.actor)).filter(Boolean).map(u => [u.box.id, u])).values()) {
    const all = (box.units ?? []).map(u => game.actors.get(u.actorId)).filter(a => a && !unitDestroyed(a)), at = new Set(all.map(a => berthOf(a))), [ship] = at;
    if (at.size !== 1 || !ship || ship.id === box.locationId || !all.every(a => a.type === 'aerospace_fighter') || !moved.some(m => m.ship === ship)) continue;
    await updateRoster(company, ({ boxes }) => { const b = boxes.find(x => x.id === box.id); if (!b) return false; b.locationId = ship.id; });
    const bays = foundry.utils.deepClone(bayList(ship)), ids = new Set(all.map(a => a.id));
    for (const c of bays.flatMap(b => b.components ?? [])) if (ids.has(c.unitId)) c.unitId = '';
    await ship.update({ 'system.bays': bays });
  }
  if (quiet) return out;
  const own = (l) => l.filter(x => !x.foe).map(x => x.actor.name).join(', '), foes = new Set(list.filter(x => x.foe).map(x => x.actor)), lost = out.lost.filter(a => !foes.has(a)).map(a => a.name), full = out.full.filter(x => !foes.has(x.actor));
  const notes = [...[...out.home].map(([name, l]) => own(l) && `Aboard ${name}: ${own(l)}.`), own(out.away) && `On their own: ${own(out.away)}.`, lost.length && `Lost: ${lost.join(', ')}.`, full.length && `No room on ${[...new Set(full.map(x => x.ship.name))].join(', ')} for ${full.map(x => x.actor.name).join(', ')}.`].filter(Boolean);
  if (notes.length) await postCard(list.find(x => !x.foe).actor, 'Fighters come home', { who: 'After the battle', results: [], notes, icon: 'fa-plane-arrival' }, []);
  return out;
}

/** Ask the GM, and do it. Null when nobody is out, or it is cancelled. */
export async function askHome(combat) {
  const { rows, ships } = stillOut(combat);
  if (!rows.length) return null;
  const option = (value, label, on) => `<option value="${esc(value)}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
  const choices = (r) => [
    ...(r.home && !unitDestroyed(r.home) ? [option(r.home.uuid, `${r.home.name} (its own)`, r.to === r.home.uuid)] : []),
    ...ships.filter(s => s.foe === r.foe && s.ship !== r.home).map(({ ship }) => ({ ship, n: roomOn(ship, r.actor.type) })).filter(x => x.n > 0).map(({ ship, n }) => option(ship.uuid, `${ship.name} (${n} free)`, r.to === ship.uuid)),
    option('', 'Leaves on its own', !r.to), option('lost', 'Lost', false)].join('');
  const row = (r, i) => `<div class="row"><span><b>${esc(r.actor.name)}</b>${r.gone ? `<small class="warn">${esc(r.gone)}</small>` : ''}${r.marks.length ? `<small class="warn">${esc(r.marks.map(m => m.label).join(', '))}</small>` : ''}</span><span>${r.armor}%</span><span class="${r.fuel !== null && r.fuel <= 20 ? 'warn' : ''}">${r.fuel === null ? '—' : `${r.fuel}%`}</span><select name="u_${i}" aria-label="Where ${esc(r.actor.name)} goes">${choices(r)}</select></div>`;
  const part = (foe, title) => rows.some(r => r.foe === foe) ? `${title ? `<h4>${title}</h4>` : ''}${rows.map((r, i) => r.foe === foe ? row(r, i) : '').join('')}` : '';
  const limit = new Map(rows.flatMap(r => ships.map(({ ship }) => [`${ship.uuid} ${r.actor.type}`, roomOn(ship, r.actor.type)])));
  const pick = await askForm({
    title: 'Recover fighters', label: 'Recover', icon: 'fa-solid fa-plane-arrival',
    content: `<div class="mf-home"><p>The battle is over, and ${rows.length === 1 ? 'one craft is' : `${rows.length} craft are`} still out.</p><div class="list"><div class="row head"><span>Craft</span><span>Armor</span><span>Fuel</span><span>Where it goes</span></div>${part(false, rows.some(r => r.foe) ? 'Ours' : '')}${part(true, 'Enemy')}</div><p class="full" hidden></p>
      <p class="tw-hint">Whoever isn't lost is under control again. Damage, ammo and fuel stay as they are. Cancel changes nothing.</p></div>`,
    wire: (root) => { const check = () => { const want = new Map(); rows.forEach((r, i) => { const to = root.querySelector(`[name=u_${i}]`).value; if (to && to !== 'lost' && to !== r.home?.uuid) { const k = `${to} ${r.actor.type}`; want.set(k, (want.get(k) ?? 0) + 1); } }); const over = [...want].filter(([k, n]) => n > (limit.get(k) ?? 0)).map(([k, n]) => `${ships.find(s => k.startsWith(`${s.ship.uuid} `))?.ship.name} has room for ${limit.get(k) ?? 0}, not ${n}: the rest will leave on their own.`), el = root.querySelector('.full'); el.hidden = !over.length; el.textContent = over.join(' '); }; root.addEventListener('change', check); check(); },
    read: (f) => rows.map((r, i) => ({ actor: r.actor, foe: r.foe, to: f[`u_${i}`].value })) });
  if (!pick) return null;
  beginRecording();
  return bringHome(pick);
}
