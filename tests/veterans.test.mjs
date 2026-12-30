/** Skills from the MTOE unit's veterancy. Run: node tests/veterans.test.mjs */
import { MockDocument, checks, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { eq, done } = checks();
const V = await import('../module/helpers/veterans.mjs'), R = await import('../module/helpers/roster.mjs'), K = await import('../module/helpers/ranks.mjs'), T = await import('../module/helpers/tw-skills.mjs');
const world = {};
Object.assign(game.actors, { get: (id) => world[id], filter: (f) => Object.values(world).filter(f), [Symbol.iterator]: () => Object.values(world)[Symbol.iterator]() });
const add = (id, type, system = {}, o = {}) => world[id] = Object.assign(new MockDocument({ id, type, name: id, statuses: new Set(), system: { ...templateData('Actor', type), ...system }, ...o }), { testUserPermission: () => true });
const WHERE = { mech: 'pilot', protomech: 'pilot', ground_vehicle: 'crew', aerospace_fighter: 'crew', infantry: 'crew', battle_armor: 'crew' }, second = (a) => ({ ground_vehicle: 'driving', infantry: 'antiMech', battle_armor: 'antiMech' }[a.type] ?? 'piloting');
const skills = (id) => { const a = world[id], c = a.system[WHERE[a.type]]; return `${c.gunnery}/${c[second(a)]}`; };
const person = (id, vehicleId = '') => ({ id, name: id, status: 'Healthy', hits: 0, vehicleId });
const change = (id, f) => R.updateRoster(world.Co, (r) => f(r.boxes.find(b => b.id === id), r));

console.log('Every kind of unit');
{
  for (const [id, type] of [['Atlas', 'mech'], ['Proto', 'protomech'], ['Tank', 'ground_vehicle'], ['Jet', 'aerospace_fighter'], ['Foot', 'infantry'], ['Suits', 'battle_armor']]) add(id, type);
  add('Co', 'company', { personnel: { mechPilots: 5 }, mtoe: [
    { id: 'm', type: 'mech', name: 'Lance', callsign: 'Talon', xp: 0, units: [{ actorId: 'Atlas' }, { actorId: 'Proto' }], personnel: [person('a', 'Atlas'), person('b', 'Proto')] }, { id: 'v', type: 'vehicle', name: 'Armor', xp: 0, units: [{ actorId: 'Tank' }], personnel: [person('c', 'Tank')] },
    { id: 'f', type: 'aerospace', name: 'Flight', xp: 0, units: [{ actorId: 'Jet' }], personnel: [person('d', 'Jet')] }, { id: 'i', type: 'infantry', name: 'Foot', xp: 0, units: [{ actorId: 'Foot' }, { actorId: 'Suits' }], personnel: [] }] });
  const all = ['Atlas', 'Proto', 'Tank', 'Jet', 'Foot', 'Suits'], now = () => all.map(skills);
  await change('m', b => { b.callsign = 'Falcon'; }); eq(now(), Array(6).fill('4/5'), 'a change that has nothing to do with it leaves the skills alone');
  const level = async (xp) => { for (const b of ['m', 'v', 'f', 'i']) await change(b, x => { x.xp = xp; }); return [...new Set(now())]; };
  eq([await level(250), await level(320), await level(100), await level(10)], [['3/4'], ['2/3'], ['4/5'], ['5/6']], 'Veteran, Elite, Regular and Green, up and down again');
  eq([T.skillSource(world.Atlas, 'gunnery').rating, T.skillSource(world.Tank, 'driving').rating], [5, 6], 'and that is what they fight with');
  eq(V.veteranText(world.Atlas, K.unitOf(world.Atlas)), 'Green, from Falcon', 'the sheet says where they come from');
}

console.log('What stays');
{
  const typed = add('Typed', 'mech'); typed.system.pilot = { ...typed.system.pilot, gunnery: 2, piloting: 5 }; add('pc', 'character'); const hero = add('Hero', 'mech'); hero.system.pilot = { ...hero.system.pilot, actorId: 'pc' }; add('Empty', 'mech'); add('Locked', 'mech', {}, { isOwner: false });
  await change('m', (b) => { b.xp = 310; b.units.push(...['Typed', 'Hero', 'Empty', 'Locked'].map(actorId => ({ actorId }))); b.personnel.push(person('e', 'Typed'), person('f', 'Hero'), person('g', 'Locked')); });
  eq([skills('Typed'), skills('Hero'), skills('Empty'), skills('Locked')], ['2/3', '4/5', '4/5', '4/5'], 'a number typed in stays (only the other follows), so do a character\'s, those of an empty \'Mech, and of one that isn\'t ours'); eq(/Locked/.test(warnings.at(-1)), true, 'which is told');
  await world.Atlas.update({ 'system.pilot.gunnery': 1 }); await change('m', b => { b.xp = 0; }); eq(skills('Atlas'), '1/6', 'typed in later: it stays through every change');
  eq(V.veteranText(world.Atlas, K.unitOf(world.Atlas)), 'one skill Green, from Falcon', 'and the sheet says that only one is the unit\'s');
}

console.log('When');
{
  await change('m', b => { b.xp = 210; }); await change('m', (b, r) => { R.addPeople(r, b, 1); }); eq([world.Co.system.mtoe[0].personnel.at(-1).vehicleId, skills('Empty')], ['Empty', '3/4'], 'somebody new in an empty \'Mech');
  add('New', 'mech'); await change('m', b => { b.units.push({ actorId: 'New' }); b.personnel.push(person('n', 'New')); }); eq(skills('New'), '3/4', 'a \'Mech that joins');
  await change('m', (b, r) => { const v = { id: 'x', type: 'mech', name: 'Recruits', xp: 0, units: [], personnel: [] }; r.boxes.push(v); R.moveVehicle(r.boxes, b, v, 'New'); }); eq(skills('New'), '5/6', 'one that moves to a green unit');
  // A company from before: nothing was given yet, until it is deployed.
  const old = add('Old', 'mech'); const boxes = [{ id: 'o', type: 'mech', name: 'Old', xp: 350, units: [{ actorId: 'Old' }], personnel: [person('z', 'Old')] }];
  eq([V.skillText(old, V.levelOf(boxes, boxes[0])), skills('Old')], ['Elite 2/3', '4/5'], 'the window says what they will have'); await V.applyVeterancy(boxes, boxes[0], [old]); eq(skills('Old'), '2/3', 'deployed, they have it');
  eq([V.skillText(world.Hero, 3), V.skillText(world.Typed, 0)], ['skills of pc', 'Green 2/6'], 'or whose skills count');
}
done('veterancy');
