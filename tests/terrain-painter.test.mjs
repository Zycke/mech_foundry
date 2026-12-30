/** The terrain painter's hexes and the regions they make. Run: node tests/terrain-painter.test.mjs */
import { MockDocument, checks } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
CONST.REGION_VISIBILITY = { LAYER: 0, GAMEMASTER: 1, ALWAYS: 2 };
const P = await import('../module/helpers/tw-hexpaint.mjs');
const T = await import('../module/helpers/tw-terrain.mjs');

const PX = 120, SIZE = 4000;
const grid = P.hexGrid({ px: PX, x: 0, y: 0, width: SIZE, height: SIZE });
/** Even-odd test over a region's shapes, taken in order as Foundry does. */
const inPoly = (pts, p) => { let c = false; for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) if ((pts[i + 1] > p.y) !== (pts[j + 1] > p.y) && p.x < (pts[j] - pts[i]) * (p.y - pts[i + 1]) / (pts[j + 1] - pts[i + 1]) + pts[i]) c = !c; return c; };
const covers = (shapes, p) => shapes.reduce((on, s) => inPoly(s.points, p) ? !s.hole : on, false);
/** A scene that does what the plan says. */
let n = 0;
const scene = { id: 's', grid: { size: PX, distance: 30, units: 'm' }, regions: [] };
const make = (d) => {
  const r = { id: `R${++n}`, parent: scene, name: d.name, color: d.color, visibility: d.visibility, shapes: d.shapes, flags: structuredClone(d.flags ?? {}), polygonTree: { testPoint: p => covers(r.shapes, p) } };
  r.behaviors = (d.behaviors ?? []).map(b => new MockDocument({ documentName: 'RegionBehavior', uuid: `B${n}`, type: b.type, parent: r, system: { level: 0, depth: 0, height: 2, cf: 40, damage: 0, buildingClass: 'medium', ...b.system } }));
  return r;
};
const carry = (paint) => {
  const plan = P.planRegions(paint, scene, grid);
  scene.regions = scene.regions.filter(r => !plan.remove.includes(r.id));
  for (const u of plan.update) { const r = scene.regions.find(x => x.id === u._id); r.shapes = u.shapes; r.flags['mech-foundry'].paint = u['flags.mech-foundry.paint']; }
  scene.regions.push(...plan.create.map(make));
  return [plan.create.length, plan.update.length, plan.remove.length];
};
globalThis.canvas = { scene, grid: { size: PX, distance: 30 } };
const at = (k) => T.hexAt(grid.centre(k), T.terrainRegions(scene));

console.log('The grid');
{
  const all = grid.all();
  ok(all.length > 1200 && all.length < 1450, 'a kilometre is some 1,300 hexes', all.length);
  ok(all.every(k => grid.at(grid.centre(k)) === k), 'every middle finds its own hex');
  const c = grid.centre('10,10'), next = grid.neighbours('10,10').map(k => { const q = grid.centre(k); return Math.round(Math.hypot(q.x - c.x, q.y - c.y)); });
  eq(next, [PX, PX, PX, PX, PX, PX], 'six neighbours, 30 m away each');
  eq([1, 2, 3].map(s => grid.brush('10,10', s).length), [1, 7, 19], 'brushes');
  const line = grid.between(grid.centre('5,5'), grid.centre('5,12'));
  eq(line, ['5,5', '5,6', '5,7', '5,8', '5,9', '5,10', '5,11', '5,12'], 'a fast stroke skips no hex');
  eq(grid.at({ x: -500, y: 10 }), null, 'off the map there is none');
}

console.log('Outlines');
{
  const area = (sh) => sh.reduce((t, s) => { let a = 0; for (let i = 0; i < s.points.length; i += 2) { const j = (i + 2) % s.points.length; a += s.points[i] * s.points[j + 1] - s.points[j] * s.points[i + 1]; } return t + (s.hole ? -1 : 1) * Math.abs(a) / 2; }, 0), one = Math.sqrt(3) / 2 * PX * PX;
  const single = P.outlineShapes(['4,4'], grid);
  eq([single.length, single[0].points.length], [1, 12], 'one hex: six corners');
  const disc = grid.brush('10,10', 3), ring = disc.filter(k => k !== '10,10'), shapes = P.outlineShapes(ring, grid);
  eq(shapes.map(s => s.hole), [false, true], 'a ring: an outline and a hole');
  ok(Math.abs(area(shapes) - 18 * one) < one * 0.01, 'of eighteen hexes');
  ok(!covers(shapes, grid.centre('10,10')) && ring.every(k => covers(shapes, grid.centre(k))), 'the hole is open, the rest is not');
  // An island in a lake in a forest, and noise: every hex tells the truth.
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const noise = grid.all().filter(() => rnd() < 0.5), set = new Set(noise), sh = P.outlineShapes(noise, grid);
  eq(grid.all().filter(k => covers(sh, grid.centre(k)) !== set.has(k)).length, 0, 'half the map at random comes out exactly', sh.length);
}

console.log('Painting and saving');
{
  const paint = new P.HexPaint(), wood = P.thing('heavyWoods'), up = P.thing('clear', { level: 2 });
  for (const k of grid.brush('10,10', 3)) paint.set(k, 'ground', wood);
  for (const k of grid.brush('11,10', 2)) paint.set(k, 'elevation', up);
  eq(carry(paint), [2, 0, 0], 'woods and a hill: two regions');
  eq([at('11,10').woods, at('11,10').level, at('10,12').level, at('20,20').woods], ['heavy', 2, 0, null], 'the combat code sees woods on a hill');
  eq(carry(paint), [0, 0, 0], 'saving again changes nothing');
  ok(!paint.set('10,10', 'ground', P.thing('heavyWoods')), 'nor does painting the same again');
  paint.set('10,10', 'ground', P.thing('water', { depth: 2 }));
  eq(carry(paint), [1, 1, 0], 'a pond in the woods: one new region, the woods get a hole');
  eq([at('10,10').woods, at('10,10').depth], [null, 2], 'painting over replaces the layer');
  paint.set('10,10', 'condition', P.thing('rapids'));
  carry(paint);
  eq([at('10,10').rapids, at('10,10').depth], [1, 2], 'rapids lie on the water');
  paint.set('10,10', 'ground', null); paint.set('10,10', 'condition', null);
  eq(carry(paint), [0, 0, 2], 'erased, both regions go');
  eq(P.readPaint(scene, grid).hexes.size, paint.hexes.size, 'and it reads back as it was painted');
  eq(scene.regions.map(r => r.visibility), [0, 0], 'the players don’t see the paint');
  eq(P.thing('clear', { level: 0 }), null, 'level 0 is no elevation');
  eq(P.thing('water', { depth: 99 }).depth, 10, 'settings keep to their limits');
}

console.log('Buildings');
{
  scene.regions = [];
  const paint = new P.HexPaint(), b = (id, more = {}) => ({ ...P.thing('building', { height: 3, buildingClass: 'heavy', cf: 90, ...more }), id });
  for (const k of ['5,5', '5,6']) paint.set(k, 'structure', b('a'));
  paint.set('5,7', 'structure', b('b'));
  eq(carry(paint), [2, 0, 0], 'two that touch stay two');
  const first = scene.regions[0];
  first.behaviors[0].system.damage = 30;
  paint.set('6,5', 'structure', b('a'));
  eq([carry(paint), first.behaviors[0].system.damage], [[0, 1, 0], 30], 'one that grows keeps its damage');
  eq([at('6,5').buildingRec.cf, at('6,5').buildingRec.damage, at('6,5').buildingHeight], [90, 30, 3], 'and is read with it');
  first.behaviors[0].system.terrain = 'rubble';
  const again = P.readPaint(scene, grid);
  eq([again.get('5,5').structure.terrain, carry(again)], ['rubble', [0, 0, 0]], 'brought down in play, it is rubble here too');
  for (const k of ['20,20', '20,21', '30,20']) again.set(k, 'condition', P.thing('fire'));
  eq(carry(again), [2, 0, 0], 'fires: a region for each patch');
  eq(scene.regions.at(-1).visibility, 2, 'which everyone sees');
  scene.regions[1].behaviors[0].system.terrain = 'rubble';
  eq(carry(P.readPaint(scene, grid)), [0, 0, 0], 'and two that came down stay two regions');
}

console.log('Regions drawn by hand');
{
  scene.regions = [
    make({ name: 'Hill', shapes: [{ type: 'polygon', points: [600, 600, 1400, 600, 1400, 1400, 600, 1400], hole: false }], behaviors: [{ type: T.TERRAIN_BEHAVIOR, system: { terrain: 'lightWoods', level: 3 } }] }),
    make({ name: 'Shed', shapes: [{ type: 'polygon', points: [2010, 2010, 2030, 2010, 2030, 2030, 2010, 2030], hole: false }], behaviors: [{ type: T.TERRAIN_BEHAVIOR, system: { terrain: 'building', cf: 15, buildingClass: 'light', height: 1 } }] }),
    make({ name: 'Fire', flags: { 'mech-foundry': { patch: 'fire' } }, shapes: [{ type: 'polygon', points: [0, 0, 100, 0, 100, 100], hole: false }], behaviors: [{ type: T.TERRAIN_BEHAVIOR, system: { terrain: 'fire' } }] })
  ];
  eq(P.handDrawn(scene, grid).length, 2, 'the game’s own fires aren’t counted');
  const paint = P.readPaint(scene, grid), used = P.takeOver(paint, scene, grid);
  eq(used.length, 2, 'both are taken over');
  const hill = grid.at({ x: 1000, y: 1000 }), shed = [...paint.hexes].filter(([, h]) => h.structure);
  eq([paint.get(hill).ground.terrain, paint.get(hill).elevation.level], ['lightWoods', 3], 'woods and level part into their layers');
  eq([shed.length, shed[0][1].structure.cf], [1, 15], 'a shed smaller than a hex takes the hex it lies in');
  const other = P.hexGrid({ px: 60, x: 0, y: 0, width: SIZE, height: SIZE });
  scene.regions = []; carry(paint);
  eq([P.readPaint(scene, other).hexes.size, P.handDrawn(scene, other).length > 0], [0, true], 'paint from another scale counts as drawn by hand');
}
done('terrain painter');
