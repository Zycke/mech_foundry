/** "Repair all": the GM's units as good as new at once. Run: node tests/repair-all.test.mjs */
import { MockDocument, checks, dice, templateData } from './support/foundry-mock.mjs';
import { dialogs } from './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const A = await import('../module/helpers/repair-all.mjs'), R = await import('../module/helpers/tw-repair.mjs'), { unitDestroyed } = await import('../module/helpers/tw-status.mjs'), { ammoNeeds } = await import('../module/helpers/tw-supplies.mjs'), { strength } = await import('../module/helpers/ranks.mjs'), { effectiveThrust } = await import('../module/helpers/tw-aero.mjs').catch(() => ({}));
const L = (value, max = value) => ({ value, max }), world = [];
Object.assign(game.actors, { get: (id) => world.find(a => a.id === id) ?? null, filter: (f) => world.filter(f), find: (f) => world.find(f), [Symbol.iterator]: () => world[Symbol.iterator]() });
const add = (id, type, system = {}, flags = {}) => { const a = new MockDocument({ id, type, name: id, statuses: new Set(), ownership: {}, system: { ...templateData('Actor', type), ...system }, flags: { 'mech-foundry': flags } }); a.testUserPermission = () => true; world.push(a); return a; };
const LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'];
const wreck = (id, o = {}) => add(id, 'mech', { tonnage: 50, heatSinks: { count: 9, type: 'single' }, structure: Object.fromEntries(LOCS.map(l => [l, L(l === 'ct' ? 0 : 5, 16)])), armor: Object.fromEntries([...LOCS, 'ctRear', 'ltRear', 'rtRear'].map(l => [l, L(0, 20)])), critSlots: { ...Object.fromEntries(LOCS.map(l => [l, []])), ct: [{ type: 'engine', name: 'Engine', hit: true }, { type: 'gyro', name: 'Gyro', hit: true }], lt: [{ type: 'heatSink', name: 'Heat Sink', hit: true }, { type: 'weapon', name: 'AC/10', weaponId: 'ac', hit: true }] },
  systemHits: { engine: 1, gyro: 1, sensors: 0, lifeSupport: 0 }, heat: { value: 22, overflow: 3 }, conditions: { shutdown: true, prone: true, hullDown: false }, pilot: { name: 'P', gunnery: 4, piloting: 5, hits: 6, actorId: '', unconscious: true, unconsciousKey: 'x', checkDue: true }, weapons: [{ id: 'ac', name: 'AC/10', location: 'LT', damage: 10, ammoType: 'AC/10', ammo: 1, shotsPerTon: 10, load: { ammo: 10 }, destroyed: true }, { id: 'ml', name: 'Medium Laser', location: 'RA', damage: 5, jammed: true }], ...o },
{ breached: ['lt'], psr: [{ why: 'x' }], taser: { combat: 'c' }, workshop: { quality: 'B', kept: 12, faults: [{ key: 'sinks', effect: '2 out of order', sinks: 2 }], diag: [['ct:0', 'replace']] } });

console.log("A 'Mech");
{
  const m = wreck('Wreck'); ok(unitDestroyed(m), 'a wreck');
  await A.repairAll([m]); const s = m.system;
  eq([R.repairOptions(m), unitDestroyed(m), LOCS.every(l => s.structure[l].value === 16), Object.values(s.armor).every(a => a.value === a.max)], [[], false, true, true], 'whole: armor, structure, critical hits and weapons');
  eq([s.heat.value, s.heat.overflow, s.conditions, s.systemHits.engine, s.heatSinks.count], [0, 0, { shutdown: false, prone: false, hullDown: false }, 0, 12], 'cold, on its feet, and its sinks are back: the one shot off and the two that were worn out');
  eq([s.weapons[0].ammo, ammoNeeds(m)], [10, []], 'its bins are full'); eq([s.pilot.hits, s.pilot.unconscious, s.pilot.gunnery], [0, false, 4], 'the pilot is well, and as good as before');
  const f = m.flags['mech-foundry']; eq([f.breached, f.psr, f.taser, f.workshop.faults, f.workshop.diag, f.workshop.quality, f.workshop.kept], [null, null, null, [], [], 'B', 12], 'nothing of the fight hangs on it; its quality and maintenance are its own');
  const n = m.updates.length; eq([await A.repairAll([m]), m.updates.length], [0, n], 'a unit that is whole isn\'t written');
  const bare = wreck('Bare'); await A.repairAll([bare], { supplies: false, crew: false }); eq([bare.system.weapons[0].ammo, bare.system.pilot.hits, bare.system.structure.ct.value], [1, 6, 16], 'without supplies and crew, only the machine');
}
console.log('The others');
{
  const tank = add('Tank', 'ground_vehicle', { tonnage: 60, armor: { front: L(0, 30), left: L(1, 20), right: L(2, 20), rear: L(0, 15), turret: L(0, 20), rotor: L(0, 0) }, structure: L(0, 6), crits: { ...templateData('Actor', 'ground_vehicle').crits, motiveHits: 2, engineHit: true, turretLocked: true, stabLeft: true }, conditions: { ...templateData('Actor', 'ground_vehicle').conditions, immobile: true, immobileFrom: 'k', crewKilled: true, stunned: true, stunFrom: 3 }, crew: { name: 'C', gunnery: 4, driving: 5, driverHit: true, commanderHit: true, actorId: '' } });
  const jet = add('Jet', 'aerospace_fighter', { tonnage: 50, fuel: 20, fuelMax: 400, bombs: 0, bombLoad: 5, structuralIntegrity: L(0, 8), armor: Object.fromEntries(['nose', 'leftWing', 'rightWing', 'aft'].map(l => [l, { ...L(3, 40), threshold: 4 }])), crits: { avionics: 2, fcs: 1, sensors: 0, engine: 2, landingGear: true, lifeSupport: true }, conditions: { shutdown: false, outOfControl: true } }, { wreck: { how: 'crash' }, tumble: true });
  const ship = add('Ship', 'naval_ship', { tonnage: 3600, armor: { nose: L(1, 90), left: L(0, 80), right: L(5, 80), aft: L(0, 70) }, structuralIntegrity: L(0, 12), movement: { safeThrust: 4, currentFuel: 100, initialFuel: 15000 }, crits: { ...templateData('Actor', 'naval_ship').crits, cargoHit: 'x', fcs: 2, engine: 3, heatSinks: 4, doors: 1, lifeSupport: true, kfBoom: true }, crew: { hits: 4 }, weapons: [{ id: 'b', name: 'Nose', arc: 'nose', ammo: 'LRM 20 ×2', ammoMax: 'LRM 20 ×24', destroyed: true }] });
  const squad = add('Squad', 'battle_armor', { squadSize: 4, armorValue: 7, troopers: [{ damage: 8 }, { damage: 8 }, { damage: 3 }, { damage: 0 }] }), foot = add('Foot', 'infantry', { troopers: { value: 0, max: 28, wound: 0.5 } });
  ok([tank, jet, ship, foot].every(unitDestroyed), 'all of them wrecks'); await A.repairAll([tank, jet, ship, squad, foot]);
  eq([tank, jet, ship, squad, foot].map(a => [unitDestroyed(a), R.repairOptions(a).length]), Array(5).fill([false, 0]), 'all of them whole');
  eq([tank.system.conditions.immobile, tank.system.conditions.stunFrom, tank.system.crew.driverHit, tank.system.crits.motiveHits], [false, 0, false, 0], 'the tank drives'); eq([jet.system.fuel, jet.system.bombs, jet.system.crits.landingGear, jet.system.conditions.outOfControl, jet.flags['mech-foundry'].wreck, jet.system.armor.nose.threshold], [400, 5, false, false, null, 4], 'the fighter is fueled, bombed up and under control');
  eq([ship.system.movement.currentFuel, ship.system.weapons[0].ammo, ship.system.crits.heatSinks, ship.system.crits.cargoHit, ship.system.crits.kfBoom, ship.system.crew.hits], [15000, 'LRM 20 ×24', 0, '', false, 0], 'the ship as well'); eq([strength(squad), strength(foot)], [{ max: 4, up: 4 }, { max: 28, up: 28 }], 'and every trooper is up');
}
console.log('From the MTOE');
{
  const hero = add('Hero', 'character', { damage: { value: 9 }, fatigue: { value: 4 }, unconscious: true, wounds: [{ type: 'dazed' }], dying: true }), a = wreck('A', { pilot: { name: 'Hero', gunnery: 3, piloting: 4, hits: 0, actorId: 'Hero', unconscious: false } }), b = wreck('B'), c = wreck('C');
  const P = (id, status, vehicleId = '') => ({ id, name: id, status, hits: status === 'Healthy' ? 0 : 3, vehicleId }), co = add('Co', 'company', { memorial: [], locations: [], mtoe: [{ id: 'top', parentId: '', name: 'Company', type: 'command', units: [], personnel: [] }, { id: 'one', parentId: 'top', name: 'Fire Lance', type: 'mech', units: [{ actorId: 'A' }, { actorId: 'B' }], personnel: [P('Hero', 'Wounded', 'A'), P('Bo', 'KIA', 'B')] }, { id: 'two', parentId: 'top', name: 'Scouts', type: 'mech', units: [{ actorId: 'C' }], personnel: [P('Cy', 'Wounded', 'C')] }] });
  eq([A.unitsUnder(co, 'one').map(x => x.id), A.unitsUnder(co, 'top').map(x => x.id)], [['A', 'B'], ['A', 'B', 'C']], 'a unit, or all under a command');
  await A.repairAll(A.unitsUnder(co, 'one'), { company: co, box: 'one' }); const who = (i) => co.system.mtoe[i].personnel.map(p => [p.status, p.hits]);
  eq([unitDestroyed(a), unitDestroyed(b), unitDestroyed(c)], [false, false, true], 'only the lance that was chosen'); eq([who(1), who(2)], [[['Healthy', 0], ['Healthy', 0]], [['Wounded', 3]]], 'with its people, the killed too');
  eq([hero.system.damage.value, hero.system.fatigue.value, hero.system.unconscious, hero.system.wounds, hero.system.dying], [0, 0, false, [], false], 'and the character at the controls');
  game.user.isGM = false; eq([await A.repairAll([c]), unitDestroyed(c)], [0, true], 'nobody but the GM can'); game.user.isGM = true;
}
console.log('The button');
{
  const m = wreck('Asked', { pilot: { name: 'Hero', gunnery: 3, piloting: 4, hits: 0, actorId: 'Hero', unconscious: false } }), box = (checked) => ({ checked }), press = async (supplies, crew, units = [m], o = {}) => { let asked = null; const was = foundry.applications.api.DialogV2.wait; foundry.applications.api.DialogV2.wait = async (d) => { asked = d; return d.buttons[0].callback({}, { form: { elements: { supplies: box(supplies), crew: box(crew) } } }); }; await A.askRepairAll(units, o); foundry.applications.api.DialogV2.wait = was; return asked; };
  const asked = await press(false, true); ok(/can't be undone/.test(asked.content) && /these characters lose all damage, fatigue and wounds: Hero/.test(asked.content), 'it says what it does, and which characters it heals'); eq([unitDestroyed(m), m.system.weapons[0].ammo], [false, 1], 'and keeps to what was ticked');
  eq(await press(true, true, [], { title: 'Empty' }), null, 'a unit without actors has nothing to ask');
  const { readFileSync } = await import('node:fs'), read = (f) => readFileSync(new URL(`../templates/actor/${f}`, import.meta.url), 'utf8');
  eq(['aerospace_fighter', 'battle_armor', 'ground_vehicle', 'infantry', 'mech', 'protomech', 'naval_ship'].filter(t => !/\{\{#if isGM\}\}<button type="button" class="repair-all"/.test(read(`actor-${t}-sheet.hbs`))), [], 'on every unit sheet, for the GM only'); ok(/\{\{#if d\.canRepairAll\}\}<button type="button" class="repair-all" data-box-id/.test(read('parts/mtoe-panel.hbs')), 'and on the MTOE');
}
done('repair all');
