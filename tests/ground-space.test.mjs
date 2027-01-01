/** Ships over ground battles that are worked out: drops, landings, fire from orbit; and infantry that reaches what flies. Run: node tests/ground-space.test.mjs */
import { MockDocument, cards, checks, dice, warnings } from './support/foundry-mock.mjs';
import { unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
/** Dice of a fixed run, so that the battles are the same every time. */
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const Queued = globalThis.Roll; globalThis.Roll = class extends Queued { async evaluate() { if (!dice.length) { const m = /^(\d*)d(\d+)/.exec(this.formula); dice.push(Array.from({ length: Number(m?.[1]) || 1 }, () => 1 + Math.floor(rnd() * Number(m?.[2] ?? 6)))); } return super.evaluate(); } };
Math.random = rnd;
const G = await import('../module/helpers/ground-battle.mjs'), S = await import('../module/helpers/ground-sheets.mjs'), P = await import('../module/helpers/ground-simple.mjs'), T = await import('../module/helpers/tw-turn.mjs');
const Q = await import('../module/helpers/tw-air-quick.mjs'), A = await import('../module/helpers/ground-air.mjs'), U = await import('../module/helpers/tw-supplies.mjs');
const world = []; globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null;
Object.assign(game.actors, { get: (id) => world.find(a => a.id === id), filter: (f) => world.filter(f), find: (f) => world.find(f) }); game.actors[Symbol.iterator] = () => world[Symbol.iterator]();
const gun = (id, damage, heat, ranges, o = {}) => ({ id, name: id, location: 'RA', damage, heat, rangeS: ranges[0], rangeM: ranges[1], rangeL: ranges[2], ...o });
const reg = (a, id, side = 1) => { a.id = id; a.uuid = `Actor.${id}`; a.documentName = 'Actor'; a.prototypeToken = { disposition: side }; a.getActiveTokens = () => []; a.ownership = {}; a.testUserPermission = (u) => (a.ownership[u.id] ?? 0) >= 3; world.push(a); return a; };
const thin = (a) => { for (const [part, v] of [[a.system.armor, 20], [a.system.structure, 10]]) for (const k of Object.keys(part)) part[k] = { value: v, max: v }; return a; };
const mech = (id, o = {}) => reg(thin(unit('mech', { tonnage: 50, movement: { walk: 5, run: 8, jump: 0 }, heatSinks: { count: 12, type: 'single' }, weapons: [gun('Medium Laser', 5, 3, [3, 6, 9]), gun('AC/10', 10, 3, [5, 10, 15], { ammoType: 'AC/10', ammo: 10 }), gun('LRM 10', 1, 4, [7, 14, 21], { rangeMin: 6, clusterSize: 10, ammoType: 'LRM 10', ammo: 12 })], ...o }, id)), id);
const tank = (id, o = {}) => reg(unit('ground_vehicle', { tonnage: 50, movementType: 'tracked', movement: { cruise: 4, flank: 6 }, weapons: [gun('AC/5', 5, 1, [6, 12, 18], { rangeMin: 3, location: 'Turret', ammoType: 'AC/5', ammo: 20 })], ...o }, id), id);
const battle = async (o = {}) => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: false, round: 0, combatants: [], flags: {}, getFlag: () => null }); game.combats = [game.combat]; await G.startGround(); await G.setGround({ retreat: 'never', ...o }); };
const by = (name) => G.entries().find(e => e.name === name), flag = () => game.combat.flags['mech-foundry'].ground;


const L = (v) => ({ value: v, max: v });
const jet = (id, o = {}) => reg(unit('aerospace_fighter', { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 20, type: 'single' }, bombs: 4, fuel: 400, fuelMax: 400, heat: { value: 0 }, armor: { nose: L(60), leftWing: L(44), rightWing: L(44), aft: L(36) },
  flight: { velocity: 5, altitude: 5 }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [gun('Large Laser', 8, 8, [5, 10, 15], { location: 'Nose', aeroRange: 'medium' }), gun('AC/10', 10, 3, [5, 10, 15], { location: 'Nose', aeroRange: 'medium', ammoType: 'AC/10', ammo: 10 })], ...o }, id), id);
const a = mech('Ajax'), b = mech('Brutus'), t1 = tank('Tank'), v1 = jet('Viper 1'), v2 = jet('Viper 2');
const sky = async (detail = false) => { await battle({ detail }); await game.combat.update({ 'flags.mech-foundry.air': { on: true, mode: 'quick', space: false, detail, retreat: 'never', wings: {} } }); await G.joinNumbers(a, { count: 2, side: 1, name: 'Blue' }); await G.joinNumbers(b, { count: 3, side: -1, name: 'Red' }); };
const wings = () => game.combat.flags['mech-foundry'].air.wings, squad = (id, list, o = {}) => { wings()[id] = { name: id, uuid: list[0].uuid, members: list.map(x => x.uuid), worns: {}, spents: {}, states: {}, side: 1, count: list.length, lost: 0, job: 'support', target: '', through: false, struck: false, fuel: null, ...o }; };


const SP = await import('../module/helpers/ground-space.mjs'), I = await import('../module/helpers/tw-infantry.mjs'), C = await import('../module/helpers/tw-combat.mjs'), A2 = await import('../module/helpers/tw-air.mjs');
const bay = (id, arc, name, o = {}) => ({ id, arc, name, short: '10', medium: '10', long: '10', ext: '', heat: 10, ammo: '', ...o });
const vessel = (id, shipType, weapons) => reg(unit('naval_ship', { shipType, tonnage: 3500, structuralIntegrity: L(30), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 100, currentFuel: 100, initialFuel: 100 }, heatSinkType: 'double', weapons, armor: Object.fromEntries(['nose', 'left', 'right', 'aft', 'leftRear', 'rightRear'].map(k => [k, L(200)])), crew: { hits: 0 } }, id), id);
const union = vessel('Union', 'dropship_spheroid', [bay('n', 'nose', '2× PPC'), bay('l', 'left', '3× Large Laser'), bay('r', 'right', '2× Medium Laser')]), war = vessel('War', 'warship', [bay('c', 'nose', '4× Naval Laser 55', { capital: true, short: '22', medium: '22', long: '22', ext: '22' })]);
const jumper = mech('Jumper', { movement: { walk: 5, run: 8, jump: 5 } }), heavy = mech('Heavy'), foot = reg(unit('infantry', { weaponType: 'rifleBallistic' }, 'Foot'), 'Foot'), lrm = reg(unit('infantry', { weaponType: 'lrm' }, 'Lurms'), 'Lurms'), copter = tank('Copter', { movementType: 'vtol' });
const box = (id, actors, loc) => ({ id, parentId: '', name: id, type: 'mech', locationId: loc, personnel: [], units: actors.map(x => ({ actorId: x.id })) });
const co = reg(new MockDocument({ type: 'company', name: 'Co', flags: {}, system: { mtoe: [box('Lance', [jumper, heavy], union.id), box('Platoon', [foot], union.id), box('Rotor', [copter], union.id)], locations: [] } }), 'co');
const open = async (o = {}) => { await battle({ detail: false, ...o }); const c = game.combat; c.createEmbeddedDocuments = async (_t, l) => { for (const d of l) c.combatants.push({ id: d.actorId, actorId: d.actorId, actor: world.find(x => x.id === d.actorId), name: d.name, flags: d.flags, token: null }); }; await c.update({ 'flags.mech-foundry.air': { on: true, mode: 'quick', space: false, detail: false, planet: null, retreat: 'never', wings: {} } }); };
const ship = (x) => SP.shipsAbove(game.combat).find(e => e.actor === x);

console.log('Infantry and what flies');
{
  const sky = { ...v1 }; void sky; const up = (x, w) => I.reachesUp(x, w ?? I.platoonWeapon(x)); eq([up(foot), up(lrm), up(foot, { fieldGun: true }), I.reachesUp(heavy, {})], [false, true, true, true], 'rifles don\'t reach up, LRMs and field guns do, and everybody else has always');
  eq([C.targetBlock(foot, v1) !== null, C.targetBlock(lrm, v1)], [true, null], 'on the battle map too');
  const n = (x, range) => C.groundNumber(x, I.platoonWeapon(x), v1, { range }); eq([n(foot, 2).oor, n(lrm, 6).oor, n(lrm, 12).oor], [true, false, true], 'as far as their range goes');
  const aa = I.aimedUp({ ciType: { aa: true, range: 1, rows: [0, 2] } }); eq([I.reachesUp(foot, aa), aa.ciType.rows.length], [true, 10], 'an anti-aircraft weapon reaches as far as a missile then');
}
console.log('Ships');
{
  await open(); await G.joinNumbers(b, { count: 4, side: -1, name: 'Reds', order: 'hold' }); eq(SP.shipsReady().map(x => x.name), ['Union', 'War'], 'who could come');
  eq([await SP.joinShip(war, { deep: false }) !== '', await SP.joinShip(war, { deep: true }), await SP.joinShip(union, { deep: false })], [true, '', ''], 'a WarShip only in space, a DropShip in the air too'); eq([ship(war).deep, ship(union).deep, SP.canDo(ship(war)), SP.canDo(ship(union))], [true, false, ['bombard'], ['drop', 'land']], 'and what each can do from there');
}
console.log('From orbit');
{
  await SP.orderShip(ship(war), { type: 'bombard', target: by('Reds').id }); eq([ship(war).mission.type, ship(war).job], ['bombard', 'station'], 'she holds back up there'); dice.length = 0;
  const r = await G.resolveGround(); ok(r.notes.some(n => /^War fires from orbit at Reds: 4× Naval Laser 55/.test(n)) && r.notes.some(n => /^From orbit, War: /.test(n)), 'lasers land at once', r.notes); eq(SP.waits(G.groundBattle()), 5, 'then five rounds pass below: a turn in space is a minute'); const r2 = await G.resolveGround(); ok(!r2.notes.some(n => /orbit/.test(n)), 'nothing the round after');
  const hurt = []; dice.push(12); const on = await SP.impact({ ship: 'War', name: 'x', damage: 100, tn: 8, spread: 2, sector: 'center', at: 5 }, [{ e: { name: 'U', at: 5 }, list: [1, 2, 3] }, { e: { name: 'F', at: 9 }, list: [4] }, { e: { name: 'Far', at: 12 }, list: [5] }], async (x, n) => hurt.push([x, n])); eq([on.off, hurt], [0, [[1, 60], [2, 100], [3, 60], [4, 20]]], 'a fifth less for every hex, on friend and foe');
}
console.log('Dropped');
{
  await SP.orderShip(ship(union), { type: 'drop', box: '', sector: 'center', depth: 'near' }); const r = await G.resolveGround(); ok(r.notes.some(n => /^Union drops Lance, Platoon over the center sector/.test(n)), 'who is aboard falls, but for the VTOL', r.notes); eq([by('Lance').falls, by('Lance').at, by('Lance').list.length, ship(union).mission], [1, -8, 2, null], 'on the way down, and the order is carried out');
  eq(G.targetsOf(by('Reds'), G.entries().filter(e => e.name !== 'Blue'), G.groundBattle().terrain).filter(x => x.t.name === 'Lance').length, 0, 'nobody on the ground can aim at them as if they stood there'); const r2 = await G.resolveGround(); ok(r2.notes.some(n => /^Lance: down in the center sector/.test(n)), 'down a round later', r2.notes); eq([by('Lance').falls, G.unfit(jumper)], [0, 'in the battle already'], 'and in the battle');
  eq([SP.dropWhy(foot, true), SP.dropWhy(foot, false), SP.dropWhy(copter, false) !== '', SP.needsPack(heavy), SP.needsPack(jumper)], ['platoons can\'t drop from space', '', true, true, false], 'not everybody can, and some need a pack');
}
console.log('Landed');
{
  await SP.orderShip(ship(union), { type: 'land', sector: 'left' }); await G.resolveGround(); eq([by('Union').ship, by('Union').falls, by('Union').sector, ship(union)], [true, 1, 'left', undefined], 'she comes down, and is out of the air battle'); const r = await G.resolveGround(); ok(r.notes.some(n => /^Union: landed in the left sector/.test(n)), 'a round later she stands there', r.notes);
  for (const w of union.system.weapons) w.destroyed = false; // (a hard landing may have cost her a bay)
  await G.orderUnit(by('Union').id, { order: 'advance', to: 'center' }); eq([by('Union').order, by('Union').sector], ['hold', 'left'], 'and stays'); await G.joinCompany(co, 'Rotor', { from: by('Union'), side: 1, alone: true }); eq([by('Rotor').sector, by('Rotor').at], ['left', by('Union').at], 'who was still aboard comes out beside her');
  await G.joinNumbers(b, { count: 2, side: -1, sector: 'left', name: 'Near', order: 'advance' }); const fight = []; for (let i = 0; i < 5; i++) fight.push(...(await G.resolveGround()).notes); ok(fight.some(n => /Near hit by .*Union \(\d+ of \d+/.test(n)), 'she fires the bays that face them', fight.filter(n => /Near/.test(n))); ok(S.health(union).now < S.health(union).full || fight.every(n => !/^Union hit/.test(n)), 'and takes damage on her own sheet');
  eq(SP.shipBays(union).map(x => x.bay.id), ['l'], 'one half of a round ship faces the enemy'); eq(SP.shipBays(union, true).map(x => x.bay.id), ['n'], 'her nose points up');
  await G.orderUnit(by('Union').id, { order: 'withdraw' }); const off = await G.resolveGround(); ok(off.notes.some(n => /^Union lifts off/.test(n)), 'and can lift off again');
}
done('ground and space');
