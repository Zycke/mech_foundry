/** Maintenance, salvage, medical care, rushed work and overtime (Campaign Operations). Run: node tests/upkeep.test.mjs */
import { MockDocument, checks, dice, templateData, warnings, cards } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const W = await import('../module/helpers/tw-workshop.mjs');
const U = await import('../module/helpers/tw-upkeep.mjs');
const S = await import('../module/helpers/shared-writes.mjs');
const { rollRushed } = await import('../module/apps/workshop.mjs');
const L = (v, max = v) => ({ value: v, max });
const world = {};
Object.assign(game.actors, { get: (id) => world[id], filter: (f) => Object.values(world).filter(f) });
Actor.updateDocuments = async (list) => { for (const { _id, ...data } of list) await world[_id].update(data); };
const add = (id, type, system = {}, flags = {}) => world[id] = Object.assign(new MockDocument({ id, type, name: id, statuses: new Set(), system: { ...templateData('Actor', type), ...system }, flags }), { testUserPermission: () => true });
const LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'];
const mech = (id, o = {}) => add(id, 'mech', { tonnage: 50, techBase: 'Inner Sphere', heatSinks: { count: 10, type: 'single' }, structure: Object.fromEntries(LOCS.map(l => [l, L(10)])), armor: Object.fromEntries([...LOCS, 'ctRear', 'ltRear', 'rtRear'].map(l => [l, L(10)])), critSlots: Object.fromEntries(LOCS.map(l => [l, []])), ...o });
const flag = (quality) => ({ 'mech-foundry': { workshop: { quality } } });
const roll = (...d) => { dice.length = 0; dice.push(...d); }, used = (label) => eq(dice.length, 0, `  every die used: ${label}`);
const VET = { id: 'x', rank: 2, short: 0, size: 7, left: 480 }, REG = { ...VET, rank: 1 }, HOME = { place: 'basic' };
const keep = (a) => W.recordOf(a);

console.log('Maintenance');
{
  eq([['D', 0], ['D', 5], ['A', 6], ['F', 6], ['C', 4], ['B', 4]].map(([q, m]) => U.upkeepResult(q, m).quality).join(''), 'DEDFCC', 'success: a good one makes it better');
  eq([['A', -2], ['A', -7], ['A', -12], ['B', -6], ['D', -3], ['D', -4], ['D', -5], ['F', -3], ['F', -7]].map(([q, m]) => { const r = U.upkeepResult(q, m); return r.quality + r.damage; }), ['A1', 'A4', 'A4', 'A1', 'D0', 'C0', 'C1', 'E0', 'E1'], 'failure: worse, and rolls on the damage table, as the table has it');
  const a = mech('Hunchback'), t = add('Tank', 'ground_vehicle', { tonnage: 60 }), sq = add('Squad', 'battle_armor', { squadSize: 4, armorValue: 10 });
  eq([a, t, sq, add('Foot', 'infantry')].map(U.upkeepMinutes), [60, 75, 40, 0], 'minutes by the size of the unit; infantry sees to itself');
  const mods = U.upkeepMods(a, VET, HOME), tn = mods.reduce((s, m) => s + m.value, 0);
  eq([tn, U.upkeepMods(a, null, HOME).find(m => m.key === 'skill').value], [6, 10], 'Veteran 5, technology D +1; unattended on 10');
  roll(6); let r = await U.maintain(a, VET, HOME, 8); used('one check');
  eq([r.result.success, r.data['flags.mech-foundry.workshop'].kept, Object.keys(r.data).length], [true, 8, 1], 'made: nothing but the day is noted');
  roll(2, 7, 1, 4); r = await U.maintain(a, REG, HOME, 8); // 7 needed, missed by 5: C and one roll, 7: armor by 1D6
  eq(r.data['flags.mech-foundry.workshop'].quality, 'C', 'missed by 5: a grade worse');
  ok(/quality D → C/.test(r.notes[0]) && /armor lost/.test(r.notes[1]), 'and something is worn: armor');
  eq(r.data['system.armor'].head.value, 6, 'which is on its sheet'); used('and the damage');
}

console.log('Salvage');
{
  const w = mech('Wreck', { weapons: [{ id: 'ml', name: 'Medium Laser', location: 'RT' }, { id: 'ac', name: 'AC/20', location: 'LT', destroyed: true }, { id: 'srm', name: 'SRM 6', location: 'LA', ammoType: 'SRM 6', ammo: 15, shotsPerTon: 15 }], systemHits: { engine: 3, gyro: 0, sensors: 0, lifeSupport: 0 } });
  w.system.structure.ct.value = 0; w.system.structure.la.value = 0; w.system.armor.ct.value = 0;
  const keys = U.salvageOf(w).map(x => x.key);
  eq([keys.includes('w:ml'), keys.includes('w:ac'), keys.includes('w:srm'), keys.includes('engine'), keys.includes('gyro'), keys.includes('loc:ct'), keys.includes('loc:rt')], [true, false, false, false, true, false, true], 'what is whole; not what is destroyed, the arm that is gone, or the center torso');
  const laser = U.salvageOf(w).find(x => x.key === 'w:ml'), tn = U.salvageMods(laser, w, REG, { ...HOME, arm: true, mech: true }).reduce((s, m) => s + m.value, 0), plain = U.salvageMods(laser, w, REG, HOME).reduce((s, m) => s + m.value, 0);
  eq(plain - tn, 2, 'a salvage arm and a \'Mech make it 1 easier each');
  roll(12); let r = await U.strip(w, ['w:ml'], REG, HOME); used('one part');
  eq([r.parts, r.items.map(x => [x.name, x.system.quality]), r.data['system.weapons'][0].destroyed, r.minutes], [0, [['Medium Laser', 'C']], true, laser.way.min], 'out it comes, a level of quality lower, and it can\'t be taken twice');
  const gyro = U.salvageOf(w).find(x => x.key === 'gyro');
  roll(3); r = await U.strip(w, ['gyro'], REG, HOME); w.flags = { 'mech-foundry': { workshop: r.data['flags.mech-foundry.workshop'] } };
  eq([r.parts, r.minutes, U.salvageBlock(gyro, REG, keep(w)) !== '', U.salvageBlock(gyro, VET, keep(w))], [0, gyro.way.min, true, ''], 'failed: the time is gone, only better technicians can try again');
  // A mishap on a 2: 1D6 hurt, a 7+ each to live.
  roll(2, 3, 8, 6, 9); r = await U.strip(w, ['gyro'], VET, HOME); used('a mishap'); eq([r.hurt, r.dead], [2, 1], 'a 2 is a mishap in the team');
  w.system.structure.la.value = 5; roll(); r = await U.strip(w, ['ammo:srm:ammo'], REG, HOME); eq([r.ammo, r.results.length], [[{ name: 'SRM 6', tons: 1 }], 0], 'ammunition needs no roll');
}

console.log('Rushed work and overtime');
{
  const a = mech('Rusher'); a.system.armor.ct.value = 4;
  const j = () => W.jobsOf(a).find(x => x.key === 'armor:ct'), num = (o) => W.jobNumber(j(), 'replace', VET, { ...HOME, quality: 'D', ...o });
  eq([num({}), num({ rush: 1 }), num({ rush: 2 })], [4, 5, 7], 'as a team one or two grades less');
  eq([W.jobMinutes(j(), 'replace', {}), W.jobMinutes(j(), 'replace', { rush: 1 }), W.jobMinutes(j(), 'replace', { rush: 2 }), W.jobMinutes(j(), 'replace', { extra: 1 })], [30, 15, 8, 60], 'in half or a quarter of the time');
  roll(); let r = await W.workOn(a, [{ key: 'armor:ct', how: 'replace' }], VET, { ...HOME, quality: 'D', rush: 1 }, { cycle: 1, held: 50 });
  eq([r.results.length, r.data['system.armor'].ct.value], [0, 10], 'no roll yet: it looks done');
  await a.update(r.data);
  eq([keep(a).pending.length, W.jobsOf(a).length], [1, 0], 'but the roll is owed');
  roll(3); cards.length = 0; await rollRushed(a); used('the owed roll');
  eq([a.system.armor.ct.value, keep(a).pending.length, /gives out/.test(cards.at(-1).context.notes.join())], [4, 0, true], 'failed as the battle begins: the armor is gone again');
  eq(num({ rushed: keep(a).rushed }), 5, 'and what was rushed is 1 harder afterwards');
  r = await W.workOn(a, [{ key: 'armor:ct', how: 'replace' }], { ...VET, rank: 0 }, { ...HOME, quality: 'D', rush: 1 }, { cycle: 1, held: 50 }); ok(/can't rush/.test(r.notes[0]), 'Green technicians can\'t');
  // Rushed, damaged again, repaired again: both rolls count, and the first can still undo it all.
  a.flags = {}; a.system.armor.ct.value = 4; for (const v of [null, 8]) { if (v) a.system.armor.ct.value = v; roll(); await a.update((await W.workOn(a, [{ key: 'armor:ct', how: 'replace' }], VET, { ...HOME, quality: 'D', rush: 1 }, { cycle: 1, held: 50 })).data); }
  eq([a.system.armor.ct.value, keep(a).pending.length], [10, 2], 'what breaks again before its roll can be repaired again'); roll(2, 2); await rollRushed(a); eq(a.system.armor.ct.value, 4, 'and is as it was at first when nothing holds');
  // Putting a faulty repair right in a hurry: gone if it holds, back if not, never a second one.
  const sinks = { key: 'worn:s', label: 'Heat sinks', effect: '2 out of order', kind: '', weaponId: '', rank: -1, ways: { repair: W.way(-1, 120, 1, 'still 1 heat more') }, tech: 'C', tons: 2, sinks: 2 }, hot = mech('Hot', { heatSinks: { count: 8, type: 'single' } });
  const hurry = async (die) => { hot.system.heatSinks.count = 8; hot.flags = { 'mech-foundry': { workshop: { faults: [structuredClone(sinks)] } } }; roll(); const x = await W.workOn(hot, [{ key: 'fault:worn:s', how: 'repair' }], VET, { ...HOME, quality: 'D', rush: 1 }, { cycle: 1, held: 50 }); await hot.update(x.data); const left = W.jobsOf(hot).length; roll(die); await rollRushed(hot); return [left, hot.system.heatSinks.count, keep(hot).faults.map(f => f.key)]; };
  eq([await hurry(12), await hurry(4), await hurry(2)], [[0, 10, []], [0, 10, ['worn:s']], [0, 8, ['worn:s']]], 'a rushed fix of a faulty repair: it holds, not quite, or not at all');
  const base = add('Yard', 'installation', { personnel: { bayTechs: 7 } }, { 'mech-foundry': { workshop: { used: [['free-1', 480]] } } });
  eq(W.teamsAt(base)[0].left, 0, 'after 8 hours a team is done');
  await S.setWorkshop(base, { overtime: { team: 'free-1', on: true } });
  const late = W.teamsAt(base)[0]; eq([late.left, late.late, W.siteMods(late, HOME).find(m => m.label === 'Overtime').value], [240, true, 3], 'unless it works 4 hours more, 3 harder');
  await S.nextCycle(base); eq([W.teamsAt(base)[0].left, W.placeState(base).overtime], [720, ['free-1']], 'and again the next day, until it is told not to');
}

console.log('Battle armor and ships');
{
  const sq = add('Elementals', 'battle_armor', { squadSize: 3, armorValue: 10, troopers: [{ damage: 4 }, { damage: 0 }, { damage: 99 }] });
  eq(W.jobsOf(sq).map(j => [j.key, j.units]), [['suit:1', 4]], 'a suit\'s armor; not the dead trooper\'s');
  roll(12); let r = await W.workOn(sq, [{ key: 'suit:1', how: 'replace' }], VET, { ...HOME, quality: 'D' }, { cycle: 1, held: 50 }); eq(r.data['system.troopers'][0].damage, 0, 'is replaced');
  const ship = add('Hope', 'naval_ship', { tonnage: 3600, shipType: 'dropship_spheroid', structuralIntegrity: L(17, 20), armor: { nose: L(90, 100) }, departments: [{ id: 'e', type: 'engineering', assignedPrimary: 5, xp: 210 }], cargoSupplies: { ship: { spareParts: 40 }, ground: {}, shipAmmo: [], groundAmmo: [] } });
  const crew = W.teamsFor(ship, ship)[0]; eq([crew.id, crew.rank, W.jobsOf(ship).map(j => j.key)], ['crew', 2, ['armor:nose', 'si']], 'a ship is seen to by its crew, as good as its engineers');
  roll(12); eq(await S.work(ship, ship, { list: [{ key: 'armor:nose', how: 'replace' }], team: 'crew', options: { quality: 'D' } }), true, 'the work goes through');
  eq([ship.system.armor.nose.value, W.teamsFor(ship, ship)[0].left, ship.system.cargoSupplies.ship.spareParts < 40, keep(ship).quality], [100, 480 - 150, true, 'D'], 'its armor whole, from its own spare parts, and the two records on one ship don\'t clash');
  eq(W.timeOf(100, { yard: 'dock' }), 50, 'a yard halves the time');
}

console.log('At a base');
{
  const base = add('Depot', 'installation', { personnel: { bayTechs: 7 }, cargoSupplies: { ship: {}, ground: { sparePartsMech: 1 }, shipAmmo: [], groundAmmo: [] } });
  const own = mech('Own'), lost = mech('Lost', { weapons: [{ id: 'ml', name: 'Medium Laser', location: 'RT' }] }); lost.system.structure.ct.value = 0;
  const inf = add('Platoon', 'infantry', { troopers: { value: 24, max: 28 } }), plt = mech('Hurt'); plt.system.pilot = { name: 'Kai', hits: 2 };
  add('Co', 'company', { locations: [{ actorId: 'Depot' }], mtoe: [{ id: 'm', type: 'mech', name: 'Lance', locationId: 'Depot', units: ['Own', 'Lost', 'Hurt'].map(actorId => ({ actorId })), personnel: [{ id: 'p', name: 'Ana', status: 'Wounded', hits: 1, vehicleId: '' }] }, { id: 'i', type: 'infantry', name: 'Foot', locationId: 'Depot', units: [{ actorId: 'Platoon' }] }] });
  eq(U.upkeepDue(own, base), 0, 'never seen to: due at once');
  roll(12); eq(await S.upkeep(base, { do: 'maintain', units: [own.uuid], options: {} }), true, 'maintenance goes through');
  eq([keep(own).quality, U.upkeepDue(own, base), W.teamsAt(base)[0].left < 480], ['E', 28, true], 'better, next in four weeks, a team\'s time spent');
  await S.setWorkshop(base, { garrison: false }); eq(U.upkeepDue(own, base), 7, 'in the field, next week');
  roll(12); eq(await S.upkeep(base, { do: 'strip', wreck: lost.uuid, keys: ['w:ml'], team: 'free-1', options: {} }), true, 'a wreck is stripped');
  eq([base.system.cargoSupplies.items.map(e => [e.name, e.qty]), lost.system.weapons[0].destroyed], [[['Medium Laser', 1]], true], 'its laser is in the stores now');
  roll(8, 6, 7, 3); await S.upkeep(base, { do: 'search', units: [inf.uuid] }); used('the four lost');
  eq([U.casualties(inf).wounded, U.casualties(inf).dead, U.casualties(inf).open], [2, 2, 0], 'of four lost, two are only wounded');
  eq(U.patientsAt(base, [own, lost, inf, plt]).map(p => [p.name, p.hits]), [['Trooper', 1], ['Trooper', 1], ['Kai', 2], ['Ana', 1]], 'the wounded there');
  eq(await S.upkeep(base, { do: 'heal', patients: ['a|Hurt'], options: {} }), false, 'no doctors, no care'); ok(/medical team/i.test(warnings.at(-1)), 'and why');
  await S.setWorkshop(base, { medics: { n: 1, rank: 2 } });
  roll(12, 2); await S.upkeep(base, { do: 'heal', patients: ['a|Hurt', 'p|Co|m|p'], options: {} }); used('two patients');
  eq([plt.system.pilot.hits, world.Co.system.mtoe[0].personnel[0].status, U.medTeams(base)[0].left], [1, 'Wounded', 23], 'one better by a hit, one not; 23 more today');
  eq(await S.upkeep(base, { do: 'heal', patients: ['a|Hurt'], options: {} }), false, 'once a day each');
  await S.nextCycle(base, 1); eq([plt.system.pilot.hits, U.medTeams(base)[0].left], [1, 25], 'the next day');
  await S.nextCycle(base, 15); await S.nextCycle(base, 15);
  eq([plt.system.pilot.hits, world.Co.system.mtoe[0].personnel[0].status, inf.system.troopers.value], [0, 'Healthy', 26], 'time heals the rest; two troopers are back');
}

console.log('Hurt technicians, memorial, casualties');
{
  const R = await import('../module/helpers/roster.mjs'), K = await import('../module/helpers/casualties.mjs');
  const base = world.Depot, co = world.Co, wreck = mech('Trap'); wreck.system.structure.ct.value = 0; base.system.personnel.bayTechs = 7;
  await S.setWorkshop(base, { wreck: { uuid: wreck.uuid, on: true } }); co.system.memorial = [];
  // Rolls a 2: 3 of the team are hurt, the first and last of them live.
  roll(2, 3, 8, 6, 9); await S.upkeep(base, { do: 'strip', wreck: wreck.uuid, keys: ['gyro'], team: 'free-1', options: {} }); used('a mishap');
  eq([base.system.personnel.bayTechs, W.placeState(base).hurt.length, W.teamsAt(base)[0].size, W.teamsAt(base)[0].short > 0], [6, 2, 4, true], 'one Bay Tech dead, two can\'t work: a team of 4, which has it harder');
  eq(co.system.memorial.map(p => [p.job, p.unit, !!p.name]), [['Bay Tech', 'Depot', true]], 'the dead one is remembered');
  const sick = U.patientsAt(base, []).filter(p => p.of === 'Bay Techs'); eq(sick.length, 2, 'the others are patients');
  roll(12); await S.upkeep(base, { do: 'heal', patients: [sick[0].id], options: {} }); eq(W.teamsAt(base)[0].size, 5, 'back at work once healed');
  await S.nextCycle(base, 1); await S.nextCycle(base, 15); eq(W.teamsAt(base)[0].size, 6, 'or after 15 days');

  // A character killed in their 'Mech, whom nobody else crews.
  add('pc', 'character', {}); world.pc.name = 'Jo Tanaka'; const m = mech('Hero'); m.system.pilot = { name: '', actorId: 'pc', hits: 6 };
  const box = { id: 'h', type: 'mech', name: 'Command Lance', locationId: '', units: [{ actorId: 'Hero' }], personnel: [] }; co.system.mtoe.push(box); co.system.personnel.mechPilots = 1;
  eq(R.awaitingMemorial(co).filter(p => p.boxId === 'h').map(p => [p.id, p.name, p.job]), [['sheet:Hero', 'Jo Tanaka', 'MechWarrior']], 'a killed character waits too');
  await R.toMemorial(co, ['sheet:Hero']); eq([co.system.memorial.at(-1).name, m.system.pilot.actorId, m.system.pilot.hits], ['Jo Tanaka', '', 0], 'on the memorial, and the \'Mech is free');
  await R.updateRoster(co, (r) => { R.addPeople(r, r.boxes.at(-1), 1); }); eq([co.system.mtoe.at(-1).personnel[0].vehicleId, m.system.pilot.name === co.system.mtoe.at(-1).personnel[0].name], ['Hero', true], 'the next one takes it over');
  co.system.mtoe.at(-1).personnel[0].status = 'KIA'; await R.updateRoster(co, (r) => { R.dischargePeople(r, r.boxes.at(-1)); r.boxes.pop(); }); eq(co.system.memorial.length, 3, 'a unit that is disbanded leaves its dead to the memorial');

  // Vehicle crews: dead by the book, looked for by the house rule.
  const t = add('Tank2', 'ground_vehicle', { tonnage: 40 }); t.system.conditions.crewKilled = true; const get = game.settings.get;
  game.settings.get = (_s, k) => k !== 'vehicleCrewsSurvive'; eq(U.casualties(t), null, 'a vehicle\'s crew is dead'); game.settings.get = get; eq(U.casualties(t).open, 1, 'unless the setting is on');
  // On the MTOE they may still be alive: not buried with the others, and the next crew has the same chance.
  const hooks = []; Hooks.on = (n, f) => { if (n === 'updateActor') hooks.push(f); }; R.registerRosterSync(); const up = t.update.bind(t); t.update = async (d) => { await up(d); const c = {}; for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(c, k, v); for (const f of hooks) f(t, c, {}, 'gm'); return t; };
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
  co.system.mtoe.push({ id: 'v', type: 'vehicle', name: 'Armor', locationId: 'Depot', units: [{ actorId: 'Tank2' }], personnel: [{ id: 'd1', name: 'Ada Kirov', status: 'KIA', hits: 6, vehicleId: 'Tank2' }] }); co.system.personnel.vehicleCrew = 2; const graves = () => co.system.memorial.length, start = graves(), who = () => co.system.mtoe.at(-1).personnel[0];
  eq([R.awaitingMemorial(co).find(p => p.id === 'd1').open, await R.toMemorial(co), graves() - start], [true, 0, 0], 'a crew nobody looked for is not buried with all the others');
  roll(9); await S.upkeep(base, { do: 'search', units: [t.uuid] }); await settle(); eq([t.system.conditions.crewKilled, who().status], [false, 'Wounded'], 'a 7 to 9: only wounded, on the MTOE too');
  await t.update({ 'system.conditions.crewKilled': true, 'system.conditions.immobile': true, 'system.conditions.immobileCrew': true }); await settle(); roll(10); await S.upkeep(base, { do: 'search', units: [t.uuid] }); await settle();
  eq([who().status, t.system.crew.commanderHit, t.system.conditions.immobile, W.jobsOf(t).map(j => j.key)], ['Healthy', false, false, []], 'a 10+: uninjured, and the tank can move again');
  await t.update({ 'system.conditions.crewKilled': true }); await settle(); roll(4); await S.upkeep(base, { do: 'search', units: [t.uuid] }); await settle(); eq([who().status, U.casualties(t).open, await R.toMemorial(co)], ['KIA', 0, 1], 'less: dead, and now to the memorial');
  await R.updateRoster(co, (r) => { R.addPeople(r, r.boxes.at(-1), 1); }); await settle(); await t.update({ 'system.conditions.crewKilled': true }); await settle(); eq(U.casualties(t).open, 1, 'and the next crew can be looked for as well'); co.system.mtoe.pop();

  const { unitDamageStatus } = await import('../module/helpers/cargo.mjs'), empty = mech('Empty'); empty.system.pilot.hits = 6; empty.system.derived = { armorTotal: L(10), structureTotal: L(10) }; eq(unitDamageStatus(empty), 'Undamaged', 'a \'Mech whose pilot died isn\'t destroyed'); empty.system.structure.ct.value = 0; eq(unitDamageStatus(empty), 'Destroyed', 'one without a center torso is');
  game.users.activeGM.isSelf = true;
  // Only what happened in the battle, and not what is hidden.
  const a = mech('Alpha'), x = mech('Foe'), h = mech('Sneak'); a.system.pilot.hits = 1; const c = { started: true, round: 2, flags: {}, combatants: [[a, 1], [x, -1], [h, -1, true]].map(([actor, disposition, hidden]) => ({ actor, hidden, token: { disposition } })), async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } };
  await K.takeRoll(c); eq(K.casualtiesOf(c), [], 'nothing yet: an old wound is no casualty');
  x.system.structure.ct.value = 0; h.system.structure.ct.value = 0; a.system.pilot.hits = 3; cards.length = 0; await K.tellCasualties(c);
  eq(cards[0].context.sides.map(s => [s.name, s.units, s.people.map(p => [p.status, p.note])]), [['Allies', [], [['Wounded', '2 hits']]], ['Enemy', ['Foe'], []]], 'then the new ones');
  eq(await K.tellCasualties({ ...c, round: 0 }), null, 'an encounter that never began has none');
}
done('upkeep');
