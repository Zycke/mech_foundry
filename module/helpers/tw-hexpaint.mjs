/**
 * The terrain painter's hexes (module/apps/terrain-painter.mjs is its window):
 * a grid of 30 m hexes laid over a scene, what is painted on each, and how that
 * becomes ordinary Mech Foundry Terrain regions and back.
 *
 * Every hex has four layers – ground, elevation, structure, condition – and each
 * holds one thing. Hexes with the same thing on a layer make one region, except
 * buildings and bridges, which are one region each (their CF and collapse are
 * their own), and fires, one per patch. The regions are the record: a painted
 * region carries the list of its hexes, and its behaviour says what they are,
 * so a building the game turned to rubble is rubble in the painter as well.
 *
 * Hexes are flat-topped, like the six facings. Corners sit on a whole-number
 * lattice (x in half radii, y in half hexes), so shared edges match exactly.
 */
import { TERRAIN_BEHAVIOR, TERRAIN_TYPES, regionHas, terrainRegions } from "./tw-terrain.mjs";
import { regionCentre } from "./tw-buildings.mjs";

const num = (v) => Number(v) || 0;
const SQRT3 = Math.sqrt(3);

/* -------------------------------------------- */
/*  What can be painted                         */
/* -------------------------------------------- */

/** The layers, the terrain on each, and the settings a terrain has besides its type. */
export const LAYERS = {
  ground: { label: "Ground", types: ["rough", "ultraRough", "rubble", "ultraRubble", "lightWoods", "heavyWoods", "ultraWoods", "lightJungle", "heavyJungle", "ultraJungle",
    "fields", "water", "swamp", "quicksand", "mud", "sand", "tundra", "magmaCrust", "magma", "hazardousLiquid"] },
  elevation: { label: "Elevation", types: ["clear"] },
  structure: { label: "Structure", types: ["paved", "bridge", "building", "industrial", "fortified"] },
  condition: { label: "Condition", types: ["thinSnow", "deepSnow", "ice", "rapids", "torrent", "fire", "lightSmoke", "heavySmoke"] }
};
export const LAYER_KEYS = Object.keys(LAYERS);
/** Settings by terrain: { field: { label, min, max, initial } } or a list of choices. */
export const SETTINGS = {
  water: { depth: { label: "Depth (levels)", min: 1, max: 10, initial: 1 } },
  hazardousLiquid: { depth: { label: "Depth (levels)", min: 0, max: 10, initial: 0 } },
  clear: { level: { label: "Level (6 m each)", min: -10, max: 30, initial: 1 } },
  bridge: { level: { label: "Deck level", min: -10, max: 30, initial: 0 }, cf: { label: "CF", min: 1, max: 1000, initial: 60 } },
  building: { height: { label: "Height (levels)", min: 1, max: 30, initial: 2 }, buildingClass: { label: "Class", choices: { light: "Light", medium: "Medium", heavy: "Heavy", hardened: "Hardened" }, initial: "medium" }, cf: { label: "CF", min: 1, max: 1000, initial: 40 } },
  industrial: { height: { label: "Height (levels)", min: 1, max: 10, initial: 2 } }
};
/** One region each, whatever their neighbours are. */
const SINGLE = new Set(["building", "bridge"]);
/** Seen by the players: what changes in play, not what the map art shows anyway. */
const SHOWN = new Set(["fire", "lightSmoke", "heavySmoke"]);

/** The layer a terrain belongs on, or ''. (Rubble also stays on the structure layer once a building is.) */
export const layerOf = (terrain) => LAYER_KEYS.find(l => LAYERS[l].types.includes(terrain)) ?? (terrain === "brokenIce" ? "condition" : "");

/** A thing to paint with its settings filled in and held to their limits: { terrain, … }, or null for a level of 0. */
export function thing(terrain, values = {}) {
  const out = { terrain };
  for (const [k, s] of Object.entries(SETTINGS[terrain] ?? {})) {
    const v = values[k];
    if (s.choices) out[k] = s.choices[v] ? v : s.initial;
    else out[k] = Math.max(s.min, Math.min(s.max, Math.round(v === undefined || v === "" || !Number.isFinite(Number(v)) ? s.initial : Number(v))));
  }
  return terrain === "clear" && !out.level ? null : out;
}
const same = (a, b) => !!a && !!b && a.terrain === b.terrain && (a.id ?? "") === (b.id ?? "") && Object.keys(SETTINGS[a.terrain] ?? {}).every(k => a[k] === b[k]);
/** "Water, depth 2", "Level 3", "Building: medium, 2 levels, CF 40". */
export function thingName(t) {
  if (!t) return "";
  const label = TERRAIN_TYPES[t.terrain]?.label ?? t.terrain;
  if (t.terrain === "clear") return `Level ${t.level > 0 ? "+" : "−"}${Math.abs(t.level)}`;
  if (t.terrain === "water" || (t.terrain === "hazardousLiquid" && t.depth)) return `${label}, depth ${t.depth}`;
  if (t.terrain === "building") return `${label}: ${t.buildingClass}, ${t.height} level${t.height === 1 ? "" : "s"}, CF ${t.cf}`;
  if (t.terrain === "bridge") return `${label}: deck level ${t.level}, CF ${t.cf}`;
  return t.terrain === "industrial" ? `${label}, ${t.height} level${t.height === 1 ? "" : "s"}` : label;
}

/* -------------------------------------------- */
/*  The grid                                    */
/* -------------------------------------------- */

/** A grid of flat-topped hexes `px` across over a rectangle. Hexes are "col,row"; odd columns sit half a hex lower. */
export function hexGrid({ px, x, y, width, height }) {
  const R = px / SQRT3, dx = 1.5 * R, cols = Math.ceil(width / dx) + 1, rows = Math.ceil(height / px) + 1;
  const parse = (key) => key.split(",").map(Number), key = (c, r) => `${c},${r}`;
  const centre = (k) => { const [c, r] = parse(k); return { x: x + c * dx, y: y + (r + (c & 1) / 2) * px }; };
  const inside = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows && y + (r + (c & 1) / 2) * px - px / 2 < y + height && x + c * dx - R < x + width;
  /** Corners on the lattice, clockwise from the right. */
  const lattice = (k) => { const [c, r] = parse(k), X = 3 * c, Y = 2 * r + (c & 1); return [[X + 2, Y], [X + 1, Y + 1], [X - 1, Y + 1], [X - 2, Y], [X - 1, Y - 1], [X + 1, Y - 1]]; };
  const point = ([X, Y]) => ({ x: Math.round((x + X * R / 2) * 10) / 10, y: Math.round((y + Y * px / 2) * 10) / 10 });
  return {
    px, x, y, width, height, cols, rows, centre, lattice, point, corners: (k) => lattice(k).map(point),
    /** Every hex that touches the rectangle. */
    all() { const out = []; for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) if (inside(c, r)) out.push(key(c, r)); return out; },
    has: (k) => inside(...parse(k)),
    /** The hex at a point, or null off the map. */
    at(p) {
      const c0 = Math.round((p.x - x) / dx);
      let best = null;
      for (const c of [c0 - 1, c0, c0 + 1]) {
        const r = Math.round((p.y - y) / px - (((c % 2) + 2) % 2) / 2), q = { x: x + c * dx, y: y + (r + (((c % 2) + 2) % 2) / 2) * px }, d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
        if (!best || d < best.d) best = { d, c, r };
      }
      return inside(best.c, best.r) ? key(best.c, best.r) : null;
    },
    neighbours(k) {
      const [c, r] = parse(k), o = c & 1;
      return [[c, r - 1], [c + 1, r - 1 + o], [c + 1, r + o], [c, r + 1], [c - 1, r + o], [c - 1, r - 1 + o]].filter(([a, b]) => inside(a, b)).map(([a, b]) => key(a, b));
    },
    /** A brush of `size` hexes: 1 the hex, 2 with its neighbours, 3 with theirs. */
    brush(k, size = 1) {
      const out = new Set([k]);
      let edge = [k];
      for (let i = 1; i < size; i++) { const next = []; for (const h of edge) for (const n of this.neighbours(h)) if (!out.has(n)) { out.add(n); next.push(n); } edge = next; }
      return [...out];
    },
    /** The hexes a stroke passes from one point to the next. */
    between(a, b) {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (px / 3))), out = new Set();
      for (let i = 0; i <= n; i++) { const k = this.at({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }); if (k) out.add(k); }
      return [...out];
    }
  };
}

/** Hexes joined up: [[key …] …]. */
export function patches(keys, grid) {
  const left = new Set(keys), out = [];
  for (const start of keys) {
    if (!left.delete(start)) continue;
    const patch = [start];
    for (let i = 0; i < patch.length; i++) for (const n of grid.neighbours(patch[i])) if (left.delete(n)) patch.push(n);
    out.push(patch);
  }
  return out;
}

/**
 * The outline of a set of hexes as region shapes: polygons, and holes. Inner
 * edges cancel out; what is left runs in loops (three hexes meet at a corner, so
 * a loop never touches itself). Largest first: Foundry adds and cuts in order.
 */
export function outlineShapes(keys, grid) {
  const id = (p) => `${p[0]},${p[1]}`, out = new Map(); // corner → [corner it leads to]
  const has = new Set();
  for (const k of keys) { const c = grid.lattice(k); for (let i = 0; i < 6; i++) has.add(`${id(c[i])}>${id(c[(i + 1) % 6])}`); }
  for (const e of has) { const [a, b] = e.split(">"); if (!has.has(`${b}>${a}`)) out.set(a, b); }
  const shapes = [];
  while (out.size) {
    const start = out.keys().next().value, pts = [];
    let at = start;
    do { pts.push(at.split(",").map(Number)); const next = out.get(at); out.delete(at); at = next; } while (at !== start && at !== undefined);
    const p = pts.map(grid.point), area = p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]; return t + a.x * b.y - b.x * a.y; }, 0) / 2;
    shapes.push({ area, points: p.flatMap(q => [q.x, q.y]) });
  }
  return shapes.sort((a, b) => Math.abs(b.area) - Math.abs(a.area)).map(s => ({ type: "polygon", points: s.points, hole: s.area < 0 }));
}

/* -------------------------------------------- */
/*  Painted hexes                               */
/* -------------------------------------------- */

/** What is painted: hex → { ground, elevation, structure, condition }, each a thing or absent. */
export class HexPaint {
  constructor(entries = []) { this.hexes = new Map(entries); }
  get(k) { return this.hexes.get(k) ?? {}; }
  /** Put a thing on a layer (null: take it off). Returns whether anything changed. */
  set(k, layer, t) {
    const was = this.hexes.get(k) ?? {};
    if (t ? same(was[layer], t) : !was[layer]) return false;
    const now = { ...was };
    if (t) now[layer] = { ...t }; else delete now[layer];
    if (Object.keys(now).length) this.hexes.set(k, now); else this.hexes.delete(k);
    return true;
  }
  /** Joined hexes with the same thing on a layer as this one (or nothing). */
  area(k, layer, grid) {
    const t = this.get(k)[layer], out = new Set([k]), todo = [k], like = (h) => { const o = this.get(h)[layer]; return t ? same(o, t) : !o; };
    for (const h of todo) for (const n of grid.neighbours(h)) if (!out.has(n) && like(n)) { out.add(n); todo.push(n); }
    return [...out];
  }
  /** The regions this makes: [{ layer, thing, hexes }]. */
  regions(grid) {
    const groups = new Map();
    for (const [k, h] of this.hexes) for (const layer of LAYER_KEYS) {
      const t = h[layer];
      if (!t) continue;
      const id = `${layer}|${t.terrain}|${t.id ?? ""}|${Object.keys(SETTINGS[t.terrain] ?? {}).map(s => t[s]).join("|")}`;
      if (!groups.has(id)) groups.set(id, { layer, thing: t, hexes: [] });
      groups.get(id).hexes.push(k);
    }
    // Fires spread from the middle of their region: one for each patch.
    return [...groups.values()].flatMap(g => g.thing.terrain === "fire" ? patches(g.hexes, grid).map(hexes => ({ ...g, hexes })) : [g]);
  }
}
export const isSingle = (terrain) => SINGLE.has(terrain);

/* -------------------------------------------- */
/*  Regions ↔ hexes                             */
/* -------------------------------------------- */

const paintOf = (region) => region?.flags?.["mech-foundry"]?.paint ?? null;
const behaviorOf = (region) => [...(region?.behaviors ?? [])].find(b => b.type === TERRAIN_BEHAVIOR) ?? null;
const near = (a, b) => Math.abs(num(a) - num(b)) < 0.5;
/** Was the region painted on this very grid (the scene's scale or place may have changed since)? */
const fits = (p, grid) => Array.isArray(p?.hexes) && near(p.px, grid.px) && near(p.x, grid.x) && near(p.y, grid.y);

/** What a painted region stands for now, by its behaviour. */
function thingOf(region, id = "") {
  const s = behaviorOf(region)?.system ?? {}, t = { terrain: s.terrain };
  for (const k of Object.keys(SETTINGS[s.terrain] ?? {})) t[k] = s[k];
  // (A building that came down keeps its own region too.)
  if (id || SINGLE.has(s.terrain)) t.id = id || region.id;
  return t;
}

/** The painted regions of a scene: [{ region, layer, thing, hexes }]. */
export function paintedRegions(scene, grid) {
  const out = [];
  for (const region of scene?.regions ?? []) {
    const p = paintOf(region);
    if (!fits(p, grid) || !behaviorOf(region) || !LAYERS[p.layer]) continue;
    out.push({ region, layer: p.layer, thing: thingOf(region, p.id), hexes: p.hexes });
  }
  return out;
}
/** Read the scene's painted hexes. */
export function readPaint(scene, grid) {
  const paint = new HexPaint();
  for (const r of paintedRegions(scene, grid)) for (const k of r.hexes) paint.set(k, r.layer, r.thing);
  return paint;
}

const sameHexes = (a, b) => { if (a.length !== b.length) return false; const s = new Set(a); return b.every(k => s.has(k)); };

/** A region's name in the sidebar and legend. */
const regionName = (t) => t.terrain === "building" ? `Building (${t.buildingClass}, CF ${t.cf})` : t.terrain === "bridge" ? `Bridge (CF ${t.cf})` : thingName(t);

/**
 * What to do to the scene's regions so that they match the paint:
 * { create: [data], update: [data], remove: [id] }. A region that keeps its
 * thing keeps its behaviour, and with it the damage a building has taken.
 */
export function planRegions(paint, scene, grid) {
  const old = paintedRegions(scene, grid), left = new Set(old), out = { create: [], update: [], remove: [] };
  const vis = (t) => SHOWN.has(t.terrain) ? CONST.REGION_VISIBILITY?.ALWAYS ?? 2 : CONST.REGION_VISIBILITY?.LAYER ?? 0;
  for (const g of paint.regions(grid)) {
    const set = new Set(g.hexes), mates = [...left].filter(o => o.layer === g.layer && same(o.thing, g.thing));
    // Of several like it (fires), the one it shares most hexes with.
    const was = mates.map(o => ({ o, n: o.hexes.filter(k => set.has(k)).length })).sort((a, b) => b.n - a.n).find(x => x.n || g.thing.terrain !== "fire")?.o;
    const flag = { layer: g.layer, hexes: g.hexes, px: grid.px, x: grid.x, y: grid.y, ...(g.thing.id ? { id: g.thing.id } : {}) };
    if (was) {
      left.delete(was);
      if (!sameHexes(was.hexes, g.hexes)) out.update.push({ _id: was.region.id, shapes: outlineShapes(g.hexes, grid), "flags.mech-foundry.paint": flag });
      continue;
    }
    const system = { ...g.thing };
    delete system.id;
    out.create.push({ name: regionName(g.thing), color: TERRAIN_TYPES[g.thing.terrain]?.color ?? "#888888", visibility: vis(g.thing), shapes: outlineShapes(g.hexes, grid), flags: { "mech-foundry": { paint: flag } },
      behaviors: [{ type: TERRAIN_BEHAVIOR, name: TERRAIN_TYPES[g.thing.terrain]?.label ?? "Terrain", system }] });
  }
  out.remove = [...left].map(o => o.region.id);
  return out;
}

/** Terrain regions that were drawn by hand, or painted at another scale (not the fires and smoke of the game). */
export const handDrawn = (scene, grid) => terrainRegions(scene).filter(r => !fits(paintOf(r.region), grid) && !r.region.flags?.["mech-foundry"]?.patch);

/** Put hand-drawn regions onto the hexes: whatever hex's middle they cover, or the one they lie in. Returns the ids of the regions used up. */
export function takeOver(paint, scene, grid) {
  const used = new Set(), all = grid.all();
  for (const r of handDrawn(scene, grid)) {
    let keys = all.filter(k => regionHas(r.region, grid.centre(k)));
    if (!keys.length) { const c = regionCentre(r.region), k = c ? grid.at(c) : null; keys = k ? [k] : []; }
    if (!keys.length) continue;
    const layer = layerOf(r.terrain), deck = r.terrain === "bridge";
    for (const k of keys) {
      if (layer && r.terrain !== "clear") {
        const t = thing(r.terrain, { ...r });
        if (t && SINGLE.has(r.terrain)) t.id = r.region.id;
        paint.set(k, layer, t);
      }
      if (r.level && !deck) paint.set(k, "elevation", thing("clear", { level: r.level }));
    }
    used.add(r.region.id);
  }
  return [...used];
}
