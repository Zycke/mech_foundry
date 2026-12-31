/** The calendar, and work that takes its time. Run: node tests/clock.test.mjs [rounds] [seed] */
import { MockDocument, checks, docs, dice, templateData, warnings, cards } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const ROUNDS = Number(process.argv[2]) || 40;
const settings = { calendarStart: '3052-05-01', clockDone: -1 }, hooks = {};
Hooks.on = (n, f) => { (hooks[n] ??= []).push(f); }; Hooks.once = () => {};
game.settings = { get: (_s, k) => k in settings ? settings[k] : true, set: async (_s, k, v) => { settings[k] = v; } };
game.time = { worldTime: 0, serverTime: 0, advance: async (s) => { game.time.worldTime += s; for (const f of hooks.updateWorldTime ?? []) f(game.time.worldTime, s); } };
game.users.activeGM.isSelf = true;
class Doc extends MockDocument { testUserPermission() { return true; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Actor.updateDocuments = async (l) => { for (const { _id, ...d } of l) await game.actors.get(_id).update(d); };
const T = await import('../module/helpers/tw-clock.mjs'), S = await import('../module/helpers/shared-writes.mjs'), W = await import('../module/helpers/tw-workshop.mjs'), U = await import('../module/helpers/tw-upkeep.mjs');
T.registerClock();
const L = (v, max = v) => ({ value: v, max }), make = (id, type, system = {}, o = {}) => new Doc({ id, type, name: id, statuses: new Set(), system: { ...templateData('Actor', type), ...system }, ...o });
const LOCS = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'], mech = (id, o = {}) => make(id, 'mech', { tonnage: 50, techBase: 'Inner Sphere', heatSinks: { count: 10, type: 'single' }, structure: Object.fromEntries(LOCS.map(l => [l, L(10)])), armor: Object.fromEntries([...LOCS, 'ctRear', 'ltRear', 'rtRear'].map(l => [l, L(100)])), critSlots: Object.fromEntries(LOCS.map(l => [l, []])), ...o });
const world = (techs = 7, units = ['A', 'B']) => { docs.clear(); warnings.length = cards.length = dice.length = 0; game.combat = null; make('Base', 'installation', { personnel: { bayTechs: techs } }); game.actors.get('Base').system.cargoSupplies.ground.sparePartsMech = 60; make('Other', 'installation', { personnel: { bayTechs: 7 } }); for (const u of units) mech(u); make('Co', 'company', { locations: [{ actorId: 'Base' }, { actorId: 'Other' }], mtoe: [{ id: 'm', type: 'mech', name: 'Lance', locationId: 'Base', units: units.map(actorId => ({ actorId })), personnel: [] }] }, { flags: { 'mech-foundry': { spirit: { on: false } } } }); return game.actors.get('Base'); };
const go = async (h) => { await T.advance(h * T.HOUR); }, at = () => T.whenText(T.clockNow(), { year: false }), queue = (b) => W.placeState(b).queue;
/** Damage that takes this many hours: 12 points of armor an hour. */
const hurt = (a, loc, h) => { a.system.armor[loc].value = 100 - h * 12; return { key: `armor:${loc}`, how: 'replace', from: 'outside' }; };
const REPAIR = { place: 'basic', quality: 'D' };

console.log('Dates');
{
  await T.tick(); eq([T.whenText(0), T.whenText(36 * T.HOUR), T.isoOf(31 * T.DAY + 3660)], ['May 1, 3052, 00:00', 'May 2, 3052, 12:00', { date: '3052-06-01', time: '01:01' }], 'the clock counts from the start of the campaign');
  eq(T.timeOfDate(new Date(Date.UTC(3052, 4, 3, 6))), 54 * T.HOUR, 'and back'); await T.setDate(400 * T.DAY + 5 * T.HOUR); eq([T.whenText(T.clockNow()), settings.clockDone === T.clockNow()], ['Jun 5, 3053, 05:00', true], 'another date, with nothing done meanwhile');
  await T.setDate(-T.clockNow() * 0); settings.calendarStart = '3052-05-01'; game.time.worldTime = 8 * T.HOUR; settings.clockDone = 8 * T.HOUR;
}

console.log('A day\'s work');
{
  const b = world(), a = game.actors.get('A'); await S.order(b, { do: 'work', unit: a.uuid, list: [hurt(a, 'ct', 3), hurt(a, 'lt', 7)], team: 'free-1', options: REPAIR });
  eq([queue(b).map(o => o.minutes), a.system.armor.ct.value, [...T.forecast(b).values()].map(t => T.whenText(t, { year: false }))], [[180, 420], 64, ['May 1, 11:00', 'May 2, 10:00']], 'nothing is done yet: 3 hours, then 5 today and 2 tomorrow from 8 in the morning');
  await go(2); eq([a.system.armor.ct.value, queue(b)[0].left], [64, 60], 'after 2 hours it isn\'t done'); dice.push(12); await go(1); eq([a.system.armor.ct.value, queue(b).length, cards.at(-1).context.unitName], [100, 1, 'A'], 'after 3 it is, the dice fall, and it is told');
  await go(12); eq([queue(b)[0].left, W.teamsAt(b)[0].left], [120, 0], 'after 8 hours of work they are done for the day'); await go(8); eq(queue(b)[0].left, 120, 'and rest at night'); dice.push(12); await go(3.5); eq([a.system.armor.lt.value, at()], [100, 'May 2, 10:30'], 'and finish the next morning');
  eq(W.placeState(b).cycle, W.placeState(game.actors.get('Other')).cycle, 'the same day at every base');
}

console.log('Overtime, teams, battles');
{
  game.time.worldTime = 8 * T.HOUR; settings.clockDone = 8 * T.HOUR; const b = world(14), a = game.actors.get('A'), c = game.actors.get('B'); await S.setWorkshop(b, { overtime: { team: 'free-1', on: true } });
  await S.order(b, { do: 'work', unit: a.uuid, list: [hurt(a, 'ct', 8), hurt(a, 'rt', 1)], team: 'free-1', options: REPAIR }); await S.order(b, { do: 'work', unit: c.uuid, list: [hurt(c, 'ct', 8)], team: 'free-2', options: REPAIR });
  eq(queue(b).map(o => T.isoOf(T.forecast(b).get(o.id)).time), ['16:00', '18:00', '16:00'], 'two teams at once; an hour of overtime takes two'); eq([T.nextTeam(b, a).id, T.busyUntil(b).get('free-1') / T.HOUR], ['free-2', 18], 'the other one is free first');
  dice.push(12, 12); await go(8); eq([a.system.armor.ct.value, c.system.armor.ct.value], [100, 100], 'both done at 4 in the afternoon'); dice.push(12); await go(2); eq([a.system.armor.rt.value, cards.at(-1).context.lines?.length > 0], [100, true], 'the overtime at 6');
  // Overtime is 3 harder: Regular 6, armor -2, technology D +1, +3.
  const line = JSON.stringify(cards.at(-1).context); ok(/Overtime/.test(line), 'at +3');
  await go(14); await S.order(b, { do: 'work', unit: a.uuid, list: [hurt(a, 'lt', 2)], team: 'free-1', options: REPAIR }); game.combat = { started: true, combatants: [{ actor: a }], flags: {} }; await go(5); eq([queue(b)[0].left, queue(b).length], [120, 1], 'in a battle its repairs wait'); game.combat = null; dice.push(12); await go(2); eq(queue(b).length, 0, 'and go on afterwards');
}

console.log('Before the work');
{
  game.time.worldTime = 8 * T.HOUR; settings.clockDone = 8 * T.HOUR; const b = world(), a = game.actors.get('A'); a.system.weapons = [{ id: 'g', name: 'Gauss Rifle', location: 'RT', destroyed: true }, { id: 'h', name: 'Gauss Rifle', location: 'LT', destroyed: true }, { id: 'k', name: 'Gauss Rifle', location: 'CT', destroyed: true }]; b.system.cargoSupplies.ground.sparePartsMech = 20;
  dice.push(4); await S.order(b, { do: 'work', unit: a.uuid, list: [{ key: 'w:g', how: 'repair', from: 'stock' }], team: 'free-1', options: REPAIR }); eq([queue(b).length, W.recordOf(a).diag.get('w:g')], [0, 'replace'], 'whether it can be repaired is known at once, and costs no time');
  await S.order(b, { do: 'work', unit: a.uuid, list: ['g', 'h'].map(k => ({ key: `w:${k}`, how: 'replace', from: 'stock' })), team: 'free-1', options: REPAIR }); eq([queue(b).length, T.promised(b).parts.get('system.cargoSupplies.ground.sparePartsMech')], [1, 15], '20 t of parts are enough for one Gauss rifle: they are promised to it');
  dice.push(2); await S.order(b, { do: 'work', unit: a.uuid, list: [{ key: 'w:k', how: 'replace', from: 'search', avail: 'F' }], team: 'free-1', options: REPAIR }); eq([queue(b).length, /no part/.test(JSON.stringify(cards.at(-1).context))], [1, true], 'a part has to be found first');
  await S.order(b, { do: 'work', unit: a.uuid, list: [{ key: 'w:g', how: 'replace', from: 'stock' }], team: 'free-1', options: REPAIR }); eq([queue(b).length, warnings.at(-1)], [1, 'Pick what to repair.'], 'the same job isn\'t ordered twice'); await S.order(b, { do: 'cancel', ids: [queue(b)[0].id] }); eq([queue(b).length, T.promised(b).parts.size], [0, 0], 'called off');
}

console.log('Everyone ready in one go');
{
  const { getReady, unitState } = await import('../module/helpers/ready.mjs'); game.time.worldTime = 8 * T.HOUR; settings.clockDone = 8 * T.HOUR; const b = world(14), a = game.actors.get('A'), c = game.actors.get('B'); hurt(a, 'ct', 2); hurt(a, 'lt', 1); c.system.weapons = [{ id: 'l', name: 'LRM 20', ammoType: 'LRM 20', ammo: 0, shotsPerTon: 6, load: { ammo: 12 } }, { id: 's', name: 'SRM 6', ammoType: 'SRM 6', ammo: 0, shotsPerTon: 15, load: { ammo: 15 } }]; b.system.cargoSupplies.groundAmmo = [{ id: 'x', name: 'LRM 20', value: 5 }];
  const row = (x) => { const s = unitState(b, x); return [s.state, s.repair.text, s.ammo.text, s.upkeep.text]; }; eq([row(a), row(c)], [['work', '2 jobs', 'full', 'due'], ['work', 'sound', 'low', 'due']], 'what each lacks');
  eq([await getReady(b, [a, c]), queue(b).map(o => `${o.what} ${o.kind}`).sort(), new Set(queue(b).map(o => o.team)).size], [2, ['A maintain', 'A work', 'A work', 'B maintain', 'B rearm'], 2], 'all of it ordered, shared between the teams');
  eq([row(a), row(c)], [['ordered', 'under way', 'full', 'under way'], ['work', 'sound', 'part missing', 'under way']], 'and seen to be, with what the stores don\'t have'); eq(await getReady(b, [a, c]), 0, 'once');
  dice.push(12, 12, 12, 12); await go(9); eq([row(a), row(c)], [['ready', 'sound', 'full', 'in 28 d'], ['work', 'sound', 'none in store', 'in 28 d']], 'then they are');
}

console.log('The rest of the base');
{
  game.time.worldTime = 8 * T.HOUR; settings.clockDone = 8 * T.HOUR; const b = world(), a = game.actors.get('A'), c = game.actors.get('B'); await S.setWorkshop(b, { auto: true, medics: { n: 1, rank: 1 } }); a.system.pilot.hits = 2; a.system.pilot.name = 'Kai';
  dice.push(12); await go(24 - 8 + 0.5); eq([a.system.pilot.hits, queue(b).map(o => [o.kind, o.what])], [1, [['maintain', 'A'], ['maintain', 'B']]], 'at midnight the doctors have seen the wounded, and maintenance that is due is ordered');
  dice.push(12, 12); await go(10); eq([U.upkeepDue(a, b), queue(b).length], [28, 0], 'which takes its time as well'); await S.setWorkshop(b, { care: { ids: ['a|A'], on: false } }); await go(24 * 13); eq(a.system.pilot.hits, 1, 'left alone by the doctors'); await go(24 * 3); eq(a.system.pilot.hits, 0, 'they are well after 15 days');
  await S.setWorkshop(b, { auto: false }); c.system.weapons = [{ id: 'l', name: 'LRM 20', ammoType: 'LRM 20', ammo: 0, shotsPerTon: 6, load: { ammo: 12 } }]; b.system.cargoSupplies.groundAmmo = [{ id: 'x', name: 'LRM 20', value: 5 }];
  await S.order(b, { do: 'rearm', units: [{ uuid: c.uuid, lines: [{ weaponId: 'l', field: 'ammo', shots: 12, group: 'groundAmmo', id: 'x' }] }] }); eq([queue(b)[0].minutes, c.system.weapons[0].ammo, T.promised(b).ammo.get('groundAmmo|x')], [20, 0, 2], 'two tons take a Regular team 20 minutes'); await go(12); eq([c.system.weapons[0].ammo, b.system.cargoSupplies.groundAmmo[0].value], [12, 3], 'then they are loaded');
  c.system.structure.ct.value = 0; await S.order(b, { do: 'strip', wreck: c.uuid, keys: ['gyro', 'sensors'], team: 'free-1', options: {} }); const n = queue(b).length, m = queue(b).map(o => o.minutes); dice.push(12, 12); await go(24); eq([n, m, queue(b).length], [2, [120, 75], 0], 'and salvage'); eq(b.system.cargoSupplies.items.map(e => e.name).sort(), ["Gyro, 50 t ('Mech)", "Sensors ('Mech)"], 'its parts are in the stores then');
}

console.log(`Any clock, ${ROUNDS} times`);
{
  let seed = Number(process.argv[3]) || 5; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 2147483648, upTo = (n) => 1 + Math.floor(rnd() * n), faults = [];
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { const n = /^2d/.test(this.f) ? 2 : 1, l = Array.from({ length: n }, () => upTo(6)); this.total = l.reduce((x, y) => x + y, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } };
  for (let r = 0; r < ROUNDS; r++) {
    game.time.worldTime = upTo(5) * 40000; settings.clockDone = game.time.worldTime; const names = ['A', 'B', 'C', 'D'], b = world(7 * upTo(3), names), say = (c, m) => { if (!c) faults.push(`round ${r}: ${m}`); };
    for (const t of W.teamsAt(b)) if (rnd() < 0.4) await S.setWorkshop(b, { overtime: { team: t.id, on: true } });
    for (const n of names) { const a = game.actors.get(n), locs = LOCS.filter(() => rnd() < 0.5); if (locs.length) await S.order(b, { do: 'work', unit: a.uuid, list: locs.map(l => hurt(a, l, upTo(7))), team: `free-${upTo(W.teamsAt(b).length)}`, options: { ...REPAIR, extra: upTo(3) - 1 } }); }
    const plan = T.forecast(b), all = queue(b), ends = new Map(), begin = T.clockNow(), total = all.reduce((s, o) => s + o.minutes, 0); let worked = 0;
    for (let i = 0; i < 4000 && queue(b).length; i++) {
      const left = queue(b).reduce((s, o) => s + o.left, 0), had = new Set(queue(b).map(o => o.id)), before = T.clockNow(); await T.advance(upTo(20) * 1800); const now = new Set(queue(b).map(o => o.id));
      for (const id of had) if (!now.has(id)) { ends.set(id, T.clockNow()); say(plan.get(id) > before - 1 && plan.get(id) <= T.clockNow() + 1, `order forecast for ${plan.get(id)}, done between ${before} and ${T.clockNow()}`); }
      worked += left - queue(b).reduce((s, o) => s + o.left, 0);
      for (const t of W.teamsAt(b)) say(t.left >= -1e-6, `${t.id} worked too long: ${t.left}`);
    }
    const days = (Math.floor(T.clockNow() / T.DAY) - Math.floor(begin / T.DAY) + 1), most = W.teamsAt(b).length * 720 * days;
    say(ends.size === all.length && Math.abs(worked - total) < 0.01, `${ends.size} of ${all.length} done, ${worked} of ${total} minutes`); say(worked <= most, 'more work than hours');
    // The same in one go.
  }
  ok(!faults.length, 'each order is done when it was said to be, and nobody works more than their hours', faults.slice(0, 4).join('\n     '));
  const same = []; for (const [n, h] of [[1, 50], [50, 1], [8, 6.25], [200, 0.25]]) { seed = 77; game.time.worldTime = 8 * T.HOUR; settings.clockDone = 8 * T.HOUR; const b = world(14), a = game.actors.get('A'), c = game.actors.get('B'); for (const [x, t] of [[a, 1], [c, 2]]) await S.order(b, { do: 'work', unit: x.uuid, list: LOCS.map(l => hurt(x, l, 3)), team: `free-${t}`, options: REPAIR }); for (let i = 0; i < n; i++) await go(h); same.push(JSON.stringify([[a, c].map(u => Object.values(u.system.armor).map(x => x.value)), queue(b).map(o => Math.round(o.left)), W.placeState(b).cycle])); }
  ok(new Set(same).size === 1, 'two days at once, by the hour or by the quarter come to the same', [...new Set(same)].join('\n'));
}
done('clock');
