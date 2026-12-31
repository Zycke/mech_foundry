/** Tele-operated missiles on the space map: firing, flying, striking, being shot at. Run: node tests/missiles.test.mjs */
import { MockDocument, cards, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const [S, F, T, A, P, X, W, M] = await Promise.all(['helpers/tw-ship', 'apps/ship-fire', 'helpers/tw-combat', 'helpers/tw-air', 'helpers/tw-space', 'helpers/tw-status', 'helpers/tw-workshop', 'helpers/tw-missiles'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), bay = (id, arc, name, av, heat, more = {}) => ({ id, arc, name, heat: String(heat), short: String(av), medium: String(av), long: '', ext: '', capital: false, ammo: '', ...more });
const ARMOR = () => ({ nose: L(80), left: L(70), right: L(70), aft: L(60), aftLeft: L(65), aftRight: L(65) });
const ship = (id, side = 1, at = null, more = {}) => new Doc({ id, type: 'naval_ship', name: id, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', 'naval_ship'),
  shipType: 'warship', tonnage: 600000, armor: ARMOR(), structuralIntegrity: L(50), kfDrive: L(12), dockingCollars: 2, gravDecks: '100 m', movement: { safeThrust: 3, maxThrust: 5, heatSinks: 600 }, flight: { velocity: 3, altitude: 0, thrustSpent: 0, inAtmosphere: false },
  weapons: [bay('n', 'nose', 'NAC/20', 20, 60, { capital: true, ammo: 'NAC/20 ×20' }), bay('f', 'lwFront', 'NL55', 5, 85, { capital: true }), bay('b', 'leftBroadside', '2× Heavy N-Gauss', 60, 36, { capital: true }), bay('r', 'lwRear', '4× PPC', 40, 40)], ...more } });
const battle = (units, { round = 1, phase = 'Weapon Attack', air = {} } = {}) => { const list = units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name })); game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space: true, ...air } } }, getFlag: () => null, combatants: list, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } }; };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = messages.length = 0; game.combat = null; };

globalThis.fromUuidSync = (u) => [...game.actors].find(a => a.uuid === u) ?? null;
const tele = (n = 1) => bay('t', 'nose', `${n > 1 ? `${n}× ` : ''}Tele-operated Missile (Kraken T)`, 10 * n, 50, { capital: true, ammo: 'Kraken (Tele-Operated) ×4' }), jet = (id, side, at) => { const a = ship(id, side, at, { thrust: { safe: 6, max: 9 }, armor: { nose: L(60), leftWing: L(40), rightWing: L(40), aft: L(30) }, tonnage: 50, structuralIntegrity: L(8), crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [{ id: 'g', name: 'Gauss Rifle', location: 'Nose', damage: 15, heat: 1, aeroRange: 'long' }] }); a.type = 'aerospace_fighter'; return a; };
const one = () => A.missilesOf()[0], stand = () => A.missileUnits()[0].actor, phase = (p, r) => { game.combat.phaseName = p; if (r) game.combat.round = r; };

console.log('Firing one');
{
  reset(); const s = ship('S', 1, { q: 0, r: 0, head: 0 }, { weapons: [tele(), bay('n', 'nose', 'NAC/20', 20, 60, { capital: true })] }), foe = ship('Foe', -1, { q: 0, r: -8, head: 3 }); battle([s, foe]); eq([S.isTele(s.system.weapons[0]), S.isTele(s.system.weapons[1]), S.capitalMissile('Barracuda')], [true, false, ['Barracuda', 2, 11]], 'which bays are');
  eq(F.bayRows(s, foe, { range: 8, angle: 0, side: 'front', atmo: 0, screen: false, other: 0 }).rows.map(r => r.id), ['n'], 'on the space map it isn\'t fired at a target'); await M.launchMissile(s, 't'); const m = one(); eq([m.name, m.q, m.r, m.head, m.velocity, m.fuel, m.damage, m.side, s.system.weapons[0].ammo, S.shipTurn(s).heat], ['Kraken-T', 0, 0, 0, 3, 25, 100, 1, 'Kraken (Tele-Operated) ×3', 50], 'in her hex, with her heading and velocity, 25 fuel');
  eq([await M.launchMissile(s, 't'), A.hasFlown(stand())], [false, true], 'one a turn from each bay, and it flies from the next'); eq(A.airUnits().length, 2, 'it is no unit of the encounter');
}

console.log('Flying it');
{
  phase('Movement', 2); const plan = (p) => A.flightPlan(stand(), A.airState(stand()), p, { space: true }); eq([plan({ velocity: 2 }).error, plan({ velocity: 9, moves: [] }).thrust, plan({ velocity: 30 }).error !== '', plan({ velocity: 28 }).error], ['A missile can\'t slow down.', 6, true, ''], 'only faster, for as long as there is fuel'); await M.flyMissile(stand(), { velocity: 6, moves: ['F', 'F', 'F', 'F', 'F', 'F'] }); eq([one().r, one().velocity, one().fuel, one().spent], [-6, 6, 22, 3], 'flown'); eq(await M.flyMissile(stand(), { velocity: 6, moves: [] }), null, 'once a turn');
  await M.missilesStrike(game.combat); eq(A.missilesOf().length, 1, 'nobody there to attack'); phase('Movement', 3); game.combat.flags['mech-foundry'].air.screens = [{ q: 0, r: -3, n: 1 }]; ok(/screen/i.test(M.unguided(one())), 'a screen between it and its ship cuts it off'); game.combat.flags['mech-foundry'].air.screens = []; eq(M.unguided(one()), '', 'else she steers it');
}

console.log('Striking');
{
  const foe = [...game.actors].find(a => a.name === 'Foe'); foe.flags['mech-foundry'].air.r = -12; foe.system.weapons.push(bay('ams', 'nose', '4× Anti-Missile System', 12, 4, { ammo: 'Anti-Missile System ×48' })); eq(M.strikeNumber(one(), { spent: 2, fuel: 0 }).tn, 10, '2, a point for each of thrust, and 6 without fuel');
  await M.flyMissile(stand(), { velocity: 6, moves: ['F', 'F', 'F', 'F', 'F', 'F'] }); eq(M.preyAt(one(), one()).name, 'Foe', 'it has her'); dice.push(2); await M.missilesStrike(game.combat); eq([A.missilesOf().length, one().hurt, dice.length], [1, 12, 0], 'point defense makes it 3+: a 2 misses, it is dented and flies on'); phase('Movement', 4); Object.assign(foe.flags['mech-foundry'].air, { r: -18 }); dice.push(9, 7, 9, 5, 9, 5); await M.missilesStrike(game.combat); eq([A.missilesOf().length, foe.system.armor.nose.value], [0, 70], 'left alone it flew straight on into her: 10 capital points to her nose'); dice.length = 0;
}

console.log('Shot at, and on its own');
{
  reset(); const s = ship('S', 1, { q: 0, r: 0, head: 0 }, { weapons: [tele(2)] }), foe = ship('Foe', -1, { q: 0, r: -3, head: 3 }, { weapons: [bay('p', 'nose', '3× PPC', 30, 30)] }), f = jet('F', -1, { q: 0, r: -1, head: 3 }); battle([s, foe, f]); await M.launchMissile(s, 't'); eq([one().name, one().damage], ['Kraken-T ×2', 200], 'a bay of two flies as one');
  ok(F.shipTargets(foe).some(t => t.name === 'Kraken-T ×2'), 'it can be aimed at'); const row = F.bayRows(foe, stand(), { range: 3, angle: 0, side: 'front', atmo: 0, screen: false, other: 0 }).rows[0]; eq(row.tn, 5, 'like a fighter: Gunnery 4, its nose +1'); dice.push(9); await F.fireBays(foe, { actor: stand(), name: 'Kraken' }, ['p'], { range: 3, angle: 0, side: 'front', atmo: 0, screen: false, other: 0 }); eq(one().hurt, 30, 'and hurt'); eq(M.strikeNumber(one()).mods.find(x => /Damage/.test(x.label)).value, 3, 'which throws it off this turn');
  dice.push(9); await T.aeroShot(f, f.system.weapons[0], stand(), { range: 1, side: 'front' }); eq(one().hurt, 45, 'by fighters too'); A.setAirTarget(foe, stand()); game.combat.round = 2; await M.launchMissile(s, 't'); eq([A.missilesOf().map(m => m.guided), /by itself/.test(M.unguided(one()))], [[false, true], true], 'another from the same bay, and the first is on its own'); eq(A.airTarget(foe).missile.hurt, 45, 'an aim follows it'); await M.hitMissile(stand(), [160]); eq([A.missilesOf().length, A.airTarget(foe)], [1, null], '200 points and it is gone');
  Object.assign(one(), { q: 0, r: 8, head: 3, fuel: 3, velocity: 4 }); game.combat.flags['mech-foundry'].air.planet = 10; game.combat.flags['mech-foundry'].air.missiles = [...A.missilesOf()]; phase('Movement', 3); await M.missilesStrike(game.combat); eq(A.missilesOf().length, 0, 'the atmosphere burns it up');
}
done('missile');
