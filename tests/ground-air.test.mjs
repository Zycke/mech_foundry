/** Air support in ground battles that are worked out. Run: node tests/ground-air.test.mjs */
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

console.log('Who supports whom');
{
  await battle(); eq([A.withAir(game.combat), A.squadrons(game.combat)], [false, []], 'no air battle, no support');
  await sky(); squad('Vipers', [v1, v2]); squad('High', [jet('High 1')], { low: false }); eq(A.squadrons(game.combat).map(e => [e.name, e.mission.type]), [['Vipers', 'strike'], ['High', 'strike']], 'the squadrons of the encounter');
  await Q.orderWing('Vipers', { mission: { type: 'bomb', target: by('Red').id } }); eq(A.missions(game.combat, G.entries()), [], 'one that hasn\'t got through attacks nobody'); await A.airRound(game.combat);
  const m = A.missions(game.combat, G.entries()); eq(m.map(x => [x.e.name, x.mission.type, x.t.name]), [['Vipers', 'bomb', 'Red'], ['High', 'strike', 'Red']], 'after the round in the air they go for the one they were sent at, or one in front');
}
console.log('The attack');
for (const detail of [false, true]) {
  await sky(detail); squad('Vipers', [v1, v2]); v1.system.bombs = v2.system.bombs = 4; await Q.orderWing('Vipers', { mission: { type: 'dive', target: by('Red').id } });
  const fuel = v1.system.fuel, r = await G.resolveGround(); ok(r.notes.some(n => /^Vipers, dive-bombing Red: \d of 8 on target \(8 bombs\)/.test(n)), `${detail ? 'detailed' : 'simple'}: every bomb in the dive`, r.notes);
  eq([v1.system.bombs, v2.system.bombs, v1.system.fuel < fuel], [0, 0, true], 'they are gone from the sheets, and so is the fuel'); ok(r.notes.some(n => /^Red .*hit from the air: \d+ damage/.test(n)), 'the unit took it'); eq(wings().Vipers.through, false, 'and they are on their way back');
  await Q.orderWing('Vipers', { mission: { type: 'strike', target: '' } }); const ammo = v1.system.weapons[1].ammo, r2 = await G.resolveGround(); ok(r2.notes.some(n => /^Vipers, striking Red: \d+ of \d+ hit/.test(n)) && v1.system.weapons[1].ammo === ammo - 1, 'a strike spends a round of ammunition', r2.notes);
}
eq(A.squadrons({ ...game.combat }).length, 0, 'only those of the encounter being fought'); await Q.orderWing('Vipers', { mission: { type: 'dive', target: '' } }); eq(A.squadrons(game.combat)[0].mission.type, 'strike', 'out of bombs they strike');
console.log('Flak');
{
  await sky(); squad('Vipers', [v1, v2]); await G.orderUnit(by('Red').id, { aa: true }); ok(by('Red').aa, 'told to fire at aircraft');
  let hit = false; for (let i = 0; i < 6 && !hit; i++) { const r = await G.resolveGround(); hit = r.notes.some(n => /^Vipers under fire from the ground: \d/.test(n)); ok(!r.notes.some(n => /^Blue hit by Red/.test(n)) || !wings().Vipers.count, 'then it doesn\'t fire at the ground', r.notes); if (!A.squadrons(game.combat)[0]?.planes) break; }
  ok(hit, 'and hits them sooner or later'); await G.orderUnit(by('Red').id, { aa: false }); const r = await G.resolveGround(); ok(!r.notes.some(n => /under fire from the ground/.test(n)), 'told to leave them alone it does');
}
eq([A.airLosses(game.combat)[1], flag().log.length > 1, flag().log[0].to === flag().round], [0, true, true], 'the report is kept round by round, with who was lost');
console.log('Shots and damage of the same round');
eq(U.passOn([{ id: 'x', ammo: 0, destroyed: true }, { id: 'y', ammo: 5 }], [{ id: 'x', ammo: 9 }, { id: 'y', ammo: 5 }], [{ id: 'x', ammo: 8 }, { id: 'y', ammo: 4, jammed: true }]), [{ id: 'x', ammo: 0, destroyed: true }, { id: 'y', ammo: 4, jammed: true }], 'a weapon knocked out stays so, though it still fired');
done('air support');
