/** WarShips, JumpShips and stations: capital armor, what breaks, point defense, screens, how they move. Run: node tests/warship.test.mjs [battles] [seed] */
import { MockDocument, cards, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks(), BATTLES = Number(process.argv[2]) || 40;
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const [S, F, T, A, P, X, W] = await Promise.all(['helpers/tw-ship', 'apps/ship-fire', 'helpers/tw-combat', 'helpers/tw-air', 'helpers/tw-space', 'helpers/tw-status', 'helpers/tw-workshop'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), bay = (id, arc, name, av, heat, more = {}) => ({ id, arc, name, heat: String(heat), short: String(av), medium: String(av), long: '', ext: '', capital: false, ammo: '', ...more });
const ARMOR = () => ({ nose: L(80), left: L(70), right: L(70), aft: L(60), aftLeft: L(65), aftRight: L(65) });
const ship = (id, side = 1, at = null, more = {}) => new Doc({ id, type: 'naval_ship', name: id, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', 'naval_ship'),
  shipType: 'warship', tonnage: 600000, armor: ARMOR(), structuralIntegrity: L(50), kfDrive: L(12), dockingCollars: 2, gravDecks: '100 m', movement: { safeThrust: 3, maxThrust: 5, heatSinks: 600 }, flight: { velocity: 3, altitude: 0, thrustSpent: 0, inAtmosphere: false },
  weapons: [bay('n', 'nose', 'NAC/20', 20, 60, { capital: true, ammo: 'NAC/20 ×20' }), bay('f', 'lwFront', 'NL55', 5, 85, { capital: true }), bay('b', 'leftBroadside', '2× Heavy N-Gauss', 60, 36, { capital: true }), bay('r', 'lwRear', '4× PPC', 40, 40)], ...more } });
const battle = (units, { round = 1, phase = 'Weapon Attack', air = {} } = {}) => { const list = units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name })); game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space: true, ...air } } }, getFlag: () => null, combatants: list, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } }; };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = messages.length = 0; game.combat = null; };

console.log('Capital armor');
{
  reset(); const hit = async (rolls, groups, o = {}, t = ship('Foe'), side = 'left') => { dice.length = 0; dice.push(...rolls); const r = await T.resolveDamageAgainst(t, side, groups, [], 'Foe', { air: { by: 'me', ...o } }); eq(dice.length, 0, '  every die used'); return { t, s: t.system, r, c: r.critResults.map(c => c.system) }; };
  let x = await hit([4], [60], { capital: true }); eq([x.s.armor.left.value, x.c], [64, []], 'a capital weapon of 6: 6 boxes, and no more than its threshold of 7'); x = await hit([4, 8, 5], [80], { capital: true }); eq([x.s.armor.left.value, x.c, x.s.weapons.filter(w => w.destroyed).map(w => w.id)], [62, ['Weapon'], ['f']], '8 is: the bay of the front side goes');
  x = await hit([7, 9, 5], [80], { capital: true }); eq([x.s.armor.aftLeft.value, x.s.weapons.filter(w => w.destroyed).map(w => w.id)], [57, ['b']], 'its broadside, behind the aft side'); x = await hit([10, 9, 5], [80], { capital: true }, ship('Foe'), 'left'); eq(x.s.weapons.filter(w => w.destroyed).map(w => w.id), ['r'], 'or an aft one');
  x = await hit([4], [40]); eq(x.s.armor.left.value, 66, 'standard weapons do a tenth'); battle([]); const t = ship('Foe'); for (const roll of [4, 4, 4]) await hit([roll], [4], {}, t); eq(t.system.armor.left.value, 69, 'three hits of 4 on one facing by the same attacker: 12, so 1'); await hit([4], [4], { by: 'you' }, t); eq(t.system.armor.left.value, 69, 'another starts over'); await hit([4], [5], { by: 'she' }, t); eq(t.system.armor.left.value, 68, '.5 counts up'); game.combat = null;
  x = await hit([4], [70]); eq(x.c, [], '70 standard points: not more than the full 70'); x = await hit([4, 2], [71]); eq(x.c, [], '71 are, and roll');
  x = await hit([6, 12], [80], { capital: true }, ship('Foe'), 'left'); eq([x.c, x.s.kfDrive.value], [['K-F Drive'], 11], 'the K-F drive'); x = await hit([5, 12], [80], { capital: true }); eq([x.c, x.s.crits.collars, x.s.crits.dockingCollar], [['Docking Collar'], 1, false], 'one of two collars'); await hit([5, 12], [80], { capital: true }, x.t); eq([x.s.crits.collars, x.s.crits.dockingCollar], [2, true], 'and then she can\'t dock'); eq(W.jobsOf(x.t).filter(j => j.key === 'collars').map(j => j.count), [2], 'both for the workshop');
  x = await hit([6, 11], [90], { capital: true }, ship('Foe'), 'front'); eq([x.c, x.s.crits.fcs], [['CIC'], 1], 'the CIC on the nose'); x = await hit([9, 11], [90], { capital: true }, ship('Foe'), 'rear'); eq([x.s.crits.thrusterLeft, x.s.armor.aftLeft.value], [1, 56], 'the thrusters aft');
  x = await hit([12, 3, 3], [100], { capital: true }, ship('Foe', 1, null, { armor: { ...ARMOR(), aft: L(2, 60) } })); eq([x.s.armor.aft.value, x.s.structuralIntegrity.value], [0, 46], 'through the armor: half of the rest into the structure'); x = await hit([12], [1100], { capital: true }, ship('Foe', 1, null, { armor: { ...ARMOR(), aft: L(0, 60) } })); eq([x.s.structuralIntegrity.value, X.unitDestroyed(x.t)], [0, true], 'until it is gone');
}

console.log('Point defense');
{
  reset(); const guns = (extra) => [bay('ams', 'nose', '4× Anti-Missile System', 12, 4, { ammo: 'Anti-Missile System ×48' }), bay('mg', 'nose', '10× Machine Gun', 20, 0, { ammo: 'Machine Gun ×100' }), bay('aft', 'aft', '4× Anti-Missile System', 12, 4, { ammo: 'Anti-Missile System ×48' }), ...extra ?? []];
  const s = ship('S', -1, { q: 0, r: 0, head: 0 }, { weapons: guns() }), foe = ship('Foe', 1, { q: 0, r: -5, head: 3 }, { weapons: [bay('lrm', 'nose', '4× LRM 20', 48, 24, { ammo: 'LRM 20 ×40' }), bay('kw', 'nose', 'Killer Whale', 4, 20, { capital: true, ammo: 'Killer Whale ×5' }), bay('n', 'nose', 'NAC/10', 10, 30, { capital: true })] }); battle([s, foe]);
  eq([S.isDefensive(s.system.weapons[0]), S.canDefend(s.system.weapons[1]), S.bayBlock(s, s.system.weapons[1])], [true, true, ''], 'anti-missile bays never fire at ships, machine guns do'); eq(S.pointDefense(s, 0).points, 12, '3 for each system that bears'); s.system.weapons[1].pd = true; eq([S.pointDefense(s, 0).points, S.pointDefense(s, 0, { capital: true }).points, S.pointDefense(s, 180).points, S.bayBlock(s, s.system.weapons[1])], [22, 32, 12, 'set to point defense'], 'half of a bay set to it, all of it against capital missiles');
  const o = { range: 5, angle: 0, side: 'front', atmo: 0, screen: false, other: 0 }; dice.push(2); await F.fireBays(foe, { actor: s, name: 'S' }, ['lrm'], o); eq([dice.length, s.system.armor.nose.value, s.system.weapons[0].ammo, S.shipTurn(s).heat], [0, 80, 'Anti-Missile System ×47', 4], 'a miss, and yet they fired'); dice.length = 0; game.combat.round = 2; s.system.flight.velocity = 0; dice.push(12, 7, 2, 7, 7, 7, 7, 7); await F.fireBays(foe, { actor: s, name: 'S' }, ['lrm'], o); eq([s.system.armor.nose.value, dice.length], [77, 0], '48 less 22: 26, in six groups');
  dice.push(9, 7, 2, 2); await F.fireBays(foe, { actor: s, name: 'S' }, ['kw'], o); ok(/Point defense/.test(JSON.stringify(cards.at(-1) ?? messages.at(-1))), 'a capital missile is 1 harder for each 10 points'); eq(S.pointDefense(s, 0).points, 12, 'the machine guns are used up this turn'); dice.length = 0;
  s.system.weapons[0].name = '14× Anti-Missile System'; dice.push(12); await F.fireBays({ ...foe }, { actor: s, name: 'S' }, [], o); game.combat.round = 3; const was = s.system.armor.nose.value; dice.length = 0; dice.push(12); await F.fireBays(foe, { actor: s, name: 'S' }, ['kw'], o); eq([s.system.armor.nose.value, dice.length], [was, 0], 'as much as it does: all of it is shot down');
}

console.log('Screens');
{
  reset(); const s = ship('S', 1, { q: 0, r: 0, head: 0 }, { weapons: [bay('n', 'nose', 'NAC/20', 20, 60, { capital: true }), bay('sc', 'nose', '2× Screen Launcher', 15, 20, { capital: true, ammo: 'Screen Launcher ×5' })] }), foe = ship('Foe', -1, { q: 0, r: -6, head: 3 }), jet = ship('Near', -1, { q: 0, r: -3, head: 3 }); battle([s, foe, jet]);
  eq(F.bayRows(s, foe, { range: 6, angle: 0, side: 'front', atmo: 0, screen: false, other: 0 }).rows.map(r => r.id), ['n'], 'a screen launcher is no gun'); eq([await P.layScreen(s, 'sc', { q: 0, r: 0 }), await P.layScreen(s, 'sc', { q: 0, r: -7 }), await P.layScreen(s, 'sc', { q: 0, r: 3 })], [false, false, false], 'not here, nor too far, nor behind'); const open = F.shipNumber(s, jet, A.airShot(s, jet));
  dice.push(7, 7); await P.layScreen(s, 'sc', { q: 0, r: -3 }); eq([A.screensOf(), s.system.weapons[1].ammo, jet.system.armor.nose.value, S.shipTurn(s).heat], [[{ q: 0, r: -3, n: 2 }], 'Screen Launcher ×3', 77, 20], 'two canisters: 30 points to who is there'); eq([A.airShot(s, foe).why, F.shipNumber(s, jet, A.airShot(s, jet)) - open], ['A screen is in the way.', 3], 'no shot through, into it 3 harder'); ok(P.screenBays(s)[0].why, 'once a turn');
  dice.push(6); await A.airEndPhase(game.combat); eq(A.screensOf().length, 1, 'it stays on a 6'); dice.push(7); await A.airEndPhase(game.combat); eq(A.screensOf(), [], 'and is gone on a 7');
}

console.log('JumpShips and stations');
{
  reset(); const j = ship('J', 1, {}, { shipType: 'jumpship', civilian: true, movement: { safeThrust: 0, maxThrust: 0, heatSinks: 100 }, flight: { velocity: 0 } }), plan = (a, p) => A.flightPlan(a, A.airState(a), p, { space: true }); battle([j], { phase: 'Movement' }); let r = 1; const turn = async (p) => { await A.flyPlan(j, p, { space: true }); game.combat.round = ++r; return A.airState(j).bank; };
  eq([await turn({}), await turn({}), await turn({}), await turn({ moves: ['L'] }), await turn({})], [0.2, 0.4, 0.6, 0.6, 0.8], 'as in the example: 0.2 a turn, nothing in the turn it turns'); eq([A.airState(j).head, plan(j, { velocity: 1 }).error, plan(j, { velocity: 2 }).error !== '', plan(j, { velocity: 1, moves: ['F', 'L'] }).error], [5, '', true, 'Not in the turn it changes its velocity.'], 'then a point of velocity'); eq([await turn({ velocity: 1, moves: ['F'] }), j.system.flight.velocity, A.airState(j).q], [0, 1, -1], 'spent'); ok(plan(j, { moves: ['F'], evade: true }).error && plan(j, { moves: ['F', 'L', 'L'] }).error, 'no evading, and one hexside');
  const st = (civilian) => ship('St', 1, { bank: 0 }, { shipType: 'station', civilian, movement: { safeThrust: 0 }, flight: { velocity: 0 } }); let a = st(true); battle([a], { phase: 'Movement' }); ok(plan(a, { velocity: 1 }).error && plan(a, { moves: ['L'] }).error, 'a civilian station can\'t even turn at once'); A.airState(a).bank = 0.8; eq([plan(a, { moves: ['L'] }).error, plan(a, { moves: ['L'] }).bank], ['', 0], 'after five turns it can'); a = st(false); battle([a], { phase: 'Movement' }); eq(plan(a, { moves: ['R'] }).error, '', 'a military one every turn');
}

console.log(`${BATTLES} battles of two WarShips`);
{
  let seed = Number(process.argv[3]) || 7; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 2147483648, Was = globalThis.Roll; globalThis.Roll = class { constructor(f) { this.n = Number(f[0]); } async evaluate() { const l = Array.from({ length: this.n }, () => 1 + Math.floor(rnd() * 6)); this.total = l.reduce((a, b) => a + b, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } };
  const rounds = [], bad = []; let over = 0, broke = 0;
  for (let n = 0; n < BATTLES; n++) {
    reset(); const a = ship('A', 1), b = ship('B', -1); battle([a, b]); let k = 1;
    for (; k <= 80 && !X.unitDestroyed(a) && !X.unitDestroyed(b); k++) {
      game.combat.round = k; for (const [x, y] of [[a, b], [b, a]]) { const o = { range: 5 + Math.floor(rnd() * 15), angle: '', side: ['front', 'left', 'right', 'rear'][Math.floor(rnd() * 4)], atmo: 0, screen: false, other: 0 }, { rows } = F.bayRows(x, y, o); await F.fireBays(x, { actor: y, name: y.name }, [...F.bestBays(rows, S.shipSinks(x))], o); }
      for (const x of [a, b]) { const s = x.system; for (const v of Object.values(s.armor)) if (!Number.isInteger(v.value) || v.value < 0 || v.value > v.max) bad.push(JSON.stringify(s.armor)); if (!Number.isInteger(s.structuralIntegrity.value) || s.structuralIntegrity.value < 0) bad.push('SI'); if (S.shipTurn(x).heat > S.shipSinks(x)) bad.push('heat'); }
    }
    if (k <= 80) over++; rounds.push(k); broke += Object.values(a.system.crits).reduce((t, v) => t + Number(v), 0) + Object.values(b.system.crits).reduce((t, v) => t + Number(v), 0);
  }
  globalThis.Roll = Was; rounds.sort((a, b) => a - b); eq(bad.slice(0, 2), [], 'armor, structure and heat keep to their bounds'); ok(over > BATTLES / 2, `${over} decided, half of them by turn ${rounds[Math.floor(rounds.length / 2)]}; ${(broke / BATTLES / 2).toFixed(1)} systems hit in each ship`);
}
done('WarShip');
