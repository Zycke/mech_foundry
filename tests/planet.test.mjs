/** A planet on the space map: gravity, the edge of the atmosphere, the air, shots through it. Run: node tests/planet.test.mjs */
import { MockDocument, cards, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const [P, SP, A, F, X, AE] = await Promise.all(['helpers/tw-planet', 'helpers/tw-space', 'helpers/tw-air', 'apps/ship-fire', 'helpers/tw-status', 'helpers/tw-aero'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), make = (id, type, side, at, system) => new Doc({ id, type, name: id, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', type), ...system } });
const bay = (id, arc) => ({ id, arc, name: 'PPC', heat: '10', short: '10', medium: '10', long: '', ext: '', capital: false, ammo: '' });
const ship = (id, side, at, more = {}) => make(id, 'naval_ship', side, at, { shipType: 'dropship_spheroid', tonnage: 6000, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, structuralIntegrity: L(20), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 60 }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [bay('n', 'nose'), bay('l', 'leftFront'), bay('r', 'rightFront'), bay('rr', 'rightRear'), bay('a', 'aft')], ...more });
const jump = (id, side, at, more = {}) => ship(id, side, at, { shipType: 'jumpship', tonnage: 152000, civilian: true, dockingCollars: 3, armor: { nose: L(6), left: L(6), right: L(6), aft: L(6), aftLeft: L(6), aftRight: L(6) }, structuralIntegrity: L(1), movement: { safeThrust: 0, heatSinks: 100 }, flight: { velocity: 0 }, ...more });
const jet = (id, side, at, more = {}) => make(id, 'aerospace_fighter', side, at, { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(8), armor: { nose: L(60), leftWing: L(40), rightWing: L(40), aft: L(30) }, heatSinks: { count: 10, type: 'single' }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [], crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...more });
const battle = (units, { round = 1, phase = 'Weapon Attack' } = {}) => { const list = units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } })); game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space: true, planet: 10 } } }, getFlag: () => null, combatants: list, async update() {} }; };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = messages.length = 0; }, flown = (...l) => { for (const a of l) a.flags['mech-foundry'].air.done = `C:${game.combat.round}`; }, said = () => JSON.stringify([cards.at(-1), messages.at(-1)]);

const at = (a) => { const s = A.airState(a); return s && [s.q, s.r, s.head]; }, turn = () => { game.combat.round++; };
console.log('Where things are');
{
  reset(); battle([]); eq([[0, 9], [0, 10], [0, 11], [0, 14], [0, 15], [1, 10], [-1, 11], [4, 8]].map(([q, r]) => A.zoneOf({ q, r })), ['space', 'interface', 'air', 'air', 'ground', 'interface', 'interface', 'interface'], 'the rows, all along the map'); eq([10, 11, 12, 13, 14, 15].map(r => A.safeSpeed({ q: 0, r })), [15, 12, 9, 6, 3, 2], 'how fast is safe there (p. 80)');
}

console.log('Gravity');
{
  reset(); const f = jet('F', 1, { r: 2 }), far = jet('Far', 1, { r: -1 }), st = jump('St', 1, { r: 5 }, { shipType: 'station' }), j = jump('J', 1, { r: 0 }); battle([f, far, st, j], { phase: 'End' }); await P.gravityEndPhase(game.combat); eq([at(f), at(far), at(st), at(j)].map(x => x[1]), [3, -1, 5, 1], 'ten hexes from the air it pulls everybody a hex; stations are in orbit');
  Object.assign(A.airState(f), { r: 9 }); f.system.flight.velocity = 3; dice.push(5); await P.gravityEndPhase(game.combat); eq([at(f)[1], f.system.flight.velocity], [10, 3], 'into the interface: a Control Roll'); Object.assign(A.airState(f), { r: 9 }); dice.push(3, 7, 7); await P.gravityEndPhase(game.combat); eq([at(f)[1], f.system.flight.velocity, f.system.armor.nose.value], [9, 0, 50], 'failed by 2: 10 damage, and it stops');
  Object.assign(A.airState(j), { r: 9 }); await P.gravityEndPhase(game.combat); ok(X.unitDestroyed(j), 'a JumpShip breaks up');
}

console.log('In and out');
{
  reset(); const f = jet('F', 1, { r: 8, head: 3 }, { flight: { velocity: 4, altitude: 0 } }), plan = (a, p) => A.flightPlan(a, A.airState(a), p, { space: true }); battle([f], { phase: 'Movement' });
  ok(/Into the atmosphere/.test(plan(f, { moves: ['F', 'F'] }).warn.join()), 'the plan says so'); dice.push(12); await A.flyPlan(f, { moves: ['F', 'F', 'F', 'F'] }); eq([at(f), f.system.flight.inAtmosphere], [[0, 12, 3], true], 'in, and on through the air'); await P.gravityEndPhase(game.combat); eq([at(f)[1], f.system.flight.velocity], [12, 3], 'the air takes a point of velocity; flying, it doesn\'t fall');
  turn(); eq([plan(f, { velocity: 5 }).thrust, plan(f, { velocity: 2 }).thrust, plan(f, { roll: true }).error], [4, 1, 'No rolling over in the air.'], 'faster costs double'); f.system.flight.velocity = 12; f.system.structuralIntegrity = L(20); dice.push(7, 7, 7, 7); await A.flyPlan(f, { velocity: 12, moves: Array(3).fill('F') }); eq(A.airState(f).r, 12, '(all of it has to be flown)'); dice.length = 0;
  Object.assign(f.flags['mech-foundry'].air, { r: 11, head: 0 }); f.system.flight.velocity = 2; f.system.thrust = { safe: 2, max: 3 }; ok(/thrust of 4/.test(plan(f, { moves: ['F', 'F'] }).error), 'back into space needs a thrust of 4'); f.system.thrust = { safe: 6, max: 9 }; await A.flyPlan(f, { moves: ['F', 'F'] }); eq([at(f)[1], f.system.flight.inAtmosphere], [9, false], 'and then it is out');
  // Too fast, and out of control.
  turn(); Object.assign(f.flags['mech-foundry'].air, { r: 11, head: 3 }); f.system.flight.velocity = 3; f.system.armor.nose = L(60); f.system.flight.inAtmosphere = true; dice.push(7, 7); await A.flyPlan(f, { velocity: 3, moves: ['F', 'F', 'F'] }); eq([at(f)[1], f.system.armor.nose.value], [14, 60], 'velocity 3 is safe in the lowest row'); turn(); Object.assign(f.flags['mech-foundry'].air, { r: 13, head: 1, q: 0 }); f.system.flight.velocity = 5; dice.length = 0; dice.push(7, 7); await A.flyPlan(f, { velocity: 5, moves: ['F', 'R', 'R', 'F', 'L', 'F', 'F', 'F'] }); dice.length = 0;
  const g = jet('G', 1, { r: 9, head: 3 }, { flight: { velocity: 1, altitude: 0 } }); g.system.conditions.outOfControl = true; battle([g], { phase: 'Movement' }); dice.push(7, 7); await A.flyRandom(g); eq([X.unitDestroyed(g), dice.length <= 1], [true, true], 'out of control at velocity 1: 250 points');
}

console.log('Ships');
{
  reset(); const s = ship('S', 1, { r: 12, head: 3 }, { flight: { velocity: 1, altitude: 0, inAtmosphere: true } }), w = ship('W', 1, { q: 4, r: 8 }, { shipType: 'dropship_aerodyne', flight: { velocity: 0, altitude: 0, inAtmosphere: true } }); battle([s, w], { phase: 'Movement' }); dice.push(4); await A.flyPlan(s, { moves: ['F'] }); eq([at(s)[1], s.system.conditions.outOfControl], [13, true], 'a round ship with her nose down has to roll'); s.system.conditions.outOfControl = false;
  s.system.flight.velocity = 0; A.airState(s).head = 0; Object.assign(A.airState(w), { r: 10 }); await P.gravityEndPhase(game.combat); eq([at(s)[1], at(w)[1]], [13, 11], 'she can stand on her drive; one with wings falls'); turn(); eq(A.flightPlan(s, A.airState(s), {}, { space: true }).thrust, 2, 'for 2 thrust'); s.system.crits.engine = 6; await P.gravityEndPhase(game.combat); eq(at(s)[1], 14, 'without one she falls too'); await P.gravityEndPhase(game.combat); eq([A.inSpace(s), A.airState(s)?.entering, s.system.flight.altitude], [false, true, 10], 'and from the ground row she is on the air map, at altitude 10');
  const v = jump('V', 1, { r: 9, head: 3 }, { shipType: 'warship', movement: { safeThrust: 3, heatSinks: 100 }, flight: { velocity: 1 }, structuralIntegrity: L(50), armor: { nose: L(80), left: L(70), right: L(70), aft: L(60), aftLeft: L(65), aftRight: L(65) } }); battle([v], { phase: 'Movement' }); eq(P.reentryMods(v).map(m => m.value), [10], 'a WarShip: 10 harder'); dice.push(12, 7, 7); await A.flyPlan(v, { moves: ['F'] }); eq([at(v)[1], v.system.flight.velocity], [9, 0], '12 isn\'t enough');
}

console.log('Shots');
{
  reset(); const a = ship('A', 1, { r: 9, head: 3 }), b = ship('B', -1, { r: 12, head: 0 }), c = ship('C', -1, { r: 10, head: 0 }), f = jet('F', 1, { r: 9, head: 3 }, { weapons: [{ id: 'l', name: 'Laser', location: 'Nose', damage: 8, heat: 8, aeroRange: 'long' }] }); battle([a, b, c, f]);
  let s = A.airShot(a, b); eq([s.hexes, s.range, s.capitalOnly], [3, 3 + 6 + 6, true], 'the edge counts for 3, air for 6 each'); eq(AE.aeroAttackMods(a, b).find(m => m.key === 'air').value, 4, 'and +2 for each hex of air'); a.system.weapons.push({ ...bay('cap', 'nose'), capital: true, medium: '10', long: '10' }); const rows = Object.fromEntries(F.bayRows(a, b, { range: s.range, angle: '', side: 'front', atmo: 0, screen: false, other: 0 }).rows.map(r => [r.id, r.why]));
  ok(/capital/.test(rows.n) && !rows.cap, 'only capital weapons reach through'); ok(/Only capital/.test(A.airShot(f, b).why), 'a fighter\'s don\'t'); s = A.airShot(f, c); eq([s.range, s.why], [3, ''], 'but into the edge itself they do'); eq([A.airShot(b, a).range, AE.aeroAttackMods(b, a).find(m => m.key === 'air').value], [15, 4], 'as far out as in');
}
done('planet');
