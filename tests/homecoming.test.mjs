/** Fighters come home when a space battle ends. Run: node tests/homecoming.test.mjs */
import { MockDocument, cards, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const [C, B, A, F, X, AE] = await Promise.all(['helpers/tw-contact', 'helpers/tw-boarding', 'helpers/tw-air', 'apps/ship-fire', 'helpers/tw-status', 'helpers/tw-aero'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), make = (id, type, side, at, system) => new Doc({ id, type, name: id, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', type), ...system } });
const bay = (id, arc) => ({ id, arc, name: 'PPC', heat: '10', short: '10', medium: '10', long: '', ext: '', capital: false, ammo: '' });
const ship = (id, side, at, more = {}) => make(id, 'naval_ship', side, at, { shipType: 'dropship_spheroid', tonnage: 6000, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, structuralIntegrity: L(20), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 60 }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [bay('n', 'nose'), bay('l', 'leftFront'), bay('r', 'rightFront'), bay('rr', 'rightRear'), bay('a', 'aft')], ...more });
const jump = (id, side, at, more = {}) => ship(id, side, at, { shipType: 'jumpship', tonnage: 152000, civilian: true, dockingCollars: 3, armor: { nose: L(6), left: L(6), right: L(6), aft: L(6), aftLeft: L(6), aftRight: L(6) }, structuralIntegrity: L(1), movement: { safeThrust: 0, heatSinks: 100 }, flight: { velocity: 0 }, ...more });
const jet = (id, side, at, more = {}) => make(id, 'aerospace_fighter', side, at, { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(8), armor: { nose: L(60), leftWing: L(40), rightWing: L(40), aft: L(30) }, heatSinks: { count: 10, type: 'single' }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [], crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...more });
const battle = (units, { round = 1, phase = 'Weapon Attack' } = {}) => { const list = units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } })); game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space: true } } }, getFlag: () => null, combatants: list, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } }; };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = messages.length = 0; }, flown = (...l) => { for (const a of l) a.flags['mech-foundry'].air.done = `C:${game.combat.round}`; }, said = () => JSON.stringify([cards.at(-1), messages.at(-1)]);

const H = await import('../module/helpers/tw-homecoming.mjs'), SP = await import('../module/helpers/tw-space.mjs'), LO = await import('../module/helpers/locations.mjs');
const berths = (...ids) => [{ id: 'b', name: 'Fighters', components: ids.map((unitId, i) => ({ id: `c${i}`, type: 'aeroCubicle', unitId })) }], tell = (c) => H.stillOut(c).rows.map(r => [r.actor.name, r.home?.name ?? null, r.gone, r.to && globalThis.fromUuidSync(r.to).name]);
const setup = () => {
  reset();
  const hope = ship('Hope', 1, {}, { bays: berths('A', '', '', '') }), nest = ship('Nest', 1, { q: 3 }, { bays: berths('', '', '') }), raider = ship('Raider', -1, { q: 9 }, { bays: berths('E') });
  const [a, b, c, d, e, n] = ['A', 'B', 'C', 'D', 'E', 'N'].map((id, i) => jet(id, i < 4 ? 1 : -1, { q: i + 1, r: 2 }));
  const co = make('Co', 'company', 1, null, { mtoe: [{ id: 'sq', name: 'Ghosts', type: 'aerospace_fighter', parentId: '', locationId: 'Hope', units: [{ actorId: 'B' }, { actorId: 'C' }], personnel: [] }], locations: [{ actorId: 'Hope' }, { actorId: 'Nest' }] });
  battle([hope, nest, raider, a, b, c, d, e, n]); for (const x of [a, b, c]) air(x).from = hope.uuid;
  return { hope, nest, raider, a, b, c, d, e, n, co };
};
const air = (x) => x.flags['mech-foundry'].air;

console.log('Who is out');
{
  const { hope, nest, b, c, a, n } = setup(), fight = game.combat;
  eq(tell(fight), [['A', 'Hope', '', 'Hope'], ['B', 'Hope', '', 'Hope'], ['C', 'Hope', '', 'Hope'], ['D', null, 'no ship of its own', ''], ['E', 'Raider', '', 'Raider']], 'each to its own ship; enemies without one are theirs to worry about');
  eq([H.roomOn(hope, 'aerospace_fighter'), H.roomOn(nest, 'aerospace_fighter'), H.roomOn(nest, 'small_craft')], [1, 3, 0], 'four cubicles: one by hand, two by a unit based there');
  b.system.structuralIntegrity.value = 0; a.flags['mech-foundry'].air = { combat: '' }; eq(tell(fight).map(x => x[0]), ['C', 'D', 'E'], 'not the destroyed ones, nor those who have landed'); void c; void n;
  fight.flags['mech-foundry'].air.space = false; eq(tell(fight), [], 'nor after a battle in the air only');
}
console.log('Home again');
{
  const { a, b, c, d, hope, co } = setup(), fight = game.combat; a.system.conditions.outOfControl = true; a.flags['mech-foundry'].tumble = true; a.system.fuel = 12; game.combat = null; eq(H.stillOut(fight).rows.length, 5, 'known when the encounter is gone already');
  await H.bringHome(H.stillOut(fight).rows.map(r => ({ actor: r.actor, foe: r.foe, to: r.to }))); eq([a.system.conditions.outOfControl, a.flags['mech-foundry'].tumble, air(a).combat, a.system.flight.velocity, a.system.fuel], [false, false, '', 0, 12], 'under control, off the map, its fuel as it was'); eq(SP.aboard(hope).map(x => x.name).sort(), ['A', 'B', 'C'], 'aboard'); eq(H.stillOut(fight).rows.length, 0, 'asked once'); const t = said(); ok(/Aboard Hope: A, B, C/.test(t) && /On their own: D/.test(t) && !/Raider|\bE\b/.test(t), 'told, without what the enemy does', t); eq(co.system.mtoe[0].locationId, 'Hope', 'the unit stays based there'); void b; void c; void d;
}
console.log('Without a ship');
{
  const { hope, nest, a, b, c, co } = setup(); hope.system.structuralIntegrity.value = 0; eq(tell(game.combat).slice(0, 4), [['A', 'Hope', 'Hope is destroyed', 'Nest'], ['B', 'Hope', 'Hope is destroyed', 'Nest'], ['C', 'Hope', 'Hope is destroyed', 'Nest'], ['D', null, 'no ship of its own', '']], 'another ship of their side with room');
  await H.bringHome(H.stillOut(game.combat).rows.map(r => ({ actor: r.actor, foe: r.foe, to: r.to }))); eq([H.homeOf(a).name, H.homeOf(b).name, H.homeOf(c).name, co.system.mtoe[0].locationId, H.roomOn(nest, 'aerospace_fighter')], ['Nest', 'Nest', 'Nest', 'Nest', 0], 'they live there now, the unit too'); eq(nest.system.bays[0].components.map(x => x.unitId).sort(), ['', '', 'A'], 'only the one without a unit has its name on a cubicle'); eq(LO.fuelStores(b).base?.name, 'Nest', 'and get their fuel there'); eq(hope.system.bays[0].components.map(x => x.unitId), ['', '', '', ''], 'nobody is on the old one');
}
{
  const { nest, hope, b, c, co } = setup(); game.combat.combatants.splice(0, 1); eq(tell(game.combat)[1], ['B', 'Hope', 'Hope has left the battle', 'Nest'], 'a ship that has left without them'); nest.system.bays = berths(''); eq(tell(game.combat).slice(0, 3).map(x => x[3]), ['Nest', '', ''], 'one place, one fighter');
  await H.bringHome([{ actor: b, foe: false, to: nest.uuid }, { actor: c, foe: false, to: nest.uuid }]); eq([H.homeOf(b).name, H.homeOf(c).name, co.system.mtoe[0].locationId], ['Nest', 'Hope', 'Hope'], 'who finds no room keeps the ship it had; a split unit stays based there'); ok(/No room on Nest for C/.test(said()), 'which is told'); eq([SP.aboard(hope).map(x => x.name), SP.aboard(nest).map(x => x.name)], [['A', 'C'].filter(x => x !== 'A'), ['B']], 'and nobody is on two ships');
}
{
  const { a } = setup(); await H.bringHome([{ actor: a, foe: false, to: 'lost' }]); eq([X.unitDestroyed(a), /Lost: A/.test(said())], [true, true], 'written off');
}
done('homecoming');
