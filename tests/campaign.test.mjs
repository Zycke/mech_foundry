/**
 * Whole campaigns, start to finish, with real dice: a company is raised, its units are shot up by the combat rules, and its base
 * searches for the wounded, salvages, repairs, re-arms and heals day by day until there is nothing left to do. After every step the
 * people, troopers, parts and sheets have to add up. Run: node tests/campaign.test.mjs [campaigns] [seed]
 */
import { MockDocument, checks, docs, messages, templateData, warnings, cards } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const RUNS = Number(process.argv[2]) || 40;
let seed = Number(process.argv[3]) || 1;
const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 2147483648; }, upTo = (n) => 1 + Math.floor(random() * n);
Math.random = random;
globalThis.Roll = class {
  constructor(f) { this.formula = f; }
  async evaluate() {
    const [, n, faces, , mod] = /^\s*(\d*)d(\d+)\s*(([+-]\s*\d+))?/.exec(this.formula) ?? [0, 0, 1, '', '0'];
    const rolled = Array.from({ length: Number(n || 1) }, () => upTo(Number(faces)));
    this.dice = [{ results: rolled.map(result => ({ result })) }];
    this.total = rolled.reduce((a, b) => a + b, 0) + Number(String(mod ?? 0).replace(/\s/g, ''));
    return this;
  }
  toJSON() { return {}; }
};
const hooks = {}, call = (name, ...a) => { for (const f of hooks[name] ?? []) f(...a); };
Hooks.on = (name, f) => { (hooks[name] ??= []).push(f); };
class Doc extends MockDocument {
  constructor(d) { super({ statuses: new Set(), ...d }); }
  testUserPermission() { return true; }
  async toggleStatusEffect() {}
  async update(data) { await super.update(data); const c = {}; for (const [k, v] of Object.entries(data)) foundry.utils.setProperty(c, k, v); call('updateActor', this, c, {}, 'gm'); return this; }
}
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Actor.updateDocuments = async (list) => { for (const { _id, ...d } of list) await game.actors.get(_id).update(d); };
Actor.implementation = { create: async (d) => new Doc({ ...d, id: foundry.utils.randomID() }) };

const R = await import('../module/helpers/roster.mjs'), C = await import('../module/helpers/tw-combat.mjs'), I = await import('../module/helpers/tw-infantry.mjs');
const W = await import('../module/helpers/tw-workshop.mjs'), U = await import('../module/helpers/tw-upkeep.mjs'), S = await import('../module/helpers/shared-writes.mjs');
const { unitsHere, unarmed } = await import('../module/helpers/refuel.mjs'), { ammoNeeds, ammoStock, stockFor } = await import('../module/helpers/tw-supplies.mjs');
const K = await import('../module/helpers/casualties.mjs');
const { battlefield, recoverWrecks, rollRushed } = await import('../module/apps/workshop.mjs'), { unitDestroyed } = await import('../module/helpers/tw-status.mjs');
game.users.activeGM.isSelf = true;
R.registerRosterSync();
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
const L = (v, max = v) => ({ value: v, max }), LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'];
const make = (id, type, system, o = {}) => new Doc({ id, type, name: id, system: Object.assign(templateData('Actor', type), system), ...o });
const gun = (id, name, location, damage, ammo) => ({ id, name, location, damage, heat: 3, short: 3, medium: 6, long: 9, ...(ammo ? { ammoType: name, ammo, shotsPerTon: ammo, load: { ammo } } : {}) });
const mech = (id, o) => {
  const slots = C.standardMechSlots ? C.standardMechSlots() : Object.fromEntries(LOCS.map(l => [l, []])), put = (loc, x) => { const i = slots[loc].findIndex(s => !s || s.type === 'empty'); if (i >= 0) slots[loc][i] = x; else slots[loc].push(x); };
  put('ra', { type: 'weapon', name: 'Large Laser', weaponId: 'll', hit: false }); put('ra', { type: 'weapon', name: 'Large Laser', weaponId: 'll', hit: false }); put('lt', { type: 'weapon', name: 'SRM 6', weaponId: 'srm', hit: false }); put('la', { type: 'heatSink', name: 'Heat Sink #1', hit: false });
  return make(id, 'mech', { tonnage: 50, techBase: 'Inner Sphere', heatSinks: { count: 11, type: 'single' }, structure: { head: L(3), ct: L(16), lt: L(12), rt: L(12), la: L(8), ra: L(8), ll: L(12), rl: L(12) }, armor: { head: L(9), ct: L(20), lt: L(16), rt: L(16), la: L(12), ra: L(12), ll: L(16), rl: L(16), ctRear: L(6), ltRear: L(5), rtRear: L(5) }, critSlots: slots, weapons: [gun('ll', 'Large Laser', 'RA', 8), gun('srm', 'SRM 6', 'LT', 2, 15)] }, o);
};
const FAULTS = [], bad = (cond, what) => { if (!cond) FAULTS.push(what); };

const totals = { days: 0, repairs: 0, failed: 0, healed: 0, dead: 0, salvage: 0, lost: 0, rushed: 0, max: 0 };
async function campaign(n) {
  docs.clear(); cards.length = messages.length = warnings.length = 0;
  const say = (cond, what) => bad(cond, `campaign ${n}: ${what}`);
  const ship = make('Ship', 'naval_ship', { shipType: 'dropship_spheroid', tonnage: 3600, cargoCapacity: null, personnel: { bayTechs: 21, enlisted: 12 }, armor: { nose: L(100) }, structuralIntegrity: L(20), departments: [{ id: 'bm', type: 'bayMaintenance', assignedPrimary: 14, xp: upTo(4) * 100 - 50 }, { id: 'md', type: 'medical', assignedPrimary: 10, xp: upTo(4) * 100 - 50 }], bays: [] });
  Object.assign(ship.system.cargoSupplies.ground, { sparePartsMech: 60, sparePartsVehicle: 30, sparePartsAero: 40, sparePartsBA: 10, fuel: 10 }); ship.system.cargoSupplies.groundAmmo = [{ id: 'am', name: 'SRM 6', value: 5 }];
  const depot = make('Depot', 'installation', { personnel: { bayTechs: 7 } });
  const co = make('Co', 'company', { locations: [{ actorId: 'Ship' }, { actorId: 'Depot' }], personnel: { mechPilots: 20, vehicleCrew: 9, aeroPilots: 9, infantry: 120 } });
  for (const i of [1, 2, 3, 4]) mech(`M${i}`);
  make('T1', 'ground_vehicle', { tonnage: 60, structure: L(24), armor: { front: L(40), left: L(30), right: L(30), rear: L(20), turret: L(30) }, weapons: [gun('ac', 'AC/10', 'Turret', 10, 10)] });
  make('F1', 'aerospace_fighter', { tonnage: 50, structuralIntegrity: L(8), armor: { nose: L(40), leftWing: L(30), rightWing: L(30), aft: L(25) }, weapons: [gun('l', 'Large Laser', 'Nose', 8)], heatSinks: { count: 14, type: 'single' } });
  make('P1', 'infantry', { troopers: L(28) }); make('B1', 'battle_armor', { squadSize: 4, armorValue: 10, troopers: Array.from({ length: 4 }, () => ({ damage: 0 })) });
  co.system.mtoe = [['mech', ['M1', 'M2', 'M3', 'M4']], ['vehicle', ['T1']], ['aerospace', ['F1']], ['infantry', ['P1']], ['infantry', ['B1']]].map(([type, units], i) => ({ id: `b${i}`, type, name: `${type} ${i}`, locationId: 'Ship', personnel: [], units: units.map(actorId => ({ actorId })), xp: 0 }));
  await R.updateRoster(co, (r) => { [4, 1, 1, 28, 4].forEach((k, i) => R.addPeople(r, r.boxes[i], k)); }); await settle();
  const people = () => co.system.mtoe.flatMap(b => b.personnel), recruited = { n: people().length }, all = people().length, grave = () => (co.system.memorial ?? []).filter(p => p.job !== 'Bay Tech'), unit = (id) => game.actors.get(id), person = (id) => people().find(p => p.vehicleId === id);
  say(all === 38 && person('M1').name === unit('M1').system.pilot.name, 'everyone is recruited and named on the sheets');

  let replaced = false;
  // Everything has to agree, at any time.
  const check = async (when) => {
    await settle();
    say(people().length + grave().length === recruited.n, `${when}: ${people().length} people and ${grave().length} on the memorial of ${recruited.n}`);
    for (const id of ['M1', 'M2', 'M3', 'M4', 'F1', 'T1']) { const now = R.crewState(unit(id)), p = person(id); if (!p) continue; say(p.status === now.status && (id === 'T1' || (Number(p.hits) || 0) === now.hits), `${when}: ${id}'s crew is ${now.status}/${now.hits} on the sheet, ${p?.status}/${p?.hits} on the MTOE`); }
    for (const [id, i] of [['P1', 3], ['B1', 4]]) {
      const c = U.casualties(unit(id)), box = co.system.mtoe[i].personnel, up = I.liveTroopers(unit(id)), count = (s) => box.filter(p => p.status === s).length;
      say(up + c.lost === (id === 'P1' ? 28 : 4), `${when}: ${id} troopers`);
      if (!c.open) say(count('Healthy') === up && count('Wounded') === c.wounded && (replaced || grave().length || count('KIA') === c.dead), `${when}: ${id} has ${up} up, ${c.wounded} wounded, ${c.dead} dead; the MTOE ${count('Healthy')}, ${count('Wounded')}, ${count('KIA')}`);
    }
    for (const [k, v] of Object.entries(ship.system.cargoSupplies.ground)) say(v >= 0, `${when}: ${k} ${v}`);
    for (const a of ship.system.cargoSupplies.groundAmmo) say(a.value >= 0, `${when}: ammunition`);
  };
  await check('raised');

  for (const fight of [1, 2]) {
  /* The battle: hits by the combat rules, on everyone, and an enemy that is only a token on the map. */
  const foe = mech(`Foe type ${fight}`), enemy = Object.assign(new Doc({ id: `syn${fight}`, uuid: `Scene.s.Token.t${fight}.Actor.syn`, type: 'mech', name: 'Enemy', documentName: 'Token actor', system: foundry.utils.deepClone(foe.system) }), { isToken: true, toObject: () => ({ _id: 'x', type: 'mech', name: 'Enemy', system: foundry.utils.deepClone(enemy.system), flags: {} }) });
  const token = { id: 't', actor: enemy, name: 'Enemy', disposition: -1, flags: {}, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } };
  canvas.scene = { tokens: [token] };
  const combat = { id: 'c', started: true, round: 3, flags: {}, combatants: [...['M1', 'M2', 'M3', 'M4', 'T1', 'F1', 'P1', 'B1'].map(id => ({ actor: unit(id), token: { disposition: 1 } })), { actor: enemy, token }], async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } };
  await K.takeRoll(combat); say(combat.flags['mech-foundry'].roll.length === 9, 'everyone is on the roll'); const were = Object.fromEntries(['P1', 'B1'].map(id => [id, I.liveTroopers(unit(id))])), killed = () => people().filter(p => p.status === 'KIA' && p.vehicleId).length, dead = killed();
  const hit = async (a, times) => { for (let i = 0; i < times && !unitDestroyed(a); i++) await C.resolveDamageAgainst(a, 'front', [[5, 8, 10, 15][upTo(4) - 1]], []); };
  for (const id of ['M1', 'M2', 'M3', 'M4', 'T1', 'F1']) await hit(unit(id), upTo(14));
  await hit(unit('P1'), upTo(5)); await hit(unit('B1'), upTo(5)); await hit(enemy, 200);
  if (upTo(2) === 1 && R.crewState(unit('M1')).status !== 'KIA') await unit('M1').update({ 'system.pilot.hits': upTo(6) });
  for (const id of ['M1', 'M2']) { const w = foundry.utils.deepClone(unit(id).system.weapons); w[1].ammo = Math.max(0, w[1].ammo - upTo(15)); await unit(id).update({ 'system.weapons': w }); }
  await check('after the battle');
  const [ours, theirs] = K.casualtiesOf(combat), fell = ['P1', 'B1'].filter(id => I.liveTroopers(unit(id)) < were[id]);
  say(ours.name === 'Co' && ours.people.filter(p => p.kia).length === killed() - dead && ours.people.every(p => p.name && p.job && p.unit), `casualties: ${JSON.stringify(ours.people)} for ${killed() - dead} killed`);
  say(!K.casualtiesOf({ ...combat, flags: { 'mech-foundry': { roll: combat.combatants.map(c => [c.actor.uuid, K.stateOf(c.actor)]) } } }).some(x => !x.none), 'old losses are not told again');
  say(ours.troops.length === fell.length && fell.every(id => ours.troops.some(t => t.startsWith(`${id}: ${were[id] - I.liveTroopers(unit(id))} trooper`))), `casualties: ${ours.troops}`);
  say(theirs?.name === 'Enemy' && theirs.units.includes('Enemy') && !theirs.own, 'casualties of the enemy');

  /* The wounded, and the wrecks. */
  await S.upkeep(ship, { do: 'search', units: ['P1', 'B1', 'T1'].map(id => unit(id).uuid) }); await check('searched');
  say(battlefield(ship).some(x => x.uuid === enemy.uuid), 'the enemy lies on the field');
  foundry.applications.api.DialogV2.wait = async (o) => o.buttons[0].callback({}, { form: { elements: new Proxy({}, { get: () => ({ checked: true }) }) } });
  await recoverWrecks(ship);
  const wreck = game.actors.get(W.placeState(ship).wrecks.at(-1)?.split('.')[1]) ?? docs.get(W.placeState(ship).wrecks.at(-1));
  say(wreck && !wreck.isToken && !battlefield(ship).some(x => x.uuid === enemy.uuid), 'its wreck is an actor of its own, and taken only once');

  /* Day by day. */
  let day = 0, last = null; const g = ship.system.cargoSupplies.ground, mine = ['M1', 'M2', 'M3', 'M4', 'T1', 'F1', 'B1'].map(unit);
  const open = () => mine.filter(a => !W.beyond(a) && W.jobsOf(a).length), sick = () => U.patientsAt(ship, unitsHere(ship, { all: true }));
  for (; day < 400; day++) {
    const hours = () => W.teamsAt(ship).filter(t => t.left > 0).sort((a, b) => b.rank - a.rank)[0];
    const due = unitsHere(ship, { all: true }).filter(a => U.upkeepMinutes(a) && !U.wrecked(a) && U.upkeepDue(a, ship) <= 0);
    if (due.length) { say(await S.upkeep(ship, { do: 'maintain', units: due.map(a => a.uuid), options: { place: 'basic' } }), `maintenance refused: ${warnings.at(-1)}`); await check('maintained'); }
    if (hours() && wreck && U.salvageOf(wreck).some(x => x.auto || !U.salvageBlock(x, hours(), W.recordOf(wreck)))) {
      const was = g.sparePartsMech, team = hours(); say(await S.upkeep(ship, { do: 'strip', wreck: wreck.uuid, keys: U.salvageOf(wreck).map(x => x.key), team: team.id, options: {} }), `salvage refused: ${warnings.at(-1)}`); totals.salvage += ship.system.cargoSupplies.ground.sparePartsMech - was; await check('salvaged');
    }
    const patients = sick().filter(p => !p.linked && !W.placeState(ship).treated.includes(p.id)); // half of the campaigns have no care, so that time has to do
    if (patients.length && n % 2) { say(await S.upkeep(ship, { do: 'heal', patients: patients.map(p => p.id), options: {} }), `care refused: ${warnings.at(-1)}`); totals.healed++; await check('treated'); }
    for (const a of open()) {
      const record = W.recordOf(a), jobs = W.jobsOf(a);
      // The best team that has something it can do.
      const can = (t) => jobs.some(j => ['repair', 'replace'].some(h => j.ways[h] && !W.jobBlock(j, h, t, record, W.placeState(ship).cycle, jobs) && !W.hopeless(W.jobNumber(j, h, t, { place: 'basic', quality: record.quality, extra: 3 }))));
      const team = W.teamsAt(ship).filter(t => t.left > 0).sort((x, y) => y.rank - x.rank).find(can); if (!team) continue;
      const list = jobs.map(j => ({ key: j.key, how: ['repair', 'replace'].filter(h => j.ways[h] && !W.jobBlock(j, h, team, record, W.placeState(ship).cycle, jobs)).sort((x, y) => W.jobNumber(j, x, team, { place: 'basic', quality: record.quality }) - W.jobNumber(j, y, team, { place: 'basic', quality: record.quality }))[0], from: 'outside' })).filter(x => x.how);
      if (!list.length) continue;
      const need = Math.max(...jobs.map(j => Math.min(...['repair', 'replace'].filter(h => j.ways[h]).map(h => W.jobNumber(j, h, team, { place: 'basic', quality: record.quality }))))), extra = need > 9 ? 3 : 0;
      const rush = n % 5 === 0 && team.rank > 0 && need < 8 && jobs.every(j => Object.keys(j.ways).every(h => !W.hopeless(W.jobNumber(j, h, team, { place: 'basic', quality: record.quality, rush: 1, rushed: record.rushed })))) ? 1 : 0; if (rush) totals.rushed++;
      if (upTo(2) === 1) for (const x of list) if (x.how === 'replace') x.from = 'stock';
      const was = JSON.stringify(ship.system.cargoSupplies.ground), left = team.left; say(await S.work(ship, a, { list, team: team.id, options: { quality: record.quality, rush, extra } }), `work refused: ${warnings.at(-1)}`); totals.repairs++;
      const now = W.teamsAt(ship).find(t => t.id === team.id); say(now.left <= left, 'time was spent'); if (list.every(x => x.from !== 'stock')) say(JSON.stringify(ship.system.cargoSupplies.ground) === was, 'no parts of ours were used');
      if (rush && upTo(3) === 1) await rollRushed(a);
      await check('repaired');
    }
    for (const a of unarmed(ship)) { const needs = ammoNeeds(a), stock = ammoStock(ship).filter(x => x.tons > 0), lines = needs.map(x => ({ x, from: stockFor(x.name, stock) })).filter(y => y.from).map(({ x, from }) => ({ weaponId: x.weaponId, field: x.field, shots: x.missing, group: from.group, id: from.id })); if (lines.length) await S.rearm(ship, [{ uuid: a.uuid, lines }]); }
    const stuck = !open().some(a => { const r = W.recordOf(a), jobs = W.jobsOf(a); return jobs.some(j => W.teamsAt(ship).some(t => ['repair', 'replace'].some(h => j.ways[h] && !W.hopeless(W.jobNumber(j, h, t, { place: 'basic', quality: r.quality, extra: 3 })) && !W.jobBlock(j, h, t, r, W.placeState(ship).cycle, jobs)))); });
    if (stuck && !sick().length && W.teamsAt(ship).every(t => t.left > 0)) break;
    const booked = W.placeState(ship).used; // (also of a team that is short of people today)
    await S.nextCycle(day % 2 ? depot : ship); await check('next day'); // from either base
    say(W.teamsAt(ship).every(t => t.left === 480 - Math.max(0, (booked.get(t.id) ?? 0) - 480)), 'every base has a new day');
    say(W.placeState(depot).cycle === W.placeState(ship).cycle, 'one calendar for the company');
    last = open().map(a => `${a.id}: ${W.jobsOf(a).map(j => j.key)}`);
  }
  say(day < 400, `not done after a year: ${last}; ${sick().map(p => p.id)}`);
  for (const a of mine) if (W.recordOf(a).pending.length) { await rollRushed(a); say(!W.recordOf(a).pending.length, 'rushed rolls are made'); }
  await check('at the end');
  // Whoever could be repaired is sound: what is left on a sheet is what the rules leave.
  for (const a of mine.filter(x => !W.beyond(x) && x.type !== 'battle_armor' && n % 5)) for (const [k, v] of Object.entries(a.system.armor)) if (v.max && !(a.type === 'mech' && a.system.structure[k.replace('Rear', '')].value <= 0)) say(v.value === v.max || W.jobsOf(a).some(j => j.key === `armor:${k}`), `${a.id} ${k} armor ${v.value}/${v.max}, with no job for it`);
  // No warrior alive is still hurt, no error went unsaid.
  say(people().every(p => p.status !== 'Wounded'), 'nobody is left wounded');

  /* The dead go to the memorial, together or one by one, some of them after their replacements came. */
  totals.days += day; totals.max = Math.max(totals.max, day); totals.dead += people().filter(p => p.status === 'KIA').length; totals.techs = (totals.techs ?? 0) + W.placeState(ship).hurt.length;
  say(!W.placeState(ship).hurt.length, 'hurt technicians are back at work');
  const early = n % 3 === 0, missing = () => ['P1', 'B1'].map(id => U.casualties(unit(id)).dead), fill = async () => {
    const want = missing(); await R.updateRoster(co, (r) => { R.addPeople(r, r.boxes[3], want[0]); R.addPeople(r, r.boxes[4], want[1]); }); recruited.n += want[0] + want[1]; replaced = true; await check('replacements');
  };
  if (early) await fill();
  if (n % 6 === 0 && fight === 1) continue; // the dead of the first battle are still on the MTOE in the second
  const gone = R.awaitingMemorial(co), was = grave().length;
  if (n % 2) for (const p of gone) { say(await R.toMemorial(co, [p.id]) === 1, 'one at a time'); await check('one buried'); } else { say(await R.toMemorial(co) === gone.length, 'all at once'); await check('all buried'); }
  say(!R.awaitingMemorial(co).length && grave().length === was + gone.length && gone.every(p => grave().some(m => m.name === p.name && m.job)), 'everyone is remembered, with a job');
  if (!early) await fill();
  for (const [i, id] of [[0, 'M1'], [0, 'M2'], [0, 'M3'], [0, 'M4'], [1, 'T1'], [2, 'F1']]) if (!person(id)) { await R.updateRoster(co, (r) => { R.addPeople(r, r.boxes[i], 1); }); recruited.n++; await check('a new pilot'); say(person(id)?.status === 'Healthy' && R.crewState(unit(id)).name === person(id)?.name, `${id} has a new pilot`); }
  say(I.liveTroopers(unit('P1')) === 28 && I.liveTroopers(unit('B1')) === 4, `full strength again: ${I.liveTroopers(unit('P1'))}, ${I.liveTroopers(unit('B1'))}`);
  }

  const mineAll = ['M1', 'M2', 'M3', 'M4', 'T1', 'F1'].map(unit); totals.lost += mineAll.filter(a => W.beyond(a)).length;
}

console.log('Links');
{
  docs.clear(); make('Own', 'mech', {}); make('Type', 'mech', {}); make('K', 'company', { mtoe: [{ id: 'm', type: 'mech', units: [{ actorId: 'Own' }], personnel: [] }] });
  const place = (actorId) => { const doc = { actorId, actorLink: false, updateSource(d) { Object.assign(this, d); } }; call('preCreateToken', doc); return doc.actorLink; };
  eq([place('Own'), place('Type')], [true, false], 'a company\'s unit on a map is itself; a type of unit is a copy');
}
console.log(`${RUNS} campaigns of two battles`);
for (let n = 1; n <= RUNS; n++) { try { await campaign(n); } catch (e) { FAULTS.push(`campaign ${n}: ${e.stack.split('\n').slice(0, 4).join(' ')}`); } }
const kinds = new Map(); for (const f of FAULTS) { const k = f.replace(/campaign \d+: /, '').replace(/\d+(\.\d+)?/g, '#'); kinds.set(k, [...(kinds.get(k) ?? []), f]); }
ok(!FAULTS.length, 'everything adds up, at every step', `${FAULTS.length} problems: ${[...kinds.values()].slice(0, 12).map(v => `\n     ×${v.length} ${v[0]}`).join('')}`);
const avg = (v) => Math.round(v / RUNS * 10) / 10;
console.log(`  on average ${avg(totals.days / 2)} days a battle (at most ${totals.max}), ${avg(totals.repairs)} turns of repair, ${avg(totals.dead)} dead, ${avg(totals.lost)} units lost for good, ${avg(totals.salvage)} t salvaged`);
ok(totals.repairs > RUNS && totals.salvage > 0 && totals.healed > 0 && totals.rushed > 0 && totals.dead > 0 && totals.lost > 0, 'and all of it happened: repairs, rushed work, salvage, care, deaths, losses');
done('campaign');
