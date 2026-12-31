/** The air map: hexes, flight plans, flying, shots between fighters. Run: node tests/air-map.test.mjs */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
const A = await import('../module/helpers/tw-air.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
globalThis.Combat ??= class {}; globalThis.Combatant ??= class {};
const { MechFoundryCombat } = await import('../module/documents/combat.mjs');
const L = (v, max = v) => ({ value: v, max });
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, tokens: [], regions: [] }, dimensions: { size: 1, distance: 1, sceneWidth: 1500, sceneHeight: 1000 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });
const LASERS = [{ id: 'n', name: 'Large Laser', location: 'Nose', damage: 8, heat: 8, aeroRange: 'medium' }, { id: 'a', name: 'Medium Laser', location: 'Aft', damage: 5, heat: 3, aeroRange: 'short' }];
const fighter = (name, side, at = {}, sys = {}) => {
  const a = new MockDocument({ type: 'aerospace_fighter', name, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], ...at } } },
    system: Object.assign(templateData('Actor', 'aerospace_fighter'), { tonnage: 65, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 20, type: 'single' },
      armor: { nose: L(60), leftWing: L(44), rightWing: L(44), aft: L(36) }, flight: { velocity: 4, altitude: 5, thrustSpent: 0, inAtmosphere: true }, weapons: structuredClone(LASERS), crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false } }, sys) });
  a.getActiveTokens = () => [];
  return a;
};
const battle = (units, { round = 1, phase = 'Movement', space = false } = {}) => { game.combat = { id: 'C', started: true, round, phaseName: phase, flags: { 'mech-foundry': { air: { on: true, space } } }, getFlag: () => null, combatants: units.map(a => ({ actor: a, name: a.name })) }; };
const plan = (a, p, o) => A.flightPlan(a, A.airState(a), { ...p }, o);

console.log('Hexes');
eq([A.airDistance({ q: 0, r: 0 }, { q: 3, r: -1 }), A.airDistance({ q: 0, r: 0 }, { q: -2, r: -2 })], [3, 4], 'distance');
eq([[0, 0], [3, -2], [-4, 5]].map(([q, r]) => { const h = A.hexAtPoint(A.airPoint({ q, r })); return [h.q, h.r]; }), [[0, 0], [3, -2], [-4, 5]], 'a point is in its hex');
eq([A.fieldHexes().length, A.fieldHexes({ dimensions: { sceneWidth: 300, sceneHeight: 200 } })], [5, [{ q: 0, r: 0 }]], 'the battle map covers the hexes its size takes, one at least');

console.log('Flight plans');
{
  const f = fighter('Shilone', 1); battle([f]);
  let p = plan(f, { velocity: 5, moves: ['F', 'F', 'L', 'F', 'L', 'F', 'F'] });
  eq([p.error, p.left, p.thrust, p.turns.map(t => t.cost), [p.end.q, p.end.r, p.end.head]], ['', 0, 1, [0, 0], [-3, 0, 4]], 'up to velocity 6 it turns free after each hex');
  p = plan(f, { velocity: 8, moves: ['F', 'L', 'F', 'F', 'R', 'F'] });
  eq([p.turns.map(t => t.cost), p.thrust, p.left], [[4, 0], 8, 4], 'at 8 it needs 2 hexes straight, or half its velocity in thrust');
  ok(/Over Safe Thrust/.test(p.warn[0]) && /more thrust than its Structural Integrity/.test(p.warn[1]), 'over Safe Thrust and the SI');
  eq([plan(f, { velocity: 4, moves: ['L'] }).error, plan(f, { velocity: 4, moves: ['F', 'L', 'L'] }).error], ['It has to fly a hex before it can turn.', 'One turn to a hex.'], 'not before the first hex, nor twice in one');
  eq([plan(f, { altitude: 7 }).thrust, plan(f, { altitude: 1 }).thrust, /dive of 4/.test(plan(f, { altitude: 1 }).warn.join())], [4, 0, true], 'climbing costs 2 an altitude; diving is free, but 3 or more need a Control Roll');
  ok(/more than its Maximum/.test(plan(f, { velocity: 14 }).error), 'no more than Maximum Thrust');
  p = plan(f, { maneuver: 'immelmann', face: 3, moves: ['F', 'F'] });
  eq([p.thrust, p.velocity, p.altitude, p.left, p.end.head, [p.end.q, p.end.r]], [4, 2, 7, 0, 3, [0, 2]], 'an Immelmann: 2 up, 2 slower, facing any way');
  p = plan(f, { maneuver: 'hammerhead' }); eq([p.left, p.end.head, p.velocity], [0, 3, 4], 'a hammerhead turns round on the spot');
  p = plan(f, { maneuver: 'loop' }); eq([p.left, p.velocity], [0, 4], 'a loop eats 4 velocity');
  p = plan(f, { moves: ['F', 'SL', 'F', 'F'] }); eq([p.thrust, p.end.head, [p.end.q, p.end.r], p.preset.maneuver], [1, 0, [-1, -3], 'sideSlip'], 'a side-slip keeps its facing');
  p = plan(f, { velocity: 0 }); eq([p.preset.stalled, p.thrust, /hangs on its drive/.test(p.warn.join())], [false, 6, true], 'standing still it hangs on its drive for 2 thrust'); f.system.conventional = true; p = plan(f, { velocity: 0 }); ok(p.preset.stalled && /stall/.test(p.warn.join()), 'a conventional fighter stalls'); f.system.conventional = false;
  eq([plan(f, { velocity: 4, moves: ['F', 'L', 'L'] }, { space: true }).thrust, plan(f, { moves: ['F', 'F', 'F', 'F'] }, { field: [{ q: 0, r: -2 }] }).over], [4, true], 'in space every turn costs; flying over the battle map is noticed');
  eq(A.stepsTo(f, A.airState(f), { velocity: 4, moves: [] }, { q: 1, r: -3 }), ['F', 'F', 'R', 'F'], 'a click on a hex finds the way there');
}

console.log('Flying');
{
  const f = fighter('Shilone', 1); battle([f]); f.system.flight.velocity = 3;
  eq([await A.flyPlan(f, { velocity: 5, moves: ['F'] }), /4 hexes still to fly/.test(warnings.at(-1))], [null, true], 'it has to fly its velocity');
  await A.flyPlan(f, { velocity: 5, altitude: 4, moves: ['F', 'F', 'F', 'F', 'F'] });
  eq([A.airState(f).r, f.system.flight.velocity, f.system.flight.altitude, f.flags['mech-foundry'].aeroTurn.thrust, A.hasFlown(f)], [-5, 5, 4, 2, true], 'position, velocity, altitude and thrust');
  eq(await A.flyPlan(f, { moves: Array(5).fill('F') }), null, 'once a turn');
  await A.airEndPhase(game.combat);
  eq(f.system.flight.velocity, 2, 'velocity halves in the End Phase');
  battle([f], { round: 2 });
  dice.push(2, 3, ...Array(80).fill(7)); // the Control Roll for the dive, 1D6 altitudes, and the crash (tests/drop.test.mjs)
  await A.flyPlan(f, { velocity: 2, altitude: 1, moves: ['F', 'F'] });
  eq([f.system.flight.altitude, f.system.structuralIntegrity.value, A.airState(f), dice.length < 80], [0, 0, null, true], 'a failed Control Roll drops it, here into the ground: 140 points are too much'); dice.length = 0;
  const g = fighter('Tumbler', 1); g.system.conditions.outOfControl = true; g.system.flight.velocity = 2; battle([g]);
  await A.flyRandom(g); eq([A.airState(g).q, A.airState(g).r, A.airState(g).head], [0, -2, 0], 'out of control: straight on, no dice (Total Warfare p. 93)'); g.flags['mech-foundry'].tumble = true; Object.assign(g.flags['mech-foundry'].air, { q: 0, r: 0, head: 0, done: '' });
  dice.push(1, 5); await A.flyRandom(g);
  eq([A.airState(g).q, A.airState(g).r, A.airState(g).head], [-1, -1 + 1, 5], 'when it tumbles, a roll for each hex');
  ok(/tumbles 2 hexes/.test(JSON.stringify(messages.at(-1))), 'and says so');
}

console.log('Shots');
{
  // Kai's Shilone below left of a Stuka heading northwest: 7 hexes and an altitude away, on its left side.
  const kai = fighter('Shilone', 1, { q: 0, r: 7, head: 1 }), stuka = fighter('Stuka', -1, { q: 3, r: -1, head: 5 }); battle([kai, stuka], { phase: 'Weapon Attack' });
  stuka.system.flight.altitude = 4;
  let s = A.airShot(kai, stuka);
  eq([s.hexes, s.range, s.side, s.why], [8, 9, 'left', ''], 'hexes, the difference in altitude, and the side it sees');
  A.setAirTarget(kai, stuka);
  const hit = T.weaponToHitPreview(kai);
  eq([hit.n.text, hit.a.text], ['8+', 'ARC'], 'gunnery 4, medium range 2, its side 2; the aft laser does not bear');
  eq(A.bestNumber(kai, stuka, s, { gunnery: 4, weapons: kai.system.weapons }), 8, 'the same number for the panel');
  eq(A.bestNumber(kai, stuka, s, { gunnery: 4, weapons: kai.system.weapons, thrust: 8 }), 10, '2 more over Safe Thrust');
  stuka.flags['mech-foundry'].aeroTurn = { key: 'C:1', airToGround: true };
  eq(T.weaponToHitPreview(kai).n.text, '5+', 'and 3 less while it attacks the ground');
  let html = '';
  foundry.applications.api.DialogV2.wait = async (o) => { html = o.content; return 'cancel'; };
  await T.fireWeapons(kai, ['n']);
  ok(/name="range" value="9"/.test(html) && /value="left" selected/.test(html) && /5\+/.test(html) && /name="w_n" checked/.test(html), 'the fire window opens with all of it');
  stuka.system.flight.altitude = 5; stuka.flags['mech-foundry'].air = { combat: 'C', q: 0, r: 6, head: 0, trail: [] }; kai.system.flight.altitude = 7;
  ok(/too far below/.test(A.airShot(kai, stuka).why), 'no shot at one 2 altitudes below and a hex away');
  eq(A.airShot(kai, stuka, { [kai.uuid]: { state: { q: 0, r: 9, head: 0 }, altitude: 6 } }).range, 4, 'or from where it might go');
}

console.log('Order');
{
  const f = fighter('Shilone', 1), m = new MockDocument({ type: 'mech', name: 'Mech', system: {} }), sort = MechFoundryCombat.prototype._sortCombatants;
  const order = (phaseName) => { const parent = { flags: { 'mech-foundry': { air: { on: true } } }, phaseName }; return [{ actor: f, initiative: 9, parent }, { actor: m, initiative: 2, parent }].sort(sort).map(x => x.actor.name); };
  eq([order('Movement'), order('Weapon Attack')], [['Mech', 'Shilone'], ['Shilone', 'Mech']], 'fighters fly after the ground units have moved');
}
done('air map');
