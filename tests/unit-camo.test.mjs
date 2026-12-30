/** Camouflage: the pattern list, painting, and what gets painted. Run: node tests/unit-camo.test.mjs */
import { checks } from './support/foundry-mock.mjs';
import { CAMO_COMMIT, CAMO_LINES } from '../module/data/camo.mjs';
import { SPRITE_COMMIT } from '../module/data/unit-sprites.mjs';
import * as U from '../module/helpers/unit-camo.mjs';

const { ok, eq, done } = checks();
const list = U.camoList(CAMO_LINES);

console.log('The patterns');
eq(CAMO_COMMIT, SPRITE_COMMIT, 'patterns and pictures come from the same MegaMek data');
eq(new Set(list.map(c => U.camoFolder({ path: c.path }))).size, list.length, 'every pattern paints into its own folder');
ok(list.every(c => /^[a-z0-9._-]+$/.test(U.camoFolder({ path: c.path }))), 'with a plain name');
eq(U.camoFactions(list).reduce((n, f) => n + f.count, 0), list.length, 'and belongs to a faction');
eq(list.find(c => c.path === 'Clans/Wolf/Alpha Galaxy/Alpha Galaxy.jpg'), { path: 'Clans/Wolf/Alpha Galaxy/Alpha Galaxy.jpg', name: 'Alpha Galaxy', faction: 'Clans', group: 'Wolf', sub: 'Alpha Galaxy' }, 'faction, group and what is below');
const wolf = U.camoFactions(list).find(f => f.name === 'Clans').groups.find(g => g.name === 'Wolf');
eq(U.camoFind(list, { faction: 'Clans', group: 'Wolf' }).length, wolf.count, 'browsing shows as many as it says');
ok(U.camoFind(list, { search: 'WOLF alpha', faction: 'Pirates' }).every(c => /wolf/i.test(c.path) && /alpha/i.test(c.path)), 'a search goes through all of them, words in any order');
eq(U.camoFind(list, { search: 'no such thing' }), [], 'or finds none');

console.log('Painting');
{
  const px = (...p) => ({ width: p.length, height: 1, data: Uint8ClampedArray.from(p.flat()) });
  const sprite = () => px([255, 255, 255, 255], [128, 128, 128, 255], [200, 30, 30, 255], [90, 90, 90, 0], [255, 255, 255, 100]);
  eq([...U.paintPixels(sprite(), { color: '#ff8000' }).data], [255, 128, 0, 255, 128, 64, 0, 255, 200, 30, 30, 255, 90, 90, 90, 0, 255, 128, 0, 100], 'grey takes the colour, a cockpit keeps its own, see-through stays');
  eq([...U.paintPixels(sprite(), { pattern: px([10, 20, 30, 255], [100, 200, 40, 255]) }).data].slice(0, 8), [10, 20, 30, 255, 50, 100, 20, 255], 'a pattern goes on pixel by pixel');
  eq([...U.paintPixels(sprite(), { pattern: px([10, 20, 30, 255]) }).data].slice(16), [10, 20, 30, 100], 'and repeats when it is smaller');
}

console.log('Choices');
eq([U.cleanCamo(null), U.cleanCamo({ color: 'red' }), U.cleanCamo({ path: null, color: null }), U.cleanCamo({ color: '#AABBCC' }).color], [null, null, null, '#aabbcc'], 'only a pattern or a colour is a camouflage');
ok(U.sameCamo({ path: 'a/b.png', name: 'x', plain: 'p' }, { path: 'a/b.png' }) && !U.sameCamo({ color: '#000000' }, null) && U.sameCamo(null, { path: null }), 'the same whatever else is noted with it');
const boxes = [{ id: 'a', camo: { color: '#111111' } }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b', camo: { color: '#222222' } }, { id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }];
eq(['a', 'b', 'c', 'x', 'none'].map(id => U.boxCamo(boxes, id)?.color ?? null), ['#111111', '#111111', '#222222', null, null], 'a company unit takes over the one above it');
done('unit camouflage');
