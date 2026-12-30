/**
 * Camouflage for MegaMek's unit pictures. Pure logic, no Foundry globals, so it
 * can run under node (helpers/camo-paint.mjs does the drawing and saving).
 *
 * MegaMek's pictures are grey, and it lays a colour or a pattern over them:
 * every pure grey pixel takes the colour, darkened by the grey; pixels that
 * have a colour of their own (cockpits, muzzle flames) stay (EntityImage.applyColor).
 *
 * A camouflage is { path } (a pattern of data/camo.mjs) or { color: "#rrggbb" }.
 */
import { spriteFile } from "./unit-sprites.mjs";

const HEX = /^#[0-9a-f]{6}$/i;

/** Plain colours to pick from. */
export const COLORS = ["#a83232", "#c8641e", "#d2a01e", "#e6d25a", "#5a7832", "#2d5a2d", "#3c8c78", "#3c6eaa", "#1e2d64", "#6e3c8c", "#b4508c", "#785028", "#aa8c5a", "#dcdcdc", "#787878", "#323232"];

/** The patterns: [{ path, name, faction, group }], group '' for one that lies in the faction's own folder. */
export function camoList(lines) {
  return lines.trim().split("\n").flatMap(line => {
    const [folder, ...files] = line.split("|"), [faction, ...rest] = folder.split("/");
    return files.map(f => ({ path: `${folder}/${f}`, name: f.replace(/\.\w+$/, "").trim(), faction, group: rest[0] ?? "", sub: rest.slice(1).join(" / ") }));
  });
}

/** Factions and their groups with the number of patterns in each: [{ name, count, groups: [{ name, count }] }]. */
export function camoFactions(list) {
  const out = new Map();
  for (const c of list) {
    const f = out.get(c.faction) ?? { name: c.faction, count: 0, groups: new Map() };
    f.count++;
    if (c.group) f.groups.set(c.group, (f.groups.get(c.group) ?? 0) + 1);
    out.set(c.faction, f);
  }
  return [...out.values()].map(f => ({ ...f, groups: [...f.groups].map(([name, count]) => ({ name, count })) }));
}

/** Patterns whose name or folders have every word of a search in them; without one, those of a faction (and group). */
export function camoFind(list, { search = "", faction = "", group = "" } = {}) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) return list.filter(c => { const text = c.path.toLowerCase(); return words.every(w => text.includes(w)); });
  return list.filter(c => c.faction === faction && (!group || c.group === group));
}

/** A stored or picked camouflage made whole: { path, color, name }, or null for none. */
export function cleanCamo(c) {
  if (c?.path) return { path: String(c.path), color: null, name: String(c.path).split("/").pop().replace(/\.\w+$/, "").trim() };
  if (HEX.test(c?.color ?? "")) return { path: null, color: c.color.toLowerCase(), name: c.color.toLowerCase() };
  return null;
}
export const sameCamo = (a, b) => { const x = cleanCamo(a), y = cleanCamo(b); return x?.path === y?.path && x?.color === y?.color; };

/** Folder name for units painted this way. */
export const camoFolder = (camo) => camo.color ? `color-${camo.color.slice(1).toLowerCase()}` : spriteFile(camo.path).replaceAll("/", "--").replace(/\.(\w+)$/, "-$1");

/** Colour a picture in place. `sprite` and `pattern` are { data, width, height } (RGBA); a smaller pattern repeats. */
export function paintPixels(sprite, { pattern = null, color = null }) {
  const { data: d, width: w, height: h } = sprite, one = color ? [1, 3, 5].map(i => Number.parseInt(color.slice(i, i + 2), 16)) : null;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const grey = d[i];
    if (!d[i + 3] || grey !== d[i + 1] || grey !== d[i + 2]) continue;
    const j = one ? 0 : ((y % pattern.height) * pattern.width + x % pattern.width) * 4, from = one ?? pattern.data;
    for (let k = 0; k < 3; k++) d[i + k] = Math.trunc(from[j + k] * grey / 255);
  }
  return sprite;
}

/* ------------------------------------------------------------------ */
/*  Company units                                                       */
/* ------------------------------------------------------------------ */

/** A company unit's camouflage: its own, or that of the nearest unit above it. */
export function boxCamo(boxes, id) {
  const seen = new Set();
  for (let box = boxes.find(b => b.id === id); box && !seen.has(box.id); box = boxes.find(b => b.id === box.parentId)) {
    if (cleanCamo(box.camo)) return cleanCamo(box.camo);
    seen.add(box.id);
  }
  return null;
}
