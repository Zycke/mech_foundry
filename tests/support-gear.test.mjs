/** Field kitchens, MASH vehicles, mobile field bases, paramedics and salvage arms. Run: node tests/support-gear.test.mjs */
import { MockDocument, checks, dice, docs, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks(), settings = { calendarStart: '3052-05-01', clockDone: 0, calendarNotes: [] };
game.settings = { get: (_s, k) => k in settings ? settings[k] : true, set: async (_s, k, v) => { settings[k] = v; } };
game.time = { worldTime: 0, serverTime: 0, advance: async (s) => { game.time.worldTime += s; } }; game.users.activeGM.isSelf = true;
class Doc extends MockDocument { testUserPermission() { return true; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
const [G, U, W, S, P, D, I] = await Promise.all(['helpers/support-gear', 'helpers/tw-upkeep', 'helpers/tw-workshop', 'helpers/shared-writes', 'helpers/spirit', 'apps/debrief', 'helpers/megamek-import'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), make = (id, type, system = {}, flags = {}) => new Doc({ id, type, name: id, statuses: new Set(), flags, system: { ...templateData('Actor', type), ...system } });
const truck = (id, support) => make(id, 'ground_vehicle', { tonnage: 20, structure: L(2), armor: Object.fromEntries(['front', 'left', 'right', 'rear', 'turret', 'rotor'].map(k => [k, L(5)])), support });
const box = (id, type, units, xp = 100, people = 0) => ({ id, type, name: id, locationId: 'Base', xp, units: units.map(actorId => ({ actorId })), personnel: Array.from({ length: people }, (_x, i) => ({ id: `${id}${i}`, name: `P${i}`, status: 'Healthy', hits: 0, vehicleId: units[i] ?? '' })) });
const world = () => {
  docs.clear(); warnings.length = dice.length = 0; const b = make('Base', 'installation', { personnel: { bayTechs: 7 } }), kitchen = truck('Kitchen', { kitchen: 1 }), mash = truck('Mash', { theaters: 3 }), mfb = truck('Mobile', { fieldBase: 1, arm: 1 }), medic = truck('Medic', { paramedic: 1 });
  const co = make('Co', 'company', { locations: [{ actorId: 'Base' }], mtoe: [box('k', 'vehicle', ['Kitchen'], 0, 1), box('m', 'vehicle', ['Mash'], 200, 1), box('f', 'vehicle', ['Mobile', 'Medic'], 100, 2), box('i', 'infantry', [], 0, 100)] }, { 'mech-foundry': { spirit: { fatigue: 4, morale: 3 } } });
  return { b, co, kitchen, mash, mfb, medic };
};
const wreck = (a) => { a.system.structure.value = 0; };

console.log('From files');
{
  eq(G.readSupport(['MASH Equipment:SIZE:7.0', 'FieldKitchen:OMNI', '(R) Lift Hoist/Arresting Hoist', 'ISMobileFieldBase', 'Paramedic Equipment', 'BASalvageArm:LA', 'Medium Laser', 'MASH Equipment']), { kitchen: 1, theaters: 8, fieldBase: 1, paramedic: 1, arm: 1 }, 'the lines of a unit file');
  const blk = (body) => `<UnitType>\nTank\n</UnitType>\n<Name>\nTruck\n</Name>\n<Model>\n(MASH)\n</Model>\n<year>\n3050\n</year>\n<type>\nIS Level 1\n</type>\n<motion_type>\nWheeled\n</motion_type>\n<cruiseMP>\n5\n</cruiseMP>\n<tonnage>\n20\n</tonnage>\n<armor>\n10\n10\n10\n10\n</armor>\n<Body Equipment>\n${body}\n</Body Equipment>\n`;
  const parse = Object.values(I).find(f => typeof f === 'function' && /^parse(Unit|Blk|File|MegaMek)/i.test(f.name)) ?? I.parseBLK, r = await parse(blk('MASH Equipment:SIZE:5.0\nParamedic Equipment\nCommunications Equipment:SIZE:1.0'), 'x.blk'), u = r?.system ? r : r?.[0] ?? r;
  eq([u.system.support.theaters, u.system.support.paramedic, u.warnings.some(w => /MASH|Paramedic/.test(w)), u.warnings.some(w => /Communications/.test(w))], [5, 1, false, true], 'an imported vehicle has it, and is no longer told that it does nothing');
}

console.log('On units');
{
  const t = truck('T', { kitchen: 1, theaters: 2 }); eq([G.supportOf(t).kitchen, G.supportOf(t).theaters], [1, 2], 'a vehicle'); wreck(t); eq(G.supportOf(t).kitchen, 0, 'destroyed: nothing');
  const LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'], m = make('M', 'mech', { structure: Object.fromEntries(LOCS.map(l => [l, L(10)])), critSlots: { ...Object.fromEntries(LOCS.map(l => [l, []])), la: ['a', 'b', 'c'].map(() => ({ type: 'equipment', name: 'Lift Hoist/Arresting Hoist', hit: false })), ra: [{ type: 'equipment', name: 'Salvage Arm', hit: false }] } });
  eq(G.supportOf(m).arm, 2, 'a \'Mech, from its slots'); m.system.critSlots.la[1].hit = true; m.system.structure.ra.value = 0; eq(G.supportOf(m).arm, 0, 'hit, and lost with the arm'); eq(G.supportOf(make('Old', 'naval_ship', { support: undefined })).kitchen, 0, 'an actor from before');
}

console.log('Kitchens');
{
  const { co, kitchen } = world(); eq([G.kitchensOf(co).feeds, G.kitchensOf(co).troops, G.kitchensOf(co).enough], [150, 104, true], 'one feeds 150'); Object.assign(co.flags['mech-foundry'].spirit, { fought: 0 }); let r = await P.weekly(co, 1e5); eq(r.spirit.fatigue, 3, 'a point less, also while they fight');
  co.system.mtoe.push(box('i2', 'infantry', [], 0, 60)); r = await P.weekly(co, 1e5); eq([G.kitchensOf(co).enough, r.spirit.fatigue], [false, 4], 'too few for all'); co.flags['mech-foundry'].spirit.kitchen = true; eq((await P.weekly(co, 1e5)).spirit.fatigue, 3, 'ticked by the GM'); co.flags['mech-foundry'].spirit.kitchen = false; co.system.mtoe.pop(); wreck(kitchen); eq((await P.weekly(co, 1e5)).spirit.fatigue, 4, 'the truck lost');
}

console.log('MASH, paramedics');
{
  const { b, co, mash, medic } = world(); eq(U.medTeams(b).map(t => [t.name, t.rank]), [['Mash, theater 1', 2], ['Mash, theater 2', 2], ['Mash, theater 3', 2]], 'a team for each theater, as good as the vehicle\'s unit'); eq(new Set(U.medTeams(b).map(t => t.id)).size, 3, 'each its own');
  co.system.mtoe[1].locationId = ''; eq(U.medTeams(b).length, 0, 'based elsewhere, not here'); co.system.mtoe[1].locationId = 'Base'; wreck(mash); eq(U.medTeams(b).length, 0, 'nor when destroyed');
  const plt = make('Plt', 'infantry', { troopers: L(16, 28) }); co.system.mtoe[3].units = [{ actorId: 'Plt' }]; const aid = { left: 10 }; dice.push(...Array(10).fill(6), 6, 6); const r = await U.searchField(plt, [], aid); eq([r.found, r.dead, r.aided, aid.left], [10, 2, 10, 0], 'ten found on a 6, the other two not'); eq(G.supportAt(b).paramedic * G.TENDS, 10, 'one unit attends ten'); wreck(medic); eq(G.supportAt(b).paramedic, 0, 'if it is alive');
}

console.log('A mobile field base');
{
  const { b, mfb } = world(), flag = () => b.flags['mech-foundry'].workshop.place; eq([W.placeState(b).place, W.placeState(b).mobile], ['basic', false], 'a basic facility is better still');
  await S.setWorkshop(b, { place: 'field' }); eq([W.placeState(b).place, flag()], ['workshop', 'field'], 'in the field it is a workshop'); await S.setWorkshop(b, { garrison: false }); eq(flag(), 'field', 'and the place stays what it is'); wreck(mfb); eq(W.placeState(b).place, 'field', 'lost, they are in the open again');
  await S.setWorkshop(b, { place: 'maintenance' }); eq(W.placeState(b).place, 'maintenance', 'another place');
}

console.log('Doctors learn');
{
  const { co } = world(); dice.push(6); await D.applyDebrief(co, { held: false, losses: 0, xp: 0, support: true, boxes: [] }); eq(co.system.mtoe.map(x => x.xp), [0, 205, 100, 0], 'a MASH unit from every battle, by the table'); ok(!G.mashUnit(co.system.mtoe[2]) && !G.mashUnit(co.system.mtoe[3]), 'only those');
}
console.log('Work that takes no time');
{
  const { b } = world(), T = await import('../module/helpers/tw-clock.mjs'); game.time.worldTime = 8 * 3600; const at = T.forecast(b, [['a', 480], ['b', 0], ['c', 60]].map(([id, left]) => ({ id, team: 'free-1', left }))); eq(['a', 'b', 'c'].map(k => at.get(k) / 3600), [16, 32, 33], 'waits for its turn, and is in the forecast');
}
done('support gear');
