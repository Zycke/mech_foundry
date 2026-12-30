/**
 * MegaMek's top-down pictures as unit portraits and token art.
 *
 * The pictures belong to the MegaMek project (https://github.com/MegaMek/mm-data,
 * Creative Commons BY-NC-SA 4.0) and aren't shipped with this system. The
 * browser fetches the ones an import needs from GitHub and saves them in the
 * world's own folder (worlds/<world>/megamek-sprites), so each is downloaded
 * once and the world doesn't depend on GitHub afterwards.
 *
 * A picture never holds an import up: units are created first, and any
 * problem leaves the default icon and one warning. An image somebody chose is
 * never replaced.
 */
import { actorSpriteQuery, findSprite, spriteFile, spriteIndex } from "./unit-sprites.mjs";

const PARALLEL = 4;       // downloads at the same time
const TIMEOUT = 10000;    // ms for one picture
const BATCH = 25;         // actors updated together
const ART = { fit: "contain", scale: 84 / 72 }; // a picture spans MegaMek's hex, 84 px corner to corner; 72 px (side to side) is 30 m, one token space
const FLAG = "megamekSprite";
export { FLAG as SPRITE_FLAG };

const t = (key, data) => data ? game.i18n.format(`MECHFOUNDRY.Sprites.${key}`, data) : game.i18n.localize(`MECHFOUNDRY.Sprites.${key}`);
const picker = () => foundry.applications.apps.FilePicker.implementation;
export const spriteUrl = (commit, path) => `https://raw.githubusercontent.com/MegaMek/mm-data/${commit}/data/images/units/${path.split("/").map(encodeURIComponent).join("/")}`;

/** Unit types that have MegaMek pictures. */
export const SPRITE_TYPES = new Set(["mech", "ground_vehicle", "aerospace_fighter", "small_craft", "protomech", "battle_armor", "infantry", "naval_ship"]);

/** Is this still Foundry's default picture (or none)? */
export function isDefaultArt(src) {
  return !src || src === globalThis.CONST?.DEFAULT_TOKEN || src === globalThis.Actor?.DEFAULT_ICON || /(^|\/)icons\/svg\/mystery-man\.svg$/.test(src);
}

const needsArt = (actor) => isDefaultArt(actor.img) || isDefaultArt(actor.prototypeToken?.texture?.src);

let library = null;
/** The name tables (about 330 kB), loaded the first time they're needed. */
export const loadLibrary = () => library ??= import("../data/unit-sprites.mjs")
  .then(m => ({ commit: m.SPRITE_COMMIT, index: spriteIndex(m.SPRITE_LINES) }))
  .catch(err => { library = null; throw err; });

/** Picture format from the first bytes, or null (a login page, say). */
function imageType(bytes) {
  const at = (i, ...sig) => sig.every((b, k) => bytes[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "png";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}

/** Why a picture couldn't be had: "missing", "offline", "permission" or "save". */
export class SpriteError extends Error {
  constructor(reason, detail) { super(detail ?? reason); this.reason = reason; }
}

/** One run's downloads: each picture once, and no more tries after a failure that will repeat. */
export class SpriteStore {
  constructor(commit) {
    this.commit = commit;
    this.root = `worlds/${game.world.id}/megamek-sprites`;
    this.wanted = new Map(); // file → promise of its path in the world
    this.folders = new Map(); // folder → promise of its files (name → path)
    this.stopped = null; // the SpriteError that ended the run
  }

  /** A MegaMek picture's path in the world, downloading it if it isn't there yet. */
  get(path) {
    return this.#once(spriteFile(path), () => this.#download(path));
  }

  /** The picture carried inside a unit file (base64), saved under its content's hash. */
  async embedded(icon) {
    let bytes;
    try { bytes = Uint8Array.from(globalThis.atob(icon.replace(/\s+/g, "")), c => c.charCodeAt(0)); } catch { return null; }
    const type = imageType(bytes);
    if (!type) return null;
    let hash = 5381;
    for (const b of bytes) hash = ((hash * 33) ^ b) >>> 0;
    return this.#once(`embedded/${hash.toString(16)}-${bytes.length}.${type}`, async () => bytes);
  }

  /** A picture made here (`make` → its bytes), saved under `file` unless it is there already. */
  keep(file, make) { return this.#once(file, make); }

  #once(file, load) {
    if (!this.wanted.has(file)) this.wanted.set(file, this.#fetch(file, load));
    return this.wanted.get(file);
  }

  async #fetch(file, load) {
    const cut = file.lastIndexOf("/"), folder = file.slice(0, cut), name = file.slice(cut + 1);
    const saved = (await this.#files(folder)).get(name);
    if (saved) return saved;
    if (this.stopped) throw this.stopped;
    try {
      if (!game.user.can("FILES_UPLOAD")) throw new SpriteError("permission");
      const bytes = await load();
      if (this.stopped) throw this.stopped;
      return await this.#save(folder, name, bytes);
    } catch (err) {
      const error = err instanceof SpriteError ? err : new SpriteError("save", err?.message);
      if (error.reason !== "missing") this.stopped ??= error;
      throw error;
    }
  }

  async #download(path) {
    let response, bytes;
    try {
      // Only the picture's address goes out: no cookies, no referring page.
      response = await fetch(spriteUrl(this.commit, path), { credentials: "omit", referrerPolicy: "no-referrer", signal: globalThis.AbortSignal.timeout(TIMEOUT) });
      if (response.ok) bytes = new Uint8Array(await response.arrayBuffer());
    } catch (err) { throw new SpriteError("offline", err?.message); }
    if (response.status === 404) throw new SpriteError("missing", path);
    if (!bytes || !imageType(bytes)) throw new SpriteError("offline", `HTTP ${response.status}`);
    return bytes;
  }

  /** Files already saved in one of our folders (none if it doesn't exist or can't be read). */
  #files(folder) {
    if (!this.folders.has(folder)) this.folders.set(folder, (async () => {
      const files = new Map();
      try {
        const listing = await picker().browse("data", `${this.root}/${folder}`);
        files.found = true;
        for (const f of listing.files ?? []) files.set(decodeURIComponent(f.split("?")[0].split("/").pop()), f);
      } catch { /* not there yet */ }
      return files;
    })());
    return this.folders.get(folder);
  }

  async #save(folder, name, bytes) {
    const files = await this.#files(folder);
    if (!files.found) await (files.made ??= this.#makeFolder(folder));
    const type = name.split(".").pop().toLowerCase();
    const file = new File([bytes], name, { type: `image/${type}` });
    const result = await picker().upload("data", `${this.root}/${folder}`, file, {}, { notify: false });
    if (!result?.path) throw new SpriteError("save", result?.message);
    files.set(name, result.path);
    return result.path;
  }

  /** Create a folder and the ones above it; ones that exist already refuse, which is fine. */
  async #makeFolder(folder) {
    let path = this.root;
    const make = (p) => picker().createDirectory("data", p).catch(() => null);
    await (this.rootMade ??= make(path));
    for (const part of folder.split("/")) await make(path = `${path}/${part}`);
  }
}

/** Run a task over a list, a few at a time. */
export async function pooled(list, task) {
  const queue = [...list.entries()], out = [];
  await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, async () => {
    for (let next; (next = queue.shift());) out[next[0]] = await task(next[1]);
  }));
  return out;
}

export const texture = (src, prefix) => ({ [`${prefix}.src`]: src, [`${prefix}.fit`]: ART.fit, [`${prefix}.scaleX`]: ART.scale, [`${prefix}.scaleY`]: ART.scale });

/** The change that gives an actor its picture: only where the default icon still stands. */
export function artUpdate(actor, src) {
  return {
    _id: actor.id,
    ...(isDefaultArt(actor.img) ? { img: src } : {}),
    ...(isDefaultArt(actor.prototypeToken?.texture?.src) ? texture(src, "prototypeToken.texture") : {})
  };
}

/** The same for the actors' tokens already on the scenes. */
async function updatePlacedTokens(sources) {
  for (const scene of game.scenes ?? []) {
    const updates = [...(scene.tokens ?? [])]
      .filter(d => sources.has(d.actorId) && isDefaultArt(d.texture?.src) && d.isOwner)
      .map(d => ({ _id: d.id, ...texture(sources.get(d.actorId), "texture") }));
    if (updates.length) await scene.updateEmbeddedDocuments("Token", updates, { mfSystem: true, animate: false });
  }
}

/** What the import keeps on the actor, so its picture can be looked up later whatever it's renamed to. */
export const spriteFlags = ({ chassis, name, kind } = {}) => ({ "mech-foundry": { [FLAG]: { chassis, name, kind } } });

/**
 * Give units their MegaMek pictures. `icons` maps actor ids to pictures that
 * came inside the unit files. Never throws; warns once if some couldn't be
 * had. Returns { done, failed, skipped, reason }.
 */
export async function applySprites(actors, { icons = new Map() } = {}) {
  const units = actors.filter(a => a && SPRITE_TYPES.has(a.type) && a.isOwner && needsArt(a));
  const result = { done: 0, failed: 0, skipped: actors.length - units.length, reason: null };
  if (!units.length) return result;
  try {
    const { commit, index } = await loadLibrary();
    const store = new SpriteStore(commit);
    for (let i = 0; i < units.length; i += BATCH) {
      const sources = new Map();
      await pooled(units.slice(i, i + BATCH), async (actor) => {
        try {
          const query = actor.flags?.["mech-foundry"]?.[FLAG] ?? actorSpriteQuery(actor);
          const own = icons.has(actor.id) ? await store.embedded(icons.get(actor.id)) : null;
          sources.set(actor.id, own ?? await store.get(findSprite(query, index).path));
        } catch (err) {
          result.failed++;
          result.reason ??= err.reason ?? "save";
          if (err.reason !== "permission") console.warn(`mech-foundry | no MegaMek picture for ${actor.name}: ${err.message}`);
        }
      });
      // Looked at again here: somebody may have picked an image, or deleted the unit, meanwhile.
      const updates = units.filter(a => sources.has(a.id) && (game.actors?.has?.(a.id) ?? true) && needsArt(a)).map(a => artUpdate(a, sources.get(a.id)));
      if (updates.length) await Actor.updateDocuments(updates);
      result.done += updates.length;
      await updatePlacedTokens(sources);
    }
  } catch (err) {
    console.warn("mech-foundry | MegaMek pictures", err);
    result.failed = units.length - result.done;
    result.reason ??= "save";
  }
  if (result.failed) ui.notifications.warn(t("Failed", { failed: result.failed, total: units.length, reason: t(`Reason.${result.reason}`) }));
  else if (result.done && Number(game.settings.get("mech-foundry", "tokenFacingOffset"))) ui.notifications.warn(t("FacesUp"));
  return result;
}

/** Fetch pictures for units already in the world (those still on the default icon). */
export async function fetchSpritesForWorld() {
  const units = [...game.actors].filter(a => SPRITE_TYPES.has(a.type) && a.isOwner && needsArt(a));
  if (!units.length) { ui.notifications.info(t("NoneNeeded")); return null; }
  ui.notifications.info(t("Fetching", { count: units.length }));
  const result = await applySprites(units);
  if (result.done) ui.notifications.info(t("Done", { count: result.done }));
  return result;
}

/** "Fetch MegaMek picture" in a unit's right-click menu in the Actors tab. */
export function registerSprites() {
  Hooks.on("getActorContextOptions", (app, options) => {
    if (app instanceof foundry.applications.sidebar.apps.Compendium) return;
    options.push({
      label: "MECHFOUNDRY.Sprites.Fetch", icon: "fa-solid fa-image", group: "system",
      visible: (li) => {
        const actor = game.actors.get(li.dataset.entryId);
        return !!actor && SPRITE_TYPES.has(actor.type) && actor.isOwner && needsArt(actor);
      },
      onClick: (event, li) => { applySprites([game.actors.get(li.dataset.entryId)]); }
    });
  });
}
