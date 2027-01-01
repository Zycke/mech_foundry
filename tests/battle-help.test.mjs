/**
 * What helps players in a battle: heat of the turn, what is left to do, the command bar's actions, weapon ranges, terrain names, infantry's weapon lines.
 * Run: node tests/battle-help.test.mjs
 */
import { MockDocument, checks } from "./support/foundry-mock.mjs";
const { ok, eq, done } = checks();
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
CONFIG.statusEffects = [];
let order = 'low'; game.settings.get = (_s, k) => k === 'tokenFacingOffset' ? 0 : k === 'turnOrder' ? order : true;
const measurePath = (p) => ({ distance: Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y) / 10 });
globalThis.canvas = { scene: { grid: { units: 'm', size: 10, distance: 1 }, regions: [], tokens: [] }, grid: { size: 10, distance: 1, measurePath }, tokens: { controlled: [], placeables: [] } };
const C = await import('../module/helpers/tw-combat.mjs'), { currentTurnKey } = await import('../module/helpers/tw-turn.mjs'), L = await import('../module/helpers/tw-left.mjs'), O = await import('../module/apps/map-overlays.mjs'), B = await import('../module/apps/bar-actions.mjs'), I = await import('../module/helpers/tw-infantry.mjs'), F = await import('../module/helpers/tw-facing.mjs');
const laser = (id, location = 'ra', o = {}) => ({ id, name: 'Medium Laser', location, heat: 3, damage: 5, rangeS: 3, rangeM: 6, rangeL: 9, ...o });
const mech = (o = {}) => new MockDocument({ id: o.id ?? 'M', type: 'mech', name: 'Atlas', flags: {}, system: { movement: { walk: 4, run: 6, jump: 0 }, heat: { value: 5 }, heatSinks: { count: 10, type: 'double' }, systemHits: {}, critSlots: {}, conditions: {}, armor: {}, structure: {}, weapons: [laser('a'), laser('b', 'lt')], pilot: {}, ...o.system } });
const fight = (phaseName, ...actors) => { const c = { id: 'C', round: 1, turn: 0, started: true, hasUnits: true, phaseName, getFlag: () => undefined, combatants: actors.map((actor, i) => ({ id: `c${i}`, actor, initiative: 5 })) }; c.combatant = c.combatants[0]; game.combat = c; return c; };

console.log('Heat of the turn');
{
  const m = mech(); fight('Weapon Attack', m); const key = currentTurnKey();
  m.flags['mech-foundry'] = { moved: { key, meters: 120, turns: 0, backward: 0, terrain: 0, log: [], mode: 'ran' }, fired: { key, list: [{ id: 'a', heat: 3 }] } };
  const t = C.turnHeat(m); eq([t.move, t.weapons, t.sinks, t.made], [2, 3, 20, 5], 'running 2, a laser 3, ten double sinks');
  m.system.systemHits.engine = 1; eq(C.turnHeat(m).made, 10, 'and an engine hit 5');
}
console.log('Called shots');
{
  const m = mech(), still = mech({ id: 'S', system: { conditions: { shutdown: true } } }), moving = mech({ id: 'N' }); fight('Weapon Attack', m, still, moving);
  eq([!!C.aimsAt(m, still), C.aimsAt(m, moving), C.aimsAt(m, new MockDocument({ type: 'infantry', system: {} }))], [true, '', ''], 'at what can’t move; not at a moving ’Mech without a targeting computer, nor at infantry');
}
console.log('Nothing left to do');
{
  const m = mech(), c = fight('Movement', m), key = currentTurnKey(), moved = (meters) => ({ key, meters, turns: 0, backward: 0, terrain: 0, log: [], mode: 'ran', walk: 4 });
  eq(L.nothingLeft(m), '', 'it can move'); m.flags['mech-foundry'] = { moved: moved(180) }; eq(L.nothingLeft(m), 'no MP left', 'six hexes at 6 MP'); m.flags['mech-foundry'] = { moved: moved(120) }; eq(L.nothingLeft(m), '', 'four: not yet');
  c.phaseName = 'Weapon Attack'; m.flags['mech-foundry'] = { fired: { key: currentTurnKey(), list: [{ id: 'a', heat: 3 }] } }; eq(L.nothingLeft(m), '', 'one laser left'); m.flags['mech-foundry'].fired.list.push({ id: 'b', heat: 3 }); eq(L.nothingLeft(m), 'every weapon has fired', 'none left');
  eq(L.nothingLeft(mech({ system: { weapons: [] } })), 'no weapon it can fire', 'without any');
  c.phaseName = 'Physical Attack'; eq(L.nothingLeft(new MockDocument({ type: 'infantry', system: { troopers: { value: 20, max: 20 } } })), 'it makes no physical attacks', 'infantry'); m.flags['mech-foundry'] = { physical: { key: currentTurnKey(), list: ['kick'] } }; eq(L.nothingLeft(m), 'it has made its attack', 'a kick is all'); m.flags['mech-foundry'].physical.list = ['punchL']; eq(L.nothingLeft(m), '', 'one punch leaves the other arm');
  c.phaseName = 'Heat'; eq(L.nothingLeft(m), null, 'no such question in the Heat Phase');
}
console.log('Ranges on the map');
{
  const m = mech({ system: { weapons: [laser('a'), laser('b'), laser('p', 'lt', { name: 'PPC', rangeMin: 3, rangeS: 6, rangeM: 12, rangeL: 18 }), laser('x', 'ct', { destroyed: true })] } }), doc = { rotation: 0, flags: {} };
  const s = O.rangeShapes(m, doc); eq(s.map(x => [x.names.length, x.min, x.s, x.m, x.l, x.arc]), [[1, 3, 6, 12, 18, 'forward'], [2, 0, 3, 6, 9, 'rightArm']], 'two lasers in one arm once; the PPC with its minimum; what is destroyed not at all');
  eq(O.rangeShapes(m, doc, new Set(['a'])).length, 1, 'only the chosen one');
  eq([O.arcSpans('forward'), O.arcSpans('all'), O.arcSpans('rear')], [[{ from: 300, to: 420 }], [{ from: 0, to: 360 }], [{ from: 120, to: 240 }]], 'arcs as the rules have them'); ok(O.arcSpans('rightArm')[0].to - 360 === 120 && F.inArc('rightArm', 119), 'an arm reaches round the side');
  const p = new MockDocument({ type: 'infantry', name: 'P', system: { troopers: { value: 28, max: 28 }, weaponType: 'rifleBallistic', movement: {} } }); const q = O.rangeShapes(p, doc); eq([q.length, q[0]?.arc], [1, 'all'], 'infantry fires all round');
}
console.log('Terrain in words');
eq([O.terrainName({ terrain: 'heavyWoods', level: 2 }), O.terrainName({ terrain: 'water', depth: 1, level: 0 }), O.terrainName({ terrain: 'building', buildingClass: 'medium', cf: 40, damage: 15, height: 3, level: 0 }), O.terrainName({ terrain: 'clear', level: 0 }), O.terrainName({ terrain: 'clear', level: 3 })], ['Heavy woods, level 2', 'Water 1', 'Medium building, CF 25, 3 up', '', 'Level 3'], 'names');
console.log('The command bar’s other actions');
{
  const m = mech({ system: { conditions: { prone: true } } }); fight('Movement', m); m.testUserPermission = () => true; const keys = (a, t) => B.barActions(a, t).map(x => x.key);
  ok(keys(m).includes('stand') && keys(m).includes('end'), 'a prone ’Mech can stand up, and end its turn'); game.combat.combatants[0].initiative = null; ok(keys(m).includes('initiative'), 'or roll initiative');
  const out = mech({ id: 'Z' }); ok(B.barActions(out, { document: { parent: {} } }).some(a => a.key === 'join' && a.main), 'one outside can join');
  const suit = new MockDocument({ id: 'BA', type: 'battle_armor', name: 'Elemental', flags: {}, system: { troopers: [{ damage: 0 }, { damage: 0 }], weapons: [], movement: { ground: 1, jump: 3 }, manipulators: { left: 'vibroClaw', right: 'none' }, equipment: {} } }); fight('Weapon Attack', suit);
  const a = B.barActions(suit); ok(a.some(x => x.key === 'antimech' && x.phase === 'Weapon Attack') && a.some(x => x.key === 'ride'), 'battle armor: anti-’Mech attacks and rides'); ok(a.filter(x => x.key === 'vibro').every(x => x.phase === 'Physical Attack'), 'vibro-claws in the Physical Attack Phase');
  order = 'off'; ok(!B.barActions(suit).some(x => x.key === 'end'), 'no End turn when units don’t take turns'); order = 'low';
}
console.log('A platoon’s weapons');
{
  const names = I.infantryWeaponNames(), rifle = names.find(n => /^Auto-?Rifle/i.test(n)) ?? names[0], srm = names.find(n => /SRM/.test(n)), sys = { troopers: { value: 28, max: 28 }, arms: { primary: rifle, secondary: srm, perSquad: 2, squadSize: 7 } }, l = I.armsLines(sys), p = I.platoonProfile(sys);
  eq(l.map(x => [x.kind, x.per, x.count, x.leads]), [['Primary', 5, 20, false], ['Support', 2, 8, true]], 'two lines; with two a squad the support weapon’s range counts');
  ok(Math.abs(l[0].total + l[1].total - p.per * 28) < 0.1, 'and together they are the platoon’s one attack', [l, p.per * 28]); eq(I.armsLines({ arms: {} }), [], 'none for the generic tables');
}
done('battle help');
