/**
 * A ship's Fire window: one target, and every weapon bay with what it needs to hit it, what it does and what heat it makes (helpers/tw-ship.mjs).
 * What bears on the target, the range and the side it shows come from the map when both have tokens there, and can be set by hand.
 */
import { animateAir, animateVolley, firedOf } from "../helpers/tw-animate.mjs";
import { leadsOf, squadName, squadOf } from "../helpers/tw-squad.mjs";
import { rockUnits } from "../helpers/tw-rocks.mjs";
import { rolled } from "../helpers/dice.mjs";
import { groundRows, groundTargets, landedArc, landedToken, shootGround } from "../helpers/tw-landed.mjs";
import { dockedArcs } from "../helpers/tw-contact.mjs";
import { airDistance, airShot, airState, airBattle, airTarget, airUnits, altitudeOf, hovers, inSpace, missileUnits, sameMap } from "../helpers/tw-air.mjs";
import { AERO_HEX_M } from "../helpers/tw-scale.mjs";
import { aeroAngleMod, aeroAttackMods, aeroFireBlock, aeroRangeBracket, aeroTurnState, aeroWeaponMods, flies } from "../helpers/tw-aero.mjs";
import { hitChance, measureHexes, resolveDamageAgainst } from "../helpers/tw-combat.mjs";
import { autoAttackMods } from "../helpers/tw-movement.mjs";
import { arcZone, attackSideFromAngle, inArc, relativeAngle, tokenFacing, weaponArc } from "../helpers/tw-facing.mjs";
import { arcLabel, asWeapon, bayBlock, isCapitalMissile, isDefensive, isTele, landed, firesMissiles, pointDefense, pointDefenseUpdate, shipSinks, shipTurn, volleyDamage, volleyOf, weaponsOf } from "../helpers/tw-ship.mjs";
import { groundToken } from "../helpers/tw-air-runs.mjs";
import { lookOf } from "../helpers/fx-library.mjs";
import { shipArcs } from "../helpers/ship-arcs.mjs";
import { skillMod } from "../helpers/tw-skills.mjs";
import { beginRecording, endRecording } from "../helpers/gm-relay.mjs";
import { beginUnsaved, endUnsaved, writeUnit } from "../helpers/tw-shield.mjs";
import { currentTurnKey } from "../helpers/tw-turn.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { roundLabel, summaryContext, volleyCard, volleySummary, withSummary } from "../helpers/tw-cards.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? '')), sign = (v) => v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0', sum = (l) => l.reduce((t, m) => t + num(m.value), 0);
const BRACKET = { Short: 'short', Medium: 'medium', Long: 'long', Extreme: 'extreme' };
/** Where a target can be when there is no map to tell: [angle from dead ahead, words]. */
const BEARINGS = [['', 'Any arc may fire'], [0, 'Dead ahead'], [30, 'Ahead, to the right'], [90, 'To the right'], [150, 'Behind, to the right'], [180, 'Dead behind'], [210, 'Behind, to the left'], [270, 'To the left'], [330, 'Ahead, to the left']];
const SIDES = [['front', 'Nose'], ['left', 'Left side'], ['right', 'Right side'], ['rear', 'Aft'], ['above', 'Above / below']];

/** What there is to shoot at: those targeted first, then what flies in this battle and on this scene. */
export function shipTargets(actor) {
  // On the space map: those there, not her own side.
  const here = airState(actor) ? [...leadsOf(airUnits()).filter(u => u.state && sameMap(u.actor, actor)), ...(inSpace(actor) ? missileUnits() : [])] : null, me = here?.find(u => u.actor === actor);
  const seen = new Set([actor?.uuid, ...(here ?? []).filter(u => (u.side < 0) === (me?.side < 0)).map(u => u.actor.uuid)]), out = [], tokens = globalThis.canvas?.tokens?.placeables ?? [];
  const add = (a, token = null) => { if (a && !seen.has(a.uuid) && flies(a) && !unitDestroyed(a) && !token?.document?.hidden) { seen.add(a.uuid); out.push({ actor: a, token, name: token?.name ?? token?.document?.name ?? a.name }); } };
  const aim = airTarget(actor);
  if (aim) add(aim);
  for (const t of game.user?.targets ?? []) add(t.actor, t);
  for (const u of here ?? []) if (add(u.actor) !== false && squadOf(u.actor).length) { const t = out.find(x => x.actor === u.actor); if (t) t.name = squadName(u.actor); }
  if (here && inSpace(actor)) for (const u of rockUnits()) out.push({ actor: u.actor, token: null, name: `${u.name}, ${airDistance(u.state, me.state)} hexes` });
  for (const c of here ? [] : game.combat?.combatants ?? []) if (!c.hidden) add(c.actor, tokens.find(t => t.document?.id === c.tokenId) ?? null);
  if (!here) for (const t of tokens) add(t.actor, t);
  return out;
}

/** From the map: { range, angle (of the target, from dead ahead), side (it shows) }, or null. */
export function shipView(actor, target) {
  const shot = target?.actor ? airShot(actor, target.actor) : null;
  if (shot) return { range: shot.range, angle: shot.angle, side: shot.side };
  const mine = actor.getActiveTokens?.()[0], other = target?.token ?? target?.actor?.getActiveTokens?.()[0];
  if (!mine?.center || !other?.center) return null;
  return { range: measureHexes(mine, other, AERO_HEX_M), angle: relativeAngle(mine.center, tokenFacing(mine.document), other.center), side: attackSideFromAngle(relativeAngle(other.center, tokenFacing(other.document), mine.center), false) };
}

/** The numbers of all bays: `o` { range, angle ('' or null: any arc), side, atmo, screen, other }. */
export function bayRows(actor, target, o) {
  const shared = [skillMod(actor, 'gunnery'), ...autoAttackMods(actor, null, target), ...aeroAttackMods(actor, target), aeroAngleMod(target, o.side), { label: `Atmospheric hexes ×${num(o.atmo)}`, value: 2 * num(o.atmo) }, { label: 'Into or out of a screen', value: o.screen ? 2 : 0 }, { label: 'Other', value: num(o.other) }].filter(m => m && (m.value || m.key === 'gunnery'));
  const docked = dockedArcs(actor), barrier = !!airShot(actor, target)?.capitalOnly, tele = !!airState(actor) && inSpace(actor) && airBattle().mode === 'fly', hang = hovers(actor) && altitudeOf(actor) > 0;
  return {
    shared,
    rows: (actor.system.weapons ?? []).filter(b => !isDefensive(b) && !(tele && isTele(b))).map(bay => {
      const weapon = asWeapon(bay), rb = aeroRangeBracket(o.range === '' || o.range == null ? null : num(o.range), weapon), bracket = BRACKET[rb.bracket] ?? 'short', own = [...aeroWeaponMods(weapon, target), { label: `Range (${rb.unknown ? 'not set' : rb.bracket})`, value: rb.mod }], tn = sum(shared) + sum(own);
      // Hanging in the air a round ship points her nose up at whatever flies, and her sides to the sides (Total Warfare p. 249).
      const { arc } = hang ? { arc: landedArc(actor, bay) } : weaponArc(actor, bay), bears = arc === 'up' || (arc !== 'under' && (o.angle === '' || o.angle == null || inArc(arc, num(o.angle)))), v = volleyOf(bay), d = volleyDamage(bay, bracket);
      const why = bayBlock(actor, bay) || docked[bay.arc] || (barrier && !bay.capital ? 'only capital weapons reach through the atmosphere\'s edge' : !bears ? `it is ${arcZone(num(o.angle))}` : !rb.inRange ? 'out of range' : tn > 12 ? 'can\'t hit' : '');
      return { id: bay.id, bay, arc: bay.arc, name: bay.name, heat: num(bay.heat), tn, chance: hitChance(tn), damage: d.damage, volleys: v.volleys, short: v.share < 1, own, bracket, why };
    })
  };
}

/** The lowest number any of her bays needs on the space map, or null. `more`: to-hit modifiers still to come. */
export function shipNumber(actor, target, shot, { more = 0 } = {}) {
  if (!shot || shot.why || aeroFireBlock(actor)) return null;
  const list = bayRows(actor, target, { range: shot.range, angle: shot.angle, side: shot.side, atmo: 0, screen: false, other: more }).rows.filter(r => !r.why);
  return list.length ? Math.min(...list.map(r => r.tn)) : null;
}

/** What a target's point defense does to a bay's missiles: { pd, more (to hit), gone (all shot down), cut (points off) }. */
function defended(target, row, shot, from = '') {
  const angle = airShot(target, shot)?.angle ?? from, capital = isCapitalMissile(row.bay), pd = firesMissiles(row.bay) ? pointDefense(target, angle, { capital }) : { points: 0, bays: [] };
  if (!pd.bays.length) return { pd, more: 0, gone: false, cut: 0 };
  if (!capital) return { pd, more: 0, gone: pd.points >= row.damage, cut: pd.points };
  const points = Math.round(pd.points / 10);
  return { pd, more: points, gone: points * 10 >= row.damage, cut: 0 };
}

/** The bays that do the most damage together, by their chances, with the heat the sinks still take: a set of ids. */
export function bestBays(rows, room) {
  const list = rows.filter(r => !r.why && r.heat <= room), cap = Math.max(0, Math.floor(room)), on = new Set();
  // The best for every amount of heat, a bay at a time.
  const best = new Array(cap + 1).fill(0), took = list.map(() => new Uint8Array(cap + 1));
  list.forEach((r, i) => { const h = Math.ceil(r.heat), worth = r.damage * r.chance; for (let c = cap; c >= h; c--) if (best[c - h] + worth > best[c]) { best[c] = best[c - h] + worth; took[i][c] = 1; } });
  for (let i = list.length - 1, c = cap; i >= 0; i--) if (took[i][c]) { on.add(list[i].id); c -= Math.ceil(list[i].heat); }
  return on;
}

/** A volley from each of these bays: their rounds and the heat are gone, whatever happens to the target. Returns the volleys left, by bay. */
export async function spendBays(actor, picked) {
  const weapons = foundry.utils.deepClone(actor.system.weapons ?? []), left = new Map(), turn = shipTurn(actor);
  for (const w of weapons) if (picked.some(r => r.id === w.id)) { const v = volleyOf(w); if (v.volleys !== Infinity) { w.ammoMax ??= w.ammo; if (!w.ammoMax) w.ammoMax = w.ammo; w.ammo = v.ammo; left.set(w.id, volleyOf(w).volleys); } }
  await writeUnit(actor, { ...(left.size ? { 'system.weapons': weapons } : {}), ...(turn.key ? { 'flags.mech-foundry.shipTurn': { key: turn.key, heat: turn.heat + picked.reduce((t, r) => t + r.heat, 0), fired: [...turn.fired, ...picked.map(r => r.id)], pd: turn.pd } } : {}) });
  return left;
}
/** One bay (a row of `bayRows`) at a target { actor, name }: point defense, the roll, the damage. `o.from`: where the target sees her, off the map. */
export async function shootBay(actor, target, r, o, rolls) {
    const d = volleyDamage(r.bay, r.bracket), notes = [], shield = defended(target.actor, r, actor, o.from), used = pointDefenseUpdate(target.actor, shield.pd);
    if (used) await writeUnit(target.actor, used);
    if (shield.more) { r.own.push({ label: 'Point defense', value: shield.more }); r.tn += shield.more; }
    if (shield.cut) { d.damage = Math.max(0, d.damage - shield.cut); d.groups = [...Array(Math.floor(d.damage / 5)).fill(5), ...(d.damage % 5 ? [d.damage % 5] : [])]; }
    if (used) notes.push(`Point defense (${shield.pd.bays.map(b => b.name).join(', ')}) ${shield.gone ? 'shoots all of it down' : shield.cut ? `stops ${shield.cut} points` : `makes it ${shield.more} harder`}.`);
    const roll = await rolled("2d6"), hit = !shield.gone && roll.total >= r.tn;
    rolls.push(roll);
    let hitResult = null;
    if (r.short) notes.push('Not all of its weapons had rounds left.');
    if (hit && d.damage) hitResult = { total: d.damage, ...await resolveDamageAgainst(target.actor, o.side, d.groups, rolls, target.name, { kind: d.missile || d.groups.length > 1 ? 'missile' : '', air: { lucky: roll.total === 12, capital: d.capital, missileCrit: d.missile?.tn ?? 0, by: actor.uuid } }) };
  return { d, roll, hit, hitResult, notes };
}

/** Fire these bays. Returns the shots. */
export async function fireBays(actor, target, ids, o) {
  const { shared, rows } = bayRows(actor, target.actor, o), picked = rows.filter(r => ids.includes(r.id) && !r.why), turn = shipTurn(actor), heat = picked.reduce((t, r) => t + r.heat, 0), room = shipSinks(actor) - turn.heat;
  if (!picked.length) return [];
  if (heat > room) { ui.notifications.warn(`${actor.name} can take ${Math.max(0, room)} more heat this turn, and these bays make ${heat}.`); return []; }
  const rolls = [], shots = [];
  let recorded = {};
  beginUnsaved(beginRecording());
  try {
    const left = await spendBays(actor, picked);
    for (const r of picked) {
      const { d, roll, hit, hitResult, notes } = await shootBay(actor, target, r, o, rolls);
      shots.push({
        weaponName: r.name, location: arcLabel(actor, r.arc), targetName: target.name, mods: [...shared, ...r.own].filter(m => m.value || m.key === 'gunnery'), baseMods: shared, weaponMods: r.own, baseTN: sum(shared), tn: r.tn,
        dice: roll.dice[0]?.results?.map(x => x.result) ?? [], rollTotal: roll.total, hit, margin: Math.abs(roll.total - r.tn), outOfRange: false, damage: d.damage, heat: r.heat,
        ammoLeft: left.has(r.id) ? `${left.get(r.id)} volley${left.get(r.id) === 1 ? '' : 's'}` : null, hitResult, notes
      });
    }
  } finally { endUnsaved(); recorded = endRecording(); }
  // (every kind of weapon in a bay by itself, as many as there are)
  await animateAir(actor, target.actor, picked.flatMap((r, i) => weaponsOf(r.bay).map(w => { const look = lookOf(w), count = w.count * (look === 'missile' ? 4 : 1); return { look, shot: { fx: { count, hits: shots[i].hit ? count : 0 } } }; })));
  const card = volleyCard({
    title: shots.length === 1 ? 'Weapon Bay' : 'Weapon Bays', icon: 'fa-crosshairs', attackerName: actor.name, targetName: target.name, round: roundLabel(), baseMods: shared, shots, heat,
    ctxLine: [o.range !== '' && o.range != null ? `Range ${num(o.range)}` : '', SIDES.find(s => s[0] === o.side)?.[1], turn.key ? `heat ${turn.heat + heat} of ${shipSinks(actor)}` : ''].filter(Boolean).join(' · '),
    footer: shots.some(s => s.ammoLeft) ? `Ammunition left: ${shots.filter(s => s.ammoLeft).map(s => `${s.weaponName} ${s.ammoLeft}`).join(' · ')}` : ''
  });
  await ChatMessage.create({
    flags: { 'mech-foundry': withSummary(recorded, volleySummary(card, { ...summaryContext(), kind: 'fire', attacker: actor, target: target.actor })) }, speaker: ChatMessage.getSpeaker({ actor }), flavor: card.title,
    content: await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-volley.hbs", card), rolls
  });
  return shots;
}

const chip = (r) => r.why ? `<span class="why">${esc(r.why)}</span>` : `<b class="${r.chance >= 70 ? 'good' : r.chance >= 40 ? 'fair' : 'poor'}">${r.tn}+</b><small>${r.chance}%</small>`;
/** The bays by arc, those that bear on the target first. */
function listHTML(actor, rows, on) {
  const arcs = [...shipArcs(actor.system.shipType).map(a => a.key), ''], groups = arcs.map(key => ({ key, list: rows.filter(r => key ? r.arc === key : !arcs.includes(r.arc) || !r.arc) })).filter(g => g.list.length).sort((a, b) => b.list.some(r => !r.why) - a.list.some(r => !r.why));
  return groups.map(({ key, list }) => {
    const ready = list.filter(r => !r.why);
    return `<div class="arc${ready.length ? '' : ' off'}"><h4><span>${esc(arcLabel(actor, key) || 'No arc')}</span>${ready.length ? `<a data-arc="${esc(key)}">${ready.every(r => on.has(r.id)) ? 'none' : 'all'}</a>` : `<small>${esc([...new Set(list.map(r => r.why))].join(', '))}</small>`}</h4>${!ready.length ? '' : list.map(r => `<label class="bay${r.why ? ' off' : ''}" title="${esc(r.tip ?? r.own.map(m => `${m.label} ${sign(m.value)}`).join(', '))}"><input type="checkbox" name="bay" value="${esc(r.id)}" ${on.has(r.id) ? 'checked' : ''} ${r.why ? 'disabled' : ''}/><span class="nm">${esc(r.name)}${r.volleys !== Infinity ? `<small>${r.volleys} volley${r.volleys === 1 ? '' : 's'} left</small>` : ''}</span><span class="dm">${r.damage}</span><span class="ht">${r.heat}</span><span class="tn">${chip(r)}</span></label>`).join('')}</div>`;
  }).join('') || '<p class="notes">She has no weapon bays.</p>';
}

/** From the ground: fire these bays, every weapon by itself. Returns the shots. */
/** `type`: from the air, 'strike' or 'strafe'; `again`: the same bays at the next in the strip, their heat and rounds spent already. */
export async function fireLanded(actor, target, ids, { other = 0, type = 'strike', again = false } = {}) {
  const strike = !landed(actor);
  const g = groundRows(actor, target, { other, type }), picked = g.rows.filter(r => ids.includes(r.id) && (!r.why || (again && r.why === 'has fired this turn'))), turn = shipTurn(actor), heat = again ? 0 : picked.reduce((t, r) => t + r.heat, 0), room = shipSinks(actor) - turn.heat;
  if (!picked.length) return [];
  if (heat > room) { ui.notifications.warn(`${actor.name} can take ${Math.max(0, room)} more heat this turn, and these bays make ${heat}.`); return []; }
  const rolls = [];
  let shots = [], recorded = {};
  beginUnsaved(beginRecording());
  try { if (!again) await spendBays(actor, picked); shots = await shootGround(actor, target, picked, g, rolls); } finally { endUnsaved(); recorded = endRecording(); }
  await animateVolley((strike ? groundToken(actor) : landedToken(actor))?.object, target.token ?? target, firedOf(shots));
  const card = volleyCard({ title: strike ? type === 'strafe' ? 'Strafing Run' : 'Strike' : 'From the ground', icon: 'fa-crosshairs', attackerName: actor.name, targetName: target.name, round: roundLabel(), baseMods: shots[0]?.baseMods ?? [], shots, heat, ctxLine: [strike ? `From altitude ${altitudeOf(actor)}` : `Range ${g.view.range}`, turn.key ? `heat ${turn.heat + heat} of ${shipSinks(actor)}` : ''].filter(Boolean).join(' · '), footer: '' });
  await ChatMessage.create({
    flags: { 'mech-foundry': withSummary(recorded, volleySummary(card, { ...summaryContext(), kind: 'fire', attacker: actor, target: target.actor })) }, speaker: ChatMessage.getSpeaker({ actor }), flavor: card.title,
    content: await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/tw-volley.hbs", card), rolls
  });
  return shots;
}
const cameLow = (actor, down) => writeUnit(actor, { ...(down ? { 'system.flight.altitude': Math.max(1, altitudeOf(actor) - down) } : {}), 'flags.mech-foundry.aeroTurn': { ...aeroTurnState(actor), airToGround: true, key: currentTurnKey() } });
const spentAlready = (actor) => shipTurn(actor).fired.size ? (ui.notifications.warn(`${actor.name} has fired this turn: an attack on the ground is all she does in a turn.`), true) : false;
/** From the air at one unit on the ground: she comes down an altitude doing it, and is an easier target for fighters. */
export async function openStrike(actor, target) {
  if (spentAlready(actor)) return null;
  const shots = await openLandedFire(actor, [], [target]);
  if (!shots?.length) return null;
  await cameLow(actor, 1);
  return shots;
}
/** Everybody in the strip, friend or foe, with the same energy weapons; their heat counts once. */
export async function openStrafe(actor, targets) {
  if (spentAlready(actor)) return null;
  const all = targets.map(t => ({ t, rows: groundRows(actor, t, { type: 'strafe' }).rows })), bays = all[0].rows.filter(r => all.some(x => !x.rows.find(y => y.id === r.id)?.why)), best = bestBays(bays, shipSinks(actor) - shipTurn(actor).heat), low = (rows) => { const l = rows.filter(r => !r.why).map(r => r.tn); return l.length ? `${Math.max(2, Math.min(...l))}+` : '—'; };
  if (!bays.length) return void ui.notifications.warn('No energy weapon of hers can hit anybody in that strip.');
  const ids = await askForm({ title: `Strafing run: ${actor.name}`, label: 'Make the run', icon: 'fa-solid fa-plane', content: `<div class="tw-attack-dialog"><p>Every weapon attacks everyone in the strip, friends too.</p>
      <ul class="tw-run-list">${all.map(x => `<li><b>${esc(x.t.name)}</b> <strong>${low(x.rows)}</strong></li>`).join('')}</ul>
      ${bays.map((b, i) => `<div class="form-group"><label>${esc(b.name)} <span class="tw-hint">${esc(arcLabel(actor, b.arc))}, ${b.heat} heat</span></label><input type="checkbox" name="bay_${i}" ${best.has(b.id) ? 'checked' : ''} /></div>`).join('')}</div>`, read: (f) => bays.filter((_b, i) => f[`bay_${i}`]?.checked).map(b => b.id) });
  if (!ids?.length) return null;
  let shots = [], n = 0;
  for (const { t } of all) { const made = await fireLanded(actor, t, ids, { type: 'strafe', again: n > 0 }); if (!n && !made.length && !shipTurn(actor).fired.size) return null; n++; shots = [...shots, ...made]; }
  await cameLow(actor, 0);
  return shots;
}
/** The window of a DropShip against the ground: whom, and with which bays. */
async function openLandedFire(actor, ids = [], at = null) {
  if (!at && !landedToken(actor)) return ui.notifications.warn('Open the map she stands on first.');
  const targets = at ?? groundTargets(actor);
  if (!targets.length) return ui.notifications.warn('Target a unit on the map first (T).');
  const on = new Set(ids), turn = shipTurn(actor), sinks = shipSinks(actor), room = Math.max(0, sinks - turn.heat), read = (f) => ({ target: num(f.target.value), other: num(f.other.value) });
  const rowsOf = (o) => groundRows(actor, targets[o.target], o), html = (rows) => listHTML(actor, rows.map(r => ({ ...r, own: [], tip: r.guns.map(g => `${g.count > 1 ? `${g.count}× ` : ''}${g.weapon.name} ${g.oor ? 'out of range' : `(${g.bracket.toLowerCase()}) ${Math.max(2, g.tn)}+`}`).join(', '), damage: Math.round(r.damage), tn: r.worst > r.tn ? `${r.tn}–${r.worst}` : r.tn })), on);
  const content = `<div class="tw-attack-dialog mf-ship-fire">
    <div class="top"><label>Target <select name="target">${targets.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join('')}</select></label><label>Other modifier <input type="number" name="other" value="0" /></label></div>
    <p class="base"></p><div class="bay head"><span></span><span>Weapon bay</span><span>Damage</span><span>Heat</span><span>To hit</span></div><div class="bays"></div>
    <div class="sum"><div class="gauge"><i class="had" style="width: ${sinks ? Math.min(100, turn.heat / sinks * 100) : 100}%"></i><i class="add"></i></div><span class="txt"></span><a data-best>Best for the heat</a></div></div>`;
  const wire = (root) => {
    const form = root?.querySelector?.('form') ?? root;
    if (!form?.querySelectorAll) return;
    const draw = () => {
      const { view, shared, rows } = rowsOf(read(form.elements)), ready = new Set(rows.filter(r => !r.why).map(r => r.id));
      for (const id of on) if (!ready.has(id)) on.delete(id);
      form.querySelector('.bays').innerHTML = html(rows);
      form.querySelector('.base').innerHTML = `<b>${view.strike ? `Strike from altitude ${altitudeOf(actor)}` : `${view.range} hexes`}</b>${view.why ? ` <span class="why">${esc(view.why)}</span>` : ''} · every weapon rolls by itself · before range <b>${num(skillMod(actor, 'gunnery').value) + sum(shared)}+</b> <small>${[skillMod(actor, 'gunnery'), ...shared].map(m => `${esc(m.label)} ${m.key === 'gunnery' ? m.value : sign(m.value)}`).join(' · ')}</small>`;
      const heat = rows.filter(r => on.has(r.id)).reduce((t, r) => t + r.heat, 0), hits = rows.filter(r => on.has(r.id)).reduce((t, r) => t + r.damage * r.chance / 100, 0), bar = form.querySelector('.sum');
      bar.classList.toggle('over', heat > room);
      bar.querySelector('.add').style.width = `${sinks ? Math.min(100 - turn.heat / sinks * 100, heat / sinks * 100) : 0}%`;
      bar.querySelector('.txt').innerHTML = heat > room ? `<b>${turn.heat + heat} of ${sinks} heat</b>: ${heat - room} too much` : `<b>${turn.heat + heat} of ${sinks} heat</b> · ${on.size} bay${on.size === 1 ? '' : 's'}, about ${Math.round(hits)} damage`;
      const go = root.querySelector('button[data-action="fire"]');
      if (go) go.disabled = !on.size || heat > room;
      return rows;
    };
    form.addEventListener('input', (ev) => { if (ev.target.name === 'bay') on[ev.target.checked ? 'add' : 'delete'](ev.target.value); draw(); });
    form.addEventListener('click', (ev) => {
      const arc = ev.target.closest('[data-arc]'), best = ev.target.closest('[data-best]');
      if (!arc && !best) return;
      ev.preventDefault();
      const { rows } = rowsOf(read(form.elements));
      if (best) { on.clear(); for (const id of bestBays(rows, room)) on.add(id); }
      else { const list = rows.filter(r => !r.why && r.arc === arc.dataset.arc), all = list.every(r => on.has(r.id)); for (const r of list) on[all ? 'delete' : 'add'](r.id); }
      draw();
    });
    draw();
  };
  const pick = await foundry.applications.api.DialogV2.wait({
    window: { title: `Fire: ${actor.name}`, icon: 'fa-solid fa-crosshairs', resizable: true }, position: { width: 620 }, content, rejectClose: false, render: (event, dialog) => wire(dialog?.element ?? event?.target?.element ?? null),
    buttons: [{ action: 'fire', label: 'Fire', icon: 'fa-solid fa-dice', default: true, callback: (_ev, button) => ({ ...read(button.form.elements), ids: [...on] }) }, { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }]
  });
  return pick && pick !== 'cancel' && pick.ids?.length ? fireLanded(actor, targets[pick.target], pick.ids, pick) : undefined;
}

/** What each bay needs to hit whoever the user is aiming at: { id: { text, title, oor } } (for the command bar). */
export function bayHits(actor) {
  const down = landed(actor), target = down ? landedToken(actor) ? groundTargets(actor)[0] : null : shipTargets(actor).find(t => t.actor === airTarget(actor) || [...(game.user?.targets ?? [])].some(x => x.actor === t.actor));
  if (!target) return {};
  const view = down ? null : shipView(actor, target), rows = down ? groundRows(actor, target).rows : bayRows(actor, target.actor, { range: view?.range ?? '', angle: view?.angle ?? '', side: view?.side ?? 'left', atmo: 0, screen: false, other: 0 }).rows;
  return Object.fromEntries(rows.map(r => [r.id, r.why ? { text: 'N/A', oor: true, title: r.why } : { text: `${Math.max(2, r.tn)}+`, title: `${r.chance}%, about ${r.damage} damage` }]));
}

/** Open it, with these bays picked. */
export async function openShipFire(actor, ids = []) {
  const block = aeroFireBlock(actor);
  if (block) return ui.notifications.warn(block);
  if (landed(actor)) return openLandedFire(actor, ids);
  const targets = shipTargets(actor);
  if (!targets.length) return ui.notifications.warn('There is nothing here for a ship to fire at: target a fighter, small craft or DropShip, or add one to the encounter.');
  const on = new Set(ids), turn = shipTurn(actor), sinks = shipSinks(actor), room = Math.max(0, sinks - turn.heat);
  const read = (f) => ({ target: num(f.target.value), range: f.range.value, angle: f.angle.value, side: f.side.value, atmo: Math.max(0, num(f.atmo.value)), screen: f.screen.checked, other: num(f.other.value) });
  const options = (list, now) => list.map(([v, label]) => `<option value="${v}"${String(v) === String(now) ? ' selected' : ''}>${label}</option>`).join('');
  const start = shipView(actor, targets[0]), angles = (view) => options([...(view ? [[Math.round(view.angle), `From the map: ${arcZone(view.angle)}`]] : []), ...BEARINGS], view ? Math.round(view.angle) : '');
  const content = `<div class="tw-attack-dialog mf-ship-fire">
    <div class="top"><label>Target <select name="target">${targets.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join('')}</select></label>
      <label title="Standard weapons reach 6, 12, 20 and 25 hexes, capital weapons 12, 24, 40 and 50">Range <input type="number" name="range" min="0" value="${start?.range ?? ''}" placeholder="hexes" /></label>
      <label>It is <select name="angle">${angles(start)}</select></label>
      <label title="Its nose is 1 harder to hit, its sides 2">It shows its <select name="side">${options(SIDES, start?.side ?? 'left')}</select></label></div>
    <details><summary>More conditions</summary><div class="top"><label>Atmospheric hexes in between <input type="number" name="atmo" min="0" value="0" /></label><label class="chk"><input type="checkbox" name="screen" /> Into or out of a screen</label><label>Other modifier <input type="number" name="other" value="0" /></label></div></details>
    <p class="base"></p>
    <div class="bay head"><span></span><span>Weapon bay</span><span>Damage</span><span>Heat</span><span>To hit</span></div>
    <div class="bays"></div>
    <div class="sum"><div class="gauge"><i class="had" style="width: ${sinks ? Math.min(100, turn.heat / sinks * 100) : 100}%"></i><i class="add"></i></div><span class="txt"></span><a data-best>Best for the heat</a></div></div>`;
  const wire = (root) => {
    const form = root?.querySelector?.('form') ?? root;
    if (!form?.querySelectorAll) return;
    const draw = () => {
      const o = read(form.elements), { shared, rows } = bayRows(actor, targets[o.target].actor, o), ready = new Set(rows.filter(r => !r.why).map(r => r.id));
      for (const id of on) if (!ready.has(id)) on.delete(id);
      form.querySelector('.bays').innerHTML = listHTML(actor, rows, on);
      form.querySelector('.base').innerHTML = `Before range: <b>${sum(shared)}+</b> <small>${shared.map(m => `${esc(m.label)} ${m.key === 'gunnery' ? m.value : sign(m.value)}`).join(' · ')}</small>`;
      const heat = rows.filter(r => on.has(r.id)).reduce((t, r) => t + r.heat, 0), hits = rows.filter(r => on.has(r.id)).reduce((t, r) => t + r.damage * r.chance / 100, 0), bar = form.querySelector('.sum');
      bar.classList.toggle('over', heat > room);
      bar.querySelector('.add').style.width = `${sinks ? Math.min(100 - turn.heat / sinks * 100, heat / sinks * 100) : 0}%`;
      bar.querySelector('.txt').innerHTML = heat > room ? `<b>${turn.heat + heat} of ${sinks} heat</b>: ${heat - room} too much` : `<b>${turn.heat + heat} of ${sinks} heat</b> · ${on.size} bay${on.size === 1 ? '' : 's'}, about ${Math.round(hits)} damage`;
      const go = root.querySelector('button[data-action="fire"]');
      if (go) go.disabled = !on.size || heat > room;
      return rows;
    };
    form.addEventListener('input', (ev) => {
      if (ev.target.name === 'bay') on[ev.target.checked ? 'add' : 'delete'](ev.target.value);
      if (ev.target.name === 'target') { const view = shipView(actor, targets[num(ev.target.value)]); form.elements.angle.innerHTML = angles(view); if (view) { form.elements.range.value = view.range; form.elements.side.value = view.side; } }
      draw();
    });
    form.addEventListener('click', (ev) => {
      const arc = ev.target.closest('[data-arc]'), best = ev.target.closest('[data-best]');
      if (!arc && !best) return;
      ev.preventDefault();
      const { rows } = bayRows(actor, targets[read(form.elements).target].actor, read(form.elements));
      if (best) { on.clear(); for (const id of bestBays(rows, room)) on.add(id); }
      else { const list = rows.filter(r => !r.why && r.arc === arc.dataset.arc), all = list.every(r => on.has(r.id)); for (const r of list) on[all ? 'delete' : 'add'](r.id); }
      draw();
    });
    draw();
  };
  const pick = await foundry.applications.api.DialogV2.wait({
    window: { title: `Fire: ${actor.name}`, icon: 'fa-solid fa-crosshairs', resizable: true }, position: { width: 620 }, content, rejectClose: false,
    render: (event, dialog) => wire(dialog?.element ?? event?.target?.element ?? null),
    buttons: [{ action: 'fire', label: 'Fire', icon: 'fa-solid fa-dice', default: true, callback: (_ev, button) => ({ ...read(button.form.elements), ids: [...on] }) }, { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }]
  });
  if (!pick || pick === 'cancel' || !pick.ids?.length) return;
  return fireBays(actor, targets[pick.target], pick.ids, pick);
}
