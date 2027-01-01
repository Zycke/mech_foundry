/**
 * Token movement on the map: MP charged per path (several tokens, waypoints in
 * one operation or several), undo, terrain across drags, displacement, the
 * facing keys. Run: node tests/movement-tracking.test.mjs
 */
import { MockDocument, checks, messages, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();

/* A hook registry and a metric gridless scene (10 px = 1 m, 30 m hexes = 300 px). */
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, autoMoveRolls: false }; // rolls queued, not made (tests/move-rolls.test.mjs has them on)
game.settings.get = (scope, key) => settings[key] ?? true;
const measurePath = (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 });
globalThis.canvas = { scene: { grid: { units: 'm' }, regions: [], tokens: [] }, grid: { size: 10, distance: 1, measurePath }, tokens: { controlled: [], placeables: [] } };
CONST.KEYBINDING_PRECEDENCE = { PRIORITY: 0, NORMAL: 1, DEFERRED: 2 };
CONFIG.statusEffects = [];

const mv = await import('../module/helpers/tw-movement.mjs');
const ph = await import('../module/helpers/tw-phase.mjs');
const ui2 = await import('../module/helpers/tw-facing-ui.mjs');
mv.registerMovementTracking();
ph.registerPhaseEnforcement();

const PHASES = ['Initiative', 'Movement', 'Weapon Attack', 'Physical Attack', 'Heat', 'End'];
function combat(phase = 'Movement') {
  game.combat = { id: 'C', round: 1, started: true, phaseName: phase, combatants: [], getFlag(s, k) { return k === 'phase' ? PHASES.indexOf(this.phaseName) : undefined; } };
  return game.combat;
}
const mech = (over = {}) => new MockDocument({ name: 'Mech', type: 'mech', system: { tonnage: 50, movement: { walk: 5, jump: 5 }, heat: { value: 0 }, systemHits: {}, structure: {}, critSlots: {}, conditions: {}, pilot: {}, ...over } });
const token = (actor, x = 0, y = 0, rotation = 90) => ({ id: `T${actor.id}`, actor, width: 1, height: 1, elevation: 0, x, y, rotation, _source: { x, y, rotation }, parent: canvas.scene });
const region = (terrain, x0, x1, sys = {}) => ({ name: terrain, polygonTree: { testPoint: p => p.x >= x0 && p.x <= x1 }, behaviors: [{ type: 'mech-foundry.terrain', uuid: `R.${terrain}`, system: { terrain, ...sys } }] });

let moves = 0;
const drain = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
/** One update operation for [token, changes] pairs: one options object, shared by them all, as Foundry does. */
async function operation(list, options = {}, info = {}) {
  const going = list.filter(([doc, changes]) => (hooks.preUpdateToken ?? []).map(f => f(doc, changes, options, 'gm')).every(r => r !== false));
  for (const [doc, changes] of going) {
    const origin = { ...doc._source };
    const passed = options.movement?.[doc.id]?.passed ?? [{ x: changes.x ?? origin.x, y: changes.y ?? origin.y }];
    const { waypoints: _w, passed: _p, ...rest } = options.movement?.[doc.id] ?? {};
    Object.assign(doc._source, changes); Object.assign(doc, changes);
    const back = [];
    for (const f of hooks.updateToken ?? []) back.push(f(doc, changes, options, 'gm'));
    if ('x' in changes || 'y' in changes) {
      const m = { id: `m${++moves}`, chain: info.chain ?? [], origin, passed: { waypoints: passed }, pending: { waypoints: info.pending ?? [] }, method: options.isUndo ? 'undo' : 'dragging', ...rest };
      for (const f of hooks.moveToken ?? []) back.push(f(doc, m, options, game.user));
      info.id = m.id;
    }
  }
  await drain();
  return info.id;
}
const move = (doc, changes, options) => operation([[doc, changes]], options);
/** A drag through waypoints: in one operation, or one per checkpoint ('split': the first sees the whole path). */
async function drag(doc, points, { split = false } = {}) {
  const last = points.at(-1);
  if (!split) return operation([[doc, { ...last }]], { movement: { [doc.id]: { waypoints: points, passed: points } } });
  const chain = [];
  for (const [i, p] of points.entries()) {
    chain.push(await operation([[doc, { ...p }]], { movement: { [doc.id]: { waypoints: points.slice(i), passed: [p] } } }, { chain: [...chain], pending: points.slice(i + 1) }));
  }
}
const undo = (doc, to) => move(doc, { ...to }, { isUndo: true });
const rec = (a) => { const m = mv.movedThisTurn(a); return [m.hexes, m.turns, m.terrain, m.mp, m.mode]; };
const psrs = (a) => (a.flags['mech-foundry']?.psr?.reasons ?? []).map(r => r.label);

console.log('Several tokens in one move');
{
  combat();
  const [a, b] = [mech(), mech()], [ta, tb] = [token(a), token(b, 0, 500)];
  await operation([[ta, { x: 1500 }], [tb, { x: 300 }]]);
  eq([rec(a)[0], rec(b)[0]], [5, 1], 'each token is charged its own distance');
  await operation([[ta, { x: 1500, y: 300 }], [tb, { x: 600 }]]);
  eq([rec(a).slice(0, 2), rec(b).slice(0, 2)], [[6, 0], [2, 0]], 'and moving never costs a turn');
}

console.log('Waypoint drags');
for (const split of [false, true]) {
  combat();
  const a = mech(), t = token(a);
  await drag(t, [{ x: 900, y: 0 }, { x: 1800, y: 0 }], { split });
  eq(rec(a)[0], 6, `90 m + 90 m is 6 hexes (${split ? 'a move per checkpoint' : 'one move'})`);
  const b = mech(), u = token(b, 0, 0, 0);
  await drag(u, [{ x: 0, y: -600 }, { x: 0, y: 0 }, { x: 0, y: 300 }], { split });
  eq([rec(b)[0], rec(b)[1]], [5, 0], `forward then straight back is backing up, not turning (${split ? 'split' : 'one move'})`);
  const c = mech(), v = token(c, 0, 0, 0);
  await drag(v, [{ x: 0, y: -600 }, { x: 520, y: -300 }], { split });
  eq([rec(c)[1], v.rotation], [0, 0], `a corner doesn't turn the unit (${split ? 'split' : 'one move'})`);
}
{
  combat();
  const a = mech(), t = token(a, 0, 0, 60);
  const move1 = { waypoints: [{ x: 0, y: 600 }] }, pending = { autoRotate: true, method: 'keyboard' };
  for (const f of hooks.preMoveToken) f(t, pending, {});
  await operation([[t, { x: 0, y: 600, rotation: 180 }]], { movement: { [t.id]: move1 } });
  eq([t.rotation, rec(a)[1], pending.autoRotate], [60, 0, false], "Foundry's own auto-rotation (W A S D) doesn't turn it");
  await move(t, { rotation: 75 });
  eq([t.rotation, rec(a)[1]], [120, 1], 'turning a little by hand turns one whole hexside');
  await move(t, { rotation: 100 });
  eq([t.rotation, rec(a)[1]], [60, 2], 'and back the other way');
  eq([ui2.alignedArt({ rotation: 75, lockRotation: true }), ui2.alignedArt({ rotation: 60 })], [{ lockRotation: false, rotation: 60 }, null], "a token's art is unlocked and lined up with its facing");
}

console.log('Undo');
for (const withRotation of [false, true]) {
  combat();
  const how = withRotation ? 'rotation restored too' : 'position only';
  const a = mech(), t = token(a, 0, 0, 120);
  await move(t, { x: 600, y: 350 }); // SE: no turn
  await move(t, { rotation: 0 }); // turned north
  await move(t, { x: 600, y: -850 });
  eq(rec(a).slice(0, 2), [7, 2], `two moves and a turn charged (${how})`);
  await undo(t, { x: 600, y: 350, ...(withRotation ? { rotation: 0 } : {}) });
  eq([...rec(a).slice(0, 2), t.rotation], [3, 2, 0], 'undoing the last move refunds its hexes');
  await undo(t, { rotation: 120 });
  eq([...rec(a).slice(0, 2), t.rotation], [3, 0, 120], 'and undoing the turn refunds that');
  await undo(t, { x: 0, y: 0, ...(withRotation ? { rotation: 120 } : {}) });
  eq(rec(a), [0, 0, 0, 0, 'stationary'], 'undoing both leaves nothing charged');
}
{
  combat();
  const a = mech(), t = token(a);
  await drag(t, [{ x: 900, y: 0 }, { x: 1800, y: 0 }], { split: true });
  await undo(t, { x: 0, y: 0 });
  eq(rec(a)[0], 0, 'undoing a whole checkpoint drag at once refunds every leg');
  const b = mech(), u = token(b, 0, 0, 0);
  await move(u, { rotation: 60 });
  eq(rec(b).slice(0, 2), [0, 1], 'a turn on the spot is charged');
  await move(u, { rotation: 0 }, { isUndo: true });
  eq(rec(b).slice(0, 2), [0, 0], 'and refunded on undo');
}

console.log('Terrain');
{
  combat();
  canvas.scene.regions = [region('rubble', -1e5, 1e5)];
  const a = mech(), t = token(a), b = mech(), u = token(b);
  for (const x of [160, 320, 480, 640, 800, 960]) await move(t, { x });
  await move(u, { x: 960 });
  eq([rec(a).slice(0, 4), psrs(a).length], [rec(b).slice(0, 4), psrs(b).length], '96 m of rubble costs the same in six drags as in one');
  ok(rec(b)[2] === rec(b)[0], 'rubble +1 MP a hex', JSON.stringify(rec(b)));

  combat();
  canvas.scene.regions = [region('water', -1e5, 1e5, { depth: 1 })];
  const c = mech(), v = token(c);
  await move(v, { x: 900 });
  eq([rec(c)[2] > 0, psrs(c).length], [true, 3], 'three water hexes at a run: extra MP and three Piloting Skill Rolls');
  await undo(v, { x: 0, y: 0 });
  eq([rec(c)[2], psrs(c).length, mv.movedThisTurn(c).terrainParts], [0, 0, {}], 'undo takes back the terrain MP and the pending rolls');
  await c.update({ 'flags.mech-foundry.psr': { reasons: [{ key: 'kicked', label: 'Was kicked', mod: 0 }], plus20: false } });
  await move(v, { x: 900 });
  await mv.setMovement(c, { mode: 'jumped' });
  eq([psrs(c), rec(c)[2]], [['Was kicked', 'Jumped into depth 1 water'], 0], 'declaring the move a jump leaves only the roll for where it lands, and the others');
  await mv.setMovement(c, { mode: 'auto' });
  eq(psrs(c).length, 4, 'taking that back restores them');
  const e = mech(), ve = token(e);
  canvas.scene.regions = [region('rubble', 850, 1e5)];
  await move(ve, { x: 900 });
  await mv.setMovement(e, { mode: 'jumped' });
  eq(psrs(e), ['Landed in rubble'], 'a jump that ends in rubble checks the landing');

  const g = combat();
  canvas.scene.regions = [region('lightWoods', -1e5, 1e5)];
  const d = mech(), w = token(d);
  await move(w, { x: 600 });
  g.round = 2;
  canvas.scene.regions = [region('rough', -1e5, 1e5)];
  await move(w, { x: 900 });
  ok(!/woods/.test(mv.mpBreakdown(mv.movedThisTurn(d))), "last turn's terrain isn't listed", mv.mpBreakdown(mv.movedThisTurn(d)));
  // A record written by an older version: terrainParts as an object.
  const old = mech();
  old.flags = { 'mech-foundry': { moved: { key: 'C:2', hexes: 2, meters: 60, turns: 1, terrain: 1, terrainParts: { 'light woods': 1 }, mode: 'walked' } } };
  eq([rec(old), mv.movedThisTurn(old).terrainParts], [[2, 1, 1, 4, 'walked'], { 'light woods': 1 }], "an older version's record still reads the same");
  await move(token(old), { x: 300 });
  eq(rec(old)[0], 3, 'and is added to');
  canvas.scene.regions = [];
}

console.log('Outside the Movement Phase');
{
  combat('Physical Attack');
  const a = mech(), t = token(a, 0, 0, 0);
  a.flags = { 'mech-foundry': { mayMove: { key: 'C:1' } } };
  await move(t, { x: 300 });
  eq([t.rotation, rec(a)[3], a.flags['mech-foundry'].mayMove], [0, 0, null], 'a pushed unit keeps its facing, spends no MP and has used its move');
  canvas.scene.regions = [region('water', 100, 1e5, { depth: 1 })];
  const b = mech(), u = token(b, 0, 0, 0);
  b.flags = { 'mech-foundry': { mayMove: { key: 'C:1' } } };
  await move(u, { x: 300 });
  eq(psrs(b), [], "a 'Mech pushed into water makes no roll for it");
  canvas.scene.regions = [region('clear', -1e5, 200, { level: 3 }), region('rough', 200.1, 1e5, { level: 0 })];
  const c = mech(), v = token(c, 0, 0, 0);
  c.flags = { 'mech-foundry': { mayMove: { key: 'C:1' } } };
  await drag(v, [{ x: 100, y: 0 }, { x: 600, y: 0 }], { split: true });
  eq(c.flags['mech-foundry'].fallDrop?.levels, 3, 'pushed off a 3-level drop in two legs: the whole drop counts');
  canvas.scene.regions = [];
  settings.enforceMovementPhase = false;
  const d = mech(), w = token(d);
  await move(w, { x: 300 });
  eq(rec(d)[0], 1, 'with the phase rule off, moves count in any phase');
  delete settings.enforceMovementPhase;
}

console.log('Limits');
{
  combat();
  warnings.length = 0; messages.length = 0;
  const a = mech(), t = token(a);
  await move(t, { x: 2700 });
  ok(warnings.some(w => /more than its Running MP of 8/.test(w)), 'moving 9 hexes on Running MP 8 warns', warnings.join('|'));
  const b = mech();
  b.flags = { 'mech-foundry': { stands: { key: 'C:1', count: 2 } } };
  eq(rec(b).slice(3), [4, 'walked'], 'two attempts to stand spend 4 MP');
  await move(token(b), { x: 600 });
  eq(rec(b).slice(3), [6, 'ran'], 'and count toward walking / running');
  const leg = mech({ structure: { ll: { max: 9, value: 0 }, rl: { max: 9, value: 9 } }, heat: { value: 10 } });
  eq(mv.mechEffectiveMP(leg).walk, 0, 'a lost leg leaves 1 MP, which heat 10 takes away');
  leg.system.heat.value = 0;
  eq([mv.mechEffectiveMP(leg).walk, mv.mechEffectiveMP(leg).run], [1, 2], 'a lost leg at heat 0: 1 MP walking, 2 running');
  const hurt = (n, names) => mv.mechEffectiveMP(mech({ movement: { walk: n, jump: 0 }, critSlots: { ll: names.map(name => ({ type: 'actuator', name, hit: true })) } })).walk;
  eq([hurt(5, ['Hip']), hurt(5, ['Hip', 'Foot Actuator']), hurt(2, ['Hip', 'Foot Actuator', 'Upper Leg Actuator'])], [4, 3, 1], 'each leg actuator −1, hip included, and never below 1');
}

console.log('Facing keys');
{
  const keys = {};
  game.keybindings = { register: (s, name, def) => { keys[name] = def; } };
  ui2.registerFacingKeys();
  const unit = mech(), other = new MockDocument({ type: 'character', system: {} });
  const doc = (a) => ({ ...token(a), isOwner: true, updated: 0, async update() { this.updated++; } });
  const tk = { actor: unit, document: doc(unit), isDragged: false };
  ok(keys.goLeft.precedence === CONST.KEYBINDING_PRECEDENCE.PRIORITY && keys.twistLeft.precedence === CONST.KEYBINDING_PRECEDENCE.PRIORITY, "ours run before Foundry's own");
  eq(['goLeft', 'goRight', 'twistLeft', 'twistRight'].map(k => keys[k].editable[0].key), ['KeyA', 'KeyD', 'KeyQ', 'KeyE'], 'A and D turn, Q and E twist the torso');
  canvas.tokens.controlled = [];
  ok(!keys.goLeft.onDown({}) && !keys.twistLeft.onDown({}), 'nothing selected: left to Foundry');
  canvas.tokens.controlled = [{ actor: other, document: doc(other) }];
  ok(!keys.goRight.onDown({}), 'a character selected: left to Foundry');
  canvas.tokens.controlled = [tk];
  ok(keys.goRight.onDown({}) === true, 'a unit selected: turns it, Foundry does nothing');
  await drain();
  eq(tk.document.updated, 1, 'one turn'); keys.goRight.onDown({ repeat: true }); await drain(); eq(tk.document.updated, 1, 'a key that is held turns it once');
  const truck = new MockDocument({ type: 'ground_vehicle', system: {} }); canvas.tokens.controlled = [{ actor: truck, document: doc(truck) }]; eq([keys.twistLeft.onDown({}), keys.goLeft.onDown({})], [false, true], "a vehicle turns with A; Q and E stay Foundry's, for a VTOL's elevation"); await drain();
  canvas.tokens.controlled = [tk]; tk.isDragged = true;
  ok(!keys.goRight.onDown({}), "while dragging: Foundry's waypoint elevation");
  canvas.tokens.controlled = [];
}

done('movement');
