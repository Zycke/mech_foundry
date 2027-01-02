/**
 * Fire from the ground at ships in orbit (Strategic Operations pp. 96-97), on a space map with a planet: from landed round DropShips (nose, fore left and
 * fore right), from ground units with capital weapons, and from batteries of a planet's defenses that have no sheet (GM).
 *
 * - Only at ships, in space or at the edge of the air, in a cone of some 35 degrees over the battle. Range counts the air (6 a hex, 3 for its edge), the
 *   number to hit doesn't.
 * - Gunnery, range, the side she shows, missiles 2 better (Barracudas 3), and for all others 1 worse for every point her velocity changes.
 * - Beams arrive at once, shells a round later, missiles after 1D6 rounds that only the GM knows; by then she may be out of reach.
 * - Only once in six rounds when the battle on the ground is counted in rounds of its own; with the space map open a round is a space turn.
 *
 * On their way: combat flag `air.upshots` [{ id, name, from, by, target (uuid), damage, tn (missile crit), way, gunnery, reach (weapon as asWeapon), lands }].
 */
import { animateAir } from "./tw-animate.mjs";
import { rolled } from "./dice.mjs";
import { airBattle, airPoint, airState, airUnits, siteOf, siteRange, zoneOf } from "./tw-air.mjs";
import { aeroAngleMod, aeroAttackMods, aeroRangeBracket, aeroWeaponMods } from "./tw-aero.mjs";
import { attackSideFromAngle, bearing } from "./tw-facing.mjs";
import { askForm } from "./form-dialog.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { gunneryFor, hitChance, resolveDamageAgainst } from "./tw-combat.mjs";
import { catalogWeapons } from "./megamek-import.mjs";
import { postCard } from "./tw-falls.mjs";
import { wayDown } from "./tw-orbital.mjs";
import { asWeapon, bayBlock, capitalMissile, isDefensive, isShip, isTele, landed, pointDefense, pointDefenseUpdate, shipSinks, shipTurn, volleyDamage, volleyOf } from "./tw-ship.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, m) => t + num(m.value), 0), esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
const CONE = 35, WAY = { beam: 'at once', shell: 'next round', missile: 'in 1 to 6 rounds' };
export const upshotsOf = (combat = game.combat) => { const l = combat?.flags?.['mech-foundry']?.air?.upshots; return Array.isArray(l) ? l : []; };

/* ---------------- Who can ---------------- */

const guided = (name, tele) => tele ? -1 : /barracuda/i.test(name) && !/ar10/i.test(name) ? -3 : -2;
const entry = (bay, more = {}) => { const d = volleyDamage(bay, 'short'), way = wayDown(bay); return { id: bay.id, name: bay.name, damage: d.damage, crit: d.missile?.tn ?? 0, way, reach: asWeapon(bay), heat: num(bay.heat), why: '', ...more }; };
/** What an actor on the ground has to shoot at orbit with: [{ id, name, damage, crit, way, reach, heat, why }]. */
export function upGuns(actor) {
  if (isShip(actor)) return !landed(actor) || actor.system.shipType === 'dropship_aerodyne' ? [] : (actor.system.weapons ?? []).filter(b => b.capital && !isDefensive(b) && ['nose', 'leftFront', 'rightFront'].includes(b.arc)).map(b => entry(b, { why: bayBlock(actor, b) }));
  if (!['ground_vehicle', 'mech', 'installation'].includes(actor?.type) || unitDestroyed(actor)) return [];
  const key = currentTurnKey(), fired = actor.flags?.['mech-foundry']?.fired;
  return (actor.system.weapons ?? []).filter(w => w.capital && !/screen/i.test(w.name ?? '')).map(w => {
    const m = capitalMissile(w.name ?? ''), bay = { ...w, capital: true }, way = wayDown(bay);
    return { id: w.id, name: w.name, damage: num(w.damage), crit: m?.[2] ?? 0, way, reach: { name: w.name, capital: true, capitalMissile: !!m, aeroRange: w.aeroRange || 'long' }, heat: num(w.heat), why: w.destroyed ? 'destroyed' : key && fired?.key === key && fired.list?.some(x => x.id === w.id) ? 'has fired this turn' : String(w.ammoType ?? '').trim() && num(w.ammo) <= 0 ? 'out of ammunition' : '' };
  });
}
/** Weapons for a battery without a sheet. */
export const batteryGuns = () => catalogWeapons().filter(w => w.capital && !/screen/i.test(w.name) && w.av?.[0] > 0).map(w => ({ id: w.name, name: w.name.replace(/^Capital Missile Launcher \((.+)\)$/, '$1').replace(/^Naval Autocannon \((.+)\)$/, '$1').replace(/ Launcher$/, ''), av: w.av, aeroRange: w.aeroRange, heat: 0 })).map(w => {
  const bay = { id: w.id, name: w.name, capital: true, short: String(w.av[0]), medium: String(w.av[1] || ''), long: String(w.av[2] || ''), ext: String(w.av[3] || ''), heat: 0, ammo: '' }, m = capitalMissile(w.name);
  return { ...entry(bay), damage: Math.round((m ? m[1] : w.av[0]) * 10), crit: m?.[2] ?? 0 };
}).sort((a, b) => a.name.localeCompare(b.name));

/** Units of this encounter that could: [{ actor, name, guns }]. */
export function upSources(combat = game.combat) {
  const seen = new Set(), out = [];
  for (const c of combat?.combatants ?? []) { const a = c.actor; if (!a || seen.has(a.uuid) || !a.isOwner) continue; seen.add(a.uuid); const guns = upGuns(a); if (guns.length) out.push({ actor: a, name: c.name || a.name, guns }); }
  return out;
}

/* ---------------- At whom ---------------- */

/** From the battle to a ship: { range, side (she shows), why }. */
export function upView(target) {
  const at = airState(target), site = siteOf();
  if (!at || !site) return null;
  const from = airPoint(site), to = airPoint(at), way = bearing(from, to), off = Math.abs(((way + 540) % 360) - 180), raw = attackSideFromAngle(((bearing(to, from) - at.head * 60) % 360 + 360) % 360, false);
  return { range: siteRange(at), side: at.rolled ? { left: 'right', right: 'left' }[raw] ?? raw : raw, why: ['air', 'ground'].includes(zoneOf(at)) ? 'she is in the air' : off > CONE ? 'too low over the horizon' : '' };
}
export const upTargets = () => airUnits().filter(u => u.state && !u.lost && isShip(u.actor)).map(u => ({ actor: u.actor, name: u.name, side: u.side, view: upView(u.actor) }));
/** How much her velocity changed this turn. */
const swerve = (target) => { const at = airState(target); return at?.dv?.key && at.dv.key === currentTurnKey() ? num(at.dv.n) : 0; };
/** What a gun needs: { tn, mods, why }. `before`: the change of velocity in the turn it was fired. */
export function upNumber(gun, target, { gunnery = 4, other = 0, before = 0 } = {}) {
  const view = upView(target), rb = view ? aeroRangeBracket(view.range, gun.reach) : null;
  if (!view) return { tn: 99, mods: [], why: 'she isn\'t on the space map' };
  const straight = gun.way !== 'missile', mods = [{ key: 'gunnery', label: 'Gunnery', value: num(gunnery) }, { label: `Range (${rb.bracket})`, value: num(rb.mod) }, aeroAngleMod(target, view.side), ...aeroAttackMods(null, target), ...aeroWeaponMods({ ...gun.reach, barracuda: false }, target), { label: 'Guided', value: straight ? 0 : guided(gun.name, isTele(gun)) }, { label: 'Her velocity changed', value: straight ? swerve(target) + num(before) : 0 }, { label: 'Other', value: num(other) }].filter(m => m && (m.value || m.key === 'gunnery'));
  return { tn: sum(mods), mods, view, why: view.why || (!rb.inRange ? 'out of reach' : '') };
}

/* ---------------- Firing ---------------- */

/** Fire these guns. `source`: { actor (or null), name, gunnery, guns }. Returns { now, later }. */
export async function fireUp(source, target, ids, { other = 0, gunnery = source.gunnery ?? 4 } = {}) {
  const { actor } = source, combat = game.combat?.started ? game.combat : null, picked = source.guns.filter(g => ids.includes(g.id) && !g.why && !upNumber(g, target, { gunnery, other }).why), now = [], later = [];
  if (!picked.length) return null;
  const heat = picked.reduce((t, g) => t + g.heat, 0);
  if (actor && isShip(actor)) {
    const turn = shipTurn(actor), room = shipSinks(actor) - turn.heat, weapons = foundry.utils.deepClone(actor.system.weapons);
    if (heat > room) { ui.notifications.warn(`${actor.name} can take ${Math.max(0, room)} more heat this turn, and these bays make ${heat}.`); return null; }
    for (const w of weapons) if (picked.some(g => g.id === w.id)) { const v = volleyOf(w); if (v.volleys !== Infinity) { w.ammoMax ??= w.ammo; w.ammo = v.ammo; } }
    await writeDoc(actor, { 'system.weapons': weapons, ...(turn.key ? { 'flags.mech-foundry.shipTurn': { key: turn.key, heat: turn.heat + heat, fired: [...turn.fired, ...picked.map(g => g.id)], pd: turn.pd } } : {}) });
  } else if (actor) {
    const weapons = foundry.utils.deepClone(actor.system.weapons ?? []), key = currentTurnKey(), was = actor.flags?.['mech-foundry']?.fired;
    for (const w of weapons) if (picked.some(g => g.id === w.id) && String(w.ammoType ?? '').trim()) w.ammo = Math.max(0, num(w.ammo) - 1);
    await writeDoc(actor, { 'system.weapons': weapons, ...(key ? { 'flags.mech-foundry.fired': { key, list: [...(was?.key === key ? was.list ?? [] : []), ...picked.map(g => ({ id: g.id, heat: g.heat }))] } } : {}) });
  }
  for (const g of picked) {
    const rounds = g.way === 'beam' ? 0 : g.way === 'shell' ? 1 : (await rolled("1d6")).total;
    const shot = { id: foundry.utils.randomID(), name: g.name, from: source.name, by: actor?.uuid ?? '', target: target.uuid, damage: g.damage, crit: g.crit, way: g.way, gunnery: num(gunnery), other: num(other), reach: g.reach, before: rounds ? swerve(target) : 0, lands: num(combat?.round) + rounds };
    (combat && rounds ? later : now).push(shot);
  }
  if (later.length) {
    if (game.user.isGM) await combat.update({ 'flags.mech-foundry.air.upshots': [...upshotsOf(combat), ...later] }); else await relayRequest('upshots', { combat: combat.id, uuid: actor?.uuid, shots: later });
    await ChatMessage.create({ content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-arrow-up"></i> <strong>${esc(source.name)} fires at ${esc(target.name)} in orbit.</strong> ${later.map(s => `${esc(s.name)}: ${s.way === 'missile' ? 'on its way' : `arrives in round ${s.lands}`}`).join('; ')}.</div>` });
  }
  for (const s of now) await arriveUp(s);
  return { now, later };
}
registerRelayHandler('upshots', async ({ combat: id, uuid, shots } = {}, userId) => {
  const combat = game.combat, actor = uuid ? await fromUuid(uuid) : null, user = game.users.get(userId);
  if (!combat || combat.id !== id || !actor || (user && !actor.testUserPermission(user, 'OWNER')) || !Array.isArray(shots) || !shots.length || shots.length > 40 || shots.some(s => !s?.id || s.by !== uuid || !(num(s.damage) >= 0 && num(s.damage) <= 3000) || !(num(s.lands) >= combat.round && num(s.lands) <= combat.round + 7))) throw new Error('Not shots at orbit');
  await combat.update({ 'flags.mech-foundry.air.upshots': [...upshotsOf(combat), ...shots] });
  return true;
});

/** A shot gets there. */
export async function arriveUp(shot) {
  const target = airUnits().find(u => u.actor.uuid === shot.target)?.actor ?? await fromUuid(shot.target), who = `${shot.from} at ${target?.name ?? 'a ship'}`;
  if (!target || !airState(target) || unitDestroyed(target)) { await postCard(null, shot.name, { who, results: [], notes: ['There is nobody there any more.'], icon: 'fa-arrow-up' }, []); return null; }
  const gun = { ...shot }, n = upNumber(gun, target, { gunnery: shot.gunnery, other: shot.other, before: shot.before }), notes = [], frags = [], rolls = [];
  if (n.why) { await postCard(target, shot.name, { who, results: [], notes: [`It finds nothing: ${n.why}.`], icon: 'fa-arrow-up' }, []); return { hit: false }; }
  beginRecording();
  const pd = shot.way === 'missile' ? pointDefense(target, '', { capital: true }) : { points: 0, bays: [] }, used = pointDefenseUpdate(target, pd), points = Math.round(pd.points / 10), gone = pd.bays.length > 0 && points * 10 >= num(shot.damage);
  if (used) await writeDoc(target, used);
  if (pd.bays.length) { notes.push(`Point defense (${pd.bays.map(b => b.name).join(', ')}) ${gone ? 'shoots it down' : `makes it ${points} harder`}.`); if (points) n.mods.push({ label: 'Point defense', value: points }); }
  const tn = n.tn + points, roll = await rolled("2d6"), hit = !gone && roll.total >= tn;
  rolls.push(roll);
  if (hit) await animateAir(null, target, [{ weapon: { name: shot.name }, shot: { hit } }]);
  if (hit) frags.push({ title: `${target.name}: ${shot.damage} damage`, ...await resolveDamageAgainst(target, n.view.side, [num(shot.damage)], rolls, target.name, { kind: shot.way === 'missile' ? 'missile' : '', air: { capital: true, missileCrit: num(shot.crit), lucky: roll.total === 12, by: shot.by || shot.from } }) });
  await postCard(target, shot.name, { who, results: [{ label: 'From the ground', mods: n.mods, tn, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success: hit }], notes, frags, icon: 'fa-arrow-up' }, rolls);
  return { hit };
}
/** The Weapon Attack Phase begins (GM): shots that are due. */
export async function landUpshots(combat) {
  if (!game.user.isGM) return;
  const due = upshotsOf(combat).filter(s => num(s.lands) <= num(combat.round));
  if (!due.length) return;
  await combat.update({ 'flags.mech-foundry.air.upshots': upshotsOf(combat).filter(s => !due.includes(s)) });
  for (const s of due) await arriveUp(s);
}

/** Why nobody can fire up just now, or ''. */
export function upBlock() { const b = airBattle(); return !b.on || !b.space || b.planet === null || b.mode !== 'fly' ? 'It takes a space map with a planet.' : ''; }
/** The window: from where, at whom, with what. `actor`: this one only. */
export async function askUpFire(actor = null) {
  const why = upBlock(), gm = game.user.isGM;
  if (why) return void ui.notifications.warn(why);
  const sources = actor ? [{ actor, name: actor.name, guns: upGuns(actor) }].filter(s => s.guns.length) : upSources(), targets = upTargets().sort((a, b) => !!a.view?.why - !!b.view?.why);
  if (gm && !actor) sources.push({ actor: null, name: 'A battery on the planet', guns: batteryGuns(), battery: true });
  if (!sources.length) return void ui.notifications.warn(actor ? `${actor.name} has nothing that reaches orbit from the ground.` : 'Nobody on the ground here has capital weapons.');
  if (!targets.length) return void ui.notifications.warn('There is no ship on the space map.');
  for (const s of sources) s.gunnery = s.actor ? num(gunneryFor(s.actor)) : 4;
  const rows = (f) => { const s = sources[num(f.from?.value)], t = targets[num(f.at?.value)], g = num(f.gunnery?.value); return s.guns.map(x => ({ x, n: upNumber(x, t.actor, { gunnery: g, other: num(f.other?.value) }) })).map(({ x, n }) => ({ ...x, n, off: x.why || n.why || (n.tn > 12 ? 'can\'t hit' : '') })); };
  const table = (list) => list.sort((a, b) => !!a.off - !!b.off).map(r => `<tr class="${r.off ? 'off' : ''}" title="${esc(r.n.mods.map(m => `${m.label} ${m.key === 'gunnery' ? m.value : m.value > 0 ? `+${m.value}` : m.value}`).join(' · '))}"><td><input type="checkbox" name="g" value="${esc(r.id)}" ${r.off ? 'disabled' : ''} /></td><td class="tw-fw-name">${esc(r.name)}<span class="tw-hint">${esc(r.off || (r.heat ? `${r.heat} heat` : ''))}</span></td><td>${r.damage}</td><td>${r.off ? '—' : `${Math.max(2, r.n.tn)}+ <span class="tw-hint">${hitChance(r.n.tn)}%</span>`}</td><td>${WAY[r.way]}</td></tr>`).join('');
  const r = await askForm({ title: 'Fire from the ground at orbit', label: 'Fire', icon: 'fa-solid fa-arrow-up', content: `<div class="tw-attack-dialog tw-fire-dialog mf-orbital">
      <div class="form-group"><label>From</label><select name="from">${sources.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join('')}</select></div>
      <div class="form-group"><label>At</label><select name="at">${targets.map((t, i) => `<option value="${i}">${esc(t.name)}: ${t.view.range} hexes${t.view.why ? `, ${esc(t.view.why)}` : ''}</option>`).join('')}</select></div>
      <div class="form-group"><label>Gunnery</label><input type="number" name="gunnery" value="${sources[0].gunnery}" /></div><div class="form-group"><label>Other modifier</label><input type="number" name="other" value="0" /></div>
      <div class="guns"><table class="tw-fire-weapons"><thead><tr><th></th><th>Weapon</th><th>Damage</th><th>To hit</th><th>Arrives</th></tr></thead><tbody></tbody></table></div>
      <p class="tw-hint">Once the shot is on its way it can miss because she has moved out of reach. The air doesn't make it harder.</p></div>`,
    wire: (root) => { const form = root.querySelector('form') ?? root, body = root.querySelector('tbody'), draw = () => { if (body) body.innerHTML = table(rows(form.elements ?? {})); }; form.addEventListener('change', (ev) => { if (ev.target?.name === 'g') return; if (ev.target?.name === 'from') form.elements.gunnery.value = sources[num(form.elements.from.value)].gunnery; draw(); }); draw(); },
    read: (f) => ({ from: num(f.from.value), at: num(f.at.value), gunnery: num(f.gunnery.value), other: num(f.other.value), ids: [...(f.g?.length === undefined ? [f.g].filter(Boolean) : f.g)].filter(x => x.checked).map(x => x.value) }) });
  return r?.ids.length ? fireUp(sources[r.from], targets[r.at].actor, r.ids, r) : null;
}
