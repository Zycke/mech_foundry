/**
 * The quick way to settle an air battle, for large ones and those no player flies in
 * (core rulebook, BFS: Aerospace, pp. 160-177). Fighters get a job each round and a
 * handful of numbers taken from their sheets; whole squadrons can be added as one entry.
 *
 * - Jobs: on station (nothing), intercept (an enemy interceptor, or one on an attack run),
 *   escort (guards a friend on an attack run), attack run.
 * - In order: interceptors fight each other; escorts fire at whoever goes for the one they
 *   guard (-2), and those shot down lose their attack; the rest fire at it (-2, or +2 more once
 *   they had to roll a Destroy Check). Who gets through makes its run on the battle map.
 * - A shot is 2D6 for each damage grouping: Skill, the target's Thrust value, +1 for rear guns, +1 for the shorter
 *   range. Damage of the Threshold or more: a Destroy Check, 2D6 +1 for every 10 points past the
 *   first 10. Survivors are easier to finish: their check drops by 1 (the
 *   armor they lost here doesn't lower it again in this battle).
 *
 * - A round burns a turn's fuel at Safe Thrust, whatever the job; one that runs dry goes home (tw-air.mjs
 *   airEndPhase). Fire from the ground at squadrons: tw-wings.mjs.
 *
 * With the combat flag `air.detail` the shots are fired weapon by weapon instead: tw-air-detail.mjs.
 *
 * Ammunition: in these rounds a fighter that attacks uses a shot of each of its forward weapons that need them (detailed ones: what
 * was fired).
 *
 * Squadrons don't fight to the last: one that lost fighters, a quarter of them or more by now, rolls 2D6 to stay (`morale`).
 * By the combat flag `air.retreat` a failure is advice for the GM, who decides ('ask', the default), or it leaves
 * ('auto', crippled fighters too), or nobody rolls ('never').
 *
 * Heat (this system's own estimate): firing builds the heat of the forward weapons, the heat sinks take theirs off after each round. Careful fighters fire what
 * keeps them within 4 of what the sinks take (as in the detailed battle), so after a hot round they fire less; with `fire` 'all' they fire everything, and the heat
 * scale's penalties to hit, shutdowns (14+) and ammunition explosions (19+) come with it. A single fighter's heat is that of its sheet, for the Heat Phase.
 *
 * The numbers (`airCard`) are worked out from the sheet as the book's own cards seem to be:
 * Skill = Gunnery + 2; damage = what its forward weapons do on average, as far as the heat allows, in
 * groupings of about 8; Destroy Check = 4.4 + armor left / 46. What a fighter survives is also
 * taken off the armor on its sheet, so the battle can go on on the air map.
 *
 * A squadron is either a number of fighters like one on a sheet, or the fighters of a company's MTOE
 * unit (`members`): then each one fights with its own numbers, and what happens to it is
 * written on its own sheet: armor, fuel, and its loss.
 *
 * Squadrons live in the combat flag `air.wings` = { id: { name, uuid (whose numbers), side, count, lost,
 * job, target, head, fuel (rounds left, null: not counted), home, through, struck (who has attacked the ground this round: [actor id or "#place in the list"]), fire ('all': whatever the heat), token;
 * members: [uuid], worns: { actor id: Destroy Checks survived }, spents: { actor id: armor lost in
 * quick rounds }, or, of those made of numbers, wear: [checks survived, for each one left];
 * away: those that broke off ([actor id], or how many), seen: rounds it has been at it, reach: how near they got, tested: the losses it last rolled morale for, advice: why it wants to leave, states: how each one left is: { heat, spare (what its sinks could still
 * take this round), shut, bombs (dropped) } and more for detailed rounds } }, a fighter's job in its own
 * flag `air` { job, target, worn, spent }.
 */
import { formSquad, inSixes } from "./tw-squad.mjs";
import { chance, rolled } from "./dice.mjs";
import { isShip, landed } from "./tw-ship.mjs";
import { aeroSinks, conventional, fuelData, fuelHeld, fuelRounds, fuelTank, isAero, roundFuel, thrustValue, tracksFuel } from "./tw-aero.mjs";
import { flakChecks, membersOf, placeWing, removeWings, wingHead, wingWith } from "./tw-wings.mjs";
import { blockTree, boxAnchor } from "./locations.mjs";
import { newSpent, shootOnce, sideOf, spentLines, usedUp } from "./tw-supplies.mjs";
import { cripples, fightDetailed, gunChanges, harm, packState, standInSystem, writeBack } from "./tw-air-detail.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { pilotUnconscious } from "./tw-movement.mjs";
import { airBattle, airState, airUnits, launch } from "./tw-air.mjs";
import { gunneryFor, heatToHitMod } from "./tw-combat.mjs";
import { AERO_HEAT, avoidFor } from "./tw-aero-flight.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { bothMaps, layerWhy, spaceTurn, toLayer } from "./tw-layers.mjs";
import { unitGear } from "./tw-gear.mjs";
import { postCard } from "./tw-falls.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
const sum = (list) => list.reduce((t, x) => t + num(x), 0);
export const JOBS = { intercept: 'Intercept', support: 'Attack run', strike: 'Attack a ship', escort: 'Escort', station: 'On station' };
/** What a job means, in a line. */
export const JOB_HINTS = {
  intercept: 'Fights enemy interceptors and escorts, or goes for an attack run before it gets through',
  support: 'Flies to the battle map. It doesn\'t fight in the air; if it gets through it attacks the ground, and ground units can fire at it',
  escort: 'Guards a friendly attack run: fires first at the interceptors going for it (2 easier). Those shot down lose their attack, those badly shaken are 2 worse at theirs. Without a run to guard it only fights back',
  strike: 'Goes for an enemy ship', station: 'Stays out of it, cools off, and can\'t be intercepted', line: 'Fires at the enemy'
};
/** What ships do. */
export const SHIP_JOBS = { line: 'Fight', station: 'Hold back' };
const SHIP_CARD = { skill: 0, thrust: 0, damage: 0, groups: 0, range: 0, check: 12, threshold: 9999, size: 'H', rear: false };
const RANGES = ['short', 'medium', 'long', 'extreme'];

/* ---------------- The numbers ---------------- */

/** Average share of a salvo that hits. */
const MEAN = 0.6;
/** What a weapon does in one shot on average. */
export const punch = (w) => num(w.damage) * (num(w.clusterSize) > 0 ? num(w.clusterSize) * (w.streak ? 1 : MEAN) : 1);

const armorOf = (actor) => sum(Object.values(actor?.system?.armor ?? {}).map(a => a?.value));
/** How far over what its heat sinks take a careful pilot goes. */
export const MARGIN = 4;
/** What a volley comes to at this heat: { groups, damage, heat (it makes), share }. `raw`: all its guns do, `hot`: their heat. */
export function volleyAt(raw, hot, sinks, heat = 0, all = false) {
  const room = all ? Infinity : Math.max(0, sinks + MARGIN - heat), share = hot > room ? room / hot : 1, total = raw * share, groups = total >= 1 ? Math.max(1, Math.round(total / 8)) : 0;
  return { groups, damage: groups ? Math.max(1, Math.round(total / groups)) : 0, heat: groups ? Math.round(hot * share) : 0, share: groups ? share : 0 };
}
/** What the heat scale adds to hit. */
const heatMod = (heat) => heatToHitMod({ system: { heat: { value: heat } } });
/** A fighter's numbers for the quick battle: { skill, thrust, damage, groups, range (0-3), check, threshold, size, rear, heat (a volley makes), base }. `at`: the heat it has; `all`: it fires everything; `shut`: it is shut down. */
export function airCard(actor, { spent = 0, at = 0, all = false, shut = false } = {}) {
  const sys = actor?.system ?? {}, every = (sys.weapons ?? []).filter(w => !w.destroyed && punch(w) > 0 && !(String(w.ammoType ?? '').trim() && num(w.ammo) <= 0)), aft = (w) => /aft|rear/i.test(w.location ?? '');
  const guns = every.filter(w => !aft(w)), raw = sum(guns.map(punch)), reach = (w) => Math.max(0, RANGES.indexOf(w.aeroRange));
  // The range at which at least half of it bears.
  let range = 0;
  for (let r = 3; r >= 0; r--) if (sum(guns.filter(w => reach(w) >= r).map(punch)) * 2 >= raw) { range = r; break; }
  // The armor it came with: what quick rounds took off counts as checks survived instead.
  const armor = armorOf(actor) + num(spent), tons = num(sys.tonnage), size = tons <= 45 ? 'L' : tons <= 70 ? 'M' : 'H';
  const base = { raw, hot: sys.conventional ? 0 : sum(guns.map(w => w.heat)), sinks: sinksOf(sys), skill: num(gunneryFor(actor)) + 2 - (unitGear(actor).tc.working ? 1 : 0), thrust: thrustValue(sys) };
  return cardAt({ base, range, check: Math.max(2, Math.round(4.4 + armor / 46)), threshold: { L: 2, M: 5, H: 8 }[size], size, rear: every.some(aft) }, { at, all, shut });
}
/** The same card at another heat. */
export function cardAt(card, { at = 0, all = false, shut = false } = {}) {
  const b = card.base, v = shut ? { groups: 0, damage: 0, heat: 0 } : volleyAt(b.raw, b.hot, b.sinks, at, all);
  return { ...card, skill: b.skill + heatMod(at), thrust: shut ? 0 : b.thrust, damage: v.damage, groups: v.groups, heat: v.heat };
}
const sinksOf = (sys) => aeroSinks(sys);
/** The heat a fighter of an entry has, and whether it is shut down by it. */
export const heatOf = (x) => num(x.state?.heat ?? x.actor?.system?.heat?.value);
const shutOf = (x) => !!(x.state?.shut ?? x.actor?.system?.conditions?.shutdown);
/** Its card as hot as it is now. */
const recard = (x, e) => { if (x.card.base) x.card = cardAt(x.card, { at: heatOf(x), all: e.fire === 'all', shut: shutOf(x) }); };

/**
 * The end of a round for one fighter: the heat it made (`built`) and its sinks. Returns what came of it: '', 'shut down' or 'blows up'.
 */
export async function coolDown(x, e, built, rolls = null) {
  const sys = (x.actor ?? e.actor).system, crits = x.actor ? sys.crits : x.state?.crits, sinks = sinksOf(sys), all = sys.conventional ? 0 : heatOf(x) + built + 2 * num(crits?.engine), heat = Math.max(0, all - sinks), was = shutOf(x);
  const need = avoidFor(AERO_HEAT.shutdown, heat);
  let shut = false;
  if (heat >= 30) shut = true; else if (need !== null) shut = await d6s(2, rolls) < need;
  x.state = { ...(x.state ?? {}), heat, spare: sinks - (all - heat), shut };
  return await tooHot(x, e, heat, rolls) ? 'blows up' : shut && !was ? 'shut down' : '';
}
/** Does its ammunition go up at this heat? */
async function tooHot(x, e, heat, rolls) {
  const need = avoidFor(AERO_HEAT.ammo, heat);
  return need !== null && ((x.actor ?? e.actor).system.weapons ?? []).some(w => !w.destroyed && String(w.ammoType ?? '').trim() && num(w.ammo) > 0) && await d6s(2, rolls) < need;
}
/** Heat made after the round was settled, by an attack on the ground: what the sinks had left takes some of it. */
export async function addHeat(x, e, built, rolls = null) {
  const spare = num(x.state?.spare ?? sinksOf((x.actor ?? e.actor).system)), heat = heatOf(x) + Math.max(0, built - spare), need = built > spare ? avoidFor(AERO_HEAT.shutdown, heat) : null, was = shutOf(x);
  const shut = was || heat >= 30 || (need !== null && await d6s(2, rolls) < need);
  x.state = { ...(x.state ?? {}), heat, spare: Math.max(0, spare - built), shut };
  return built > spare && await tooHot(x, e, heat, rolls) ? 'blows up' : shut && !was ? 'shut down' : '';
}
/** A turn in which no round was fought: everybody cools off. */
export function restStates(w) {
  const type = actorOf(w.uuid), cool = (st, actor) => { const sinks = sinksOf(actor?.system), at = num(st?.heat ?? (w.members ? actor?.system?.heat?.value : 0)); return at || st?.shut ? { ...(st ?? {}), heat: Math.max(0, at - sinks), spare: sinks, shut: !!st?.shut && at - sinks >= 14 } : st; };
  if (Array.isArray(w.states)) return w.states.map(st => cool(st, type));
  return w.members ? { ...(w.states ?? {}), ...Object.fromEntries(membersOf(w).map(a => [a.id, cool(w.states?.[a.id] ?? null, a)]).filter(([, st]) => st)) } : w.states;
}

/** The numbers in a line, as the book prints them. */
export const cardLine = (c, worn = 0) => `Skill ${c.skill} · Thrust ${c.thrust} · ${c.groups ? `${c.damage}×${c.groups} ${RANGES[c.range]}` : 'no guns'} · Check ${Math.max(2, c.check - worn)}+ over ${c.threshold}`;

/** The numbers of several fighters in a line, as ranges where they differ. */
export function cardLines(list) {
  if (!list.length) return '';
  const span = (f) => { const v = list.map(f), a = Math.min(...v), b = Math.max(...v); return a === b ? `${a}` : `${a}–${b}`; }, guns = new Set(list.map(x => x.card.groups ? `${x.card.damage}×${x.card.groups} ${RANGES[x.card.range]}` : 'no guns'));
  return `Skill ${span(x => x.card.skill)} · Thrust ${span(x => x.card.thrust)} · ${guns.size === 1 ? [...guns][0] : 'mixed guns'} · Check ${span(x => Math.max(2, x.card.check - x.worn))}+ over ${span(x => x.card.threshold)}`;
}

/* ---------------- Who takes part ---------------- */

/** The squadrons of an encounter. */
export const wings = (combat = game.combat) => combat?.flags?.['mech-foundry']?.air?.wings ?? {};
export const actorOf = (uuid) => globalThis.fromUuidSync?.(uuid) ?? game.actors?.find?.(a => a.uuid === uuid) ?? null;

/** The fuel a flock has, in rounds: that of the one with the least, or null when nobody's is tracked. */
const leastFuel = (list) => { const f = list.map(x => fuelRounds(x.actor.system)).filter(x => x !== null); return f.length ? Math.min(...f) : null; };

/**
 * Everyone in the quick battle: [{ id, name, side, actor, card, planes (left), count, job, target, wing, through,
 * list: the fighters left, [{ actor (null: only a number), name, card, worn (checks survived), spent, took (damage this time), state }], real,
 * away (how many broke off), seen }].
 */
export function quickEntries(combat = game.combat) {
  const one = (actor, name, worn, spent, state = null, fire = '') => { const x = { actor, name, state, worn: num(worn), spent: num(spent), took: 0 }; return { ...x, card: isShip(actor) ? SHIP_CARD : airCard(actor, { spent, at: heatOf(x), all: fire === 'all', shut: shutOf(x) }) }; };
  const battle = airBattle(combat), out = airUnits(combat).filter(u => u.state).map(u => {
    const list = u.lost ? [] : [one(u.actor, u.name, u.state.worn, u.state.spent, null, u.state.fire)];
    return { deep: battle.space && !u.state.low, goes: u.state.goes ?? '', id: u.actor.uuid, name: u.name, side: u.side, actor: u.actor, card: list[0]?.card ?? (isShip(u.actor) ? SHIP_CARD : airCard(u.actor)), planes: list.length, count: 1, list, real: true, fuel: fuelRounds(u.actor.system), home: false, job: isShip(u.actor) ? u.state.job === 'station' ? 'station' : 'line' : JOBS[u.state.job] ? u.state.job : 'intercept', target: u.state.target ?? '', away: 0, seen: num(u.state.seen), reach: u.state.reach ?? '', advice: u.state.advice ?? '', wing: false, fire: u.state.fire ?? '', through: !!u.state.over };
  });
  for (const [id, w] of Object.entries(wings(combat))) {
    const actor = w && w.uuid && actorOf(w.uuid);
    if (!actor || !isAero(actor)) continue;
    const same = { deep: battle.space && !w.low, goes: w.goes ?? '', id, name: w.name, side: num(w.side), actor, home: !!w.home, struck: w.struck ?? false, fire: w.fire ?? '', head: wingHead(w), job: JOBS[w.job] ? w.job : 'intercept', target: w.target ?? '', away: Array.isArray(w.away) ? w.away.length : num(w.away), seen: num(w.seen), reach: w.reach ?? '', tested: num(w.tested), advice: w.advice ?? '', wing: true, through: !!w.through };
    if (w.members) {
      const list = membersOf(w).filter(a => !unitDestroyed(a) && !w.away?.includes(a.id)).map(a => one(a, a.name, w.worns?.[a.id], w.spents?.[a.id], w.states?.[a.id] ?? null, w.fire));
      out.push({ ...same, card: list[0]?.card ?? airCard(actor), planes: list.length, count: w.members.length, list, real: true, fuel: leastFuel(list) });
      continue;
    }
    // One made of numbers: those of its type, undamaged but for what detailed rounds did.
    const cardOf = (state) => airCard({ type: actor.type, name: actor.name, flags: {}, system: standInSystem(actor, state) }, { at: num(state?.heat), all: w.fire === 'all', shut: !!state?.shut }), whole = cardOf(null);
    const planes = Math.max(0, num(w.count) - num(w.lost) - same.away), list = Array.from({ length: planes }, (_, i) => { const state = w.states?.[i] ?? null; return { actor: null, name: w.name, card: state ? cardOf(state) : whole, worn: num(w.wear?.[i]), took: 0, state }; });
    out.push({ ...same, card: whole, planes, count: num(w.count), list, real: false, fuel: w.fuel ?? null });
  }
  return out;
}
const foes = (a, b) => (a.side < 0) !== (b.side < 0);
/** What an entry's job can be aimed at. */
export const jobTargets = (e, all, entries = all.filter(x => !x.home && !x.deep === !e.deep)) => e.job === 'escort' ? entries.filter(x => x !== e && !foes(e, x) && ['support', 'strike'].includes(x.job) && x.planes) : e.job === 'intercept' ? entries.filter(x => foes(e, x) && x.planes && x.job !== 'station' && !isShip(x.actor)) : ['strike', 'line'].includes(e.job) ? entries.filter(x => foes(e, x) && x.planes && isShip(x.actor)) : [];

/** May this user lead it: the GM anybody, a player their own fighters and the company squadrons whose fighters are all theirs. */
export function mayLead(entry, user = game.user) {
  if (user?.isGM) return true;
  if (!entry?.wing) return !!entry?.actor && (user === game.user ? entry.actor.isOwner : !!entry.actor.testUserPermission?.(user, 'OWNER'));
  const own = membersOf(wings()[entry.id]);
  return own.length > 0 && own.every(a => user === game.user ? a.isOwner : a.testUserPermission?.(user, 'OWNER'));
}
/** Orders for a squadron: { job, target, fire, head }. A player's go through the GM's client. */
export async function orderWing(id, orders) {
  if (!game.user.isGM) return await relayRequest('wingOrders', { combat: game.combat?.id, id, orders });
  if (!wings()[id]?.uuid) return false;
  await game.combat.update({ [`flags.mech-foundry.air.wings.${id}`]: { ...wings()[id], ...orders } });
  if ('head' in orders && wings()[id].through) await placeWing(game.combat, id);
  return true;
}
/** A squadron a user may lead, by a request's combat and id, or an error. */
export function ledWing({ combat, id } = {}, userId) {
  const user = game.users.get(userId), e = game.combat?.id === combat ? quickEntries().find(x => x.wing && x.id === id) : null;
  if (!e || !user || !mayLead(e, user)) throw new Error('Not a squadron of theirs');
  return e;
}
registerRelayHandler('wingOrders', async (payload, userId) => {
  const e = ledWing(payload, userId), { job, target, fire, head, goes, mission } = payload.orders ?? {}, clean = {};
  if (['strike', 'strafe', 'bomb', 'dive'].includes(mission?.type) && typeof mission.target === 'string') clean.mission = { type: mission.type, target: mission.target };
  if (['', 'air', 'space'].includes(goes) && !(goes && (goesWhy(e) || (goes === 'space') === e.deep))) clean.goes = goes;
  if (job !== undefined && job in JOBS) clean.job = job;
  if (typeof target === 'string') clean.target = target;
  if (['', 'all'].includes(fire)) clean.fire = fire;
  if (Number.isInteger(head) && head >= 0 && head < 6) clean.head = head;
  if (!Object.keys(clean).length) throw new Error('No orders');
  return orderWing(e.id, clean);
});
registerRelayHandler('wingHome', async (payload, userId) => { await withdraw(ledWing(payload, userId), { only: !!payload.only }); return true; });

/** Give an entry a job (a player their own fighters, the GM anyone). */
export async function setJob(entry, job, target = '') {
  if (entry.wing) { if (mayLead(entry)) await orderWing(entry.id, { job, target }); return; }
  const s = airState(entry.actor);
  if (s) await writeDoc(entry.actor, { 'flags.mech-foundry.air': { ...s, job, target } });
}
/** Why an entry can't go to the other map, or ''. */
export const goesWhy = (e) => !bothMaps() ? 'There is only one map in this battle.' : layerWhy(e.actor, !e.deep);
/** Send an entry to the other map (there after the next round), or keep it here. */
export async function setLayer(entry, going) {
  const goes = !going ? '' : entry.deep ? 'air' : 'space', why = going ? goesWhy(entry) : '';
  if (!mayLead(entry)) return;
  if (why) { ui.notifications.warn(why); return; }
  if (entry.wing) { await orderWing(entry.id, { goes }); return; }
  const s = airState(entry.actor);
  if (s) await writeDoc(entry.actor, { 'flags.mech-foundry.air': { ...s, goes } });
}
/** How an entry fires: '' (careful of the heat) or 'all' (a player their own fighters, the GM anyone). */
export async function setFire(entry, fire) {
  if (entry.wing) { if (mayLead(entry)) await orderWing(entry.id, { fire }); return; }
  const s = airState(entry.actor);
  if (s) await writeDoc(entry.actor, { 'flags.mech-foundry.air': { ...s, fire } });
}
/** Add a squadron of `count` fighters like this one (GM). */
export async function addWing(actor, { count = 6, side = -1, name = '', fuel = null, low = false } = {}) {
  if (!game.user.isGM || !isAero(actor)) return null;
  const id = foundry.utils.randomID();
  await game.combat.update({ [`flags.mech-foundry.air.wings.${id}`]: { name: name || `${actor.name} ×${count}`, uuid: actor.uuid, side, count: Math.max(1, Math.trunc(count)), lost: 0, low: (low || conventional(actor)) && airBattle().space, job: 'intercept', target: '', through: false, fuel: num(fuel) > 0 ? Math.trunc(num(fuel)) : fuelRounds(actor.system, fuelTank(actor.system)) } });
  return id;
}

/** Why a company's fighter can't go up with its squadron, or ''. */
export function grounded(actor, combat = game.combat) {
  if (unitDestroyed(actor)) return 'destroyed';
  if (landed(actor)) return 'on the ground';
  if (pilotUnconscious(actor)) return 'its pilot is out';
  if (tracksFuel(actor.system) && !fuelHeld(actor.system)) return 'no fuel';
  // (One deleted from the combat tracker is out of the battle, whatever its own notes say.)
  return airUnits(combat).some(u => u.state && u.actor.uuid === actor.uuid) || wingWith(combat, actor) ? 'already in the battle' : '';
}
/** The fighters of an MTOE unit and the units under it (`types`: or other craft too). */
export const fightersOf = (company, boxId, types = ['aerospace_fighter']) => [...new Set(blockTree(company?.system?.mtoe ?? [], boxId).filter(b => !boxAnchor(b)).flatMap(b => (b.units ?? []).map(u => u.actorId)))].map(id => game.actors.get(id)).filter(a => types.includes(a?.type));
/** The companies' units with fighters: [{ company, box, all, ready: the actors that can go up }]. */
export const companySquadrons = (combat = game.combat, types = undefined) => (game.actors ?? []).filter(c => c.type === 'company').flatMap(company => (company.system.mtoe ?? []).map(box => { const all = fightersOf(company, box.id, types); return { company, box, all, ready: all.filter(a => !grounded(a, combat)) }; }).filter(x => x.all.length));

/** Who of a company's MTOE unit can go up; says who stays behind. */
function callUp(company, boxId, types) {
  const box = (company?.system?.mtoe ?? []).find(b => b.id === boxId), all = box ? fightersOf(company, boxId, types) : [], ready = all.filter(a => !grounded(a)), stay = all.filter(a => !ready.includes(a));
  if (stay.length && game.user.isGM) ui.notifications.warn(`${ready.length ? 'Staying behind' : `Nobody in ${box.name || 'that unit'} can go up`}: ${stay.map(a => `${a.name} (${grounded(a)})`).join(', ')}.`);
  return { box, ready };
}

/** Send up the fighters of a company's MTOE unit as a squadron (GM). Those that can't go stay behind. Returns its id, or null. */
export async function addCompanyWing(company, boxId, { side = 1, low = false } = {}) {
  if (!game.user.isGM) return null;
  const { box, ready } = callUp(company, boxId);
  if (!ready.length) return null;
  const id = foundry.utils.randomID();
  await game.combat.update({ [`flags.mech-foundry.air.wings.${id}`]: { name: box.name || company.name, uuid: ready[0].uuid, members: ready.map(a => a.uuid), worns: {}, spents: {}, side, count: ready.length, low: (low || ready.some(conventional)) && airBattle().space, lost: 0, job: 'intercept', target: '', through: false, fuel: null } });
  return id;
}

/** What flies on the map by itself, of a company's units. */
export const FLYERS = ['aerospace_fighter', 'small_craft'];
/** Put craft on the map one by one (GM): into the encounter on this side, and at its edge. Returns those that are up. */
export async function flyAll(list, side, { low = false } = {}) {
  if (!game.user.isGM || !game.combat || !list.length) return [];
  const has = (a) => airUnits().find(u => u.actor.uuid === a.uuid), fresh = list.filter(a => !has(a));
  for (const u of list.map(has)) if (u && !u.state && (u.side < 0) !== (side < 0)) await u.combatant.update({ 'flags.mech-foundry.side': side });
  if (fresh.length) await game.combat.createEmbeddedDocuments('Combatant', fresh.map(a => ({ actorId: a.id, name: a.name, img: a.img, flags: { 'mech-foundry': { side } } })));
  for (const u of list.map(has)) if (u && !u.state) await launch(u.actor, { low, side: u.side, index: airUnits().filter(x => x.state && (x.side < 0) === (u.side < 0)).length });
  return list.map(has).filter(u => u?.state).map(u => u.actor);
}
/** The craft of a company's MTOE unit, each to be flown by itself, or (`squad`) its fighters in squadrons (GM). */
export async function flyCompany(company, boxId, { side = 1, low = false, squad = false } = {}) {
  if (!game.user.isGM) return [];
  const { box, ready } = callUp(company, boxId, FLYERS), up = await flyAll(ready, side, { low });
  if (squad) await asSquads(up, box?.name || box?.callsign || company.name);
  return up;
}
/** Those that are fighters fly as one from now on, six to a squadron. */
export async function asSquads(list, name) { const sixes = inSixes(list.filter(a => a.type === 'aerospace_fighter')); for (const [i, l] of sixes.entries()) if (l.length > 1) await formSquad(l, { name: sixes.length > 1 ? `${name} ${i + 1}` : name }); }
/** The fighters left of a company squadron of the quick battle leave it, to be flown one by one (GM). */
export async function flyWing(id) {
  const w = wings()[id];
  if (!game.user.isGM || !w?.uuid || !w.members || w.home) return [];
  const list = membersOf(w).filter(a => !unitDestroyed(a) && !w.away?.includes?.(a.id));
  await removeWings(game.combat, [id]);
  await game.combat.update({ [`flags.mech-foundry.air.wings.${id}`]: { ...wings()[id], uuid: '' } });
  const up = await flyAll(list, num(w.side), { low: !!w.low });
  await asSquads(up, w.name || 'Squadron');
  // Should they go back to the quick battle, they are as worn as they were; and as hot.
  for (const a of up) if (num(w.worns?.[a.id]) || num(w.spents?.[a.id]) || w.states?.[a.id]) await writeDoc(a, { 'flags.mech-foundry.air': { ...airState(a), worn: num(w.worns?.[a.id]), spent: num(w.spents?.[a.id]) }, ...(w.states?.[a.id]?.heat !== undefined ? { 'system.heat.value': num(w.states[a.id].heat) } : {}) });
  return up;
}

/* ---------------- The fight ---------------- */

/** Every entry's planes with what they do this round; interceptors without a target of their own find one. */
export function assign(entries) {
  const live = entries.filter(e => e.planes > 0), of = (id) => live.find(e => e.id === id), plan = new Map();
  for (const e of live) {
    const t = of(e.target);
    if (e.job === 'escort') plan.set(e, t && jobTargets(e, live).includes(t) ? t : jobTargets(e, live)[0] ?? null);
    else plan.set(e, e.job === 'intercept' && t && jobTargets(e, live).includes(t) ? t : null);
  }
  // The rest go for attack runs first, those with the fewest on them, then for whoever is up there.
  const load = (x) => sum([...plan].filter(([a, t]) => t === x && a.job === 'intercept').map(([a]) => a.planes)) / x.planes;
  for (const e of live.filter(x => x.job === 'intercept' && !plan.get(x))) {
    const list = jobTargets(e, live), best = (l) => l.sort((a, b) => load(a) - load(b))[0] ?? null;
    plan.set(e, best(list.filter(x => x.job === 'support')) ?? best(list.filter(x => x.job === 'escort' || x.job === 'intercept')));
  }
  return plan;
}

export const d6s = async (n, rolls) => { const r = await rolled(`${n}d6`); rolls?.push(r); return r.total; };

/** A Destroy Check for the damage a fighter took: null below its Threshold, else { need, total, down }. */
export async function destroyCheck(card, worn, damage, rolls) {
  if (damage < card.threshold) return null;
  const need = Math.max(2, card.check - worn), total = await d6s(2, rolls) + Math.max(0, Math.floor((damage - 1) / 10));
  return { need, total, down: need <= 2 || total >= need };
}

/** A fighter's armor lost in quick rounds, with the damage it just took. */
export const spentBy = (x) => x.spent + Math.min(armorOf(x.actor), Math.round(x.took));
/** Where a volley at `n` fighters starts; the next attackers take those after it. */
export const firstMark = (n) => Math.floor(chance() * n) % Math.max(1, n);

export const forward = (w) => !/aft|rear/i.test(w.location ?? '');
/** The shots of a round for a fighter that attacked by damage groupings: kept in `ammo` (its weapons), told in `into`. */
export function spendShots(x, e, into) {
  if (!x.shot) return;
  x.shot = false;
  x.ammo ??= foundry.utils.deepClone(x.actor ? x.actor.system.weapons ?? [] : standInSystem(e.actor, x.state).weapons ?? []);
  const was = foundry.utils.deepClone(x.ammo);
  usedUp(was, shootOnce(x.ammo, forward), into);
  if (!x.actor) x.state = { ...(x.state ?? {}), guns: gunChanges(e.actor.system.weapons, x.ammo) };
}
export const ammoWrite = (x) => x.ammo && x.actor ? { 'system.weapons': x.ammo } : {};

/** What happened to a fighter goes on its sheet: its loss, or the damage off its armor. `more`: other fields to write. */
export async function markFighter(actor, { down = false, took = 0 } = {}, more = {}) {
  const sys = actor.system, data = { ...more };
  if (down) data['system.structuralIntegrity'] = { ...sys.structuralIntegrity, value: 0 };
  else if (took > 0) data['system.armor'] = wear(sys.armor, took);
  return Object.keys(data).length ? writeDoc(actor, data) : true;
}

/** A squadron's part of the combat flag after a fight or fire from the ground. `prior`: as it was. */
export function wingRecord(e, prior) {
  const by = (f) => Object.fromEntries(e.list.map(x => [x.actor.id, f(x)])), away = [...(Array.isArray(prior.away) ? prior.away : []), ...(e.gone ?? []).map(x => x.actor?.id)];
  const left = e.real ? away.length : num(prior.away) + (e.gone?.length ?? 0);
  return {
    ...prior, lost: e.count - e.planes - left, away: e.real ? away : left, seen: num(e.seen), reach: e.reach ?? '', tested: num(e.tested), advice: e.planes ? e.advice ?? '' : '',
    ...(e.real ? { worns: { ...(prior.worns ?? {}), ...by(x => x.worn) }, spents: { ...(prior.spents ?? {}), ...by(spentBy) }, states: { ...(prior.states ?? {}), ...by(x => packState(x, e.actor)) } }
      : { wear: e.list.map(x => x.worn), states: e.list.map(x => packState(x, e.actor)) })
  };
}

/**
 * Fight one round. Changes nothing but the entries passed (`list`, `planes`, `through`, and in the
 * list `worn` and `took`); returns { lines }. `shoot`: another way to settle the attacks on an entry (tw-air-detail.mjs).
 */
export async function fightRound(entries, { rolls = null, shoot = null } = {}) {
  const plan = assign(entries), lines = [], checked = new Set(), start = new Map(entries.map(e => [e, [...e.list]]));
  const by = (job) => entries.filter(e => e.job === job && start.get(e).length > 0);
  /** All attacks on one entry by several (`list`: with whom), its Destroy Checks after them. */
  const volley = async (target, attackers, mod, what) => {
    if (shoot) return attackers.length ? shoot(target, attackers, mod, what, { lines, checked }) : undefined;
    const marks = [...target.list], damage = marks.map(() => 0), told = [];
    if (!marks.length) return;
    let at = firstMark(marks.length);
    for (const { e, list = e.list, extra = 0 } of attackers) {
      let hits = 0, shots = 0, low = Infinity, high = 0;
      // Each fighter goes for one of them.
      for (const a of list) {
        if (!a.card.groups) continue;
        a.shot = true; a.built = a.card.heat;
        const i = at++ % marks.length, t = marks[i].card, tn = Math.max(2, a.card.skill + t.thrust + (t.rear ? 1 : 0) + (a.card.range < t.range ? 1 : 0) + mod + extra);
        low = Math.min(low, tn); high = Math.max(high, tn);
        for (let g = 0; g < a.card.groups; g++, shots++) if (await d6s(2, rolls) >= tn) { hits++; damage[i] += a.card.damage; }
      }
      if (shots) told.push(`${e.name} ${hits} of ${shots} on ${low === high ? low : `${low}–${high}`}+`);
    }
    if (!told.length) return;
    const gone = [];
    let held = 0;
    for (const [i, x] of marks.entries()) {
      const c = await destroyCheck(x.card, x.worn, damage[i], rolls);
      if (c?.down) { gone.push(x); continue; }
      x.took += damage[i];
      if (c) { held++; x.worn += 1; }
    }
    target.list = target.list.filter(x => !gone.includes(x));
    target.planes = target.list.length;
    if (held) checked.add(target);
    lines.push({ what, target: target.name, attackers: told, damage: sum(damage), down: gone.length, names: target.wing && target.real ? gone.map(x => x.name) : null, held, left: target.planes });
  };
  // Interceptors against interceptors and free escorts: everyone fires, then everyone's damage counts.
  const duels = new Map(), engage = (a, t) => duels.set(t, [...(duels.get(t) ?? []), { e: a }]);
  for (const a of by('intercept')) {
    const t = plan.get(a);
    if (!t || t.job === 'support') continue;
    engage(a, t);
    if ((t.job === 'intercept' || t.job === 'escort') && !plan.get(t) && !(duels.get(a) ?? []).some(x => x.e === t)) engage(t, a); // one that had nobody fights back, an escort without anybody to guard too
  }
  const fired = [...duels].map(([t, list]) => [t, list.map(x => ({ ...x, list: start.get(x.e) }))]);
  for (const [t, list] of fired) await volley(t, list, 0, 'Dogfight');
  // Escorts, then what gets past them, then the run.
  for (const s of by('support')) {
    const on = by('intercept').filter(e => plan.get(e) === s), guards = by('escort').filter(e => plan.get(e) === s && e.planes);
    guards.forEach((g, i) => { g.goes = on.length ? on[i % on.length] : null; });
    for (const e of on) await volley(e, guards.filter(g => g.goes === e).map(g => ({ e: g })), -2, 'Escort');
    await volley(s, on.map(e => ({ e, extra: checked.has(e) ? 2 : 0 })), -2, 'Interception');
    s.through = s.planes > 0;
    for (const g of guards) delete g.goes;
  }
  for (const e of entries) if (e.job !== 'support') e.through = false;
  return { lines };
}

/** Who decides about a retreat: 'ask' (the GM), 'auto' (the dice) or 'never' (nobody retreats). */
export const retreatOf = (combat = game.combat) => { const r = combat?.flags?.['mech-foundry']?.air?.retreat; return ['auto', 'never'].includes(r) ? r : 'ask'; };
/**
 * What a squadron needs on 2D6 to stay after new losses, or null while it needn't roll (house rule): 3, 1 more for every tenth of it that is
 * gone (shot down or broken off), by its Gunnery (4: no change), and 1 more or less when the other side has twice as many fighters, or half.
 */
export function stayNumber(e, entries) {
  const lost = e.count - e.planes, many = (s) => sum(entries.filter(x => (x.side < 0) === s).map(x => x.planes)), foe = many(e.side >= 0), own = many(e.side < 0);
  if (!e.wing || !e.planes || lost <= num(e.tested) || lost * 4 < e.count) return null;
  return 3 + Math.round(lost / e.count * 10) + Math.round(sum(e.list.map(x => num(gunneryFor(x.actor ?? e.actor)) - 4)) / e.list.length) + (foe >= own * 2 ? 1 : own >= foe * 2 ? -1 : 0);
}
/**
 * After a round: the squadrons that have had enough leave, or with `ask` say so (`advice`), for the GM to decide. Changes the entries;
 * returns what to tell.
 */
export async function morale(entries, rolls = null, { ask = false } = {}) {
  const told = [], share = (e) => (e.count - e.planes) / Math.max(1, e.count), due = entries.map(e => [e, stayNumber(e, entries)]).filter(([, tn]) => tn !== null);
  // The worst hit first; nobody runs from an empty sky.
  for (const [e, tn] of due.sort(([a], [b]) => share(b) - share(a))) {
    if (!entries.some(x => foes(e, x) && x.planes && !x.advice)) continue;
    const total = await d6s(2, rolls), lost = e.count - e.planes;
    e.tested = lost;
    if (total >= tn) continue;
    const why = `${lost} of ${e.count} gone (rolled ${total}, ${tn}+ to stay)`;
    if (ask) { e.advice = why; told.push(`${e.name}: should withdraw, ${why}. The GM decides.`); continue; }
    told.push(`${e.name}: withdrawing with ${why}.`);
    (e.gone ??= []).push(...e.list);
    Object.assign(e, { list: [], planes: 0, through: false });
  }
  return told;
}

/** Take a squadron out of the battle, or only its crippled fighters (GM); a fighter on its own also by its owner. They come home as they are. */
export async function withdraw(entry, { only = false } = {}) {
  const combat = game.combat, e = quickEntries(combat).find(x => x.id === entry?.id);
  if (!e?.planes || !mayLead(e)) return null;
  if (e.wing && !game.user.isGM) return (await relayRequest('wingHome', { combat: combat.id, id: e.id, only })) || null;
  const going = only ? cripples(e) : [...e.list];
  if (!going.length) return null;
  if (!e.wing) {
    await writeDoc(e.actor, { 'flags.mech-foundry.air': { ...airState(e.actor), combat: '', over: false, run: false, advice: '' } });
  } else {
    // Fire from the ground at it still counts.
    e.gone = going;
    e.list = e.list.filter(x => !going.includes(x));
    e.planes = e.list.length;
    if (!e.planes) await removeWings(combat, [e.id]);
    const w = wings(combat)[e.id];
    await combat.update({ [`flags.mech-foundry.air.wings.${e.id}`]: { ...wingRecord(e, w), advice: only ? w.advice ?? '' : '', ...(e.planes ? {} : { through: false }) } });
  }
  const esc = (t) => foundry.utils.escapeHTML?.(t) ?? t, who = only && e.wing ? `${going.length} crippled fighter${going.length === 1 ? '' : 's'} of ${e.name}` : e.name;
  await ChatMessage.create({ content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-plane-departure"></i> ${esc(who)}: withdrawn from the air battle.</div>` });
  return going.length;
}

/** A line of what happened, in words. */
export const tell = (l) => l.text ?? `${l.what} — ${l.target}: ${l.attackers.join('; ')}. ${l.damage ? `${l.damage} damage` : 'No damage'}${l.names?.length ? `, shot down: ${l.names.join(', ')}` : l.down ? `, ${l.down === 1 && !l.left ? 'shot down' : `${l.down} shot down`}` : l.held ? ', it holds together' : ''}${l.left && (l.down || l.held) && l.left > 1 ? ` (${l.left} left)` : ''}.`;

/** Fight a round (GM), or `rounds` of them until one side is out of the air: writes the losses and posts the card. `ground`: as part of a round of a ground battle (ground-air.mjs), which tells of it and has no other phases; `space`: whether it is a turn in space then. */
export async function resolveQuick({ rounds = 1, ground = false, space = true } = {}) {
  const combat = game.combat;
  if (!game.user.isGM || airBattle(combat).mode !== 'quick') return null;
  await flakChecks(combat);
  await removeWings(combat);
  const entries = quickEntries(combat), up = () => entries.filter(e => e.planes && !e.home && !e.goes), before = new Map(entries.map(e => [e, [...e.list]])), rolls = [], notes = [], split = (l) => [true, false].map(deep => l.filter(e => e.deep === deep)).filter(x => x.length), layers = () => split(up()), contested = (l) => l.some(e => e.side < 0) && l.some(e => e.side >= 0), moving = () => entries.filter(e => e.planes && !e.home && e.goes);
  // Ships are always fought bay by bay.
  const detail = !!combat.flags['mech-foundry'].air.detail || entries.some(e => isShip(e.actor));
  let n = 0, quiet = 0;
  if (!layers().some(contested) && !up().some(e => e.job === 'support') && !moving().length) { if (!ground) ui.notifications.info('There is nobody left to fight.'); return null; }
  const present = () => entries.filter(e => !e.home);
  const policy = retreatOf(combat);
  const spent = newSpent();
  let paused = false;
  for (const e of entries) e.advice = '';
  // Both maps: space has its turn in every sixth round.
  let clock = num(combat.flags['mech-foundry'].air.clock), tick = true;
  const both = () => { const l = entries.filter(e => e.planes && !e.home); return l.some(e => e.deep) && l.some(e => !e.deep); }, acting = () => up().filter(e => !e.deep || tick);
  while (n < rounds && !paused && (n === 0 || layers().some(contested)) && quiet < 3) {
    const two = ground || both();
    tick = ground ? space : !two || spaceTurn(clock);
    clock = two ? clock + 1 : 0;
    for (const e of acting()) for (const x of e.list) { const sys = (x.actor ?? e.actor).system; if (tracksFuel(sys)) sideOf(spent, e.side).fuel += roundFuel(sys); }
    const lame = new Set(entries.flatMap(e => cripples(e)));
    // Space and the air below are fought in the same round, each for itself.
    const r = { lines: [] }, maps = split(acting());
    for (const l of maps) {
      const one = detail ? await fightDetailed(l, { space: l[0].deep, single: rounds === 1 && !ground, breakOff: policy === 'auto' }) : await fightRound(l, { rolls: rounds === 1 ? rolls : null });
      if (maps.length > 1 && one.lines.length) r.lines.push({ text: l[0].deep ? 'In space, a turn of a minute:' : 'In the air:' });
      r.lines.push(...one.lines);
    }
    if (!detail) {
      for (const e of entries) for (const x of before.get(e)) spendShots(x, e, sideOf(spent, e.side).ammo);
      // Heat: a fighter on its own has its Heat Phase for that, unless this is more than its turn.
      for (const e of acting()) {
        const news = new Map();
        for (const x of [...e.list]) {
          const built = num(x.built);
          x.built = 0;
          if (!e.wing && rounds === 1 && !ground && currentTurnKey()) { x.fired = num(x.fired) + built; continue; }
          const what = await coolDown(x, e, built);
          if (what) news.set(what, [...(news.get(what) ?? []), x.name]);
          if (what === 'blows up') { e.list = e.list.filter(y => y !== x); e.planes = e.list.length; if (!e.planes) e.through = false; }
          recard(x, e);
        }
        if (news.size) r.lines.push({ text: `${e.name}: ${[...news].map(([what, who]) => `${!e.wing ? '' : e.real ? `${who.join(', ')} ` : `${who.length} `}${what}`).join('; ')} from the heat.` });
      }
    }
    n++;
    quiet = r.lines.length || (!tick && layers().some(l => l[0].deep && contested(l))) ? 0 : quiet + 1;
    if (rounds > 1 && r.lines.length) notes.push(`Round ${n}`);
    notes.push(...r.lines.map(tell));
    if (policy !== 'never') for (const l of split(present())) notes.push(...await morale(l, rounds === 1 ? rolls : null, { ask: policy === 'ask' }));
    if (policy === 'ask') {
      for (const e of up()) {
        const now = cripples(e).filter(x => !lame.has(x));
        if (!now.length) continue;
        notes.push(`Crippled: ${e.real ? now.map(x => x.name).join(', ') : `${now.length} of ${e.name}`}.`);
        if (!e.wing) e.advice = 'crippled';
      }
      // Fighting on is for the GM to say.
      paused = rounds > 1 && entries.some(e => e.advice);
    }
    for (const e of moving().filter(x => !x.deep || tick)) {
      notes.push(`${e.name}: ${e.goes === 'space' ? 'up in space' : 'down in the air'}.`);
      Object.assign(e, { deep: e.goes === 'space', goes: '', moved: true, through: false, target: '', ...(isShip(e.actor) ? {} : { job: 'intercept' }) });
    }
    // (one round at a time, the End Phase sees to the fuel)
    if (rounds > 1 || ground) for (const e of acting()) { e.flew = num(e.flew) + 1; if (e.fuel !== null && --e.fuel <= 0) { e.home = true; notes.push(`${e.name} is out of fuel and goes home.`); } }
  }
  const gone = entries.filter(e => e.planes < before.get(e).length);
  if (!notes.length) notes.push('Nobody engages this round.');
  const left = (s) => sum(up().filter(e => (e.side < 0) === s).map(e => e.planes));
  if (rounds > 1) notes.push(`After ${n} round${n === 1 ? '' : 's'}: ${left(false)} friendly and ${left(true)} hostile ${entries.some(e => isShip(e.actor)) ? 'craft' : 'fighters'} still in the fight.`);
  const hit = entries.filter(e => e.real).flatMap(e => [...e.list, ...(e.gone ?? [])]).map(x => x.copy ? harm(x) : x.took > 0 ? `${x.name} (${x.took})` : '').filter(Boolean);
  if (hit.length) notes.push(`Damaged: ${hit.join(', ')}.`);
  if (detail) for (const e of entries) for (const x of before.get(e)) if (x.copy) usedUp(x.first.weapons, x.copy.system.weapons, sideOf(spent, e.side).ammo);
  notes.push(...spentLines(spent));
  if (paused) notes.push('The fight stops here for the GM to decide who withdraws.');
  if (rounds > 1) for (const e of entries) e.through = false; // (nobody waits on the battle map for that)
  const through = up().filter(e => e.through);
  if (through.length && !ground) notes.push(`Through to the battle map: ${through.map(e => e.name).join(', ')}.`);
  beginRecording();
  const air = { ...(combat.flags['mech-foundry'].air ?? {}) }, list = { ...(air.wings ?? {}) }, key = currentTurnKey();
  const burned = (x, e) => (rounds > 1 || ground) && tracksFuel(x.system) ? fuelData(x.system, fuelHeld(x.system) - num(e.flew) * roundFuel(x.system)) : {};
  for (const e of entries) {
    if (e.wing) {
      list[e.id] = { ...wingRecord(e, list[e.id]), through: e.through && !e.home, struck: false, fuel: e.real ? null : e.fuel, home: e.home, token: '', ...(e.moved ? { low: !e.deep, goes: '', job: e.job, target: '' } : {}) };
      if (e.real) for (const x of before.get(e)) await (x.copy ? writeBack(x, {}, burned(x.actor, e)) : markFighter(x.actor, { down: !e.list.includes(x) && !e.gone?.includes(x), took: x.took }, { ...burned(x.actor, e), ...ammoWrite(x) }));
      continue;
    }
    const s = airState(e.actor), was = before.get(e)[0], sys = was?.copy?.system ?? e.actor.system, run = e.through && e.planes > 0;
    const data = { 'flags.mech-foundry.air': { ...s, ...(e.planes ? { worn: was.worn, spent: spentBy(was) } : {}), seen: num(e.seen), reach: e.reach ?? '', advice: e.advice ?? '', over: run, run, done: key ?? '', line: null, ...(e.home || e.gone?.length ? { combat: '' } : {}) }, ...(was ? burned(e.actor, e) : {}) };
    if (e.moved) { const { 'flags.mech-foundry.air': at, ...more } = toLayer(e.actor, e.deep, e.side, entries.indexOf(e)); Object.assign(data['flags.mech-foundry.air'], { q: at.q, r: at.r, head: at.head, low: at.low, goes: '', trail: [], site: null, target: '' }, at.job ? { job: at.job } : {}); Object.assign(data, more); }
    if (run && !(num(sys.flight?.altitude) >= 1 && num(sys.flight?.altitude) <= 3)) data['system.flight.altitude'] = 3;
    if (was && !was.copy) {
      if (was.fired) data['flags.mech-foundry.fired'] = { key, list: [...(e.actor.flags?.['mech-foundry']?.fired?.key === key ? e.actor.flags['mech-foundry'].fired.list ?? [] : []).filter(f => f.id !== 'quick'), { id: 'quick', heat: was.fired }] };
      else if (was.state?.heat !== undefined) { data['system.heat.value'] = was.state.heat; data['system.conditions'] = { ...(e.actor.system.conditions ?? {}), shutdown: !!was.state.shut }; }
    }
    if (was?.copy) await writeBack(was, { alone: true, single: rounds === 1 && !ground }, data);
    else await markFighter(e.actor, was ? { down: !e.planes, took: was.took } : {}, { ...data, ...(was ? ammoWrite(was) : {}) });
  }
  await combat.update({ 'flags.mech-foundry.air': { ...air, wings: list, clock, fought: key && air.resolved === key ? num(air.fought) + 1 : 1, ...(rounds > 1 || ground ? { burned: key ?? '' } : {}), resolved: key ?? '', last: notes.slice(0, 40) } });
  if (ground) return { entries, notes, gone, rounds: n };
  const { settleToken } = await import("./tw-air-runs.mjs");
  for (const e of entries) if (!e.wing && !isShip(e.actor)) await settleToken(e.actor);
  for (const e of entries) if (e.wing && e.through && !e.home && e.planes) await placeWing(combat, e.id);
  await postCard(entries.find(e => !e.wing)?.actor ?? entries[0].actor, 'Air Battle', { who: rounds > 1 ? paused ? `Fought for ${n} round${n === 1 ? '' : 's'}` : 'Fought to the end' : detail ? 'Weapon by weapon' : 'Quick', results: [], notes, icon: 'fa-jet-fighter' }, rolls);
  return { entries, notes, gone, rounds: n };
}

/** Damage taken off armor, each location in proportion to what it has. */
export function wear(armor, damage) {
  const left = Object.entries(armor ?? {}).map(([f, a]) => [f, num(a?.value)]), all = sum(left.map(x => x[1])), take = Math.min(all, Math.round(num(damage))), k = all > 0 ? take / all : 0;
  const out = Object.fromEntries(left.map(([f, v]) => [f, v - Math.floor(v * k)]));
  // What rounding left over, a point at a time from the strongest.
  for (let rest = take - (all - sum(Object.values(out))); rest > 0; rest--) out[Object.keys(out).reduce((a, b) => out[b] > out[a] ? b : a)]--;
  return Object.fromEntries(Object.entries(armor ?? {}).map(([f, a]) => [f, { ...a, value: out[f] }]));
}
