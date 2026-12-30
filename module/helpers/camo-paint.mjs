/**
 * Painting units: draws a camouflage over their MegaMek pictures in the
 * browser, saves the result in the world's folder (megamek-sprites/painted)
 * and makes it their image and token art. The plain picture stays, and the
 * unit remembers both (flags.mech-foundry.camo = { path, color, name, plain }),
 * so camouflage can be changed or taken off. Images somebody chose are left alone.
 */
import { boxCamo, camoFolder, cleanCamo, paintPixels, sameCamo } from "./unit-camo.mjs";
import { SPRITE_TYPES, SpriteError, SpriteStore, isDefaultArt, loadLibrary, pooled, spriteUrl, texture } from "./megamek-sprites.mjs";
import { actorSpriteQuery, findSprite } from "./unit-sprites.mjs";
import { blockTree } from "./locations.mjs";
import { updateRoster } from "./roster.mjs";

const TIMEOUT = 10000, BATCH = 25;
const OURS = /(^|\/)megamek-sprites\//, PAINTED = /(^|\/)megamek-sprites\/painted\//;
const flagOf = (actor) => actor?.flags?.["mech-foundry"] ?? {};
/** May this picture be replaced: the default icon, or one of MegaMek's? */
const open = (src) => isDefaultArt(src) || OURS.test(src);
const tokenSrc = (actor) => (actor.isToken ? actor.token : actor.prototypeToken)?.texture?.src;

/** Can this unit be painted by this user? */
export const paintable = (actor) => !!actor && SPRITE_TYPES.has(actor.type) && !actor.pack && !!actor.isOwner && (open(actor.img) || open(tokenSrc(actor)));
/** The unit's camouflage, or null. */
export const camoOf = (actor) => cleanCamo(flagOf(actor).camo);

/* ------------------------------------------------------------------ */
/*  Pixels                                                              */
/* ------------------------------------------------------------------ */

let patterns = null;
/** The pattern list (45 kB), loaded when it is first needed: { commit, lines }. */
export const loadPatterns = () => patterns ??= import("../data/camo.mjs").then(m => ({ commit: m.CAMO_COMMIT, lines: m.CAMO_LINES })).catch(err => { patterns = null; throw err; });
const patternUrl = (commit, path) => `https://raw.githubusercontent.com/MegaMek/mm-data/${commit}/data/images/camo/${path.split("/").map(encodeURIComponent).join("/")}`;

const canvasOf = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });

/** A picture's pixels (ImageData). */
export async function loadPixels(url) {
  let blob;
  try {
    const outside = /^https?:/.test(url) && !url.startsWith(globalThis.location?.origin ?? "\0");
    const response = await fetch(url, { ...(outside ? { credentials: "omit", referrerPolicy: "no-referrer" } : {}), signal: globalThis.AbortSignal.timeout(TIMEOUT) });
    if (!response.ok) throw new SpriteError(response.status === 404 ? "missing" : "offline", `HTTP ${response.status} for ${url}`);
    blob = await response.blob();
  } catch (err) { throw err instanceof SpriteError ? err : new SpriteError("offline", err?.message); }
  const bitmap = await globalThis.createImageBitmap(blob);
  const ctx = canvasOf(bitmap.width, bitmap.height).getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
}

const seen = new Map(); // pattern path → promise of its pixels
export function patternPixels(path) {
  if (!seen.has(path)) seen.set(path, loadPatterns().then(({ commit }) => loadPixels(patternUrl(commit, path))).catch(err => { seen.delete(path); throw err; }));
  return seen.get(path);
}

/** A copy of a picture in a camouflage (or as it is). */
export async function paintedPixels(pixels, camo) {
  const copy = new globalThis.ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), c = cleanCamo(camo);
  return c ? paintPixels(copy, c.color ? { color: c.color } : { pattern: await patternPixels(c.path) }) : copy;
}

async function pngBytes(pixels) {
  const canvas = canvasOf(pixels.width, pixels.height);
  canvas.getContext("2d").putImageData(pixels, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

/* ------------------------------------------------------------------ */
/*  A unit's plain picture                                              */
/* ------------------------------------------------------------------ */

/** The unpainted picture it has in this world, or null. */
function plainHere(actor) {
  return [flagOf(actor).camo?.plain, actor.img, tokenSrc(actor)].find(src => src && OURS.test(src) && !PAINTED.test(src)) ?? null;
}
async function spritePath(actor) {
  const { index } = await loadLibrary();
  return findSprite(flagOf(actor).megamekSprite ?? actorSpriteQuery(actor), index).path;
}
/** Where to look at a unit's plain picture without saving anything. */
export async function plainUrl(actor) {
  return plainHere(actor) ?? spriteUrl((await loadLibrary()).commit, await spritePath(actor));
}

/* ------------------------------------------------------------------ */
/*  Painting                                                            */
/* ------------------------------------------------------------------ */

/** "worlds/x/megamek-sprites/meks/atlas.png" in a camouflage: "painted/clans--wolf-jpg/meks--atlas.png". */
export function paintedFile(plain, camo) {
  const inside = decodeURIComponent(plain.split("?")[0].split("megamek-sprites/").pop());
  return `painted/${camoFolder(camo)}/${inside.replace(/\.\w+$/, "").replaceAll("/", "--")}.png`;
}

/** What changes on a document's texture: only the picture, unless it still had the default icon. */
const art = (src, was, prefix) => !open(was) ? {} : isDefaultArt(was) ? texture(src, prefix) : { [`${prefix}.src`]: src };

/**
 * Paint units (camo null: back to the plain picture). A unit that is a token of
 * its own is painted by itself; any other with its tokens on the scenes, except
 * those that have been given another picture. Never throws. Returns
 * { done, skipped, failed, reason }.
 */
export async function paintUnits(actors, camo) {
  const all = [...new Set(actors.filter(Boolean))], units = all.filter(paintable), c = cleanCamo(camo);
  const result = { done: 0, skipped: all.length - units.length, failed: 0, reason: null };
  try {
    const store = new SpriteStore((await loadLibrary()).commit), pixels = new Map();
    const plainPixels = (src) => { if (!pixels.has(src)) pixels.set(src, loadPixels(src)); return pixels.get(src); };
    for (let i = 0; i < units.length; i += BATCH) {
      const ready = [];
      await pooled(units.slice(i, i + BATCH), async (actor) => {
        try {
          const plain = plainHere(actor) ?? await store.get(await spritePath(actor));
          const src = c ? await store.keep(paintedFile(plain, c), async () => pngBytes(await paintedPixels(await plainPixels(plain), c))) : plain;
          ready.push({ actor, src, flag: { path: c?.path ?? null, color: c?.color ?? null, name: c?.name ?? null, plain } });
        } catch (err) {
          result.failed++;
          result.reason ??= err.reason ?? "save";
          console.warn(`mech-foundry | ${actor.name} couldn't be painted: ${err.message}`);
        }
      });
      await save(ready.filter(r => paintable(r.actor)), result);
    }
  } catch (err) {
    console.error("mech-foundry | camouflage", err);
    result.failed = units.length - result.done;
    result.reason ??= "save";
  }
  return result;
}

async function save(ready, result) {
  const world = ready.filter(r => !r.actor.isToken && (game.actors?.has?.(r.actor.id) ?? true)), before = new Map(world.map(r => [r.actor.id, { ...r, was: new Set([r.actor.img, tokenSrc(r.actor)]) }]));
  const change = ({ actor, src, flag }) => ({ ...(open(actor.img) ? { img: src } : {}), "flags.mech-foundry.camo": flag });
  if (world.length) await Actor.updateDocuments(world.map(r => ({ _id: r.actor.id, ...change(r), ...art(r.src, tokenSrc(r.actor), "prototypeToken.texture") })));
  for (const scene of game.scenes ?? []) {
    const updates = [...(scene.tokens ?? [])].filter(d => { const r = before.get(d.actorId), src = d.texture?.src; return r && d.isOwner && (isDefaultArt(src) || (OURS.test(src) && r.was.has(src))); })
      .map(d => ({ _id: d.id, ...art(before.get(d.actorId).src, d.texture.src, "texture") }));
    if (updates.length) await scene.updateEmbeddedDocuments("Token", updates, { mfSystem: true, animate: false });
  }
  for (const r of ready.filter(x => x.actor.isToken)) {
    const token = r.actor.token, upd = art(r.src, token.texture?.src, "texture");
    await r.actor.update(change(r));
    if (Object.keys(upd).length) await token.update(upd, { mfSystem: true, animate: false });
  }
  result.done += ready.length;
}

/* ------------------------------------------------------------------ */
/*  Company units                                                       */
/* ------------------------------------------------------------------ */

const actorsIn = (boxes) => [...new Set(boxes.flatMap(b => b.units ?? []).map(u => game.actors.get(u.actorId)).filter(Boolean))];
/** The actors of a company unit and every unit below it. */
export const boxActors = (company, id) => actorsIn(blockTree(company.system.mtoe ?? [], id));

/** Note a camouflage on a company unit; the units below take it over. */
export async function setBoxCamo(company, id, camo) {
  await updateRoster(company, ({ boxes }) => {
    const tree = blockTree(boxes, id);
    for (const b of tree) b.camo = b.id === id ? cleanCamo(camo) : null;
    return tree.length > 0;
  });
}

/** Units in a company unit (and below) that don't wear its camouflage: [{ camo, actors }]. */
export function camoDue(company, id) {
  const boxes = company.system.mtoe ?? [], out = [];
  for (const box of blockTree(boxes, id)) {
    const camo = boxCamo(boxes, box.id), actors = camo ? actorsIn([box]).filter(a => paintable(a) && !sameCamo(flagOf(a).camo, camo)) : [];
    if (actors.length) out.push({ camo, actors });
  }
  return out;
}
