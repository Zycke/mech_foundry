/**
 * A ground battle that is worked out round by round instead of played on a map (house rules for the maneuvers; the fire is Total Warfare and the core rulebook).
 *
 * - The field has three sectors side by side, each 30 hexes long with a terrain of its own. A unit (`entry`: a lance, a platoon, "12 Vedettes") stands somewhere along a sector
 *   (`at`: hexes from its middle, the friendly side towards minus) and has an order; every round is a turn of 10 seconds.
 * - Everybody moves at once, as their order says and their legs allow, then everybody fires, at the nearest enemy or the one they were told to go for. How far they went, how
 *   far apart they are and the terrain make the same modifiers as on the battle map. From the next sector they are at least 15 hexes away.
 * - Detailed: weapon by weapon on copies of the sheets (ground-sheets.mjs). Simple: damage groups and Destroy Checks (ground-simple.mjs).
 * - It is kept in the flag `ground` of an encounter, which needs no scene and no tokens; units of a company are its own actors, and what happens to them is on their sheets
 *   after every round. The GM's client does all of it; players send in and order the units they command through it.
 */
import { chance, newSeed, rolled, seeded, withDice } from "./dice.mjs";
import { GROUND, QUALITY, TROOPS, aftermath, awake, begin, bestRange, canFire, crippled, dead, getUp, harm, health, kick, marksOf, moved, packed, paceOf, ready, spent, standInSheet, volley, writeBack } from "./ground-sheets.mjs";
import { check, throwAt } from "./ground-simple.mjs";
import { airLosses, airRound, attackGround, flakRound, missions, overhead, withAir } from "./ground-air.mjs";
import { DEPTHS, FALL, altitudeAt, broadside, comeDown, dropWhy, fireFromOrbit, bayNames, impact, salvoText, shipsAbove, smash } from "./ground-space.mjs";
import { aboardUnits } from "./ground-places.mjs";
import { airState } from "./tw-air.mjs";
import { hurtOne } from "./ground-air.mjs";
import { writeDoc } from "./gm-relay.mjs";
import { flakFrom } from "./tw-wings.mjs";
import { fiveGroups, postCard } from "./tw-falls.mjs";
import { battleFile } from "./battle-file.mjs";
import { commands } from "./command.mjs";
import { stateOf } from "./casualties.mjs";
import { blockTree } from "./locations.mjs";
import { beginRecording, endRecording, registerRelayHandler, relayAsk } from "./gm-relay.mjs";
import { currentTurnKey, inTurnOf } from "./tw-turn.mjs";
import { spaceTurn } from "./tw-layers.mjs";
import { newSpent, shootOnce, spentLines } from "./tw-supplies.mjs";
import { gunneryFor } from "./tw-combat.mjs";

const num = (v) => Number(v) || 0, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sum = (l) => l.reduce((t, v) => t + num(v), 0);
const uuidOf = (u) => globalThis.fromUuidSync?.(u) ?? null;

export const SECTORS = { left: 'Left', center: 'Center', right: 'Right' };
const ROW = Object.keys(SECTORS), WIDTH = 15;
/** Half the length of the field, in hexes. */
export const EDGE = 15;
/** `pace`: how much of its movement a unit makes there; `sight`: how far it sees; `cover`: for whoever stands; `any`: for everybody. */
export const TERRAIN = {
  open: { label: 'Open', pace: 1, sight: 99, tip: 'Nothing in the way, and nothing to hide behind' },
  hills: { label: 'Hills', pace: 0.75, sight: 20, still: { partialCover: true }, tip: 'Three quarters of their movement. Cover for those who hold; they see 20 hexes far' },
  woods: { label: 'Woods', pace: 0.6, sight: 12, any: { targetWoods: 'light' }, between: 5, tip: 'Slow. Everybody is harder to hit, more so from further off; they see 12 hexes far' },
  city: { label: 'City', pace: 0.75, sight: 9, still: { partialCover: true }, shelter: 2, tip: 'They see 9 hexes far. Cover for those who hold, and infantry in the buildings is 2 harder to hit' },
  rough: { label: 'Rough', pace: 0.5, sight: 99, tip: 'Half their movement' }
};
export const ORDERS = {
  advance: ['Advance', 'Closes to where its guns do the most, and fights on the move'],
  assault: ['Assault', 'Runs right up to the enemy; \'Mechs kick what is next to them'],
  flank: ['Flank', 'Runs around the enemy, for shots at its sides and rear: the faster the better'],
  hold: ['Hold', 'Stands and fires: best shots, cover where there is some, easy to hit'],
  support: ['Support fire', 'Stays at long range. Long-range missiles fire over others at what those see'],
  fallback: ['Fall back', 'Gives ground step by step, firing'],
  reserve: ['Reserve', 'Waits behind the lines; not fired at unless the enemy gets close'],
  withdraw: ['Withdraw', 'Runs for its own edge without firing, and leaves the field there']
};
export const RETREAT = { ask: 'Retreat: the GM decides', auto: 'Retreat: by the dice', never: 'Nobody retreats' };
const STILL = ['hold', 'support', 'reserve'], CLOSE = { advance: null, assault: 1, flank: 3 };

/* ---------------- The battle ---------------- */

/** The encounter with a ground battle: the one being viewed, or any other. */
export function groundCombat() { const on = (c) => !!c?.flags?.['mech-foundry']?.ground?.on; return on(globalThis.game?.combat) ? game.combat : [...(globalThis.game?.combats ?? [])].find(on) ?? null; }
/** Its data: { on, round, detail, retreat, gap, terrain: { left, center, right }, units: { id: … }, roll (how the actors in it were), log: [{ from, to, seed, notes, lost }] (the latest first) }, or null. */
export const groundBattle = (combat = groundCombat()) => { const g = combat?.flags?.['mech-foundry']?.ground; return g?.on ? { ...g, round: num(g.round), gap: num(g.gap) || 20, terrain: { left: 'open', center: 'open', right: 'open', ...(g.terrain ?? {}) }, units: g.units ?? {} } : null; };
const save = (data, combat = groundCombat()) => combat.update(Object.fromEntries(Object.entries(data).map(([k, v]) => [`flags.mech-foundry.ground.${k}`, v])));
/** Start one (GM): in the encounter there is, or in one made for it. */
export async function startGround({ detail = true } = {}) {
  if (!game.user.isGM) return null;
  if (groundCombat()) return groundCombat();
  const was = game.combat, combat = was ?? await Combat.implementation.create({ scene: null, active: true });
  await combat.update({ 'flags.mech-foundry.ground': { on: true, made: !was, round: 0, detail, retreat: 'ask', gap: 20, terrain: { left: 'open', center: 'open', right: 'open' }, units: {}, roll: [], log: [] } });
  return combat;
}
/** Change how it is fought (GM): detail, retreat, gap, terrain. */
export async function setGround(data) {
  const b = groundBattle();
  if (!game.user.isGM || !b) return;
  await save(data);
  // Before the first round the lines stand as far apart as was said.
  if ('gap' in data && !b.round) for (const id of Object.keys(b.units).filter(x => b.units[x] && !b.units[x].falls)) await save({ [`units.${id}.at`]: startAt(b.units[id].side, { ...b, ...data }) });
}

/* ---------------- Units ---------------- */

const dirOf = (side) => side < 0 ? -1 : 1;
/** Where somebody who drops comes down. */
const depthAt = (side, depth) => dirOf(side) * (DEPTHS[depth] ?? DEPTHS.middle)[1];
const startAt = (side, b) => -dirOf(side) * (b.round ? EDGE : Math.min(EDGE, Math.round(b.gap / 2)));
/** Why a unit can't fight, or ''. */
export function unfit(actor, b = groundBattle()) {
  if (!actor) return 'gone';
  if (!GROUND.includes(actor.type)) return 'flies or stays at base';
  if (dead(actor)) return 'destroyed';
  if (!awake(actor)) return 'its warrior is out';
  return Object.values(b?.units ?? {}).some(u => u?.members?.includes(actor.uuid) && !u.away?.includes(actor.uuid)) ? 'in the battle already' : '';
}
/** The units of a company's MTOE unit and those under it: [{ box, all, ready }], only those with ground units. */
export function groundUnits(company, boxId = null, b = groundBattle()) {
  const all = company?.system?.mtoe ?? [];
  return (boxId ? blockTree(all, boxId) : all).map(box => { const list = (box.units ?? []).map(u => game.actors.get(u.actorId)).filter(a => a && GROUND.includes(a.type)); return { box, all: list, ready: list.filter(a => !unfit(a, b)) }; }).filter(x => x.all.length);
}
export const nameOf = (box, company) => box.callsign && box.name ? `${box.name} “${box.callsign}”` : box.callsign || box.name || company.name;

/** How those were who join, for the casualties afterwards. */
const roll = (b, actors) => { const had = b.roll ?? [], known = new Set(had.map(r => r[0])); return { roll: [...had, ...actors.filter(a => !known.has(a.uuid)).map(a => [a.uuid, stateOf(a)])] }; };
/** Send in a company's MTOE unit, each of its lances and platoons as a unit of its own; with a `depth` (DEPTHS) they are dropped, `falls` rounds up; `from`: out of a landed ship (her entry); `alone`: without the units under it. A player's request goes through the GM's client. Returns how many. */
export async function joinCompany(company, boxId, { side = 1, sector = 'center', order = 'advance', depth = '', falls = FALL.air, from = null, alone = false } = {}) {
  if (!game.user.isGM) { const r = await relayAsk('groundJoin', { company: company.id, box: boxId, sector, from: from?.id ?? '' }); if (!r.ok) ui.notifications.warn(r.error ?? 'The GM\'s client didn\'t take it.'); return r.ok ? 1 : 0; }
  const b = groundBattle(), list = groundUnits(company, boxId, b).filter(x => !alone || x.box.id === boxId), units = {}, stay = [], fresh = [];
  if (!b) return 0;
  for (const { box, all, ready: fit } of list) {
    const up = depth ? fit.filter(a => !dropWhy(a, falls > FALL.air)) : fit;
    stay.push(...all.filter(a => !up.includes(a)).map(a => `${a.name} (${unfit(a, b) || dropWhy(a, falls > FALL.air)})`));
    fresh.push(...up);
    if (up.length) units[foundry.utils.randomID()] = { name: nameOf(box, company), side, sector: from?.sector ?? sector, at: depth ? depthAt(side, depth) : from ? from.at : startAt(side, b), ...(depth ? { falls } : {}), order, target: '', fire: '', focus: false, company: company.id, box: box.id, members: up.map(a => a.uuid), states: {}, away: [], count: up.length, joined: b.round };
  }
  if (stay.length) ui.notifications.warn(`Staying behind: ${stay.join(', ')}.`);
  if (Object.keys(units).length) await save({ ...roll(b, fresh), ...Object.fromEntries(Object.entries(units).map(([id, u]) => [`units.${id}`, u])) });
  return Object.keys(units).length;
}
/** Units that only exist as a number (GM): `count` like this actor. */
export async function joinNumbers(actor, { count = 4, side = -1, sector = 'center', order = 'advance', quality = 'regular', name = '', depth = '' } = {}) {
  const b = groundBattle();
  if (!game.user.isGM || !b || !GROUND.includes(actor?.type)) return 0;
  const n = clamp(Math.trunc(num(count)) || 1, 1, 48);
  if (depth && dropWhy(actor, false)) { ui.notifications.warn(`${actor.name}: ${dropWhy(actor, false)}.`); return 0; }
  await save({ [`units.${foundry.utils.randomID()}`]: { name: name || `${actor.name} ×${n}`, side, sector, at: depth ? depthAt(side, depth) : startAt(side, b), ...(depth ? { falls: FALL.air } : {}), order, target: '', fire: '', focus: false, uuid: actor.uuid, count: n, quality, states: Array(n).fill(null), wrecks: [], away: 0, joined: b.round } });
  return 1;
}
/** Single actors, as a unit of their own (GM). */
export async function joinActors(actors, { side = 1, sector = 'center', order = 'advance', name = '' } = {}) {
  const b = groundBattle(), list = actors.filter(a => !unfit(a, b));
  if (!game.user.isGM || !b || !list.length) return 0;
  await save({ ...roll(b, list), [`units.${foundry.utils.randomID()}`]: { name: name || (list.length === 1 ? list[0].name : `${list[0].name} and ${list.length - 1} more`), side, sector, at: startAt(side, b), order, target: '', fire: '', focus: false, members: list.map(a => a.uuid), states: {}, away: [], count: list.length, joined: b.round } });
  return 1;
}

/**
 * Everybody in the battle, ready to look at or to fight with: [{ id, name, side, dir, sector, to, at, order, target, fire, focus, list: [{ actor, name, state }] (those left),
 * lost, gone (how many left), type (the actor stand-ins are one of), … }].
 */
export function entries(b = groundBattle()) { return Object.entries(b?.units ?? {}).filter(([, u]) => u).map(([id, u]) => entryOf(id, u)); }
function entryOf(id, u) {
  const type = u.uuid ? uuidOf(u.uuid) : null, base = { ...u, id, side: num(u.side), dir: dirOf(u.side), at: num(u.at), type, real: !u.uuid, tested: num(u.tested), advice: u.advice ?? '', wrecks: [...(u.wrecks ?? [])] };
  if (u.uuid) { const list = type ? (u.states ?? []).map((state, i) => ({ actor: null, name: `${type.name} ${i + 1}`, state, stunned: !!state?.stun })) : []; return { ...base, list, gone: num(u.away), lost: Math.max(0, num(u.count) - list.length - num(u.away)), names: [] }; }
  const all = (u.members ?? []).map(uuidOf).filter(Boolean), away = u.away ?? [], list = all.filter(a => !away.includes(a.uuid) && !dead(a)).map(a => ({ actor: a, name: a.name, state: u.states?.[a.id] ?? null, stunned: !!u.states?.[a.id]?.stun }));
  return { ...base, list, gone: away.length, lost: all.filter(a => !away.includes(a.uuid) && dead(a)).length, names: all };
}
export const fighting = (e) => e.list.length > 0;
/** Those on the ground. */
const there = (l) => l.filter(e => fighting(e) && !e.falls);
const foes = (a, b) => (a.side < 0) !== (b.side < 0);

/** May this user order it about: the GM all, a player what they command, or own altogether. */
export function mayOrder(e, user = game.user) {
  if (user?.isGM) return true;
  if (!e?.real) return false;
  if (e.company && commands(user, game.actors.get(e.company), e.box)) return true;
  const all = (e.members ?? []).map(uuidOf).filter(Boolean);
  return all.length > 0 && all.every(a => user === game.user ? a.isOwner : a.testUserPermission?.(user, 'OWNER'));
}
/** Why its order can't be followed, or ''. */
const clean = (o, b) => {
  const out = {};
  if (o.order in ORDERS) out.order = o.order;
  if (o.to in SECTORS) out.to = o.to;
  if (typeof o.target === 'string' && (!o.target || b.units[o.target])) out.target = o.target;
  if (['', 'all'].includes(o.fire)) out.fire = o.fire;
  if (typeof o.focus === 'boolean') out.focus = o.focus;
  if (typeof o.aa === 'boolean') out.aa = o.aa;
  return out;
};
/** Orders for a unit: { order, to (a sector), target, fire, focus, aa (fire at aircraft) }. */
export async function orderUnit(id, orders) {
  const b = groundBattle(), u = b?.units[id], data = b ? clean(orders, b) : {};
  if (u?.ship) { delete data.to; if (data.order && !['hold', 'withdraw'].includes(data.order)) delete data.order; }
  if (!u || !Object.keys(data).length) return false;
  if (!game.user.isGM) { const r = await relayAsk('groundOrder', { id, orders: data }); if (!r.ok) ui.notifications.warn(r.error ?? 'The GM\'s client didn\'t take it.'); return r.ok; }
  // Before the first round it simply stands there.
  if (u.falls) delete data.to;
  if (!Object.keys(data).length) return false;
  if ('to' in data && !b.round) { data.sector = data.to; data.to = ''; } else if (data.to === u.sector) data.to = '';
  if ('to' in data) data.path = 0;
  await save(Object.fromEntries(Object.entries({ ...data, ...(data.order ? { advice: '' } : {}) }).map(([k, v]) => [`units.${id}.${k}`, v])));
  return true;
}
/** Take a unit out: before it has fought, or by the GM, at once; else it is ordered to withdraw. `lame`: only its crippled. */
export async function leaveBattle(id, { lame = false } = {}) {
  const b = groundBattle(), e = entries(b).find(x => x.id === id), combat = groundCombat();
  if (!e || !mayOrder(e)) return false;
  if (!game.user.isGM) { const r = await relayAsk('groundLeave', { id, lame }); if (!r.ok) ui.notifications.warn(r.error ?? 'The GM\'s client didn\'t take it.'); return r.ok; }
  if (lame) { const going = cripples(e); if (!going.length) return false; await save({ [`units.${id}`]: record(e, b.units[id], going) }); return true; }
  await save({ [`units.${id}`]: null }, combat);
  return true;
}
const userOf = (id) => { const u = game.users.get(id); if (!u) throw new Error('Who?'); return u; };
registerRelayHandler('groundJoin', async (p, userId) => {
  const user = userOf(userId), company = game.actors.get(p.company), b = groundBattle(), box = (company?.system?.mtoe ?? []).find(x => x.id === p.box);
  if (!b || company?.type !== 'company' || !box || !(commands(user, company, p.box) || groundUnits(company, p.box).flatMap(x => x.all).every(a => a.testUserPermission?.(user, 'OWNER')))) throw new Error('You don\'t command that unit.');
  const list = groundUnits(company, p.box);
  if (!list.some(x => x.ready.length)) throw new Error('Nobody in it can fight.');
  const first = list.flatMap(x => x.ready)[0], from = p.from ? entries(b).find(e => e.id === p.from && e.ship && !e.falls && e.list.length && aboardUnits(e.list[0].actor).some(x => x.box.id === p.box)) : null;
  if (p.from && !from) throw new Error('They aren\'t aboard a ship that has landed.');
  return !!await joinCompany(company, p.box, { from, alone: !!from, side: from ? from.side : num(first.prototypeToken?.disposition) < 0 ? -1 : 1, sector: p.sector in SECTORS ? p.sector : 'center' });
});
registerRelayHandler('groundOrder', async (p, userId) => {
  const e = entries().find(x => x.id === p.id);
  if (!e || !mayOrder(e, userOf(userId))) throw new Error('You don\'t command that unit.');
  return orderUnit(e.id, p.orders ?? {});
});
registerRelayHandler('groundLeave', async (p, userId) => {
  const b = groundBattle(), e = entries(b).find(x => x.id === p.id);
  if (!e || !mayOrder(e, userOf(userId))) throw new Error('You don\'t command that unit.');
  if (p.lame) return leaveBattle(e.id, { lame: true });
  return b.round > num(e.joined) ? orderUnit(e.id, { order: 'withdraw' }) : leaveBattle(e.id);
});

/** Its crippled units. */
export const cripples = (e) => e.list.filter(x => crippled(lookAt(x, e)));
/** A unit to look at: its copy in a fight, its actor, or a sheet made for a stand-in. */
export const lookAt = (x, e) => x.copy ?? x.actor ?? (x.seen ??= Object.create(e.type, { system: { value: standInSheet(e.type, x.state, e.quality) }, name: { value: x.name }, flags: { value: {} }, getActiveTokens: { value: () => [] } }));
/** What a unit's part of the flag becomes. `leaving`: those of its list that go. */
function record(e, was, leaving = []) {
  const stay = e.list.filter(x => !leaving.includes(x)), pos = { sector: e.sector, to: e.to ?? '', path: num(e.path), at: e.at, order: e.order, tested: num(e.tested), advice: stay.length ? e.advice ?? '' : '', reach: e.reach ?? '', falls: num(e.falls) };
  if (!e.real) return { ...was, ...pos, states: stay.map(x => packed(x, e.type, e.quality)), away: num(was.away) + leaving.length, wrecks: e.wrecks };
  return { ...was, ...pos, states: { ...(was.states ?? {}), ...Object.fromEntries(e.list.map(x => [x.actor.id, packed(x)])) }, away: [...(was.away ?? []), ...leaving.map(x => x.actor.uuid)] };
}

/* ---------------- Moving ---------------- */

/** How far apart two units are, or Infinity: along the sector, and from one to the next at least 15 hexes. */
export function apart(a, b) {
  const side = Math.abs(ROW.indexOf(a.sector) - ROW.indexOf(b.sector));
  return side > 1 ? Infinity : Math.max(1, Math.round(side ? Math.hypot(WIDTH, a.at - b.at) : Math.abs(a.at - b.at)));
}
/** How far one can see the other. */
const sight = (a, b, t) => Math.min(TERRAIN[t[a.sector]]?.sight ?? 99, TERRAIN[t[b.sector]]?.sight ?? 99);
/** How fast a unit is, together, in this terrain: { walk, run } of its slowest, those aside that make less than half of what the fastest does. */
export function paceTogether(e, terrain) {
  const each = e.list.map(x => paceOf(lookAt(x, e))).filter(p => p.walk > 0), top = Math.max(0, ...each.map(p => p.walk)), all = each.filter(p => p.walk * 2 >= top), k = TERRAIN[terrain[e.sector]]?.pace ?? 1, of = (f) => all.length ? Math.max(1, Math.round(Math.min(...all.map(p => p[f])) * k)) : 0;
  return { walk: of('walk'), run: of('run') };
}

/** How close a unit wants to be: where most of it does the most. */
export const idealRange = (e) => { const l = e.list.map(x => bestRange(lookAt(x, e))).sort((a, b) => a - b); return l[Math.floor((l.length - 1) / 2)] ?? 3; };
/** Where everybody goes this round, by their orders. Changes `at`, `sector`, `went` ({ hexes, mode }); returns what to tell. */
export function maneuver(all, terrain) {
  const told = [], up = there(all), was = new Map(up.map(e => [e, e.at]));
  const plan = up.map(e => {
    const pace = paceTogether(e, terrain), near = up.filter(t => foes(e, t) && t.sector === e.sector).map(t => ({ t, d: Math.abs(was.get(t) - e.at) })).sort((p, q) => p.d - q.d)[0] ?? null;
    return { e, pace, near, order: e.to ? 'shift' : e.order };
  });
  const closing = new Set(plan.filter(p => p.order in CLOSE).map(p => p.e));
  for (const { e, pace, near, order } of plan) {
    if (e.justDown) { e.went = { hexes: 0, mode: 'stationary' }; continue; }
    const go = (d, most) => { const n = clamp(Math.round(d), -most, most); e.at = clamp(was.get(e) + e.dir * n, -EDGE, EDGE); return Math.abs(e.at - was.get(e)); };
    let hexes = 0;
    if (order === 'shift') {
      e.path = num(e.path) + pace.run; hexes = pace.run;
      if (e.path >= WIDTH) { const i = ROW.indexOf(e.sector), j = ROW.indexOf(e.to); e.sector = ROW[i + Math.sign(j - i)]; e.path = 0; if (e.sector === e.to) e.to = ''; told.push(`${e.name} reaches the ${SECTORS[e.sector].toLowerCase()} sector.`); }
    } else if (order in CLOSE) {
      // Both sides come on: each goes half the way.
      const want = CLOSE[order] ?? idealRange(e), gap = near ? near.d - want : Infinity, share = near && closing.has(near.t) ? Math.ceil(gap / 2) : gap, d = near ? go(Math.max(-pace.walk, share), pace.run) : go(EDGE * 2, pace.walk);
      hexes = Math.max(d, order === 'advance' ? pace.walk : pace.run);
    } else if (order === 'support') { const d = near?.d ?? 99; hexes = d < 10 ? go(d - 14, pace.walk) : d > 18 && near ? go(d - 16, pace.walk) : 0; }
    else if (order === 'fallback') hexes = go(-pace.walk, pace.walk);
    else if (order === 'reserve') hexes = go(-EDGE * 2, pace.run);
    else if (order === 'withdraw') { hexes = go(-EDGE * 2, pace.run); if (Math.abs(e.at + e.dir * EDGE) < 0.5 && hexes < pace.run) e.off = true; if (!pace.run) e.off = true; }
    e.went = { hexes, mode: !hexes ? 'stationary' : hexes <= pace.walk ? 'walked' : 'ran' };
  }
  return told;
}

/* ---------------- Fire ---------------- */

const d6 = async (n = 1) => (await rolled(`${n}d6`)).total;
/** What stands between a unit and one that fires at it from there. */
function coverOf(e, x, range, terrain) {
  const t = TERRAIN[terrain[e.sector]] ?? TERRAIN.open, man = TROOPS.includes(x.copy.type), still = STILL.includes(e.order) && !e.went?.hexes, hold = still ? t.still ?? {} : {}, extras = [];
  if (x.copy.type === 'naval_ship') return { extras };
  if (hold.partialCover && !man && x.copy.type !== 'mech') extras.push({ label: 'Cover', value: 1 });
  if (man && t.shelter) extras.push({ label: 'In the buildings', value: t.shelter });
  return { ...(t.any ?? {}), partialCover: !!hold.partialCover && x.copy.type === 'mech', lightWoods: t.between ? Math.min(2, Math.floor(range / t.between)) : 0, inOpen: x.copy.type === 'infantry' && !still && !t.shelter && !t.any, extras };
}
/** Which side of it is fired at: that of somebody who got around it, else mostly its front. */
async function sideShown(a, t) {
  const past = a.dir * (a.at - t.at);
  if (past > 6) return 'rear';
  if (past > 1) return await d6() % 2 ? 'left' : 'right';
  if (a.order === 'flank' && !a.to && a.sector === t.sector && apart(a, t) <= 8) {
    const lead = await d6(2) + a.speed / 2 - await d6(2) - t.speed / 2 - (t.order === 'hold' ? -1 : 0);
    if (lead >= 4) return 'rear';
    if (lead >= 0) return await d6() % 2 ? 'left' : 'right';
  }
  const r = await d6();
  return r === 1 ? 'left' : r === 2 ? 'right' : 'front';
}

/** Whom a unit can fire at, the best first: [{ t, range, lob }]. */
export function targetsOf(e, all, terrain) {
  const up = there(all).filter(t => foes(e, t) && !t.off), seen = (t, r) => r <= sight(e, t, terrain), spotted = (t) => there(all).some(m => m !== e && !foes(m, e) && m.order !== 'reserve' && apart(m, t) <= sight(m, t, terrain) && apart(m, t) <= 20);
  const list = up.map(t => { const range = apart(e, t); return { t, range, lob: range !== Infinity && !seen(t, range) && spotted(t) }; }).filter(x => x.range !== Infinity && (x.lob || seen(x.t, x.range)));
  // Whoever waits behind the lines is only shot at when the enemy is near.
  const open = list.filter(x => x.t.order !== 'reserve' || x.range <= 9);
  return open.sort((p, q) => (q.t.id === e.target) - (p.t.id === e.target) || p.lob - q.lob || p.range - q.range);
}

/** Fire at what is overhead in its sector: the squadrons attacking there, else whoever is coming down. Notes on `over` ([{ run, target, list }]) what hits squadrons; returns how many shots it was. */
async function fireUp(e, list, over, falling, detail) {
  const mine = over.filter(o => (o.run.e.side < 0) !== (e.side < 0) && o.run.t.sector === e.sector), down = mine.length ? [] : falling.filter(t => foes(e, t) && t.sector === e.sector).flatMap(t => t.list.filter(y => !dead(y.copy)).map(y => ({ t, y })));
  let shots = 0;
  if (!mine.length && !down.length) return 0;
  for (const [i, x] of list.entries()) {
    if (!canFire(x)) continue;
    const tally = { shots: 0, hits: 0, damage: 0 }, o = mine[i % mine.length], d = down[i % down.length], far = (t) => t === e ? 0 : Math.abs(e.at - t.at);
    const t = o ? o.target : d.y, view = { range: Math.max(1, o ? 2 * t.altitude + far(o.run.t) : 2 * altitudeAt(d.t.falls) + far(d.t)), side: 'front', lob: false, terrain: { extras: o ? t.thrust ? [{ label: 'Target\'s Thrust', value: t.thrust }] : [] : [{ label: 'Falling', value: 1 }] } };
    if (o) { t.took = 0; flakFrom({ uuid: x.actor?.uuid ?? `${e.id}#${i}`, name: x.name }); }
    try {
      if (e.ship) await broadside(x, [t], () => view, async (m, got, side) => { if (!o) await hurtOne(m, got, { side, detail }); }, tally, { up: true });
      else await (detail ? volley : throwAt)(x, t, view, { all: e.fire === 'all' }, tally);
    } finally { flakFrom(null); }
    if (!tally.shots) continue;
    shots += tally.shots;
    if (o) o.list.push({ name: x.name, damage: tally.damage, groups: fiveGroups(tally.damage), shots: tally.shots });
    else { d.t.flak ??= { shots: 0, hits: 0 }; d.t.flak.shots += tally.shots; d.t.flak.hits += tally.hits; }
  }
  return shots;
}

/** One round. `runs`: the attack runs of the air battle; `strikes`: fire from orbit that lands now. Changes the entries; returns { lines, shots, over (what was fired at the squadrons) }. */
export async function fightGround(all, { terrain, detail = true, spentBy = null, runs = [], strikes = [] }) {
  const lines = [], over = runs.map(run => ({ run, target: overhead(run), list: [] }));
  const inPlay = all.filter(fighting);
  for (const e of inPlay) {
    for (const x of e.list) { ready(x, e.type, e.quality); x.wasOut = !awake(x.copy); }
    e.had = sum(e.list.map(x => health(x.copy).now)); e.justDown = false;
    if (e.ship) { const c = e.list[0].copy; c.flags['mech-foundry'].landed = e.falls ? null : { scene: 'ground' }; c.system.flight = { ...(c.system.flight ?? {}), altitude: e.falls ? altitudeAt(e.falls - 1) : 0, velocity: 0, inAtmosphere: true }; }
    if (!e.falls) continue;
    e.falls -= 1;
    if (e.falls) continue;
    lines.push(...await comeDown(e, terrain, currentTurnKey()));
    for (const x of e.list) if (x.smashed) smash(x.copy);
    e.justDown = true;
  }
  const falling = inPlay.filter(e => e.falls);
  for (const e of there(all)) { e.speed = paceTogether(e, terrain).run; for (const x of e.list) x.down = await getUp(x); }
  lines.push(...maneuver(all, terrain));
  const up = there(all), first = new Map(inPlay.map(e => [e, [...e.list]]));
  for (const e of inPlay) for (const x of e.list) {
    const p = paceOf(x.copy), hexes = e.falls || x.down || !awake(x.copy) || x.copy.system.conditions?.shutdown ? 0 : Math.min(e.went.hexes, p.run);
    moved(x, { hexes, mode: !hexes ? 'stationary' : hexes <= p.walk ? 'walked' : 'ran' });
    begin(x);
  }
  let shots = 0;
  // Troops that were dropped do nothing in the round they land.
  for (const e of up.filter(x => (!x.justDown || x.ship) && (!['reserve', 'withdraw'].includes(x.order) || x.to || x.aa))) {
    if (e.aa) { const n = await fireUp(e, first.get(e), over, falling, detail); if (n) { shots += n; continue; } }
    if (['reserve', 'withdraw'].includes(e.order) && !e.to) continue;
    const marks = targetsOf(e, up, terrain), by = new Map();
    if (!marks.length) continue;
    if (e.ship) {
      const x = first.get(e)[0], { t, range, lob } = marks.find(m => !m.lob) ?? marks[0], alive = first.get(t).filter(y => !dead(y.copy)), tally = { shots: 0, hits: 0, damage: 0 }, side = await sideShown(e, t);
      if (!lob && canFire(x)) await broadside(x, alive, (m) => ({ range, side, terrain: coverOf(t, m, range, terrain) }), (m, got, from) => hurtOne(m, got, { side: from, detail }), tally);
      if (tally.shots) { shots += tally.shots; (t.hitBy ??= []).push(`${e.name} (${tally.hits} of ${tally.shots}, ${range} hex${range === 1 ? '' : 'es'})`); e.reach = `${range} hexes`; }
      continue;
    }
    const start = Math.floor(chance() * 12);
    for (const [i, x] of first.get(e).entries()) {
      if (!canFire(x)) continue;
      for (const { t, range, lob } of marks.slice(0, 3)) {
        const list = first.get(t), alive = list.filter(y => !dead(y.copy)), pick = e.focus ? alive[0] : (alive.length ? alive : list)[(start + i) % Math.max(1, (alive.length ? alive : list).length)];
        if (!pick) continue;
        const tally = by.get(t) ?? { shots: 0, hits: 0, damage: 0, range }, before = tally.shots, view = { range, side: await sideShown(e, t), lob, terrain: coverOf(t, pick, range, terrain) };
        await (detail ? volley : throwAt)(x, pick, view, { all: e.fire === 'all' }, tally);
        if (detail && e.order === 'assault' && range <= 1) await kick(x, pick, view.side, tally);
        if (tally.shots > before || tally.kicks) { by.set(t, tally); break; }
      }
    }
    for (const [t, y] of by) { shots += y.shots; (t.hitBy ??= []).push(`${e.name} (${y.hits} of ${y.shots}${y.kicks ? `, ${y.kicks} kick${y.kicks === 1 ? '' : 's'}` : ''}, ${y.range} hex${y.range === 1 ? '' : 'es'})`); e.reach = `${y.range} hexes`; }
  }
  for (const run of runs) {
    const told = await attackGround(run, { detail, marksIn: (t) => first.get(t) ?? [], coverOf: (t, x) => ({ ...coverOf(t, x, 1, terrain), lightWoods: 0, partialCover: false }), near: (t) => up.find(m => m !== t && (m.side < 0) === (run.e.side < 0) && m.sector === t.sector && apart(m, t) <= 1) ?? null });
    lines.push(...told); shots += told.length;
  }
  const landed = [];
  for (const s of strikes) {
    shots++;
    landed.push(await impact(s, up.filter(e => e.sector === s.sector).map(e => ({ e, list: first.get(e).filter(x => !dead(x.copy)) })), (x, n, e) => { e.burned = true; return hurtOne(x, [n], { area: true, clear: TERRAIN[terrain[e.sector]]?.label === 'Open', detail }); }));
  }
  lines.push(...salvoText(landed));
  for (const e of inPlay) {
    const news = new Map(), list = first.get(e);
    if (e.falls || e.justDown) for (const x of list) x.copy.flags['mech-foundry'].psr = null;
    for (const x of list) {
      const told = detail ? await aftermath(x) : await check(x);
      if (!detail) { x.stun = false; if (x.fired) { shootOnce(x.copy.system.weapons ?? [], (w) => x.fired.has(w.id)); x.fired = null; } }
      x.stunned = !!x.stun;
      if (spentBy) spent(x, e.side, spentBy, detail);
      for (const n of told) news.set(n, [...(news.get(n) ?? []), x]);
    }
    const lost = news.get('destroyed') ?? [], hurt = e.had - sum(list.map(x => Math.max(0, health(x.copy).now))), men = list.every(x => x.copy.type === 'infantry');
    if (e.hitBy || e.flak || news.size || hurt > 0) lines.push(`${e.name}${e.hitBy || e.flak || hurt > 0 ? ` ${[e.hitBy ? `hit by ${e.hitBy.join(', ')}` : '', runs.some(r => r.t === e) ? 'hit from the air' : '', e.burned ? 'hit from orbit' : '', e.flak ? `under fire on the way down (${e.flak.hits} of ${e.flak.shots})` : ''].filter(Boolean).join(' and ') || (e.justDown ? 'in the landing' : 'suffers')}: ${hurt > 0 ? hurt : 'no'} ${men ? `trooper${hurt === 1 ? '' : 's'} lost` : 'damage'}` : ''}${news.size ? `${e.hitBy || e.flak || hurt > 0 ? '; ' : ': '}${[...news].map(([what, who]) => e.real ? `${what}: ${who.map(x => x.name).join(', ')}` : `${who.length} ${what}`).join('; ')}` : ''}.`);
    if (!e.real) e.wrecks.push(...lost.map(x => packed(x, e.type, e.quality)).filter(Boolean));
    (e.fallen ??= []).push(...lost);
    e.list = e.list.filter(x => !lost.includes(x));
    delete e.hitBy; delete e.burned; delete e.flak;
    if (e.off && e.list.length) { e.left = [...(e.left ?? []), ...e.list]; e.list = []; lines.push(e.ship ? `${e.name} lifts off.` : `${e.name} has left the field.`); }
  }
  return { lines, shots, over };
}

/* ---------------- Enough? ---------------- */

const skillOf = (e) => e.real ? sum(e.list.map(x => gunneryFor(x.actor))) / Math.max(1, e.list.length) : QUALITY[e.quality]?.[1] ?? 4;
const gone = (e) => num(e.gone) + (e.left?.length ?? 0);
/** What a unit needs on 2D6 to stay after new losses, or null (house rule, as in the air): from a quarter lost on, 3, 1 more for every tenth, by its Gunnery, and by the odds. */
export function stayNumber(e, all) {
  // (who went home is not lost, be it in this round of several or in one before)
  const n = num(e.count), lost = n - e.list.length - gone(e), own = sum(there(all).filter(x => !foes(x, e)).map(x => x.list.length)), foe = sum(there(all).filter(x => foes(x, e)).map(x => x.list.length));
  if (!e.list.length || lost <= num(e.tested) || lost * 4 < n) return null;
  return 3 + Math.round(lost / n * 10) + Math.round(skillOf(e) - 4) + (foe >= own * 2 ? 1 : own >= foe * 2 ? -1 : 0);
}
async function nerve(all, policy) {
  const told = [];
  if (policy === 'never') return told;
  for (const e of there(all)) {
    const need = stayNumber(e, all), lame = cripples(e);
    if (policy === 'auto' && lame.length) { e.left = [...(e.left ?? []), ...lame]; e.list = e.list.filter(x => !lame.includes(x)); told.push(`${e.name}: ${e.real ? lame.map(x => x.name).join(', ') : lame.length} crippled, on the way home.`); }
    if (need === null || !e.list.length || e.order === 'withdraw') continue;
    e.tested = num(e.count) - e.list.length - gone(e);
    const total = await d6(2);
    if (total >= need) continue;
    const why = `${e.tested} of ${e.count} lost (rolled ${total}, ${need}+ to stay)`;
    if (policy === 'ask') { e.advice = why; told.push(`${e.name}: should withdraw, ${why}. The GM decides.`); }
    else { e.order = 'withdraw'; e.to = ''; told.push(`${e.name}: withdraws with ${why}.`); }
  }
  return told;
}

let lastFight = null;
/** The last fight of this client as a file (battle-file.mjs): how everything stood before it, and its seed. */
export const fightFile = () => lastFight;

/** The ships' orders for the ground are carried out as the round begins. Adds to `all` and to `b`; returns what to tell. */
async function fromAbove(combat, b, all, round) {
  const told = [], add = (id) => { const u = groundBattle(combat).units[id]; b.units[id] = u; all.push(entryOf(id, u)); };
  for (const e of shipsAbove(combat)) {
    const m = e.mission, ship = e.actor, before = new Set(Object.keys(groundBattle(combat).units));
    if (!m || (e.deep && !spaceTurn(round - 1))) continue;
    if (m.type === 'bombard' && e.deep) {
      const aims = all.filter(t => fighting(t) && !t.falls && !t.off && (t.side < 0) !== (e.side < 0)), t = aims.find(x => x.id === m.target) ?? aims.find(x => x.order !== 'reserve') ?? aims[0];
      if (!t) continue;
      const shots = await fireFromOrbit(ship, t, round, e.side);
      b.strikes = [...(b.strikes ?? []), ...shots];
      told.push(shots.length ? `${ship.name} fires from orbit at ${t.name}: ${bayNames(shots.map(x => x.name))}.` : `${ship.name} has nothing that can hit the ground.`);
    } else if (m.type === 'drop') {
      const list = aboardUnits(ship).filter(x => !m.box || x.box.id === m.box);
      let n = 0;
      for (const { company, box } of list) n += await joinCompany(company, box.id, { side: e.side < 0 ? -1 : 1, sector: m.sector, depth: m.depth ?? 'middle', falls: e.deep ? FALL.space : FALL.air, alone: true });
      for (const id of Object.keys(groundBattle(combat).units)) if (!before.has(id)) add(id);
      told.push(n ? `${ship.name} drops ${all.filter(x => !before.has(x.id)).map(x => x.name).join(', ')} over the ${m.sector} sector.` : `Nobody aboard ${ship.name} can be dropped.`);
      await writeDoc(ship, { 'flags.mech-foundry.air': { ...airState(ship), mission: null } });
    } else if (m.type === 'land' && !e.deep) {
      const id = foundry.utils.randomID(), side = e.side < 0 ? -1 : 1;
      await save({ ...roll(groundBattle(combat), [ship]), [`units.${id}`]: { name: ship.name, side, sector: m.sector, at: -dirOf(side) * 11, falls: FALL.air, ship: true, order: 'hold', target: '', fire: '', focus: false, members: [ship.uuid], states: {}, away: [], count: 1, joined: round - 1 } }, combat);
      add(id);
      await writeDoc(ship, { 'flags.mech-foundry.air': { ...airState(ship), combat: '', mission: null } });
      told.push(`${ship.name} comes down to land in the ${m.sector} sector.`);
    }
  }
  return told;
}

/** Fight a round (GM), or up to `rounds` until one side is off the field or somebody has to be asked. Writes it all and posts the card. The same `seed` and the same start give the same fight (dice.mjs). */
export async function resolveGround({ rounds = 1, seed = newSeed() } = {}) {
  const combat = groundCombat(), b = groundBattle(combat);
  if (!game.user.isGM || !b) return null;
  lastFight = battleFile(combat, { rounds, seed });
  b.units = { ...b.units };
  const all = entries(b), notes = [], tally = newSpent(), both = () => all.some(e => fighting(e) && e.side < 0) && all.some(e => fighting(e) && e.side >= 0);
  if (!all.some(fighting) && !shipsAbove(combat).some(e => e.mission)) { ui.notifications.info('Nobody is on the field.'); return null; }
  const lostBefore = airLosses(combat);
  let n = 0, quiet = 0, asked = false;
  const lame = new Set(there(all).flatMap(cripples));
  await withDice(seeded(seed), async () => {
    while (n < rounds && !asked && (n === 0 || both()) && quiet < 6) {
      const round = b.round + ++n;
      endRecording();
      const down = await fromAbove(combat, b, all, round), sky = await airRound(combat, spaceTurn(round - 1)), due = (b.strikes ?? []).filter(x => x.lands <= round), runs = missions(combat, all);
      b.strikes = (b.strikes ?? []).filter(x => x.lands > round);
      endRecording();
      const r = await inTurnOf(`${combat.id}:ground:${round}`, () => fightGround(all, { terrain: b.terrain, detail: b.detail !== false, spentBy: tally, runs, strikes: due }));
      // Told from the top down.
      if (sky.length && !/^In (the air|space)/.test(sky[0])) sky.unshift('In the air:');
      if (r.lines.length && down.length + sky.length) r.lines.unshift('On the ground:');
      r.lines.unshift(...(down.length ? ['From above:', ...down] : []), ...sky);
      r.lines.push(...await flakRound(combat, r.over.filter(o => o.list.some(x => x.shots)), runs));
      quiet = r.shots || b.strikes.length || all.some(e => e.falls) ? 0 : quiet + 1;
      if (rounds > 1 && r.lines.length) notes.push(`Round ${round}`);
      notes.push(...r.lines);
      const nerves = await nerve(all, b.retreat);
      notes.push(...nerves);
      if (b.retreat === 'ask') {
        for (const e of there(all)) { const now = cripples(e).filter(x => !lame.has(x)); for (const x of now) lame.add(x); if (now.length) notes.push(`Crippled: ${e.real ? now.map(x => x.name).join(', ') : `${now.length} of ${e.name}`}.`); }
        asked = rounds > 1 && nerves.length > 0;
      }
    }
  });
  if (!notes.length) notes.push('Nobody gets a shot off this round.');
  const left = (foe) => sum(there(all).filter(e => (e.side < 0) === foe).map(e => e.list.length));
  if (!both()) notes.push(left(true) + left(false) ? `The ${left(true) ? 'hostile' : 'friendly'} side holds the field.` : 'The field is empty.');
  if (rounds > 1) notes.push(asked ? 'The fight stops here for the GM to decide who withdraws.' : `After ${n} round${n === 1 ? '' : 's'}: ${left(false)} friendly and ${left(true)} hostile units on the field.`);
  const each = all.flatMap(e => [...e.list, ...(e.left ?? []), ...(e.fallen ?? [])].filter(x => x.copy).map(x => ({ e, x }))), hit = each.filter(({ e }) => e.real).map(({ x }) => harm(x)).filter(Boolean);
  if (hit.length) notes.push(`Damaged: ${hit.join(', ')}.`);
  notes.push(...spentLines(tally));
  const lostNow = airLosses(combat);
  beginRecording();
  for (const { e, x } of each) if (e.real) await writeBack(x);
  const units = Object.fromEntries(all.map(e => { const gone = e.left ?? []; e.list = [...e.list, ...gone]; return [`units.${e.id}`, record(e, b.units[e.id], gone)]; }));
  await save({ ...units, strikes: b.strikes ?? [], round: b.round + n, log: [{ from: b.round + 1, to: b.round + n, seed, notes: notes.slice(0, 60), lost: [false, true].map((foe, i) => sum(all.filter(e => (e.side < 0) === foe).map(e => (e.fallen ?? []).length)) + lostNow[i] - lostBefore[i]) }, ...(b.log ?? [])].slice(0, 10) }, combat);
  const lead = each.find(({ x }) => x.actor)?.x.actor ?? all.find(e => e.type)?.type;
  await postCard(lead, 'Ground Battle', { who: rounds > 1 ? `Rounds ${b.round + 1} to ${b.round + n}` : `Round ${b.round + 1}`, results: [], notes: notes.slice(0, 60), icon: 'fa-chess-rook' }, []);
  return { notes, rounds: n };
}

/* ---------------- The end ---------------- */

/** How it stands: for each side [{ e, count, left, lost, gone }], `combat` (as casualties.mjs takes an encounter), and which companies' units fought: Map(company → { boxes, count, lost }). */
export function tallyUp(b = groundBattle()) {
  const all = entries(b), sides = [false, true].map(foe => all.filter(e => (e.side < 0) === foe).map(e => ({ e, count: num(e.count), left: e.list.length, lost: e.lost, gone: e.gone }))), companies = new Map();
  for (const e of all) { const c = e.company && game.actors.get(e.company); if (!c) continue; const t = companies.get(c) ?? { boxes: [], count: 0, lost: 0 }; t.boxes.push(e.box); t.count += num(e.count); t.lost += e.lost; companies.set(c, t); }
  const people = all.flatMap(e => (e.names ?? []).map(actor => ({ actor, token: { disposition: e.side } })));
  return { combat: { round: num(b?.round), flags: { 'mech-foundry': { roll: b?.roll ?? [], ...(withAir(groundCombat()) ? { air: groundCombat().flags['mech-foundry'].air } : {}) } }, combatants: people }, friends: sides[0], enemies: sides[1], companies, rounds: num(b?.round), wrecks: all.filter(e => !e.real && e.type && !TROOPS.includes(e.type.type)).flatMap(e => (e.wrecks ?? []).map(state => ({ e, state }))) };
}
/** Actors for destroyed units that were only a number, to be recovered from the battlefield (GM). */
export async function makeWrecks(list) {
  if (!list.length) return [];
  const folder = game.folders?.find?.(f => f.type === 'Actor' && f.name === 'Wrecks') ?? await globalThis.Folder?.implementation?.create?.({ name: 'Wrecks', type: 'Actor' }) ?? null;
  return Actor.implementation.createDocuments(list.map(({ e, state }) => { const { _id, folder: _f, sort, ownership, _stats, ...data } = e.type.toObject(); void _id; void _f; void sort; void ownership; void _stats; return { ...data, name: `${e.type.name} (wreck)`, folder: folder?.id ?? null, system: standInSheet(e.type, state, e.quality) }; }));
}
/** Close it (GM); the encounter that was made for it goes too, with its air battle, unless that has been started. */
export async function endGround() {
  const c = groundCombat();
  if (!game.user.isGM || !c) return;
  if (c.flags['mech-foundry'].ground.made && !c.started && c.delete) await c.delete(); else await save({ on: false, units: null }, c);
}

export { health, marksOf };
