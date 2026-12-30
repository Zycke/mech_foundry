/** Torso twists: the token turns, the legs stay. Run: node tests/torso-twist.test.mjs */
import { MockDocument, checks, warnings } from './support/foundry-mock.mjs';

const { eq, ok, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, autoMoveRolls: false };
game.settings.get = (_s, key) => settings[key] ?? true;
const measurePath = (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 });
globalThis.canvas = { scene: { grid: { units: 'm' }, regions: [], tokens: [] }, grid: { size: 10, distance: 1, measurePath }, tokens: { controlled: [], placeables: [] } };
CONFIG.statusEffects = [];
foundry.applications.api.DialogV2.wait = async () => 'stay';

const F = await import('../module/helpers/tw-facing.mjs');
const U = await import('../module/helpers/tw-facing-ui.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
const ph = await import('../module/helpers/tw-phase.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const { registerHeadingRule } = await import('../module/helpers/tw-heading.mjs');
mv.registerMovementTracking(); ph.registerPhaseEnforcement(); registerHeadingRule(); U.registerFacingDisplay();

const drain = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 1)); };
const mech = (more = {}) => new MockDocument({ name: 'Atlas', type: 'mech', isOwner: true, system: { tonnage: 100, movement: { walk: 3, jump: 0 }, heat: { value: 0 }, systemHits: {}, structure: {}, critSlots: {}, conditions: {}, pilot: {}, ...more } });
const combat = (phaseName, actor) => { game.combat = actor ? { id: 'C', round: 1, started: true, phaseName, combatants: [{ actor }], getFlag: () => undefined } : null; };
/** A token that changes the way Foundry's do: hooks before, hooks after. */
function token(actor, rotation = 0) {
  const doc = { id: `T${actor.id}`, name: actor.name, actor, isOwner: true, width: 1, height: 1, elevation: 0, x: 0, y: 0, rotation, flags: {}, _source: { x: 0, y: 0, rotation, flags: {} }, parent: canvas.scene };
  const run = async (changes, options, movement) => {
    if (!hooks.preUpdateToken.map(f => f(doc, changes, options, 'gm')).every(r => r !== false)) return false;
    if (movement && !hooks.preMoveToken.map(f => f(doc, movement, options)).every(r => r !== false)) { await drain(); return false; }
    for (const to of [doc._source, doc]) foundry.utils.mergeObject(to, structuredClone(changes));
    for (const f of hooks.updateToken) f(doc, changes, options, 'gm');
    if (movement) for (const f of hooks.moveToken) f(doc, movement, options, game.user);
    await drain();
    return true;
  };
  doc.update = (changes, options = {}) => run(structuredClone(changes), options);
  /** One hex (300 px) along a bearing, as a drag. */
  doc.go = (deg) => {
    const to = { x: Math.round(doc._source.x + 300 * Math.sin(deg * Math.PI / 180)), y: Math.round(doc._source.y - 300 * Math.cos(deg * Math.PI / 180)) };
    return run({ ...to }, {}, { origin: structuredClone(doc._source), passed: { waypoints: [{ action: 'walk', ...to }] }, pending: { waypoints: [] }, method: 'dragging' });
  };
  return doc;
}
const now = (d) => [d._source.rotation, F.tokenFacing(d), F.twistOf(d)]; // token rotation, legs, twist
const rec = (a) => { const m = mv.movedThisTurn(a); return [m.hexes, m.turns, m.mp]; };

console.log('Twisting');
{
  const a = mech(), d = token(a);
  combat('Movement', a);
  await U.setTorsoTwist(d, 1);
  eq(now(d), [60, 0, 1], 'the token turns 60° right with the torso, the legs stay');
  eq(rec(a), [0, 0, 0], 'at no cost');
  await U.setTorsoTwist(d, 2);
  eq(now(d), [60, 0, 1], '60° is as far as it goes');
  await U.twistSelected(-1, [{ actor: a, document: d }]);
  await U.twistSelected(-1, [{ actor: a, document: d }]);
  eq(now(d), [300, 0, -1], 'back and on to the left, still free');
  eq(rec(a), [0, 0, 0], 'however often');
  eq(await d.go(300), false, 'it can’t walk the way the torso looks');
  eq(await d.go(0), true, 'but it can the way the arrow points');
  eq([now(d), d._source.y], [[300, 0, -1], -300], 'and keeps its twist as it goes');
  await U.turnSelected(1, [{ actor: a, document: d }]);
  eq([now(d), rec(a)], [[0, 1, -1], [1, 1, 2]], 'turning takes legs and torso round together, for 1 MP');
  await U.setTorsoTwist(d, 1);
  a.getActiveTokens = () => [{ document: d }];
  await mv.undoTurns(a);
  await drain();
  eq([now(d), rec(a)], [[60, 0, 1], [1, 0, 1]], 'undoing the turn leaves the twist it has now');
  await d.update({ rotation: 0, flags: { 'mech-foundry': { twist: 0 } } }, { isUndo: true });
  eq(rec(a), [1, 0, 1], 'undoing a twist refunds nothing');
  await d.go(0); await d.go(0); await d.go(0); await d.go(0);
  eq(rec(a)[2], 5, 'with every MP spent');
  await U.setTorsoTwist(d, 1);
  eq(now(d), [60, 0, 1], 'it can still twist');
  await mv.resetMovement(a, { back: true });
  eq([now(d), d._source.y], [[60, 0, 1], 0], 'a movement reset puts the legs back where they were');
}

console.log('Who and when');
{
  const a = mech(), d = token(a), tank = new MockDocument({ name: 'Tank', type: 'ground_vehicle', system: {} });
  const gm = game.user;
  game.user = { id: 'gm', isGM: false }; warnings.length = 0;
  combat('Weapon Attack', a);
  await U.setTorsoTwist(d, 1);
  ok(F.twistOf(d) === 0 && /only twist its torso in the Movement Phase/.test(warnings[0]), 'players: not in the Weapon Attack Phase');
  combat('Movement', a);
  a.flags = { 'mech-foundry': { stuck: { why: 'mud' } } };
  await U.setTorsoTwist(d, 1);
  eq(F.twistOf(d), 1, 'a ’Mech stuck in the mud can');
  await d.update({ rotation: 120 });
  eq(now(d), [60, 0, 1], 'but not turn');
  game.user = gm;
  combat('Weapon Attack', a);
  await U.setTorsoTwist(d, 0);
  eq(now(d), [0, 0, 0], 'the GM can at any time');
  a.system.conditions = { prone: true };
  eq([await U.setTorsoTwist(d, 1), await U.setTorsoTwist(token(tank), 1)], [false, false], 'no prone ’Mech and no vehicle twists');
  a.system.conditions = {};
  combat(); await U.setTorsoTwist(d, -1);
  eq(now(d), [300, 0, -1], 'outside combat too');
  await F.straightenTorsos([d, d, null]);
  eq(now(d), [0, 0, 0], 'and it straightens');
  await U.setTorsoTwist(d, 1);
  a.getActiveTokens = () => [{ document: d }];
  hooks.updateActor.forEach(f => f(a, { system: { conditions: { prone: true } } }, {}, 'gm')); await drain();
  eq(now(d), [0, 0, 0], 'as it does in a fall');
  await U.setTorsoTwist(d, 1);
  hooks.deleteCombat.forEach(f => f({ combatants: [{ token: d }] })); await drain();
  eq(now(d), [0, 0, 0], 'and when the fight is over');
}

console.log('Arcs and hits');
{
  const a = mech(), d = token(a), at = (deg) => ({ x: 900 * Math.sin(deg * Math.PI / 180), y: -900 * Math.cos(deg * Math.PI / 180) });
  await U.setTorsoTwist(d, 1);
  const shot = (deg) => T.facingContext(a, { center: { x: 0, y: 0 }, document: d }, { center: at(deg), document: { rotation: 0 } }, a);
  const reaches = (location) => [0, 60, 90, 120, 150, 180, 240, 300].filter(deg => { const f = shot(deg); return F.arcCheck({ actor: a, weapon: { location }, from: f.from, facing: f.attackerFacing, twist: f.twist, to: f.to }).ok; });
  eq([reaches('CT'), reaches('HD'), reaches('RA')], [[0, 60, 90, 120], [0, 60, 90, 120], [0, 60, 90, 120, 150, 180]], 'twisted right, torso, head and arm weapons reach 60° further round');
  eq([reaches('LL'), reaches('CT (R)')], [[0, 60, 300], [240]], 'leg weapons stay with the legs, rear ones turn with the torso');
  const hit = (type) => F.physicalArcCheck({ type, from: { x: 0, y: 0 }, to: at(90), facing: 0, twist: 1 }).ok;
  eq([hit('punchL'), hit('club'), hit('kick'), hit('push')], [true, true, false, false], 'punches and clubs from the torso, kicks and pushes from the legs');
  const side = (deg) => T.facingContext(a, { center: at(deg), document: { rotation: 0 } }, { center: { x: 0, y: 0 }, document: d }, a).side;
  eq([side(180), side(120), side(60)], ['rear', 'right', 'front'], 'a twist never changes the side it is hit on');
  eq([F.arcSectors(a).map(s => s.kind), F.arcSectors(a)[0]], [['forward', 'side', 'side', 'rear'], { from: 300, to: 420, kind: 'forward' }], 'four arcs are drawn: forward, both sides, rear');
}
done('Torso twist');
