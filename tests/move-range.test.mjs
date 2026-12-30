/** The MP limit on moves, the drag label, and the step keys. Run: node tests/move-range.test.mjs */
import { MockDocument, checks, warnings } from './support/foundry-mock.mjs';
const { eq, ok, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f), callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, autoMoveRolls: false };
game.settings.get = (_s, key) => settings[key] ?? true;
const measurePath = (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 });
globalThis.canvas = { scene: { grid: { units: 'm', size: 10, distance: 1 }, regions: [], tokens: [] }, grid: { size: 10, distance: 1, measurePath }, tokens: { controlled: [], placeables: [] } };
CONST.KEYBINDING_PRECEDENCE = { PRIORITY: 0, NORMAL: 1, DEFERRED: 2 }; CONFIG.statusEffects = [];
const asked = []; let answer = 'stay';
foundry.applications.api.DialogV2.wait = async (o) => { asked.push(o.buttons.map(b => b.action)); return answer; };
const mv = await import('../module/helpers/tw-movement.mjs'), H = await import('../module/helpers/tw-heading.mjs'), ph = await import('../module/helpers/tw-phase.mjs');
const Rg = await import('../module/helpers/tw-range.mjs'), Ru = await import('../module/helpers/tw-ruler.mjs'), ui2 = await import('../module/helpers/tw-facing-ui.mjs');
mv.registerMovementTracking(); ph.registerPhaseEnforcement(); H.registerHeadingRule();
const drain = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 1)); };
const combat = (phaseName = 'Movement') => { game.combat = { id: `C${Math.random()}`, round: 1, started: true, phaseName, combatants: [], getFlag: () => undefined }; };
const unit = (type = 'mech', movement = {}, more = {}) => new MockDocument({ name: 'Unit', type, system: { tonnage: 50, movement: { walk: 4, cruise: 4, ground: 1, jump: 0, ...movement }, heat: { value: 0 }, systemHits: {}, structure: {}, critSlots: {}, conditions: {}, pilot: {}, ...more } });
async function go(doc, points, { method = 'dragging', autoRotate: _a, showRuler: _s, constrainOptions: _c, ...options } = {}) {
  const list = [points].flat(), changes = { ...list.at(-1) };
  if (!hooks.preUpdateToken.map(f => f(doc, changes, options, 'gm')).every(r => r !== false)) return false;
  const m = { origin: { ...doc._source }, passed: { waypoints: list.map(p => ({ action: 'walk', ...p })) }, pending: { waypoints: [] }, method };
  if (!hooks.preMoveToken.map(f => f(doc, m, options)).every(r => r !== false)) { await drain(); return false; }
  Object.assign(doc._source, changes); Object.assign(doc, changes);
  for (const f of hooks.moveToken) f(doc, m, options, game.user);
  await drain(); return true;
}
const token = (actor, rotation = 0) => {
  const doc = { id: `T${actor.id}`, name: actor.name, actor, isOwner: true, width: 1, height: 1, elevation: 0, x: 0, y: 0, rotation, _source: { x: 0, y: 0, rotation }, parent: canvas.scene };
  doc.update = async (d) => { Object.assign(doc, d); Object.assign(doc._source, d); };
  doc.move = (w, o) => go(doc, w, o);
  return doc;
};
const north = (hexes) => ({ x: 0, y: -300 * hexes }), at = (d) => [d.x, d.y];
const region = (terrain, y0, y1, sys = {}) => ({ name: terrain, polygonTree: { testPoint: p => p.y >= y0 && p.y <= y1 }, behaviors: [{ type: 'mech-foundry.terrain', uuid: `R.${terrain}`, system: { terrain, ...sys } }] });
const centred = (doc, ...pts) => [{ x: 0, y: 0 }, ...pts].map(p => ({ x: p.x + 5, y: p.y + 5 }));

console.log('How far');
{
  combat();
  const a = unit(), t = token(a); // Walk 4, Run 6
  eq([await go(t, north(6)), at(t)], [true, [0, -1800]], 'six hexes at a run');
  asked.length = 0;
  eq([await go(t, north(7)), at(t), asked], [false, [0, -1800], [['stay', 'place']]], 'not a seventh: nothing is left to go on');
  const b = unit(), u = token(b); asked.length = 0; answer = 'reach';
  await go(u, north(9)); await drain();
  eq([asked[0], mv.movedThisTurn(b).hexes, Math.abs(u.y + 1800) < 45], [['stay', 'reach', 'place'], 6, true], 'dragged too far, it can go as far as it gets', );
  game.user.isGM = false; answer = 'stay'; asked.length = 0;
  const c = unit(), v = token(c);
  eq([await go(v, north(9)), at(v), asked], [false, [0, 0], [['stay', 'reach']]], 'a player is stopped too, and offered the same');
  game.user.isGM = true;
  const j = unit('mech', { jump: 8 }), tj = token(j); asked.length = 0; answer = 'jump';
  await go(tj, north(8)); await drain();
  eq([asked[0].includes('jump'), at(tj), mv.movedThisTurn(j).mode], [true, [0, -2400], 'jumped'], 'or to jump, when its jets reach');
  answer = 'stay'; asked.length = 0;
  await go(token(unit('mech', { jump: 5 })), north(8));
  ok(!asked[0].includes('jump'), 'and not when they don’t');
  const w = unit(), tw = token(w, 180); await mv.setMovement(w, { mode: 'walked' });
  eq([await go(tw, { x: 0, y: 1500 }), await go(tw, { x: 0, y: 1200 })], [false, true], 'declared as walking, it keeps to Walking MP');
  eq([await go(token(unit(), 180), north(5)), await go(token(unit(), 180), north(4))], [false, true], 'no running backward');
  eq([await go(token(unit('ground_vehicle')), north(7)), await go(token(unit('ground_vehicle')), north(6))], [false, true], 'vehicles');
  eq([await go(token(unit('infantry')), north(2)), await go(token(unit('infantry')), { x: 300, y: 0 }), await go(token(unit('battle_armor', { jump: 3 })), { x: 900, y: 0 })], [false, true, true], 'infantry by its ground MP, battle armor by its jump');
  game.combat = null;
  ok(await go(token(unit()), north(30)), 'out of combat nothing is counted');
  combat('Weapon Attack');
  ok(await go(token(unit()), north(30)), 'nor when the GM moves it in another phase');
  settings.noSidewaysMoves = false; combat();
  ok(await go(token(unit()), north(30)), 'nor with the setting off');
  delete settings.noSidewaysMoves;
}

console.log('Terrain in the count, and what the label says');
{
  combat();
  canvas.scene.regions = [region('heavyWoods', -1300, -500), region('clear', -5000, -1400, { level: 1 })];
  const a = unit(), t = token(a), p = Rg.movePreview(a, centred(t, north(4)), { facing: 0 });
  eq([p.mp, p.limit, p.over, p.parts], [10, 6, true, [{ label: '4 hexes', mp: 4 }, { label: 'heavy woods', mp: 6 }]], 'three hexes of heavy woods cost six more');
  eq(await go(t, north(4)), false, 'so four hexes are too many');
  await go(t, north(2));
  eq([mv.movedThisTurn(a).mp, Rg.movePreview(unit(), centred(t, north(2)), { facing: 0 }).mp], [4, 4], 'the count before a move is what it is charged');
  const l = Ru.moveLabel(t, [{ x: 5, y: -595 }, { x: 5, y: -895 }]);
  eq([l.mode, l.lines], ['over', ['7 / 6 MP · 1 too many', '1 hex · heavy woods +2', 'Used before: 4 (2 hexes, terrain 2)']], 'the label: total, this move, what went before');
  canvas.scene.regions = [];
  const lab = (n, type = 'mech', rot = 0, mvmt = {}) => Ru.moveLabel(token(unit(type, mvmt), rot), centred(null, north(n)));
  eq([lab(3).mode, lab(3).lines[0], lab(5).mode, lab(5).lines[0], lab(7).mode, lab(5, 'ground_vehicle').lines[0]], ['walk', '3 / 6 MP · Walk', 'run', '5 / 6 MP · Run', 'over', '5 / 6 MP · Flank'], 'green for walking, amber for running, red beyond');
  eq([lab(2, 'mech', 90).mode, lab(2, 'mech', 90).lines[0]], ['over', "Can't go sideways: turn first"], 'red sideways as well');
  eq(lab(7, 'mech', 0, { jump: 7 }).lines.at(-1), 'A jump would reach (7 MP)', 'and a hint when a jump would do');
  eq(Ru.moveLabel(token(unit('character')), centred(null, north(2))), null, 'people have none');
  const slow = unit('mech', { walk: 1 }); canvas.scene.regions = [region('heavyWoods', -5000, 5000)]; combat();
  ok(await go(token(slow), north(1)), 'one hex is always possible, however dear');
  canvas.scene.regions = [];
}

console.log('W A S D');
{
  const keys = {}; game.keybindings = { register: (_s, n, o) => { keys[n] = o; } };
  ui2.registerFacingKeys();
  eq(['stepForward', 'stepBack', 'stepLeft', 'stepRight'].map(k => keys[k].editable[0].key), ['KeyW', 'KeyS', 'KeyA', 'KeyD'], 'the keys');
  combat(); warnings.length = 0;
  const press = async (t, ...names) => { canvas.tokens.controlled = [{ document: t, actor: t.actor }]; let r; for (const n of names) { r = keys[n].onDown(); await drain(); } return r; };
  const t = token(unit(), 60);
  await press(t, 'stepForward');
  eq(at(t), [260, -150], 'W goes the way it faces');
  await press(t, 'stepBack');
  eq(at(t), [0, 0], 'S straight back');
  eq([await press(t, 'stepLeft', 'stepRight', 'stepLeft'), at(t), warnings.length], [true, [0, 0], 1], 'A and D do nothing for a ’Mech, with one hint, and Foundry doesn’t get the key either');
  const j = unit('mech', { jump: 5 }), tj = token(j, 60); await mv.setMovement(j, { mode: 'jumped' });
  await press(tj, 'stepRight');
  eq(at(tj), [150, 260], 'jumping, D goes to its right');
  const i = token(unit('infantry', { ground: 3 }), 0); await press(i, 'stepLeft');
  eq(at(i), [-300, 0], 'infantry can sidestep');
  const far = token(unit(), 0); await press(far, ...Array(9).fill('stepForward'));
  eq(at(far), [0, -1800], 'held down, it stops at its last MP');
  canvas.tokens.controlled = [{ document: { isOwner: true }, actor: { type: 'character' } }];
  eq(keys.stepForward.onDown(), false, 'people keep Foundry’s own keys');
}

console.log('Turning');
{
  game.user.isGM = false; combat(); warnings.length = 0;
  let confirms = 0; foundry.applications.api.DialogV2.confirm = async () => { confirms++; return true; };
  const wire = (t) => {
    t.update = async (d, options = {}) => {
      const c = { ...d };
      for (const f of hooks.preUpdateToken) if (f(t, c, options, 'gm') === false) return;
      Object.assign(t._source, c); Object.assign(t, c);
      if ('rotation' in c) for (const f of hooks.updateToken) f(t, c, options, 'gm');
      await drain();
    };
    canvas.scene.tokens = { get: (id) => id === t.id ? t : null };
    return t;
  };
  const a = unit(), t = wire(token(a)); // Run 6
  await go(t, north(4));
  for (const r of [60, 120, 180, 240]) await t.update({ rotation: r });
  eq([t.rotation, mv.movedThisTurn(a).mp, warnings.length], [120, 6, 2], 'four hexes and two turns: no MP for a third');
  eq(mv.lastTurns(a).length, 2, 'the turns since it moved');
  await mv.undoTurns(a);
  eq([t.rotation, mv.movedThisTurn(a).mp, at(t)], [0, 4, [0, -1200]], 'undone: back to how it faced, two MP back, still where it is');
  eq(await mv.undoTurns(a), false, 'and then there is nothing more to undo');
  const w = unit(), tw = wire(token(w)); await mv.setMovement(w, { mode: 'walked' });
  await go(tw, north(4)); await tw.update({ rotation: 60 });
  eq(tw.rotation, 0, 'declared as walking, it has only its Walking MP');
  const j = unit('mech', { jump: 5 }), tj = wire(token(j)); await mv.setMovement(j, { mode: 'jumped' });
  await go(tj, north(5)); await tj.update({ rotation: 180 });
  eq(tj.rotation, 180, 'a jump turns for free');
  const i = unit('infantry'), ti = wire(token(i)); await go(ti, north(1)); await ti.update({ rotation: 180 });
  eq(ti.rotation, 180, 'and so do infantry');
  game.user.isGM = true;
  const g = unit(), tg = wire(token(g)); await go(tg, north(6)); await tg.update({ rotation: 60 }); await drain();
  eq([confirms, tg.rotation, mv.movedThisTurn(g).mp], [1, 60, 6], 'the GM is asked, and it costs nothing');
  await mv.setMovement(g, { turns: 3 });
  eq([mv.movedThisTurn(g).turns, mv.movedThisTurn(g).mp], [3, 9], 'the GM can set the turns');
  answer = 'back'; await mv.askResetMovement(g); await drain();
  eq([at(tg), tg.rotation, mv.movedThisTurn(g).mp, mv.movedThisTurn(g).mode], [[0, 0], 0, 0, 'stationary'], 'or give everything back and put it where it started');
  answer = 'stay';
}
done('movement range');
