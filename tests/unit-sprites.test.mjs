/**
 * MegaMek pictures for imported units: which picture belongs to a unit, and
 * fetching and saving it without ever holding up an import.
 *
 *   node tests/unit-sprites.test.mjs
 */
import { checks, docs, messages, MockDocument, warnings } from './support/foundry-mock.mjs';
import { actorSpriteQuery, findSprite, spriteFile, spriteIndex } from '../module/helpers/unit-sprites.mjs';
import { SPRITE_COMMIT, SPRITE_LINES } from '../module/data/unit-sprites.mjs';
import { parseUnitFile } from '../module/helpers/megamek-import.mjs';
import { importMegaMekTexts } from '../module/helpers/megamek-import-ui.mjs';
import { applySprites, fetchSpritesForWorld, isDefaultArt, registerSprites } from '../module/helpers/megamek-sprites.mjs';

const { ok, eq, done } = checks();

/* ---- Matching ---------------------------------------------------------- */
const index = spriteIndex(SPRITE_LINES);
const find = (q) => findSprite(q, index);
const mtf = (chassis, model, more = '') => `chassis:${chassis}\nmodel:${model}\nmass:50\n${more}`;
const blk = (type, name, more = {}) => Object.entries({ UnitType: type, Name: name, tonnage: 50, ...more }).map(([k, v]) => `<${k}>\n${v}\n</${k}>`).join('\n');
const pic = (text) => find(parseUnitFile(text).sprite);
const kind = (text) => { const r = pic(text); return r.match === 'default' ? r.path : `matched ${r.path}`; };

eq(pic(mtf('Archer', 'ARC-2R')).path.startsWith('meks/Archer'), true, 'a unit finds its own picture');
eq(pic(mtf('Atlas', 'No Such Variant')), { path: index.chassis.get('ATLAS'), match: 'chassis' }, 'an unknown variant gets its chassis');
eq(parseUnitFile(mtf('Mad Cat', 'Prime', 'clanname:Timber Wolf')).sprite, { chassis: 'Mad Cat (Timber Wolf)', name: 'Mad Cat (Timber Wolf) Prime', kind: 'medium' }, 'the Clan name goes between chassis and model');
eq(findSprite(actorSpriteQuery({ type: 'mech', name: 'Mad Cat Prime (Timber Wolf)' }), { exact: new Map([['MAD CAT (TIMBER WOLF) PRIME', 'a']]), chassis: new Map() }).path, 'a', 'also from our own way of writing it');
eq([15, 35, 55, 75, 100, 135].map(t => kind(`chassis:Nobody\nmass:${t}`)),
  ['ultra_light', 'light', 'medium', 'heavy', 'assault', 'super_heavy'].map(w => `defaults/default_${w}.png`), "an unknown 'Mech gets its weight class");
eq(['Quad', 'QuadVee', 'LAM', 'Tripod'].map(c => kind(mtf('Nobody', 'X', `config:${c}`))),
  ['quad', 'quadvee', 'lam', 'tripod'].map(w => `defaults/default_${w}.png`), 'quads, QuadVees, LAMs and tripods have their own');
eq(['Tracked', 'Wheeled', 'Hover', 'Naval', 'Submarine'].map(m => kind(blk('Tank', 'Nobody', { motion_type: m, tonnage: 60 }))),
  ['tracked_heavy', 'wheeled_heavy', 'hover', 'naval', 'submarine'].map(w => `defaults/default_${w}.png`), 'vehicles by motion type and weight');
eq(['ProtoMek', 'BattleArmor', 'Infantry'].map(u => kind(blk(u, 'Nobody', { motion_type: 'Leg' })).startsWith('defaults/')), [true, true, true], 'ProtoMechs, battle armor and infantry');
eq(['Aerodyne', 'Spheroid'].flatMap(m => ['SmallCraft', 'Dropship'].map(u => parseUnitFile(blk(u, 'Nobody', { motion_type: m })).sprite.kind)),
  ['small_craft_aero', 'dropship_aero', 'small_craft_sphere', 'dropship_sphere'], 'small craft and DropShips by hull');
eq(['Jumpship', 'Warship', 'SpaceStation', 'AeroSpaceFighter'].map(u => parseUnitFile(blk(u, 'Nobody')).sprite.kind), ['jumpship', 'warship', 'space_station', 'aero'], 'ships, stations and fighters');
eq(pic(mtf('Nobody', '|| odd "name" ||')).match, 'default', 'odd names are harmless');

const guess = (type, name, system = {}) => find(actorSpriteQuery({ type, name, system: { tonnage: 50, ...system } }));
eq(guess('mech', 'Atlas AS7-D (Danielle)').path.startsWith('meks/Atlas'), true, "an existing 'Mech is found by its name");
eq(guess('ground_vehicle', 'Atlas Carrier').match, 'default', "a vehicle isn't given a 'Mech's picture because of one word");
eq(guess('naval_ship', 'My Own Ship', { shipType: 'warship' }).path, index.exact.get('DEFAULT_WARSHIP'), "a home-made ship gets its type's");
eq(actorSpriteQuery({ type: 'character', name: 'Atlas' }), null, 'people have none');

const paths = [...new Set([...index.exact.values(), ...index.chassis.values()])];
eq(new Set(paths.map(spriteFile)).size, paths.length, 'every picture has its own file name');
ok(paths.every(p => /^[a-z0-9/._-]+\.png$/.test(spriteFile(p))), 'file names are plain on every file system');
ok(/^[0-9a-f]{40}$/.test(SPRITE_COMMIT), 'pictures are fetched at a fixed commit');

/* ---- Fetching and saving ------------------------------------------------ */
const PNG = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3];
const DEFAULT = 'icons/svg/mystery-man.svg';
let disk, calls, uploads, running, peak, reply, settings, perms;
const reset = () => {
  disk = new Map(); calls = []; uploads = []; running = peak = 0; warnings.length = 0; messages.length = 0;
  settings = { importMegaMekSprites: true, tokenFacingOffset: 0 }; perms = { FILES_UPLOAD: true, FILES_BROWSE: true };
  reply = () => ({ ok: true, status: 200, bytes: PNG });
  docs.clear(); game.scenes = [];
};
globalThis.fetch = async (url, options) => {
  calls.push({ url, options });
  peak = Math.max(peak, ++running);
  await new Promise(r => setTimeout(r, 1));
  running--;
  const r = reply(url);
  if (r instanceof Error) throw r;
  return { ok: r.ok, status: r.status, arrayBuffer: async () => new Uint8Array(r.bytes ?? []).buffer };
};
foundry.applications.apps = { FilePicker: { implementation: {
  browse: async (source, dir) => {
    if (!perms.FILES_BROWSE) throw new Error('no browsing');
    if (!disk.has(dir)) throw new Error(`${dir} does not exist`);
    return { files: [...disk.get(dir)].map(f => `${dir}/${encodeURIComponent(f)}`) };
  },
  createDirectory: async (source, dir) => {
    if (disk.has(dir)) throw new Error('EEXIST');
    const parent = dir.slice(0, dir.lastIndexOf('/'));
    if (parent !== 'worlds/test' && !disk.has(parent)) throw new Error('ENOENT');
    disk.set(dir, new Set());
  },
  upload: async (source, dir, file, body, options) => {
    if (!disk.has(dir)) throw new Error('ENOENT');
    if (disk.full) return false;
    disk.get(dir).add(file.name); uploads.push({ dir, file, options });
    return { path: `${dir}/${file.name}` };
  }
} } };
game.world = { id: 'test' };
game.user.can = (p) => perms[p] ?? true;
game.settings.get = (scope, key) => settings[key];
game.i18n.format = (key, data) => `${key} ${JSON.stringify(data)}`;
game.actors.has = (id) => docs.has(`Actor.${id}`);
Actor.createDocuments = async (list) => list.map(d => new MockDocument({ img: DEFAULT, prototypeToken: { texture: { src: DEFAULT } }, ...d }));
let batches = 0;
Actor.updateDocuments = async (list) => { batches++; for (const { _id, ...u } of list) await docs.get(`Actor.${_id}`).update(u); };
const unit = (data) => new MockDocument({ type: 'mech', name: 'Atlas AS7-D', img: DEFAULT, prototypeToken: { texture: { src: DEFAULT } }, system: { tonnage: 100 }, ...data });
const silent = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = w; } };

reset();
let { created } = await importMegaMekTexts([{ name: 'a.mtf', text: mtf('Atlas', 'AS7-D') }, { name: 'b.mtf', text: mtf('Atlas', 'AS7-D') }]);
const saved = `worlds/test/megamek-sprites/${spriteFile(find({ name: 'Atlas AS7-D', chassis: 'Atlas' }).path)}`;
eq(created.map(a => [a.img, a.prototypeToken.texture.src]), [[saved, saved], [saved, saved]], 'imported units get the picture as image and token art');
eq([created[0].prototypeToken.texture.fit, Math.round(created[0].prototypeToken.texture.scaleX * 72)], ['contain', 84], "at MegaMek's scale for a 30 m hex");
eq([calls.length, uploads.length, batches], [1, 1, 1], 'the same picture is fetched and saved once, and the units updated together');
ok(calls[0].url.startsWith(`https://raw.githubusercontent.com/MegaMek/mm-data/${SPRITE_COMMIT}/data/images/units/meks/`), 'from MegaMek at the fixed commit');
eq([calls[0].options.credentials, calls[0].options.referrerPolicy], ['omit', 'no-referrer'], 'sending no cookies or referring page');
eq([uploads[0].options.notify, uploads[0].file.type, warnings.length], [false, 'image/png', 0], 'quietly, as a PNG');

calls = []; uploads = [];
({ created } = await importMegaMekTexts([{ name: 'a.mtf', text: mtf('Atlas', 'AS7-D') }]));
eq([created[0].img, calls.length, uploads.length], [saved, 0, 0], 'a picture already in the world is used again without a download');

({ created } = await importMegaMekTexts([{ name: 'a.mtf', text: mtf('Atlas', 'AS7-D') }], { sprites: false }));
eq([created[0].img, calls.length], [DEFAULT, 0], 'unticked: no pictures');
settings.importMegaMekSprites = false;
({ created } = await importMegaMekTexts([{ name: 'a.mtf', text: mtf('Atlas', 'AS7-D') }]));
eq(created[0].img, DEFAULT, 'nor with the world setting off');

const many = (n) => paths.filter(p => p.startsWith('meks/')).slice(0, n).map((p) => ({ p, name: [...index.exact].find(([, v]) => v === p)?.[0] ?? [...index.chassis].find(([, v]) => v === p)[0] }));
reset(); batches = 0;
const list = many(60).map(({ name }) => unit({ name, flags: { 'mech-foundry': { megamekSprite: { name, chassis: name, kind: 'medium' } } } }));
let r = await applySprites(list);
eq([r.done, r.failed, calls.length, batches], [60, 0, 60, 3], '60 different units: 60 downloads, updated 25 at a time');
ok(peak <= 4, `at most four downloads at once (${peak})`);

/* ---- Failures ------------------------------------------------------------ */
const failing = async (setUp, units = 12) => {
  reset(); setUp();
  const texts = many(units).map(({ name }, i) => ({ name: `${i}.mtf`, text: mtf(name, '') }));
  const out = await silent(() => importMegaMekTexts(texts));
  return { ...out, warned: warnings.slice() };
};
const kept = (x) => x.created.every(a => a.img === DEFAULT && a.prototypeToken.texture.src === DEFAULT);
let x = await failing(() => { reply = () => new TypeError('Failed to fetch'); });
ok(x.created.length === 12 && kept(x) && x.warned.length === 1 && /12.*offline/.test(x.warned[0]), 'offline: units imported on the default icon, one warning', JSON.stringify(x.warned));
ok(calls.length <= 4, `and it stops trying (${calls.length} requests)`);
x = await failing(() => { reply = () => ({ ok: false, status: 429 }); });
ok(kept(x) && x.warned.length === 1 && calls.length <= 4, 'GitHub refusing: the same');
x = await failing(() => { reply = () => ({ ok: true, status: 200, bytes: [...'<html>log in'].map(c => c.charCodeAt(0)) }); });
ok(kept(x) && uploads.length === 0 && x.warned.length === 1, "a web page instead of a picture isn't saved");
x = await failing(() => { let n = 0; reply = () => n++ ? { ok: true, status: 200, bytes: PNG } : { ok: false, status: 404 }; });
eq([x.created.filter(a => a.img === DEFAULT).length, x.warned.length, calls.length, /missing/.test(x.warned[0])], [1, 1, 12, true], 'a missing picture costs only that unit');
x = await failing(() => { perms.FILES_UPLOAD = false; });
ok(kept(x) && calls.length === 0 && x.warned.length === 1 && /permission/.test(x.warned[0]), 'a player who may not upload: no download, one warning');
x = await failing(() => { disk.full = true; });
ok(kept(x) && x.warned.length === 1 && /save/.test(x.warned[0]) && calls.length <= 4, "can't save: default icon, one warning, no pointless downloads");
x = await failing(() => { Actor.updateDocuments = async () => { throw new Error('refused'); }; });
ok(x.created.length === 12 && x.warned.length === 1, "a refused update doesn't fail the import");
Actor.updateDocuments = async (l) => { for (const { _id, ...u } of l) await docs.get(`Actor.${_id}`).update(u); };
reset(); perms.FILES_UPLOAD = false;
disk.set(saved.slice(0, saved.lastIndexOf('/')), new Set([saved.split('/').pop()]));
({ created } = await importMegaMekTexts([{ name: 'a.mtf', text: mtf('Atlas', 'AS7-D') }]));
eq([created[0].img, warnings.length], [saved, 0], 'but they can use pictures the GM saved before');

/* ---- Images people chose, and units already in the world ------------------ */
ok(isDefaultArt('') && isDefaultArt(DEFAULT) && isDefaultArt(`/${DEFAULT}`) && !isDefaultArt('worlds/test/mine.webp'), "Foundry's default icon is recognised");
reset();
const mine = unit({ img: 'mine.webp', prototypeToken: { texture: { src: 'mine.webp', scaleX: 2 } } });
const half = unit({ img: 'mine.webp' });
const plain = unit({ name: 'Renamed', flags: { 'mech-foundry': { megamekSprite: { name: 'Atlas AS7-D', chassis: 'Atlas', kind: 'assault' } } } });
const person = unit({ type: 'character' });
const token = (id, actor, src) => ({ id, actorId: actor.id, isOwner: true, texture: { src } });
const placed = [];
game.scenes = [{ tokens: [token('t1', plain, DEFAULT), token('t2', plain, 'chosen.png'), token('t3', mine, DEFAULT)], updateEmbeddedDocuments: async (type, u) => placed.push(...u) }];
r = await fetchSpritesForWorld();
eq([mine.img, mine.prototypeToken.texture, mine.updates ?? null], ['mine.webp', { src: 'mine.webp', scaleX: 2 }, null], 'a chosen image is never replaced');
eq([half.img, half.prototypeToken.texture.src], ['mine.webp', saved], 'only the half still on the default icon is');
eq([plain.img, person.img, r.done], [saved, DEFAULT, 2], 'a renamed unit is found by what it was imported as; people are left alone');
eq(placed.map(u => [u._id, u['texture.src']]), [['t1', saved]], 'its tokens on the scenes follow, but not ones with their own art');
reset(); const nothing = await fetchSpritesForWorld();
eq([nothing, calls.length], [null, 0], 'nothing to do: no requests');

reset(); settings.tokenFacingOffset = 90;
await applySprites([unit()]);
ok(warnings.length === 1 && /FacesUp/.test(warnings[0]), 'a world set to sideways art is told the pictures face up');

reset();
const icon = Buffer.from(PNG).toString('base64');
({ created } = await importMegaMekTexts([{ name: 'a.mtf', text: mtf('Atlas', 'AS7-D', `icon:${icon}`) }, { name: 'b.mtf', text: mtf('Atlas', 'AS7-D', 'icon:not a picture') }]));
ok(/^worlds\/test\/megamek-sprites\/embedded\/[0-9a-f]+-11\.png$/.test(created[0].img) && created[1].img === saved, "a picture inside the unit file comes first, as in MegaMek; rubbish is ignored", created.map(a => a.img).join());
eq(JSON.stringify(created[0].flags).includes(icon), false, "and isn't copied into the actor");

const menu = [], hooks = {};
Hooks.on = (name, fn) => { hooks[name] = fn; };
foundry.applications.sidebar = { apps: { Compendium: class {} } };
registerSprites(); hooks.getActorContextOptions({}, menu);
const li = (a) => ({ dataset: { entryId: a.id } });
eq([menu[0].visible(li(unit())), menu[0].visible(li(unit({ img: 'a.png', prototypeToken: { texture: { src: 'a.png' } } }))), menu[0].visible(li(unit({ type: 'character' })))], [true, false, false], 'the menu entry shows for units on the default icon');

console.log('Updating units, and compendiums');
{
  const { templateData } = await import('./support/foundry-mock.mjs');
  settings.importMegaMekSprites = false;
  const file = (o) => [{ name: 'a.mtf', text: mtf('Atlas', 'AS7-D', o) }];
  Actor.implementation = class { constructor(d) { this.d = d; } toObject() { return { system: foundry.utils.mergeObject(templateData('Actor', this.d.type), structuredClone(this.d.system)) }; } };
  const mine = unit({ isOwner: true, system: { ...templateData('Actor', 'mech'), tonnage: 1, biography: 'My notes', pilot: { name: 'Kai', gunnery: 2, actorId: 'x' }, systemHits: { engine: 2 }, armor: { ct: { value: 1, max: 9 } } }, img: 'mine.png' });
  mine.flags = { 'mech-foundry': { breached: ['ll'], camo: 'keep' } }; let how = null; const plain = mine.update.bind(mine); mine.update = async (d, o) => { how ??= o; if (o?.recursive === false) mine.system = d.system; else await plain(d); };
  game.actors[Symbol.iterator] = function* () { yield mine; };
  let r = await importMegaMekTexts(file(), { existing: 'skip' }); eq([r.created.length, r.skipped], [0, 1], 'one already there can be left alone');
  r = await importMegaMekTexts(file(), { existing: 'update' });
  eq([r.created.length, r.updated, mine.system.tonnage, mine.system.pilot.name, mine.system.biography, mine.img], [0, 1, 50, 'Kai', 'My notes', 'mine.png'], 'or brought up to date: the design changes, pilot, notes and picture stay');
  eq([mine.system.systemHits.engine, mine.flags['mech-foundry'].breached, mine.flags['mech-foundry'].camo, how.recursive], [0, [], 'keep', false], 'its damage is gone, and the old data with it');
  r = await importMegaMekTexts(file(), {}); eq(r.created.length, 1, 'or another one is created, as before');
  // Into a new compendium, in folders by kind.
  const made = [], pack = { collection: 'world.mm', title: 'MegaMek Units', folders: [], getIndex: async () => [] };
  foundry.documents = { ...(foundry.documents ?? {}), collections: { CompendiumCollection: { createCompendium: async (m) => { made.push(m); return pack; } } } };
  globalThis.Folder = { createDocuments: async (l, o) => { made.push([l.map(f => f.name), o.pack]); return l.map((_f, k) => ({ id: `F${k}` })); } };
  const create = Actor.createDocuments, sizes = []; Actor.createDocuments = async (l, o) => { sizes.push([l.length, o.pack, l[0].folder]); return create(l); };
  r = await importMegaMekTexts(Array.from({ length: 120 }, (_, k) => ({ name: `${k}.mtf`, text: mtf('Atlas', `AS7-${k}`) })), { pack: { label: 'MegaMek Units' }, sprites: true });
  eq([r.created.length, made, sizes], [120, [{ type: 'Actor', label: 'MegaMek Units' }, [['TYPES.Actor.mech'], 'world.mm']], [[50, 'world.mm', 'F0'], [50, 'world.mm', 'F0'], [20, 'world.mm', 'F0']]], 'a library goes into a compendium, fifty units at a time');
  Actor.createDocuments = create;
}
done('Unit pictures');
