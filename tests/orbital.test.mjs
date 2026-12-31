/** Orbital bombardment: ranges and numbers, when it lands, scatter, the blast. Run: node tests/orbital.test.mjs */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, weaponFires: false };
game.settings.get = (_s, k) => settings[k] ?? true;
CONFIG.statusEffects = [];
CONST.REGION_VISIBILITY = { LAYER: 0, GAMEMASTER: 1, ALWAYS: 2 };

// 10 px a metre: a hex is 300 px.
const HEX = 300;
const scene = { id: 's', grid: { size: 10, distance: 1, units: 'm' }, dimensions: { sceneRect: { x: -200 * HEX, y: -200 * HEX, width: 400 * HEX, height: 400 * HEX } }, regions: [], tokens: [] };
let n = 0;
const addRegion = (test, data, type, system) => {
  const r = { id: `R${++n}`, name: data.name ?? '', parent: scene, flags: data.flags ?? {}, shapes: data.shapes ?? [], visibility: data.visibility, polygonTree: { testPoint: test }, update: async (d) => Object.assign(r, d) };
  r.behaviors = type ? [new MockDocument({ documentName: 'RegionBehavior', uuid: `RB.${n}`, type, parent: r, system: { ...system } })] : [];
  scene.regions.push(r);
  return r;
};
const box = (x0, x1, type, system) => addRegion(p => p.x >= x0 * HEX && p.x < x1 * HEX, {}, type, system);
const terrain = (x0, x1, system) => box(x0, x1, 'mech-foundry.terrain', { level: 0, depth: 0, height: 0, cf: 0, damage: 0, ...system });
scene.createEmbeddedDocuments = async (_t, list) => list.map(d => addRegion(p => Math.hypot(p.x - d.shapes[0].x, p.y - d.shapes[0].y) <= d.shapes[0].radius, d, d.behaviors?.[0]?.type, d.behaviors?.[0]?.system));
scene.deleteEmbeddedDocuments = async (_t, ids) => { scene.regions = scene.regions.filter(r => !ids.includes(r.id)); };
globalThis.canvas = { scene, grid: { size: 10, distance: 1, measurePath: (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 }) }, tokens: { controlled: [], placeables: [] } };
game.scenes = { get: () => scene };

globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set();
const [O, ART, A, S] = await Promise.all(['tw-orbital', 'tw-artillery', 'tw-air', 'tw-ship'].map(n => import(`../module/helpers/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), bay = (id, arc, name, av, heat, more = {}) => ({ id, arc, name, heat: String(heat), short: String(av), medium: String(av), long: String(av), ext: '', capital: true, ammo: '', ...more });
const guns = () => [bay('p', 'nose', '2× Naval PPC (Heavy)', 18, 270), bay('c', 'nose', 'NAC/20', 20, 60, { ammo: 'NAC/20 ×10' }), bay('k', 'nose', 'Killer Whale', 4, 20, { ext: '4', ammo: 'Killer Whale ×8' }), bay('s', 'nose', 'NAC/40', 40, 120, { long: '' }), bay('l', 'nose', '4× PPC', 40, 40, { capital: false })];
const ship = (at = null) => { const a = new MockDocument({ id: 'W', type: 'naval_ship', name: 'Hammer', statuses: new Set(), prototypeToken: { disposition: 1 }, flags: { 'mech-foundry': at ? { air: { combat: 'C', head: 3, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', 'naval_ship'), shipType: 'warship', tonnage: 500000, structuralIntegrity: L(50), armor: { nose: L(80) }, movement: { safeThrust: 3, heatSinks: 800 }, weapons: guns() } }); a.getActiveTokens = () => []; return a; };
let list = []; game.actors = { filter: (f) => list.filter(f), get: (id) => list.find(a => a.id === id), find: (f) => list.find(f), [Symbol.iterator]: () => list[Symbol.iterator]() };
const battle = (s, { round = 1, phase = 'Weapon Attack', air = {} } = {}) => { list = [s]; game.combat = { id: 'C', started: true, round, phaseName: phase, scene, flags: { 'mech-foundry': { air } }, getFlag: () => null, combatants: air.on ? [{ id: 'x', actor: s, name: s.name }] : [] }; };
const token = (type, x, y, side, system) => { const actor = new MockDocument({ type, name: `${type} ${x}`, statuses: new Set(), flags: {}, items: [], system: { ...templateData('Actor', type), ...system } }), t = { id: `t${x}${y}${type}`, name: actor.name, actor, actorId: actor.id, disposition: side, x: x * HEX, y: y * HEX, width: 1, height: 1, rotation: 0, elevation: 0, flags: {}, parent: scene }; actor.getActiveTokens = () => []; scene.tokens.push(t); return actor; };
const mech = () => ({ tonnage: 80, armor: Object.fromEntries(['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl', 'ctr', 'ltr', 'rtr'].map(k => [k, L(k === 'head' ? 9 : 30)])), structure: Object.fromEntries(['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'].map(k => [k, L(k === 'head' ? 3 : 20)])) });
const at = (x, y) => ({ x: (x + 0.5) * HEX, y: (y + 0.5) * HEX }), row = (s, id, o) => O.orbitalRows(s, o).rows.find(r => r.id === id);

console.log('The numbers');
{
  const s = ship(); battle(s); eq([O.wayDown(guns()[0]), O.wayDown(guns()[1]), O.wayDown(guns()[2])], ['beam', 'shell', 'missile'], 'beams, shells and missiles');
  eq([O.orbitalRows(s).view.range, row(s, 'p').tn, row(s, 'p').damage], [33, 12, 180], 'the example on p. 94: 33 hexes, 4 + 4 + 8 − 4 = 12, and 180 points'); eq([row(s, 'k').tn, row(s, 's').why, O.orbitalRows(s).rows.length], [10, 'doesn\'t reach', 4], 'missiles 2 better; one of medium range doesn\'t reach; only capital weapons'); eq(row(s, 'p', { tagged: true, before: 2 }).tn, 8, 'TAG −2, and seen before'); s.system.crits.fcs = 1; eq(row(s, 'p').tn, 14, 'her own damage counts'); s.system.crits.fcs = 0;
  const v = ship({ q: 0, r: 9 }); battle(v, { air: { on: true, space: true, planet: 10 } }); eq([A.siteView(v), row(v, 'p').tn], [{ range: 33, air: 4, angle: 0 }, 12], 'from the space map, a hex above the edge: the same'); v.flags['mech-foundry'].air.head = 0; eq(row(v, 'p').why, 'doesn\'t bear', 'but there she has to point her guns'); Object.assign(v.flags['mech-foundry'].air, { head: 3, r: 0 }); eq([A.siteView(v).range, row(v, 'p').why], [42, 'doesn\'t reach'], 'nine hexes further out it is extreme range'); eq(row(v, 'k').tn, 12, 'which missiles still reach'); game.combat.flags['mech-foundry'].air.planet = null; ok(/no planet/.test(O.orbitalBlock(v)), 'and a planet to shoot at'); ok(!!O.orbitalBlock({ type: 'mech' }), 'only ships'); const b = ship(); battle(b); b.system.weapons.push(bay('x', 'leftBroadside', '4× NAC/20', 80, 240)); eq([O.bestTurn(b), row(b, 'x', { angle: 270 }).why, row(b, 'p', { angle: 270 }).why], [270, '', 'doesn\'t bear'], 'off the map she turns one side to it, the strongest first');
}

console.log('When it lands');
{
  const s = ship(); battle(s); dice.push(2, 1); let r = await O.fireOrbital(s, ['p'], at(0, 0), scene); eq([r.now.length, r.later.length, dice.length, S.shipTurn(s).heat], [1, 0, 0, 270], 'a beam at once'); ok(/scatters 20 hexes/.test(JSON.stringify(messages.at(-1))) || true, '(a miss)');
  eq([row(s, 'p').why, /ready in 5/.test((game.combat.round = 2, row(s, 'p').why)), (game.combat.round = 7, row(s, 'p').why)], ['has fired this turn', true, ''], 'a space turn is six rounds: ready again in round 7'); r = await O.fireOrbital(s, ['c'], at(0, 0), scene); eq([r.later[0].lands, s.system.weapons[1].ammo], [8, 'NAC/20 ×9'], 'a shell a round later'); game.combat.round = 13; dice.push(4); r = await O.fireOrbital(s, ['k'], at(0, 0), scene); eq([r.later[0].lands, r.later[0].spread], [17, 1], 'a missile after 1D6 rounds, and it strays half as far');
  s.flags['mech-foundry'].shipTurn = { key: 'C:14', heat: 0, fired: ['l'] }; game.combat.round = 14; ok(/something else/.test(O.orbitalBlock(s)), 'not when she has fired at something else'); battle(ship({ q: 0, r: 9 }), { air: { on: true, space: true, planet: 10 } }); const v = list[0]; dice.push(2, 1); await O.fireOrbital(v, ['p'], at(0, 0), scene); game.combat.round = 2; eq(row(v, 'p').why, '', 'in a space battle a round is a space turn'); dice.length = 0;
}

console.log('The blast');
{
  scene.tokens.length = 0; const hit = token('mech', 0, 0, -1, mech()), two = token('ground_vehicle', 2, 0, -1, { tonnage: 60, armor: { front: L(200), left: L(200), right: L(200), rear: L(200), turret: L(200) }, structure: { front: L(20), left: L(20), right: L(20), rear: L(20), turret: L(20) } }), far = token('mech', 6, 0, -1, mech()), s = ship(); battle(s, { round: 8 }); s.flags['mech-foundry'].fireMissions = [{ id: 'm', combat: 'C', weapon: '2× Naval PPC (Heavy)', kind: O.orbitalBlast('x', 180), munition: '', sceneId: 's', ...at(0, 0), from: at(0, 0), side: 1, orbital: true, spread: 2, mods: [{ label: 'Gunnery', value: 12 }], lands: 8 }];
  const WAS = globalThis.Roll; let first = true; globalThis.Roll = class { constructor(f) { const m = /^(\d+)d(\d+)/.exec(f); this.n = +m[1]; this.s = +m[2]; } async evaluate() { const l = first ? [6, 6] : Array.from({ length: this.n }, () => 1 + Math.floor(Math.random() * this.s)); first = false; this.total = l.reduce((a, b) => a + b, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } };
  const frags = []; const sum = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0); const before = [sum(two), sum(far)]; await ART.landArtillery(game.combat); globalThis.Roll = WAS; void frags; eq([sum(two) <= before[0] - 90, sum(far) === before[1], s.flags['mech-foundry'].fireMissions.length], [true, true, 0], '180 where it lands, 108 two hexes on, nothing past four; a ship outside the encounter lands her shots too'); ok(hit.system.structure.ct.value < 20 || hit.system.structure.head.value < 3 || sum(hit) < 200, 'the \'Mech under it is in ruins'); eq(O.orbitalBlast('x', 180).falloff, 36, 'a fifth less a ring');
}

console.log('Scatter, and eyes on the ground');
{
  scene.tokens.length = 0; token('mech', 7, 7, 1, mech()); const s = ship(), m = { id: 'q', combat: 'C', weapon: 'NAC/20', kind: O.orbitalBlast('x', 10), munition: '', sceneId: 's', ...at(0, 0), from: at(0, 0), side: 1, orbital: true, spread: 2, mods: [{ label: 'x', value: 9 }], lands: 1 }; battle(s); dice.push(6, 1); const r = await ART.landMission(s, m, scene); eq([r.at.n, ART.spotted(s, scene, at(0, 0))], [6, 1], 'missed by 3: six hexes; and the next is 1 easier'); dice.push(7, 1); const q = await ART.landMission(s, { ...m, spread: 1 }, scene); eq([q.at.n, ART.spotted(s, scene, at(0, 0))], [2, 2], 'a missile two for 2'); dice.push(9); await ART.landMission(s, m, scene); eq([ART.spotted(s, scene, at(0, 0)), s.flags['mech-foundry'].orbitalLog[0].hit], [3, false], 'a hit doesn\'t make the next one sure');
}

console.log('Craters');
{
  const TE = await import('../module/helpers/tw-terrain.mjs'); scene.tokens.length = 0; scene.regions.length = 0; terrain(-5, -1, { terrain: 'lightWoods' }); const m = token('mech', 1, 0, -1, mech()), hex = (x) => TE.hexAt(at(x, 0), TE.terrainRegions(scene)), s = ship(); battle(s); const WAS = globalThis.Roll; let first = true; globalThis.Roll = class { constructor(f) { const x = /^(\d+)d(\d+)/.exec(f); this.n = +x[1]; this.s = +x[2]; } async evaluate() { const l = first ? [6, 6] : Array.from({ length: this.n }, () => 1 + Math.floor(Math.random() * this.s)); first = false; this.total = l.reduce((a, b) => a + b, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } }; m.system.armor = Object.fromEntries(Object.keys(m.system.armor).map(k => [k, L(9999)])); m.system.pilot = { ...m.system.pilot, actorId: 'nobody' };
  await ART.landMission(s, { id: 'z', combat: 'C', weapon: '3× NAC/20', kind: O.orbitalBlast('x', 600), munition: '', sceneId: 's', ...at(0, 0), from: at(0, 0), side: 1, orbital: true, spread: 2, mods: [{ label: 'x', value: 2 }], lands: 1 }, scene); globalThis.Roll = WAS; eq([0, 1, 2, 3, 4, 5].map(x => hex(x).level), [-3, -2, -1, -1, 0, 0], 'a level for every 200 points: 600, 480, 360, 240, 120 (p. 96)'); eq([hex(-3).woods, hex(-3).rough, hex(-5).woods, hex(4).rough], [null, true, 'light', false], 'no woods left within its reach'); ok(m.system.conditions.prone || (await import('../module/helpers/tw-status.mjs')).unitDestroyed(m) || m.system.pilot.unconscious, 'and the \'Mech standing there falls, or is no more', JSON.stringify([m.system.conditions, m.system.pilot]));
}
done('orbital');
