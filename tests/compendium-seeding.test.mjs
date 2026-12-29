/** Filling the built-in compendia: what is added, and when. Run: node tests/compendium-seeding.test.mjs */
import { readFileSync } from 'node:fs';
import { checks, warnings } from './support/foundry-mock.mjs';

const store = {};
game.settings = { get: (_s, k) => structuredClone(store[k]), set: async (_s, k, v) => { store[k] = structuredClone(v); }, register: (_s, k, o) => { store[k] ??= o.default; } };
game.system = { version: '2.0.0' };
const infos = [];
ui.notifications.info = (m) => infos.push(m);

/** A compendium of items, which must be unlocked to be changed. */
class Pack {
  constructor() { this.items = []; this.folders = []; this.locked = true; this.locks = []; }
  async configure({ locked }) { this.locked = locked; this.locks.push(locked); }
  async getIndex() { return Object.assign(this.items.map(i => ({ ...i })), { size: this.items.length }); }
}
let ids = 0;
const write = (list, { pack }, to) => {
  const p = game.packs.get(pack);
  if (p.locked) throw new Error(`${pack} is locked`);
  if (p.broken) throw new Error(`${pack} is read-only`);
  p[to].push(...list.map(d => ({ ...d, _id: `d${++ids}`, id: `d${ids}` })));
};
globalThis.Folder = { createDocuments: async (list, o) => write(list, o, 'folders') };
Item.createDocuments = async (list, o) => write(list, o, 'items');
const gear = new Pack(), arms = new Pack();
game.packs = new Map([['x.gear', gear], ['x.arms', arms]]);

const { makeFolderedSeeder, registerSeedSettings, seedCompendia } = await import('../module/helpers/pack-seeder.mjs');
const { VEHICLE_SEED } = await import('../module/data/vehicles.mjs');
const { eq, ok, done } = checks();

const entry = (name, folder = 'Tools') => ({ folder, item: { name, type: 'supplies', system: {} } });
let gearSeed = [entry('Rope'), entry('Tent')];
const reseedGear = makeFolderedSeeder('x.gear', () => gearSeed, 'Gear');
makeFolderedSeeder('x.arms', () => [entry('Rifle'), entry('Pistol')], 'Arms');
registerSeedSettings();
const names = (p) => p.items.map(i => i.name);
const load = async (version = game.system.version) => { game.system.version = version; infos.length = warnings.length = 0; return seedCompendia(); };
const logError = console.error;

console.log('A new world');
game.users.activeGM = { id: 'another GM' };
eq([await load(), names(gear), store.referenceSeedVersion], [0, [], ''], 'only the active GM fills the compendia');
game.users.activeGM = game.user;
eq([await load(), names(gear), names(arms)], [4, ['Rope', 'Tent'], ['Rifle', 'Pistol']], 'every built-in item is added');
eq([gear.locks, gear.folders.length, store.referenceSeedVersion], [[false, true], 1, '2.0.0'], 'the packs are locked again, and the version noted');

console.log('A system update');
gear.items = gear.items.filter(i => i.name !== 'Rope');
arms.items[0].name = 'Old Rifle';
gearSeed = [...gearSeed, entry('Lantern')];
eq([await load('2.1.0'), names(gear), names(arms)], [1, ['Tent', 'Lantern'], ['Old Rifle', 'Pistol']], 'adds the new item, not the ones a GM deleted or renamed');
eq([await load('2.1.0'), await load('2.2.0')], [0, 0], 'once');
await reseedGear({ force: true });
eq(names(gear), ['Tent', 'Lantern', 'Rope'], 'reseeding by hand brings back a deleted item');

console.log('A world from before the names were kept');
store.seededEntries = {};
gear.items = [{ _id: 'g', name: 'Tent' }];
eq([await load('2.3.0'), names(gear), store.seededEntries['x.gear']], [0, ['Tent'], ['Rope', 'Tent', 'Lantern']], 'nothing is added to a filled compendium');
ok(infos.some(m => m.includes('Gear') && m.includes('reseed')), 'the GM is told what may be missing');
gearSeed = [...gearSeed, entry('Compass')];
eq([await load('2.4.0'), names(gear)], [1, ['Tent', 'Compass']], 'later additions arrive');

console.log('A compendium that can\'t be written');
console.error = () => {};
gearSeed = [...gearSeed, entry('Map')];
gear.broken = true;
eq([await load('2.5.0'), gear.locked, store.referenceSeedVersion, store.seededEntries['x.gear'].includes('Map'), warnings.length], [0, true, '2.4.0', false, 1], 'is locked again, reported, and not counted as done');
gear.broken = false;
eq([await load('2.5.0'), names(gear).at(-1), store.referenceSeedVersion], [1, 'Map', '2.5.0'], 'and is tried again on the next load');
console.error = logError;

console.log('Correcting shipped values');
{
  const lore = new Pack();
  game.packs.set('x.lore', lore);
  const stage = (name, n) => ({ item: { name, type: 'lifeModule', system: { stage: n } } });
  let runs = 0;
  const reseedLore = makeFolderedSeeder('x.lore', () => [stage('Farm', 1), stage('Farm', 2)], 'Lore', { distinct: 'stage', correct: async () => { runs++; return ['Farm']; } });
  await load('2.6.0');
  eq([lore.items.length, runs], [2, 0], 'a compendium just filled needs none');
  await load('2.7.0'); await load('2.7.0');
  eq(runs, 1, 'once for each new version');
  ok(!infos.length, 'and nothing more is said on the next load');
  lore.items.pop();
  await reseedLore({ force: true });
  eq(lore.items.map(i => i.system.stage), [1, 2], 'reseeding restores one of two modules with the same name');
}

console.log('Vehicles');
const options = [...readFileSync(new URL('../templates/item/item-vehicle-sheet.hbs', import.meta.url), 'utf8').split('name="system.vehicleType"')[1].split('</select>')[0].matchAll(/value="(\w+)"/g)].map(m => m[1]);
eq([...new Set(VEHICLE_SEED.map(e => e.item.system.vehicleType))].filter(t => !options.includes(t)), [], 'have a type the vehicle sheet offers');
done('compendium seeding');
