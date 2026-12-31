/**
 * pack-seeder.mjs
 * ---------------
 * Seeder shared by every built-in compendium (of Items, or of Actors). A seed is an array of
 * `{ folder, subfolder, item }` entries (the folders may be left out).
 *
 * On load (`seedCompendia`) an empty pack gets every entry; a populated one gets
 * only entries this world has never been given, so items a GM deleted or renamed
 * stay that way. The world setting `seededEntries` holds the names given so far.
 *
 * After a system update, values an earlier version seeded wrongly are corrected.
 *
 * By hand, `force` adds every entry missing by name, and `refresh` overwrites
 * already-present items with the current seed data (data corrections, discards
 * GM edits). Neither touches the folder arrangement of existing items.
 */

const SEEDED = 'seededEntries';
const VERSION = 'referenceSeedVersion';

/** Every pack with a seed: { packId, getSeed, label }, in registration order. */
const PACKS = [];

/** Register the world settings `seedCompendia` keeps its records in. Call from init. */
export function registerSeedSettings() {
  // The names each pack has been given: { packId: [name, …] }.
  game.settings.register('mech-foundry', SEEDED, { scope: 'world', config: false, type: Object, default: {} });
  // The system version the packs were last brought up to date with.
  game.settings.register('mech-foundry', VERSION, { scope: 'world', config: false, type: String, default: '' });
}

/** What a pack holds: 'Item' or 'Actor'. */
const kindOf = (pack) => pack.documentName ?? 'Item';

/** Ensure the top → sub folder tree exists in `pack`; returns lookup maps. */
async function ensureFolders(pack, packId, seed) {
  const wanted = new Map();
  for (const e of seed) {
    if (!e.folder) continue;
    if (!wanted.has(e.folder)) wanted.set(e.folder, new Set());
    if (e.subfolder) wanted.get(e.folder).add(e.subfolder);
  }
  const type = kindOf(pack);
  const topByName = () => new Map(Array.from(pack.folders).filter(f => !f.folder).map(f => [f.name, f]));

  let tops = topByName();
  const newTops = [...wanted.keys()].filter(s => !tops.has(s)).map(name => ({ name, type, sorting: 'a' }));
  if (newTops.length) { await Folder.createDocuments(newTops, { pack: packId }); tops = topByName(); }

  const childKey = (f) => `${f.folder?.name}/${f.name}`;
  let children = new Map(Array.from(pack.folders).filter(f => f.folder).map(f => [childKey(f), f]));
  const newChildren = [];
  for (const [top, subs] of wanted) {
    const parent = tops.get(top);
    for (const sub of subs) {
      if (!children.has(`${top}/${sub}`)) newChildren.push({ name: sub, type, folder: parent.id, sorting: 'a' });
    }
  }
  if (newChildren.length) {
    await Folder.createDocuments(newChildren, { pack: packId });
    children = new Map(Array.from(pack.folders).filter(f => f.folder).map(f => [childKey(f), f]));
  }
  return { tops, children };
}

function folderIdFor(entry, { tops, children }) {
  if (entry.subfolder && children.has(`${entry.folder}/${entry.subfolder}`)) {
    return children.get(`${entry.folder}/${entry.subfolder}`).id;
  }
  return tops.get(entry.folder)?.id ?? null;
}

/** Create and overwrite items in a pack, unlocking it meanwhile. Throws on failure. */
export async function writeEntries(pack, packId, toCreate, toUpdate = []) {
  const wasLocked = pack.locked;
  if (wasLocked) await pack.configure({ locked: false });
  try {
    if (toCreate.length) {
      const folders = await ensureFolders(pack, packId, toCreate);
      const docs = toCreate.map(e => ({ ...foundry.utils.deepClone(e.item), folder: folderIdFor(e, folders) }));
      // The ids inside an actor stay: a loaded weapon and its ammunition name each other.
      if (kindOf(pack) === 'Actor') await Actor.createDocuments(docs, { pack: packId, keepEmbeddedIds: true });
      else await Item.createDocuments(docs, { pack: packId });
    }
    if (toUpdate.length) await Item.updateDocuments(toUpdate, { pack: packId });
  } finally {
    if (wasLocked) await pack.configure({ locked: true });
  }
}

/**
 * Register a pack's seed with `seedCompendia`, and build the function that seeds
 * it by hand.
 * @param {string} packId    e.g. 'mech-foundry.electronics'
 * @param {() => Array} getSeed  returns the `{folder, subfolder, item}[]` seed
 * @param {string} label     human label for notifications (e.g. 'Electronics')
 * @param {object} [options]
 * @param {(pack) => Promise<string[]>} [options.correct]  fixes values an earlier version
 *   seeded wrongly (and nothing a GM changed), once per system version; returns the names fixed
 * @param {string} [options.distinct]  a system field that tells same-named entries apart
 * @returns {(opts?: {force?:boolean, quiet?:boolean, refresh?:boolean}) => Promise<number>} how many items were added / refreshed
 */
export function makeFolderedSeeder(packId, getSeed, label, { correct = null, distinct = null } = {}) {
  PACKS.push({ packId, getSeed, label, correct });
  const keyOf = (e) => distinct ? `${e.name}|${e.system?.[distinct] ?? ''}` : e.name;
  return async function seed({ force = false, quiet = false, refresh = false } = {}) {
    if (!game.user?.isGM) return 0;
    const pack = game.packs?.get(packId);
    if (!pack) {
      console.warn(`mech-foundry | ${label} pack "${packId}" not found; skipping seed.`);
      if (force && !quiet) ui.notifications?.warn(`Mech Foundry: ${label} compendium not found.`);
      return 0;
    }
    const SEED = getSeed();

    const index = await pack.getIndex(distinct ? { fields: [`system.${distinct}`] } : {});
    if (index.size > 0 && !force && !refresh) return 0;

    const existing = new Map(index.map(e => [keyOf(e), e._id]));
    const toCreate = SEED.filter(e => !existing.has(keyOf(e.item)));
    const toUpdate = refresh
      ? SEED.filter(e => existing.has(keyOf(e.item))).map(e => ({
          _id: existing.get(keyOf(e.item)),
          img: e.item.img,
          system: foundry.utils.deepClone(e.item.system)
        }))
      : [];

    if (!toCreate.length && !toUpdate.length) {
      if ((force || refresh) && !quiet) ui.notifications?.info(`Mech Foundry: ${label} compendium already up to date.`);
      return 0;
    }

    try {
      await writeEntries(pack, packId, toCreate, toUpdate);
      const msg = [toCreate.length ? `added ${toCreate.length}` : '', toUpdate.length ? `refreshed ${toUpdate.length}` : ''].filter(Boolean).join(', ');
      console.log(`mech-foundry | ${label} seed: ${msg}.`);
      if (!quiet) ui.notifications?.info(`Mech Foundry: ${msg} item(s) in the ${label} compendium.`);
      return toCreate.length + toUpdate.length;
    } catch (err) {
      console.error(`mech-foundry | Failed to seed ${label}:`, err);
      if (!quiet) ui.notifications?.error(`Mech Foundry: failed to seed ${label} (see console). The pack may be read-only.`);
      return 0;
    }
  };
}

/**
 * Bring every built-in compendium up to date. Call from the ready hook; only the
 * active GM's client does anything, and it never throws. A pack that fails keeps
 * its old record (and the version stays unstamped), so the next load retries it.
 * @returns {Promise<number>} how many items were added
 */
export async function seedCompendia() {
  if (!game.user?.isGM || game.users.activeGM?.id !== game.user.id) return 0;
  let added = 0;
  try {
    const seeded = foundry.utils.deepClone(game.settings.get('mech-foundry', SEEDED) ?? {});
    const failed = [], skipped = [], corrected = [];
    const current = game.system.version;
    const updated = game.settings.get('mech-foundry', VERSION) !== current;
    let changed = false;

    for (const { packId, getSeed, label, correct } of PACKS) {
      try {
        const pack = game.packs?.get(packId);
        if (!pack) { console.warn(`mech-foundry | ${label} pack "${packId}" not found; skipping seed.`); continue; }
        const seed = getSeed();
        const names = [...new Set(seed.map(e => e.item.name))];
        const index = await pack.getIndex();
        const present = new Set(index.map(e => e.name));
        const given = seeded[packId] ? new Set(seeded[packId]) : null;

        let toCreate = [];
        if (!index.size) toCreate = seed;
        else if (given) toCreate = seed.filter(e => !given.has(e.item.name) && !present.has(e.item.name));
        // A pack filled before this record existed: what's missing may have been
        // deleted or renamed on purpose, so leave it out and tell the GM.
        else if (names.some(n => !present.has(n))) skipped.push({ label, missing: names.filter(n => !present.has(n)) });

        if (toCreate.length) {
          await writeEntries(pack, packId, toCreate);
          added += toCreate.length;
          console.log(`mech-foundry | ${label} seed: added ${toCreate.length}.`);
        }
        if (updated && correct && index.size) corrected.push(...await correct(pack));
        if (!given || names.some(n => !given.has(n))) {
          seeded[packId] = [...new Set([...(given ?? []), ...names])];
          changed = true;
        }
      } catch (err) {
        console.error(`mech-foundry | Failed to seed ${label}:`, err);
        failed.push(label);
      }
    }

    if (changed) await game.settings.set('mech-foundry', SEEDED, seeded);
    if (!failed.length && updated) await game.settings.set('mech-foundry', VERSION, current);

    if (added) ui.notifications?.info(`Mech Foundry: added ${added} item(s) to the compendia.`);
    if (corrected.length) ui.notifications?.info(`Mech Foundry: corrected built-in compendium items: ${corrected.join(', ')}.`);
    if (failed.length) ui.notifications?.error(`Mech Foundry: failed to seed ${failed.join(', ')} (see console). The pack may be read-only.`);
    if (skipped.length) {
      for (const s of skipped) console.log(`mech-foundry | ${s.label} compendium lacks these built-in items: ${s.missing.join(', ')}`);
      ui.notifications?.info(`Mech Foundry: these compendia lack some built-in items (deleted, renamed or new): ${skipped.map(s => s.label).join(', ')}. The console (F12) lists them; game.mechfoundry.reseed…() adds them, e.g. game.mechfoundry.reseedWeapons().`);
    }
  } catch (err) {
    console.error('mech-foundry | Failed to seed the compendia:', err);
  }
  return added;
}
