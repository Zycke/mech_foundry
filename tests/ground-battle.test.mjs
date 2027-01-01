/** Ground battles that are worked out round by round. Run: node tests/ground-battle.test.mjs */
import { MockDocument, cards, checks, dice, warnings } from './support/foundry-mock.mjs';
import { unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
/** Dice of a fixed run, so that the battles are the same every time. */
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const Queued = globalThis.Roll; globalThis.Roll = class extends Queued { async evaluate() { if (!dice.length) { const m = /^(\d*)d(\d+)/.exec(this.formula); dice.push(Array.from({ length: Number(m?.[1]) || 1 }, () => 1 + Math.floor(rnd() * Number(m?.[2] ?? 6)))); } return super.evaluate(); } };
Math.random = rnd;
const G = await import('../module/helpers/ground-battle.mjs'), S = await import('../module/helpers/ground-sheets.mjs'), P = await import('../module/helpers/ground-simple.mjs'), T = await import('../module/helpers/tw-turn.mjs');
const world = []; globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null;
Object.assign(game.actors, { get: (id) => world.find(a => a.id === id), filter: (f) => world.filter(f), find: (f) => world.find(f) }); game.actors[Symbol.iterator] = () => world[Symbol.iterator]();
const gun = (id, damage, heat, ranges, o = {}) => ({ id, name: id, location: 'RA', damage, heat, rangeS: ranges[0], rangeM: ranges[1], rangeL: ranges[2], ...o });
const reg = (a, id, side = 1) => { a.id = id; a.uuid = `Actor.${id}`; a.documentName = 'Actor'; a.prototypeToken = { disposition: side }; a.getActiveTokens = () => []; a.ownership = {}; a.testUserPermission = (u) => (a.ownership[u.id] ?? 0) >= 3; world.push(a); return a; };
const thin = (a) => { for (const [part, v] of [[a.system.armor, 20], [a.system.structure, 10]]) for (const k of Object.keys(part)) part[k] = { value: v, max: v }; return a; };
const mech = (id, o = {}) => reg(thin(unit('mech', { tonnage: 50, movement: { walk: 5, run: 8, jump: 0 }, heatSinks: { count: 12, type: 'single' }, weapons: [gun('Medium Laser', 5, 3, [3, 6, 9]), gun('AC/10', 10, 3, [5, 10, 15], { ammoType: 'AC/10', ammo: 10 }), gun('LRM 10', 1, 4, [7, 14, 21], { rangeMin: 6, clusterSize: 10, ammoType: 'LRM 10', ammo: 12 })], ...o }, id)), id);
const tank = (id, o = {}) => reg(unit('ground_vehicle', { tonnage: 50, movementType: 'tracked', movement: { cruise: 4, flank: 6 }, weapons: [gun('AC/5', 5, 1, [6, 12, 18], { rangeMin: 3, location: 'Turret', ammoType: 'AC/5', ammo: 20 })], ...o }, id), id);
const battle = async (o = {}) => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: false, round: 0, combatants: [], flags: {}, getFlag: () => null }); game.combats = [game.combat]; await G.startGround(); await G.setGround({ retreat: 'never', ...o }); };
const by = (name) => G.entries().find(e => e.name === name), flag = () => game.combat.flags['mech-foundry'].ground;

console.log('Setting up');
const a = mech('Ajax'), b = mech('Brutus'), t1 = tank('Tank'), f = reg(unit('aerospace_fighter', {}, 'Jet'), 'Jet'), wreck = mech('Wreck'); wreck.system.structure.ct.value = 0;
const box = (id, parentId, actors, more = {}) => ({ id, parentId, name: id, type: 'mech', units: actors.map(x => ({ actorId: x.id })), personnel: [], ...more });
const co = reg(new MockDocument({ type: 'company', name: 'Co', flags: {}, system: { mtoe: [box('all', '', []), box('Lance', 'all', [a, b, wreck, f], { commander: 'kai' }), box('Armor', 'all', [t1])], locations: [] } }), 'co');
{
  await battle(); eq([G.groundUnits(co, 'all').map(x => x.box.id), G.unfit(wreck), G.unfit(f)], [['Lance', 'Armor'], 'destroyed', 'flies or stays at base'], 'who of a company can fight on the ground');
  eq([await G.joinCompany(co, 'all', { side: 1 }), G.entries().map(e => [e.name, e.list.length, e.at])], [2, [['Lance', 2, -10], ['Armor', 1, -10]]], 'every lance and platoon is a unit of its own'); ok(/Wreck \(destroyed\)/.test(warnings.at(-1)), 'who stays behind is told');
  eq(G.unfit(a), 'in the battle already', 'nobody fights twice'); eq(flag().roll.map(r => r[0]), ['Actor.Ajax', 'Actor.Brutus', 'Actor.Tank'], 'how they were is noted for the casualties');
  await G.joinNumbers(b, { count: 2, side: -1, quality: 'green', name: 'Reds' }); eq([by('Reds').list.length, by('Reds').at, S.standInSheet(b, null, 'green').pilot.gunnery], [2, 10, 5], 'a force that is only a number, on the other side, of any quality');
  await G.setGround({ gap: 14 }); eq([by('Lance').at, by('Reds').at], [-7, 7], 'how far apart they start');
  await G.orderUnit(by('Reds').id, { to: 'left', order: 'hold', target: 'nobody', fire: 'x' }); eq([by('Reds').sector, by('Reds').order, by('Reds').target, by('Reds').fire], ['left', 'hold', '', ''], 'before the first round it just stands elsewhere; nonsense is ignored');
}
console.log('Players');
{
  const kai = { id: 'kai', isGM: false }, eve = { id: 'eve', isGM: false }, lance = by('Lance'), reds = by('Reds');
  eq([G.mayOrder(lance, kai), G.mayOrder(by('Armor'), kai), G.mayOrder(reds, kai), G.mayOrder(lance, eve)], [true, false, false, false], 'whoever commands a unit orders it, and nothing else');
  t1.ownership.eve = 3; ok(G.mayOrder(by('Armor'), eve), 'or whoever owns all of it');
}
console.log('Distance and movement');
{
  const e = (o) => ({ id: Math.random(), list: [{ actor: a, name: 'x' }], real: true, side: 1, dir: 1, sector: 'center', at: 0, order: 'hold', ...o }), flat = { left: 'open', center: 'open', right: 'open' };
  eq([G.apart(e({ at: -5 }), e({ at: 6 })), G.apart(e({}), e({ sector: 'left' })), G.apart(e({ sector: 'left' }), e({ sector: 'right' }))], [11, 15, Infinity], 'along a sector, from the next, and too far');
  let p = e({ order: 'advance', at: -10 }), q = e({ side: -1, dir: -1, at: 10, order: 'hold' }); G.maneuver([p, q], flat); eq([p.at, p.went.mode, q.at], [-2, 'ran', 10], 'an advance: a run while they are far');
  G.maneuver([p, q], flat); eq([10 - p.at >= 3, p.went.hexes >= 5, q.went.hexes], [true, true, 0], 'up to where its guns are best, and it keeps moving');
  p = e({ order: 'advance', at: -4 }); q = e({ side: -1, dir: -1, at: 4, order: 'advance' }); G.maneuver([p, q], flat); ok(q.at - p.at >= 1 && p.at < q.at, 'two advances don\'t run past each other', [p.at, q.at]);
  p = e({ order: 'advance', to: 'left', at: -10 }); let n = 0; while (p.to && n < 9) { G.maneuver([p], flat); n++; } eq([p.sector, n], ['left', 2], '15 hexes to the next sector, at a run of 8');
  p = e({ order: 'withdraw', at: -10 }); G.maneuver([p], flat); eq([p.at, p.off], [-15, true], 'a withdrawal leaves over its own edge');
  eq([G.paceTogether(e({}), flat), G.paceTogether(e({}), { ...flat, center: 'rough' })], [{ walk: 5, run: 8 }, { walk: 3, run: 4 }], 'the terrain slows it');
  const wood = { ...flat, center: 'woods' }, r = e({ side: -1, dir: -1, at: 14 }); p = e({ order: 'support', at: 0 }); const eye = e({ at: 8, order: 'advance' });
  eq([G.targetsOf(p, [p, r], wood).length, G.targetsOf(p, [p, r, eye], wood).map(x => x.lob)], [0, [true]], 'in the woods nobody sees that far; another who does can spot for its missiles');
  r.order = 'reserve'; eq([G.targetsOf(p, [p, r], flat).length, G.targetsOf(eye, [eye, r], flat).length], [0, 1], 'a reserve is only fired at from near');
}
console.log('Fighting');
{
  const r = await G.resolveGround(); eq([r.rounds, flag().round, T.currentTurnKey()], [1, 1, null], 'a round, and the encounter\'s own turn is as it was'); ok(cards.length > 0, 'the round is told in the chat');
  await G.orderUnit(by('Reds').id, { to: 'center', order: 'advance' }); const long = await G.resolveGround({ rounds: 40 }); ok(long.rounds > 2 && !(by('Lance').list.length + by('Armor').list.length && by('Reds').list.length), 'to the end: one side is gone', [long.rounds, long.notes.at(-2)]);
  ok(world.some(x => [a, b, t1].includes(x) && S.health(x).now < S.health(x).full), 'the damage is on the sheets of the company\'s units'); eq(S.health({ type: 'mech', system: S.standInSheet(b) }).now, 300, 'a stand-in is as new, whatever became of the one it is copied from');
  const w = flag().units[by('Reds').id].wrecks; ok(w.length > 0 && w.every(x => S.dead({ type: 'mech', system: S.standInSheet(b, x, 'green') })), 'their wrecks are kept as they fell', w.length);
  const t = G.tallyUp(); eq([w.length, t.enemies[0].lost + t.enemies[0].gone + t.enemies[0].left], [t.enemies[0].lost, 2], 'one wreck for each that was lost'); eq([t.combat.combatants.length, t.wrecks.length, [...t.companies.keys()].map(c => c.name)], [3, w.length, ['Co']], 'and it can all be told at the end');
}
console.log('Simple');
{
  const c = mech('Copy'), x = { actor: c, name: 'Copy', state: null }; S.ready(x, null); eq(P.checkOf(x.copy), 17, 'nothing destroys a \'Mech that is whole'); P.wearOff(x.copy, 150); eq([S.health(x.copy).now, P.checkOf(x.copy), S.health(c).now], [150, 10, 300], 'half gone: a 10; the damage is on the copy'); x.took = 5; dice.push(12, 2); await P.check(x); ok(S.dead(x.copy), 'a 12 destroys it');
  const inf = reg(unit('infantry', {}, 'Foot'), 'Foot'), y = { actor: inf, name: 'Foot', state: null }; S.ready(y, null); y.took = 9; await P.check(y); eq(S.health(y.copy).now, 19, 'infantry loses troopers');
  await battle({ detail: false }); await G.joinNumbers(c, { count: 4, side: 1 }); await G.joinNumbers(c, { count: 4, side: -1 }); const r = await G.resolveGround({ rounds: 60 }), left = G.tallyUp(); ok(r.rounds > 3 && r.rounds < 40 && !(left.friends[0].left && left.enemies[0].left), 'a battle by damage groups comes to an end', r.rounds);
}
console.log('Enough');
{
  const e = { list: [1, 2], count: 4, gone: 0, tested: 0, side: 1, real: false, quality: 'regular' }, foe = { list: [1, 2], count: 2, side: -1 };
  eq([G.stayNumber(e, [e, foe]), G.stayNumber({ ...e, tested: 2 }, [e, foe]), G.stayNumber({ ...e, list: [1, 2, 3, 4] }, [e, foe])], [8, null, null], 'half gone: an 8 to stay; no new losses, no roll');
  await battle({ retreat: 'ask' }); const c = world.find(x => x.id === 'Copy'); await G.joinNumbers(c, { count: 2, side: 1, name: 'Blues' }); await G.leaveBattle(by('Blues').id); eq(G.entries().length, 0, 'taken out again'); await G.endGround(); eq(G.groundBattle(), null, 'and it is over');
}
eq(S.patch({ a: 1, l: [{ v: 1 }, { v: 2 }] }, S.delta({ a: 1, l: [{ v: 1 }, { v: 2 }] }, { a: 1, l: [{ v: 1 }, { v: 3 }] })), { a: 1, l: [{ v: 1 }, { v: 3 }] }, 'what changed is all that is kept');
done('ground battle');
