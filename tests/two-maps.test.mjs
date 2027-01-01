/** Bombs of all kinds, rows of hexes, and quick battles on two maps. Run: node tests/two-maps.test.mjs */
import { MockDocument, cards, checks, dice, warnings } from './support/foundry-mock.mjs';
import { clear, place, region, scene, unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
const Queued = globalThis.Roll; globalThis.Roll = class extends Queued { async evaluate() { if (!dice.length) dice.push(/^1d/.test(this.formula) ? 3 : 7); return super.evaluate(); } };
const B = await import('../module/helpers/tw-bombs.mjs'), R = await import('../module/helpers/tw-air-runs.mjs'), S = await import('../module/helpers/tw-supplies.mjs');
console.log('Bombs');
const sys = { bombs: 2, clusterBombs: 3, laserBombs: 1, bombLoad: 2, clusterLoad: 4 };
eq([B.bombCount(sys), B.takeBombs(B.bombsHeld(sys), 4), B.takeBombs(B.bombsHeld(sys), { cluster: 9, laser: 1 }, 3)], [6, { he: 2, cluster: 2, laser: 0 }, { he: 0, cluster: 3, laser: 0 }], 'a number takes high explosive first, a choice what is asked for, no more than there are or may be');
eq(B.bombWrite(sys, { cluster: 2 }), { 'system.clusterBombs': 1, 'system.clusterLoad': 4 }, 'only what goes is written, and the load stays'); eq(B.bombText({ he: 1, cluster: 2 }), '1 bomb, 2 cluster bombs', 'in words');
eq(S.ammoNeeds({ type: 'aerospace_fighter', system: { ...sys, weapons: [] } }).map(n => [n.name, n.missing]), [['Cluster Bomb', 1]], 're-arming asks for the kind that is missing');
const store = [{ name: 'Bomb', tons: 5, id: 'a', group: 'g' }, { name: 'Cluster Bombs', tons: 5, id: 'b', group: 'g' }];
eq([S.stockFor('Cluster Bomb', store)?.id, S.stockFor('Bomb', store)?.id, S.stockFor('Laser-Guided Bomb', store)], ['b', 'a', null], 'and is served from its own stock');
eq([R.rowOf(3, 5), R.rowOf(9, 5), R.rowOf(40, 99), R.rowOf(2, 1)], [3, 5, 10, 1], 'a bomb for every hex of a row, ten at most');
const row = R.loadOut({ he: 3, cluster: 1, laser: 0 }, { x: 0, y: 0 }, 0, 3, 100); eq(row.map(b => [b.kind, b.at]), [['he', 0], ['he', 1], ['he', 2], ['cluster', 0]], 'one for each hex, then a second');
ok(row[0].p.y !== row[1].p.y && Math.abs(Math.abs(row[1].p.y - row[0].p.y) - 100) < 1e-6, 'a hex apart along its way');
const Q = await import('../module/helpers/tw-air-quick.mjs'), W = await import('../module/helpers/tw-wing-runs.mjs'), D = await import('../module/helpers/tw-air-detail.mjs');
Math.random = () => 0;
const L = (v, max = v) => ({ value: v, max }), world = [];
Object.assign(scene, { dimensions: { sceneX: -1500, sceneY: -1500, sceneWidth: 3000, sceneHeight: 3000, sceneRect: { x: -1500, y: -1500, width: 3000, height: 3000 } } });
scene.createEmbeddedDocuments = async () => [];
globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null;
Object.assign(game.actors, { get: (id) => world.find(a => a.id === id), filter: (f) => world.filter(f), find: (f) => world.find(f) });
const gun = (id, damage, heat, o = {}) => ({ id, name: id, location: 'Nose', damage, heat, aeroRange: 'medium', ...o });
const jet = (id, o = {}) => { const a = unit('aerospace_fighter', { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 10, type: 'single' }, bombs: 4, fuel: 400, fuelMax: 400, heat: { value: 0 },
  armor: { nose: L(60), leftWing: L(44), rightWing: L(44), aft: L(36) }, flight: { velocity: 5, altitude: 5 }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [gun('Large Laser', 8, 8), gun('PPC', 8, 10), gun('AC/10', 8, 3, { ammoType: 'AC/10', ammo: 10 })], ...o }, id); a.id = id; a.uuid = `A.${id}`; a.prototypeToken = { disposition: 1 }; world.push(a); return a; };
const battle = (air = {}, round = 1) => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: true, round, phaseName: 'Weapon Attack', combatants: [], flags: { 'mech-foundry': { air: { on: true, mode: 'quick', retreat: 'never', wings: {}, ...air } } }, getFlag: () => null }); };
const wing = (id) => game.combat.flags['mech-foundry'].air.wings[id], entry = (id) => Q.quickEntries().find(e => e.id === id);
const mech = (name, x, y) => { const a = unit('mech', { tonnage: 75, movement: { walk: 4 } }, name), t = place(a, x, y, { disposition: -1 }); return Object.assign(a, { doc: t.document }); };
const lost = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.max - x.value, 0);
const squad = (list, o = {}) => { game.combat.flags['mech-foundry'].air.wings.w = { name: 'Vipers', uuid: list[0].uuid, members: list.map(a => a.uuid), worns: {}, spents: {}, states: {}, side: 1, count: list.length, lost: 0, job: 'support', target: '', through: true, struck: false, fuel: null, head: 0, ...o }; return 'w'; };
const at = (...spots) => async () => { const s = spots.shift(); return s ? { x: s[0] * 100, y: s[1] * 100, ...(s[2] === undefined ? {} : { rotation: s[2] }) } : null; };
const L2 = await import('../module/helpers/tw-layers.mjs');
{
  clear(); battle(); const v = jet('Viper', { bombs: 2, clusterBombs: 3, laserBombs: 1 }), id = squad([v]), one = mech('Atlas', 0, -0.5), two = mech('Bull', 0, -1.5), near = mech('Crab', 1, -2), lit = mech('Stalker', 0, -2.5);
  lit.flags['mech-foundry'] = { ...(lit.flags['mech-foundry'] ?? {}), tagged: { key: 'C:1', by: 'x' } };
  eq(W.bombsOf(entry(id), entry(id).list[0]), 6, 'six bombs of three kinds');
  const plan = await W.planRuns(entry(id), 'bomb', { hexes: 3, placeAt: at([0, 0]) });
  eq([plan[0].hexes, plan[0].what], [3, '2 bombs, 3 cluster bombs, 1 laser-guided bomb over 3 hexes'], 'a row of three with two in each');
  dice.push(...Array(400).fill(11)); const r = await W.wingAttacks(entry(id), plan); dice.length = 0;
  eq([v.system.bombs, v.system.clusterBombs, v.system.laserBombs, v.system.clusterLoad], [0, 0, 0, 3], 'all gone from the sheet, and noted for re-arming');
  ok(/6 of 6 on their hexes, on 7–9\+/.test(r.notes[0]) && lost(one) > 0 && lost(two) > 0, 'every one on its hex, the laser-guided one 2 easier where TAG marks a unit', r.notes[0]); eq(lost(near) % 5, 0, 'cluster bombs reach next door');
  const only = squad([jet('Kite', { bombs: 2, clusterBombs: 3 })]); eq((await W.planRuns(entry(only), 'bomb', { load: 'cluster', placeAt: at([0, 0]) }))[0].what, '3 cluster bombs', 'one kind only, if so ordered');
}
console.log('Two maps');
{
  clear(); battle(); squad([jet('Low 1')], { through: false, job: 'intercept' }); eq([entry('w').deep, L2.bothMaps()], [false, false], 'a battle in the air');
  await L2.addLayer(true); eq([L2.bothMaps(), entry('w').deep, wing('w').low, game.combat.flags['mech-foundry'].air.planet], [true, false, true, 15], 'space is added above it, and everybody stays');
  const wings = game.combat.flags['mech-foundry'].air.wings, add = (id, side, o = {}) => { const a = jet(id); wings[id] = { ...wings.w, name: id, uuid: a.uuid, members: [a.uuid], side, low: false, ...o }; };
  add('high', 1); add('foe', -1); add('foeLow', -1, { low: true });
  eq(Q.jobTargets(entry('high'), Q.quickEntries()).map(e => e.id), ['foe'], 'each fights those on its own map');
  await Q.setLayer(entry('high'), true); eq(entry('high').goes, 'air', 'one is sent down');
  const r = await Q.resolveQuick();
  ok(r.notes.some(n => /high: down in the air/.test(n)), 'it is there after the round', r.notes.join(' | ')); eq([entry('high').deep, entry('high').goes, wing('high').low], [false, '', true], 'and on the other map');
  ok(!r.notes.some(n => /— (high|foe):/.test(n)) && r.notes.some(n => /— (Vipers|foeLow):/.test(n)), 'nobody could shoot at it on the way', r.notes.join(' | '));
  const clock = () => game.combat.flags['mech-foundry'].air.clock; eq(clock(), 1, 'a round of 10 seconds has gone by'); wings.back = { ...wings.foe, name: 'back', side: 1 };
  const quiet = []; for (let i = 0; i < 5; i++) quiet.push(...(await Q.resolveQuick())?.notes ?? []); ok(!quiet.some(n => /In space/.test(n)), 'five more without a turn in space', quiet.slice(0, 3)); eq(clock(), 6, 'six make a minute');
  const sixth = await Q.resolveQuick(); ok(sixth.notes.some(n => /In space, a turn of a minute|(back|foe) \d/.test(n)), 'and then space has its turn', sixth.notes); delete wings.back;
  const prop = jet('Prop', { conventional: true }); wings.prop = { ...wings.w, name: 'prop', uuid: prop.uuid, members: [prop.uuid] }; await Q.setLayer(entry('prop'), true);
  eq([entry('prop').goes, warnings.at(-1)], ['', 'A conventional fighter can\'t fly in space.'], 'propellers stay below'); eq(await L2.addLayer(true, { all: true }), false, 'and keep the others from being taken up all at once');
  delete wings.prop; eq([await L2.addLayer(false, { all: true }), L2.bothMaps(), entry('foe').deep], [true, false, false], 'everybody down: one map again');
}
done('bomb and two-map');
