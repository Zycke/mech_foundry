/** Squadrons that fly as one, and standing orders. Run: node tests/squads.test.mjs */
import { MockDocument, cards, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const [C, B, A, F, X, AE] = await Promise.all(['helpers/tw-contact', 'helpers/tw-boarding', 'helpers/tw-air', 'apps/ship-fire', 'helpers/tw-status', 'helpers/tw-aero'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), make = (id, type, side, at, system) => new Doc({ id, type, name: id, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', type), ...system } });
const bay = (id, arc) => ({ id, arc, name: 'PPC', heat: '10', short: '10', medium: '10', long: '', ext: '', capital: false, ammo: '' });
const ship = (id, side, at, more = {}) => make(id, 'naval_ship', side, at, { shipType: 'dropship_spheroid', tonnage: 6000, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, structuralIntegrity: L(20), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 60 }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [bay('n', 'nose'), bay('l', 'leftFront'), bay('r', 'rightFront'), bay('rr', 'rightRear'), bay('a', 'aft')], ...more });
const jump = (id, side, at, more = {}) => ship(id, side, at, { shipType: 'jumpship', tonnage: 152000, civilian: true, dockingCollars: 3, armor: { nose: L(6), left: L(6), right: L(6), aft: L(6), aftLeft: L(6), aftRight: L(6) }, structuralIntegrity: L(1), movement: { safeThrust: 0, heatSinks: 100 }, flight: { velocity: 0 }, ...more });
const jet = (id, side, at, more = {}) => make(id, 'aerospace_fighter', side, at, { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(8), armor: { nose: L(60), leftWing: L(40), rightWing: L(40), aft: L(30) }, heatSinks: { count: 10, type: 'single' }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [], crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...more });
const battle = (units, { round = 1, phase = 'Weapon Attack' } = {}) => { const list = units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } })); game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space: true } } }, getFlag: () => null, combatants: list, async update(d) { for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(this, k, v); } }; };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = messages.length = 0; }, flown = (...l) => { for (const a of l) a.flags['mech-foundry'].air.done = `C:${game.combat.round}`; }, said = () => JSON.stringify([cards.at(-1), messages.at(-1)]);

const Q = await import('../module/helpers/tw-squad.mjs'), O = await import('../module/helpers/tw-orders.mjs'), SP = await import('../module/helpers/tw-space.mjs'), D = await import('../module/helpers/dice.mjs'), CB = await import('../module/helpers/tw-combat.mjs');
const air = (a) => A.airState(a), gun = (id, location = 'Nose', more = {}) => ({ id, name: 'ER PPC', location, damage: '10', heat: '5', aeroRange: 'long', ammoType: '', ...more }), hull = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0);
const four = (side = 1, at = {}, o = {}) => ['F1', 'F2', 'F3', 'F4'].map((n, i) => jet(`${side < 0 ? 'E' : ''}${n}`, side, { ...at }, { thrust: { safe: 6 + i, max: 9 + i }, fuel: 400 - i, fuelMax: 400, weapons: [gun('p')], crew: { gunnery: 3 + i, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...o }));

console.log('One squadron');
{
  reset(); const f = four(), e = jet('E', -1, { q: 0, r: -5, head: 3 }), s = ship('S', 1, { q: 9 }); battle([...f, e, s], { phase: 'Movement' });
  eq([/takes two/.test(Q.squadBlock([f[0]])), /no fighter/.test(Q.squadBlock([f[0], s])), /different sides/.test(Q.squadBlock([f[0], e])), /6 at most/.test(Q.squadBlock([...f, ...f]))], [true, true, true, true], 'who can fly in one'); f[3].flags['mech-foundry'].air.q = 1; ok(/same hex/.test(Q.squadBlock(f)), 'from the same hex'); f[3].flags['mech-foundry'].air.q = 0;
  await Q.formSquad(f, { name: 'Ghosts' }); eq([Q.squadName(f[0]), Q.leadOf(f[2]).name, Q.follows(f[0]), Q.follows(f[1]), Q.leadsOf(A.airUnits()).map(u => u.name)], ['Ghosts (4)', 'F1', false, true, ['F1', 'E', 'S']], 'one on the map'); eq([Q.limitsOf(f[0]).safe, Q.limitsOf(f[0]).fuel, Q.squadGunnery(f[0])], [6, 397, 4], 'the slowest, the thirstiest; Gunnery 3, 4, 5, 6 makes 4');
  f[0].system.thrust.safe = 9; eq(A.flightPlan(f[0], air(f[0]), { velocity: 4, moves: [] }, { space: true }).safe, 7, 'it flies by the slowest'); f[0].system.thrust.safe = 6;
  const p = { velocity: 6, moves: ['F', 'F', 'R', 'F', 'F', 'F', 'F'] }; await A.flyPlan(f[0], p); eq(f.map(a => [air(a).q, air(a).r, air(a).head, a.system.flight.velocity, A.hasFlown(a)]).every((x, _i, l) => JSON.stringify(x) === JSON.stringify(l[0])), true, 'all of them go along'); const spent = f.map((a, i) => 400 - i - a.system.fuel); ok(spent[0] > 0 && spent.every(x => x === spent[0]), 'and burn the same', spent); warnings.length = 0; eq([await A.flyPlan(f[1], {}), /squadron/.test(warnings[0])], [null, true], 'nobody of them by itself');
  f[0].system.conditions.outOfControl = true; eq([Q.leadOf(f[1]).name, Q.follows(f[0]), Q.squadOf(f[1]).length], ['F2', false, 3], 'who is out of control falls out, and the next leads'); game.combat.round = 2; await A.flyPlan(f[1], { velocity: 6, moves: Array(6).fill('F') }); f[0].system.conditions.outOfControl = false; eq([Q.squadOf(f[0]).length, air(f[0]).sq, Q.squadOf(f[1]).length], [0, null, 3], 'for good, once they have flown on without it');
  Object.assign(air(f[0]), { q: air(f[1]).q + 9 }); ok(/more than 6 hexes/.test(Q.squadsNear(f[0])[0].why), 'too far off to come back'); Object.assign(air(f[0]), { q: air(f[1]).q + 3, r: air(f[1]).r, done: air(f[1]).done }); eq(Q.squadsNear(f[0])[0].why, '', 'near enough'); await Q.joinSquad(f[0], f[1]); eq([Q.squadName(f[0]), air(f[0]).q === air(f[1]).q], ['Ghosts (4)', true], 'and back in its place'); await Q.splitSquad(f[1]); eq(Q.squadOf(f[1]), [], 'split up');
}
console.log('Fire');
{
  reset(); const f = four(1, { q: 0, r: 4, head: 0 }), t = ship('T', -1, { q: 0, r: 0, head: 0 }); battle([...f, t]); await Q.formSquad(f, { name: 'Ghosts' }); const g = Q.squadGuns(f[0], t); eq(g.kinds.map(k => [k.name, k.n, k.all, k.why]), [['ER PPC', 4, 4, '']], 'four of a kind'); const before = hull(t); messages.length = 0;
  dice.push(11, 7, 7, 7, 7); await Q.fireSquad(f[0], t, new Set([g.kinds[0].key])); eq([before - hull(t), messages.length, f.map(a => Object.keys(CB.firedThisTurn(a)).length)], [CB.clusterHits(4, 7) * 10, 1, [1, 1, 1, 1]], 'one attack roll, the table says 3 of 4; one card; everybody has fired'); eq(Q.squadGuns(f[0], t).kinds[0].why, 'can\'t fire', 'once a turn');
  game.combat.round = 2; dice.length = 0; dice.push(2); const was = hull(t); await CB.fireWeapons(f[2], ['p']); eq([hull(t), /Pick a target/.test(warnings.at(-1))], [was, true], 'from the command bar too it needs a target'); A.setAirTarget(f[0], t); await CB.fireWeapons(f[2], ['p']); eq([hull(t), Object.keys(CB.firedThisTurn(f[3])).length], [was, 1], 'then the squadron fires, and misses'); A.setAirTarget(f[0], null);
  // Heat: the one with the fewest sinks says when it is enough.
  const hot = f.map(a => { a.system.weapons = [gun('p'), gun('q', 'Nose', { name: 'Big laser', damage: '8', heat: '8' })]; return a; }); game.combat.round = 3; hot[1].system.heatSinks.count = 9; eq([...Q.bestKinds(f[0], Q.squadGuns(f[0], t).kinds)].length, 1, 'no more than every one of them can cool');
}
console.log('Hits on it');
{
  reset(); const f = four(-1, { q: 0, r: 0, head: 0 }), s = ship('S', 1, { q: 0, r: 4 }); battle([...f, s]); await Q.formSquad(f, { name: 'Bandits' }); const was = f.map(hull); dice.push(1, 1, 1, ...Array(8).fill(7)); const r = await CB.resolveDamageAgainst(f[0], 'rear', [5, 5, 5, 5], []); eq(f.map((a, i) => was[i] - hull(a)), [5, 5, 5, 5], 'each to another one'); eq([r.targetName, r.destroyed, r.locChanges.every(c => /^EF\d: /.test(c.code))], ['Bandits (4)', false, true], 'told by name');
  dice.length = 0; dice.push(1, ...Array(20).fill(7)); const k = await CB.resolveDamageAgainst(f[0], 'rear', [400], []); eq([k.downed, k.destroyed, Q.leadOf(f[1]).name, Q.squadName(f[1])], [['EF1'], false, 'EF2', 'Bandits (3)'], 'the leader is shot down: the next one leads'); dice.length = 0;
  const targets = F.shipTargets(s).map(t => t.name); eq(targets, ['Bandits (3)'], 'a ship sees one target');
}
{
  reset(); const f = four(1), g = make('G', 'mech', -1, null, {}); battle([...f, g]); await Q.formSquad(f, { name: 'G' }); eq(AE.aeroAttackMods(g, f[0]).find(m => m.key === 'formation')?.value, -1, 'easier to hit from the ground');
}
console.log('Out of a ship');
{
  reset(); const s = ship('S', 1, { head: 2, done: 'C:1' }, { bays: [{ id: 'b', name: 'Fighters', doors: 2, components: [1, 2, 3, 4, 5, 6].map(i => ({ id: `c${i}`, type: 'aeroCubicle', unitId: `J${i}` })) }] }), j = [1, 2, 3, 4, 5, 6].map(i => jet(`J${i}`, 1, null)); battle([s], { phase: 'Movement' });
  Object.assign(game.combat, { async createEmbeddedDocuments(_t, l) { for (const x of l) this.combatants.push({ id: `n${x.actorId}`, actor: game.actors.get(x.actorId), name: x.name, initiative: x.initiative, flags: x.flags }); }, async updateEmbeddedDocuments() {} });
  const out = await Q.launchSquad(s, SP.aboard(s), { name: 'Ghosts' }); eq([out.length, Q.squadName(j[0]), SP.aboard(s).length, air(j[3]).head], [4, 'Ghosts (4)', 2, 2], 'two through each door, as a squadron'); warnings.length = 0; eq([(await Q.launchSquad(s, SP.aboard(s), { name: 'Ghosts' })).length, /no more out/.test(warnings[0])], [0, true], 'the others wait');
  await A.flyPlan(j[0], { velocity: 4, moves: Array(4).fill('F') }); game.combat.round = 2; await A.flyPlan(s, { velocity: 4, moves: Array(4).fill('F') }); await Q.launchSquad(s, SP.aboard(s), { name: 'Ghosts' }); eq(Q.squadName(j[5]), 'Ghosts (6)', 'next turn they join it');
}

console.log('Standing orders');
O.watch.pace = 0; game.settings.get = (_s, k) => k === 'turnOrder' ? 'on' : undefined;
const order = async (a, kind, o) => { await O.giveOrder(a, kind, o); return a; }, turn = (r = game.combat.round) => { game.combat.round = r + 1; }, near = (a, b) => A.airDistance(air(a), air(b)), luck = (n, fn) => D.withDice(D.seeded(n), fn);
{
  reset(); const f = jet('F', 1, { q: 0, r: 20, head: 0 }, { thrust: { safe: 6, max: 9 }, weapons: [gun('p')] }), e = jet('E', -1, { q: 0, r: 0, head: 2 }), s = ship('S', -1, { q: 20, r: 0, head: 0 }); battle([f, e, s], { phase: 'Movement' });
  eq(O.orderOf(f), null, 'none to begin with'); await order(f, 'intercept'); eq(O.orderText(O.orderOf(f)), 'Intercept fighters', 'given'); const t0 = globalThis.performance.now(), p = O.choosePlan(f), ms = globalThis.performance.now() - t0; ok(p && !p.flight.error && p.flight.thrust <= 6 && A.airDistance(p.flight.end, air(e)) < 20, 'a flight it may make, and closer', [p?.flight.end, ms]); ok(ms < 1500, `worked out in no time (${Math.round(ms)} ms)`);
  for (let i = 0; i < 5; i++) { flown(e, s); await luck(i + 1, () => O.playTurn(f, 'Movement')); turn(); } game.combat.round--; ok(near(f, e) <= 12, 'five turns on it is on the enemy', near(f, e)); ok(near(f, s) > near(f, e), 'not on the ship');
  game.combat.phaseName = 'Weapon Attack'; Object.assign(air(f), { q: 0, r: 4, head: 0 }); Object.assign(air(e), { q: 0, r: 0, head: 0 }); const was = hull(e); let hits = 0; for (let i = 0; i < 6 && !hits; i++) { game.combat.round = 50 + i; flown(f, e, s); await luck(20 + i, () => O.playTurn(f, 'Weapon Attack')); hits = was - hull(e); } ok(hits >= 10, 'and shoots at it', hits);
}
{
  reset(); const f = jet('F', 1, { q: 0, r: 12, head: 0 }, { weapons: [gun('p')], fuel: 400, fuelMax: 400 }), s = ship('S', -1, { q: 0, r: 0 }), e = jet('E', -1, { q: 2, r: 9 }); battle([f, s, e], { phase: 'Movement' }); await order(f, 'ships'); eq(O.troubleOf(f), null, 'nothing wrong');
  f.system.fuel = 10; messages.length = 0; eq([await O.playTurn(f, 'Movement'), A.hasFlown(f), /fuel for about 1 more/.test(O.orderOf(f).asks), messages.at(-1).whisper?.length > 0], [false, false, true, true], 'low on fuel it stops and asks, in private'); eq(await O.playTurn(f, 'Movement'), false, 'and waits'); await O.carryOn(f); eq([O.orderOf(f).asks, O.troubleOf(f)], ['', null], 'told to carry on, it does'); f.system.fuel = 400;
  f.system.structuralIntegrity = L(3, 8); eq(O.troubleOf(f)?.[0], 'crippled', 'crippled: another question'); f.system.structuralIntegrity = L(8); s.system.structuralIntegrity.value = 0; eq(O.troubleOf(f)?.[0], 'nobody', 'and when there are no ships left'); await O.playTurn(f, 'Movement'); await O.carryOn(f); eq(O.orderOf(f).kind, 'any', 'carrying on then means anybody');
}
{
  reset(); const f = jet('F', 1, { q: 0, r: 14, head: 1 }, { weapons: [gun('p')] }), s = ship('S', 1, { q: 0, r: 0, head: 0 }, { flight: { velocity: 0, altitude: 0 }, bays: [{ id: 'b', name: 'Fighters', components: [{ id: 'c', type: 'aeroCubicle', unitId: 'F' }] }] }); battle([f, s], { phase: 'Movement' });
  await order(f, 'escort', { to: s.uuid }); let far = 0; for (let i = 0; i < 12; i++) { flown(s); await O.playTurn(f, 'Movement'); turn(); if (i > 7) far = Math.max(far, near(f, s)); } ok(far <= 8, 'an escort stays about', far); eq(O.orderText(O.orderOf(f)), 'Escort: S', 'in words');
  await order(f, 'hold'); const at = { ...O.orderOf(f).at }; far = 0; for (let i = 0; i < 8; i++) { await O.playTurn(f, 'Movement'); turn(); if (i > 3) far = Math.max(far, A.airDistance(air(f), at)); } ok(far <= 8, 'so does one that holds a place', far);
  await order(f, 'home'); let n = 0; for (; n < 25 && air(f); n++) { flown(s); await luck(n + 3, () => O.playTurn(f, 'Movement')); turn(); } eq([!!air(f), SP.aboard(s).map(a => a.name)], [false, ['F']], `home, and landed after ${n} turns`);
}
{
  // With momentum.
  reset(); const f = jet('F', 1, { q: 0, r: 20, head: 0, drift: { q: 0, r: -2 } }, { weapons: [gun('p')] }), e = jet('E', -1, { q: 4, r: 0, head: 3, drift: { q: 0, r: 1 } }); battle([f, e], { phase: 'Movement' }); game.combat.flags['mech-foundry'].air.vectors = true; await order(f, 'intercept'); let best = 99; for (let i = 0; i < 10; i++) { flown(e); await luck(i + 5, () => O.playTurn(f, 'Movement')); best = Math.min(best, near(f, e)); turn(); } ok(best <= 8 && near(f, e) <= 20, 'with momentum too it comes to grips, and doesn\'t fly off', [best, near(f, e)]);
}
{
  // In the air, a squadron.
  reset(); const f = four(1, { q: -6, r: 6, head: 1 }, { flight: { velocity: 5, altitude: 6, inAtmosphere: true } }), e = jet('E', -1, { q: 6, r: -4, head: 4 }, { flight: { velocity: 5, altitude: 5, inAtmosphere: true }, weapons: [gun('p')] }); battle([...f, e], { phase: 'Movement' }); game.combat.flags['mech-foundry'].air.space = false; await Q.formSquad(f, { name: 'Ghosts' }); await order(f[2], 'any'); eq(f.every(a => O.orderOf(a)?.kind === 'any'), true, 'an order is the whole squadron\'s'); let best = 99;
  for (let i = 0; i < 8; i++) { flown(e); await luck(i + 9, () => O.playTurn(f[0], 'Movement')); best = Math.min(best, near(f[0], e)); turn(); } ok(best <= 6 && f.every(a => a.system.flight.altitude >= 2 && !X.unitDestroyed(a)), 'in the air as well, and nobody flies into the ground', [best, f.map(a => a.system.flight.altitude)]);
  await order(f[0], 'home'); let n = 0; for (; n < 30 && air(f[0]); n++) { flown(e); await luck(n, () => O.playTurn(f[0], 'Movement')); turn(); } ok(!air(f[0]) && !air(f[3]), `without a ship it leaves the battle, after ${n} turns`);
}
console.log('A player who leads');
{
  const relay = await import('../module/helpers/gm-relay.mjs'), { player } = await import('./support/foundry-mock.mjs').then(m => ({ player: m.player ?? { id: 'kai', isGM: false, name: 'Kai' } })), gm = game.user, users = game.users.get; game.users.get = (id) => id === player.id ? player : users?.call(game.users, id);
  reset(); const f = four(1, { q: 0, r: 4, head: 0 }), t = ship('T', -1, { q: 0, r: 0 }); battle([...f, t], { phase: 'Movement' }); await Q.formSquad(f, { name: 'Ghosts' }); for (const [i, a] of f.entries()) { a.testUserPermission = (u) => u.isGM || (i === 0 && u.id === player.id); Object.defineProperty(a, 'isOwner', { get: () => game.user.isGM || i === 0 }); }
  game.socket.emit = (_c, d) => { const was = game.user; if (d.eventType === 'gmRelayRequest') { game.user = gm; relay.onMessage(d).finally?.(() => { game.user = was; }); } else relay.onMessage(d); };
  game.user = player; eq(f.map(a => a.isOwner), [true, false, false, false], 'only the leader is theirs'); await A.flyPlan(f[0], { velocity: 4, moves: Array(4).fill('F') }); game.user = gm; eq(f.map(a => [air(a).r, a.system.flight.velocity]), Array(4).fill([0, 4]), 'the others follow all the same'); game.user = player; await O.giveOrder(f[0], 'ships'); game.user = gm; eq(O.orderOf(f[3]).kind, 'ships', 'and obey');
  let no = ''; await relay.onMessage({ eventType: 'gmRelayRequest', op: 'airSquad', payload: { op: 'order', of: [f[1].uuid], args: { kind: 'home' } }, userId: player.id, gmId: gm.id, id: 'x' })?.catch?.(e => { no = e.message; }); eq(O.orderOf(f[0]).kind, 'ships', `nobody orders what isn't theirs about${no}`); game.users.get = users;
}
console.log('A battle by orders alone');
{
  reset(); const foe = (n, i) => jet(`R${n}`, -1, { q: i, r: -12, head: 3 }, { weapons: [gun('p'), gun('l', 'Nose', { name: 'Medium laser', damage: '5', heat: '3', aeroRange: 'medium' })], fuel: 400, fuelMax: 400 }), f = four(1, { q: 0, r: 10, head: 0 }), r = ['1', '2', '3', '4'].map(() => null).map((_x, i) => foe(i + 1, 0)), s = ship('S', -1, { q: 8, r: -12, head: 3 }); for (const a of f) a.system.weapons = [gun('p'), gun('l', 'Nose', { name: 'Medium laser', damage: '5', heat: '3', aeroRange: 'medium' })];
  battle([...f, ...r, s], { phase: 'Movement' }); await Q.formSquad(f, { name: 'Ghosts' }); await Q.formSquad(r, { name: 'Raiders' }); await order(f[0], 'any'); await order(r[0], 'intercept'); await order(s, 'any'); warnings.length = 0; const all = [...f, ...r, s], start = hull(s) + [...f, ...r].reduce((t, a) => t + hull(a), 0), t0 = globalThis.performance.now(); let turns = 0;
  await luck(42, async () => { for (let i = 0; i < 14; i++) { for (const phase of ['Movement', 'Weapon Attack']) { game.combat.phaseName = phase; for (const u of Q.leadsOf(A.airUnits()).filter(x => x.state && !x.lost).sort((a, b) => A.flightRank(a.actor) - A.flightRank(b.actor))) { const o = O.orderOf(u.actor); if (o?.asks) await O.carryOn(u.actor); await O.playTurn(u.actor, phase); turns++; } } await O.rollsOwed(game.combat); turn(); } });
  const left = hull(s) + [...f, ...r].reduce((t, a) => t + hull(a), 0); ok(left < start - 60, 'they fight', [start, left]); ok(all.every(a => Number.isFinite(hull(a)) && a.system.fuel !== undefined || a === s), 'and every sheet is in order'); eq(warnings.filter(w => !/asks for orders/.test(w)), [], 'nothing they weren\'t allowed to do'); console.log(`    ${turns} turns in ${Math.round(globalThis.performance.now() - t0)} ms; ${f.filter(X.unitDestroyed).length} and ${r.filter(X.unitDestroyed).length} shot down`);
}
done('squadrons and orders');
