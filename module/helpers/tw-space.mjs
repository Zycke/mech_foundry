/**
 * Space (Total Warfare pp. 74-79, 86-88): what ships add to the air map (tw-air.mjs). Hexes of 18 km, a turn is a minute; everybody keeps flying as
 * fast as they were, ranges are in hexes and nobody has an altitude.
 *
 * - The heaviest move first: stations, JumpShips, WarShips, DropShips, small craft, fighters.
 * - Fighters and small craft leave their ship when she has moved, two through each bay door; more need a Control Roll. They have her hex, heading and
 *   velocity, and may fly on at once.
 * - They come back when they end their move in her hex, on her heading and with her velocity: a Control Roll, two for each door every five turns.
 *
 * On a ship: flag `hangar` { key, out (launched this turn), back: [round, for each unit taken in] }.
 */
import { airBattle, airState, airUnits, hasFlown } from "./tw-air.mjs";
import { controlRoll } from "./tw-aero-flight.mjs";
import { aeroTurnState, isAero } from "./tw-aero.mjs";
import { bayList, mtoeVehiclesAtShip } from "./cargo.mjs";
import { writeDoc } from "./gm-relay.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { isShip } from "./tw-ship.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
export const SAFE_LAUNCHES = 2, RECOVERY_TURNS = 5;
const HANGAR = { aerospace_fighter: 'aeroCubicle', small_craft: 'smallCraftCubicle' };

/** The working doors of a ship's fighter and small craft bays: as entered or imported (`doors`, or in the bay's name), one if nobody says. */
export function hangarDoors(ship) {
  const bays = bayList(ship).filter(b => (b.components ?? []).some(c => Object.values(HANGAR).includes(c.type))), doors = bays.reduce((t, b) => t + (num(b.doors) || num(/\((\d+) doors?\)/.exec(b.name ?? '')?.[1]) || 1), 0);
  return Math.max(0, doors - num(ship.system.crits?.doors));
}
/** Room in her bays for this kind of craft. */
const cubicles = (ship, type) => bayList(ship).flatMap(b => b.components ?? []).filter(c => c.type === HANGAR[type]).length;
/** Fighters and small craft aboard: based there on an MTOE, or put into a bay. Not those in the battle already. */
export function aboard(ship) {
  const ids = new Set([...(mtoeVehiclesAtShip(ship.id).aerospace_fighter ?? []).map(u => u.id ?? u.actorId), ...bayList(ship).flatMap(b => b.components ?? []).map(c => c.unitId)].filter(Boolean)), out = new Set(airUnits().filter(u => u.state).map(u => u.actor.uuid));
  return [...ids].map(id => game.actors.get(id)).filter(a => isAero(a) && !unitDestroyed(a) && !out.has(a.uuid));
}
const hangar = (ship) => { const f = ship.flags?.['mech-foundry']?.hangar ?? {}, key = currentTurnKey(), round = num(game.combat?.round); return { key, round, out: key && f.key === key ? num(f.out) : 0, back: (f.combat === game.combat?.id ? f.back ?? [] : []).filter(r => round - r < RECOVERY_TURNS) }; };
/** How launching stands: { doors, free (without risk this turn), risk (+1 for each beyond), why (not now) }. */
export function launchState(ship) {
  const h = hangar(ship), doors = hangarDoors(ship), safe = doors * SAFE_LAUNCHES;
  return { doors, free: Math.max(0, safe - h.out), risk: Math.max(0, h.out + 1 - safe), why: !doors ? 'None of her bay doors opens.' : !hasFlown(ship) ? 'When she has moved.' : '' };
}

/** 10 points of damage to the nose for each point a launch fails by, 2 for a landing. */
async function bump(actor, points, rolls) { return points > 0 ? resolveDamageAgainst(actor, 'front', [points], rolls, actor.name, {}) : null; }
/** A door that sticks on a 2. */
const stick = (ship) => writeDoc(ship, { 'system.crits.doors': num(ship.system.crits?.doors) + 1 });

/** Send a fighter out of a ship's bay. */
export async function launchFrom(ship, actor) {
  const st = launchState(ship), h = hangar(ship), at = airState(ship), combat = game.combat;
  if (st.why || !at) { ui.notifications.warn(st.why || `${ship.name} isn't on the map.`); return false; }
  const rolls = [], results = [], notes = [], loose = !!ship.system.conditions?.outOfControl;
  const side = airUnits().find(u => u.actor === ship)?.side ?? 0;
  if (![...combat.combatants].some(c => c.actor === actor || c.actor?.uuid === actor.uuid)) {
    const lead = [...combat.combatants].find(c => c.actor?.uuid === ship.uuid);
    await combat.createEmbeddedDocuments('Combatant', [{ actorId: actor.id, name: actor.name, img: actor.img, ...(Number.isFinite(lead?.initiative) ? { initiative: lead.initiative } : {}), flags: { 'mech-foundry': { side } } }]);
  }
  await writeDoc(actor, { 'system.flight.velocity': num(ship.system.flight?.velocity), 'system.flight.altitude': 0, 'system.flight.inAtmosphere': false, 'flags.mech-foundry.air': { combat: combat.id, q: at.q, r: at.r, head: at.head, done: '', trail: [], run: false, over: false, entering: false, side, from: ship.uuid, worn: 0, spent: 0, seen: 0, reach: '', advice: '' } });
  await writeDoc(ship, { 'flags.mech-foundry.hangar': { combat: combat.id, key: h.key, out: h.out + 1, back: h.back } });
  if (st.risk) {
    const r = await controlRoll(actor, 'Launching in a hurry', [{ label: `${st.risk} more than two a door`, value: st.risk }], rolls);
    results.push(r);
    const hit = r.success ? null : await bump(actor, 10 * r.mof, rolls);
    if (hit) notes.push(`It scrapes the door: ${10 * r.mof} damage to its nose.`);
  }
  if (loose) { const d = await new Roll("2d6").evaluate(); rolls.push(d); await bump(actor, 10 * d.total, rolls); notes.push(`${ship.name} is out of control: ${10 * d.total} damage to its nose.`); }
  if (st.risk || loose) { const d = await new Roll("2d6").evaluate(); rolls.push(d); if (d.total === 2) { await stick(ship); notes.push('The bay door is damaged, and stuck for the rest of the battle.'); } }
  if (results.length || notes.length) await postCard(actor, `Launch from ${ship.name}`, { results, notes, icon: 'fa-jet-fighter-up' }, rolls);
  return true;
}

/** The ship a fighter could land in now: { ship, why (it can't yet) }, or null when none of its side is in its hex. */
export function landingAt(actor) {
  const me = airUnits().find(u => u.actor === actor), at = me?.state;
  if (!at || !airBattle().space) return null;
  const ship = airUnits().find(u => u.state && !u.lost && isShip(u.actor) && (u.side < 0) === (me.side < 0) && u.state.q === at.q && u.state.r === at.r && cubicles(u.actor, actor.type))?.actor;
  if (!ship) return null;
  const s = airState(ship), h = hangar(ship), v = num(ship.system.flight?.velocity), doors = hangarDoors(ship);
  return { ship, why: !doors ? 'None of her bay doors opens.' : !hasFlown(actor) ? 'When it has flown.' : s.head !== at.head ? 'It has to be on her heading.' : num(actor.system.flight?.velocity) !== v ? `It has to have her velocity, ${v}.` : h.back.length >= doors * SAFE_LAUNCHES ? `Her bays are busy until turn ${Math.min(...h.back) + RECOVERY_TURNS}.` : at.missed === currentTurnKey() ? 'Next turn, after a failed approach.' : '' };
}

/** Land in a ship's bay: a Control Roll, 5 harder when she is thrusting. */
export async function landIn(actor) {
  const l = landingAt(actor);
  if (!l || l.why) { if (l) ui.notifications.warn(l.why); return false; }
  const { ship } = l, rolls = [], h = hangar(ship), thrust = num(aeroTurnState(ship).thrust), r = await controlRoll(actor, `Landing in ${ship.name}`, [{ label: 'She is thrusting', value: thrust ? 5 : 0 }], rolls), notes = [];
  if (r.success) {
    await writeDoc(actor, { 'flags.mech-foundry.air': { combat: '' }, 'system.flight.velocity': 0 });
    await writeDoc(ship, { 'flags.mech-foundry.hangar': { combat: game.combat.id, key: h.key, out: h.out, back: [...h.back, h.round] } });
    notes.push(`${actor.name} is aboard.`);
  } else {
    await writeDoc(actor, { 'flags.mech-foundry.air': { ...airState(actor), missed: currentTurnKey() } });
    await bump(actor, 2 * r.mof, rolls);
    notes.push(`It bumps the hull: ${2 * r.mof} damage to its nose. It can try again next turn.`);
    if (r.total === 2) { await stick(ship); notes.push('The bay door is damaged, and stuck for the rest of the battle.'); }
  }
  await postCard(actor, 'Landing', { results: [r], notes, icon: 'fa-plane-arrival' }, rolls);
  return r.success;
}
