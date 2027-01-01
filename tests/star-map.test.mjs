/** The system map: orbits, courses, ships under way, fuel, orders and battles. Run: node tests/star-map.test.mjs */
import { MockDocument, checks, docs, messages, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';
const { ok, eq, done } = checks(), settings = { calendarStart: '3052-01-01', clockDone: 0, calendarNotes: [], starSystems: [], starShips: [] }, stopped = [], DAY = 86400, near = (a, b, e = 0.02) => Math.abs(a - b) <= e, r2 = (n) => Math.round(n * 100) / 100;
game.settings = { register() {}, get: (_s, k) => k in settings ? settings[k] : true, set: async (_s, k, v) => { settings[k] = structuredClone(v); } };
game.time = { worldTime: 0, advance: async (s) => { game.time.worldTime += s; } }; game.users.activeGM.isSelf = true;
Hooks.callAll = (n, ...a) => { if (n === 'mechFoundryDates') stopped.push(a[0].length); };
const all = []; game.actors = Object.assign(all, { get: (id) => all.find(a => a.id === id) }); const addActor = (a) => all.push(a);
globalThis.fromUuidSync = (u) => docs.get(u) ?? null;
const C = await import('../module/helpers/star-course.mjs'), T = await import('../module/helpers/star-traffic.mjs'), D = await import('../module/apps/star-draw.mjs');
// A system like those of a campaign: a 0.9 Sol star, worlds at 0.8, 1.1, 4 and 11 AU, a gas giant with a moon, a belt.
const raw = { name: 'Test <b>System</b>', star: 'G8', mass: 0.9, full: false, bodies: [{ name: 'Zenith jump point', kind: 'jump' }, { name: 'Nadir jump point', kind: 'jump' }, { name: 'Farm', au: 0.82, phase: 0 }, { name: 'Dock', kind: 'station', au: 1.08, period: 432, phase: 90 }, { name: 'Mine', au: 4.1, phase: 200, facts: [['Gravity', '0.7 g'], 'odd'] }, { name: 'Rocks', kind: 'belt', au: 5 }, { name: 'Big', kind: 'giant', au: 11.4, phase: 30 }, { name: 'Port', kind: 'moon', parent: 'Big', period: 21.8 }, { name: 'Dock', kind: 'weird' }] };
const S = C.cleanSystem(raw);

console.log('A system from a file');
eq([S.name, S.id, S.full, S.bodies.length, S.bodies.at(-1).id, S.bodies.at(-1).kind], ['Test System', 'test-system', false, 9, 'dock-2', 'planet'], 'names cleaned, no id twice, no kind it doesn’t know');
eq([C.bodyOf(S, 'mine').facts, C.bodyOf(S, 'port').parent, C.bodyOf(S, 'port').au > 0], [[['Gravity', '0.7 g']], 'big', true], 'facts and moons');
{ let m = ''; try { C.cleanSystem({ hello: 1 }); } catch (e) { m = e.message; } ok(/isn't a star system/.test(m), 'something else is refused'); }
eq(C.cleanSystem(JSON.parse(JSON.stringify(S))), S, 'saved and loaded again it is the same'); eq(C.blankSystem('New', 'K5').bodies.map(b => b.kind), ['jump', 'jump'], 'a new one has its jump points');

console.log('Orbits');
eq([Math.round(C.periodOf(S, C.bodyOf(S, 'farm'))), C.periodOf(S, C.bodyOf(S, 'dock')), Math.round(C.periodOf(S, C.bodyOf(S, 'mine')))], [286, 432, 3196], 'a year by Kepler for the star’s mass, unless one is given');
{ const a = C.bodyAt(S, 'dock', 0), b = C.bodyAt(S, 'dock', 216 * DAY), m = C.bodyAt(S, 'port', 5 * DAY), g = C.bodyAt(S, 'big', 5 * DAY), z = C.bodyAt(S, 'zenith-jump-point', 0), n = C.bodyAt(S, 'nadir-jump-point', 0); eq([r2(a.x), r2(a.y), r2(b.y)], [0, 1.08, -1.08], 'half a year later it is across'); ok(C.gap(m, g) < 0.021 && C.gap(m, g) > 0, 'a moon stays with its planet'); ok(z.z > 4 && n.z === -z.z && near(C.transit(z.z, 1).days, 6.19, 1.5), 'jump points over the poles', [z.z, C.transit(z.z, 1).days]); }

console.log('Courses');
eq([r2(C.transit(1, 1).days), r2(C.transit(1, 1).burn)], [2.86, 2.86], '1 AU at 1 G: 2.86 days, thrusting all the way');
{
  // The planning table of a campaign's system: days from a station at 1.08 AU, at the mean distance.
  const mean = (au) => Math.hypot(au, 1.08), days = (au, p) => C.transit(mean(au), C.PROFILES[p].g, C.PROFILES[p].cap).days;
  const table = { 1.95: [18, 30, 7, 10], 2.75: [30, 50, 10, 16], 4.1: [45, 75, 16, 24], 7.2: [75, 120, 24, 38], 11.4: [110, 180, 35, 55] };
  for (const [au, [a, b, c, d]] of Object.entries(table)) ok(days(+au, 'commercial') >= a && days(+au, 'commercial') <= b && days(+au, 'priority') >= c && days(+au, 'priority') <= d, `${au} AU: commercial and priority as such tables have them`, [days(+au, 'commercial'), days(+au, 'priority')]);
  const p = C.transit(11, 1, 0.25), c = C.transit(11, 1, 0.085), f = C.transit(11, 1); ok(near(p.burn, 1.02) && near(c.burn, 0.35) && f.burn > 9, 'coasting saves fuel', [p.burn, c.burn, f.burn]); eq(r2(C.transit(0.01, 1, 0.25).peak) < 0.25, true, 'a short hop never gets that fast');
}
const way = C.plot(S, 'dock', 'mine', 0, { g: 1, cap: 0.25 });
ok(C.gap(way.legs[0].b, C.bodyAt(S, 'mine', way.arrive)) < 1e-6 && C.gap(way.legs[0].b, C.bodyAt(S, 'mine', 0)) > 0.01, 'it leads to where the place will be');
{
  const at = (f) => C.tripAt(way, way.depart + (way.arrive - way.depart) * f), q = [0, 0.01, 0.5, 0.99, 1].map(at); ok(C.gap(q[0].pos, way.legs[0].a) < 1e-9 && C.gap(q[4].pos, way.legs[0].b) < 1e-6, 'from one end to the other'); eq(q.map(x => x.doing), ['burn', 'burn', 'coast', 'brake', 'there'], 'burn, coast, brake'); ok(near(q[2].v, 0.25, 1e-6) && near(q[4].effort, way.effort, 1e-3) && near(q[2].effort, way.effort / 2, 1e-3), 'speed and thrust on the way', q.map(x => x.effort));
  let far = 0; for (let i = 0; i <= 200; i++) { const d = C.gap(C.tripAt(way, way.depart + (way.arrive - way.depart) * i / 200).pos, way.legs[0].a); if (d < far - 1e-9) far = NaN; far = d; } ok(Number.isFinite(far), 'never backwards');
  const mid = way.depart + 4 * DAY, here = C.tripAt(way, mid), back = C.divert(S, way, 'dock', mid), one = back.legs[0]; ok(back.legs.length === 2 && C.gap(one.a, here.pos) < 1e-9 && C.gap(one.a, one.b) > 0.05, 'turning back takes braking first'); const stop = C.tripAt(back, one.t1); ok(C.gap(stop.pos, one.b) < 1e-6 && near(C.tripAt(back, one.t1 - 1).v, 0, 1e-4), 'and it comes to a stop'); ok(back.arrive > mid + 4 * DAY && near(C.tripAt(back, back.arrive).effort, back.effort, 1e-3), 'the way back is longer than the way there', [back.effort]);
}

console.log('Ships');
const ship = (id, o = {}, owner = 'nobody') => { const a = new MockDocument({ id, type: 'naval_ship', name: id, system: { shipType: 'dropship_spheroid', tonnage: 3600, movement: { safeThrust: 4, maxThrust: 6, initialFuel: 3000, currentFuel: 3000, tonsBurnDay: 1.84 }, crits: {}, conditions: {}, structuralIntegrity: { value: 10, max: 10 }, armor: {}, weapons: [], ...o } }); a.testUserPermission = (u) => u.isGM || u.id === owner; addActor(a); return a; };
const player = { id: 'kai', isGM: false }, hope = ship('Hope', {}, 'kai'), slow = ship('Barge', { movement: { safeThrust: 1, initialFuel: 3000, currentFuel: 3000, tonsBurnDay: 1.84 } }, 'kai'), jumper = ship('Jumper', { shipType: 'jumpship' }, 'kai'), pirate = ship('Pirate');
settings.starSystems = [S]; const put = (id, a, side, at = 'dock', o = {}) => ({ id, uuid: a?.uuid ?? '', name: '', side, system: S.id, at, trip: null, hidden: false, ...o });
settings.starShips = [put('h', hope, 'company'), put('b', slow, 'company'), put('j', jumper, 'company'), put('p', pirate, 'enemy', 'dock', { hidden: true }), put('m', null, 'neutral', 'mine', { name: 'Trader', g: 1 })];
const by = (id) => T.ships({ isGM: true }).find(s => s.id === id), order = (o) => T.send({ profile: 'priority', ...o });
eq([T.ships(player).map(s => s.id), ['h', 'b', 'j', 'm'].map(i => T.thrustOf(by(i))), T.burnOf(by('h'))], [['h', 'b', 'j', 'm'], [2, 0.5, 0, 1], 1.84], 'what players see; 2 thrust are 1 G; a JumpShip stays where it is');
eq(['h', 'p', 'm'].map(i => T.commandsShip(by(i), player)), [true, false, false], 'players send ships they own');
eq([T.profilesFor(S, player).map(p => p.key), T.profilesFor({ ...S, full: true }, player).length, T.profilesFor(S, { isGM: true }).length], [['commercial', 'priority', 'forced'], 5, 5], 'continuous burns only where the GM allows them');
ok(near(T.courseFor(S, [by('h'), by('b')], 'mine').g, 0.5, 1e-9), 'together they go at the thrust of the slowest');
warnings.length = 0; eq([await order({ ids: ['j'], to: 'mine' }), await order({ ids: ['h'], to: 'dock' }), await order({ ids: ['h', 'm'], to: 'farm' }), await order({ ids: ['h'], to: 'rocks' }), warnings.length], [false, false, false, false, 4], 'refused: no thrust, there already, not in one place, no such destination');
messages.length = 0; eq(await order({ ids: ['h', 'b'], to: 'mine' }), true, 'off they go'); const trip = by('h').trip; eq([by('h').at, trip.to, by('b').trip.arrive === trip.arrive, messages.length], ['', 'mine', true, 1], 'under way together, and said so');
ok(/on its way to Mine/.test(T.whereabouts(hope)) && T.arrivals(0, trip.arrive).length === 2 && T.nextArrival() === trip.arrive, 'the calendar and the company sheet know');
const fuel = () => r2((3000 - hope.system.movement.currentFuel) / (await_perTon)); const { fuelType } = await import('../module/helpers/tw-aero.mjs'), await_perTon = fuelType(hope.system).perTon;
game.time.worldTime = trip.arrive / 2; await T.tickShips(); ok(near(fuel(), trip.effort * 1.84 / 2, 0.03), 'halfway, half the fuel is gone', [fuel(), trip.effort * 1.84]);
game.time.worldTime += 600; await T.tickShips(); ok(near(fuel(), trip.effort * 1.84 / 2, 0.03), 'coasting burns none');
eq(D.convoys(T.ships({ isGM: true }), game.time.worldTime).map(c => c.ships.length), [2], 'one course is drawn for the two');
game.time.worldTime = trip.arrive + 5; messages.length = stopped.length = 0; await T.tickShips(); eq([by('h').at, by('h').trip, messages.length, stopped.length], ['mine', null, 1, 1], 'there: told once, and a running clock stops'); ok(near(fuel(), trip.effort * 1.84, 0.02), 'and what the course costs is burned', [fuel(), trip.effort * 1.84]);
await T.tickShips(); eq(messages.length, 1, 'not told again');

console.log('Diverted, and out of fuel');
await order({ ids: ['h'], to: 'farm' }); game.time.worldTime += 3 * DAY; await T.tickShips(); const was = by('h').trip; eq(await order({ ids: ['h'], to: 'mine' }), true, 'back again under way'); ok(by('h').trip.legs.length === 2 && by('h').trip.to === 'mine' && by('h').trip.arrive < was.arrive + 60 * DAY, 'braking first');
game.time.worldTime = by('h').trip.arrive; await T.tickShips(); eq(by('h').at, 'mine', 'and there');
await hope.update({ 'system.movement.currentFuel': 20 }); warnings.length = 0; eq([await order({ ids: ['h'], to: 'farm' }), /Not enough fuel/.test(warnings[0])], [false, true], 'not without fuel'); eq(await order({ ids: ['h'], to: 'farm', force: true }), true, 'unless the GM says so'); game.time.worldTime = by('h').trip.arrive; await T.tickShips(); eq([by('h').at, hope.system.movement.currentFuel], ['farm', 0], 'she gets there dry');
{ const t = game.time.worldTime; messages.length = 0; await order({ ids: ['p'], to: 'farm' }); ok(messages[0]?.whisper?.length, 'a hidden ship’s orders are told to the GM only'); eq(T.arrivals(0, 1e12).every(a => a.secret), true, 'and marked so'); game.time.worldTime = by('p').trip.arrive; await T.tickShips(); ok(game.time.worldTime > t && by('p').at === 'farm', 'the pirate comes in'); }

console.log('Who is together, and the picture');
eq(T.together(S, by('h'), game.time.worldTime, T.ships({ isGM: true })).map(s => s.id), ['p'], 'at one place');
{ const list = T.ships({ isGM: true }), svg = D.drawSystem({ system: S, ships: list, t: game.time.worldTime, view: { w: 800, h: 500, x: 0, y: 0, k: 1, even: false }, pick: 'body:farm', plan: way, left: () => '1 d' }); ok(!/NaN|undefined|Infinity/.test(svg) && new Set(svg.match(/data-pick="body:[^"]+/g)).size === 9 && /class="plan"/.test(svg), 'drawn without a hole in it', svg.match(/.{30}(NaN|undefined).{20}/)?.[0]);
  const e = D.eye(S, { w: 800, h: 500, x: 0, y: 0, k: 1, even: false }); ok(S.bodies.every(b => { const p = D.spotOf(S, b, 0, e); return p.x > 0 && p.x < 800 && p.y > 0 && p.y < 500; }), 'the whole system fits the window'); ok(e.at(C.bodyAt(S, 'zenith-jump-point', 0)).y < 250 && e.at(C.bodyAt(S, 'nadir-jump-point', 0)).y > 250, 'zenith above, nadir below'); }

console.log('What players know of a contact (Strategic Operations pp. 105-107)');
{
  const now = game.time.worldTime, know = (id, t = now, u = player) => T.knownOf(S, by(id), t, u), set = (id, o) => T.changeShips(l => l.map(s => s.id === id ? { ...s, ...o } : s)); await set('p', { hidden: false, at: 'big', trip: null }); await set('h', { at: 'dock', trip: null }); await set('b', { at: 'dock', trip: null });
  eq([know('h').level, know('m').level, know('m').name, know('p').level, know('p').name, know('p', now, { isGM: true }).name], ['full', 'open', 'Trader', 'blip', 'Unknown contact', 'Pirate'], 'theirs in full; a trader by its transponder; a pirate far off is a blip; the GM knows all');
  await set('h', { at: 'big' }); eq([know('p').level, T.lookOf(by('p'))], ['seen', 'Spheroid DropShip, 3,600 t'], 'at the same place: its kind and size'); await set('p', { iff: true }); eq(know('p').level, 'open', 'with its transponder on, everything'); await set('p', { iff: undefined });
  // Leaving the dock where the Hope lies: under thrust within 35 million km its plume is seen, coasting it isn't.
  await set('h', { at: 'dock' }); await hope.update({ 'system.movement.currentFuel': 3000 }); const c = C.plot(S, 'dock', 'mine', now, { g: 1, cap: 0.25 }), end = now + 0.25 / C.G * DAY; await set('p', { at: '', trip: c });
  eq([know('p', now + 30000).level, know('p', end - 600).level, know('p', end + 600).level, know('p', c.arrive - 60).level], ['plume', 'plume', 'blip', 'blip'], 'its drive plume while it burns; then a blip; and too far off when it brakes'); ok(know('p', end - 600).km < T.PLUME_KM && know('p', now + 300).level === 'seen', 'just out of the dock radar has it');
  const was = game.user; game.user = player; eq([T.arrivals(0, 1e12).some(a => /Pirate/.test(a.text)), T.ships().some(s => s.id === 'p')], [false, true], 'its arrival isn’t in the players’ calendar'); game.user = was;
  const svg = D.drawSystem({ system: S, ships: [by('p')], t: end - 600, view: { w: 800, h: 500, x: 0, y: 0, k: 1, tilt: 60, turn: 30 }, left: () => 'ETA', know: (x) => know(x.id, end - 600) }); ok(/Unknown contact/.test(svg) && !/Pirate|ETA|class="ghost/.test(svg), 'nor is its name, course or destination on their map');
}
console.log('Views and labels');
{
  const at = (tilt, turn, id) => D.spotOf(S, C.bodyOf(S, id), 0, D.eye(S, { w: 800, h: 500, x: 0, y: 0, k: 1, tilt, turn })), d = (p) => Math.hypot(p.x - 400, p.y - 250); ok(near(d(at(90, 0, 'farm')), d(at(90, 77, 'farm')), 0.01) && near(d(at(90, 0, 'mine')), d(at(90, 200, 'mine')), 0.01), 'turned about the star, distances from it stay, seen from above'); const q = at(90, 90, 'farm'); ok(near(q.x, 400, 0.01) && q.y < 250, 'a quarter turn');
  for (const [tilt, turn] of [[90, 0], [60, 45], [33, 200], [5, 310]]) ok(S.bodies.every(b => { const p = at(tilt, turn, b.id); return p.x > 0 && p.x < 800 && p.y > 0 && p.y < 500; }), `all in the window at ${tilt}°`); ok(at(90, 0, 'zenith-jump-point').y < 235 && at(90, 0, 'nadir-jump-point').y > 265, 'from above the jump points stand clear of the star');
  const names = (hide, pick = '') => [...D.drawSystem({ system: S, ships: [], t: 0, view: { w: 800, h: 500, x: 0, y: 0, k: 1 }, hide: new Set(hide), pick }).matchAll(/class="name">([^<]+)/g)].map(m => m[1]); ok(names([]).length === 9 && names(['planets', 'moons', 'jump']).length === 0, 'labels by kind'); eq([names(['planets', 'jump']), names(['planets', 'moons', 'jump'], 'body:mine')], [['Port'], ['Mine']], 'only moons; and what is picked keeps its name');
}

console.log('Intercepts');
const { withDice, seeded } = await import('../module/helpers/dice.mjs'), ST = await import('../module/helpers/tw-strain.mjs'), set = (id, o) => T.changeShips(l => l.map(s => s.id === id ? { ...s, ...o } : s)), go = async (t) => { game.time.worldTime = Math.round(t); await T.tickShips(); };
{
  await T.changeShips(l => l.filter(s => s.id !== 'm' && s.id !== 'j')); await hope.update({ 'system.movement.currentFuel': 3000 }); await slow.update({ 'system.movement.currentFuel': 3000 }); await set('p', { at: 'mine', trip: null, iff: undefined, hidden: false }); await set('h', { at: 'dock', trip: null }); await set('b', { at: 'dock', trip: null });
  warnings.length = 0; eq([await order({ ids: ['h'], to: 'ship:p' }), /isn't under way/.test(warnings[0])], [false, true], 'who lies at a place is visited there'); await order({ ids: ['p'], to: 'dock', profile: 'commercial' }); const t0 = game.time.worldTime; await go(t0 + 5 * DAY);
  eq(await order({ ids: ['h'], to: 'ship:p', profile: 'forced' }), true, 'a course to a ship under way'); const c = by('h').trip, prey = by('p').trip, a = C.tripAt(c, c.arrive - 1), b = C.tripAt(prey, c.arrive - 1);
  ok(c.chase === 'p' && c.arrive < prey.arrive && C.gap(a.pos, b.pos) < 1e-6 && Math.abs(a.v - b.v) < 1e-4, 'they meet on the way, at one speed', [C.gap(a.pos, b.pos), a.v, b.v]); eq([C.tripAt(c, c.depart + DAY / 2).doing, a.doing], ['burn', 'match'], 'burning there, then matching its speed');
  let most = 0; for (const l of c.legs) most = Math.max(most, Math.hypot(l.u.x, l.u.y, l.u.z) / C.G); ok(most <= 2.0001 && most > 1.99, 'with the thrust that was asked for', most);
  messages.length = 0; await go(c.arrive + 60); eq([by('h').trip.beside, by('h').trip.to, by('h').trip.arrive === by('p').trip.arrive, T.together(S, by('h'), game.time.worldTime, T.ships({ isGM: true })).map(s => s.id)], ['p', 'dock', true, ['p']], 'from then on they fly side by side, and can fight'); ok(messages.some(m => /caught up with/.test(m.content)) && !messages.some(m => /Pirate/.test(m.content) && !m.whisper), 'which is told, without the stranger’s name');
  await order({ ids: ['p'], to: 'farm' }); eq([by('h').trip.chase, by('h').trip.beside], ['p', undefined], 'when it breaks away, she is after it again'); const again = by('h').trip; ok(C.gap(C.tripAt(again, again.arrive - 1).pos, C.tripAt(by('p').trip, again.arrive - 1).pos) < 1e-5, 'to where it will be now');
  eq(await order({ ids: ['h'], to: 'mine' }), true, 'she can give up'); ok(!by('h').trip.chase && by('h').trip.to === 'mine', 'and go elsewhere'); game.user = player; eq(T.knownOf(S, by('p')).level === 'blip' ? await T.send({ ids: ['h'], to: 'ship:p', profile: 'full' }).catch(() => false) : false, false, 'nobody hunts what is only a blip'); game.user = game.users.activeGM;
  const { dice } = await import('./support/foundry-mock.mjs'); dice.push(8, 8); eq(await T.breakAway([by('p')], [by('h')]), true, 'breaking contact: Safe Thrust 4 for the one, half of it for the other, 8 and 8'); dice.push(4, 8); eq(await T.breakAway([by('p')], [by('h')]), false, 'equal margins (her crew is worn out by the chase): they are held');
}
console.log('Fuel for sale');
{
  const company = new MockDocument({ id: 'Co', type: 'company', name: 'Kestrels', system: { cbills: 200000, locations: [{ actorId: 'Hope' }], mtoe: [], financialLedger: [] } }); company.testUserPermission = () => true; addActor(company);
  eq([C.priceOf(C.bodyOf(S, 'dock')), C.priceOf(C.bodyOf(S, 'big')), C.priceOf({ kind: 'planet' }), C.priceOf({ kind: 'planet', fuel: 0 })], [15000, 0, 15000, 0], 'where people live, at 15,000 a ton, unless the GM says otherwise');
  const per = fuelType(hope.system).perTon; await set('h', { at: 'big', trip: null }); eq(/no fuel to be had/.test(T.fuelOffer(by('h')).why), true, 'none at the gas giant'); await set('h', { at: 'dock' }); await hope.update({ 'system.movement.currentFuel': 3000 - 10 * per }); const o = T.fuelOffer(by('h')); eq([o.tons, o.cost, o.company.name, o.why], [10, 150000, 'Kestrels', ''], 'ten tons short');
  eq(await T.buyFuel({ ids: ['h'], tons: 4 }), true, 'four of them'); eq([Math.round(hope.system.movement.currentFuel), company.system.cbills, company.system.financialLedger[0]?.amount], [3000 - 6 * per, 140000, 60000], 'in the tank, paid, and in the ledger'); await company.update({ 'system.cbills': 30000 }); await T.buyFuel({ ids: ['h'] }); eq([Math.round(hope.system.movement.currentFuel), company.system.cbills], [3000 - 4 * per, 0], 'no more than there is money for'); warnings.length = 0; eq(await T.buyFuel({ ids: ['h'] }), false, 'and none without'); eq(await T.buyFuel({ ids: ['h'], free: true }), true, 'unless the GM gives it'); eq(hope.system.movement.currentFuel, 3000, 'full');
  await company.update({ 'system.cbills': 5e6 }); await T.send({ ids: ['h'], fill: true }); eq(by('h').fill, true, 'by itself'); await order({ ids: ['h'], to: 'farm' }); await go(by('h').trip.arrive); eq([by('h').at, hope.system.movement.currentFuel, company.system.cbills < 5e6], ['farm', 3000, true], 'she arrives and fills up'); await T.send({ ids: ['h'], fill: true });
}
console.log('Hard acceleration');
{
  eq([ST.crewLimit(hope), ST.protectedCrew(ship('Fast', { movement: { safeThrust: 6 } })), ST.crewLimit(ship('Liner', { movement: { safeThrust: 6 }, civilian: true }))], [2.9, true, 2.9], 'less than 3 G, or 6 for military crews of fast ships'); eq([0, 0.3, 2, 9].map(ST.strainLevel), [0, 1, 2, 3], 'what it adds');
  const racer = ship('Racer', { movement: { safeThrust: 12, initialFuel: 30000, currentFuel: 30000, tonsBurnDay: 1.84 }, civilian: true }, 'kai'); await T.changeShips(l => [...l, put('r', racer, 'company')]); eq(r2(T.pace([by('r')], 'custom', { g: 5 }).g), 2.9, 'nobody travels at 5 G');
  const c = T.courseFor(S, [by('r')], 'mine', { profile: 'custom', g: 2, cap: 0 }), w = T.strainOn(by('r'), c); ok(near(w.most, c.days, 0.05) && near(w.end, c.days, 0.05), '2 G all the way: a point a day', [w, c.days]); eq(T.strainOn(by('r'), T.courseFor(S, [by('r')], 'mine', { profile: 'priority' })).most, 0, 'none at 1 G'); const q = T.strainOn(by('r'), T.courseFor(S, [by('r')], 'mine', { profile: 'forced' })); ok(q.most > 0.25 && q.end < q.most + 1e-9 && q.end > 0, 'a forced burn: worn at first, rested while coasting, worn again by the braking', q);
  await order({ ids: ['r'], to: 'mine', profile: 'custom', g: 2, cap: 0 }); const t = by('r').trip; await go(t.depart + (t.arrive - t.depart) / 2); await go(t.arrive); ok(near(ST.strainPoints(racer), t.days, 0.05), 'on the sheet when she arrives', [ST.strainPoints(racer), t.days]); const SK = await import('../module/helpers/tw-skills.mjs'), AE = await import('../module/helpers/tw-aero.mjs'); eq([SK.pilotingMods(racer).find(m => m.key === 'strain')?.value, AE.aeroAttackMods(racer, null).find(m => m.key === 'strain')?.value], [ST.strainLevel(t.days), ST.strainLevel(t.days)], 'on their rolls'); game.time.worldTime += t.days * DAY; eq(ST.strainMods(racer), [], 'and gone after as many days'); await T.changeShips(l => l.filter(s => s.id !== 'r'));
}
console.log('Encounters');
{
  await T.changeSystems(l => l.map(s => ({ ...s, meet: { chance: 100, list: [{ w: 1, name: 'Raider', side: 'enemy', look: 'Guns run out', iff: false }] } }))); await withDice(seeded(3), () => order({ ids: ['h'], to: 'mine' })); const t = by('h').trip, n = T.ships({ isGM: true }).length; ok(t.meets > t.depart + 21000 && t.meets < t.arrive, 'somebody will come up', t.meets); eq([T.nextMeeting(t.depart, t.arrive), T.nextMeeting(t.meets, t.arrive)], [t.meets, null], 'the clock knows where to stop');
  messages.length = stopped.length = 0; await withDice(seeded(3), () => go(t.meets)); const l = T.ships({ isGM: true }), who = l.at(-1); eq([l.length, who.name, who.side, who.passing, by('h').trip.meets, stopped.length], [n + 1, 'Raider', 'enemy', true, 0, 1], 'there it is, and the clock stops'); const km = C.gap(C.tripAt(who.trip, t.meets).pos, C.tripAt(t, t.meets).pos) * C.AU_KM; ok(km > 2.9e6 && km < 15.1e6, 'some millions of km off', km); eq([messages.filter(m => !m.whisper).some(m => /Raider/.test(m.content)), messages.some(m => m.whisper && /Raider/.test(m.content)), T.knownOf(S, who, t.meets, player).level], [false, true, 'blip'], 'the players hear of a contact, the GM of a raider');
  ok(C.gap(C.tripAt(who.trip, who.trip.arrive).pos, C.bodyAt(S, who.trip.to, who.trip.arrive)) < 1e-4, 'it has somewhere to go'); messages.length = 0; await go(Math.max(who.trip.arrive, t.arrive)); eq([T.ships({ isGM: true }).some(s => s.id === who.id), by('h').at, messages.some(m => /Raider/.test(m.content))], [false, 'mine', false], 'and leaves the map when it is there');
  await T.changeSystems(l => l.map(s => ({ ...s, meet: { chance: 0, list: [] } }))); await order({ ids: ['h'], to: 'dock' }); eq(by('h').trip.meets, undefined, 'nobody, when the GM wants none'); const clean = C.cleanSystem({ ...raw, meet: { chance: 500, list: [{ w: 2, name: '<b>X</b>', side: 'odd' }, { name: '' }] } }).meet; eq(clean, { chance: 100, list: [{ w: 2, name: 'X', side: 'neutral', look: '' }] }, 'what is written is checked');
}

console.log('A changed system');
await T.changeShips(l => l.map(s => s.id === 'h' ? { ...s, at: 'farm', trip: null } : s)); await T.keepSystem({ ...S, bodies: S.bodies.filter(b => b.id !== 'farm') }); eq([by('h').at, T.systemOf(S.id).bodies.length], ['zenith-jump-point', 8], 'ships at a body that is gone are put somewhere that is there');
done('system map');
