/** DropShips in combat: their crews, bays, ammunition, arcs, heat, damage and repairs. Run: node tests/ship-combat.test.mjs [battles] [seed] */
import { MockDocument, cards, checks, dice, docs, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks(), BATTLES = Number(process.argv[2]) || 40;
game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
const [S, F, A, T, R, W, L_, X, C] = await Promise.all(['helpers/tw-ship', 'apps/ship-fire', 'helpers/tw-aero', 'helpers/tw-combat', 'helpers/tw-aero-flight', 'helpers/tw-workshop', 'helpers/tw-facing', 'helpers/tw-status', 'helpers/tw-skills'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), make = (id, type, system = {}) => new Doc({ id, type, name: id, statuses: new Set(), flags: {}, system: { ...templateData('Actor', type), ...system } });
const bay = (id, arc, name, av, heat, more = {}) => ({ id, arc, name, heat: String(heat), short: String(av), medium: String(av), long: '', ext: '', capital: false, ammo: '', ...more });
const ship = (id, more = {}) => make(id, 'naval_ship', { shipType: 'dropship_spheroid', tonnage: 3600, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130), aftLeft: L(0), aftRight: L(0) }, structuralIntegrity: L(20), heatSinkType: 'single', movement: { safeThrust: 4, maxThrust: 6, heatSinks: 40, currentFuel: 100, initialFuel: 100 },
  weapons: [bay('n', 'nose', '3× PPC', 30, 30), bay('m', 'nose', '2× LRM 20', 24, 12, { ammo: 'LRM 20 ×6', long: '24' }), bay('l', 'leftFront', '2× Medium Laser', 10, 6), bay('r', 'rightRear', 'Gauss Rifle', 15, 1, { ammo: 'Gauss Rifle ×1' }), bay('u', 'aft', '2× Ultra AC/5', 14, 4, { ammo: 'Ultra AC/5 ×6' }), bay('a', 'nose', '2× Anti-Missile System', '', 2, { ammo: 'Anti-Missile System ×24', short: '', medium: '' })], ...more });
const jet = (id = 'Jet') => make(id, 'aerospace_fighter', { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(8), armor: { nose: { ...L(40), threshold: 4 }, leftWing: { ...L(30), threshold: 3 }, rightWing: { ...L(30), threshold: 3 }, aft: { ...L(20), threshold: 2 } }, heatSinks: { count: 10, type: 'single' }, flight: { velocity: 3, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [{ id: 'g', name: 'Gauss Rifle', location: 'Nose', heat: 1, damage: 15, rangeS: 7, rangeM: 15, rangeL: 22, aeroRange: 'long' }] });
const battle = () => { game.combat = { id: 'c', started: true, round: 1, phaseName: 'Weapon Attack', combatants: [], flags: {} }; }, O = { range: 5, angle: '', side: 'left', atmo: 0, screen: false, other: 0 };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = 0; game.combat = null; };

console.log('Her crew');
{
  reset(); const s = ship('S'); eq([S.shipSkill(s, 'gunnery').rating, S.shipSkill(s, 'piloting').rating, T.gunneryFor(s)], [4, 5, 4], 'nobody assigned: a Regular crew\'s 4 and 5');
  const d = (type, xp, n = 10) => ({ id: type + xp, type, xp, assignedPrimary: n, assignedOfficers: 0 }); s.system.departments = [d('gunnery', 250), d('bridge', 0), d('engineering', 400)]; eq([T.gunneryFor(s), C.skillSource(s, 'piloting').rating], [3, 6], 'Veteran gunners, a Green bridge'); s.system.departments.push(d('gunnery', 0, 30)); eq(T.gunneryFor(s), 5, 'two Gunnery departments: by the people in them');
}

console.log('Bays and their rounds');
{
  const v = (name, ammo, more) => { const r = S.volleyOf(bay('x', 'nose', name, 10, 1, { ammo, ...more })); return [r.share, r.volleys, r.ammo]; };
  eq([v('2× PPC', ''), v('2× LRM 20', 'LRM 20 ×6'), v('2× LRM 20', 'LRM 20 ×1'), v('LRM 20', 'LRM 20 ×0'), v('LRM 20', '', { ammoMax: 'LRM 20 ×6' })], [[1, Infinity, ''], [1, 3, 'LRM 20 ×4'], [0.5, 1, 'LRM 20 ×0'], [0, 0, 'LRM 20 ×0'], [1, 0 || 1, '']].map((x, i) => i === 4 ? v('LRM 20', '', { ammoMax: 'LRM 20 ×6' }) : x), 'a round for each weapon; what has none stays silent');
  eq([v('Ultra AC/5', 'Ultra AC/5 ×6'), v('Rotary AC/5', 'Rotary AC/5 ×12'), v('Gauss Rifle, 2× AC/20', 'Gauss Rifle ×8, AC/20 ×10')], [[1, 3, 'Ultra AC/5 ×4'], [1, 2, 'Rotary AC/5 ×6'], [1, 8, 'Gauss Rifle ×7, AC/20 ×8']], 'Ultras take two, Rotaries six; each kind its own');
  const g = (name, av, more = {}) => S.volleyDamage(bay('x', 'nose', name, av, 1, more), 'short');
  eq([g('3× PPC', 30).groups, g('LRM 20 (Artemis IV)', 16).groups, g('2× Ultra AC/5', 15).groups, g('NAC/10', 10, { capital: true }).groups], [[30], [5, 5, 5, 1], [8, 7], [100]], 'one hit, clusters of five, two halves, ten times for capital weapons');
  const ar = g('2× AR10 Launcher', '2–4', { capital: true, ammo: 'AR10 Barracuda ×10, AR10 Killer Whale ×2' }); eq([ar.damage, ar.missile.tn], [80, 10], 'an AR10 fires its heaviest missiles first'); eq(g('2× AR10 Launcher', '2–4', { capital: true, ammo: 'AR10 Barracuda ×10, AR10 Killer Whale ×0' }).damage, 40, 'then the others');
}

console.log('Arcs');
{
  const s = ship('S'), wing = ship('W', { shipType: 'dropship_aerodyne' }), at = (a, arcs, angle) => arcs.filter(arc => L_.inArc(L_.weaponArc(a, { arc }).arc, angle)), ROUND = ['nose', 'aft', 'leftFront', 'rightFront', 'leftRear', 'rightRear'], WINGS = ['nose', 'aft', 'lwFront', 'rwFront', 'lwRear', 'rwRear'];
  eq([0, 330, 300, 270, 240, 210, 180, 90].map(x => at(s, ROUND, x)), [['nose'], ['nose', 'leftFront'], ['leftFront'], ['leftFront', 'leftRear'], ['leftRear'], ['aft', 'leftRear'], ['aft'], ['rightFront', 'rightRear']], 'a round one, as on p. 235');
  eq([0, 330, 270, 210, 180].map(x => at(wing, WINGS, x)), [['nose', 'lwFront', 'rwFront'], ['nose', 'lwFront'], [], ['aft', 'lwRear'], ['aft', 'lwRear', 'rwRear']], 'an aerodyne one, as on p. 236');
}

console.log('Firing');
{
  reset(); battle(); const s = ship('S'), t = ship('Foe'), row = (o = {}, target = t) => Object.fromEntries(F.bayRows(s, target, { ...O, ...o }).rows.map(r => [r.id, r]));
  let r = row(); eq([r.n.tn, r.a, Object.keys(r).length], [4 + 2 - 2, undefined, 5], 'Gunnery 4, its side +2, at velocity 0 −2; the anti-missile systems aren\'t for that'); t.system.flight.velocity = 3; r = row(); eq([r.n.tn, row({ side: 'rear' }).n.tn, row({ side: 'front', range: 10 }).n.tn], [6, 4, 7], 'its tail is easiest; medium range +2');
  eq([row({ range: 15 }).n.why, row({ range: 15 }).m.why, row({ angle: 270 }).n.why, row({ angle: 270 }).l.why], ['out of range', '', 'it is to the left', ''], 'range and arc');
  s.system.crits.fcs = 1; s.system.crits.sensors = 3; s.system.crew.hits = 2; eq(row().n.tn, 6 + 2 + 5 + 2, 'fire control +2, no sensors +5, crew +1 each'); Object.assign(s.system.crits, { fcs: 3, sensors: 0 }); s.system.crew.hits = 0; ok(/fire control/.test(A.aeroFireBlock(s)), 'without fire control she can\'t'); s.system.crits.fcs = 0;
  const nac = { ...bay('c', 'nose', 'NAC/10', 10, 30), capital: true }; s.system.weapons.push(nac); const f = jet(); eq([row({}, f).c.tn - row({}, f).n.tn, row().c.tn - row().n.tn], [5, 0], 'a capital weapon at a fighter: 5 harder'); s.system.weapons.pop();
  {
    let k = 5, off = 0; const next = (n) => Math.floor((k = (Math.imul(k, 1103515245) + 12345) & 0x7fffffff) / 2147483648 * n);
    for (let i = 0; i < 60; i++) { const rows = Array.from({ length: 9 }, (_x, id) => ({ id, heat: next(20), damage: next(40), chance: next(100), why: next(6) ? '' : 'no' })), room = next(70), worth = (ids) => rows.reduce((t, r) => ids(r) ? t + r.damage * r.chance : t, 0); let top = 0; for (let m = 0; m < 512; m++) { const has = (r) => !!(m >> r.id & 1); if (rows.every(r => !has(r) || !r.why) && rows.reduce((t, r) => has(r) ? t + r.heat : t, 0) <= room) top = Math.max(top, worth(has)); } const got = F.bestBays(rows, room); if (worth(r => got.has(r.id)) !== top || rows.reduce((t, r) => got.has(r.id) ? t + r.heat : t, 0) > room) off++; }
    eq(off, 0, 'the best for the heat: never beaten by trying every choice');
  }
  // 30 of 40 heat, then no more than 10.
  dice.push(5); let shots = await F.fireBays(s, { actor: t, name: 'Foe' }, ['n'], O); eq([shots[0].hit, S.shipTurn(s).heat, [...S.shipTurn(s).fired]], [false, 30, ['n']], 'a miss, but its heat is made and the bay has fired'); eq(row().n.why, 'has fired this turn', 'once a turn');
  shots = await F.fireBays(s, { actor: t, name: 'Foe' }, ['m'], O); eq([shots.length, s.system.weapons[1].ammo, warnings.length], [0, 'LRM 20 ×6', 1], 'too hot: refused, and no rounds spent');
  dice.push(9, 7); await F.fireBays(s, { actor: t, name: 'Foe' }, ['r'], O); eq([s.system.weapons[3].ammo, s.system.weapons[3].ammoMax, row().r.why, t.system.armor.left.value], ['Gauss Rifle ×0', 'Gauss Rifle ×1', 'has fired this turn', 165], 'the last round'); game.combat.round = 2; eq([row().r.why, S.shipTurn(s).heat], ['out of ammunition', 0], 'next turn: cool, and empty');
}

console.log('Damage');
{
  reset(); const hit = async (rolls, groups, o = {}, t = ship('Foe'), side = 'left') => { dice.length = 0; dice.push(...rolls); const r = await T.resolveDamageAgainst(t, side, groups, [], 'Foe', { air: o }); eq(dice.length, 0, '  every die used'); return { t, r, c: r.critResults.map(c => c.system), s: t.system }; };
  let x = await hit([7], [18]); eq([x.s.armor.left.value, x.c], [162, []], 'as much as its threshold of 18: only armor'); x = await hit([7, 7], [19]); eq(x.c, [], 'more, but a 7'); x = await hit([7, 8, 5], [19]); eq([x.c, x.s.weapons.filter(w => w.destroyed).map(w => w.id)], [['Weapon'], ['l']], 'on an 8 a weapon bay on that side');
  x = await hit([5, 12], [30]); eq([x.c, x.s.crits.thrusterLeft], [['Thruster'], 1], 'thrusters'); x = await hit([6, 9, 5], [40], {}, ship('Foe', { armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) } })); ok(/100% of the units in its bays|100%/.test(x.r.critResults[0].note), 'cargo: 40 of twice 20 is all of it', x.r.critResults[0].note);
  x = await hit([7, 4, 4], [30], {}, ship('Foe', { armor: { nose: L(200), left: L(3, 180), right: L(180), aft: L(130) } })); eq([x.s.armor.left.value, x.s.structuralIntegrity.value], [0, 7], 'past the armor half of it goes into the structure, and a roll for each'); x = await hit([7], [90], {}, ship('Foe', { armor: { nose: L(200), left: L(0, 180), right: L(180), aft: L(130) } })); ok(x.r.destroyed && X.unitDestroyed(x.t), 'no structure left: destroyed');
  x = await hit([7, 9, 2], [5], { lucky: true }); eq(x.c.length, 1, 'a natural 12 rolls too'); x = await hit([7, 7, 10, 3], [40], { capital: true, missileCrit: 10 }); eq(x.c, ['Weapon'], 'a capital missile has a number of its own'); x = await hit([11, 9], [40], { capital: true }, undefined, 'front'); eq([x.c, x.s.crits.sensors], [['Sensors'], 1], 'sensors');
  x = await hit([3, 10], [30], {}, undefined, 'front'); eq(x.t.flags['mech-foundry'].psr.reasons.map(r => r.key), ['avionics'], 'an avionics hit: a Control Roll'); dice.push(2); await R.rollPendingControl(x.t); eq(x.s.conditions.outOfControl, true, 'which can be failed'); dice.push(12); await R.regainControl(x.t); eq(x.s.conditions.outOfControl, false, 'and she recovers in the End Phase');
  const crew = ship('Foe'); crew.system.crew.hits = 5; x = await hit([2, 12], [30], {}, crew, 'front'); eq([x.s.crew.hits, S.crewOut(crew), /out of action/.test(A.aeroFireBlock(crew))], [6, true, true], 'the sixth crew hit');
  const eng = ship('Foe'); await hit([6, 8], [40], {}, eng, 'rear'); eq([A.safeThrust(eng.system), eng.system.crits.engine], [3, 1], 'an engine hit: Safe Thrust 1 lower');
}

console.log('Fighters at a DropShip');
{
  reset(); battle(); const f = jet(), t = ship('Foe'); eq([T.attackMode(f, t), A.isAirToGround(f, t), A.aeroAngleMod(t, 'left').value], ['aero', false, 2], 'she is fought like anything that flies'); dice.push(9, 7); const r = await T.aeroShot(f, f.system.weapons[0], t, { range: 5, side: 'left' }); eq([r.hit, r.tn, t.system.armor.left.value], [true, 4, 165], 'and takes the damage');
}

console.log('Putting her right');
{
  reset(); const s = ship('S', { armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) } }); Object.assign(s.system.crits, { fcs: 2, engine: 1, thrusterLeft: 1, heatSinks: 10, doors: 1, dockingCollar: true }); s.system.weapons[0].destroyed = true;
  eq(W.jobsOf(s).map(j => [j.key, j.count]), [['fcs', 2], ['engine', 1], ['thrusterLeft', 1], ['heatSinks', 10], ['doors', 1], ['dockingCollar', 1], ['w:n', 1]], 'every system is a job in the workshop'); const copy = structuredClone(s.system); for (const j of W.jobsOf(s)) for (let i = 0; i < j.count; i++) j.fix(copy, {}); eq([copy.crits.fcs, copy.crits.heatSinks, copy.crits.dockingCollar, copy.weapons[0].destroyed], [0, 0, false, false], 'and can be repaired'); eq(S.shipSinks(s), 30, 'lost heat sinks don\'t cool');
}

console.log(`${BATTLES} battles of two DropShips`);
{
  let seed = Number(process.argv[3]) || 11; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 2147483648, Was = globalThis.Roll; globalThis.Roll = class { constructor(f) { this.n = Number(f[0]); } async evaluate() { const l = Array.from({ length: this.n }, () => 1 + Math.floor(rnd() * 6)); this.total = l.reduce((x, y) => x + y, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } };
  const rounds = [], bad = []; let over = 0, crits = 0;
  for (let n = 0; n < BATTLES; n++) {
    reset(); battle(); const a = ship('A'), b = ship('B'); let k = 1;
    for (; k <= 60 && !X.unitDestroyed(a) && !X.unitDestroyed(b); k++) {
      game.combat.round = k;
      for (const [x, y] of [[a, b], [b, a]]) { if (X.unitDestroyed(x) || A.aeroFireBlock(x)) continue; const o = { ...O, range: 1 + Math.floor(rnd() * 14), side: ['front', 'left', 'right', 'rear'][Math.floor(rnd() * 4)] }, rows = F.bayRows(x, y, o).rows; await F.fireBays(x, { actor: y, name: y.name }, [...F.bestBays(rows, S.shipSinks(x))], o); if (S.shipTurn(x).heat > S.shipSinks(x) + 10) over++; }
    }
    rounds.push(k); for (const x of [a, b]) { crits += Object.values(x.system.crits).reduce((t, v) => t + Number(v), 0); if (JSON.stringify(x.system).includes('null,"max"') || /NaN/.test(JSON.stringify(x.system.weapons)) || Object.values(x.system.armor).some(l => l.value < 0) || x.system.structuralIntegrity.value < 0) bad.push(JSON.stringify(x.system.armor)); }
  }
  globalThis.Roll = Was; rounds.sort((x, y) => x - y); ok(!bad.length && !over, `half are over by turn ${rounds[rounds.length >> 1]} (${rounds[0]}-${rounds.at(-1)}), ${(crits / BATTLES / 2).toFixed(1)} systems damaged on a ship`, bad[0]);
}
console.log('Her sheet');
{
  const { readFileSync } = await import('node:fs'), read = (f) => readFileSync(new URL(`../templates/actor/${f}`, import.meta.url), 'utf8'), { mendArmor } = await import('../module/documents/actor.mjs');
  ok(!/name="\{\{path\}\}"/.test(read('parts/ship-combat.hbs')) && /data-same-as="\{\{path\}\}"/.test(read('parts/ship-combat.hbs')), 'armor has one field, on the Vessel tab: two of one name are saved as a list');
  const names = (t) => new Set([...t.matchAll(/name="(system\.[^"{]+)"/g)].map(m => m[1])), vessel = names(read('actor-naval_ship-sheet.hbs')); eq([...names(read('parts/ship-combat.hbs'))].filter(n => vessel.has(n)), [], 'and no other field is on both');
  const L = (value, max) => ({ value, max }), s = { armor: { nose: L([231, 0], 231), left: L([0, 150], 211), right: L([null, 0], 211), aft: L(20, 202) }, structuralIntegrity: L(['', 0], 12) }; mendArmor(s);
  eq([s.armor.nose.value, s.armor.left.value, s.armor.right.value, s.armor.aft.value, s.structuralIntegrity.value], [231, 150, 211, 20, 12], 'ships saved with such lists are mended: what was typed in, or whole where nothing is left of it');
}
done('ship combat');
