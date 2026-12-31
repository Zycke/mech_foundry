/** Technicians who help each other and learn, jury-rigs, faults in play, morale and fatigue, readiness, refurbishing. Run: node tests/spirit.test.mjs [weeks] [seed] */
import { MockDocument, cards, checks, dice, docs, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks(), WEEKS = Number(process.argv[2]) || 400;
const settings = { calendarStart: '3052-05-01', clockDone: 0, calendarNotes: [] };
game.settings = { get: (_s, k) => k in settings ? settings[k] : true, set: async (_s, k, v) => { settings[k] = v; } };
game.time = { worldTime: 0, serverTime: 0, advance: async (s) => { game.time.worldTime += s; } }; game.users.activeGM.isSelf = true;
class Doc extends MockDocument { testUserPermission() { return true; } toObject() { return structuredClone({ name: this.name, type: this.type, system: this.system }); } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Actor.updateDocuments = async (l) => { for (const { _id, ...d } of l) await game.actors.get(_id).update(d); };
const W = await import('../module/helpers/tw-workshop.mjs'), S = await import('../module/helpers/shared-writes.mjs'), T = await import('../module/helpers/tw-clock.mjs'), F = await import('../module/helpers/tw-faults.mjs'), P = await import('../module/helpers/spirit.mjs'), M = await import('../module/helpers/tw-movement.mjs'), A = await import('../module/helpers/tw-aero.mjs'), O = await import('../module/helpers/mtoe.mjs'), D = await import('../module/apps/debrief.mjs'), U = await import('../module/apps/muster.mjs'), { ammoNeeds } = await import('../module/helpers/tw-supplies.mjs'), { unitWeapons } = await import('../module/helpers/tw-combat.mjs');
const L = (v, max = v) => ({ value: v, max }), LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'], make = (id, type, system = {}, flags = {}) => new Doc({ id, type, name: id, statuses: new Set(), flags, system: { ...templateData('Actor', type), ...system } }), slot = (type, name, hit = false, weaponId) => ({ type, name, hit, ...(weaponId ? { weaponId } : {}) });
const mech = (id) => make(id, 'mech', { tonnage: 50, cost: 4000000, techBase: 'Inner Sphere', movement: { walk: 5, jump: 5 }, heatSinks: { count: 10, type: 'single' }, structure: Object.fromEntries(LOCS.map(l => [l, L(10)])), armor: Object.fromEntries([...LOCS, 'ctRear', 'ltRear', 'rtRear'].map(l => [l, L(100)])), critSlots: { ...Object.fromEntries(LOCS.map(l => [l, []])), ra: [slot('weapon', 'PPC', false, 'p')] }, weapons: [{ id: 'p', name: 'PPC', location: 'RA', heat: 10, damage: 10, rangeS: 6, rangeM: 12, rangeL: 18 }, { id: 'a', name: 'AC/5', location: 'LT', heat: 1, damage: 5, ammoType: 'AC/5', ammo: 0, shotsPerTon: 20, load: { ammo: 20 } }] });
const world = (techs = 21, spirit = {}) => {
  docs.clear(); warnings.length = cards.length = dice.length = 0; game.time.worldTime = settings.clockDone = 8 * 3600; game.combat = null; const b = make('Base', 'installation', { personnel: { bayTechs: techs } }), units = ['A', 'B', 'C', 'D'].map(mech);
  const co = make('Co', 'company', { cbills: 1000000, locations: [{ actorId: 'Base' }], mtoe: [{ id: 'm', type: 'mech', name: 'Lance', locationId: 'Base', xp: 100, units: units.map(u => ({ actorId: u.id })), personnel: units.map(u => ({ id: `p${u.id}`, name: `Pilot ${u.id}`, status: 'Healthy', hits: 0, vehicleId: u.id })) }] }, { 'mech-foundry': { spirit } });
  return { b, co, a: units[0], units };
};
const go = (h) => T.advance(h * 3600), queue = (b) => W.placeState(b).queue, HOME = { place: 'basic', quality: 'D' }, last = () => cards.at(-1).context, sum = (l) => l.reduce((t, m) => t + m.value, 0);

console.log('Teams together');
{
  const { b, a, units } = world(); a.system.armor.ct.value = 4; units[1].system.armor.ct.value = 4; const [t1, t2, t3] = W.teamsAt(b); eq(T.helpersFor(b, t1).map(t => t.id), [t2.id, t3.id], 'two more could help');
  const job = [{ key: 'armor:ct', how: 'replace', from: 'outside' }]; await S.order(b, { do: 'work', unit: a.uuid, list: job, team: t1.id, options: { ...HOME, help: [t2.id] } }); await S.order(b, { do: 'work', unit: units[1].uuid, list: job, team: t2.id, options: HOME });
  eq(queue(b).map(o => [o.help?.length ?? 0, T.isoOf(T.forecast(b).get(o.id)).date, T.isoOf(T.forecast(b).get(o.id)).time]), [[1, '3052-05-01', '16:00'], [0, '3052-05-02', '16:00']], 'it takes as long, and the helper\'s own job waits');
  eq(T.nextTeam(b, a).id, t3.id, 'the third is free'); dice.push(5); await go(8); eq([a.system.armor.ct.value, last().results?.[0]?.tn ?? last().lines[0].r.tn], [100, 3], 'each makes it 1 easier: 3, as a rested company has 1 more'); dice.push(12); await go(24); eq(units[1].system.armor.ct.value, 100, 'and the other one the day after');
  b.system.personnel.bayTechs = 11; eq(T.helpersFor(b, W.teamsAt(b)[0]).length, 0, 'not one below strength');
}

console.log('Rigged up');
{
  const { b, a } = world(); a.system.weapons[0].destroyed = true; a.system.critSlots.ra[0].hit = true; const j = W.jobsOf(a).find(x => x.weaponId === 'p');
  eq([Object.keys(j.ways), W.jobMods(j, 'jury', { rank: 1 }, HOME).map(m => m.value)], [['repair', 'replace', 'jury'], [6]], 'a third way: on the team\'s number alone');
  dice.push(10, 12, 6); await S.work(b, a, { list: [{ key: j.key, how: 'jury' }], team: 'free-1', options: HOME }); const f = W.recordOf(a).faults[0];
  eq([a.system.weapons[0].destroyed, f.effect, F.faultyWeapon(a, a.system.weapons[0]).heat, unitWeapons(a)[0].heat], [false, '2 heat more a shot', 12, 12], 'it works, with what is wrong with it');
  ok(W.jobsOf(a).some(x => /do away with the jury-rig/.test(x.name) && x.ways.repair && x.ways.replace), 'and still has to be done right');
  dice.push(6); await F.shake(a); eq([a.system.weapons[0].destroyed, W.recordOf(a).faults.length], [false, 1], 'a fall: under 7 it holds'); dice.push(7); await F.shake(a); eq([a.system.weapons[0].destroyed, a.system.critSlots.ra[0].hit, W.recordOf(a).faults.length], [true, true, 0], '7 and it gives out');
  a.system.weapons[0].destroyed = true; dice.push(12, 1); await S.work(b, a, { list: [{ key: W.jobsOf(a).find(x => x.weaponId === 'p').key, how: 'jury' }], team: 'free-1', options: HOME }); dice.push(12); await S.work(b, a, { list: [{ key: W.jobsOf(a)[0].key, how: 'repair' }], team: 'free-1', options: HOME }); eq([W.recordOf(a).faults.length, W.jobsOf(a).length], [0, 0], 'done right, nothing is left of it');
}

console.log('Faults in play');
{
  const { a } = world(), put = (x, list) => { x.flags = { 'mech-foundry': { workshop: { faults: list.map((f, i) => ({ key: `f${i}`, label: 'x', kind: '', weaponId: '', ...f })) } } }; };
  put(a, [{ effect: '3 heat more a turn' }, { effect: 'works at half capacity' }, { effect: '1 MP lower' }, { effect: 'Jumping MP 2 lower' }, { effect: '3 heat more when jumping' }]); const mp = M.mechEffectiveMP(a); eq([F.faultHeat(a), F.faultHeat(a, true), mp.walk, mp.jump], [4, 7, 4, 3], 'heat, half a heat sink, walking and jumping');
  put(a, [{ effect: 'fails to fire on a 9+ (2D6, before the to-hit roll)', weaponId: 'p' }, { effect: '1 less damage', weaponId: 'p' }, { effect: 'holds half its ammunition', weaponId: 'a' }]); const w = unitWeapons(a)[0]; eq([w.faultFail, w.damage, ammoNeeds(a)[0].full], [true, 9, 10], 'a weapon that balks and hits less, a bin that holds half');
  const v = make('V', 'ground_vehicle', { movement: { cruise: 5, flank: 8 } }); put(v, [{ effect: 'Cruising MP 2 lower' }, { key: 'stabFront', effect: '+1 to hit from there' }]); eq([M.vehicleEffectiveCruise(v), F.stabilizerFault(v, 'front'), F.stabilizerFault(v, 'rear')], [3, true, false], 'a vehicle'); eq(A.safeThrust({ thrust: { safe: 6 }, derived: { faultThrust: 1 } }), 5, 'a fighter\'s thrust');
}

console.log('Morale and fatigue');
{
  const at = (o) => P.spiritMods({ flags: { 'mech-foundry': { spirit: o } } }); eq([at({}), at({ morale: 1, fatigue: 0 }), at({ morale: 7, fatigue: 17 }), at({ morale: 7, on: false })], [{ combat: 0, work: 1 }, { combat: 1, work: 3 }, { combat: -6, work: -5 }, { combat: 0, work: 0 }], 'the two tables together; nothing when it isn\'t in use');
  const { b, co, a } = world(21, { morale: 7, fatigue: 9 }); eq([P.spiritRolls(a)[0].value, M.autoAttackMods(a, null, null).find(m => m.key === 'spirit').value, W.siteMods({ short: 0 }, { spirit: W.placeState(b).spirit })[0].value], [4, 4, 3], 'broken and worn out: 4 harder to hit, 3 harder to repair');
  Object.assign(co.flags['mech-foundry'].spirit, { morale: 4, fatigue: 1 }); dice.push(3); let r = await P.afterBattle(co, { held: true, losses: 0 }, 100); eq([r.spirit.morale, r.spirit.fatigue, r.spirit.fought], [3, 2, 100], 'the field held, and under their number: morale is higher'); dice.push(4); r = await P.afterBattle(co, { held: true, losses: 0.5, leader: 'force' }, 100); eq(r.spirit.morale, 7, 'half of them lost and their commander: 3 lower');
  Object.assign(co.flags['mech-foundry'].spirit, { morale: 6, fatigue: 6, fought: null, quiet: 0 }); dice.push(8, 12, 12); r = await P.weekly(co, 1e6); eq([r.spirit.fatigue, r.spirit.morale, r.spirit.quiet], [5, 6, 1], 'a quiet week: rested a little'); let s = r.spirit;
  for (let i = 0; i < 3; i++) { co.flags['mech-foundry'].spirit = s; dice.push(...Array(60).fill(12)); s = (await P.weekly(co, 1e6 + i)).spirit; dice.length = 0; } eq([s.fatigue, s.morale, s.quiet], [1, 5, 4], 'after four of them morale is nearer to normal');
  // Broken: mercenaries −1: the lance on 7, the company on 8.
  co.flags['mech-foundry'].spirit = { morale: 7, fatigue: 0 }; dice.push(12, 9, 5, 10, 11, 12, 12, 12, 12, 1); r = await P.weekly(co, 1e6); eq([r.spirit.leaving.map(l => [l.name, l.why, l.gear]), P.standing(co, 0).map(m => m.value)], [[['Pilot A (A)', 'desert', false]], [-1]], 'who wants to leave is listed'); await co.update({ 'flags.mech-foundry.spirit': r.spirit });
  await P.settle(co, r.spirit.leaving[0].id, true); eq([co.system.mtoe[0].personnel.length, co.system.mtoe[0].units.length, P.spiritOf(co).leaving.length], [3, 4, 0], 'let go: the pilot is gone, the \'Mech is not');
}

console.log('Force quality');
{
  const { co, units } = world(), all = (...l) => { units.forEach((u, i) => { [u.system.pilot.gunnery, u.system.pilot.piloting] = l[i % l.length]; }); const q = P.qualityOf(co); return [q.label, q.average, q.count]; };
  eq([[5, 6], [4, 5], [3, 4], [2, 3], [0, 1], [7, 8]].map(x => all(x)[0]), ['Green', 'Regular', 'Veteran', 'Elite', 'Elite', 'Green'], 'a company of one grade has that grade');
  eq([all([5, 6], [4, 5]), all([4, 5], [3, 4]), all([3, 4], [2, 3])], [['Green', 5, 4], ['Regular', 4, 4], ['Veteran', 3, 4]], 'half of each'); eq(P.qualityOf(co).grades, [0, 0, 2, 2], 'and how many of which');
  all([5, 6]); const pc = make('PC', 'character'); pc.items = [['Gunnery/\'Mech', 380], ['Piloting/\'Mech', 230]].map(([name, xp]) => ({ type: 'skill', name, system: { xp } })); for (const u of units) u.system.pilot.actorId = 'PC';
  eq(P.qualityOf(co).average, (0 + 2) / 2, 'a character\'s own skills, not what is on the sheet'); const inf = make('I', 'infantry'), v = make('V', 'ground_vehicle'); Object.assign(inf.system.crew, { gunnery: 3, antiMech: 4 }); Object.assign(v.system.crew, { gunnery: 2, driving: 3 });
  co.system.mtoe[0].units = [{ actorId: 'I' }]; eq(P.qualityOf(co).average, 3.5, 'infantry by Anti-\'Mech'); co.system.mtoe[0].units = [{ actorId: 'V' }]; eq(P.qualityOf(co).average, 2.5, 'vehicles by Driving'); co.system.mtoe[0].units = []; eq([P.qualityOf(co).count, P.forceQuality(co)], [0, 1], 'nobody yet: Regular');
}

console.log('After the battle');
{
  const { b, co } = world(14); b.system.departments = undefined; b.flags = { 'mech-foundry': { workshop: { rank: 1, techXP: 90, medics: { n: 1, rank: 0 } } } }; dice.push(6);
  await D.applyDebrief(co, { held: false, losses: 0.3, leader: '', campaign: false, xp: 15, support: true, boxes: ['m'] }); eq([P.spiritOf(co).morale, P.spiritOf(co).fatigue, co.system.mtoe[0].xp, W.placeState(b).rank, W.placeState(b).medics.rank, b.flags['mech-foundry'].workshop.medicXP], [6, 1, 115, 2, 0, 20], 'lost: morale 2 lower, fatigue, XP, and the technicians are Veterans now');
  const ship = make('S', 'naval_ship', { departments: [{ id: 'x', type: 'bayMaintenance', assignedPrimary: 7, xp: 90 }, { id: 'g', type: 'gunnery', assignedPrimary: 7, xp: 90 }] }); eq(P.supportXP(ship, O.veterancy).data['system.departments'].map(d => d.xp), [110, 90], 'departments: 20 for the Green, and only those who support');
}

console.log('Readiness, refurbishing, suits');
{
  const { b, co, a, units } = world(7, { on: false }), box = co.system.mtoe[0], ready = () => O.UNIT_STATUSES[O.readiness(box)].key; for (const u of units) u.system.derived = { armorTotal: L(100), structureTotal: L(80) }; eq([O.fitness(box), ready()], [1, 'Combat Ready'], 'whole'); units[1].system.structure.ct.value = 0; eq(ready(), 'Lowered Readiness', 'one of four lost'); box.personnel[2].status = box.personnel[3].status = 'KIA'; units[2].system.pilot.hits = units[3].system.pilot.hits = 6; eq(ready(), 'Combat Ineffective', 'and two without pilots'); box.personnel[2].status = box.personnel[3].status = 'Healthy'; units[1].system.structure.ct.value = 10; units[2].system.pilot.hits = units[3].system.pilot.hits = 0; box.status = 'Lowered Readiness'; eq(ready(), 'Lowered Readiness', 'set by hand it can be lower');
  const FAC = { place: 'factory', quality: 'D' }; await S.setWorkshop(b, { place: 'factory' }); const r = W.refurbish(a, { rank: 1, short: 0 }, FAC); eq([r.to, r.minutes, r.cost, sum(r.mods), W.refurbish(a, { rank: 1 }, HOME).why !== ''], ['E', 14 * 480 * 9, 400000, 6, true], 'two weeks\' work, nine times for its class, in a factory only');
  await S.order(b, { do: 'refurbish', unit: a.uuid, team: 'free-1', options: FAC }); eq([co.system.cbills, queue(b)[0].kind], [600000, 'refurbish'], 'paid when it is ordered'); dice.push(12); await go(24 * 127); eq([W.recordOf(a).quality, queue(b).length], ['E', 0], 'four months later it is better');
  const [is, clan] = ['is', 'clan'].map(U.suitOf); eq([is, clan].map(x => [x.system.squadSize, x.system.armorValue, x.system.weapons.map(w => w.name)]), [[4, 10, ['Small Laser', 'SRM 2']], [5, 10, ['Small Laser', 'SRM 2']]], 'the two common suits');
  const made = U.troopData(co, co.system.mtoe, { ...box, units: [], loadout: null }, 9, { like: is }); eq(made.map(m => [m.type, m.system.squadSize]), [['battle_armor', 4], ['battle_armor', 4], ['battle_armor', 1]], 'nine people are two squads and one more');
}

console.log(`${WEEKS} weeks of a company, now and then in battle`);
{
  let seed = Number(process.argv[3]) || 7; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 2147483648, RollWas = globalThis.Roll; globalThis.Roll = class { constructor(f) { this.n = Number(f[0]); } async evaluate() { const l = Array.from({ length: this.n }, () => 1 + Math.floor(rnd() * 6)); this.total = l.reduce((x, y) => x + y, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } };
  const { co } = world(21, {}), bad = [], seen = new Set(); let left = 0;
  for (let i = 1; i <= WEEKS; i++) {
    const t = i * 7 * 86400; if (rnd() < 0.35) { const r = await P.afterBattle(co, { held: rnd() < 0.55, losses: rnd() < 0.2 ? rnd() : 0 }, t - 3 * 86400); co.flags['mech-foundry'].spirit = r.spirit; }
    const r = await P.weekly(co, t); co.flags['mech-foundry'].spirit = r.spirit; const s = r.spirit; seen.add(s.morale); left += s.leaving.length; if (s.morale < 1 || s.morale > 7 || s.fatigue < 0 || s.fatigue > 40 || s.log.length > 30) bad.push(JSON.stringify(s)); s.leaving = [];
  }
  globalThis.Roll = RollWas; ok(!bad.length && seen.size >= 4, `morale went through ${[...seen].sort().join(', ')}; ${left} times somebody wanted to leave`, bad[0]);
}
done('spirit');
