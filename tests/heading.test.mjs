/** Units keep their facing as they move, and go forward or backward only. Run: node tests/heading.test.mjs */
import { MockDocument, checks, warnings } from './support/foundry-mock.mjs';

const { eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, autoMoveRolls: false };
game.settings.get = (_s, key) => settings[key] ?? true;
const measurePath = (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 });
globalThis.canvas = { scene: { grid: { units: 'm' }, regions: [], tokens: [] }, grid: { size: 10, distance: 1, measurePath }, tokens: { controlled: [], placeables: [] } };
CONFIG.statusEffects = [];
const asked = []; let answer = 'stay';
foundry.applications.api.DialogV2.wait = async (o) => { asked.push(o.buttons.map(b => b.action)); return answer; };

const mv = await import('../module/helpers/tw-movement.mjs');
const H = await import('../module/helpers/tw-heading.mjs');
const ph = await import('../module/helpers/tw-phase.mjs');
mv.registerMovementTracking(); ph.registerPhaseEnforcement(); H.registerHeadingRule();

const drain = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 1)); };
const combat = (phaseName = 'Movement') => { game.combat = { id: 'C', round: 1, started: true, phaseName, combatants: [], getFlag: () => undefined }; };
const unit = (type = 'mech', movement = {}, more = {}) => new MockDocument({ name: 'Unit', type, system: { tonnage: 50, movement: { walk: 5, cruise: 5, ground: 5, jump: 0, ...movement }, heat: { value: 0 }, systemHits: {}, structure: {}, critSlots: {}, conditions: {}, pilot: {}, ...more } });
let last;
/** A move as Foundry makes it: everything in it is read-only but autoRotate and showRuler. */
async function go(doc, points, { method = 'dragging', pending = [], action = 'walk', ...options } = {}) {
  const wp = (l) => Object.freeze(l.map(p => Object.freeze({ action, ...p }))), changes = { ...points.at(-1), rotation: 77 };
  if (!(hooks.preUpdateToken.map(f => f(doc, changes, options, 'gm')).every(r => r !== false))) return false;
  const m = last = { origin: Object.freeze({ ...doc._source }), passed: Object.freeze({ waypoints: wp(points) }), pending: Object.freeze({ waypoints: wp(pending) }), method, autoRotate: true, showRuler: true };
  for (const k of ['origin', 'passed', 'pending', 'method']) Object.defineProperty(m, k, { writable: false });
  if (!(hooks.preMoveToken.map(f => f(doc, m, options)).every(r => r !== false))) { await drain(); return false; }
  Object.assign(doc._source, changes); Object.assign(doc, changes);
  for (const f of hooks.moveToken) f(doc, m, options, game.user);
  await drain();
  return true;
}
const token = (actor, rotation = 0) => {
  const doc = { id: `T${actor.id}`, name: actor.name, actor, width: 1, height: 1, elevation: 0, x: 0, y: 0, rotation, _source: { x: 0, y: 0, rotation }, parent: canvas.scene, updates: [] };
  doc.update = async (d, o) => { doc.updates.push(o); Object.assign(doc, d); Object.assign(doc._source, d); };
  doc.move = (w, o) => go(doc, w, o);
  return doc;
};
/** A point 600 px off, on a bearing. */
const off = (deg, r = 600) => ({ x: Math.round(r * Math.sin(deg * Math.PI / 180)), y: Math.round(-r * Math.cos(deg * Math.PI / 180)) });
const at = (d) => [d.x, d.y];

console.log('Keeping the facing');
for (const [type, phase] of [['mech', null], ['mech', 'Movement'], ['ground_vehicle', null], ['infantry', null], ['aerospace_fighter', null]]) {
  if (phase) combat(phase); else game.combat = null;
  const t = token(unit(type), 60);
  eq([await go(t, [off(75)]), t.rotation, last.autoRotate], [true, 60, false], `${type}${phase ? ' in combat' : ''}: moves without swinging round`);
}
{
  const t = token(unit('character'));
  await go(t, [off(90)]);
  eq(last.autoRotate, true, 'a person’s token is left to Foundry');
  const m = token(unit());
  await go(m, [off(90)], { method: 'api', mfSystem: true, mfDisplaced: true });
  eq([m.rotation, last.autoRotate, at(m)], [0, false, at(off(90))], 'pushed sideways, a unit goes, facing as it did');
}

console.log('Forward and backward only');
for (const combatOn of [false, true]) {
  if (combatOn) combat(); else game.combat = null;
  const can = async (rot, deg, type) => go(token(unit(type), rot), [off(deg)]);
  const w = combatOn ? 'in combat' : 'out of combat';
  eq([await can(0, 0), await can(0, 29), await can(0, 330), await can(0, 180), await can(0, 205)], [true, true, true, true, true], `ahead and behind, within 30° (${w})`);
  eq([await can(0, 90), await can(0, 270), await can(0, 45), await can(0, 140)], [false, false, false, false], `not sideways or slantwise (${w})`);
  eq([await can(120, 120), await can(120, 300), await can(120, 0)], [true, true, false], `whichever way it faces (${w})`);
  eq([await can(0, 90, 'ground_vehicle'), await can(0, 90, 'protomech'), await can(0, 90, 'infantry'), await can(0, 90, 'battle_armor'), await can(0, 90, 'aerospace_fighter')], [false, false, true, true, true], `vehicles and ProtoMechs too, infantry and fighters not (${w})`);
}
{
  game.combat = null;
  let t = token(unit());
  eq([await go(t, [off(0), { x: 600, y: -600 }]), at(t)], [false, [0, 0]], 'one sideways leg stops the whole move');
  eq(await go(t, [off(0)], { pending: [{ x: 600, y: -600 }] }), false, 'also one still to come');
  eq(await go(t, [off(0), { x: 2, y: -600 }]), true, 'a pixel or two is nothing');
  t = token(unit());
  eq([await go(t, [off(90)], { method: 'undo', isUndo: true }), await go(t, [off(270)], { action: 'displace' })], [true, true], 'an undo and Foundry’s displace go through');
  settings.noSidewaysMoves = false;
  eq(await go(token(unit()), [off(90)]), true, 'nor with the setting off');
  delete settings.noSidewaysMoves;
  warnings.length = 0; asked.length = 0;
  t = token(unit());
  for (let i = 0; i < 5; i++) await go(t, [off(90)], { method: 'keyboard' });
  eq([at(t), warnings.length, asked.length], [[0, 0], 1, 0], 'held keys are refused with a single word');
}

console.log('What can be done instead');
{
  game.combat = null; asked.length = 0; answer = 'place';
  const t = token(unit());
  await go(t, [off(90)]);
  eq([asked, at(t), t.rotation, t.updates[0]?.mfSystem], [[['stay', 'place']], at(off(90)), 0, true], 'the GM can put it there');
  answer = 'stay'; asked.length = 0;
  const [a, b] = [token(unit()), token(unit())];
  await Promise.all([go(a, [off(90)]), go(b, [off(90)])]);
  eq([asked.length, at(a), at(b)], [1, [0, 0], [0, 0]], 'two dragged together are asked about once');

  combat(); answer = 'jump'; asked.length = 0;
  const j = unit('mech', { walk: 5, jump: 5 }), tj = token(j);
  await go(tj, [off(90)]);
  await drain();
  const m = mv.movedThisTurn(j);
  eq([asked[0], at(tj), tj.rotation, m.mode, m.hexes], [['stay', 'jump', 'place'], at(off(90)), 0, 'jumped', 2], 'one with jets can jump there, and is charged for it');
  eq(await go(tj, [{ x: 600, y: 300 }]), true, 'and having jumped goes on as it likes');

  game.user.isGM = false; asked.length = 0; warnings.length = 0;
  const p = token(unit());
  await go(p, [off(90)]);
  eq([at(p), asked.length, warnings.length], [[0, 0], 0, 1], 'a player is told, not asked');
  const pj = token(unit('mech', { walk: 5, jump: 5 }));
  answer = 'stay';
  await go(pj, [off(0, 300)]); await go(pj, [{ x: 600, y: -300 }]);
  eq([asked.length, at(pj)], [0, [0, -300]], 'no jump once it has walked');
  game.user.isGM = true;

  combat('Physical Attack');
  const s = unit(); s.flags = { 'mech-foundry': { mayMove: { key: s && mv.moveRecord(s).key } } };
  eq(await go(token(s), [off(90)]), true, 'a pushed unit is moved whichever way it was pushed');
}

console.log('Backing up, prone, standing up');
{
  const hill = (terrain, y0, y1, sys) => ({ name: terrain, polygonTree: { testPoint: p => p.y >= y0 && p.y <= y1 }, behaviors: [{ type: 'mech-foundry.terrain', uuid: `R.${terrain}`, system: { terrain, ...sys } }] });
  canvas.scene.regions = [hill('clear', 400, 4000, { level: 1 }), hill('water', -4000, -400, { depth: 1 }), hill('rough', 100, 390, {})];
  for (const on of [false, true]) {
    if (on) combat(); else game.combat = null;
    answer = 'stay';
    const w = on ? 'in combat' : 'out of combat', t = (rot, type) => token(unit(type), rot);
    eq([await go(t(0), [off(180, 900)]), await go(t(180), [off(180, 900)]), await go(t(0), [off(180, 300)])], [true, true, true], `up a hill forward, and one level backward (${w})`);
    const steep = canvas.scene.regions[0].behaviors[0].system; steep.level = 2;
    eq([await go(t(0), [off(180, 900)]), await go(t(180), [off(180, 900)])], [false, true], `but two only forward (${w})`);
    steep.level = 1;
    const lame = t(0); lame.actor.system.critSlots = { ll: [{ type: 'actuator', name: 'Hip', hit: true }] };
    eq(await go(lame, [off(180, 900)]), false, `and none backward with a damaged hip (${w})`);
    eq([await go(t(180), [off(0, 600)]), await go(t(180, 'ground_vehicle'), [off(0, 600)]), await go(t(0), [off(0, 600)])], [true, true, true], `backward into shallow water too (${w})`);
  }
  combat();
  const j = unit('mech', { jump: 5 }); j.flags = {}; await mv.setMovement(j, { mode: 'jumped' });
  eq(await go(token(j), [off(180, 900)]), true, 'a jump may');
  canvas.scene.regions = [];

  game.combat = null; asked.length = 0; answer = 'place';
  const down = token(unit('mech', { walk: 5, jump: 5 }, { conditions: { prone: true } }));
  await go(down, [off(0)]);
  eq([asked, at(down)], [[['stay', 'place']], at(off(0))], 'a prone one goes nowhere by itself; the GM may place it');
  combat(); asked.length = 0; answer = 'stay';
  await go(down, [off(90)]);
  eq(asked, [['stay', 'place']], 'nor can it jump');

  const turn = async (doc, rotation) => { const o = {}, c = { rotation }; for (const f of hooks.preUpdateToken) f(doc, c, o, 'gm'); Object.assign(doc._source, c); Object.assign(doc, c); for (const f of hooks.updateToken) f(doc, c, o, 'gm'); await drain(); };
  const u = unit(), tu = token(u), turns = () => mv.movedThisTurn(u).turns;
  await turn(tu, 60);
  eq(turns(), 1, 'a turn costs 1 MP');
  u.system.conditions = { prone: true };
  const was = globalThis.Roll;
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 12; this.dice = [{ results: [{ result: 6 }, { result: 6 }] }]; this.terms = []; return this; } };
  await (await import('../module/helpers/tw-falls.mjs')).standUp(u);
  globalThis.Roll = was;
  eq(u.system.conditions.prone, false, 'it stands up');
  await turn(tu, 120); await turn(tu, 180);
  eq([turns(), tu.rotation], [1, 180], 'having just stood up it turns for free');
  await go(tu, [off(180, 300)]);
  await turn(tu, 240);
  eq(turns(), 2, 'until it has moved on');
}
done('heading');
