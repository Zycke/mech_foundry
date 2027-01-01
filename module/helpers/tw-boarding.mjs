/**
 * Boarding a ship (Tactical Operations: Advanced Rules pp. 167-174 as MegaMek has them; Strategic Operations pp. 34-36): the enemy she is docked to.
 *
 * Both sides count Marine Points; each End Phase one 2D6 roll on the odds decides what each loses, as a percentage of the other's strength. The
 * defenders lose half until the boarders have a foothold (partial control). Boarders who come to wreck things count three times for the odds (twice at one
 * system) and roll for critical hits instead of taking the ship.
 *
 * On the ship that is boarded: flag `boarding` { by, side, aim ('' take her, 'wreck', or a system), party: [{ kind, label, n, each, uuid }], guard: [same],
 * a, d (points left), a0, d0, hold (foothold), out (withdrawing), round }.
 */
import { afterLosses, leaderSuit } from "./tw-leader.mjs";
import { rolled } from "./dice.mjs";
import { airBattle, airState, airUnits } from "./tw-air.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { inflictCrits, resolveDamageAgainst } from "./tw-combat.mjs";
import { baTroopers, liveTroopers, troopersForWrite } from "./tw-infantry.mjs";
import { postCard } from "./tw-falls.mjs";
import { CREW_BOXES, isDropShip, isShip } from "./tw-ship.mjs";
import { bayList } from "./cargo.mjs";

const num = (v) => Number(v) || 0;
/** The odds, attacker to defender; rounded in favor of the defender. */
export const ODDS = ['less than 1 to 3', '1 to 3', '1 to 2', '2 to 3', '1 to 1', '3 to 2', '2 to 1', '3 to 1', 'more than 3 to 1'];
export const oddsColumn = (a, d) => { if (a <= 0) return 0; if (d <= 0) return 8; const x = a / d + 1e-9; return x > 3 + 1e-6 ? 8 : x >= 3 ? 7 : x >= 2 ? 6 : x >= 1.5 ? 5 : x >= 1 ? 4 : x >= 2 / 3 ? 3 : x >= 0.5 ? 2 : x >= 1 / 3 ? 1 : 0; };
// Rows 2 to 12, columns by the odds: attacker's % / defender's %, E eliminated, R thrown back, P a foothold, 1-3 critical hit rolls.
const TAKE = ['E/1R E/1R E/5R E/10R 75/25R 70/25R 65/25R 60/25R 55/25R', 'E/3R E/3R E/7R E/15R 70/30R 65/30 60/30 55/30 50/30', 'E/5R E/5R E/10R 65/20 65/35 60/35 55/35 50/35 45/35', 'E/7R E/7 E/15R 60/25 60/40 55/40 50/40 45/40 40/40', 'E/10 E/10 E/20R 55/30 55/45 50/45 45/45 40/45 35/45',
  'E/15 E/15 E/25 50/35 50/50 45/50 40/50 35/50 30/50', 'E/20 E/20 45/30 45/40 45/55 40/55 35/55 30/55 25/55', 'E/25 E/25 40/35 40/45 40/60 35/60 30/60 25/EP 20/EP', 'E/30 E/30 35/40 35/50 35/65 30/65P 25/EP 20/EP 15/EP', 'E/35 30/35 30/45P 30/55P 30/70P 25/EP 20/EP 15/EP 10/EP', '30/40P 25/40P 25/50P 25/60P 25/75P 20/EP 15/EP 10/EP 5/EP'];
const WRECK = ['E/0R 55/0R 50/0R 40/0R 45/0R 40/2R 35/3R 30/5R 25/20R', '55/0R 50/0R 45/0R 35/0R 40/2R 35/3R 30/5 25/10 20/25', '50/0R 45/0R 40/0R 35/2 35/3 30/5 25/10 20/15 15/30', '45/0R 40/0 35/2 30/3 30/5 25/10 20/15 15/20 10/35', '40/2 35/2 30/3 25/5 25/10 20/15 15/20 10/25 10/40', '35/3 30/3 25/5 25/10 20/15 15/20 10/25 10/30 5/45', '35/5 30/5 25/10 20/15 15/20 10/25 10/30 5/35 5/50',
  '30/10 25/10 20/15 15/20 10/25 10/30 5/35 5/40(1) 5/55(1)', '25/15 20/15 15/20 10/25 10/30 5/35(1) 5/40(1) 5/45(1) 3/60(2)', '20/20 15/20 10/25(1) 10/30(1) 5/35(1) 5/40(1) 5/45(2) 3/50(2) 2/65(3)', '15/20(1) 10/25(1) 5/30(1) 5/35(2) 5/40(2) 5/45(2) 3/50(2) 2/55(3) 1/70(3)'];
const cell = (table, roll, col) => { const m = /^(E|\d+)\/(E|\d+)(R?)(P?)(?:\((\d)\))?$/.exec(table[roll - 2].split(' ')[col]); return { att: m[1] === 'E' ? 100 : Number(m[1]), def: m[2] === 'E' ? 100 : Number(m[2]), attOut: m[1] === 'E', defOut: m[2] === 'E', back: !!m[3], hold: !!m[4], crits: Number(m[5] ?? 0) }; };
const highest = (table, col, side) => Math.max(...table.map((_, i) => cell(table, i + 2, col)).filter(c => !c[`${side}Out`]).map(c => c[side]), 0);

/** One round: { a, d (points before), mod (of the ship), hold, out, aim } and a 2D6 → { col, lostA, lostD, hold, back, over: 'attackers' | 'defenders' | '', crits }. */
export function boardingRound({ a, d, mod = 1, hold = false, out = false, aim = '' }, roll) {
  const table = aim ? WRECK : TAKE, strong = Math.ceil(a), guard = Math.ceil(d * mod - 1e-9), col = oddsColumn(strong * (aim === 'wreck' ? 3 : aim ? 2 : 1), guard), c = cell(table, roll, col);
  if (out) { if (c.attOut) { c.att = highest(table, col, 'att'); c.attOut = false; } if (c.defOut) { c.def = highest(table, col, 'def'); c.defOut = false; c.hold = true; } }
  const foothold = hold || c.hold || c.defOut, loss = (other, pct, k) => Math.ceil(other * pct / 100 * k - 1e-9);
  const lostA = c.attOut ? a : Math.min(a, loss(guard, c.att, out ? 0.5 : c.back ? 2 : 1)), lostD = c.defOut ? d : Math.min(d, loss(strong, c.def, foothold && !out ? 1 : 0.5));
  return { col, lostA, lostD, hold: foothold, back: c.back || out, crits: c.crits, over: lostD >= d && lostA < a ? 'defenders' : lostA >= a ? 'attackers' : '' };
}
/** Crew hits for the share of the defenders lost. */
export const crewHits = (share) => share <= 0 ? 0 : share <= 0.2 ? 1 : share <= 0.35 ? 2 : share <= 0.5 ? 3 : share <= 0.65 ? 4 : share <= 0.8 ? 5 : 6;

/* ---------------- Who fights ---------------- */

const WEIGHT = { pal: 1, light: 2, medium: 2, heavy: 3, assault: 4 };
/** Marine Points of a battle armor trooper: Elemental 2 or 1, by weight class, half a point for every point of armor. */
const suit = (clan, weight, armor) => (clan ? 2 : 1) + (WEIGHT[weight] ?? 2) + armor / 2;
/** Troops aboard a ship: based there on an MTOE, or in a bay. */
function troopsAboard(ship) {
  const ids = new Set(bayList(ship).flatMap(b => b.components ?? []).map(c => c.unitId).filter(Boolean));
  for (const co of game.actors.filter(a => a.type === 'company')) for (const box of co.system?.mtoe ?? []) if (box.locationId === ship.id) for (const u of box.units ?? []) ids.add(u.actorId);
  return [...ids].map(id => game.actors.get(id)).filter(a => ['infantry', 'battle_armor'].includes(a?.type));
}
/** Who can fight aboard her or for her: [{ kind, label, n, each, uuid }]; `crew` when she is defended. */
export function fighters(ship, { crew = false } = {}) {
  const c = ship.system.complement ?? {}, clan = /clan/i.test(ship.system.techBase ?? ''), out = [];
  const add = (kind, label, n, each, uuid = '') => { if (n > 0) out.push({ kind, label, n, each, uuid }); };
  add('marines', 'Marines', num(c.marines), 1);
  add('battleArmor', 'Battle armor', num(c.battleArmor), suit(clan, 'medium', clan ? 10 : 8));
  for (const a of troopsAboard(ship)) {
    if (a.type === 'infantry') add('platoon', a.name, num(a.system.troopers?.value), num(a.system.kit?.divisor) >= 2 ? 1.25 : 0.75, a.uuid);
    else add('squad', a.name, liveTroopers(a), suit(/clan/i.test(a.system.techBase ?? ''), a.system.weightClass, num(a.system.armorValue)), a.uuid);
  }
  if (crew && isShip(ship)) {
    add('crew', 'Crew', Math.round((num(c.crew) + num(c.officers) + num(c.gunners)) * (1 - num(ship.system.crew?.hits) / CREW_BOXES)), 0.5);
    add('passengers', 'Passengers', num(c.passengers), 0.15);
  }
  return out;
}
export const points = (list) => list.reduce((t, x) => t + num(x.n) * num(x.each), 0);
/** What a ship is worth to those who know her: 0.1 for every 100,000 tons after the first, 0.1 for a military one. */
export const shipMod = (ship) => 1 + 0.1 * Math.floor(Math.max(0, num(ship.system.tonnage) - 100000) / 100000) + (ship.system.civilian ? 0 : 0.1);
export const boardingOf = (ship) => { const b = ship?.flags?.['mech-foundry']?.boarding; return b?.by && b.combat === game.combat?.id ? b : null; };

/** The enemies she is docked to: [{ actor, name, boarding, why }]. */
export function boardingTargets(actor) {
  const me = airUnits().find(u => u.actor === actor), at = me?.state;
  if (!at || !airBattle().space) return [];
  return airUnits().filter(u => u.state && !u.lost && u.actor !== actor && isShip(u.actor) && (u.side < 0) !== (me.side < 0) && (at.docked?.to === u.actor.uuid || u.state.docked?.to === actor.uuid)).map(u => ({ actor: u.actor, name: u.name, boarding: boardingOf(u.actor) }));
}
/** Send a party across: `party` as from `fighters`, `aim` '' to take her, 'wreck', or one of AIMS. */
export async function startBoarding(actor, target, { party, aim = '' }) {
  const me = airUnits().find(u => u.actor === actor), a = points(party), guard = fighters(target, { crew: true }), d = points(guard);
  if (!boardingTargets(actor).some(t => t.actor === target)) { ui.notifications.warn('The ships have to be docked to each other.'); return false; }
  if (boardingOf(target)) { ui.notifications.warn(`${target.name} is being boarded already.`); return false; }
  if (!(a > 0)) { ui.notifications.warn('Nobody to send across.'); return false; }
  await writeDoc(target, { 'flags.mech-foundry.boarding': { by: actor.uuid, combat: game.combat.id, side: me.side, aim, party, guard, a, d, a0: a, d0: d, hold: false, out: false, round: 0 } });
  await postCard(actor, 'Boarding', { who: `${actor.name} boards ${target.name}`, results: [], notes: [`${party.map(p => `${p.n} ${p.label}`).join(', ')}: ${fmt(a)} Marine Points against ${fmt(d)}${shipMod(target) > 1 ? ` × ${fmt(shipMod(target))}` : ''}. The fighting is settled in every End Phase.`], icon: 'fa-person-military-rifle' }, []);
  return true;
}
const fmt = (n) => String(Math.round(n * 10) / 10);
/** The boarders leave in the next End Phase. */
export const withdrawBoarders = (target) => { const b = boardingOf(target); return b && writeDoc(target, { 'flags.mech-foundry.boarding': { ...b, out: !b.out } }); };
/** Systems a party can go for, by the names of the hit tables. */
export const AIMS = [['Engine', 'the engine'], ['CIC', 'fire control'], ['Weapon', 'a weapon bay'], ['Sensors', 'the sensors'], ['Avionics', 'the avionics'], ['Life Support', 'life support'], ['K-F Drive', 'the K-F drive'], ['Door', 'a bay door']];

/** Losses go back to where the people came from. */
async function settleLosses(ship, list, share) {
  const c = {};
  for (const p of list) {
    const lost = Math.min(p.n, Math.floor(p.n * share + 1e-9)), a = p.uuid ? await fromUuid(p.uuid) : null;
    if (!lost) continue;
    if (p.kind === 'platoon' && a) await writeDoc(a, { 'system.troopers': (await afterLosses(a, { ...a.system.troopers, value: Math.max(0, num(a.system.troopers?.value) - lost) })).troopers });
    else if (p.kind === 'squad' && a) { let left = lost; const all = baTroopers(a), own = leaderSuit(a, all), fall = (t) => t.alive && left > 0 ? (left--, { damage: t.capacity }) : t, next = all.map((t, i) => i === own ? t : fall(t)); if (own >= 0) next[own] = fall(all[own]); await writeDoc(a, { 'system.troopers': (await afterLosses(a, troopersForWrite(next), { capacity: all[0]?.capacity ?? 1 })).troopers }); }
    else if (['marines', 'battleArmor', 'passengers'].includes(p.kind)) c[p.kind] = Math.max(0, num(ship.system.complement?.[p.kind]) - lost);
  }
  if (Object.keys(c).length) await writeDoc(ship, { 'system.complement': { ...ship.system.complement, ...c } });
}
const lossText = (list, share) => list.map(p => ({ ...p, lost: Math.min(p.n, Math.floor(p.n * share + 1e-9)) })).filter(p => p.lost && p.kind !== 'crew').map(p => `${p.lost} of ${p.n} ${p.label}`).join(', ');

/** End Phase (GM): a round of every boarding action. */
export async function boardingEndPhase(combat) {
  if (!game.user.isGM || !airBattle(combat).space) return;
  for (const u of airUnits(combat)) {
    const ship = u.actor, b = boardingOf(ship);
    if (!b) continue;
    const from = await fromUuid(b.by), clear = () => writeDoc(ship, { 'flags.mech-foundry.boarding': { by: '' } });
    if (u.lost || !airState(ship)) { await clear(); continue; }
    beginRecording();
    const roll = await rolled("2d6"), r = boardingRound({ ...b, mod: shipMod(ship) }, roll.total), rolls = [roll], frags = [], notes = [`${fmt(b.a)} against ${fmt(b.d)}${shipMod(ship) > 1 ? ` × ${fmt(shipMod(ship))}` : ''}: ${ODDS[r.col]}. 2D6 = ${roll.total}.`];
    const a = Math.max(0, b.a - r.lostA), d = Math.max(0, b.d - r.lostD), gone = b.d0 ? 1 - d / b.d0 : 1, hits = crewHits(gone);
    notes.push(`The boarders lose ${fmt(r.lostA)} points, the defenders ${fmt(r.lostD)}.`);
    if (r.hold && !b.hold && r.over !== 'defenders') notes.push('The boarders have a foothold: the defenders no longer have half losses.');
    const done = r.over || r.back;
    // The crew: hits for the share of them lost, those of battle damage beside them.
    const crewNow = Math.min(CREW_BOXES, num(ship.system.crew?.hits) + Math.max(0, hits - num(b.hits)));
    if (crewNow !== num(ship.system.crew?.hits)) { await writeDoc(ship, { 'system.crew': { ...ship.system.crew, hits: crewNow } }); notes.push(`Crew: ${crewNow} of ${CREW_BOXES} boxes hit.`); }
    if (r.crits) { const lines = await inflictCrits(ship, r.crits, rolls, { system: b.aim === 'wreck' ? '' : b.aim }); notes.push(`They get at her systems: ${lines.join('; ')}.`); }
    // A 12: the fighting damages the ship herself.
    const s = await rolled("2d6");
    rolls.push(s);
    if (s.total === 12) {
      if (isDropShip(ship) || ship.system.shipType === 'warship') { await writeDoc(ship, { 'system.structuralIntegrity': { ...ship.system.structuralIntegrity, value: Math.max(0, num(ship.system.structuralIntegrity?.value) - 1) } }); notes.push('The fighting damages her structure: 1 point.'); }
      else frags.push({ title: `${ship.name}: 10 damage`, ...await resolveDamageAgainst(ship, 'left', [10], rolls, ship.name, {}) });
    }
    if (done) {
      const lostA = b.a0 ? 1 - a / b.a0 : 1, words = [lossText(b.party, r.over === 'attackers' ? 1 : lostA), lossText(b.guard, gone)];
      if (from) await settleLosses(from, b.party, r.over === 'attackers' ? 1 : lostA);
      await settleLosses(ship, b.guard, gone);
      if (words[0]) notes.push(`Boarders lost: ${words[0]}.`);
      if (words[1]) notes.push(`Defenders lost: ${words[1]}.`);
      await clear();
      if (r.over === 'defenders') {
        notes.push(b.aim ? 'Nobody is left to stop them.' : `${ship.name} is taken.`);
        if (!b.aim) await u.combatant.update?.({ 'flags.mech-foundry.side': num(b.side) || 1 });
      } else notes.push(r.over === 'attackers' ? 'The boarders are wiped out.' : b.out ? 'The boarders withdraw.' : 'The boarders are thrown back.');
    } else await writeDoc(ship, { 'flags.mech-foundry.boarding': { ...b, a, d, hold: r.hold, hits: Math.max(num(b.hits), hits), round: num(b.round) + 1 } });
    await postCard(ship, 'Boarding', { who: `${from?.name ?? 'Boarders'} aboard ${ship.name}`, results: [], notes, frags, icon: 'fa-person-military-rifle' }, rolls);
  }
}
