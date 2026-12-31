/**
 * Infantry inside vehicles (Total Warfare pp. 193, 223-226).
 *
 * - A vehicle has so many tons for troops (`system.troopSpace`); what a platoon or squad takes of it doesn't shrink with its losses.
 * - Getting in takes all of a unit's MP and one of the vehicle's (a ship: two, or one for those who jump or fly), at the end of the vehicle's move. VTOLs
 *   and WiGEs have to be down. Out again in a later Movement Phase, one unit a turn; it can't move or attack that turn. From a VTOL in flight only those
 *   who can jump or fly.
 * - Inside they neither fire nor spot nor are struck, but for a Cargo / Infantry Hit (the weapon's full damage) and, when the vehicle takes damage from a
 *   fall, a skid or a collision, a point on 5-6. Destroyed vehicle: 5-6 on 1D6 they are lost with it; all of them with one that was flying.
 *
 * `system.attached` { uuid, mode: 'inside', key (the turn it got in), from (whom it last left) }. Its token is hidden meanwhile and goes where the vehicle
 * goes; token flag `aboard`: the vehicle. The GM's client sees to the tokens whenever `attached` changes, by an order, by a hit or by Undo.
 */
import { attachment, attachedInfantry, infantryAttackDamage, liveTroopers } from "./tw-infantry.mjs";
import { askForm } from "./form-dialog.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { flies, onMap, stepPoint } from "./tw-displace.mjs";
import { hexAt, hexCost, infantryRide, motiveOf, terrainRegions, tokenCenter } from "./tw-terrain.mjs";
import { loseUnit } from "./tw-ground.mjs";
import { measureHexes, sceneHexPixels } from "./tw-scale.mjs";
import { movedThisTurn, moveRecord } from "./tw-movement.mjs";
import { movementLimit } from "./tw-phase.mjs";
import { postCard } from "./tw-falls.mjs";
import { strandedIn } from "./tw-carry.mjs";
import { tokenFacing } from "./tw-facing.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t), names = (l) => l.map(a => a.name).join(', ');
export const TROOPS = ['infantry', 'battle_armor'], NAVAL = ['naval', 'hydrofoil', 'submarine'];

/* ---------------- Room ---------------- */

/** Tons a full platoon takes, and its troopers (Total Warfare p. 213). */
const PLATOON = { foot: [3, 28], motorized: [6, 28], jump: [4, 21] }, MECHANIZED = { hover: 20, wheeled: 24, tracked: 28 };
/** The tons of space a unit takes: 1 a trooper for battle armor; a smaller platoon its share, in half tons. */
export function tonsOf(unit) {
  const s = unit.system;
  if (unit.type === 'battle_armor') return num(s.squadSize) || (s.troopers ?? []).length || 4;
  if (s.platoonType === 'mechanized') return MECHANIZED[s.mechanizedType] ?? 28;
  const [tons, full] = PLATOON[s.platoonType] ?? PLATOON.foot, n = num(s.troopers?.max) || full;
  return n >= full - 8 && n <= full ? tons : Math.max(0.5, Math.ceil(2 * tons * n / full) / 2);
}
export const insideOf = (carrier) => attachedInfantry(carrier, 'inside');
export const isInside = (unit) => attachment(unit)?.mode === 'inside';
/** { all, used, free } tons. */
export function roomIn(carrier) { const all = num(carrier.system.troopSpace), used = insideOf(carrier).reduce((t, u) => t + tonsOf(u), 0); return { all, used, free: Math.max(0, all - used) }; }
const aloft = (carrier) => flies(carrier) && num(carrier.system.elevation) > 0;
/** MP it costs the vehicle to take a unit in. */
export const loadCost = (carrier, unit) => NAVAL.includes(carrier.system.movementType) && !num(unit.system.movement?.jump) && !num(unit.system.movement?.vtol) ? 2 : 1;

/* ---------------- In and out ---------------- */

const tokenOf = (actor, scene = globalThis.canvas?.scene) => [...(scene?.tokens ?? [])].find(t => t.actor === actor || (t.actor && t.actor.uuid === actor?.uuid)) ?? null;
const inMovement = () => !game.combat?.started || game.user.isGM || game.combat.phaseName === 'Movement';
/** Why a unit can't get in now, or ''. `free`: the tons to reckon with (what is free now, unless somebody gets out first). */
export function boardBlock(unit, carrier, free = roomIn(carrier).free) {
  const s = unit.system, a = tokenOf(unit), b = tokenOf(carrier), key = currentTurnKey(), f = unit.flags?.['mech-foundry'] ?? {};
  if (carrier?.type !== 'ground_vehicle' || unitDestroyed(carrier)) return 'it isn\'t a vehicle that runs';
  if (liveTroopers(unit) <= 0) return 'nobody is left';
  if (attachment(unit)) return isInside(unit) ? 'inside a vehicle already' : 'on another unit';
  if (a && b && Math.sign(num(a.disposition)) !== Math.sign(num(b.disposition))) return 'not on the same side';
  if (s.platoonType === 'beast') return 'animals don\'t fit';
  if (s.platoonType === 'mechanized' && num(carrier.system.tonnage) <= 100) return 'mechanized infantry needs a vehicle of more than 100 tons';
  if (tonsOf(unit) > free + 1e-6) return `needs ${tonsOf(unit)} t`;
  if (aloft(carrier) && !num(s.movement?.vtol)) return `${carrier.name} has to land first`;
  if (!key) return '';
  if (!inMovement()) return 'in the Movement Phase';
  if (a && b && measureHexes(a.object ?? { center: tokenCenter(a), document: a, actor: unit }, b.object ?? { center: tokenCenter(b), document: b, actor: carrier }) > 1) return 'more than a hex away';
  if (f.dismounted?.key === key || f.dropped?.key === key) return 'got out only this turn';
  if (movedThisTurn(unit).mp > 0) return 'has moved this turn: getting in takes all its MP';
  if (f.fired?.key === key && f.fired.list?.length) return 'has attacked this turn';
  const limit = num(movementLimit(carrier)?.limit), spent = movedThisTurn(carrier).mp, first = !insideOf(carrier).some(u => attachment(u).key === key);
  return spent + loadCost(carrier, unit) > limit && !(limit === 0 && first) ? `${carrier.name} has no MP left for it` : '';
}
/** Take units in. */
export async function board(carrier, units) {
  const key = currentTurnKey() || '', done = [];
  beginRecording();
  for (const u of units) {
    const why = boardBlock(u, carrier);
    if (why) { ui.notifications.warn(`${u.name}: ${why}.`); continue; }
    if (key) { const rec = moveRecord(carrier), cost = loadCost(carrier, u), parts = { ...rec.terrainParts }; parts['Taking troops in'] = num(parts['Taking troops in']) + cost; await writeDoc(carrier, { 'flags.mech-foundry.moved': { ...(carrier.flags?.['mech-foundry']?.moved?.key === key ? carrier.flags['mech-foundry'].moved : {}), key, terrain: num(rec.terrain) + cost, terrainParts: Object.entries(parts).map(([label, mp]) => ({ label, mp })) } }); }
    await writeDoc(u, { 'system.attached': { uuid: carrier.uuid, mode: 'inside', key, from: '' } });
    done.push(u);
  }
  if (!done.length) return done;
  const r = roomIn(carrier);
  await postCard(carrier, 'Getting in', { results: [], notes: [`${names(done)} ${done.length === 1 ? 'gets' : 'get'} into ${carrier.name}: ${r.used} of ${r.all} t taken.`], icon: 'fa-person-walking-arrow-right' }, []);
  for (const u of done) await syncAboard(u);
  return done;
}
/** Why a unit can't get out now, or ''. */
export function leaveBlock(unit, carrier) {
  const key = currentTurnKey(), s = unit.system, token = tokenOf(carrier), up = aloft(carrier);
  if (up && !num(s.movement?.jump) && !num(s.movement?.vtol)) return `${carrier.name} is in the air: only those who jump or fly can get out`;
  if (token && !up) { const why = hexCost(motiveOf(unit), hexAt(tokenCenter(token), terrainRegions(token.parent)), infantryRide(unit)).prohibited; if (why) return why; }
  if (!key) return '';
  if (!inMovement()) return 'in the Movement Phase';
  if (attachment(unit)?.key === key) return 'got in only this turn';
  return globalThis.game.actors && leftThisTurn(carrier).length ? `${names(leftThisTurn(carrier))} got out this turn: one unit a turn` : '';
}
const leftThisTurn = (carrier) => { const key = currentTurnKey(), all = [...(globalThis.canvas?.scene?.tokens ?? [])].map(t => t.actor).filter(a => a && TROOPS.includes(a.type)); return key ? all.filter(a => { const d = a.flags?.['mech-foundry']?.dismounted; return d?.key === key && d.from === carrier.uuid; }) : []; };
const outOf = (carrier) => ({ uuid: '', mode: '', key: '', from: carrier.uuid });
/** Let units out. */
export async function leave(carrier, units) {
  const key = currentTurnKey(), done = [], up = aloft(carrier);
  beginRecording();
  for (const u of units) {
    const why = leaveBlock(u, carrier);
    if (why) { ui.notifications.warn(`${u.name}: ${why}.`); continue; }
    // It counts as not having moved; out of a VTOL in flight as a jump.
    await writeDoc(u, { 'system.attached': outOf(carrier), ...(key ? { 'flags.mech-foundry.dismounted': { key, from: carrier.uuid }, ...(up ? { 'flags.mech-foundry.moved': { key, mode: 'jumped', modeSet: true, meters: 0 } } : {}) } : {}) });
    done.push(u);
  }
  if (!done.length) return done;
  await postCard(carrier, 'Getting out', { results: [], notes: [`${names(done)} ${done.length === 1 ? 'gets' : 'get'} out of ${carrier.name}.${key ? ' Neither moves nor attacks this turn.' : ''}`.replace('Neither moves nor attacks', done.length === 1 ? 'It can\'t move or attack' : 'They can\'t move or attack')], icon: 'fa-person-walking-arrow-right' }, []);
  for (const u of done) await syncAboard(u);
  return done;
}

/* ---------------- What happens to them ---------------- */

const leftOf = (u) => { const n = liveTroopers(u); return n > 0 ? `${n} trooper${n === 1 ? '' : 's'} left` : 'nobody is left'; };
/** A Cargo / Infantry Hit: one of the units inside takes the weapon's full damage. */
export async function cargoHit(carrier, damage, rolls) {
  const list = insideOf(carrier);
  if (!list.length) return carrier.system.hasCargo ? 'its cargo is destroyed' : 'nobody is in there';
  const r = list.length > 1 ? await new Roll(`1d${list.length}`).evaluate() : null, u = list[r ? r.total - 1 : 0];
  if (r) rolls.push(r);
  const res = await infantryAttackDamage(u, damage, rolls);
  return `${u.name}, inside, takes ${damage}: ${num(res?.remaining) > 0 ? `${res.remaining} trooper${res.remaining === 1 ? '' : 's'} left` : 'nobody is left'}`;
}
/** The vehicle falls, skids into something or is rammed: 1 point to each unit inside on 5-6. Lines for the card. */
export async function shakeInside(carrier, rolls) {
  const out = [];
  for (const u of insideOf(carrier)) {
    const r = await new Roll("1d6").evaluate();
    rolls.push(r);
    if (r.total < 5) { out.push(`${u.name}, inside, comes to no harm (rolled ${r.total})`); continue; }
    await infantryAttackDamage(u, 1, rolls);
    out.push(`${u.name}, inside, is thrown about (rolled ${r.total}): 1 damage, ${leftOf(u)}`);
  }
  return out;
}
/** Who gets out of a vehicle that is destroyed. Lines for the card. */
export async function insideLost(carrier, rolls) {
  const out = [], up = aloft(carrier), motive = carrier.system.movementType, sub = motive === 'submarine', ship = NAVAL.includes(motive);
  for (const u of insideOf(carrier)) {
    const m = u.system.movement ?? {}, need = up ? 0 : !ship ? 4 : num(m.umu) ? sub ? 1 : 3 : sub ? 0 : num(m.vtol) ? 2 : num(m.jump) ? 1 : 0, r = need ? await new Roll("1d6").evaluate() : null, trap = r && r.total <= need ? strandedIn(carrier, u) : '';
    if (r) rolls.push(r);
    const lost = !r || r.total > need || !!trap;
    if (lost) await loseUnit(u);
    out.push(lost ? `${u.name}, inside, is lost with it${trap ? `: ${trap}` : r ? ` (rolled ${r.total}, ${need} or less gets out)` : up ? ': it was in the air' : ''}` : `${u.name} gets out of the wreck (rolled ${r.total}); it moves and fires normally next turn`);
    await writeDoc(u, { 'system.attached': outOf(carrier), ...(currentTurnKey() && !lost ? { 'flags.mech-foundry.dismounted': { key: currentTurnKey(), from: '' } } : {}) });
  }
  return out;
}

/* ---------------- Tokens ---------------- */

const HERE = { mfSystem: true, mfDisplaced: true, animate: false };
/** A free place beside the vehicle, behind it first; the middle of its own hex when there is none. */
function beside(token, unit, size) {
  const scene = token.parent, px = sceneHexPixels(scene), grid = num(scene.grid?.size) || 100, c = tokenCenter(token), away = Math.max(0.6 * px, Math.min(px, ((num(token.width) || 1) + size) / 2 * grid)), back = tokenFacing(token) * 60 + 180, regions = terrainRegions(scene);
  const others = [...scene.tokens].filter(t => t !== token && t.actor !== unit && !t.hidden).map(t => tokenCenter(t));
  for (const far of [away, 2 * away]) for (const o of [0, 60, -60, 120, -120, 180]) {
    const p = stepPoint(c, back + o, far, 1);
    if (onMap(p, scene) && !others.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 0.6 * px) && !hexCost(motiveOf(unit), hexAt(p, regions), infantryRide(unit)).prohibited) return p;
  }
  return c;
}
/** Hide or show a unit's token as it is inside a vehicle or not (GM), one after the other for each unit. */
const queue = new Map();
export function syncAboard(unit) {
  if (!game.users?.activeGM?.isSelf || !TROOPS.includes(unit?.type)) return Promise.resolve();
  const next = (queue.get(unit.uuid) ?? Promise.resolve()).then(() => settle(unit)).catch(e => console.error('Mech Foundry | troops aboard', e));
  queue.set(unit.uuid, next);
  return next.finally(() => { if (queue.get(unit.uuid) === next) queue.delete(unit.uuid); });
}
async function settle(unit) {
  const at = attachment(unit), inside = at?.mode === 'inside', from = inside ? at.uuid : unit.system.attached?.from;
  const mine = [...(game.scenes ?? [])].flatMap(s => [...(s.tokens ?? [])]).concat([...(globalThis.canvas?.scene?.tokens ?? [])]).filter((t, i, l) => t.actor?.uuid === unit.uuid && l.indexOf(t) === i);
  let shown = false;
  for (const t of mine) {
    const was = t.flags?.['mech-foundry']?.aboard;
    if (inside && was !== at.uuid) { const c = await placeOf(at.uuid, t.parent), half = tokenCenter(t, { x: 0, y: 0 }); await t.update({ hidden: true, 'flags.mech-foundry.aboard': at.uuid, ...(c ? { x: Math.round(c.x - half.x), y: Math.round(c.y - half.y) } : {}) }, HERE); }
    else if (!inside && was) {
      const carrier = await fromUuid(was), token = tokenOf(carrier, t.parent), p = token ? beside(token, unit, num(t.width) || 1) : null, half = tokenCenter(t, { x: 0, y: 0 }), high = carrier && aloft(carrier) && num(unit.system.movement?.vtol) > 0;
      await t.update({ hidden: false, 'flags.mech-foundry.aboard': '', elevation: high ? num(token?.elevation) : 0, ...(p ? { x: Math.round(p.x - half.x), y: Math.round(p.y - half.y) } : {}) }, HERE);
      shown = true;
    } else if (!inside) shown = true;
  }
  // It got in before anybody was on the map: it comes out onto it.
  const carrier = !inside && from ? await fromUuid(from) : null, token = carrier ? tokenOf(carrier) : null;
  if (shown || !token || unitDestroyed(unit) || !globalThis.canvas?.ready) return;
  const w = num(unit.prototypeToken?.width) || 1, h = num(unit.prototypeToken?.height) || 1, grid = num(token.parent.grid?.size) || 100, p = beside(token, unit, w), { placeTokens } = await import("../apps/deploy.mjs");
  await placeTokens(token.parent, [{ actor: unit, unit: '' }], { side: num(token.disposition), fight: !!game.combat, spots: [{ x: Math.round(p.x - w * grid / 2), y: Math.round(p.y - h * grid / 2) }], quiet: true });
}
const placeOf = async (uuid, scene) => { const t = tokenOf(await fromUuid(uuid), scene); return t ? tokenCenter(t) : null; };

export function registerAboard() {
  const waiting = new Map(), later = (key, ms, fn) => { clearTimeout(waiting.get(key)); waiting.set(key, setTimeout(() => { waiting.delete(key); Promise.resolve(fn()).catch(e => console.error('Mech Foundry | troops aboard', e)); }, ms)); };
  const changed = (actor, changes) => {
    if (!game.users.activeGM?.isSelf || !actor) return;
    if (TROOPS.includes(actor.type) && changes?.system?.attached) return later(actor.uuid, 60, () => syncAboard(actor));
    // Destroyed some other way than by a shot (fire, water, the GM): those inside are still in there.
    const st = actor.system?.structure, wreck = actor.type === 'ground_vehicle' && changes?.system?.structure && num(st?.max) > 0 && num(st?.value) <= 0;
    if (wreck && insideOf(actor).length) later(actor.uuid, 900, async () => { if (num(actor.system.structure.value) > 0 || !insideOf(actor).length) return; const rolls = [], list = insideOf(actor), notes = await insideLost(actor, rolls); await postCard(actor, 'Troops inside', { results: [], notes, icon: 'fa-truck-medical' }, rolls); for (const u of list) await syncAboard(u); });
  };
  Hooks.on('updateActor', changed);
  // (a token with data of its own)
  Hooks.on('updateToken', (doc, changes) => { if (changes?.delta?.system) changed(doc.actor, changes.delta); });
  // The vehicle leaves the map (into a DropShip, say): so do they.
  Hooks.on('deleteToken', (doc) => { if (!game.users.activeGM?.isSelf || doc.actor?.type !== 'ground_vehicle') return; const list = [...(doc.parent?.tokens ?? [])].filter(t => t !== doc && t.flags?.['mech-foundry']?.aboard === doc.actor.uuid).map(t => t.id); if (list.length) return doc.parent.deleteEmbeddedDocuments('Token', list); });
}

/* ---------------- The windows ---------------- */

/** The infantry of a vehicle's side that could get in: near it in a battle, anywhere on the map or in its company otherwise. */
function candidates(carrier) {
  const token = tokenOf(carrier), here = [...(globalThis.canvas?.scene?.tokens ?? [])], fight = !!currentTurnKey();
  const near = here.filter(t => t.actor && TROOPS.includes(t.actor.type) && !t.hidden && (!token || Math.sign(num(t.disposition)) === Math.sign(num(token.disposition))) && (!fight || !token || measureHexes(t.object ?? { center: tokenCenter(t), document: t, actor: t.actor }, token.object ?? { center: tokenCenter(token), document: token, actor: carrier }) <= 2)).map(t => t.actor);
  const mates = fight ? [] : [...game.actors].filter(a => a.type === 'company' && (a.system.mtoe ?? []).some(b => (b.units ?? []).some(u => u.actorId === carrier.id))).flatMap(c => (c.system.mtoe ?? []).flatMap(b => b.units ?? [])).map(u => game.actors.get(u.actorId)).filter(a => a && TROOPS.includes(a.type) && !here.some(t => t.actor?.uuid === a.uuid));
  return [...new Set([...near, ...mates])].filter(a => !attachment(a) && liveTroopers(a) > 0 && a.isOwner);
}
/** Who gets in and out of a vehicle. */
export async function askTroops(carrier) {
  const inside = insideOf(carrier), near = candidates(carrier), room = roomIn(carrier);
  if (!room.all && !inside.length) return void ui.notifications.warn(`${carrier.name} has no room for troops: enter the tons on its Details tab.`);
  if (!inside.length && !near.length) return void ui.notifications.info(`Nobody is in ${carrier.name}, and no infantry of its side is close enough to get in.`);
  const row = (name, u, why, note) => `<label class="row"><input type="checkbox" name="${name}" ${why ? 'disabled' : ''} /><span><b>${esc(u.name)}</b> <small>${esc(why || note)}</small></span></label>`;
  const opens = inside.filter(u => !leaveBlock(u, carrier)).reduce((t, u) => t + tonsOf(u), 0);
  const r = await askForm({ title: `${carrier.name}: troops`, label: 'Do it', icon: 'fa-solid fa-person-walking-arrow-right', content: `<div class="mf-recover mf-deploy"><p>Room for ${room.all} t, <b class="left">${room.free} t</b> free.</p>
      ${inside.length ? `<h4>Inside: let out</h4>${inside.map((u, i) => row(`o_${i}`, u, leaveBlock(u, carrier), `${liveTroopers(u)} troopers, ${tonsOf(u)} t`)).join('')}` : ''}
      ${near.length ? `<h4>Close by: take in</h4>${near.map((u, i) => row(`i_${i}`, u, boardBlock(u, carrier, room.free + opens), `${liveTroopers(u)} troopers, ${tonsOf(u)} t${tonsOf(u) > room.free ? ': only if somebody gets out' : ''}`)).join('')}` : ''}
      ${currentTurnKey() ? '<p class="tw-hint">When the vehicle has moved: 1 MP for each unit it takes in. One unit a turn can get out, and can\'t move or attack in that turn.</p>' : ''}</div>`,
    wire: (root) => { const form = root.querySelector('form') ?? root, el = root.querySelector('.left'); form.addEventListener('change', () => { const f = form.elements, free = room.free + inside.reduce((t, u, i) => t + (f[`o_${i}`]?.checked ? tonsOf(u) : 0), 0) - near.reduce((t, u, i) => t + (f[`i_${i}`]?.checked ? tonsOf(u) : 0), 0); if (el) el.textContent = `${free} t`; }); },
    read: (f) => ({ out: inside.filter((_u, i) => f[`o_${i}`]?.checked), in: near.filter((_u, i) => f[`i_${i}`]?.checked) }) });
  if (!r) return null;
  if (r.out.length) await leave(carrier, r.out);
  if (r.in.length) await board(carrier, r.in);
  return r;
}
/** Vehicles a unit could get into: [{ carrier, why }], the possible ones first. */
export function rides(unit) {
  const me = tokenOf(unit), fight = !!currentTurnKey();
  return [...(globalThis.canvas?.scene?.tokens ?? [])].filter(t => t.actor?.type === 'ground_vehicle' && num(t.actor.system.troopSpace) > 0 && !unitDestroyed(t.actor) && (!me || Math.sign(num(t.disposition)) === Math.sign(num(me.disposition)))).map(t => ({ carrier: t.actor, why: boardBlock(unit, t.actor), far: me ? Math.hypot(tokenCenter(t).x - tokenCenter(me).x, tokenCenter(t).y - tokenCenter(me).y) : 0 }))
    .filter(x => !fight || !me || x.far <= 3 * sceneHexPixels(me.parent)).sort((a, b) => !!a.why - !!b.why || a.far - b.far);
}
/** Get into a vehicle: the only one there is, or ask. */
export async function askRide(unit) {
  const list = rides(unit), can = list.filter(x => !x.why);
  if (!can.length) return void ui.notifications.warn(list.length ? `${list[0].carrier.name}: ${list[0].why}.` : 'No vehicle of its side with room for troops is close by.');
  if (can.length === 1) return board(can[0].carrier, [unit]);
  const r = await askForm({ title: `${unit.name}: get in`, label: 'Get in', icon: 'fa-solid fa-person-walking-arrow-right', content: `<div class="tw-attack-dialog"><div class="form-group"><label>Vehicle</label><select name="to">${can.map((x, i) => `<option value="${i}">${esc(x.carrier.name)} (${roomIn(x.carrier).free} t free)</option>`).join('')}</select></div></div>`, read: (f) => ({ to: num(f.to.value) }) });
  return r ? board(can[r.to].carrier, [unit]) : null;
}
/** Get out of the vehicle it is in. */
export async function getOut(unit) { const at = attachment(unit), carrier = at?.mode === 'inside' ? await fromUuid(at.uuid) : null; if (carrier) return leave(carrier, [unit]); return isInside(unit) ? writeDoc(unit, { 'system.attached': { uuid: '', mode: '', key: '', from: '' } }) : null; }
/** For a vehicle's sheet: { list: [{ uuid, name, troopers, tons }], all, used }, or null. */
export function troopsContext(carrier) { const r = roomIn(carrier), list = insideOf(carrier).map(u => ({ uuid: u.uuid, name: u.name, troopers: liveTroopers(u), tons: tonsOf(u) })); return r.all || list.length ? { ...r, list } : null; }
