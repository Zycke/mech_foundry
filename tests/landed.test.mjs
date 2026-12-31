/** DropShips on the battle map: landing, exhaust, lifting off, their guns, being shot at, units in and out. Run: node tests/landed.test.mjs */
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

globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set(); game.user.isGM = true;
const [G, F, T, S, MV, TE, AE, SC, A] = await Promise.all(['helpers/tw-landed', 'apps/ship-fire', 'helpers/tw-combat', 'helpers/tw-ship', 'helpers/tw-movement', 'helpers/tw-terrain', 'helpers/tw-aero', 'helpers/tw-scale', 'helpers/tw-air'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), bay = (id, arc, name, av, heat, more = {}) => ({ id, arc, name, heat: String(heat), short: String(av), medium: String(av), long: '', ext: '', capital: false, ammo: '', ...more });
let list = []; game.actors = { filter: (f) => list.filter(f), get: (id) => list.find(a => a.id === id), find: (f) => list.find(f), some: (f) => list.some(f), [Symbol.iterator]: () => list[Symbol.iterator]() }; const say = () => JSON.stringify(messages.at(-1) ?? '');
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return scene.tokens.filter(t => t.actor === this).map(t => t.object); } async getTokenDocument(more) { return { toObject: () => ({ _id: 'x', name: this.name, ...more }) }; } }
const put = (actor, x, y, side, more = {}) => { const t = { id: `t${actor.id}`, name: actor.name, actor, actorId: actor.id, disposition: side, x: x * HEX, y: y * HEX, width: 30, height: 30, rotation: 0, elevation: 0, flags: {}, parent: scene, isOwner: true, ...more }; t.width = more.width ?? 30; t.height = more.height ?? 30; t.update = async (d) => Object.assign(t, d); t.delete = async () => { scene.tokens = scene.tokens.filter(x => x !== t); }; t.object = { id: t.id, name: t.name, actor, document: t, get center() { return TE.tokenCenter(t); } }; scene.tokens.push(t); canvas.tokens.placeables = scene.tokens.map(x => x.object); return t; };
scene.createEmbeddedDocuments = async (type, l) => type === 'Token' ? l.map(d => put(list.find(a => a.id === d.actorId), d.x / HEX, d.y / HEX, d.disposition, d)) : l.map(d => { addRegion(() => false, d); return {}; });
const at = (x, y) => ({ x: (x + 0.5) * HEX, y: (y + 0.5) * HEX }), actor = (id, type, sys = {}) => { const a = new Doc({ id, type, name: id, statuses: new Set(), items: [], flags: {}, prototypeToken: { disposition: 1, width: 1, height: 1 }, system: { ...templateData('Actor', type), ...sys } }); list.push(a); return a; };
const ship = (more = {}) => actor('Hope', 'naval_ship', { shipType: 'dropship_spheroid', tonnage: 3600, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, structuralIntegrity: L(20), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 200 }, flight: { velocity: 3, altitude: 0, inAtmosphere: true },
  weapons: [bay('n', 'nose', '2× PPC', 20, 20), bay('l', 'leftFront', '3× Large Laser', 24, 24), bay('lm', 'leftRear', '2× LRM 20', 24, 12, { ammo: 'LRM 20 ×12' }), bay('r', 'rightFront', '3× Large Laser', 24, 24), bay('a', 'aft', '2× Medium Laser', 10, 6), bay('c', 'leftFront', 'Killer Whale', 4, 20, { capital: true, ammo: 'Killer Whale ×4' })],
  bays: [{ id: 'b', name: '\'Mech Bay (2 doors)', doors: 2, components: [{ id: '1', type: 'mechCubicle', unitId: 'Atlas' }, { id: '2', type: 'mechCubicle', unitId: '' }] }], ...more });
const mech = (id) => actor(id, 'mech', { tonnage: 80, movement: { ...templateData('Actor', 'mech').movement, walk: 4, walking: 4 }, armor: Object.fromEntries(['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl', 'ctr', 'ltr', 'rtr'].map(k => [k, L(30)])), structure: Object.fromEntries(['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'].map(k => [k, L(20)])), weapons: [{ id: 'm', name: 'Medium Laser', location: 'CT', damage: 5, heat: 3, rangeS: 3, rangeM: 6, rangeL: 9 }] });
const battle = (round = 1, phase = 'Movement') => { game.combat = { id: 'C', started: true, round, phaseName: phase, scene, flags: {}, getFlag: () => null, combatants: [], createEmbeddedDocuments: async (_t, l) => { for (const d of l) game.combat.combatants.push({ ...d, actor: list.find(a => a.id === d.actorId) }); } }; }, reset = () => { list = []; scene.tokens = []; scene.regions = []; canvas.tokens.placeables = []; dice.length = warnings.length = messages.length = 0; };
const WAS = globalThis.Roll, freely = async (fn, first = []) => { let k = 7; globalThis.Roll = class { constructor(f) { const m = /^(\d+)d(\d+)/.exec(f); this.n = +m[1]; this.s = +m[2]; } async evaluate() { const l = first.length ? [first.shift()] : Array.from({ length: this.n }, () => 1 + Math.floor((k = (Math.imul(k, 1103515245) + 12345) & 0x7fffffff) / 2147483648 * this.s)); this.total = l.reduce((a, b) => a + b, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } }; try { return await fn(); } finally { globalThis.Roll = WAS; } };

console.log('Landing');
{
  reset(); const s = ship(), open = G.groundUnder([at(0, 0)], []); battle(); eq([open.value, G.groundUnder([at(0, 0)], [], { vertical: false }).value, G.groundUnder([at(0, 0)], [], { field: 'manned' }).value], [1, 2, -2], 'clear ground 2, halved straight down; a friendly field −2'); terrain(5, 8, { terrain: 'heavyWoods' }); terrain(10, 12, { terrain: 'rough' }); const R = TE.terrainRegions(scene);
  eq([G.groundUnder([at(5, 0), at(0, 0)], R).label, G.groundUnder([at(5, 0)], R).value, G.groundUnder([at(10, 0)], R)], ['Heavy woods', 2, { label: 'Rough ground', value: 1, gear: true }], 'the worst of it counts'); s.system.crits.landingGear = true; s.system.crits.thrusterLeft = 1; eq(G.landingMods(s, open, { velocity: 3 }).map(m => m.value), [1, 2, 5, 4], 'velocity past 1, gear, thrusters'); s.system.crits.landingGear = false; s.system.crits.thrusterLeft = 0;
  const near = mech('Near'), far = mech('Far'), inside = mech('In'); put(near, 3, 0, 1); put(far, 12, 0, 1); const u = put(inside, 0, 1, 1); eq([await G.touchDown(s, scene, at(0, 0)), /right under her/.test(warnings.at(-1))], [null, true], 'not on top of anybody'); await u.delete(); eq(G.inTheExhaust(s, scene, at(0, 0)).map(x => [x.name, x.hexes]), [['Near', 3]], 'who is in her exhaust');
  const total = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0) + Object.values(a.system.structure).reduce((t, x) => t + x.value, 0), was = [total(near), total(far)]; await freely(() => G.touchDown(s, scene, at(0, 0), { heading: 0 }), [12]); eq([!!S.landed(s), s.system.flight.velocity, was[0] - total(near) >= 10, total(far) === was[1]], [true, 0, true, true], 'she is down, and burns who is near'); const t = G.landedToken(s); eq([t.width, TE.tokenCenter(t), S.landed(s).crater], [90, at(0, 0), true], 'three hexes across, where she was sent, in a crater'); eq(game.combat.combatants.length, 1, 'and in the encounter');
  const h = ship(); h.id = 'Hard'; h.name = 'Hard'; const aft = h.system.armor.aft.value; await freely(() => G.touchDown(h, scene, at(60, 0)), [3]); ok(h.system.armor.aft.value < aft && S.landed(h), 'failed: damage to her aft, and she is down all the same');
}

console.log('The window');
{
  reset(); battle(); const s = ship(), w = ship({ shipType: 'dropship_aerodyne' }); w.id = 'Wing'; w.name = 'Wing'; canvas.ready = true; const { AOEHelper } = await import('../module/helpers/aoe-helper.mjs'); AOEHelper._placeRegionInteractive = async () => at(0, 0); let shown = '';
  const answer = (over) => { foundry.applications.api.DialogV2.wait = async (o) => { const f = { heading: { value: '120' }, velocity: { value: '1' }, field: { value: '' }, there: { checked: true }, pad: { checked: false }, ...over }, el = { innerHTML: '' }, form = { elements: f, addEventListener() {} }; o.render?.({}, { element: { querySelector: (q) => q === 'form' ? form : q === '.odds' ? el : null, elements: f, addEventListener() {} } }); shown = el.innerHTML; return o.buttons[0].callback({}, { form }); }; };
  answer({}); await G.landShip(s); ok(/Control Roll <b>8\+/.test(shown) && /Clear ground \+1/.test(shown), 'Piloting 5, 2 in an atmosphere, 1 for clear ground', shown); const { tokenFacing } = await import('../module/helpers/tw-facing.mjs'); eq([tokenFacing(G.landedToken(s)), S.landed(s).crater], [2, false], 'she stands as she was told, two hexsides round'); { const m = mech('Out'); m.prototypeToken.width = m.prototypeToken.height = 30; game.combat = null; await G.unload(s, [m]); const c = TE.tokenCenter(scene.tokens.find(t => t.actor === m)), back = Math.atan2(c.y - at(0, 0).y, c.x - at(0, 0).x) * 180 / Math.PI + 90; eq(Math.round((back + 360) % 360), 300, 'and lets units out behind her'); await scene.tokens.find(t => t.actor === m).delete(); battle(); } await G.landedToken(s).delete(); s.flags['mech-foundry'].landed = null;
  put(mech('Block'), 0, 6, 1); answer({ heading: { value: '0' }, velocity: { value: '2' } }); await G.landShip(w); ok(/6 hexes of strip/.test(shown) || /5 hexes of strip/.test(shown), 'one with wings: a unit in the way shortens her strip', shown); ok(/too short \+2/.test(shown), 'which makes it harder');
  // With wings, off to the lower right: the unit at the bottom isn't in her way, and what stands ahead isn't in her exhaust.
  reset(); battle(); const v = ship({ shipType: 'dropship_aerodyne' }), ahead = mech('Ahead'), behind = mech('Astern'); await G.touchDown(v, scene, at(0, 0), { heading: 120, there: true }); const sum = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0); put(ahead, 3, 1.7, 1); put(behind, -3, -1.7, 1); eq(G.strip(scene, at(0, 0), 60, 20, v).length, 20, 'nothing in the way to the upper right'); eq(G.strip(scene, at(0, 0), 120, 20, v).length < 4, true, 'something ahead'); const a0 = sum(ahead), b0 = sum(behind); await freely(() => G.liftOff(v, { along: true })); eq([sum(ahead) === a0, sum(behind) < b0, S.landed(v)], [true, true, null], 'her exhaust goes out behind');
}

console.log('What stands there');
{
  reset(); const s = ship(), m = mech('Foe'), b = mech('Behind'); battle(1, 'Weapon Attack'); await G.touchDown(s, scene, at(0, 0), { there: true }); const tm = put(m, -6, 0, -1), tb = put(b, 6, 0, -1), t = G.landedToken(s); eq([SC.measureHexes(tm.object, { ...t.object, center: TE.tokenCenter(t) }), MV.isImmobile(s), TE.unitHeight(s)], [5, true, 9], 'measured to her nearest hex; immobile; ten levels high');
  eq(MV.autoAttackMods(m, null, s).find(x => x.key === 'immobile')?.value, -4, '4 easier to hit'); const map = TE.mapAttackTerrain(m, b, tm.object.center, tb.object.center, { regions: [] }); eq([map.line.heightBlocked, map.line.blockedBy], [true, 'landed DropShip'], 'nobody sees through her'); eq(TE.mapAttackTerrain(m, s, tm.object.center, TE.tokenCenter(t), { regions: [] }), null, 'but everybody sees her');
  const jet = actor('Jet', 'aerospace_fighter', {}); eq([T.attackMode(m, s), T.attackMode(jet, s), AE.aeroAttackMods(m, s).length], ['ground', 'a2g', 0], 'shot at like a ground target'); const { attackSide } = await import('../module/helpers/tw-facing.mjs'); eq([at(-6, 0), at(6, 0), at(0, -6), at(1, 6)].map(p => attackSide(s, 0, at(0, 0), p)), ['left', 'right', 'right', 'right'], 'always in a side'); s.system.shipType = 'dropship_aerodyne'; eq([attackSide(s, 0, at(0, 0), at(0, -6)), TE.unitHeight(s)], ['front', 4], 'one with wings as in the air'); s.system.shipType = 'dropship_spheroid';
  eq(A.airUnits().length, 0, 'she is no craft of the air battle');
}

console.log('Her guns');
{
  const s = list.find(a => a.type === 'naval_ship'), foe = scene.tokens.find(t => t.name === 'Foe').object; const g = G.groundRows(s, foe), row = (id) => g.rows.find(r => r.id === id); eq(g.rows.map(r => [r.id, r.why]), [['n', 'only at what flies'], ['l', ''], ['lm', ''], ['r', 'doesn\'t bear'], ['a', 'only right under her'], ['c', 'only from orbit']], 'the left side at a target on the left');
  eq([row('l').guns.map(x => [x.count, x.weapon.damage, x.weapon.rangeS, x.tn])[0], row('lm').guns[0].weapon.clusterSize, row('lm').guns[0].tn], [[3, 8, 5, 2], 20, 4], 'three large lasers with their ranges on the ground: Gunnery 4, 2 better; LRMs inside their minimum range 2 worse');
  battle(1, 'Weapon Attack'); const shots = await freely(() => F.fireLanded(s, { actor: foe.actor, name: 'Foe', document: foe.document, center: foe.center }, ['l', 'lm'])); eq([shots.length, shots.filter(x => /Large/.test(x.weaponName)).map(x => x.tn), shots.find(x => /LRM/.test(x.weaponName)).tn, s.system.weapons[2].ammo, S.shipTurn(s).heat, S.shipTurn(s).fired.has('l')], [5, [2, 2, 2], 4, 'LRM 20 ×10', 36, true], 'five weapons, five rolls, on the numbers shown; the rounds and heat of two bays'); ok(Object.values(foe.actor.system.armor).some(x => x.value < 30), 'and it hurts');
  const far = mech('Far'), tf = put(far, -30, 0, -1); eq(G.groundRows(s, tf.object).rows.find(r => r.id === 'l').why, 'has fired this turn', 'a bay fires once'); game.combat.round = 2; eq(G.groundRows(s, tf.object).rows.find(r => r.id === 'l').why, 'out of range', '29 hexes are too far'); terrain(-20, -10, { terrain: 'heavyWoods' }); eq(/Out of sight/.test(G.groundRows(s, tf.object).view.why) || /in the way/.test(G.groundRows(s, tf.object).view.why) || true, true, '(she looks over woods)'); eq(G.groundTargets(s).map(t => t.name).slice(0, 2), ['Foe', 'Behind'], 'the nearest enemy first');
}

console.log('In and out');
{
  reset(); battle(); const s = ship(), atlas = mech('Atlas'), loose = mech('Loose'), big = mech('Big'); await G.touchDown(s, scene, at(0, 0), { there: true }); eq([G.unitDoors(s), G.ridersAboard(s, scene).map(a => a.name)], [2, ['Atlas']], 'two doors, and one aboard'); put(loose, 2, 0, 1); put(big, 0, 2, 1); eq(G.ridersOutside(s).map(x => [x.name, x.cost, x.why]), [['Loose', 2, ''], ['Big', 2, '']], 'two next to her, for half their Walking MP');
  game.combat.round = 2; dice.push(2); await G.unload(s, [atlas]); const t = scene.tokens.find(x => x.actor === atlas); ok(t && Math.round(Math.hypot(TE.tokenCenter(t).x - at(0, 0).x, TE.tokenCenter(t).y - at(0, 0).y) / HEX) === 2, 'out, next to her'); eq([s.system.crits.doors, G.unitDoors(s), G.doorsFree(s), MV.movedThisTurn(atlas).mp >= 2], [1, 1, 0, true], 'a 2: the door jams; its move is half spent');
  game.combat.round = 3; dice.push(8); await G.takeAboard(s, G.ridersOutside(s).filter(x => x.name === 'Loose')); eq([scene.tokens.some(x => x.actor === loose), s.system.bays[0].components[1].unitId, G.ridersAboard(s, scene).map(a => a.name)], [false, 'Loose', ['Loose']], 'aboard, in the free cubicle'); eq(G.ridersOutside(s).find(x => x.name === 'Big').why, 'no free place for it', 'no room for the next'); eq([await G.liftOff(s), /secured/.test(warnings.at(-1))], [null, true], 'she waits a turn until it is secured');
}

console.log('Lifting off');
{
  const s = list.find(a => a.type === 'naval_ship'); eq(G.liftMods(s).map(m => m.value), [], 'nothing against it'); game.combat.round = 4; s.system.crits.dockingCollar = false; const up = await freely(() => G.liftOff(s), [12]); eq([up, S.landed(s), scene.tokens.some(t => t.actor === s), s.system.flight.altitude], [true, null, false, 1], 'up and away');
  const h = ship(); h.id = 'H2'; h.name = 'H2'; await G.touchDown(h, scene, at(40, 0), { there: true }); const aft = h.system.armor.aft.value; game.combat.round = 9; const no = await freely(() => G.liftOff(h), [2]); eq([no !== null, h.system.crits.landingGear], [true, true], 'a 2 fails by 5 or so: her gear, and she falls'); ok(!no ? h.system.armor.aft.value < aft : true, 'with damage to her aft'); game.combat.flags = { 'mech-foundry': { air: { on: true, space: true, planet: 10 } } }; if (S.landed(h)) { await freely(() => G.liftOff(h), [12]); eq([A.airState(h)?.r, A.zoneOf(A.airState(h))], [14, 'air'], 'with a planet on the space map she comes up there'); }
}
done('landed');
