/**
 * Terrain types and what the ground does to units (tw-terrain.mjs, tw-ground.mjs).
 * Run: node tests/ground.test.mjs
 */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, fireSpread: 'off' };
game.settings.get = (_s, k) => settings[k] ?? true;
CONFIG.statusEffects = [];

// 10 px a metre: a hex is 300 px. The map is 60 × 60 hexes.
const HEX = 300;
const scene = { id: 's', grid: { size: 10, distance: 1, units: 'm' }, dimensions: { sceneRect: { x: 0, y: 0, width: 60 * HEX, height: 60 * HEX } }, regions: [], tokens: [] };
let n = 0;
const addRegion = (test, data, system) => {
  const r = { id: `R${++n}`, name: data.name ?? system.terrain, parent: scene, flags: data.flags ?? {}, shapes: data.shapes ?? [], polygonTree: { testPoint: test } };
  r.behaviors = [new MockDocument({ documentName: 'RegionBehavior', uuid: `RB.${n}`, type: 'mech-foundry.terrain', parent: r, system: { terrain: 'clear', level: 0, depth: 0, height: 0, cf: 0, damage: 0, ...system } })];
  scene.regions.push(r);
  return r;
};
const region = (x0, y0, x1, y1, system) => addRegion(p => p.x >= x0 * HEX && p.x < x1 * HEX && p.y >= y0 * HEX && p.y < y1 * HEX,
  { shapes: [{ type: 'rectangle', x: x0 * HEX, y: y0 * HEX, width: (x1 - x0) * HEX, height: (y1 - y0) * HEX }] }, system);
scene.createEmbeddedDocuments = async (_t, list) => list.map(d => addRegion(p => Math.hypot(p.x - d.shapes[0].x, p.y - d.shapes[0].y) <= d.shapes[0].radius, d, d.behaviors[0].system));
scene.deleteEmbeddedDocuments = async (_t, ids) => { scene.regions = scene.regions.filter(r => !ids.includes(r.id)); };
globalThis.canvas = { scene, grid: { size: 10, distance: 1, measurePath: (p) => ({ distance: Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y) / 10 }) }, tokens: { controlled: [], placeables: [] } };

const T = await import('../module/helpers/tw-terrain.mjs');
const G = await import('../module/helpers/tw-ground.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
const C = await import('../module/helpers/tw-combat.mjs');
const phase = await import('../module/helpers/tw-phase.mjs');
const W = await import('../module/helpers/tw-weapons.mjs');

const L = (v, max = v) => ({ value: v, max });
const unit = (type, system = {}, name = type) => {
  const base = templateData('Actor', type);
  if (type === 'mech' || type === 'ground_vehicle') for (const k of Object.keys(base.armor)) base.armor[k] = L(40);
  if (type === 'mech') for (const k of Object.keys(base.structure)) base.structure[k] = L(20);
  return new MockDocument({ type, name, system: { ...base, tonnage: 50, ...system } });
};
const mech = (system = {}) => unit('mech', { movement: { walk: 5, jump: 5 }, ...system }, 'Mech');
const tank = (movementType = 'tracked', system = {}) => unit('ground_vehicle', { movementType, structure: L(5), movement: { cruise: 4, flank: 6 }, ...system }, 'Tank');
const troops = (platoonType = 'foot', mechanizedType = 'tracked') => unit('infantry', { platoonType, mechanizedType }, 'Platoon');
function place(actor, x, y, { elevation = 0 } = {}) {
  const doc = new MockDocument({ documentName: 'Token', id: `t${++n}`, uuid: `Scene.s.Token.t${n}`, actor, name: actor.name, parent: scene, width: 1, height: 1, x: x * HEX - 5, y: y * HEX - 5, rotation: 0, elevation });
  const token = { document: doc, actor, name: actor.name, get center() { return { x: doc.x + 5, y: doc.y + 5 }; } };
  actor.getActiveTokens = () => [token];
  scene.tokens.push(doc);
  return token;
}
const combat = (phaseName = 'Movement') => { game.combat = { id: 'C', round: 1, started: true, scene, phaseName, combatants: [], getFlag: () => null }; };
const clear = () => { scene.tokens = []; scene.regions = []; dice.length = 0; messages.length = 0; warnings.length = 0; combat(); };
const hexOf = (...types) => { const old = scene.regions; scene.regions = []; for (const t of types) region(0, 0, 9, 9, typeof t === 'string' ? { terrain: t } : t); const h = T.hexAt({ x: 5, y: 5 }, T.terrainRegions(scene)); scene.regions = old; return h; };
const cost = (motive, types, who) => { const c = T.hexCost(motive, hexOf(...[types].flat()), who); return c.prohibited ? 'no' : c.mp; };
/** The path from one hex column to another along row 1. */
const path = (actor, from, to, opts = {}) => T.pathTerrain(actor, [{ x: from * HEX, y: HEX }, { x: to * HEX, y: HEX }], { regions: T.terrainRegions(scene), pxPerHex: HEX, ...opts });
const stuck = (a) => a.flags?.['mech-foundry']?.stuck?.why ?? null;
const lastCard = () => JSON.stringify(messages.at(-1) ?? null);

console.log('What each terrain costs');
{
  const foot = T.infantryRide(troops('foot')), wheels = T.infantryRide(troops('mechanized', 'wheeled')), suits = T.infantryRide(unit('battle_armor'));
  const row = (t) => [cost('mech', t), cost('tracked', t), cost('wheeled', t), cost('hover', t), cost('infantry', t, foot)];
  eq(row('lightWoods'), [1, 1, 'no', 'no', 0], 'light woods');
  eq(row('heavyWoods'), [2, 'no', 'no', 'no', 1], 'heavy woods');
  eq(row('ultraWoods'), ['no', 'no', 'no', 'no', 2], 'ultra-heavy woods');
  eq(row('lightJungle'), [1, 'no', 'no', 'no', 2], 'light jungle: like woods to a ’Mech');
  eq(row('ultraJungle'), ['no', 'no', 'no', 'no', 4], 'ultra-heavy jungle');
  eq(row('rough'), [1, 1, 'no', 1, 1], 'rough');
  eq(row('ultraRough'), [2, 'no', 'no', 'no', 2], 'ultra-rough');
  eq(row('sand'), [0, 0, 1, 0, 1], 'sand');
  eq(row('mud'), [0, 1, 1, 0, 1], 'mud: nothing to a ’Mech');
  eq(row('deepSnow'), [1, 1, 'no', 0, 1], 'deep snow');
  eq(row('thinSnow'), [0, 0, 1, 0, 1], 'thin snow');
  eq(cost('infantry', 'thinSnow', suits), 0, 'battle armor ignores thin snow');
  eq(row('swamp'), [1, 2, 2, 0, 2], 'swamp');
  eq(row('magmaCrust'), [0, 0, 'no', 0, 'no'], 'magma crust');
  eq(row('magma'), [1, 'no', 'no', 'no', 'no'], 'liquid magma');
  eq(row('industrial'), [1, 0, 0, 0, 0], 'industrial zone');
  eq(row([{ terrain: 'water', depth: 1 }, 'torrent']), [3, 'no', 'no', 0, 'no'], 'a depth 1 torrent');
  eq(row(['heavyWoods', 'paved']), [0, 0, 0, 0, 0], 'a road through woods costs nothing');
  eq(row([{ terrain: 'water', depth: 2 }, { terrain: 'bridge', cf: 60, level: 1 }]), [0, 0, 0, 0, 0], 'a bridge over water');
  eq(cost('infantry', 'lightWoods', wheels), 'no', 'mechanized wheeled infantry is held to wheels');
}

console.log('Rolls and soft ground');
{
  const mods = (m, ...t) => T.groundRollMods(m, hexOf(...t)).map(x => `${x.label} ${x.value}`);
  eq([mods('mech', 'heavyJungle'), mods('tracked', 'swamp'), mods('mech', 'mud', 'tundra'), mods('hover', 'ice'), mods('mech', 'ice'), mods('mech', 'mud', 'paved')],
    [[], ['Swamp 2'], ['Tundra 1'], [], ['Ice 1'], []], 'the ground adds to Piloting Skill Rolls');
  const bog = (m, ...t) => T.bogMod(m, hexOf(...t));
  eq([bog('mech', 'swamp'), bog('mech', 'mud'), bog('tracked', 'mud'), bog('infantry', 'mud'), bog('mech', 'deepSnow'), bog('mech', 'quicksand'), bog('hover', 'swamp'), bog('tracked', 'swamp', 'paved')],
    [null, null, -1, 0, -1, 'auto', null, null], 'who bogs down where (a ’Mech not in a swamp)');
}

console.log('Line of sight');
{
  let who = tank;
  const between = (...types) => {
    clear();
    types.forEach((t, i) => region(1.5 + i, 0, 2.5 + i, 2, typeof t === 'string' ? { terrain: t } : t));
    return T.mapAttackTerrain(who(), who(), { x: HEX, y: HEX }, { x: 12 * HEX, y: HEX }, {});
  };
  const f = (k) => between(...Array(k).fill('fields'));
  eq([f(1).extras, f(4).extras.map(m => m.value)], [[], [2]], 'planted fields between tanks: +1 per two hexes');
  const why = (m) => T.terrainRowBlock(m, mech(), { name: 'Laser', location: 'RT' });
  ok(!why(f(5)) && /6 block/.test(why(f(6)) || ''), 'six fields block line of sight', why(f(6)));
  who = mech;
  eq(f(6).extras, [], 'two ’Mechs see over them');
  ok(/ultra-heavy/.test(why(between('ultraWoods')) || ''), 'one hex of ultra-heavy woods blocks it');
  const z = { terrain: 'industrial', height: 4 };
  eq(between(z, z).extras.map(m => m.value), [2], 'two industrial hexes +2');
  ok(/3 block/.test(why(between(z, z, z)) || ''), 'three block');
  eq(mv.terrainMods({ targetWoods: 'ultra', extras: [{ label: 'x', value: 2 }], extra: 1 }).map(m => m.value), [1, 3], 'the dialog value wins over the map');
}

console.log('What waits along the way');
{
  clear();
  region(1.6, 0, 9, 3, { terrain: 'deepSnow' });
  const a = mech(), t = place(a, 1, 1);
  const p = path(a, 1, 4);
  eq(p.hazards.map(h => h.type), ['bog', 'bog', 'bog'], 'a roll for each hex of deep snow');
  dice.push(2);
  t.document.x = 4 * HEX - 5;
  const r = await G.resolveHazards(a, t.document, p.hazards);
  eq([stuck(a), Math.round(t.center.x / HEX), r.results.length], ['deep snow', 2, 1], 'bogs down in the first and stops there');
  game.combat.combatants = [{ actor: a, token: t.document }];
  ok(/bogged down in the deep snow/.test(phase.moveBlockReason(t.document, { isGM: false }) || ''), 'and can’t move', phase.moveBlockReason(t.document, { isGM: false }));
  eq(mv.autoAttackMods(tank(), null, a).filter(m => m.key === 'targetStuck').map(m => m.value), [-2], 'easier to hit');
  game.combat.combatants = [{ actor: a, token: t.document }];
  dice.push(2); await G.tryUnstick(game.combat);
  eq(stuck(a), 'deep snow', 'a failed roll keeps it there');
  dice.push(12); await G.tryUnstick(game.combat);
  eq(stuck(a), null, 'a good one frees it');
  const j = mech(), u = place(j, 4, 1);
  await G.resolveHazards(j, u.document, path(j, 1, 4, { mode: 'jumped' }).hazards);
  eq(stuck(j), 'deep snow', 'jumping into deep snow sinks in for sure');
}
{
  clear();
  region(1.6, 0, 9, 3, { terrain: 'water', depth: 1 }); region(1.6, 0, 9, 3, { terrain: 'ice' });
  const m = path(mech(), 1, 3);
  eq([m.mp, m.psr.map(r => [r.key, r.mod])], [0, [['ice', 0], ['ice', 0]]], 'a ’Mech walks on it at no extra cost, rolling each hex');
  const a = tank('tracked'), t = place(a, 3, 1), p = path(a, 1, 3);
  eq([p.hazards.map(h => h.type), p.psr.length], [['ice', 'ice'], 0], 'ice over water: a die a hex for a tank');
  dice.push(3, 6);
  await G.resolveHazards(a, t.document, p.hazards);
  ok(scene.regions.some(r => r.behaviors[0].system.terrain === 'brokenIce') && a.system.structure.value === 0, 'a 6 breaks it: the tank sinks', lastCard().slice(0, 400));
  const h = T.hexAt(t.center, T.terrainRegions(scene));
  eq([h.ice, h.water], [false, true], 'open water there now');
}
{
  clear();
  region(1.6, 0, 9, 3, { terrain: 'magma' });
  const a = mech(), t = place(a, 2, 1);
  dice.push(7, 9);
  await G.resolveHazards(a, t.document, path(a, 1, 2).hazards);
  eq([a.system.armor.ll.value, a.system.armor.rl.value], [33, 31], '2D6 to each leg in liquid magma');
  const b = tank('tracked'), u = place(b, 2, 1);
  await G.resolveHazards(b, u.document, path(b, 1, 2).hazards);
  eq(b.system.structure.value, 0, 'a tank is lost');
  const out = path(a, 3, 5); scene.regions.length = 0; region(0, 0, 3.4, 3, { terrain: 'fire' });
  await G.resolveHazards(a, t.document, path(a, 3, 4).hazards);
  eq([out.hazards[0]?.heat, W.externalHeat(a, 'C:1')], [5, 2], 'heat for walking out of magma and fire');
}
{
  clear();
  region(1.6, 0, 9, 3, { terrain: 'fire' });
  const a = troops(), t = place(a, 2, 1), b = unit('battle_armor', { armorValue: 5, troopers: [] }, 'BA'), u = place(b, 2, 1);
  dice.push(9); await G.resolveHazards(a, t.document, path(a, 1, 2).hazards);
  eq(a.system.troopers.value, 28, 'infantry comes through fire on 8+');
  dice.push(5); await G.resolveHazards(a, t.document, path(a, 1, 2).hazards);
  eq(a.system.troopers.value, 0, 'or is lost');
  dice.push(3); await G.resolveHazards(b, u.document, path(b, 1, 2).hazards);
  ok((await import('../module/helpers/tw-infantry.mjs')).liveTroopers(b) === 0, 'battle armor too');
}

{
  clear();
  region(1.6, 0, 9, 3, { terrain: 'mud' });
  const v = tank('tracked'), t = place(v, 3, 1);
  await G.arrival(t.document, { slid: true });
  eq(stuck(v), 'mud', 'a tank that skids into mud sticks');
  await v.update({ 'flags.mech-foundry.stuck': null });
  dice.push(12); await G.arrival(t.document);
  eq(stuck(v), null, 'one pushed into it rolls');
}

console.log('Loads');
{
  clear();
  region(1.6, 0, 6, 3, { terrain: 'water', depth: 1 });
  const br = region(1.6, 0, 6, 3, { terrain: 'bridge', cf: 60, level: 1 });
  const a = tank('tracked'), t = place(a, 3, 1);
  await G.resolveHazards(a, t.document, path(a, 1, 3).hazards);
  eq(br.behaviors[0].system.terrain, 'bridge', '50 tons on a CF 60 bridge');
  const b = mech(), u = place(b, 2, 1);
  dice.push(...Array(20).fill(4));
  await G.resolveHazards(b, u.document, path(b, 1, 2).hazards);
  eq([br.behaviors[0].system.terrain, b.system.conditions.prone, a.system.structure.value], ['rubble', true, 0], '100 tons bring it down; the ’Mech falls, the tank sinks', messages.length);
}
{
  clear();
  const bl = region(0, 0, 4, 4, { terrain: 'building', buildingClass: 'medium', cf: 40, height: 3 });
  const a = mech(), t = place(a, 2, 2, { elevation: 18 });
  dice.push(...Array(40).fill(4));
  const r = await G.checkFloor(t.document);
  eq([!!r, bl.behaviors[0].system.terrain], [T.unitElevation(a, t.document) >= 1, T.unitElevation(a, t.document) >= 1 ? 'rubble' : 'building'], '50 tons on the roof of a CF 40 building');
}

console.log('Fire and wind');
{
  clear(); combat('Heat');
  region(1, 1, 2, 2, { terrain: 'fire' }); region(2, 0, 4, 4, { terrain: 'lightWoods' });
  const a = mech(), t = place(a, 1.5, 1.5);
  game.combat.combatants = [{ actor: a, token: t.document }];
  await G.groundHeatPhase(game.combat); await G.groundHeatPhase(game.combat);
  eq(W.externalHeat(a, 'C:1'), 5, 'standing in fire: +5 heat, once');
  eq(await G.spreadFires(game.combat), null, 'no wind set: no spreading');
  settings.fireSpread = '90'; dice.push(9, 2, 2);
  const r = await G.spreadFires(game.combat);
  eq([r.lit.length, T.hexAt({ x: 2.5 * HEX, y: 1.5 * HEX }, T.terrainRegions(scene)).fire], [1, true], 'a 9 sets the woods downwind alight');
  ok(scene.regions.some(x => x.flags['mech-foundry']?.patch === 'lightSmoke'), 'with smoke');
  settings.fireSpread = 'off';
}

console.log('Hull down');
{
  clear();
  const v = tank('tracked', { hasTurret: true, conditions: { ...templateData('Actor', 'ground_vehicle').conditions, hullDown: true } });
  eq([mv.hullDownMods(v, { targetFortified: true }, 'front').length, mv.hullDownMods(v, { targetFortified: true }, 'rear').length, mv.hullDownMods(v, {}, 'front').length], [1, 0, 0], '+2 from the front of a fortified vehicle only');
  dice.push(7);
  const hit = await C.resolveVehicleAttack(v, 'front', [5], [], { hullDown: true });
  ok(/turret/i.test(JSON.stringify(hit.groups)), 'the hit strikes the turret', JSON.stringify(hit.groups));
}
done();
