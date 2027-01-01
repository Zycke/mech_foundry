/**
 * Orbital bombardment (Strategic Operations pp. 91-95): a ship's capital weapons at a hex of the battle map.
 *
 * - From the space map with a planet the battle lies on the ground row under its middle; range, arc and air come from there. Without one the ship is taken to
 *   stand right over it, a hex above the atmosphere: 33 hexes, long range for capital weapons, through four hexes of air (+8).
 * - Gunnery, range, +2 for each hex of air, -4 for a hex, -2 for missiles (-3 Barracudas, -1 tele-operated ones), -2 when a unit there is TAG-designated, and
 *   -1 for every shot before at the same hex that friendly eyes on the ground saw.
 * - Lasers and particle beams land at once, shells and slugs a round later, missiles after 1D6 rounds that only the GM knows. A miss scatters two hexes for
 *   each point, a missile one.
 * - Ten times the Attack Value where it lands, a fifth less in each ring out to four hexes; buildings give no shelter.
 * - A ship that does this fires at nothing else that turn. A space turn is six ground turns: outside a space battle each bay fires once in six rounds.
 *
 * It lands like artillery (tw-artillery.mjs landMission).
 */
import { rolled } from "./dice.mjs";
import { airBattle, airState, inSpace, siteView } from "./tw-air.mjs";
import { aeroAttackMods, aeroFireBlock, aeroRangeBracket } from "./tw-aero.mjs";
import { inArc, weaponArc } from "./tw-facing.mjs";
import { withClearView } from "./clear-view.mjs";
import { askForm } from "./form-dialog.mjs";
import { writeDoc } from "./gm-relay.mjs";
import { landMission, markShot, spotted } from "./tw-artillery.mjs";
import { hitChance } from "./tw-combat.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { arcLabel, asWeapon, bayBlock, isCapitalMissile, isDefensive, isShip, isTele, shipSinks, shipTurn, volleyDamage, volleyOf } from "./tw-ship.mjs";
import { skillMod } from "./tw-skills.mjs";
import { taggedThisTurn } from "./tw-weapons.mjs";
import { tokenCenter } from "./tw-terrain.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, m) => t + num(m.value), 0), esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
const BRACKET = { Short: 'short', Medium: 'medium', Long: 'long', Extreme: 'extreme' }, REST = 6;
/** Straight above the battle, a hex over the atmosphere. */
export const OVERHEAD = { range: 33, air: 4, angle: null };
/** How a shot gets there: 'beam' (at once), 'shell' (next round) or 'missile' (1D6 rounds). */
export const wayDown = (bay) => isCapitalMissile(bay) || isTele(bay) ? 'missile' : /laser|\bN?L\/?\d|ppc|particle/i.test(bay.name) ? 'beam' : 'shell';
const guided = (bay) => wayDown(bay) !== 'missile' ? 0 : isTele(bay) ? -1 : /barracuda/i.test(bay.name) && !/ar10/i.test(bay.name) ? -3 : -2;

/** Can this ship do it at all? '' or why not. */
export function orbitalBlock(ship) {
  if (!isShip(ship) || !(ship.system.weapons ?? []).some(b => b.capital && !isDefensive(b))) return 'It takes capital weapons.';
  const block = aeroFireBlock(ship), at = airState(ship), turn = shipTurn(ship);
  if (block) return block;
  if (turn.fired.size && ship.flags?.['mech-foundry']?.orbital?.key !== turn.key) return `${ship.name} has fired at something else this turn.`;
  return at && airBattle().space && airBattle().planet === null ? 'There is no planet on the space map.' : at && !siteView(ship) ? 'She can\'t fire from in the air.' : '';
}

/** Her capital bays against a hex of the map: { view, rows: [{ id, bay, name, tn, chance, mods, damage, heat, way, why }] }. `o`: { other, tagged, before, angle (off the map: the side she turns to it), above (right over the battle, wherever the map has her) }. */
export function orbitalRows(ship, { other = 0, tagged = false, before = 0, angle = null, above = false } = {}) {
  const space = !above && !!airState(ship) && inSpace(ship), view = space ? siteView(ship) : { ...OVERHEAD, angle }, round = num(game.combat?.round), used = ship.flags?.['mech-foundry']?.orbital ?? {};
  if (!view) return { view, rows: [] };
  const shared = [skillMod(ship, 'gunnery'), ...aeroAttackMods(ship, null), { label: `Through ${view.air} hexes of air`, value: 2 * view.air }, { label: 'A hex (immobile)', value: -4 }, { label: 'TAG', value: tagged ? -2 : 0 }, { label: 'Fire adjusted from the ground', value: -before }, { label: 'Other', value: num(other) }].filter((m, i) => !i || m.value);
  return { view, rows: (ship.system.weapons ?? []).filter(b => b.capital && !isDefensive(b)).map(bay => {
    const rb = aeroRangeBracket(view.range, asWeapon(bay)), d = volleyDamage(bay, BRACKET[rb.bracket] ?? 'extreme'), mods = [...shared, { label: `Range (${rb.bracket ?? 'too far'})`, value: num(rb.mod) }, { label: 'Guided', value: guided(bay) }].filter((m, i) => !i || m.value), tn = sum(mods);
    const last = !space && used.combat === game.combat?.id ? num(used.bays?.[bay.id]) : 0, wait = last && round ? last + REST - round : 0;
    const why = bayBlock(ship, bay) || (!rb.inRange ? 'doesn\'t reach' : view.angle !== null && !inArc(weaponArc(ship, bay).arc, view.angle) ? 'doesn\'t bear' : wait > 0 ? `ready in ${wait} round${wait === 1 ? '' : 's'}` : '');
    return { id: bay.id, bay, name: bay.name, arc: arcLabel(ship, bay.arc), tn, chance: hitChance(tn), mods, damage: d.damage, heat: num(bay.heat), way: wayDown(bay), why, left: volleyOf(bay).volleys };
  }) };
}
/** The sides she can turn to the planet: [angle, words]. */
export const TURNS = [[0, 'Nose'], [270, 'Left side'], [90, 'Right side'], [180, 'Aft']];
/** The one with the most to fire. */
export const bestTurn = (ship, o = {}) => TURNS.map(([a]) => [a, orbitalRows(ship, { ...o, angle: a }).rows.filter(r => !r.why).reduce((t, r) => t + r.damage * r.chance, 0)]).sort((x, y) => y[1] - x[1])[0][0];
/** The blast of a bay: damage where it lands, a fifth less a ring, four rings. */
export const orbitalBlast = (name, damage) => ({ label: name, damage, falloff: damage / 5, radius: 4, fromAbove: true, noShelter: true });

/** Fire these bays at a point of a scene. Returns { now, later }. */
export async function fireOrbital(ship, ids, p, scene, o = {}) {
  const { rows } = orbitalRows(ship, o), turn = shipTurn(ship), room = shipSinks(ship) - turn.heat, picked = rows.filter(r => ids.includes(r.id) && !r.why), heat = picked.reduce((t, r) => t + r.heat, 0), combat = game.combat?.started ? game.combat : null, now = [], later = [];
  if (!picked.length) return null;
  if (heat > room) { ui.notifications.warn(`${ship.name} can take ${Math.max(0, room)} more heat this turn, and these bays make ${heat}.`); return null; }
  const weapons = foundry.utils.deepClone(ship.system.weapons), space = !!airState(ship) && airBattle().space, bays = { ...(ship.flags?.['mech-foundry']?.orbital?.combat === combat?.id ? ship.flags['mech-foundry'].orbital.bays : {}) }, side = num(o.side) || num(ship.prototypeToken?.disposition) || 1;
  for (const r of picked) {
    const w = weapons.find(x => x.id === r.id), v = volleyOf(w);
    if (v.volleys !== Infinity) { w.ammoMax ??= w.ammo; w.ammo = v.ammo; }
    if (combat) bays[r.id] = combat.round;
    const rounds = r.way === 'beam' ? 0 : r.way === 'shell' ? 1 : (await rolled("1d6")).total;
    const m = { id: foundry.utils.randomID(), combat: combat?.id ?? '', weapon: r.name, kind: orbitalBlast(r.name, r.damage), munition: '', sceneId: scene.id, x: Math.round(p.x), y: Math.round(p.y), from: { x: p.x, y: p.y }, side, direct: false, near: false, orbital: true, spread: r.way === 'missile' ? 1 : 2, mods: r.mods.map(({ label, value }) => ({ label, value })), lands: num(combat?.round) + rounds };
    (combat && (rounds || ['Initiative', 'Movement'].includes(combat.phaseName)) ? later : now).push({ m, way: r.way });
  }
  await writeDoc(ship, { 'system.weapons': weapons, 'flags.mech-foundry.orbital': { key: turn.key, combat: combat?.id ?? '', bays: space ? {} : bays }, ...(turn.key ? { 'flags.mech-foundry.shipTurn': { key: turn.key, heat: turn.heat + heat, fired: [...turn.fired, ...picked.map(r => r.id)], pd: turn.pd } } : {}),
    ...(later.length ? { 'flags.mech-foundry.fireMissions': [...(ship.flags?.['mech-foundry']?.fireMissions ?? []).filter(x => x.combat === combat.id), ...later.map(x => x.m)] } : {}) });
  for (const { m } of later) await markShot(scene, m);
  const text = later.map(({ m, way }) => `${m.weapon}: ${way === 'missile' ? 'on its way' : m.lands > combat.round ? `lands in round ${m.lands}` : 'lands at the start of the Weapon Attack Phase'}`);
  if (text.length) await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: ship }), content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-satellite"></i> <strong>${esc(ship.name)} fires from orbit.</strong> ${text.map(esc).join('; ')}.</div>` });
  for (const { m } of now) await landMission(ship, m, scene);
  return { now: now.map(x => x.m), later: later.map(x => x.m) };
}

/** Pick a hex of the map being viewed, then the bays. */
export async function orbitalFire(ship, side = 0) {
  const scene = canvas.scene, block = orbitalBlock(ship);
  if (block) return void ui.notifications.warn(block);
  if (!scene || !canvas.ready) return void ui.notifications.warn('Open the battle map first.');
  const { AOEHelper } = await import("./aoe-helper.mjs"), px = sceneHexPixels(scene);
  const p = await withClearView(() => AOEHelper._placeRegionInteractive({ name: 'Orbital fire', color: '#ff4d4d', shape: { type: 'circle', x: 0, y: 0, radius: 4.5 * px }, hint: 'Place the blast, four hexes around the one it strikes: click to confirm, right-click or Escape to cancel.' }));
  if (!p) return null;
  const above = !(airState(ship) && airBattle().space), lit = [...(scene.tokens ?? [])].some(d => d.actor && taggedThisTurn(d.actor, shipTurn(ship).key) && Math.hypot(tokenCenter(d).x - p.x, tokenCenter(d).y - p.y) <= px / 2), before = spotted(ship, scene, p), start = above ? bestTurn(ship) : null, rowsAt = (angle) => orbitalRows(ship, { tagged: lit, before, angle }).rows.sort((a, b) => !!a.why - !!b.why), { view } = orbitalRows(ship, { angle: start }), turn = shipTurn(ship), room = shipSinks(ship) - turn.heat;
  const WAY = { beam: 'this round', shell: 'next round', missile: 'in 1 to 6 rounds' };
  const body = (rows) => { const best = rows.filter(r => !r.why).sort((a, b) => a.tn - b.tn || b.damage - a.damage)[0]; return rows.map(x => `<tr class="${x.why ? 'off' : ''}" title="${esc(x.mods.map(m => `${m.label} ${m.value > 0 && m !== x.mods[0] ? '+' : ''}${m.value}`).join(' · '))}"><td><input type="checkbox" name="b_${x.id}" ${x.why ? 'disabled' : ''} ${x === best ? 'checked' : ''} /></td><td class="tw-fw-name">${esc(x.name)}<span class="tw-hint">${esc(x.arc)} · ${x.why ? esc(x.why) : `${x.heat} heat`}</span></td><td>${x.damage}</td><td>${x.why ? '—' : `${Math.max(2, x.tn)}+ <span class="tw-hint">${x.chance}%</span>`}</td><td>${WAY[x.way]}</td></tr>`).join(''); };
  const r = await askForm({ title: `Orbital fire: ${ship.name}`, label: 'Fire', icon: 'fa-solid fa-satellite', content: `<div class="tw-attack-dialog tw-fire-dialog mf-orbital">
      <p class="tw-atk-target">Range <strong>${view.range} hexes</strong> <span class="tw-hint">${above ? 'from right above the battle' : 'from the space map'}, ${view.air} of them through air</span></p>
      ${above ? `<div class="form-group"><label>Side toward the planet</label><select name="turn">${TURNS.map(([a, l]) => `<option value="${a}" ${a === start ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}
      <table class="tw-fire-weapons"><thead><tr><th></th><th>Bay</th><th>Damage</th><th>To hit</th><th>Lands</th></tr></thead><tbody>${body(rowsAt(start))}</tbody></table>
      <p class="tw-hint">Damage in the hex it strikes; a fifth less in each ring, out to four hexes. A miss scatters two hexes for each point, a missile one.${lit ? ' A unit there is designated by TAG: −2.' : ''}${before ? ` Seen from the ground before: −${before}.` : ''} Heat left this turn: ${room}.</p>
      <div class="form-group"><label>Other modifier</label><input type="number" name="other" value="0" /></div></div>`,
    wire: (root) => { const turnTo = root.querySelector('[name=turn]'); turnTo?.addEventListener('change', () => { root.querySelector('tbody').innerHTML = body(rowsAt(num(turnTo.value))); }); },
    read: (f) => ({ other: num(f.other.value), angle: f.turn ? num(f.turn.value) : null, ids: (ship.system.weapons ?? []).filter(x => f[`b_${x.id}`]?.checked).map(x => x.id) }) });
  return r?.ids.length ? fireOrbital(ship, r.ids, p, scene, { other: r.other, angle: r.angle, tagged: lit, before, side }) : null;
}
