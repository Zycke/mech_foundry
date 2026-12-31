/** Weapons and components as items: refits, salvage, repairs with them (Campaign Operations pp. 211-214). Run: node tests/components.test.mjs */
import { MockDocument, cards, checks, dice, docs, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const settings = { calendarStart: '3052-05-01', clockDone: -1 }, hooks = {}, H8 = 8 * 3600;
Hooks.on = (n, f) => { (hooks[n] ??= []).push(f); }; Hooks.once = () => {};
game.settings = { get: (_s, k) => k in settings ? settings[k] : true, set: async (_s, k, v) => { settings[k] = v; } };
game.time = { worldTime: H8, serverTime: 0, advance: async (s) => { game.time.worldTime += s; } };
game.users.activeGM.isSelf = true;
class Doc extends MockDocument { testUserPermission() { return true; } toObject() { return structuredClone({ name: this.name, type: this.type, system: this.system, flags: this.flags }); } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Actor.updateDocuments = async (l) => { for (const { _id, ...d } of l) await game.actors.get(_id).update(d); };
const C = await import('../module/helpers/tw-components.mjs'), { unitComponentSeed } = await import('../module/data/unit-components.mjs'), S = await import('../module/helpers/shared-writes.mjs'), T = await import('../module/helpers/tw-clock.mjs'), W = await import('../module/helpers/tw-workshop.mjs'), U = await import('../module/helpers/tw-upkeep.mjs'), { unitGear } = await import('../module/helpers/tw-gear.mjs');
const seed = unitComponentSeed(), item = (n) => { const e = seed.find(x => x.item.name === n); if (!e) throw new Error(`no ${n}`); return structuredClone(e.item); };
const L = (v, max = v) => ({ value: v, max }), LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'], make = (id, type, system = {}, o = {}) => new Doc({ id, type, name: id, statuses: new Set(), system: { ...templateData('Actor', type), ...system }, ...o });
const slot = (type, name, weaponId) => ({ type, name, hit: false, ...(weaponId ? { weaponId } : {}) }), arm = () => ['Shoulder', 'Upper Arm Actuator', 'Lower Arm Actuator', 'Hand Actuator'].map(n => slot('actuator', n));
/** A 55-ton 'Mech after the book's Wolverine: an autocannon and its ammunition in the right arm. */
const mech = (id, more = {}) => make(id, 'mech', { tonnage: 55, techBase: 'Inner Sphere', engineRating: 275, movement: { walk: 5, jump: 1 }, heatSinks: { count: 12, type: 'single' }, structure: Object.fromEntries(LOCS.map(l => [l, L(10)])), armor: Object.fromEntries([...LOCS, 'ctRear', 'ltRear', 'rtRear'].map(l => [l, L(20)])),
  critSlots: { ...Object.fromEntries(LOCS.map(l => [l, []])), ra: [...arm(), ...Array.from({ length: 4 }, () => slot('weapon', 'AC/5', 'ac')), slot('ammo', 'AC/5 Ammo', 'ac')], la: arm(), lt: [slot('jumpJet', 'Jump Jet'), slot('heatSink', 'Heat Sink #1'), ...Array.from({ length: 10 }, () => slot('empty', 'Endo Steel'))], ct: [...Array(3).fill(0).map(() => slot('engine', 'Engine')), ...Array(4).fill(0).map(() => slot('gyro', 'Gyro')), ...Array(3).fill(0).map(() => slot('engine', 'Engine'))], head: [slot('sensors', 'Sensors')] },
  weapons: [{ id: 'ac', name: 'AC/5', location: 'RA', heat: 1, damage: 5, rangeS: 6, rangeM: 12, rangeL: 18, ammoType: 'AC/5', ammo: 15, shotsPerTon: 20, load: { ammo: 20 } }], ...more });
const plan = (a, p, o) => C.refit(a, p, o), keyOf = (a, name) => C.fitted(a).find(f => f.name === name)?.key;
const binOf = (a) => C.fitted(a).find(f => f.kind === 'bin')?.key;
const world = (techs = 7) => { docs.clear(); warnings.length = cards.length = dice.length = 0; game.time.worldTime = H8; settings.clockDone = H8; make('Base', 'installation', { personnel: { bayTechs: techs } }); const a = mech('A'); make('Co', 'company', { locations: [{ actorId: 'Base' }], mtoe: [{ id: 'm', type: 'mech', name: 'Lance', locationId: 'Base', units: [{ actorId: 'A' }], personnel: [] }] }); return [game.actors.get('Base'), a]; };
const stock = async (b, ...names) => { for (const n of names) await S.stowItem(b, { do: 'add', item: item(n) }); return (n) => b.system.cargoSupplies.items.find(e => e.name === n)?.id; }, held = (b) => Object.fromEntries((b.system.cargoSupplies.items ?? []).map(e => [e.name, e.qty]));
const go = async (h) => { await T.advance(h * 3600); }, HOME = { place: 'basic' };

console.log('The compendium');
eq([new Set(seed.map(e => e.item.name)).size === seed.length, seed.every(e => e.folder && (e.item.system.tons > 0 || e.item.system.formula || e.item.name === 'CASE (Clan)'))], [true, true], `${seed.length} entries, each once, with a weight`);
eq([['Medium Laser', 1, 1], ['AC/20', 14, 10], ['Gauss Rifle (Clan)', 12, 6], ['Double Heat Sink', 1, 3], ['PPC', 7, 3]].filter(([n, t, s]) => item(n).system.tons !== t || item(n).system.slots !== s), [], 'weights and slots as in TechManual');

console.log('Classes and times');
{
  const [, a] = world(), ac = keyOf(a, 'AC/5'), bin = binOf(a);
  eq(plan(a, { out: [ac] }).steps.map(s => s.cls), ['A', 'A'], 'taking out is class A; ammunition nothing fires any more goes too');
  let r = plan(a, { out: [ac, bin], add: [{ item: item('Large Laser'), loc: 'ra' }, { item: item('Medium Laser'), loc: 'ra' }] }); eq([r.class, r.minutes, r.mod, r.free, r.problems, r.worse], ['B', 4 * 120 * 3, 3, 3, [], false], 'something else in its place: class B, three times the time');
  eq([r.items.map(i => i.name), r.ammo, r.system.critSlots.ra.filter(x => x.type === 'weapon').length], [['AC/5'], [{ name: 'AC/5', tons: 0.75 }], 3], 'the gun and its 15 rounds are left over');
  r = plan(a, { out: [ac, bin], add: [{ item: item('Medium Laser'), loc: 'la' }] }); eq([r.class, r.worse, r.where], ['C', true, 'facility'], 'where nothing was removed: class C, and a level of quality');
  r = plan(a, { out: [ac, bin], add: [{ item: item('Medium Laser'), loc: 'la' }] }, { kit: true }); eq([r.minutes, r.mod, r.worse], [360 * 2.5, 1, false], 'a refit kit halves it, 2 easier, no quality lost');
  eq(plan(a, { move: [[keyOf(a, 'Jump Jet'), 'rt']] }).steps[0].cls, 'C', 'moving is class C'); eq(plan(a, { out: [ac], add: [{ item: item('CASE'), loc: 'rt' }] }).class, 'D', 'CASE is class D');
  eq([plan(a, { add: [{ item: item('Medium Laser'), loc: 'la' }] }).problems, plan(a, { out: [ac], add: [{ item: item('AC/20'), loc: 'ra' }] }).problems[0]], [['1 t too heavy.'], 'AC/20 takes 10 critical slots: 8 free in the right arm.'], 'weight and slots');
  r = plan(a, { out: [ac, bin], add: [{ item: item('PPC'), loc: 'lt' }] }); eq([r.problems, r.system.critSlots.lt.filter(x => x.name === 'Endo Steel').length, Object.values(r.system.critSlots).flat().filter(x => x.name === 'Endo Steel').length], [[], 7, 10], 'Endo Steel makes room for it elsewhere');
  eq([plan(a, { out: [ac], add: [{ item: item('Double Heat Sink'), loc: 'la' }] }).problems.length, plan(a, { out: [ac], add: [{ item: item('Jump Jet, 90 t and more'), loc: 'll' }] }).problems.length, plan(a, { out: [ac], add: [{ item: item('Kraken'), loc: 'la' }] }).problems.length], [1, 1, 2], 'what doesn\'t go with it');
  r = plan(a, { out: [ac], add: [{ item: item('Jump Jet, up to 55 t'), loc: 'll' }, { item: item('ER Medium Laser (Clan)'), loc: 'head' }] }); eq([r.system.movement.jump, r.system.techBase], [2, 'Mixed (IS Chassis)'], 'a jump jet is a jumping MP more; Clan technology makes it mixed');
  r = plan(a, { out: [ac], add: [{ item: item('LRM 10'), loc: 'ra' }], bins: [{ weapon: 'new:0', round: '', loc: 'ra' }] }); eq([r.system.weapons[0].load, r.system.weapons[0].ammo, r.free, r.system.critSlots.ra.filter(x => x.type === 'ammo').length], [{ ammo: 12 }, 0, 3, 1], 'a launcher with an empty bin for a ton, to be rearmed');
  r = plan(a, { out: [ac], add: [{ item: item('Guardian ECM Suite'), loc: 'rt' }] }); eq(unitGear({ type: 'mech', system: r.system }).ecm.working, true, 'an ECM suite works once it is in');
  a.system.omni = true; r = plan(a, { out: [ac, bin], add: [{ item: { ...item('PPC'), system: { ...item('PPC').system, pod: true } }, loc: 'ra' }] }); eq([r.class, r.minutes, r.mod, r.items[0].system.pod], ['P', 30, -2, true], 'an Omni\'s pods: 30 minutes a location');
}

console.log('A refit on the clock');
{
  const [b, a] = world(), id = await stock(b, 'Large Laser', 'Medium Laser'), p = { out: [keyOf(a, 'AC/5'), binOf(a)], add: [{ stock: id('Large Laser'), loc: 'ra' }] };
  await S.order(b, { do: 'refit', unit: a.uuid, plan: p, team: 'free-1', options: HOME }); const q = () => W.placeState(b).queue;
  eq([q()[0].minutes, T.promised(b).items.get(id('Large Laser')), a.system.weapons[0].name], [1080, 1, 'AC/5'], '18 hours, the laser is promised to it, nothing has changed yet');
  await S.order(b, { do: 'refit', unit: a.uuid, plan: p, team: 'free-1', options: HOME }); ok(/ordered already/.test(warnings.at(-1)), 'one refit at a time');
  // Regular 6, class B +3, Large Laser C 0: 9.
  dice.push(9); await go(24 * 3); eq([q().length, a.system.weapons.map(w => w.name), held(b), b.system.cargoSupplies.groundAmmo[0].value, W.recordOf(a).quality], [0, ['Large Laser'], { 'Medium Laser': 1, 'AC/5': 1 }, 0.75, 'D'], 'done: the autocannon is in the stores');
  await S.order(b, { do: 'refit', unit: a.uuid, plan: { add: [{ stock: id('Medium Laser'), loc: 'la' }] }, team: 'free-1', options: HOME }); eq([q().length, a.flags['mech-foundry'].spareTons], [1, 4], 'the weight it saved can be used later');
  const min = q()[0].minutes; dice.push(5); await go(24 * 1.5); eq([q()[0]?.minutes, q()[0]?.payload.failed, W.recordOf(a).quality, a.system.weapons.length], [min, true, 'C', 1], 'failed: it takes as long again, and the quality drops'); await go(48); eq([q().length, a.system.weapons.length, W.recordOf(a).quality], [0, 2, 'B'], 'then it is done, a level lower for a class C refit');
  await S.setWorkshop(b, { place: 'field' }); await stock(b, 'Small Laser'); await S.order(b, { do: 'refit', unit: a.uuid, plan: { add: [{ stock: id('Small Laser'), loc: 'rt' }] }, team: 'free-1', options: { place: 'field' } }); ok(q().length === 0 && /transport bay/.test(warnings.at(-1)), 'class C isn\'t for the field');
  await S.order(b, { do: 'refit', unit: a.uuid, plan: { add: [{ stock: id('Small Laser'), loc: 'rt' }] }, team: 'free-1', options: { place: 'field' } });
}

console.log('Salvage, and repairs with it');
{
  const [b, a] = world(), lost = mech('Lost'); lost.system.structure.ct.value = 0; lost.system.weapons[0].id = 'x'; lost.system.critSlots.ra.forEach(s => { if (s.weaponId) s.weaponId = 'x'; }); await S.setWorkshop(b, { wreck: { uuid: lost.uuid, on: true } });
  dice.push(12, 12, 12, 12); await S.upkeep(b, { do: 'strip', wreck: lost.uuid, keys: ['w:x', 'gyro', 'loc:la', 'armor:lt'], team: 'free-1', options: {} });
  eq([held(b), b.system.cargoSupplies.items.every(e => e.data.system.quality === 'C'), b.system.cargoSupplies.ground.sparePartsMech > 0], [{ 'AC/5': 1, "Gyro, 55 t ('Mech)": 1, "Left Arm, 55 t ('Mech)": 1 }, true, true], 'the gun, the gyro and an arm, a level of quality lower; armor as spare parts');
  a.system.weapons[0].destroyed = true; for (const s of a.system.critSlots.ra) if (s.weaponId === 'ac' && s.type === 'weapon') s.hit = true; a.system.systemHits.gyro = 1;
  const jobs = W.jobsOf(a), gun = jobs.find(j => j.weaponId === 'ac'), gyro = jobs.find(j => j.key === 'gyro'), g = W.inStock(b, a, gun), y = W.inStock(b, a, gyro); eq([g?.name, y?.name, W.inStock(b, a, { key: 'sensors', ways: { replace: {} } })], ['AC/5', "Gyro, 55 t ('Mech)", null], 'they fit what is broken on another');
  await S.order(b, { do: 'work', unit: a.uuid, list: [{ key: gun.key, how: 'replace', from: 'item', item: g.id }, { key: 'gyro', how: 'replace', from: 'item', item: y.id }], team: 'free-1', options: { ...HOME, quality: 'D' } }); eq(T.promised(b).items.size, 2, 'both are promised');
  dice.push(12, 12); await go(30); eq([held(b), a.system.weapons[0].destroyed, a.system.systemHits.gyro], [{ "Left Arm, 55 t ('Mech)": 1 }, false, 0], 'and are in');
  const poor = mech('Poor', {}); poor.flags = { 'mech-foundry': { workshop: { quality: 'A' } } }; dice.push(12); const r = await U.strip(poor, ['w:ac'], { rank: 3, size: 7, short: 0 }, {}, []); eq([r.items.length, /falls apart/.test(r.notes[0])], [0, true], 'what was of the worst quality falls apart');
  await S.stowItem(b, { do: 'break', id: b.system.cargoSupplies.items[0].id, into: 'ground.sparePartsMech' }); eq(b.system.cargoSupplies.items.length, 0, 'or is broken up for spare parts');
}

console.log('Other units');
{
  const [b] = world(), v = make('V', 'ground_vehicle', { tonnage: 40, techBase: 'Inner Sphere', hasTurret: true, weapons: [{ id: 'm', name: 'Medium Laser', location: 'Turret', heat: 3, damage: 5, rangeS: 3, rangeM: 6, rangeL: 9 }] });
  let r = plan(v, { out: ['w:m'], add: [{ item: item('Small Laser'), loc: 'Turret' }, { item: item('C3 Slave'), loc: '' }] }); eq([r.system.gear.c3, r.system.weapons.map(w => `${w.name}, ${w.location}`), r.problems], ['slave', ['Small Laser, Turret'], ['0.5 t too heavy.']], 'a vehicle');
  const f = make('F', 'aerospace_fighter', { tonnage: 50, techBase: 'Clan', heatSinks: { count: 12, type: 'double' }, weapons: [] }, { flags: { 'mech-foundry': { spareTons: 3 } } }); r = plan(f, { add: [{ item: item('Medium Pulse Laser (Clan)'), loc: 'Nose' }, { item: item('Double Heat Sink (Clan)'), loc: 'engine' }] }); eq([r.system.heatSinks.count, r.free, r.problems, r.system.techBase], [13, 0, [], 'Clan'], 'a fighter');
  const s = make('S', 'naval_ship', { shipType: 'dropship_spheroid', techBase: 'Inner Sphere', weapons: [{ id: 'bay', arc: 'nose', name: '2× PPC, Medium Laser', heat: '23', short: '25', medium: '20', long: '', ext: '', ammo: '' }] }, { flags: { 'mech-foundry': { spareTons: 20 } } }), one = C.fitted(s).find(x => x.name === 'PPC'); r = plan(s, { out: [one.key], add: [{ item: item('Large Laser'), loc: 'aft' }] }, { arcs: [{ key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' }] });
  eq([r.system.weapons.map(w => `${w.arc}: ${w.name}, ${w.heat}, ${w.short}`), r.where, r.minutes], [['nose: PPC, Medium Laser, 13, 15', 'aft: Large Laser, 8, 8'], 'yard', 3600 * 5], 'a DropShip\'s bays, in a yard');
  // Straight off a sheet, into the stores.
  await S.stowItem(b, { do: 'unfit', unit: v.uuid, key: 'w:m' }); eq([v.system.weapons.length, held(b)], [0, { 'Medium Laser': 1 }], 'dragged off a sheet');
}
done('component');
