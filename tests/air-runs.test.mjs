/** Fighters over the battle map: runs on the ground, and fire back at them. Run: node tests/air-runs.test.mjs */
import { MockDocument, checks, dice, warnings } from './support/foundry-mock.mjs';
import { HEX, clear, place, region, scene, unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
const A = await import('../module/helpers/tw-air.mjs');
const R = await import('../module/helpers/tw-air-runs.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const { safeThrust } = await import('../module/helpers/tw-aero.mjs');
const L = (v, max = v) => ({ value: v, max });
// The battle map: 20 × 20 hexes of 100 px, with 500 px of padding around it.
Object.assign(scene, { dimensions: { sceneX: -1000, sceneY: -1000, sceneWidth: 2000, sceneHeight: 2000, width: 3000, height: 3000, sceneRect: { x: -1000, y: -1000, width: 2000, height: 2000 } } });
const GUN = { rangeMin: 0, rangeS: 5, rangeM: 10, rangeL: 15 };
const fighter = (name, side, air = {}, sys = {}, x = 0, y = 0) => {
  const a = unit('aerospace_fighter', { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 16, type: 'single' }, bombs: 0,
    armor: { nose: L(60), leftWing: L(44), rightWing: L(44), aft: L(36) }, flight: { velocity: 5, altitude: 3, thrustSpent: 0, inAtmosphere: true }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false },
    weapons: [{ id: 'l1', name: 'Large Laser', location: 'Nose', damage: 8, heat: 8, aeroRange: 'medium' }, { id: 'ac', name: 'AC/10', location: 'Nose', damage: 10, heat: 3, aeroRange: 'medium', ammoType: 'AC/10', ammo: 10 }, { id: 'aft', name: 'Medium Laser', location: 'Aft', damage: 5, heat: 3, aeroRange: 'short' }], ...sys }, name);
  a.flags = { 'mech-foundry': { air: { combat: 'C', q: 0, r: 0, head: 1, trail: [], over: true, run: true, done: 'C:1', ...air } } };
  const t = place(a, x, y, { disposition: side });
  t.document.object = t;
  return a;
};
const battle = (list, phase = 'Weapon Attack') => { game.combat = { id: 'C', started: true, round: 1, phaseName: phase, flags: { 'mech-foundry': { air: { on: true } } }, getFlag: () => null, combatants: list.map(a => ({ actor: a, name: a.name, token: a.getActiveTokens()[0]?.document })) }; };
function fields(html) {
  const f = {};
  for (const [, a] of html.matchAll(/<input([^>]*)>/g)) { const at = (k) => (new RegExp(`${k}="([^"]*)"`).exec(a) || [])[1]; f[at('name')] = { value: at('value') ?? '', checked: /\bchecked\b/.test(a) }; }
  for (const [, n, b] of html.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) f[n] = { value: (/value="([^"]*)"[^>]* selected/.exec(b) ?? /value="([^"]*)"/.exec(b))?.[1] ?? '' };
  return f;
}
globalThis.document = { createElement: () => ({ set innerHTML(h) { this.elements = fields(h); } }) };
let asked = [];
foundry.applications.api.DialogV2.wait = async (o) => { asked.push(o.content); return o.buttons[0].callback({}, { form: { elements: fields(o.content) } }); };
const mech = (name, x, y, side = -1, sys = {}) => { const a = unit('mech', { tonnage: 75, weapons: [{ id: 'g', name: 'Gauss Rifle', location: 'RA', damage: 15, heat: 1, ...GUN }], ...sys }, name); const t = place(a, x, y, { disposition: side }); t.document.object = t; return a; };
const lost = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.max - x.value, 0);
const run = async (rolls, fn) => { dice.length = 0; dice.push(...rolls); asked = []; const x = await fn(); eq(dice.length, 0, '  every die used'); return x; };

console.log('The way over the map');
{
  const l = R.runLine(scene, 0), m = R.runLine(scene, 1, { x: 0, y: 0 });
  eq([l.a, l.b], [{ x: 0, y: 1000 }, { x: 0, y: -1000 }], 'heading north: in at the bottom, out at the top');
  eq([m.a.x, m.b.x, Math.round(m.b.y)], [-1000, 1000, -577], 'heading northeast through a point');
  clear(); const f = fighter('Corsair', 1, { over: false }); battle([f]);
  await R.settleToken(f);
  const d = f.getActiveTokens()[0].document; eq(d.x, 0, 'one that is not over it waits beside it');
  f.flags['mech-foundry'].air.over = true; await R.settleToken(f);
  eq([A.airState(f).line.a.x, d.x > -1000], [-1000, true], 'one that is gets its line and flies in');
}

console.log('Strafing');
{
  clear();
  const f = fighter('Corsair', 1), near = mech('Near', 0, 0), beside = mech('Beside', 1, 3), far = mech('Friend', 2.6, -1.5, 1), out = mech('Out', 6, -3.5);
  region(1.5, -2.5, 3.5, -0.5, { terrain: 'heavyWoods' }); battle([f, near, far]);
  const start = { x: -87, y: 50 };
  eq(R.inStrip(scene, start, 1).map(t => t.name), ['Near', 'Friend'], 'five hexes along its heading: friend and foe, not those beside or beyond');
  eq([R.runNumber(f, near.getActiveTokens()[0].document, 'strafe').tn, R.runNumber(f, far.getActiveTokens()[0].document, 'strafe').tn], [8, 10], 'gunnery 4, strafing 4, and the heavy woods its target stands in');
  await run([9, 7, 10, 7], () => R.attackRun(f, 'strafe', { at: start }));
  eq([near, far, beside, out].map(lost), [8, 8, 0, 0], 'each is attacked');
  eq([T.firedThisTurn(f), f.flags['mech-foundry'].aeroTurn.airToGround], [{ l1: 8 }, true], 'only energy weapons that face forward, and the heat counts once');
  eq(await R.attackRun(f, 'strafe', { at: start }), null, 'not twice');
  f.system.flight.altitude = 4; ok(/altitude 3 or lower/.test(R.runBlock(f, 'strafe')), 'nor from higher than 3');
}

console.log('Striking');
{
  clear();
  const f = fighter('Corsair', 1), t = mech('Target', 0, 0); battle([f, t]);
  await run([6, 7, 6, 7], () => R.attackRun(f, 'strike', { at: { x: 0, y: 0 }, ids: ['l1', 'ac'] }));
  eq([lost(t), f.system.weapons[1].ammo, f.system.flight.altitude], [18, 9, 2], 'any weapons at one unit on 6+; it comes down an altitude');
  ok(/value="strike" selected/.test(asked[0]), 'in the fire window');
  await T.fireWeapons(f, ['aft'], { target: t.getActiveTokens()[0] });
  ok(/attacks the ground in a run/.test(warnings.at(-1)), 'and no other way');
}

console.log('Bombs');
{
  clear();
  const f = fighter('Corsair', 1, {}, { bombs: 6 }), t = mech('Target', 0, 0), behind = mech('Beyond', 0.866 * 2, -1); battle([f, t]);
  eq(safeThrust(f.system), 4, '6 bombs cost 2 points of thrust');
  // Gunnery 4, bombing 2, altitude 3: 9+. A hit, and a 7 that lands 2 long.
  await run([9, 7, 5, 7, 7, 7, 7], () => R.attackRun(f, 'bomb', { at: { x: 0, y: 0 }, bombs: 2 }));
  eq([lost(t), lost(behind), f.system.bombs], [10, 10, 4], '10 to the hex, and a miss lands further along its way');
}

console.log('Dogfights first');
{
  clear();
  const f = fighter('Corsair', 1, { q: 0, r: 0, head: 0 }), e = fighter('Sabre', -1, { q: 0, r: 4, head: 0, run: false, over: false }), t = mech('Target', 0, 0); battle([f, e, t]);
  eq(R.dogfightsLeft(f).map(u => u.name), ['Sabre'], 'an enemy fighter on its tail can still fire');
  game.user.isGM = false; eq([await R.attackRun(f, 'strafe', { at: { x: 0, y: 50 } }), /Dogfights come first: Sabre/.test(warnings.at(-1))], [null, true], 'so a player waits'); game.user.isGM = true;
  await R.holdFire(e); eq(R.dogfightsLeft(f), [], 'until it holds its fire');
  e.flags['mech-foundry'].air.held = ''; e.flags['mech-foundry'].fired = { key: 'C:1', list: [{ id: 'l1', heat: 8 }] };
  eq(R.dogfightsLeft(f), [], 'or has fired');
}

console.log('Fire from the ground');
{
  clear();
  const f = fighter('Corsair', 1, { line: { a: { x: -1000, y: -300 }, b: { x: 1000, y: -300 } }, head: 1 }), t = mech('Shooter', 0, 0); battle([f, t]);
  const me = t.getActiveTokens()[0], at = f.getActiveTokens()[0];
  let s = R.skyShot(me, at);
  eq([s.range, Math.round(s.at.x), s.side], [9, 0, 'right'], 'to the nearest point of its line, 3 hexes, and 2 for each of 3 altitudes');
  game.user.targets = new Set([at]);
  eq(T.weaponToHitPreview(t).g.text, '8+', 'gunnery 4, medium range 2, its side 2');
  asked = []; foundry.applications.api.DialogV2.wait = async (o) => { asked.push(o.content); return 'cancel'; };
  await T.fireWeapons(t, ['g']); ok(/name="range" value="9"/.test(asked[0]) && /value="right" selected/.test(asked[0]), 'in the fire window too');
  const back = mech('Turned', 0, 0, -1, { weapons: [{ id: 'g', name: 'Gauss Rifle', location: 'RA', damage: 15, heat: 1, ...GUN }, { id: 'r', name: 'Medium Laser', location: 'CT (R)', damage: 5, heat: 3, rangeMin: 0, rangeS: 3, rangeM: 6, rangeL: 9 }] });
  eq([T.weaponToHitPreview(back).g.text, T.weaponToHitPreview(back).r.text], ['8+', '10+'], 'whichever way it faces, rear weapons too');
  foundry.applications.api.DialogV2.wait = async (o) => o.buttons[0].callback({}, { form: { elements: fields(o.content) } });
  await T.fireWeapons(back, ['g', 'r']); ok(/both rear and other weapons/.test(warnings.at(-1)), 'but not both in one turn');
  f.flags['mech-foundry'].air.over = false;
  eq([T.weaponToHitPreview(t).g.text, /isn't over the battle map/.test(R.skyShot(me, at).why)], ['N/A', true], 'none at one that is not over the map');
  f.system.flight.altitude = 0; eq(R.skyShot(me, at), null, 'on the ground it is a target like any other');
  game.user.targets = new Set();
}
ok(HEX === 100 && !!MockDocument, '');
console.log('A squadron over the ground');
{
  const { withDice, seeded } = await import('../module/helpers/dice.mjs'), O = await import('../module/helpers/tw-orders.mjs'), Q = await import('../module/helpers/tw-squad.mjs'); O.watch.pace = 0;
  const two = () => { clear(); dice.length = 0; const l = [fighter('G1', 1, { sq: { id: 's', name: 'Ghosts', n: 0 } }), fighter('G2', 1, { sq: { id: 's', name: 'Ghosts', n: 1 } })], m = mech('Atlas', 0, 0); battle([...l, m]); return [...l, m]; };
  let [a, b, m] = two(); eq(Q.squadName(a), 'Ghosts (2)', 'two fighters as one'); await withDice(seeded(4), () => R.attackRun(a, 'strike', { at: { x: 0, y: 0 }, ids: ['l1'] })); eq([Object.keys(T.firedThisTurn(a)).length > 0, Object.keys(T.firedThisTurn(b)).length > 0, a.system.flight.altitude, b.system.flight.altitude], [true, true, 2, 2], 'the others make the same attack, each by itself');
  [a, b, m] = two(); for (const x of [a, b]) x.flags['mech-foundry'].air.order = { kind: 'ground', to: '', ok: [] }; asked = []; eq(O.troubleOf(a), null, 'somebody to attack'); await withDice(seeded(6), () => O.playTurn(a, 'Weapon Attack')); eq([Object.keys(T.firedThisTurn(a)).length > 0, Object.keys(T.firedThisTurn(b)).length > 0], [true, true], 'by order too, without a question'); ok(lost(m) > 0, 'and it hurts', lost(m));
  Object.assign(game.combat, { phaseName: 'Movement', round: 2 }); for (const x of [a, b]) { Object.assign(x.flags['mech-foundry'].air, { q: -4, r: 4, head: 1, over: false }); x.system.flight.altitude = 5; } const p = O.choosePlan(a); ok(p.flight.over && p.flight.altitude <= 5 && p.flight.altitude >= 2, 'it picks a way over the battle map, low enough', [p.flight.end, p.flight.altitude]);
}
done('attack run');
