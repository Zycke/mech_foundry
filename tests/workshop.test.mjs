/** Repairs by Campaign Operations: jobs, teams, rolls, parts and time. Run: node tests/workshop.test.mjs */
import { MockDocument, checks, dice, messages, templateData, warnings, cards } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const W = await import('../module/helpers/tw-workshop.mjs');
const S = await import('../module/helpers/shared-writes.mjs');
const M = await import('../module/helpers/tw-movement.mjs');
const L = (v, max = v) => ({ value: v, max });
const world = {};
Object.assign(game.actors, { get: (id) => world[id], filter: (f) => Object.values(world).filter(f) });
Actor.updateDocuments = async (list) => { for (const { _id, ...data } of list) await world[_id].update(data); };
const add = (id, type, system = {}, flags = {}) => world[id] = Object.assign(new MockDocument({ id, type, name: id, statuses: new Set(), system: { ...templateData('Actor', type), ...system }, flags }), { testUserPermission: () => true });
const slot = (type, name, hit = false, weaponId) => ({ type, name, hit, ...(weaponId ? { weaponId } : {}) });
const LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'];
const mech = (id, o = {}) => add(id, 'mech', { tonnage: 100, techBase: 'Inner Sphere', heatSinks: { count: 20, type: 'single' }, structure: Object.fromEntries(LOCS.map(l => [l, L(l === 'ct' ? 31 : l === 'head' ? 3 : 21)])), armor: Object.fromEntries([...LOCS, 'ctRear', 'ltRear', 'rtRear'].map(l => [l, L(20)])), ...o });
const jet = (id, o = {}, flags = {}) => add(id, 'aerospace_fighter', { tonnage: 50, structuralIntegrity: L(8), armor: Object.fromEntries(['nose', 'leftWing', 'rightWing', 'aft'].map(l => [l, L(40)])), weapons: [{ id: 'l', name: 'Large Laser', location: 'Nose', damage: 8 }], ...o }, flags);
const job = (a, key) => W.jobsOf(a).find(j => j.key === key), brief = (a) => W.jobsOf(a).map(j => [j.key, W.jobMinutes(j, Object.keys(j.ways)[0])]);
const VET = { rank: 2, short: 0 }, REG = { rank: 1, short: 0 }, HOME = { place: 'basic', quality: 'D', extra: 0 };

console.log('What there is to do');
{
  // The Atlas of the book (pp. 204, 208): 7 points gone from a torso of 21, two hits on its LRM 20, damaged armor.
  const atlas = mech('Atlas', { weapons: [{ id: 'lrm', name: 'LRM 20', location: 'LT', destroyed: true }], critSlots: { ...Object.fromEntries(LOCS.map(l => [l, []])), lt: [slot('weapon', 'LRM 20', true, 'lrm'), slot('weapon', 'LRM 20', true, 'lrm'), slot('weapon', 'LRM 20', false, 'lrm')] } });
  atlas.system.structure.lt.value = 14; atlas.system.armor.ra.value = 8;
  eq(brief(atlas), [['armor:ra', 60], ['is:lt', 135], ['lt:w:lrm', 150]], '5 minutes a point of armor, 135 for up to half a torso, 150 for two critical hits');
  eq([W.jobNumber(job(atlas, 'armor:ra'), 'replace', VET, HOME), W.jobNumber(job(atlas, 'armor:ra'), 'replace', VET, { ...HOME, extra: 1 })], [4, 3], 'its armor: Veteran 5, -2, technology D +1 (the book, with the older 6, has 5), and 1 less for twice the time');
  eq([W.jobNumber(job(atlas, 'lt:w:lrm'), 'repair', VET, HOME), W.jobNumber(job(atlas, 'is:lt'), 'repair', VET, HOME)], [3, 6], 'its launcher and its torso likewise 1 below the examples');
  eq([job(atlas, 'lt:w:lrm').tons, W.weaponTons('ER PPC', true), job(atlas, 'armor:ra').tons], [10, 6, 0.77], 'parts weigh what the thing weighs; armor by its points');
  atlas.system.structure.la.value = 0; atlas.system.armor.la.value = 0;
  ok(/replaced first/.test(W.jobBlock(job(atlas, 'armor:la'), 'replace', VET, W.recordOf(atlas), 1, W.jobsOf(atlas))), 'no armor on an arm that is gone');
  atlas.system.structure.ct.value = 0; eq([W.jobsOf(atlas), W.beyond(atlas)], [[], 'its center torso is gone'], 'truly destroyed');
  const f = jet('Lancer', { structuralIntegrity: L(3, 8), crits: { avionics: 2, fcs: 0, sensors: 1, engine: 1, landingGear: true, lifeSupport: false } }); f.system.armor.nose.value = 30; f.system.weapons[0].destroyed = true;
  eq(W.jobsOf(f).map(j => [j.key, j.count, Object.keys(j.ways).join('/')]), [['armor:nose', 1, 'replace'], ['si:new', 3, 'replace'], ['si', 2, 'repair'], ['avionics', 2, 'repair/replace/jury'], ['sensors', 1, 'repair/replace/jury'], ['engine', 1, 'repair/replace/jury'], ['landingGear', 1, 'repair/replace/jury'], ['w:l', 1, 'repair/replace/jury']], 'a fighter: only a quarter of the Structural Integrity can be repaired');
  const tank = add('Tank', 'ground_vehicle', { tonnage: 60, structure: L(20, 30), armor: { front: L(10, 40) }, crits: { ...templateData('Actor', 'ground_vehicle').crits, motiveHits: 2, turretLocked: true } });
  eq(brief(tank), [['armor:front', 90], ['structure', 60], ['motive', 120], ['turret', 90]], 'a vehicle, at 3 minutes a point');
}

console.log('Who does it');
{
  const ship = add('Union', 'naval_ship', { departments: [{ id: 'bm', type: 'bayMaintenance', assignedPrimary: 16, xp: 250 }], personnel: { bayTechs: 20 } }), base = add('Fort', 'installation', { personnel: { bayTechs: 7 } }, { 'mech-foundry': { workshop: { used: [['free-1', 100]], cycle: 3 } } });
  eq(W.teamsAt(ship).map(t => [t.name, W.RANKS[t.rank].label, t.size, t.short, t.left]), [['Tech team 1', 'Veteran', 7, 0, 480], ['Tech team 2', 'Veteran', 7, 0, 480], ['Tech team 3', 'Veteran', 2, 3, 480], ['Spare tech team 1', 'Regular', 4, 2, 480]], '7 to a team with the experience of their department; short ones have it harder');
  eq(W.teamsAt(base).map(t => [t.rank, t.left]), [[1, 380]], 'an installation\'s are Regular, with what is left of their 8 hours');
}

console.log('The work');
{
  const roll = async (a, list, team, o, ctx, ...d) => { dice.length = 0; dice.push(...d); const r = await W.workOn(a, list, { left: 480, ...team }, { ...HOME, ...o }, { cycle: 1, held: 50, ...ctx }); eq(dice.length, 0, '  every die used'); return r; };
  const a = jet('A'); a.system.armor.nose.value = 30; a.system.weapons[0].destroyed = true;
  // Regular 6, armor -2, technology D +1: 5. The laser: a 10 to be repairable, then 6 - 1 = 5.
  let r = await roll(a, [{ key: 'armor:nose', how: 'replace' }, { key: 'w:l', how: 'repair' }], REG, {}, {}, 5, 10, 4);
  eq([r.data['system.armor'].nose.value, r.minutes, r.parts], [40, 50 + 180, job(a, 'armor:nose').tons], 'armor back, its weight taken from the stores, the time spent');
  eq([r.data['system.weapons'][0].destroyed, W.recordOf({ system: {}, flags: { 'mech-foundry': { workshop: r.data['flags.mech-foundry.workshop'] } } }).faults.map(f => f.effect)], [false, ['+1 to hit with it']], 'missed by 1: it works, with a fault');
  await a.update(r.data);
  eq([M.autoAttackMods(a, a.system.weapons[0], null).find(m => m.label === 'Faulty repair')?.value, M.autoAttackMods(a, { id: 'other', name: 'x' }, null).some(m => m.label === 'Faulty repair')], [1, false], 'that tells when it fires');
  const mend = job(a, 'fault:w:l');
  eq([W.jobBlock(mend, 'repair', REG, W.recordOf(a), 2) !== '', W.jobBlock(mend, 'repair', VET, W.recordOf(a), 2), W.jobBlock(mend, 'replace', REG, W.recordOf(a), 2)], [true, '', ''], 'better technicians can put it right, or it is replaced');
  r = await roll(a, [{ key: 'fault:w:l', how: 'repair' }], VET, {}, {}, 12); await a.update(r.data); eq([W.recordOf(a).faults, W.jobsOf(a)], [[], []], 'and then it is as good as new');
  const b = jet('B'); b.system.weapons[0].destroyed = true;
  r = await roll(b, [{ key: 'w:l', how: 'repair' }], REG, {}, {}, 9); await b.update(r.data);
  eq([W.recordOf(b).diag.get('w:l'), r.minutes, /replaced/.test(W.jobBlock(job(b, 'w:l'), 'repair', REG, W.recordOf(b), 1))], ['replace', 0, true], 'no 10: beyond repair, only a new one will do');
  r = await roll(b, [{ key: 'w:l', how: 'replace' }], REG, {}, { held: 3 }); ok(/5 t of spare parts needed, 3 t in store/.test(r.notes[0]), 'and that needs 5 tons');
  // Availability D: Regular 6 - 1 = 5.
  r = await roll(b, [{ key: 'w:l', how: 'replace', from: 'search', avail: 'D' }], REG, {}, {}, 2); await b.update(r.data); ok(/no part to be found/.test(r.notes[0]), 'or luck: nothing to be found');
  r = await roll(b, [{ key: 'w:l', how: 'replace', from: 'search', avail: 'D' }], REG, {}, {}); ok(/looked for one today/.test(r.notes[0]), 'one search a day');
  r = await roll(b, [{ key: 'w:l', how: 'replace', from: 'search', avail: 'D' }], REG, {}, { cycle: 2 }, 4, 7); eq([r.data['system.weapons'][0].destroyed, r.results.at(-1).tn, r.parts], [false, 7, 0], 'a salvaged part makes it 1 harder');
  const c = jet('C', { crits: { avionics: 0, fcs: 0, sensors: 0, engine: 1, landingGear: false, lifeSupport: false } });
  r = await roll(c, [{ key: 'engine', how: 'repair' }], REG, {}, {}, 4); await c.update(r.data); // 7 needed, missed by 3
  const rec = W.recordOf(c), eng = job(c, 'engine');
  eq([W.jobBlock(eng, 'repair', REG, rec, 2) !== '', W.jobBlock(eng, 'repair', VET, rec, 1), W.jobBlock(eng, 'replace', REG, rec, 1)], [true, '', ''], 'failed: only better technicians can try again, or it is replaced');
  c.system.crits.engine = 2; eq(W.jobBlock(job(c, 'engine'), 'repair', REG, rec, 1), '', 'damaged again it is another job');
  const d = jet('D'); d.system.armor.nose.value = 20; r = await roll(d, [{ key: 'armor:nose', how: 'replace' }], REG, { extra: 3 }, {}, 2); eq([r.done, r.minutes, r.parts > 0], [0, 400, true], 'with extra time a 2 still fails; the armor is wasted');
  r = await roll(d, [{ key: 'armor:nose', how: 'replace' }], { rank: 0, short: 3 }, { quality: 'A', place: 'field' }, {}); eq([r.minutes, r.parts, /can't be rolled/.test(r.notes[0])], [0, 0, true], 'what no roll can reach isn\'t begun: no time or parts lost');
  // A new arm comes empty.
  const e = mech('E', { weapons: [{ id: 'ml', name: 'Medium Laser', location: 'LA' }], critSlots: { ...Object.fromEntries(LOCS.map(l => [l, []])), la: [slot('actuator', 'Shoulder', true), slot('actuator', 'Upper Arm Actuator'), slot('heatSink', 'Heat Sink #1'), slot('weapon', 'Medium Laser', false, 'ml')] } });
  e.system.structure.la.value = 0; e.system.armor.la.value = 0;
  r = await roll(e, [{ key: 'loc:la', how: 'replace' }], VET, {}, {}, 12); await e.update(r.data);
  eq([e.system.structure.la.value, W.jobsOf(e).map(j => j.key), e.system.heatSinks.count], [21, ['armor:la', 'la:actuator:1', 'la:heatSink:Heat Sink #1', 'la:w:ml'], 19], 'a new arm: its actuators, heat sink and laser have to go in again');
  r = await roll(e, [{ key: 'la:heatSink:Heat Sink #1', how: 'replace' }, { key: 'la:w:ml', how: 'replace' }], VET, {}, {}, 12, 12); eq([r.data['system.heatSinks'].count, r.data['system.weapons'][0].destroyed], [20, false], 'and then work');
}

console.log('At a base');
{
  const base = add('Depot', 'installation', { personnel: { bayTechs: 7 }, cargoSupplies: { ship: {}, ground: { sparePartsAero: 10 }, shipAmmo: [], groundAmmo: [{ id: 'a', name: 'LRM 10', value: 9 }, { id: 's', name: 'Streak SRM 2', value: 9 }] } });
  const hurt = jet('Hurt'); hurt.system.armor.aft.value = 0; hurt.system.weapons[0].destroyed = true; const far = jet('Far');
  add('Co', 'company', { locations: [{ actorId: 'Depot' }], mtoe: [{ id: 'm', type: 'aerospace', locationId: 'Depot', units: [{ actorId: 'Hurt' }] }] });
  const tons = job(hurt, 'armor:aft').tons; dice.push(12, 12); cards.length = 0;
  eq(await S.work(base, hurt, { list: [{ key: 'armor:aft', how: 'replace' }, { key: 'w:l', how: 'replace' }], team: 'free-1', options: HOME }), true, 'an order goes through');
  eq([hurt.system.armor.aft.value, base.system.cargoSupplies.ground.sparePartsAero, W.teamsAt(base)[0].left], [40, Math.round((10 - tons - 5) * 100) / 100, 480 - 200 - 120], 'the unit whole, spare parts and hours gone');
  ok(/Tech team 1 \(Regular\): 5 h 20 min of work, .* t of spare parts from Depot/.test(cards.at(-1).context.notes.join()), 'and it is told');
  await S.nextCycle(base); eq([W.placeState(base).cycle, W.teamsAt(base)[0].left], [2, 480], 'the next day they have 8 hours again');
  await S.setWorkshop(base, { place: 'maintenance', rank: 3 }); eq([W.placeState(base).place, W.teamsAt(base)[0].rank], ['maintenance', 3], 'the place remembers what it is');
  eq([await S.work(base, far, { list: [{ key: 'w:l', how: 'repair' }], team: 'free-1', options: HOME }), warnings.at(-1)], [false, 'It can only be repaired where it is based.'], 'not for a unit from elsewhere');
  // The Dervish of p. 210: 10 rounds of LRM 10 from each of two bins, 30 of Streak SRM 2: 30 minutes for a Regular team.
  await S.setWorkshop(base, { rank: 1 }); world.Co.system.mtoe[0].units.push({ actorId: 'Dervish' });
  mech('Dervish', { weapons: [['a', 'LRM 10', 2, 12, 12], ['b', 'LRM 10', 2, 12, 12], ['c', 'Streak SRM 2', 20, 50, 50]].map(([id, n, ammo, load, shotsPerTon]) => ({ id, name: n, ammoType: n, ammo, shotsPerTon, load: { ammo: load } })) });
  await S.rearm(base, [{ uuid: world.Dervish.uuid, lines: ['a', 'b', 'c'].map(id => ({ weaponId: id, field: 'ammo', shots: 99, group: 'groundAmmo', id: id === 'c' ? 's' : 'a' })) }]);
  eq([world.Dervish.system.weapons.map(w => w.ammo), W.teamsAt(base)[0].left, /Time: 30 min/.test(messages.at(-1).content)], [[12, 12, 50], 450, true], 're-arming takes time too, as in the example');
}

console.log('The windows');
{
  // Foundry acts on these names itself, before an application's own actions ("tab" cost the workshop its tabs).
  const { readFileSync, readdirSync } = await import('node:fs'), root = new URL('../', import.meta.url), files = (d) => readdirSync(new URL(d, root), { withFileTypes: true }).flatMap(f => f.isDirectory() ? files(`${d}${f.name}/`) : `${d}${f.name}`), taken = ['tab', 'close', 'toggleControls', 'attach', 'detach'];
  const used = [...files('templates/'), ...files('module/')].filter(f => /\.(hbs|mjs)$/.test(f)).flatMap(f => [...readFileSync(new URL(f, root), 'utf8').matchAll(/data-action="([a-zA-Z]+)"/g)].map(m => [f, m[1]]));
  eq(used.filter(([, a]) => taken.includes(a)), [], 'no button uses an action name Foundry keeps for itself');
  const { WorkshopApplication } = await import('../module/apps/workshop.mjs'), own = Object.keys(WorkshopApplication.DEFAULT_OPTIONS.actions); eq(used.filter(([f, a]) => f.endsWith('apps/workshop.hbs') && !own.includes(a)), [], 'and every button of the workshop does something');
}
done('workshop');
