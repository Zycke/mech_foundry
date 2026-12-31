/** Infantry on the MTOE and its actors, made from each other and kept the same. Run: node tests/ranks.test.mjs [rounds] [seed] */
import { MockDocument, checks, docs, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const ROUNDS = Number(process.argv[2]) || 60;
let seed = Number(process.argv[3]) || 11;
const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 2147483648; }, upTo = (n) => 1 + Math.floor(random() * n), one = (l) => l[Math.floor(random() * l.length)];
Math.random = random;
const hooks = {}, call = (name, ...a) => { for (const f of hooks[name] ?? []) f(...a); };
Hooks.on = (name, f) => { (hooks[name] ??= []).push(f); };
class Doc extends MockDocument {
  constructor(d) { super({ statuses: new Set(), ...d }); }
  testUserPermission() { return true; }
  toObject() { return JSON.parse(JSON.stringify({ _id: this.id, name: this.name, type: this.type, system: this.system, flags: this.flags, prototypeToken: this.prototypeToken ?? {} })); }
  async update(data, options = {}) { options = { ...options }; const c = {}; for (const [k, v] of Object.entries(data)) foundry.utils.setProperty(c, k, v); call('preUpdateActor', this, c, options); await super.update(data); call('updateActor', this, c, options, 'gm'); return this; }
}
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Actor.updateDocuments = async (l) => { for (const { _id, ...d } of l) await game.actors.get(_id).update(d); };
let made = 0; Actor.implementation = { create: async (d) => { const t = templateData('Actor', d.type), merge = foundry.utils.mergeObject; return new Doc({ ...d, id: `new${++made}`, system: merge(t, d.system) }); } };

const R = await import('../module/helpers/roster.mjs'), K = await import('../module/helpers/ranks.mjs'), M = await import('../module/apps/muster.mjs'), C = await import('../module/helpers/cargo.mjs'), U = await import('../module/helpers/tw-upkeep.mjs'), S = await import('../module/helpers/shared-writes.mjs'), I = await import('../module/helpers/tw-infantry.mjs'), D = await import('../module/apps/deploy.mjs');
R.registerRosterSync(); K.registerRanks();
globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { const [, n, s] = /(\d*)d(\d+)/.exec(this.f); const l = Array.from({ length: Number(n || 1) }, () => upTo(Number(s))); this.total = l.reduce((a, b) => a + b, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } };
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };
const make = (id, type, system = {}, o = {}) => new Doc({ id, type, name: id, system: Object.assign(templateData('Actor', type), system), ...o });
let ids = 0; const person = (status = 'Healthy') => ({ id: `p${++ids}`, name: `Person ${ids}`, status, hits: status === 'Healthy' ? 0 : status === 'KIA' ? 6 : 1, vehicleId: '' }), some = (n) => Array.from({ length: n }, () => person());
const unit = (id, name, parentId, n, o = {}) => ({ id, name, type: 'infantry', parentId, locationId: 'Ship', personnel: some(n), units: [], xp: 0, ...o });
const RIFLES = { armorType: 'Flak vest', weapons: [{ id: 'a', name: 'Auto-Rifle', ammoType: '' }, { id: 'b', name: 'SRM Launcher', ammoType: 'SRM' }] };
const troops = (id) => [K.strength(game.actors.get(id)).up, K.strength(game.actors.get(id)).max];

const world = (tons) => { // a carrier with as much compartment as wanted
  docs.clear(); warnings.length = 0;
  make('Ship', 'naval_ship', { tonnage: 3600, techBase: 'Inner Sphere', bays: [{ id: 'b', type: 'custom', components: Array.from({ length: tons }, (_, i) => ({ id: `c${i}`, type: 'infantryCompartment', quantity: 1 })) }] });
  return make('Co', 'company', { locations: [{ actorId: 'Ship' }], personnel: { infantry: 100 }, mtoe: [{ id: 'hq', type: 'command', name: 'Battalion' },
    unit('p', 'Assault Platoon', 'hq', 1, { callsign: 'Avenger', xp: 210, loadout: RIFLES }), unit('s1', 'Squad', 'p', 4, { loadout: RIFLES }), unit('s2', 'Squad', 'p', 4, { loadout: RIFLES }), unit('q', 'Guard', 'hq', 9)] });
};
const edit = (co, id, f) => R.updateRoster(co, (r) => f(r.boxes.find(b => b.id === id), r));

console.log('The room they take');
{
  const co = world(1), box = (id) => co.system.mtoe.find(b => b.id === id), ship = game.actors.get('Ship'), before = C.spaceLacking(ship, [box('q')]);
  make('Foot', 'infantry'); const joined = { ...box('q'), units: [{ actorId: 'Foot' }] }, need = (l) => l.map(x => [x.kind, x.need, x.have]);
  eq(need(C.spaceLacking(ship, [joined])), need(before), 'an actor for people who are aboard takes no more room, though a new one has 28 troopers');
  await edit(co, 'q', b => { b.units.push({ actorId: 'Foot' }); }); eq(troops('Foot'), [9, 9], 'it gets as many troopers as there are people');
  const empty = { id: 'x', type: 'infantry', name: 'x', locationId: 'Ship', personnel: [], units: [{ actorId: 'Foot' }] }; game.actors.get('Foot').system.troopers = { value: 28, max: 28, wound: 0 }; co.system.mtoe.push(empty); co.system.mtoe.find(b => b.id === 'q').units = [];
  ok(C.spaceLacking(ship, [empty])[0]?.need > (before[0]?.need ?? 0), 'one without people takes room for its troopers');
}

console.log('Made from the MTOE');
{
  const co = world(40), scene = { tokens: [] }; let box = (id) => co.system.mtoe.find(b => b.id === id);
  eq(M.lacking(co, 'hq').map(x => [x.box.id, x.people]), [['p', 1], ['q', 9], ['s1', 4], ['s2', 4]], 'who has none'); eq(D.deployable(co, 'hq', scene).rows.length, 0, 'nobody to deploy');
  await M.makeTroops(co, box('p'), { how: 'one', list: M.lacking(co, 'p') }); await settle();
  const a = game.actors.get(box('p').units[0].actorId);
  eq([a.type, a.name, troops(a.id), a.system.crew.gunnery, a.system.crew.antiMech, a.prototypeToken.actorLink], ['infantry', 'Avenger', [9, 9], 3, 4, true], 'one platoon of its nine people in three units, Veteran as they are');
  eq([a.system.arms.primary, a.system.arms.secondary, a.system.arms.perSquad, a.system.kit.name, a.system.movement.ground], ['Auto-Rifle (Modern, Generic)', a.system.arms.secondary, 1, 'Flak, Standard', 1], 'with their weapons and kit'); ok(/^SRM/.test(a.system.arms.secondary), 'and the launcher as support');
  eq([M.lacking(co, 'p').length, K.coverOf(co.system.mtoe, box('s1')).id, D.deployable(co, 'hq', scene).rows.map(r => r.actor.name), D.deployable(co, 'hq', scene).empty], [0, 'p', ['Avenger'], ['Guard']], 'the squads are part of it; the Guard still has none');
  await M.makeTroops(co, box('hq'), { how: 'each', list: M.lacking(co, 'hq') }); eq([troops(box('q').units[0].actorId), D.deployable(co, 'hq', scene).empty], [[9, 9], []], 'one for the Guard');
  // Not enough: 40 people in one unit.
  await edit(co, 'q', (b, r) => R.addPeople(r, b, 40)); await settle(); const q = () => box('q').units.map(u => troops(u.actorId));
  eq([q(), K.unmustered(co.system.mtoe, box('q'))], [[[28, 28]], 21], 'more people than a platoon holds'); await M.makeTroops(co, box('q'), { list: M.lacking(co, 'q') }); await settle(); eq([q(), K.unmustered(co.system.mtoe, box('q'))], [[[28, 28], [21, 21]], 0], 'get a second one for the rest');
  const suit = make('Point', 'battle_armor', { squadSize: 5, armorValue: 10, weapons: [{ id: 'l', name: 'Small Laser' }] }), data = M.troopData(co, co.system.mtoe, box('s1'), 12, { like: suit });
  eq(data.map(d => [d.type, d.system.squadSize, d.system.troopers.length, d.system.weapons.length, d.name]), [['battle_armor', 5, 5, 1, 'Squad 1, Avenger 1'], ['battle_armor', 5, 5, 1, 'Squad 1, Avenger 2'], ['battle_armor', 2, 2, 1, 'Squad 1, Avenger 3']], 'battle armor: copies of a squad, the last one smaller');
  eq([K.gearOf({ weapons: [{ name: 'Laser Rifle' }] }).primary.startsWith('Laser Rifle'), K.gearOf({ weapons: [{ name: 'Zorgon Blaster' }] })], [true, { primary: '', secondary: '', perSquad: 0, kit: null, weaponType: 'rifleBallistic', unknown: ['Zorgon Blaster'] }], 'what nobody knows makes generic rifles, and is told');
}

console.log('One change, both places');
{
  const co = world(40), box = (id) => co.system.mtoe.find(b => b.id === id); await M.makeTroops(co, box('q'), { list: M.lacking(co, 'q') }); await settle();
  const a = game.actors.get(box('q').units[0].actorId), n = (s) => box('q').personnel.filter(p => p.status === s).length;
  await edit(co, 'q', (b, r) => R.addPeople(r, b, 3)); eq(troops(a.id), [12, 12], 'three recruits: three troopers');
  await edit(co, 'q', (b, r) => R.dischargePeople(r, b, [b.personnel[0].id])); eq([troops(a.id), co.system.personnel.infantry], [[11, 11], 98], 'one leaves');
  await edit(co, 'q', b => Object.assign(b.personnel[0], { status: 'Wounded', hits: 1 })); eq([troops(a.id), U.casualties(a).wounded], [[10, 11], 1], 'marked wounded: one less is up');
  await edit(co, 'q', b => Object.assign(b.personnel[1], { status: 'KIA', hits: 6 })); eq([troops(a.id), U.casualties(a).dead], [[9, 11], 1], 'marked killed as well');
  await edit(co, 'q', b => Object.assign(b.personnel[0], { status: 'Healthy', hits: 0 })); eq([troops(a.id), U.casualties(a).wounded], [[10, 11], 0], 'and well again');
  await a.update({ 'system.troopers.max': 14, 'system.troopers.value': 13 }); await settle(); eq([n('Healthy'), n('KIA'), co.system.personnel.infantry], [13, 1, 95], 'three more on its sheet: three from the reserves');
  await a.update({ 'system.troopers.max': 10, 'system.troopers.value': 9 }); await settle(); eq([n('Healthy'), n('KIA'), co.system.personnel.infantry], [9, 1, 99], 'four fewer: four back there');
  await a.update({ 'system.troopers.value': 6 }); await settle(); eq([n('Healthy'), K.strengthText(a)], [9, '6 of 10 up: 3 down, not looked for yet, 1 dead'], 'hits in a battle show as numbers until they are looked for');
  await a.update({ 'system.troopers.value': 10 }); await settle(); eq([n('Healthy'), n('KIA'), U.casualties(a).dead], [10, 0, 0], 'all set up again on the sheet: nobody is dead on the MTOE either');
  await a.update({ name: 'Night Watch' }); await settle(); eq(box('q').callsign, 'Night Watch', 'its name is the unit\'s callsign'); await edit(co, 'q', b => { b.callsign = 'Lanterns'; }); eq([a.name, a.prototypeToken.name], ['Lanterns', 'Lanterns'], 'and the other way');
  await edit(co, 'q', b => { b.xp = 310; }); eq([a.system.crew.gunnery, a.system.crew.antiMech], [2, 3], 'Elite now'); await a.update({ 'system.crew.gunnery': 1 }); await edit(co, 'q', b => { b.xp = 0; }); eq([a.system.crew.gunnery, a.system.crew.antiMech], [1, 6], 'a skill entered by hand is left alone');
  await edit(co, 'q', b => { b.loadout = structuredClone(RIFLES); }); eq([a.system.arms.primary, a.system.kit.name], ['Auto-Rifle (Modern, Generic)', 'Flak, Standard'], 'a loadout on the MTOE is on its sheet');
  await a.update({ 'system.arms.primary': 'Laser Rifle (Magna)', 'system.kit': { name: 'Generic Infantry Kit', divisor: 1, encumbering: false } }); await settle(); eq([box('q').loadout.weapons.map(w => w.name), box('q').loadout.armorType], [['Laser Rifle (Magna)', 'SRM Launcher'], 'Generic Infantry Kit'], 'weapons and kit changed there are in the loadout');
}

console.log(`Anything, ${ROUNDS} × 60 times`);
{
  const faults = new Map(); let moves = 0; const bad = (what, x) => { if (!faults.has(what)) faults.set(what, x); };
  for (let round = 0; round < ROUNDS; round++) {
    const co = world(200), box = (id) => co.system.mtoe.find(b => b.id === id), whole = round % 2 === 0; co.system.personnel.infantry = 60;
    if (whole) await M.makeTroops(co, box('p'), { how: 'one', list: M.lacking(co, 'p') }); else await M.makeTroops(co, box('p'), { list: M.lacking(co, 'p') });
    const suit = make('Point', 'battle_armor', { squadSize: 4, armorValue: 6 }); await M.makeTroops(co, box('q'), { list: M.lacking(co, 'q'), like: round % 3 ? suit : null }); await settle();
    const count = () => co.system.personnel.infantry + co.system.mtoe.flatMap(b => b.personnel ?? []).length + (co.system.memorial ?? []).length, total = count(), covers = () => co.system.mtoe.filter(b => K.troopActors(b).length), done = [];
    for (let i = 0; i < 60; i++) {
      const b = one(covers()), people = K.peopleOf(co.system.mtoe, b), a = one(K.troopActors(b)), { up, max } = K.strength(a), p = people.length && one(people), foot = a.type === 'infantry';
      const act = one(['add', 'leave', 'status', 'status', 'hit', 'hit', 'search', 'bury', 'heal', 'max', 'up', 'move']); done.push(act); moves++;
      if (act === 'add') await edit(co, one(K.ranksOf(co.system.mtoe, b)).id, (x, r) => R.addPeople(r, x, upTo(3)));
      else if (act === 'leave' && p) await R.updateRoster(co, (r) => { for (const x of r.boxes) R.dischargePeople(r, x, [p.id]); });
      else if (act === 'status' && p) { const status = one(['Healthy', 'Wounded', 'KIA']); await R.updateRoster(co, (r) => { Object.assign(r.boxes.flatMap(x => x.personnel ?? []).find(x => x.id === p.id), { status, hits: status === 'Healthy' ? 0 : status === 'KIA' ? 6 : 1 }); }); }
      else if (act === 'hit' && up) { if (foot) await a.update({ 'system.troopers.value': up - Math.min(up, upTo(3)) }); else { const t = I.baTroopers(a); t.find(x => x.alive).damage = 99; await a.update({ 'system.troopers': t.map(x => ({ damage: x.damage })) }); } }
      else if (act === 'search') await S.upkeep(game.actors.get('Ship'), { do: 'search', units: [a.uuid] });
      else if (act === 'bury') await R.toMemorial(co);
      else if (act === 'heal') await S.nextCycle(game.actors.get('Ship'), 16);
      else if (act === 'max' && foot && max > 2) { const to = Math.max(1, max + upTo(5) - 3); await a.update({ 'system.troopers.max': to, 'system.troopers.value': Math.max(0, Math.min(to, up + to - max)) }); }
      else if (act === 'up' && foot) await a.update({ 'system.troopers.value': Math.min(max, up + upTo(3)) });
      else if (act === 'move' && whole && p) { const goal = one(['p', 's1', 's2', 'q']); await R.updateRoster(co, (r) => { const from = r.boxes.find(x => x.personnel?.some(y => y.id === p.id)), to = r.boxes.find(x => x.id === goal), q = from.personnel.splice(from.personnel.findIndex(y => y.id === p.id), 1)[0]; (to.personnel ??= []).push(q); }); }
      await settle();
      const at = `round ${round}, ${done.slice(-6).join(' ')}`;
      if (count() !== total) bad('somebody vanished or was made up', `${at}: ${count()} of ${total}`);
      for (const c of covers()) {
        const all = K.peopleOf(co.system.mtoe, c), has = (s) => all.filter(x => x.status === s).length, list = K.troopActors(c).map(x => ({ ...K.strength(x), ...U.casualties(x), room: K.roomIn(x) })), of = (k) => list.reduce((t, x) => t + x[k], 0), spare = K.unmustered(co.system.mtoe, c);
        if (list.some(x => x.up < 0 || x.up > x.max)) bad('troopers out of range', `${at} ${JSON.stringify(list)}`);
        if (all.length && spare === 0 && !warnings.some(w => /no more in the reserves/.test(w)) && has('Healthy') !== of('up') + of('open')) bad('healthy people and troopers up differ', `${at}: ${has('Healthy')} and ${of('up')} + ${of('open')} down ${JSON.stringify(list)}`);
        if (spare === 0 && has('Wounded') !== of('wounded')) bad('the wounded differ', `${at}: ${has('Wounded')} and ${of('wounded')}`);
        if (spare && list.some(x => x.max < x.room)) bad('people left out though there is room', `${at}: ${spare} ${JSON.stringify(list)}`);
      }
      if (faults.size > 3) break;
    }
    if (faults.size > 3) break;
  }
  ok(!faults.size, `the MTOE and the actors agree after each of ${moves} changes`, [...faults].map(([k, v]) => `\n     ${k} (${v})`).join(''));
}
done('ranks');
