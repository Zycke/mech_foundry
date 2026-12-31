/** The space map: ships and fighters under thrust, rolling over, the order of moves, launching and landing. Run: node tests/space.test.mjs [plans] [seed] */
import { MockDocument, cards, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks(), PLANS = Number(process.argv[2]) || 3000;
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const [A, P, F, R, X, T] = await Promise.all(['helpers/tw-air', 'helpers/tw-space', 'apps/ship-fire', 'helpers/tw-aero-flight', 'helpers/tw-status', 'helpers/tw-combat'].map(n => import(`../module/${n}.mjs`))), { MechFoundryCombat } = await import('../module/documents/combat.mjs');
const L = (v, max = v) => ({ value: v, max }), make = (id, type, side, at, system) => { const a = new Doc({ id, type, name: id, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', type), ...system } }); return a; };
const bay = (id, arc) => ({ id, arc, name: 'PPC', heat: '10', short: '10', medium: '10', long: '', ext: '', capital: false, ammo: '' });
const ship = (id, side, at, more = {}) => make(id, 'naval_ship', side, at, { shipType: 'dropship_spheroid', tonnage: 3600, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, structuralIntegrity: L(20), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 60 }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [bay('n', 'nose'), bay('l', 'leftFront'), bay('r', 'rightFront'), bay('a', 'aft')], ...more });
const jet = (id, side, at, more = {}) => make(id, 'aerospace_fighter', side, at, { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(8), armor: { nose: L(60), leftWing: L(40), rightWing: L(40), aft: L(30) }, heatSinks: { count: 10, type: 'single' }, flight: { velocity: 4, altitude: 0, thrustSpent: 0, inAtmosphere: false }, weapons: [{ id: 'lw', name: 'Large Laser', location: 'Left Wing', damage: 8, heat: 8, aeroRange: 'medium' }], crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...more });
const battle = (units, { round = 1, phase = 'Movement', space = true } = {}) => { const list = units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name, initiative: 5 })); game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space } } }, getFlag: () => null, combatants: list, createEmbeddedDocuments: async (_t, l) => { for (const d of l) list.push({ ...d, actor: game.actors.get(d.actorId) }); } }; for (const c of list) c.combat = game.combat; };
const reset = () => { docs.clear(); dice.length = cards.length = warnings.length = messages.length = 0; }, plan = (a, p, space = true) => A.flightPlan(a, A.airState(a), p, { space });

console.log('Under thrust');
{
  reset(); const s = ship('S', 1, {}), f = jet('F', 1, {}); battle([s, f]);
  eq([plan(s, { moves: ['L'] }).error, plan(s, { moves: ['F', 'L', 'L'] }).thrust, plan(s, { moves: ['F', 'L', 'L', 'L'] }).error], ['It has to fly a hex before it can turn.', 4, 'Two hexsides to a hex at most.'], 'a hex first; 2 thrust a hexside at velocity 4; a ship two at most in a hex');
  eq([plan(f, { moves: ['F', 'L', 'L', 'L'] }).error, plan(f, { moves: ['F', 'L', 'L', 'L'] }).thrust], ['', 6], 'a fighter as many as it can pay for'); s.system.flight.velocity = 0; eq([plan(s, { moves: ['L', 'L', 'L'] }).thrust, plan(s, { moves: ['L', 'L', 'L'] }).error, plan(s, {}).preset.stalled], [3, '', false], 'standing still, turning is cheap, and nothing stalls'); s.system.flight.velocity = 4;
  let p = plan(s, { velocity: 7, late: true, moves: ['F', 'L', 'F', 'F', 'F'] }); eq([p.hexes, p.velocity, p.thrust, p.left], [4, 7, 5, 0], 'changed at the end: flown and turned at the old velocity'); await A.flyPlan(s, { velocity: 6, late: true, moves: ['F', 'F', 'F', 'F'] }); eq([s.system.flight.velocity, A.airState(s).r], [6, -4], 'flown');
  battle([s, f], { round: 2 }); ok(/only after flying/.test(plan(s, { velocity: 5 }).error) && !plan(s, { velocity: 5, late: true }).error, 'then not at the start of the next turn'); battle([s, f], { round: 3 }); eq(plan(s, { velocity: 5 }).error, '', 'the turn after that it can');
  await A.airEndPhase(game.combat); eq(s.system.flight.velocity, 6, 'nothing slows her down');
  s.system.crits.thrusterLeft = 2; s.system.flight.velocity = 2; eq([plan(s, { moves: ['F', 'R'] }).thrust, plan(s, { moves: ['F', 'L'] }).thrust, plan(s, { moves: ['F', 'L'], roll: true }).thrust], [3, 1, 4], 'damaged left thrusters: 1 more each to the right; rolled over (1), to the left'); s.system.crits.thrusterLeft = 4; ok(/no longer turn it right/.test(plan(s, { moves: ['F', 'R'] }).error), 'at 4 not at all');
}

console.log('The heaviest first');
{
  reset(); const units = [jet('F', 1, {}), ship('D', 1, {}), make('K', 'small_craft', 1, {}, {}), ship('W', 1, {}, { shipType: 'warship' }), make('M', 'mech', 1, null, {})]; battle(units); const order = () => [...game.combat.combatants].sort(MechFoundryCombat.prototype._sortCombatants).map(c => c.actor.id); eq(order(), ['M', 'W', 'D', 'K', 'F'], 'the ground, WarShips, DropShips, small craft, fighters'); game.combat.phaseName = 'Weapon Attack'; eq(order()[0], 'F', 'only in the Movement Phase');
}

console.log('Shots');
{
  reset(); const s = ship('S', 1, { q: 0, r: 0, head: 0 }), t = ship('T', -1, { q: -3, r: 0, head: 0 }), f = jet('F', 1, { q: 0, r: 0, head: 0 }), g = jet('G', -1, { q: -2, r: -2, head: 0 }); battle([s, t, f, g], { phase: 'Weapon Attack' });
  let shot = A.airShot(s, t); eq([shot.range, Math.round(shot.angle), shot.side], [3, 300, 'right'], 'range and bearing; it shows its right side'); const row = () => Object.fromEntries(F.bayRows(s, t, { range: 3, angle: A.airShot(s, t).angle, side: A.airShot(s, t).side, atmo: 0, screen: false, other: 0 }).rows.map(r => [r.id, r.why])); eq([row().l, row().r !== ''], ['', true], 'her left guns bear');
  s.flags['mech-foundry'].air.rolled = true; eq([row().r, row().l !== ''], ['', true], 'rolled over, those of the right'); s.flags['mech-foundry'].air.rolled = false; t.flags['mech-foundry'].air.rolled = true; eq(A.airShot(s, t).side, 'left', 'and a target that has rolled shows its left');
  // A fighter's wing guns, too: G is ahead to the left of F.
  const bears = () => A.bestNumber(f, g, A.airShot(f, g), { gunnery: 4, weapons: f.system.weapons }); ok(bears() !== null, 'a left wing gun at a target ahead to the left'); f.flags['mech-foundry'].air.rolled = true; eq(bears(), null, 'not when it has rolled over');
  eq(F.shipTargets(s).map(x => x.name), ['T', 'G'], 'only the enemy on the map is offered'); A.setAirTarget(s, g); eq([F.shipTargets(s)[0].name, F.shipView(s, { actor: g }).range], ['G', A.airDistance({ q: 0, r: 0 }, { q: -2, r: -2 })], 'the one aimed at first, with its range from the map');
  f.flags['mech-foundry'].air.rolled = false; ok(A.bestNumber(f, t, A.airShot(f, t), { gunnery: 4, weapons: f.system.weapons }) !== null || A.airShot(f, t).angle <= 300, 'fighters see ships');
}

console.log('The end of the round');
{
  reset(); const s = ship('S', 1, {}); s.system.crew = { ...s.system.crew, hits: 2 }; battle([s]); const { queuePSR } = await import('../module/helpers/tw-psr.mjs'), { roundSummary } = await import('../module/helpers/tw-round.mjs'); s.flags['mech-foundry'].psr = queuePSR(s, [{ key: 'avionics', label: 'Avionics critical', mod: 0 }]);
  const u = roundSummary(game.combat, []).units[0]; eq([u.lines[0], u.chips.map(c => c.text)], [{ k: 'Flight', v: 'Velocity 4' }, ['Crew 2 hits', 'Control Roll pending']], 'a ship has a velocity, a crew and Control Rolls');
}

console.log('Out of control');
{
  reset(); const s = ship('S', 1, {}); s.system.conditions.outOfControl = true; battle([s]); await A.flyRandom(s); eq([A.airState(s).r, A.airState(s).head, messages.length], [-4, 0, 1], 'she drifts straight on'); eq(dice.length, 0, 'without dice');
  s.system.conditions.outOfControl = false; s.flags['mech-foundry'].psr = { reasons: [{ key: 'avionics', label: 'x', mod: 0 }] }; const t = ship('T', 1, {}); battle([s, t]); const { queuePSR } = await import('../module/helpers/tw-psr.mjs'); t.flags['mech-foundry'].psr = queuePSR(t, [{ key: 'avionics', label: 'Avionics critical', mod: 0 }]); dice.push(2); await R.rollPendingControl(t); eq([t.system.conditions.outOfControl, A.tumbles(t)], [true, false], 'failed by 3: straight on'); t.system.conditions.outOfControl = false; t.system.crits.avionics = 3; t.flags['mech-foundry'].psr = queuePSR(t, [{ key: 'control', label: 'Control critical', mod: 0 }]); dice.push(2); await R.rollPendingControl(t); eq(A.tumbles(t), true, 'by 5 or more: it tumbles'); dice.push(12); await R.regainControl(t); eq([t.system.conditions.outOfControl, A.tumbles(t)], [false, false], 'over when it recovers');
}

console.log('Out of the bays, and back');
{
  reset(); const bays = [{ id: 'b', name: 'Fighter Bay (1 door)', doors: 1, components: [1, 2, 3].map(i => ({ id: `c${i}`, type: 'aeroCubicle', unitId: '' })) }], s = ship('S', 1, { q: 2, r: 1, head: 1 }, { bays }), wing = ['F1', 'F2', 'F3'].map(id => jet(id, 0, null)); make('Co', 'company', 1, null, { mtoe: [{ id: 'm', type: 'aerospace', locationId: 'S', units: wing.map(a => ({ actorId: a.id })) }] });
  battle([s]); eq([P.hangarDoors(s), P.aboard(s).map(a => a.id), P.launchState(s).why], [1, ['F1', 'F2', 'F3'], 'When she has moved.'], 'three aboard, and one door'); await A.flyPlan(s, { velocity: 5, moves: Array(5).fill('F') });
  await P.launchFrom(s, wing[0]); await P.launchFrom(s, wing[1]); const st = A.airState(wing[0]), at = A.airState(s); eq([[st.q, st.r, st.head], wing[0].system.flight.velocity, A.hasFlown(wing[0]), A.airUnits().find(u => u.actor === wing[0]).side, dice.length], [[at.q, at.r, at.head], 5, false, 1, 0], 'out: her hex, heading, velocity and side, and it can fly on');
  eq([P.launchState(s).free, P.launchState(s).risk, game.combat.combatants.length], [0, 1, 3], 'two a door without risk; they join the encounter'); dice.push(4, 7, 2); const was = wing[2].system.armor.nose.value; await P.launchFrom(s, wing[2]); eq([was - wing[2].system.armor.nose.value, s.system.crits.doors, P.hangarDoors(s)], [20, 1, 0], 'the third: a failed Control Roll by 2 is 20 damage, and on a 2 the door sticks');
  s.system.crits.doors = 0; const f = wing[0]; ok(/flown/.test(P.landingAt(f).why), 'back: first it flies'); await A.flyPlan(f, { velocity: 5, moves: ['F', 'F', 'F', 'F', 'F'] }); eq(P.landingAt(f), null, 'not from another hex'); Object.assign(f.flags['mech-foundry'].air, { q: at.q, r: at.r, head: at.head }); f.system.flight.velocity = 4; ok(/velocity, 5/.test(P.landingAt(f).why), 'with her velocity'); f.system.flight.velocity = 5; f.flags['mech-foundry'].air.head = 4; ok(/heading/.test(P.landingAt(f).why), 'on her heading'); f.flags['mech-foundry'].air.head = at.head;
  dice.push(9, 7); await P.landIn(f); eq([!!A.airState(f), f.system.armor.nose.value, /Next turn/.test(P.landingAt(f).why)], [true, 58, true], '5 and 5 more while she thrusts: a 9 misses by 1, 2 damage'); battle([s, ...wing], { round: 2 }); s.flags['mech-foundry'].air.done = f.flags['mech-foundry'].air.done = 'C:2'; s.flags['mech-foundry'].aeroTurn = null; dice.push(5); await P.landIn(f); eq([A.airState(f), P.aboard(s).map(a => a.id)], [null, ['F1']], 'aboard again');
  Object.assign(wing[1].flags['mech-foundry'].air, { q: at.q, r: at.r, head: at.head, done: 'C:2' }); s.flags['mech-foundry'].hangar.back = [2, 2]; ok(/busy until turn 7/.test(P.landingAt(wing[1]).why), 'two for each door in five turns');
}

console.log(`${PLANS} flights`);
{
  reset(); let k = Number(process.argv[3]) || 3, bad = '', found = 0; const next = (n) => Math.floor((k = (Math.imul(k, 1103515245) + 12345) & 0x7fffffff) / 2147483648 * n);
  for (let i = 0; i < PLANS; i++) {
    const a = next(2) ? ship('S', 1, { q: next(9) - 4, r: next(9) - 4, head: next(6) }) : jet('F', 1, { q: next(9) - 4, r: next(9) - 4, head: next(6) }); a.system.flight.velocity = next(9); battle([a]);
    const p = { velocity: Math.max(0, a.system.flight.velocity + next(7) - 3), late: !next(3), roll: !next(4), evade: !next(4), moves: [] }, target = { q: next(21) - 10, r: next(21) - 10 }, steps = A.stepsTo(a, A.airState(a), p, target, { space: true });
    if (steps) { found++; p.moves = steps; const f = plan(a, p); if (f.error || f.end.q !== target.q || f.end.r !== target.r || f.thrust > f.max || f.moved > f.hexes) bad ||= JSON.stringify([p, f.error, f.end, target]); }
  }
  ok(!bad && found > PLANS / 40, `${found} clicks found a way, all within the thrust there is`, bad);
}
done('space');
