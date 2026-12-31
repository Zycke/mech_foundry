/** Fire from the ground at ships in orbit: who can, at whom, the numbers, shots on their way. Run: node tests/upfire.test.mjs */
import { MockDocument, cards, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const [S, F, T, A, P, X, W, U] = await Promise.all(['helpers/tw-ship', 'apps/ship-fire', 'helpers/tw-combat', 'helpers/tw-air', 'helpers/tw-space', 'helpers/tw-status', 'helpers/tw-workshop', 'helpers/tw-upfire'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), bay = (id, arc, name, av, heat, more = {}) => ({ id, arc, name, heat: String(heat), short: String(av), medium: String(av), long: '', ext: '', capital: false, ammo: '', ...more });
const ARMOR = () => ({ nose: L(80), left: L(70), right: L(70), aft: L(60), aftLeft: L(65), aftRight: L(65) });
const ship = (id, side = 1, at = null, more = {}) => new Doc({ id, type: 'naval_ship', name: id, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', 'naval_ship'),
  shipType: 'warship', tonnage: 600000, armor: ARMOR(), structuralIntegrity: L(50), kfDrive: L(12), dockingCollars: 2, gravDecks: '100 m', movement: { safeThrust: 3, maxThrust: 5, heatSinks: 600 }, flight: { velocity: 3, altitude: 0, thrustSpent: 0, inAtmosphere: false },
  weapons: [bay('n', 'nose', 'NAC/20', 20, 60, { capital: true, ammo: 'NAC/20 ×20' }), bay('f', 'lwFront', 'NL55', 5, 85, { capital: true }), bay('b', 'leftBroadside', '2× Heavy N-Gauss', 60, 36, { capital: true }), bay('r', 'lwRear', '4× PPC', 40, 40)], ...more } });
const battle = (units, { round = 1, phase = 'Weapon Attack', air = {} } = {}) => { const list = units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name })); game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space: true, ...air } } }, getFlag: () => null, combatants: list, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } }; };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = messages.length = 0; game.combat = null; };

globalThis.fromUuidSync = (u) => [...game.actors].find(a => a.uuid === u) ?? null; const space = { planet: 10 }, gun = (l, re) => l.find(g => re.test(g.name)), said = () => JSON.stringify(cards.at(-1) ?? '');

console.log('Who can');
{
  reset(); const d = ship('Fort', 1, null, { shipType: 'dropship_spheroid', armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, weapons: [bay('k', 'nose', '2× Killer Whale', 8, 40, { capital: true, long: '8', ext: '8', ammo: 'Killer Whale ×10' }), bay('l', 'leftFront', 'Sub-Capital Laser /1', 1, 24, { capital: true, long: '1' }), bay('b', 'leftRear', 'NAC/10', 10, 30, { capital: true, long: '10' }), bay('p', 'nose', 'PPC', 10, 10)] }), foe = ship('Foe', -1, { q: 0, r: 8, head: 3 }); battle([d, foe], { air: space });
  eq(U.upGuns(d), [], 'not while she flies'); d.flags['mech-foundry'].landed = { scene: 's' }; eq(U.upGuns(d).map(g => [g.id, g.damage, g.way]), [['k', 80, 'missile'], ['l', 10, 'beam']], 'landed: capital weapons in the nose and forward'); d.system.shipType = 'dropship_aerodyne'; eq(U.upGuns(d), [], 'not one with wings'); d.system.shipType = 'dropship_spheroid';
  const v = new Doc({ id: 'V', type: 'ground_vehicle', name: 'Carrier', statuses: new Set(), flags: {}, system: { ...templateData('Actor', 'ground_vehicle'), structure: { front: L(20), left: L(20), right: L(20), rear: L(20), turret: L(20) }, weapons: [{ id: 'w', name: 'White Shark', capital: true, damage: 30, heat: 15, aeroRange: 'extreme', ammoType: 'White Shark', ammo: 2 }, { id: 'm', name: 'Medium Laser', damage: 5 }] } }); battle([d, foe, v], { air: space }); eq(U.upSources().map(s => [s.name, s.guns.length]), [['Fort', 2], ['Carrier', 1]], 'and vehicles that carry one'); const g = U.batteryGuns(); eq([gun(g, /NAC\/10/).damage, gun(g, /^Kraken$/).crit, gun(g, /Heavy\)?$/) !== undefined, g.some(x => /screen/i.test(x.name))], [100, 8, true, false], 'a battery can have any of them');
}

console.log('The numbers');
{
  const foe = [...game.actors].find(a => a.name === 'Foe'), k = U.upGuns([...game.actors].find(a => a.name === 'Fort'))[0], beam = { name: 'NPPC', way: 'beam', reach: { capital: true, aeroRange: 'extreme' }, damage: 150 }; eq(U.upView(foe), { range: 34, side: 'front', why: '' }, 'straight above: 2 hexes of space, and 32 for the air');
  const kw = U.upNumber(k, foe), b = U.upNumber(beam, foe); eq([kw.tn, b.tn], [4 + 4 + 1 - 2, 4 + 4 + 1], 'Gunnery 4, long range, her nose; missiles 2 better; nothing for the air'); A.airState(foe).dv = { key: 'C:1', n: 2 }; eq([U.upNumber(k, foe).tn, U.upNumber(beam, foe).tn, U.upNumber(beam, foe, { before: 1 }).tn], [7, 11, 12], 'a change of velocity throws off all but missiles');
  Object.assign(A.airState(foe), { q: 12, r: 1 }); ok(/horizon/.test(U.upView(foe).why), 'too far to the side'); Object.assign(A.airState(foe), { q: 2, r: 7 }); eq(U.upView(foe).why, '', 'a little to the side is fine'); Object.assign(A.airState(foe), { q: 0, r: 12 }); ok(/in the air/.test(U.upView(foe).why), 'not in the air'); Object.assign(A.airState(foe), { q: 0, r: -9 }); eq(U.upNumber(k, foe).why, 'out of reach', '51 hexes are too many');
}

console.log('On their way');
{
  const foe = [...game.actors].find(a => a.name === 'Foe'), fort = [...game.actors].find(a => a.name === 'Fort'); Object.assign(A.airState(foe), { q: 0, r: 8, head: 3, dv: null }); const src = (a) => ({ actor: a, name: a.name, gunnery: 4, guns: U.upGuns(a) }), nose = foe.system.armor.nose.value;
  dice.push(3); let r = await U.fireUp(src(fort), foe, ['k']); eq([r.later.length, r.later[0].lands, fort.system.weapons[0].ammo, S.shipTurn(fort).heat, U.upshotsOf().length], [1, 4, 'Killer Whale ×8', 40, 1], 'a missile bay: 1D6 rounds'); eq(U.upGuns(fort)[0].why, 'has fired this turn', 'once a turn');
  dice.push(9, 7); r = await U.fireUp({ actor: null, name: 'Battery', gunnery: 4, guns: [{ id: 'n', name: 'NPPC', way: 'beam', heat: 0, damage: 50, crit: 0, why: '', reach: { capital: true, aeroRange: 'extreme' } }] }, foe, ['n']); eq([r.now.length, nose - foe.system.armor.nose.value, dice.length], [1, 5, 0], 'a beam at once: 5 capital points');
  for (const round of [2, 3]) { game.combat.round = round; await U.landUpshots(game.combat); } eq(U.upshotsOf().length, 1, 'still on its way'); game.combat.round = 4; dice.push(7, 7, 2, 2, 2); const was = foe.system.armor.nose.value; await U.landUpshots(game.combat); eq([U.upshotsOf().length, was - foe.system.armor.nose.value], [0, 8], 'round 4: it strikes'); dice.length = 0;
  game.combat.round = 5; dice.push(1); await U.fireUp(src(fort), foe, ['k']); A.airState(foe).r = -9; game.combat.round = 6; await U.landUpshots(game.combat); ok(/finds nothing/.test(said()), 'she has moved out of reach'); const v = [...game.actors].find(a => a.name === 'Carrier'); A.airState(foe).r = 8; dice.push(2); await U.fireUp(src(v), foe, ['w']); eq([v.system.weapons[0].ammo, U.upGuns(v)[0].why], [1, 'has fired this turn'], 'a vehicle spends its round');
  foe.system.weapons.push(bay('ams', 'nose', '14× Anti-Missile System', 42, 4, { ammo: 'Anti-Missile System ×48' })); game.combat.round = 9; dice.push(12); await U.landUpshots(game.combat); ok(/shoots it down/.test(said()), 'point defense works against these too'); game.combat.flags['mech-foundry'].air.planet = null; ok(!!U.upBlock(), 'without a planet there is no ground');
}
done('upfire');
