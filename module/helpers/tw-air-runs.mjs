/**
 * Where the air map meets the battle map: fighters flying over it, their attacks on
 * the ground, and fire back at them (Total Warfare pp. 106, 242-246; core rulebook
 * pp. 164-172 for the order of things, strafing and bombs; MegaMek).
 *
 * - A fighter whose flight crossed the battle map crosses it in a straight line, the
 *   way it is heading. Its token stands where it comes in; one that isn't over the
 *   map waits beside it.
 * - Dogfights come first: it makes its run once the enemy fighters that could stop
 *   it have fired or let it go. (Not when units act one at a time: then the turn order decides.)
 * - Strafing (altitude 3 or lower): energy weapons at everyone, friend or foe, in five hexes in
 *   a row along its way, one attack roll each; the heat counts once.
 * - Striking (altitude 5 or lower): one target, any weapon; it comes down an altitude.
 * - Dive bombing (altitude 3 to 5): as many bombs as it likes on one hex, no harder for its altitude; it comes down two altitudes doing it, and a miss lands its
 *   margin of failure off in any direction (Total Warfare p. 246).
 * - Winged DropShips strafe and strike with what points ahead, round ones only strike, with their aft and aft side bays (p. 243).
 * - Bombing: up to 4 bombs on a hex, or a row of up to ten hexes along its way with one or two in each (Total Warfare p. 246). A miss falls short
 *   (1-3) or long by its margin of failure. Bombs under the wings cost a point of thrust for every 5.
 * - High explosive bombs do 10 damage to all in the hex, cluster bombs 5 there and in the six hexes around it. Laser-guided ones are like high explosive, and 2
 *   easier to hit with where an enemy marked by TAG this turn is.
 * - Fire from the ground: the range is that to the nearest point of the line it flies,
 *   and 2 hexes for every altitude. Terrain and firing arcs don't matter, the side it shows does;
 *   rear and other weapons can't both fire at fighters in a turn.
 */
import { rolled } from "./dice.mjs";
import { BOMB_KINDS, bombCount, bombText, bombWrite, bombsHeld, takeBombs } from "./tw-bombs.mjs";
import { errand, runsErrand, squadName, squadOf } from "./tw-squad.mjs";
import { airToGroundMods, aeroAttackMods, aeroFireBlock, aeroSinks, flies, isAero } from "./tw-aero.mjs";
import { airBattle, airState, airShot, airUnits, altitudeOf, airPoint, bestNumber, hovers } from "./tw-air.mjs";
import { autoAttackMods, terrainMods } from "./tw-movement.mjs";
import { crewConditionMods, skillMod } from "./tw-skills.mjs";
import { damageKind } from "./tw-armor.mjs";
import { facingRotation, attackSide, tokenFacing } from "./tw-facing.mjs";
import { attachment } from "./tw-infantry.mjs";
import { oneAtATime, phaseRuleOn } from "./tw-phase-lock.mjs";
import { beginRecording, writeDoc, writeToken } from "./gm-relay.mjs";
import { hexAt, terrainRegions, tokenCenter } from "./tw-terrain.mjs";
import { firedThisTurn, fireWeapons, gunneryFor, heatToHitMod, unitWeapons, weaponBlock } from "./tw-combat.mjs";
import { bayBlock, isShip, landed, rounded, weaponsOf } from "./tw-ship.mjs";
import { AERO_HEX_M, metersToHexes, sceneHexPixels } from "./tw-scale.mjs";
import { onMap } from "./tw-displace.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey, fallingOf } from "./tw-turn.mjs";
import { wingOf } from "./tw-wings.mjs";
import { shotsFlag } from "./tw-supplies.mjs";
import { taggedThisTurn } from "./tw-weapons.mjs";
import { postCard } from "./tw-falls.mjs";
import { askForm } from "./form-dialog.mjs";

const num = (v) => Number(v) || 0;
const esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
const sum = (mods) => mods.reduce((t, m) => t + num(m.value), 0);
export const STRIP = 5, MOST_BOMBS = 4, LONGEST = 10;
/** Units on the ground see what flies up to this altitude (Total Warfare p. 99). */
export const HIGHEST_SEEN = 8;
export const HIGHEST = { strafe: 3, strike: 5, bomb: 10, dive: 5 };

/* ---------------- Over the battle map ---------------- */

export const sceneRect = (scene) => { const d = scene?.dimensions ?? globalThis.canvas?.dimensions ?? {}; return { x: num(d.sceneX ?? d.sceneRect?.x), y: num(d.sceneY ?? d.sceneRect?.y), w: num(d.sceneWidth ?? d.sceneRect?.width), h: num(d.sceneHeight ?? d.sceneRect?.height) }; };
/** One step of a heading, in the scene's directions. */
export const along = (head) => ({ x: Math.sin(num(head) * Math.PI / 3), y: -Math.cos(num(head) * Math.PI / 3) });

/** The line a fighter flies over the scene on this heading, through a point (the middle): { a: where it comes in, b: where it leaves }. */
export function runLine(scene, head, through = null) {
  const r = sceneRect(scene), p = through ?? { x: r.x + r.w / 2, y: r.y + r.h / 2 }, d = along(head);
  const reach = (sx) => Math.min(...[d.x * sx > 1e-6 ? (r.x + r.w - p.x) / (d.x * sx) : d.x * sx < -1e-6 ? (r.x - p.x) / (d.x * sx) : Infinity, d.y * sx > 1e-6 ? (r.y + r.h - p.y) / (d.y * sx) : d.y * sx < -1e-6 ? (r.y - p.y) / (d.y * sx) : Infinity]);
  const at = (t) => ({ x: Math.round(p.x + d.x * t), y: Math.round(p.y + d.y * t) });
  return { a: at(-Math.max(0, reach(-1))), b: at(Math.max(0, reach(1))) };
}

/** The scene the ground battle is on: that of the encounter's tokens. */
export const battleScene = (combat = globalThis.game?.combat) => [...(combat?.combatants ?? [])].map(c => c.token).find(t => t?.parent)?.parent ?? combat?.scene ?? globalThis.canvas?.scene ?? null;
/** The token it has only while it is over the battle map (tw-overflight.mjs), or null. */
export const ghostOf = (actor, combat = globalThis.game?.combat) => actor?.uuid ? [...(battleScene(combat)?.tokens ?? [])].find(t => t.flags?.['mech-foundry']?.overflight === actor.uuid) ?? null : null;
/** Its token on the battle map's scene, or null. */
export function groundToken(actor, combat = globalThis.game?.combat) {
  const c = [...(combat?.combatants ?? [])].find(x => x.actor === actor || x.actor?.uuid === actor?.uuid);
  return c?.token ?? ghostOf(actor, combat) ?? actor?.getActiveTokens?.()[0]?.document ?? null;
}
/** Where a token stands that flies along this line: near the edge it comes in over. */
export function overSpot(scene, line, { width = 1, height = 1 } = {}) {
  const size = num(scene.grid?.size) || 100, f = 0.12;
  return { x: Math.round(line.a.x + (line.b.x - line.a.x) * f - width * size / 2), y: Math.round(line.a.y + (line.b.y - line.a.y) * f - height * size / 2) };
}

/** Where a round ship hangs over the scene, as a line without length: over the spot she means to land on, else the middle of her hex. */
function hangsAt(scene, state) {
  const r = sceneRect(scene), px = sceneHexPixels(scene) / 30 * AERO_HEX_M, c = airPoint(state), p = state.site ?? { x: Math.max(r.x, Math.min(r.x + r.w, r.x + r.w / 2 + c.x * px)), y: Math.max(r.y, Math.min(r.y + r.h, r.y + r.h / 2 + c.y * px)) }, at = { x: Math.round(p.x), y: Math.round(p.y) };
  return { a: at, b: { ...at } };
}
/** Put its token where its flight takes it over the battle map (on `line`, else through the middle), or beside the map. */
export async function settleToken(actor, line = null) {
  const doc = groundToken(actor), state = airState(actor), scene = doc?.parent;
  if (!state) return;
  const over = !!state.over, way = over ? line ?? (hovers(actor) ? hangsAt(scene ?? battleScene(), state) : runLine(scene ?? battleScene(), state.head)) : null;
  if (over) await writeDoc(actor, { 'flags.mech-foundry.air': { ...airState(actor), line: way } });
  if (!doc || !scene || (!over && doc.flags?.['mech-foundry']?.overflight)) return; // (without a token: tw-overflight.mjs)
  const size = num(scene.grid?.size) || 100, w = num(doc.width || 1) * size, h = num(doc.height || 1) * size, r = sceneRect(scene);
  let at;
  if (over) at = overSpot(scene, way, { width: num(doc.width || 1), height: num(doc.height || 1) });
  else {
    const units = airUnits().filter(u => u.state), me = units.find(u => u.actor === actor || u.actor.uuid === actor.uuid), foe = (me?.side ?? 0) < 0, i = Math.max(0, units.filter(u => (u.side < 0) === foe).indexOf(me));
    at = { x: foe ? r.x + r.w + w * 0.2 : r.x - w * 1.2, y: r.y + h * 1.15 * i };
    if (!foe && at.x < 0) at.x = 0;
    if (foe && scene.dimensions?.width) at.x = Math.min(at.x, scene.dimensions.width - w);
  }
  const data = { x: Math.round(at.x), y: Math.round(at.y), rotation: facingRotation(state.head) };
  if (writeToken && !doc.isOwner && !game.user.isGM) return;
  await doc.update(data, { mfSystem: true });
}

/**
 * Fire from the ground at a fighter in the air: { why (it can't), at (the nearest point of its way),
 * range, side }; null when the target isn't one.
 */
export function skyShot(attackerToken, target) {
  const actor = target?.actor, falls = fallingOf(actor), mine = fallingOf(attackerToken?.actor);
  // At a unit that is falling, or from one: as far as the ground between them, and 2 hexes for each altitude (Strategic Operations p. 20).
  if ((falls || mine) && attackerToken?.center && target?.center && !(flies(attackerToken.actor) && !landed(attackerToken.actor))) {
    const low = mine?.altitude ?? 0, up = falls?.altitude ?? (flies(actor) && !landed(actor) ? altitudeOf(actor) : 0), scene = target.document?.parent ?? globalThis.canvas?.scene, d = Math.hypot(target.center.x - attackerToken.center.x, target.center.y - attackerToken.center.y);
    const why = !mine && up > HIGHEST_SEEN ? `${target.name || actor?.name} is at altitude ${up}: the ground sees no higher than ${HIGHEST_SEEN}.` : '';
    return { why, at: target.center, range: why ? null : metersToHexes(d / sceneHexPixels(scene) * 30) + 2 * Math.abs(up - low), side: attackSide(actor, tokenFacing(target.document ?? target), target.center, attackerToken.center) };
  }
  if (!flies(actor) || landed(actor) || isAero(attackerToken?.actor) || (isShip(attackerToken?.actor) && !landed(attackerToken.actor)) || altitudeOf(actor) <= 0 || !attackerToken?.center || !target.center) return null;
  const state = airState(actor), line = state?.over ? state.line : null, from = attackerToken.center;
  if (state && !state.over) return { why: `${target.name || actor.name} isn't over the battle map this turn.`, at: target.center, range: null, side: 'front' };
  if (altitudeOf(actor) > HIGHEST_SEEN) return { why: `${target.name || actor.name} is at altitude ${altitudeOf(actor)}: the ground sees no higher than ${HIGHEST_SEEN}.`, at: target.center, range: null, side: 'front' };
  let at = target.center;
  if (line) {
    const dx = line.b.x - line.a.x, dy = line.b.y - line.a.y, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((from.x - line.a.x) * dx + (from.y - line.a.y) * dy) / L)) : 0;
    at = { x: line.a.x + dx * t, y: line.a.y + dy * t };
  }
  const scene = target.document?.parent ?? globalThis.canvas?.scene, d = Math.hypot(at.x - from.x, at.y - from.y), ground = metersToHexes(d / sceneHexPixels(scene) * 30);
  return { why: '', at, range: ground + 2 * altitudeOf(actor), side: wingOf(actor) ? 'front' : attackSide(actor, state ? state.head : tokenFacing(target.document ?? target), at, from) };
}

/* ---------------- May it? ---------------- */

/** The enemy fighters that can still shoot at this one before it attacks the ground: those that see it, and have neither fired nor held their fire. */
export function dogfightsLeft(actor) {
  const key = currentTurnKey(), units = airUnits(), me = units.find(u => u.actor === actor || u.actor.uuid === actor.uuid);
  // When units act one at a time, whoever comes first in the turn order has had their chance.
  if (!me || airBattle().mode !== 'fly' || (oneAtATime() && phaseRuleOn())) return [];
  return units.filter(u => u.state && !u.lost && (u.side < 0) !== (me.side < 0) && u.state.held !== key && !u.state.run && !Object.keys(firedThisTurn(u.actor)).length && !aeroFireBlock(u.actor)
    && bestNumber(u.actor, actor, airShot(u.actor, actor), { gunnery: gunneryFor(u.actor), weapons: unitWeapons(u.actor), ready: (w) => !weaponBlock(u.actor, w) }) !== null);
}

/** Why it can't make this kind of run now, or ''. */
export function runBlock(actor, type) {
  const state = airState(actor), alt = altitudeOf(actor);
  if (unitDestroyed(actor)) return `${actor.name} is lost.`;
  if (state && !state.over) return `${actor.name} isn't over the battle map this turn.`;
  if (aeroFireBlock(actor)) return aeroFireBlock(actor);
  if (actor.system.conditions?.outOfControl) return `${actor.name} is out of control.`;
  if (rounded(actor) && type !== 'strike') return 'Round DropShips and small craft only strike.';
  if (isShip(actor) && ['bomb', 'dive'].includes(type)) return 'DropShips carry no bombs.';
  if (alt > HIGHEST[type]) return `${{ strafe: 'Strafing', strike: 'A strike', dive: 'Dive bombing' }[type]} needs altitude ${HIGHEST[type]} or lower (it is at ${alt}).`;
  if (type === 'strike' && alt === 1) return 'A strike takes it down an altitude: at 1 it would hit the ground.';
  if (type === 'dive' && alt < 3) return 'Dive bombing takes it down two altitudes: it needs altitude 3 or more.';
  if (['bomb', 'dive'].includes(type) && !bombCount(actor.system)) return `${actor.name} carries no bombs (set them on its sheet).`;
  if (type === 'strafe' && !(isShip(actor) ? strafingBays(actor) : strafers(actor)).length) return `${actor.name} has no energy weapon to strafe with.`;
  return '';
}
/** A winged DropShip's bays that point ahead and hold energy weapons. */
export const strafingBays = (ship) => (ship.system.weapons ?? []).filter(b => ['nose', 'lwFront', 'rwFront'].includes(b.arc) && !b.capital && !bayBlock(ship, b) && weaponsOf(b).some(energyGun));
/** Can this weapon strafe: direct-fire energy that needs no ammunition? */
export const energyGun = (w) => ['energy', 'reengineered', 'flame', 'plasma'].includes(damageKind(w)) && !/plasma/i.test(w.name ?? '');
/** The weapons it can strafe with: energy weapons and flamers that don't face aft. */
export const strafers = (actor) => unitWeapons(actor).filter(w => !weaponBlock(actor, w) && ['energy', 'reengineered', 'flame', 'plasma'].includes(damageKind(w)) && !/aft|rear/i.test(w.location ?? '') && num(w.damage) > 0);

/* ---------------- Targets ---------------- */

/** Who is in the strip that starts at `p`: ground units, friend or foe, in the order they are met: [{ doc, actor, name, far (hexes) }]. */
export function inStrip(scene, p, head, hexes = STRIP) {
  const px = sceneHexPixels(scene), d = along(head), out = [];
  for (const doc of scene?.tokens ?? []) {
    const actor = doc.actor;
    if (!actor || isAero(actor) || !actor.system || !GROUND.has(actor.type) || unitDestroyed(actor) || attachment(actor) || out.some(o => o.actor === actor)) continue;
    const c = tokenCenter(doc), f = (c.x - p.x) * d.x + (c.y - p.y) * d.y, off = Math.abs((c.x - p.x) * d.y - (c.y - p.y) * d.x);
    if (f >= 0 && f <= hexes * px && off <= px / 2) out.push({ doc, actor, name: doc.name || actor.name, far: f });
  }
  return out.sort((a, b) => a.far - b.far);
}
const GROUND = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry']);

/** What an attack from the air at one ground unit needs: { mods, tn }. */
export function runNumber(actor, doc, type) {
  const hex = hexAt(tokenCenter(doc), terrainRegions(doc.parent)), woods = hex.woods === 'ultra' ? 'ultra' : hex.woods === 'heavy' || hex.smoke === 'heavy' ? 'heavy' : hex.woods || hex.smoke ? 'light' : 'none';
  const heat = heatToHitMod(actor), mods = [skillMod(actor, 'gunnery'), ...airToGroundMods(actor, type), ...autoAttackMods(actor, null, doc.actor), ...aeroAttackMods(actor, doc.actor), ...terrainMods({ targetWoods: woods }), ...(heat ? [{ label: 'Heat', value: heat }] : [])].filter(m => m.value || m.key === 'gunnery');
  return { mods, tn: sum(mods), woods };
}

/** Ask the user for a place on the battle map (the air map steps aside). */
async function place(scene, shape, hint) {
  const { AOEHelper } = await import("./aoe-helper.mjs"), { AirMap } = await import("../apps/air-map.mjs"), app = AirMap.open ? AirMap.instance : null;
  await app?.minimize?.();
  try { return await AOEHelper._placeRegionInteractive({ name: 'Attack run', color: '#ffa62b', shape, hint }); } finally { await app?.maximize?.(); }
}
const pseudo = (actor, doc, center, head) => ({ air: true, id: doc?.id ?? actor.id, name: doc?.name ?? actor.name, actor, center, document: { name: actor.name, actor, rotation: facingRotation(head), elevation: 0, disposition: doc?.disposition ?? 0, flags: {}, parent: doc?.parent } });
const tokenOf = (doc) => doc.object ?? { id: doc.id, name: doc.name, actor: doc.actor, center: tokenCenter(doc), document: doc };

/* ---------------- The runs ---------------- */

/**
 * Make a run. The user picks the place; `at` gives it. Returns what was attacked, or null. `auto`: without asking anything.
 * In a squadron the others make the same attack after the leader, each by itself (Strategic Operations p. 29).
 */
export async function attackRun(actor, type, options = {}) {
  const list = options.auto ? [] : squadOf(actor), spot = {}, before = Object.keys(firedThisTurn(actor)).length, done = await oneRun(actor, type, { ...options, spot }), made = ['bomb', 'dive'].includes(type) || Object.keys(firedThisTurn(actor)).length > before;
  if (done && made && spot.p && !isShip(actor)) for (const a of list.filter(x => x !== actor)) if (!runBlock(a, type)) await errand('run', [actor, a], { type, at: spot.p, bombs: options.bombs ?? 1, hexes: options.hexes ?? 1 }, runNow);
  return done;
}
const runNow = ([, a], { type, at, bombs, hexes }) => ['strafe', 'strike', 'bomb', 'dive'].includes(type) && !runBlock(a, type) ? oneRun(a, type, { at: { x: num(at?.x), y: num(at?.y) }, bombs, hexes, auto: true }) : null;
/** During init. */
export const registerSquadRuns = () => runsErrand('run', runNow);
async function oneRun(actor, type, { ids = null, at = null, bombs = 1, hexes = 1, auto = false, spot = {} } = {}) {
  const doc = groundToken(actor), scene = doc?.parent ?? globalThis.canvas?.scene, state = airState(actor), head = state?.head ?? (doc ? tokenFacing(doc) : 0), px = sceneHexPixels(scene);
  const why = runBlock(actor, type), left = dogfightsLeft(actor).map(u => u.name);
  if (why) { ui.notifications.warn(why); return null; }
  if (left.length && !auto) {
    const text = `Dogfights come first: ${left.join(', ')} can still fire at ${actor.name}, or hold fire (on the air map).`;
    if (!game.user.isGM) { ui.notifications.warn(text); return null; }
    if (!await foundry.applications.api.DialogV2.confirm({ window: { title: 'Before the dogfights?' }, content: `<p>${esc(text)}</p><p>Make the run anyway?</p>`, rejectClose: false })) return null;
  }
  if (type === 'strafe') {
    const p = at ?? await place(scene, { type: 'line', x: 0, y: 0, length: STRIP * px, width: px, rotation: ((head * 60 - 90) % 360 + 360) % 360 }, `Place the strip ${actor.name} strafes: it runs the way it flies, 5 hexes from where you click. It can't be turned: only the fighter's own heading counts. Right-click or Escape to cancel.`);
    if (p && isShip(actor)) { const met = inStrip(scene, { x: p.x, y: p.y }, head); if (!met.length) { ui.notifications.warn('Nobody is in that strip.'); return null; } return (await import("../apps/ship-fire.mjs")).openStrafe(actor, met.map(t => tokenOf(t.doc))); }
    if (p) spot.p = { x: p.x, y: p.y };
    return p ? strafe(actor, scene, doc, head, { x: p.x, y: p.y }, ids, auto) : null;
  }
  const row = type === 'bomb' ? rowOf(sum(Object.values(takeBombs(bombsHeld(actor.system), bombs)).map(value => ({ value }))), hexes) : 1;
  const p = at ?? await place(scene, row > 1 ? rowShape(px, head, row) : { type: 'circle', x: 0, y: 0, radius: px / 2 }, row > 1 ? `Place the row of ${row} hexes ${actor.name} bombs: it runs the way it flies, from where you click. Right-click or Escape to cancel.` : ['bomb', 'dive'].includes(type) ? `Place the hex ${actor.name} bombs. Right-click or Escape to cancel.` : `Click the unit ${actor.name} attacks. Right-click or Escape to cancel.`);
  if (!p) return null;
  spot.p = { x: p.x, y: p.y };
  if (isShip(actor)) { const t = unitAt(scene, { x: p.x, y: p.y }); if (!t) { ui.notifications.warn('Nobody is there.'); return null; } return (await import("../apps/ship-fire.mjs")).openStrike(actor, tokenOf(t)); }
  return ['bomb', 'dive'].includes(type) ? dropBombs(actor, scene, head, { x: p.x, y: p.y }, bombs, type === 'dive', row) : strike(actor, scene, doc, head, { x: p.x, y: p.y }, ids, auto);
}

async function strafe(actor, scene, doc, head, p, ids, auto = false) {
  const targets = inStrip(scene, p, head), guns = strafers(actor);
  if (!targets.length) { ui.notifications.warn('Nobody is in that strip.'); return null; }
  const first = ids?.filter(id => guns.some(w => w.id === id)) ?? [], on = first.length ? first : guns.map(w => w.id), rows = targets.map(t => ({ ...t, ...runNumber(actor, t.doc, 'strafe') }));
  const picked = auto ? coolGuns(actor).filter(id => guns.some(w => w.id === id)) : await askForm({
    title: `Strafing run: ${squadName(actor)}`, label: 'Make the run', icon: 'fa-solid fa-plane',
    content: `<div class="tw-attack-dialog"><p>Every weapon attacks everyone in the strip, friends too.</p>
      <ul class="tw-run-list">${rows.map(t => `<li><b>${esc(t.name)}</b> <strong>${Math.max(2, t.tn)}+</strong><br><span class="tw-hint">${esc(t.mods.map(m => `${m.label} ${m.key === 'gunnery' ? m.value : `${m.value > 0 ? '+' : '−'}${Math.abs(m.value)}`}`).join(', '))}</span></li>`).join('')}</ul>
      ${guns.map(w => `<div class="form-group"><label>${esc(w.name)} <span class="tw-hint">${num(w.damage)} damage, ${num(w.heat)} heat</span></label><input type="checkbox" name="gun_${w.id}" ${on.includes(w.id) ? 'checked' : ''} /></div>`).join('')}</div>`,
    read: (f) => guns.filter(w => f[`gun_${w.id}`]?.checked).map(w => w.id)
  });
  if (!picked?.length) return null;
  const line = runLine(scene, head, p);
  await settleToken(actor, line);
  let n = 0;
  for (const t of targets) await fireWeapons(actor, picked, { target: tokenOf(t.doc), run: { type: 'strafe', from: pseudo(actor, doc, line.a, head), auto: true, repeat: n++ > 0 } });
  return targets.map(t => t.name);
}

/** The ground unit at a place (within a hex of it), or null. */
export function unitAt(scene, p) {
  const px = sceneHexPixels(scene);
  return [...(scene?.tokens ?? [])].filter(t => t.actor?.system && GROUND.has(t.actor.type) && !isAero(t.actor) && !unitDestroyed(t.actor) && !attachment(t.actor)).map(t => ({ t, d: Math.hypot(tokenCenter(t).x - p.x, tokenCenter(t).y - p.y) })).filter(x => x.d <= px * 0.75).sort((a, b) => a.d - b.d)[0]?.t ?? null;
}

/** The guns that point ahead, as many as its heat sinks carry. */
function coolGuns(actor) {
  let room = aeroSinks(actor.system) - num(actor.system.heat?.value);
  return unitWeapons(actor).filter(w => num(w.damage) > 0 && !/aft|rear/i.test(w.location ?? '') && !weaponBlock(actor, w)).sort((a, b) => num(b.damage) / (num(b.heat) + 1) - num(a.damage) / (num(a.heat) + 1)).filter(w => num(w.heat) <= room && ((room -= num(w.heat)), true)).map(w => w.id);
}
async function strike(actor, scene, doc, head, p, ids, auto = false) {
  const px = sceneHexPixels(scene), near = inStrip(scene, { x: p.x - along(head).x * px / 2, y: p.y - along(head).y * px / 2 }, head, 1).map(t => ({ ...t, d: Math.hypot(tokenCenter(t.doc).x - p.x, tokenCenter(t.doc).y - p.y) })).sort((a, b) => a.d - b.d)[0];
  if (!near) { ui.notifications.warn('Nobody is there.'); return null; }
  const line = runLine(scene, head, p), before = Object.keys(firedThisTurn(actor)).length;
  await settleToken(actor, line);
  await fireWeapons(actor, ids ?? (auto ? coolGuns(actor) : []), { target: tokenOf(near.doc), run: { type: 'strike', from: pseudo(actor, doc, line.a, head), auto } });
  // It comes down an altitude doing it.
  if (Object.keys(firedThisTurn(actor)).length > before) await writeDoc(actor, { 'system.flight.altitude': Math.max(1, altitudeOf(actor) - 1) });
  return [near.name];
}

/** Do the bombs that miss fall short (-1) or long (1)? */
async function missWay(results, { rolls, notes }) {
  if (!results.some(r => !r.success)) return 1;
  const r = await rolled("1d6"), way = r.total <= 3 ? -1 : 1;
  rolls.push(r);
  notes.push(`Misses fall ${way < 0 ? 'short' : 'long'} (${r.total}).`);
  return way;
}
/** How many hexes in a row so many bombs can be spread over: each needs one. */
export const rowOf = (bombs, hexes) => Math.max(1, Math.min(LONGEST, Math.trunc(num(hexes)) || 1, bombs));
/** What is placed on the map for a row. */
export const rowShape = (px, head, hexes) => ({ type: 'line', x: 0, y: 0, length: hexes * px, width: px, rotation: ((head * 60 - 90) % 360 + 360) % 360 });
/** The bombs of a run, one by one: the hexes in turn, then a second for each. `gone`: { he, cluster, laser }. Returns [{ kind, at (from 0), p, q (the hex's middle) }]. */
export function loadOut(gone, p, head, hexes, px) {
  const d = along(head), list = BOMB_KINDS.flatMap(k => Array(num(gone[k.key])).fill(k));
  return list.map((k, i) => { const at = i % hexes, off = hexes > 1 ? (at + 0.5) * px : 0; return { kind: k.key, name: k.short, at, p: { x: p.x + d.x * off, y: p.y + d.y * off } }; });
}
/** Is an enemy of this side marked by TAG in that hex? (`side`: the attacker's disposition.) */
export function litAt(scene, p, side = 0) {
  const key = currentTurnKey(), px = sceneHexPixels(scene);
  return !!key && [...(scene?.tokens ?? [])].some(d => { const c = d.actor && taggedThisTurn(d.actor, key) && !(side && Math.sign(num(d.disposition)) === Math.sign(side)) ? tokenCenter(d) : null; return !!c && Math.hypot(c.x - p.x, c.y - p.y) <= px * 0.6; });
}
export const GUIDED = { label: 'Laser-guided, marked by TAG', value: -2 };

/** Where these bombs ({ label, tn, total, success, kind, p (or that of all) }) come down, and what they do there. Returns the buildings that collapse. */
export async function scatterBombs(scene, p, head, results, { rolls, notes, frags, skip = '', way = null, dive = false }) {
  const px = sceneHexPixels(scene), d = along(head), falls = [], { blast } = await import("./tw-artillery.mjs");
  const row = results.some(r => r.p);
  if (!dive && !row) way ??= await missWay(results, { rolls, notes });
  for (const r of results) {
    // From a dive each goes its own way; from a level run they fall short or long.
    let to = d, where = '';
    if (dive && !r.success) { const x = await rolled("1d6"); rolls.push(x); to = along(x.total - 1); where = `off to the ${['north', 'northeast', 'southeast', 'south', 'southwest', 'northwest'][x.total - 1]}`; }
    // (in a row each has its own way to miss)
    if (row && !dive && !r.success) { const x = await rolled("1d6"); rolls.push(x); way = x.total <= 3 ? -1 : 1; }
    const from = r.p ?? p, off = r.success ? 0 : (r.tn - r.total) * (dive ? 1 : way), q = { x: from.x + to.x * off * px, y: from.y + to.y * off * px };
    if (off) notes.push(onMap(q, scene) ? `${r.label} lands ${Math.abs(off)} hex${Math.abs(off) === 1 ? '' : 'es'} ${where || (off < 0 ? 'short' : 'long')}.` : `${r.label} misses the map.`);
    if (!onMap(q, scene)) continue;
    falls.push(...(await blast(scene, q, r.kind === 'cluster' ? { damage: 5, falloff: 0, radius: 1 } : { damage: 10, falloff: 10, radius: 0 }, { rolls, notes, frags, skip })).collapses);
  }
  return falls;
}

/** Bombs on a hex, or on a row of them: an attack roll for each; a miss falls short or long along its way by its margin of failure. */
async function dropBombs(actor, scene, head, p, bombs, dive = false, hexes = 1) {
  const gone = takeBombs(bombsHeld(actor.system), typeof bombs === 'object' ? bombs : Math.max(1, num(bombs)), dive ? Infinity : hexes > 1 ? 2 * hexes : MOST_BOMBS), list = loadOut(gone, p, head, hexes, sceneHexPixels(scene)), n = list.length, heat = heatToHitMod(actor), key = currentTurnKey();
  if (!n) return null;
  const mods = [skillMod(actor, 'gunnery'), ...crewConditionMods(actor), ...airToGroundMods(actor, dive ? 'dive' : 'bomb'), ...aeroAttackMods(actor, null), ...(heat ? [{ label: 'Heat', value: heat }] : [])].filter(m => m.value || m.key === 'gunnery'), side = num(groundToken(actor)?.disposition);
  await settleToken(actor, runLine(scene, head, p));
  beginRecording();
  const rolls = [], notes = [], frags = [], results = [], { collapseBuilding } = await import("./tw-buildings.mjs"), falls = [];
  for (const [i, b] of list.entries()) {
    const own = b.kind === 'laser' && litAt(scene, b.p, side) ? [...mods, GUIDED] : mods, tn = sum(own), r = await rolled("2d6"), what = [b.kind === 'he' ? '' : b.name, hexes > 1 ? `hex ${b.at + 1}` : ''].filter(Boolean).join(', ');
    rolls.push(r);
    results.push({ label: `${n > 1 ? `Bomb ${i + 1}` : 'The bomb'}${what ? ` (${what})` : ''}`, mods: own, tn, total: r.total, dice: r.dice[0]?.results?.map(x => x.result) ?? [], success: r.total >= tn, kind: b.kind, ...(hexes > 1 ? { p: b.p } : {}) });
  }
  const way = dive || hexes > 1 ? 1 : await missWay(results, { rolls, notes });
  if (dive) notes.push(`${actor.name} dives to altitude ${Math.max(1, altitudeOf(actor) - 2)}.`);
  let shots = null;
  if (key) for (const k of BOMB_KINDS) if (gone[k.key]) shots = shotsFlag(shots ? { flags: { 'mech-foundry': { shots } } } : actor, key, k.item, gone[k.key]);
  await writeDoc(actor, { ...(dive ? { 'system.flight.altitude': Math.max(1, altitudeOf(actor) - 2) } : {}), ...bombWrite(actor.system, gone), ...(key ? { 'flags.mech-foundry.shots': shots, 'flags.mech-foundry.aeroTurn': { ...(actor.flags?.['mech-foundry']?.aeroTurn ?? {}), airToGround: true, key } } : {}) });
  falls.push(...await scatterBombs(scene, p, head, results, { rolls, notes, frags, skip: actor.uuid, way, dive }));
  await postCard(actor, `${dive ? 'Dive bombing' : 'Bombing run'} (${bombText(gone)}${hexes > 1 ? ` over ${hexes} hexes` : ''})`, { results, notes, frags, icon: 'fa-bomb' }, rolls);
  for (const c of falls) await collapseBuilding(c.uuid, { cfBefore: c.cfBefore });
  return results.map(r => r.success);
}

/** It lets a target go by: attack runs needn't wait for it. */
export const holdFire = (actor) => { const s = airState(actor), key = currentTurnKey(); return s && key ? writeDoc(actor, { 'flags.mech-foundry.air': { ...s, held: key } }) : null; };
