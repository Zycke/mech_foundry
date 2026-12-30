/**
 * Checks along a move, rolled as the token moves: falls in rubble and water, a move
 * the ground cuts short, skids and sideslips after a turn, the jump question, hull
 * down, and fires started by weapons. Run: node tests/move-rolls.test.mjs
 */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();

/* A hook registry and a metric gridless scene (10 px = 1 m, 30 m hexes = 300 px). */
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, autoDisplace: true, weaponFires: true };
game.settings.get = (scope, key) => settings[key] ?? true;
dice.length = 0;
const measurePath = (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 });
globalThis.canvas = { scene: { id: 's', grid: { size: 10, distance: 1, units: 'm' }, dimensions: { sceneRect: { x: -1e5, y: -1e5, width: 2e5, height: 2e5 } }, regions: [], tokens: [] }, grid: { size: 10, distance: 1, measurePath }, tokens: { controlled: [], placeables: [] } };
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
const L = (v, max = v) => ({ value: v, max });
const unit = (type, sys = {}) => {
  const base = templateData('Actor', type);
  if (type !== 'infantry') for (const k of Object.keys(base.armor ?? {})) base.armor[k] = L(40);
  if (type === 'mech') for (const k of Object.keys(base.structure)) base.structure[k] = L(20);
  return new MockDocument({ name: type, type, system: { ...base, tonnage: 50, ...(type === 'ground_vehicle' ? { structure: L(5), movementType: 'tracked', movement: { cruise: 4, flank: 6 } } : { movement: { walk: 5, jump: 0 } }), ...sys } });
};
const mech = (over = {}) => unit('mech', over);
const token = (actor, x = 0, y = 0, rotation = 90) => {
  const doc = new MockDocument({ documentName: 'Token', id: `T${actor.id}`, uuid: `Tok.${actor.id}`, name: actor.name, actor, width: 1, height: 1, elevation: 0, x, y, rotation, _source: { x, y, rotation }, parent: canvas.scene });
  const update = doc.update.bind(doc);
  doc.update = async (data, options = {}) => { await update(data); for (const k of ['x', 'y', 'rotation']) if (k in data) doc._source[k] = data[k]; return doc; };
  actor.getActiveTokens = () => [{ document: doc, actor, name: actor.name, get center() { return { x: doc.x + 5, y: doc.y + 5 }; } }];
  canvas.scene.tokens = [doc];
  return doc;
};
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

const HEX = 300;
let asked = [];
foundry.applications.api.DialogV2.wait = async (o) => { asked.push(o.window.title); return answer; };
let answer = 'ground';
const fresh = (phase) => { combat(phase); canvas.scene.regions = []; dice.length = 0; messages.length = 0; warnings.length = 0; asked = []; };
const at = (t) => Math.round(t.x / 3) / 100;
const HULL = await import('../module/helpers/tw-hulldown.mjs');
const F = await import('../module/helpers/tw-fire.mjs');
const TC = await import('../module/helpers/tw-combat.mjs');
const terrain = await import('../module/helpers/tw-terrain.mjs');

console.log('Falls along the way');
{
  fresh();
  canvas.scene.regions = [region('rubble', 400, 1e5)];
  const a = mech(), t = token(a);
  dice.push(9, 3, 1, 7, 7, 7, 7, 7, 7); // the first hex of rubble holds, the second doesn't
  await move(t, { x: 6 * HEX });
  eq([a.system.conditions.prone, at(t)], [true, 3], 'a failed roll drops it where it happens');
  eq(rec(a), [3, 0, 2, 5, 'walked'], 'and it pays only for the way it went');
  eq(psrs(a), [], 'nothing is left owing');
  await undo(t, { x: 6 * HEX, y: 0 }); await undo(t, { x: 0, y: 0 });
  eq(rec(a)[0], 0, 'undoing the move still refunds it');
}
{
  fresh();
  canvas.scene.regions = [region('swamp', 400, 1000), region('rubble', 1000, 1e5)];
  const v = unit('ground_vehicle'), t = token(v);
  dice.push(2);
  await move(t, { x: 5 * HEX });
  eq([at(t), rec(v), v.flags['mech-foundry'].stuck?.why], [2, [2, 0, 2, 4, 'walked'], 'swamp'], 'bogged down at 60 m: charged for 60 m');
  settings.autoMoveRolls = false;
  fresh();
  canvas.scene.regions = [region('deepSnow', 400, 1000), region('rubble', 1000, 1e5)];
  const b = mech(), u = token(b);
  dice.push(2);
  await move(u, { x: 5 * HEX });
  eq([at(u), psrs(b)], [2, []], 'with the setting off: no rolls owed for rubble it never reached');
  settings.autoMoveRolls = true;
}

console.log('Did it jump?');
{
  fresh();
  canvas.scene.regions = [region('deepSnow', 400, 1000)];
  const a = mech({ movement: { walk: 5, jump: 5 } }), t = token(a);
  answer = 'jumped';
  await move(t, { x: 5 * HEX });
  eq([asked.length, rec(a), at(t)], [1, [5, 0, 0, 5, 'jumped'], 5], 'asked once; a jump sails over the snow');
  const b = mech({ movement: { walk: 5, jump: 5 } }), u = token(b);
  answer = 'ground'; asked = []; dice.push(12, 12, 12);
  await move(u, { x: 3 * HEX }); await move(u, { x: 2 * HEX });
  eq([asked.length, mv.movedThisTurn(b).mode], [1, 'ran'], 'on foot, it isn’t asked again');
  const c = mech({ movement: { walk: 5, jump: 5 } }), w = token(c);
  canvas.scene.regions = [region('lightWoods', 0, 1e5)]; asked = [];
  await move(w, { x: 2 * HEX });
  eq(asked.length, 0, 'extra MP alone raises no question');
}

console.log('Skids');
{
  fresh();
  canvas.scene.regions = [region('paved', -1e5, 1e5)];
  const a = unit('ground_vehicle'), t = token(a, 0, 0, 90);
  await move(t, { x: 5 * HEX });
  await move(t, { rotation: 0 });
  dice.push(12);
  await move(t, { y: -3 * HEX });
  eq([rec(a)[4], a.flags['mech-foundry'].skid ?? null, Math.round(t.y / HEX)], ['ran', null, -3], 'a good roll holds the turn', messages.length);
  const b = unit('ground_vehicle'), u = token(b, 0, 0, 90);
  await move(u, { x: 5 * HEX });
  await move(u, { rotation: 0 });
  dice.length = 0; dice.push(2, ...Array(30).fill(4));
  await move(u, { y: -3 * HEX });
  eq([!!b.flags['mech-foundry'].skid, Math.round(u.y / HEX), at(u) > 6, rec(b)[0]], [true, 0, true, 5], 'a bad one slides it on the way it was going, from where it turned', JSON.stringify([u.x, u.y]));
  const c = mech(), w = token(c, 0, 0, 90);
  dice.length = 0; warnings.length = 0;
  await move(w, { x: 2 * HEX }); await move(w, { rotation: 0 }); await move(w, { y: -HEX });
  eq([mv.movedThisTurn(c).mode, warnings.length], ['walked', 0], 'walking, there is no check');
  canvas.scene.regions = [region('rough', -1e5, 1e5)];
  const h = unit('ground_vehicle', { movementType: 'hover' }), x = token(h, 0, 0, 90);
  dice.length = 0;
  await move(x, { x: 4 * HEX }); await move(x, { rotation: 0 });
  dice.push(12); const n = messages.length;
  await move(x, { y: -3 * HEX });
  ok(messages.length > n && !dice.length, 'a flanking hover vehicle checks for a sideslip anywhere');
}

console.log('Hull down');
{
  fresh();
  const a = mech(), t = token(a);
  await move(t, { x: 2 * HEX });
  await HULL.toggleHullDown(a);
  eq([a.system.conditions.hullDown, rec(a)[3]], [true, 4], 'costs 2 MP');
  await move(t, { x: 3 * HEX });
  eq([a.system.conditions.hullDown, rec(a)[3]], [false, 7], 'moving off costs 2 to get up and 1 to move');
  ok(/costs 2 MP/.test(HULL.hullDownBlock(a) || ''), 'not with 1 MP left', HULL.hullDownBlock(a));
  const v = unit('ground_vehicle'), u = token(v);
  ok(/fortified/.test(HULL.hullDownBlock(v) || ''), 'a vehicle needs a fortified position');
  canvas.scene.regions = [region('fortified', -100, 100)];
  eq(HULL.hullDownBlock(v), null, 'and may in one');
  await HULL.toggleHullDown(v); await move(u, { rotation: 0 });
  eq(v.system.conditions.hullDown, false, 'turning in place gives it up');
}

console.log('Fires');
{
  fresh('Weapon Attack');
  eq(['Medium Laser', 'Small Laser', 'Flamer', 'Plasma Rifle', 'Gauss Rifle', 'AC/10', 'ER PPC', 'Medium Pulse Laser'].map(name => F.fireTN({ name })), [7, null, 4, 0, null, 9, 7, 7], 'what each weapon needs');
  canvas.scene.regions = [region('heavyJungle', 0, 1e5)];
  const lit = [];
  canvas.scene.createEmbeddedDocuments = async (_t, d) => { lit.push(d[0].behaviors[0].system.terrain); return d; };
  const go = (name, rolls, o = {}, p = { x: 500, y: 0 }) => { dice.length = 0; dice.push(...rolls); return F.tryIgnite(canvas.scene, p, { name }, '', [], o); };
  ok(/doesn't catch.*7 vs 8/.test(await go('Medium Laser', [7])), 'jungle is one harder');
  ok(/catches fire/.test(await go('Medium Laser', [8])) && lit.length === 1, 'and burns on an 8');
  eq(await go('Medium Laser', [4], { accident: true }), '', 'a miss seldom does anything');
  ok(/missed shot sets/.test(await go('Medium Laser', [3, 10], { accident: true })), 'but on 3 or less it may');
  ok(/Nothing there/.test(await go('Medium Laser', [], {}, { x: -500, y: 0 })), 'open ground doesn’t burn');
  const weapon = { id: 'ml', name: 'Medium Laser', location: 'RT', damage: 5, heat: 3, rangeMin: 0, rangeS: 3, rangeM: 6, rangeL: 9 };
  const a = mech({ weapons: [weapon, { ...weapon, id: 'g', name: 'Gauss Rifle' }] }), t = token(a);
  let html = '';
  foundry.applications.api.DialogV2.wait = async (o) => {
    html = o.content;
    const f = {};
    for (const [, x] of o.content.matchAll(/<input([^>]*)>/g)) { const g = (k) => (new RegExp(`${k}="([^"]*)"`).exec(x) || [])[1]; f[g('name')] = { value: g('value') ?? '', checked: g('name') === 'w_ml' || /\bchecked\b/.test(x) }; }
    for (const [, name, b] of o.content.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) f[name] = { value: (/value="([^"]*)"[^>]*selected/.exec(b) ?? /value="([^"]*)"/.exec(b))?.[1] ?? '' };
    return o.buttons[0].callback({}, { form: { elements: f } });
  };
  dice.length = 0; dice.push(9, 9); lit.length = 0; void t;
  await TC.fireWeapons(a, [], { target: F.groundTarget(canvas.scene, { x: 900, y: 5 }, 'the ground') });
  eq([lit, dice.length], [['fire'], 0], 'fired at the ground from the fire dialog');
  ok(!/Gauss/.test(html) && /The ground \(immobile target\)/.test(html), 'offering only weapons that start fires, at −4');
}
done('move rolls');
