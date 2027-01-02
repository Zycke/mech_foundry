/**
 * Tele-operated missiles on the space map (Total Warfare p. 251): pieces that their ship flies by remote control.
 *
 * - Fired in the Weapon Attack Phase, one starts in the ship's hex with her heading and velocity, and flies from the next Movement Phase on: like a fighter,
 *   but it can't slow down, and its thrust is only limited by its fuel (Kraken 25, White Shark 40, Killer Whale and Barracuda 30).
 * - She has to see it: behind or in a screen, without her, without fuel, or when the same bay has fired another, it goes straight on.
 * - Whoever it shares a hex with as the Movement Phase ends it attacks (never a fighter or small craft): 2+ on 2D6, +1 for every point of thrust spent that turn
 *   and every 10 points of damage taken, +6 without fuel, and what ails the ship's own aim. A miss flies on.
 * - It is shot at like a fighter; it has 10 points of armor for every point of its damage.
 *
 * Combat flag `air.missiles`: [{ id, name, by, bay, side, q, r, head, velocity, fuel, damage (standard), tn (its critical roll), hurt, hurtKey, hurtNow, spent,
 * guided, done, trail }]. For the map each is a stand-in for an actor (tw-air.mjs missileUnits).
 */
import { animateAir } from "./tw-animate.mjs";
import { rolled } from "./dice.mjs";
import { airBattle, airDistance, airState, airUnits, flightPlan, flightRank, hasFlown, hexAhead, hexLine, missileUnits, missilesOf, screensOf, turned, zoneOf } from "./tw-air.mjs";

import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { capitalMissile, crewOut, isShip, isTele, pointDefense, pointDefenseUpdate, shipSinks, shipTurn, volleyOf, weaponsOf } from "./tw-ship.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
const FUEL = [[/kraken/i, 25], [/white\s*shark/i, 40], [/killer\s*whale/i, 30], [/barracuda/i, 30]];
const shipOf = (m) => airUnits().find(u => u.actor.uuid === m.by);

/* ---------------- Writes ---------------- */

/** Change the list of missiles: `op` 'add' (one), 'set' ({ id, … }), 'drop' ({ id }). Players ask the GM. */
async function change(op, data, ship = null) {
  if (game.user.isGM) return apply(game.combat, op, data);
  return relayRequest('teleMissile', { combat: game.combat?.id, op, data, uuid: ship?.uuid ?? data.by ?? missilesOf().find(m => m.id === data.id)?.by });
}
async function apply(combat, op, data) {
  const list = missilesOf(combat).map(m => ({ ...m })), i = list.findIndex(m => m.id === data.id);
  if (op === 'add') { for (const m of list) if (m.by === data.by && m.bay === data.bay) m.guided = false; list.push(data); }
  else if (i < 0) return false;
  else if (op === 'drop') list.splice(i, 1); else Object.assign(list[i], data);
  await combat.update({ 'flags.mech-foundry.air.missiles': list });
  return true;
}
const MINE = new Set(['id', 'q', 'r', 'head', 'velocity', 'fuel', 'spent', 'done', 'trail']), HURT = new Set(['id', 'hurt', 'hurtKey', 'hurtNow']);
registerRelayHandler('teleMissile', async ({ combat: id, op, data, uuid } = {}, userId) => {
  const combat = game.combat, user = game.users.get(userId), ship = uuid ? await fromUuid(uuid) : null, owns = !!ship && (!user || ship.testUserPermission(user, 'OWNER')), known = missilesOf(combat).find(m => m.id === data?.id), keys = Object.keys(data ?? {});
  if (!combat || combat.id !== id || !data?.id) throw new Error('No such missile');
  if (op === 'add' ? !(owns && isShip(ship) && data.by === ship.uuid && data.damage > 0 && data.damage <= 2000) : !known || !(op === 'drop' ? num(known.hurt) >= num(known.damage) : keys.every(k => HURT.has(k)) || (owns && known.by === ship.uuid && keys.every(k => MINE.has(k))))) throw new Error('Not allowed');
  return apply(combat, op, data);
});

/* ---------------- Firing ---------------- */

/** Her tele-operated bays: [{ id, name, left, n, damage, heat, why }]. */
export function teleBays(ship) {
  return (ship.system.weapons ?? []).filter(isTele).map(b => {
    const v = volleyOf(b), turn = shipTurn(ship), kind = capitalMissile(b.name), n = Math.round(weaponsOf(b).reduce((t, w) => t + w.count, 0) * v.share);
    return { id: b.id, name: b.name, left: v.volleys, n, kind, heat: num(b.heat), out: missilesOf().some(m => m.by === ship.uuid && m.bay === b.id && m.guided),
      why: b.destroyed ? 'destroyed' : turn.fired.has(b.id) ? 'has fired this turn' : !v.volleys || !n ? 'no missiles left' : num(b.heat) > shipSinks(ship) - turn.heat ? 'too much heat' : crewOut(ship) || num(ship.system.crits?.fcs) >= 3 || ship.system.conditions?.shutdown ? 'she can\'t fire' : '' };
  });
}
/** Send one off. */
export async function launchMissile(ship, bayId) {
  const at = airState(ship), b = teleBays(ship).find(x => x.id === bayId), side = airUnits().find(u => u.actor === ship)?.side ?? 0;
  const why = !at || at.low || !airBattle().space ? 'Tele-operated missiles only fly on the space map.' : !b ? 'No such bay.' : b.why || (['air', 'ground'].includes(zoneOf(at)) ? 'Not in the air.' : '');
  if (why) { ui.notifications.warn(why); return false; }
  const weapons = foundry.utils.deepClone(ship.system.weapons), w = weapons.find(x => x.id === bayId), turn = shipTurn(ship), kind = b.kind, name = `${kind[0]}-T${b.n > 1 ? ` ×${b.n}` : ''}`;
  w.ammoMax ??= w.ammo; w.ammo = volleyOf(w).ammo;
  await writeDoc(ship, { 'system.weapons': weapons, ...(turn.key ? { 'flags.mech-foundry.shipTurn': { key: turn.key, heat: turn.heat + b.heat, fired: [...turn.fired, bayId], pd: turn.pd } } : {}) });
  await change('add', { id: foundry.utils.randomID(), name, by: ship.uuid, bay: bayId, side, q: at.q, r: at.r, head: at.head, velocity: num(ship.system.flight?.velocity), fuel: FUEL.find(([re]) => re.test(b.name))?.[1] ?? 30, damage: Math.round(kind[1] * b.n * 10), tn: kind[2], hurt: 0, spent: 0, guided: true, done: currentTurnKey() ?? '', trail: [] }, ship);
  await postCard(ship, 'Tele-operated missile', { results: [], notes: [`${name} is away. It flies in the Movement Phase, before the fighters.${b.out ? ' The one this bay fired before flies on by itself.' : ''}`], icon: 'fa-rocket' }, []);
  return true;
}

/* ---------------- Flying ---------------- */

/** Why nobody can steer it, or ''. */
export function unguided(m) {
  const ship = shipOf(m);
  if (!m.guided) return 'Its bay has fired another: it flies on by itself.';
  if (!ship || ship.lost || !ship.state || unitDestroyed(ship.actor) || crewOut(ship.actor)) return 'Its ship is gone: it flies on by itself.';
  if (num(m.fuel) <= 0) return 'Out of fuel: it flies on by itself.';
  const seen = screensOf().length && hexLine(ship.state, m).some(h => screensOf().some(s => s.q === h.q && s.r === h.r));
  return seen ? 'A screen cuts it off from its ship: it flies on by itself.' : '';
}
/** Fly a plan, or straight on without one. Returns the plan. */
export async function flyMissile(actor, plan = null) {
  const m = missilesOf().find(x => x.id === actor?.missile?.id), key = currentTurnKey();
  if (!m || hasFlown(actor)) return null;
  if (!plan || unguided(m)) return drift(m);
  const f = flightPlan(actor, airState(actor), plan, { space: true }), why = f.error || (f.left ? `${f.left} hexes still to fly.` : '');
  if (why) { ui.notifications.warn(why); return null; }
  if (f.entry >= 0) { await burn(m); return f; }
  await change('set', { id: m.id, q: f.end.q, r: f.end.r, head: f.end.head, velocity: f.velocity, fuel: Math.max(0, num(m.fuel) - f.thrust), spent: f.thrust, done: key ?? '', trail: f.path.map(h => [h.q, h.r]) });
  return f;
}
async function drift(m) {
  let at = { q: m.q, r: m.r };
  const trail = [[at.q, at.r]];
  for (let i = 0; i < num(m.velocity); i++) { at = hexAhead(at, m.head); trail.push([at.q, at.r]); if (zoneOf(at) !== 'space') { await burn(m); return { hexes: i }; } }
  // Far from everybody and with nobody at the controls: gone.
  if (unguided(m) && airUnits().filter(u => u.state).every(u => airDistance(u.state, at) > 40)) { await change('drop', { id: m.id }); return { hexes: m.velocity }; }
  await change('set', { id: m.id, ...at, spent: 0, done: currentTurnKey() ?? '', trail });
  return { hexes: m.velocity };
}
async function burn(m) { await change('drop', { id: m.id }); await ChatMessage.create({ content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-meteor"></i> ${foundry.utils.escapeHTML?.(m.name) ?? m.name} burns up in the atmosphere.</div>` }); }

/* ---------------- Striking ---------------- */

/** What it needs to hit: { tn, mods }. */
export function strikeNumber(m, { spent = num(m.spent), fuel = num(m.fuel) } = {}) {
  const c = shipOf(m)?.actor.system.crits ?? {}, hurt = m.hurtKey && m.hurtKey === currentTurnKey() ? Math.round(num(m.hurtNow) / 10) : 0;
  const mods = [{ label: 'Its own guidance', value: 2 }, { label: 'Thrust spent', value: spent }, { label: 'Damage this turn', value: hurt }, { label: 'No fuel', value: fuel > 0 ? 0 : 6 }, { label: 'Her fire control', value: 2 * num(c.fcs) }, { label: 'Her sensors', value: num(c.sensors) >= 3 ? 5 : num(c.sensors) }].filter(x => x.value);
  return { mods, tn: mods.reduce((t, x) => t + x.value, 0) };
}
/** Whom it would attack in a hex: the heaviest enemy ship there. */
export const preyAt = (m, hex) => airUnits().filter(u => u.state && !u.lost && !u.state.entering && !u.state.low && isShip(u.actor) && (u.side < 0) !== (m.side < 0) && u.state.q === hex.q && u.state.r === hex.r).sort((a, b) => flightRank(a.actor) - flightRank(b.actor))[0] ?? null;

/** The Movement Phase ends (GM): missiles nobody flew go straight on, and those that share a hex with an enemy ship attack her. */
export async function missilesStrike(combat) {
  if (!game.user.isGM || !airBattle(combat).space || airBattle(combat).mode !== 'fly') return;
  for (const u of missileUnits(combat)) if (!hasFlown(u.actor)) await drift(u.actor.missile);
  for (const m of missilesOf(combat)) {
    const prey = preyAt(m, m);
    if (!prey) continue;
    beginRecording();
    const ship = prey.actor, from = m.trail?.length > 1 ? { q: m.trail.at(-2)[0], r: m.trail.at(-2)[1] } : hexAhead(m, turned(m.head, 3)), way = [0, 1, 2, 3, 4, 5].find(h => { const x = hexAhead(prey.state, h); return x.q === from.q && x.r === from.r; }) ?? turned(m.head, 3), d = turned(way - prey.state.head, 0);
    let side = d === 0 ? 'front' : d === 3 ? 'rear' : d < 3 ? 'right' : 'left';
    if (prey.state.rolled) side = { left: 'right', right: 'left' }[side] ?? side;
    const { tn, mods } = strikeNumber(m), pd = pointDefense(ship, d * 60, { capital: true }), used = pointDefenseUpdate(ship, pd), points = Math.round(pd.points / 10), alive = num(m.damage) - num(m.hurt), notes = [], rolls = [];
    if (used) await writeDoc(ship, used);
    if (pd.bays.length) notes.push(`Point defense (${pd.bays.map(b => b.name).join(', ')}): ${pd.points} points${pd.points >= alive ? ', and it is shot down' : ''}.`);
    if (pd.points >= alive) { await change('drop', { id: m.id }); await postCard(ship, 'Tele-operated missile', { who: `${m.name} at ${prey.name}`, results: [], notes, icon: 'fa-rocket' }, rolls); continue; }
    if (points) mods.push({ label: 'Point defense', value: points });
    const need = tn + points, roll = await rolled("2d6"), hit = roll.total >= need, frags = [];
    if (hit) await animateAir(null, ship, [{ weapon: { name: m.name }, shot: { hit }, look: 'missileNaval' }]);
    rolls.push(roll);
    if (hit) { await change('drop', { id: m.id }); frags.push({ title: `${prey.name}: ${m.damage} damage`, ...await resolveDamageAgainst(ship, side, [num(m.damage)], rolls, prey.name, { kind: 'missile', air: { capital: true, missileCrit: num(m.tn), lucky: roll.total === 12, by: m.by } }) }); }
    else { notes.push('It misses, and flies on.'); if (pd.points) await change('set', { id: m.id, hurt: num(m.hurt) + pd.points }); }
    await postCard(ship, 'Tele-operated missile', { who: `${m.name} at ${prey.name}`, results: [{ label: 'It strikes', mods, tn: need, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success: hit }], notes, frags, icon: 'fa-rocket' }, rolls);
  }
}

/** Damage to one: resolveDamageAgainst in tw-combat.mjs hands it over. */
export async function hitMissile(actor, groups) {
  const m = missilesOf().find(x => x.id === actor.missile.id), total = (groups ?? []).reduce((t, g) => t + num(g), 0), key = currentTurnKey();
  if (!m) return { isMech: false, groups: [], applied: true, hasTarget: true, targetId: actor.uuid, targetName: actor.name };
  const hurt = num(m.hurt) + total, gone = hurt >= num(m.damage), ship = await fromUuid(m.by);
  const applied = await change('set', { id: m.id, hurt, hurtKey: key ?? '', hurtNow: (m.hurtKey === key ? num(m.hurtNow) : 0) + total }, ship);
  if (gone) await change('drop', { id: m.id }, ship);
  return { isMech: false, groups: (groups ?? []).map(damage => ({ damage, facingLabel: gone ? 'it is destroyed' : `${num(m.damage) - hurt} points left` })), applied: applied !== false, hasTarget: true, destroyed: gone, targetId: actor.uuid, targetName: actor.name };
}
