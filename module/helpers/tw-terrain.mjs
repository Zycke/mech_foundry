/**
 * Map terrain on gridless (metric) scenes, drawn as Scene Regions carrying the
 * system's "Mech Foundry Terrain" region behaviour: a terrain type, a ground
 * level (hills; 1 level = 6 m) and a water depth.
 *
 * - The hex a unit stands in is the terrain under its token's centre. Where
 *   regions overlap their features combine (woods on a level-2 hill).
 * - Terrain along a line is measured in 30 m hexes: each continuous stretch of
 *   a feature counts as round(length ÷ 30 m) hexes, so one counts once the line
 *   is at least half a hex (15 m) inside it. The attacker's and target's own
 *   hexes (the first and last 15 m) are not "between".
 * - Line of sight (Total Warfare; MegaMek LosEffects): intervening light woods
 *   and light smoke count 1 point per hex, heavy woods and heavy smoke 2; 3 or
 *   more points block it. Each hex also adds its points to the to-hit number.
 * - A 'Mech standing in depth 1 water has partial cover and can't fire its leg
 *   weapons; in depth 2+ it is submerged and can't fire at, or be fired at by,
 *   units above the surface.
 * - Conventional infantry are in the open unless they stand in woods, jungle,
 *   rough, rubble, swamp, a building or a fortified position (MegaMek infantryInOpen).
 * - Tactical Operations terrain (jungle, mud, sand, snow, magma, fire, bridges …)
 *   follows MegaMek's Terrain and LosEffects; what the ground does to a unit that
 *   enters or stands in it is in tw-ground.mjs.
 */

import { isShip, landed } from "./tw-ship.mjs";
import { backwardLegs } from "./tw-facing.mjs";
import { lameLegs } from "./tw-movement.mjs";
import { GROUND_HEX_M, metersToHexes, pixelsPerMeter } from "./tw-scale.mjs";
import { waterShot } from "./tw-water.mjs";
import { beastOf } from "./tw-infantry.mjs";

const num = (v) => Number(v) || 0;

export const TERRAIN_BEHAVIOR = "mech-foundry.terrain";
export const LEVEL_M = 6;

/** Terrain types: label and region colour. */
export const TERRAIN_TYPES = {
  clear: { label: "Clear", color: "#9cc47a" },
  paved: { label: "Paved / road", color: "#9a9a9a" },
  bridge: { label: "Bridge", color: "#b9a88a" },
  rough: { label: "Rough", color: "#b08457" },
  ultraRough: { label: "Ultra-rough", color: "#8c6238" },
  rubble: { label: "Rubble", color: "#7d6b5d" },
  ultraRubble: { label: "Ultra-rubble", color: "#5b4c42" },
  lightWoods: { label: "Light woods", color: "#5a9a42" },
  heavyWoods: { label: "Heavy woods", color: "#2e5e26" },
  ultraWoods: { label: "Ultra-heavy woods", color: "#183d14" },
  lightJungle: { label: "Light jungle", color: "#3fa36a" },
  heavyJungle: { label: "Heavy jungle", color: "#1f6b43" },
  ultraJungle: { label: "Ultra-heavy jungle", color: "#0f4429" },
  fields: { label: "Planted fields", color: "#d9c55a" },
  water: { label: "Water", color: "#3d7fc4" },
  rapids: { label: "Rapids", color: "#7fb4e0" },
  torrent: { label: "Torrent", color: "#a9d0f0" },
  swamp: { label: "Swamp", color: "#5f7550" },
  quicksand: { label: "Quicksand", color: "#a08d55" },
  mud: { label: "Mud", color: "#6b4a2f" },
  sand: { label: "Sand", color: "#e0c88a" },
  tundra: { label: "Tundra", color: "#a7b59a" },
  thinSnow: { label: "Thin snow", color: "#f0f4f7" },
  deepSnow: { label: "Deep snow", color: "#ffffff" },
  ice: { label: "Ice", color: "#cfe8f5" },
  brokenIce: { label: "Broken ice", color: "#5f9ec9" },
  magmaCrust: { label: "Magma crust", color: "#7a3b2a" },
  magma: { label: "Liquid magma", color: "#ff5a1f" },
  hazardousLiquid: { label: "Hazardous liquid", color: "#9bd12e" },
  building: { label: "Building", color: "#8a5a44" },
  industrial: { label: "Heavy industrial zone", color: "#777f8c" },
  fortified: { label: "Fortified position", color: "#8f8a5a" },
  fire: { label: "Fire", color: "#ff8c1a" },
  lightSmoke: { label: "Light smoke", color: "#bdbdbd" },
  heavySmoke: { label: "Heavy smoke", color: "#6e6e6e" }
};
/** Woods and jungle by thickness: what they add to the to-hit number a hex; ultra-heavy ones block line of sight. */
const WOODS = { lightWoods: "light", heavyWoods: "heavy", ultraWoods: "ultra", lightJungle: "light", heavyJungle: "heavy", ultraJungle: "ultra" };
const WOODS_POINTS = { light: 1, heavy: 2, ultra: 3 };

/** The region behaviour's data model (null outside Foundry). */
export function defineTerrainBehavior() {
  const Base = globalThis.foundry?.data?.regionBehaviors?.RegionBehaviorType;
  const fields = globalThis.foundry?.data?.fields;
  if (!Base || !fields) return null;
  const { StringField, NumberField } = fields;
  return class TerrainRegionBehaviorType extends Base {
    static LOCALIZATION_PREFIXES = ["MFTERRAIN"];
    static defineSchema() {
      return {
        terrain: new StringField({ required: true, initial: "lightWoods",
          choices: Object.fromEntries(Object.entries(TERRAIN_TYPES).map(([k, t]) => [k, t.label])) }),
        level: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: -20, max: 50 }),
        depth: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0, max: 20 }),
        height: new NumberField({ required: true, nullable: false, initial: 2, integer: true, min: 1, max: 30 }),
        buildingClass: new StringField({ required: true, initial: "medium",
          choices: { light: "Light (CF up to 15)", medium: "Medium (CF 16–40)", heavy: "Heavy (CF 41–90)", hardened: "Hardened (CF 91–150)" } }),
        cf: new NumberField({ required: true, nullable: false, initial: 40, integer: true, min: 1, max: 1000 }),
        damage: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0, max: 1000 })
      };
    }
  };
}

/** Register the behaviour type (init). */
export function registerTerrainBehavior() {
  const T = defineTerrainBehavior();
  if (!T || !globalThis.CONFIG?.RegionBehavior) return;
  CONFIG.RegionBehavior.dataModels[TERRAIN_BEHAVIOR] = T;
  if (CONFIG.RegionBehavior.typeIcons) CONFIG.RegionBehavior.typeIcons[TERRAIN_BEHAVIOR] = "fa-solid fa-tree";
}

/** The scene's terrain regions: [{ region, behavior, terrain, level, depth, height, buildingClass, cf, damage (buildings) }]. */
export function terrainRegions(scene = globalThis.canvas?.scene) {
  const out = [];
  for (const region of scene?.regions ?? []) {
    for (const b of region.behaviors ?? []) {
      if (b.type !== TERRAIN_BEHAVIOR || b.disabled) continue;
      const s = b.system ?? {};
      out.push({ region, behavior: b, terrain: TERRAIN_TYPES[s.terrain] ? s.terrain : "clear", level: num(s.level), depth: Math.max(0, num(s.depth)),
        height: Math.max(1, num(s.height) || 2), buildingClass: ["light", "medium", "heavy", "hardened"].includes(s.buildingClass) ? s.buildingClass : "medium",
        cf: Math.max(1, num(s.cf) || 40), damage: Math.max(0, num(s.damage)) });
    }
  }
  return out;
}

function regionElevation(region) {
  const e = region?.elevation ?? {};
  if (Number.isFinite(e.bottom)) return e.bottom;
  if (Number.isFinite(e.top)) return e.top;
  return 0;
}

/** Is a canvas point inside a region's area (ignoring its elevation band)? */
export function regionHas(region, p) {
  try {
    const tree = region?.polygonTree;
    if (tree?.testPoint) return !!tree.testPoint(p);
  } catch { /* fall through */ }
  const elevation = regionElevation(region);
  try { return !!region.testPoint({ x: p.x, y: p.y, elevation }); } catch { /* older signature */ }
  try { return !!region.testPoint({ x: p.x, y: p.y }, elevation); } catch { return false; }
}

/**
 * What stands at a point: { terrains: string[], woods, smoke ('light'|'heavy'|null),
 * depth (water), level (ground), building, rough, rubble, swamp, paved, ice … }.
 */
export function hexAt(p, regions = terrainRegions()) {
  const hex = { terrains: [], woods: null, jungle: false, smoke: null, depth: 0, level: 0, water: false, rapids: 0, snow: null, magma: null, industrial: 0,
    buildingHeight: 0, buildingRec: null, bridge: null };
  const here = regions.filter(r => regionHas(r.region, p)), levels = [];
  // On a bridge nothing below it matters.
  const deck = here.find(r => r.terrain === "bridge");
  for (const r of deck ? here.filter(x => ["bridge", "lightSmoke", "heavySmoke"].includes(x.terrain)) : here) {
    const t = r.terrain;
    if (!hex.terrains.includes(t)) hex.terrains.push(t);
    const w = WOODS[t];
    if (w && WOODS_POINTS[w] > (WOODS_POINTS[hex.woods] ?? 0)) { hex.woods = w; hex.jungle = /Jungle/.test(t); }
    if (t === "heavySmoke") hex.smoke = "heavy";
    else if (t === "lightSmoke" && hex.smoke !== "heavy") hex.smoke = "light";
    if (t === "water") { hex.water = true; hex.depth = Math.max(hex.depth, r.depth); }
    if (t === "rapids" || t === "torrent") hex.rapids = Math.max(hex.rapids, t === "torrent" ? 2 : 1);
    if (t === "thinSnow" || t === "deepSnow") hex.snow = t === "deepSnow" || hex.snow === "deep" ? "deep" : "thin";
    if (t === "magma" || t === "magmaCrust") hex.magma = t === "magma" || hex.magma === "liquid" ? "liquid" : "crust";
    if (t === "industrial") hex.industrial = Math.max(hex.industrial, r.height);
    if (t === "building" && r.height >= hex.buildingHeight) { hex.buildingHeight = r.height; hex.buildingRec = r; }
    if (r.level) levels.push(r.level);
  }
  // Ground level: the highest hill level here, else the deepest hollow (0 when none is set).
  if (levels.length) hex.level = levels.some(l => l > 0) ? Math.max(...levels) : Math.min(...levels);
  // Craters (tw-ground.mjs digCrater): what grew there is gone, and the ground is lower.
  const pits = here.map(r => r.region.flags?.['mech-foundry']?.crater).filter(Boolean);
  if (pits.length) {
    if (pits.some(c => c.clears)) {
      if (hex.woods && !hex.terrains.includes("rough")) hex.terrains.push("rough");
      hex.woods = null; hex.jungle = false;
      hex.terrains = hex.terrains.filter(t => !WOODS[t] && t !== "fields");
    }
    hex.level = Math.min(hex.level - pits.reduce((t, c) => t + num(c.sink), 0), ...pits.filter(c => Number.isFinite(c.to)).map(c => c.to));
  }
  const has = (t) => hex.terrains.includes(t);
  for (const k of ["building", "mud", "sand", "tundra", "fields", "fortified", "fire", "quicksand", "ultraRough", "ultraRubble"]) hex[k] = has(k);
  if (hex.fire && !hex.smoke) hex.smoke = "light"; // a fire smokes (core rulebook p. 124)
  hex.rough = has("rough") || hex.ultraRough;
  hex.rubble = has("rubble") || hex.ultraRubble;
  hex.swamp = has("swamp") || hex.quicksand;
  hex.hazard = has("hazardousLiquid");
  hex.bridge = deck ?? null;
  hex.paved = has("paved") || !!deck;
  hex.ice = has("ice") && !has("brokenIce");
  return hex;
}

/** How many levels woods, jungle and smoke rise above their ground. */
export const foliageHeight = (hex) => hex?.woods === "ultra" ? 3 : hex?.woods || hex?.smoke ? 2 : 0;

/** "Heavy woods · Level 1", "Water (depth 1)", "Clear". */
export function describeHex(hex) {
  const b = hex.buildingRec;
  const parts = hex.terrains.filter(t => t !== "clear").map(t => t === "water" ? `Water (depth ${hex.depth})`
    : t === "building" && b ? `${b.buildingClass[0].toUpperCase()}${b.buildingClass.slice(1)} building (CF ${Math.max(0, b.cf - b.damage)}, ${b.height} level${b.height === 1 ? "" : "s"})`
    : t === "bridge" && hex.bridge ? `Bridge (CF ${Math.max(0, hex.bridge.cf - hex.bridge.damage)})`
    : TERRAIN_TYPES[t].label);
  if (!parts.length) parts.push("Clear");
  if (hex.level) parts.push(`Level ${hex.level}`);
  return parts.join(" · ");
}

/** Hexes a stretch of `px` counts as: whole hexes, rounding half a hex (15 m) up. */
export function stretchHexes(px, pxPerHex) {
  return Math.floor(px / pxPerHex + 0.5 + 1e-9);
}

/**
 * What lies between two units, not counting either end hex (MegaMek
 * LosEffects, non-diagram rules). Heights are absolute levels: a unit's
 * ground level (+ its elevation) + its height (a standing 'Mech 1, others 0).
 * - A hill or building blocks line of sight where its top is higher than both
 *   units, or higher than the unit it stands next to.
 * - Woods and smoke rise 2 levels above their ground: they only count (and
 *   only add to the to-hit number) where that top would block by the same test.
 *   3+ points of woods / smoke (light 1, heavy 2) block line of sight. Ultra-heavy
 *   woods and jungle rise 3 levels and block it by themselves; planted fields rise 1
 *   and count +1 per 2 hexes (6 block); heavy industrial zones are as tall as they
 *   are set and count +1 each (3 block).
 * - Partial cover: terrain in the hex next to a 'Mech exactly as high as the
 *   'Mech's hip line (its ground + 1) when the other unit is no higher. For the
 *   target that is +1 to-hit (leg hits strike the cover); an attacker with it
 *   can't fire its leg weapons.
 * - Units inside the same building (`sameBuilding`, its behaviour) aren't
 *   blocked by it.
 * Each continuous stretch counts round(length ÷ 30 m) hexes (half a hex counts).
 * @returns {{ lightWoods, heavyWoods, lightSmoke, heavySmoke, points, woodsBlocked,
 *   heightBlocked, blockedBy, blocked, targetCover, attackerCover }}
 */
/** Landed DropShips on the map, those standing on one of `except` left out: [{ x, y, r, top, name }]. */
export function shipsStanding(scene = globalThis.canvas?.scene, except = [], regions = null, pxPerHex = pixelsPerMeter() * GROUND_HEX_M) {
  const out = [];
  for (const t of scene?.tokens ?? []) {
    if (!isShip(t.actor) || !landed(t.actor) || t.hidden) continue;
    const c = tokenCenter(t), r = 1.5 * pxPerHex;
    if (!except.some(p => Math.hypot(p.x - c.x, p.y - c.y) <= r)) out.push({ ...c, r, top: num(hexAt(c, regions ?? []).level) + unitHeight(t.actor) + 1, name: t.name || t.actor.name });
  }
  return out;
}

export function lineTerrain(from, to, { regions = terrainRegions(), pxPerHex = pixelsPerMeter() * GROUND_HEX_M,
  attackerAbs = 1, targetAbs = 1, attackerMech = false, targetMech = false, sameBuilding = null } = {}) {
  const out = { lightWoods: 0, heavyWoods: 0, ultraWoods: 0, lightSmoke: 0, heavySmoke: 0, fields: 0, industrial: 0, points: 0, thickWhy: "", woodsBlocked: false,
    heightBlocked: false, blockedBy: "", blocked: false, targetCover: false, buildingCover: false, attackerCover: false };
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  const start = pxPerHex / 2, end = d - pxPerHex / 2;
  // Landed DropShips block the view (Total Warfare p. 100).
  const ships = shipsStanding(globalThis.canvas?.scene, [from, to], regions, pxPerHex);
  if (!(regions.length || ships.length) || !(pxPerHex > 0) || end <= start) return out;
  const step = Math.max(pxPerHex / GROUND_HEX_M, (end - start) / 4000); // ~1 m
  const maxAbs = Math.max(attackerAbs, targetAbs);
  // Stretches: [class, length] per feature.
  const runs = { woods: [null, 0], smoke: [null, 0], wall: [null, 0], fields: [null, 0], industrial: [null, 0], tcover: [null, 0], acover: [null, 0] };
  const close = (k) => {
    const [cls, len] = runs[k];
    const n = cls ? stretchHexes(len, pxPerHex) : 0;
    if (n) {
      if (k === "woods" || k === "smoke") out[`${cls}${k === "woods" ? "Woods" : "Smoke"}`] += n;
      else if (k === "fields" || k === "industrial") out[k] += n;
      else if (k === "wall") { out.heightBlocked = true; out.blockedBy ||= cls; }
      else if (k === "tcover") { out.targetCover = true; out.buildingCover ||= cls === "building"; }
      else out.attackerCover = true;
    }
    runs[k] = [null, 0];
  };
  const track = (k, cls, seg) => {
    if (runs[k][0] !== cls) close(k);
    if (cls) runs[k] = [cls, runs[k][1] + seg];
  };
  for (let t = start + step / 2; t < end; t += step) {
    const f = t / d;
    const spot = { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }, hex = hexAt(spot, regions), hull = ships.find(s => Math.hypot(s.x - spot.x, s.y - spot.y) <= s.r);
    const seg = Math.min(step, end - (t - step / 2));
    const nextToAttacker = t < pxPerHex * 1.5, nextToTarget = t > d - pxPerHex * 1.5;
    const affects = (el) => el > maxAbs || (nextToAttacker && el > attackerAbs) || (nextToTarget && el > targetAbs);
    // Units inside the same building see each other through it (MegaMek thruBldg).
    const walls = hex.building && !(sameBuilding && hex.buildingRec?.behavior === sameBuilding);
    const top = hex.level + (walls ? hex.buildingHeight : 0);
    track("wall", hull && affects(hull.top) ? "landed DropShip" : affects(top) ? (walls ? "building" : "hill") : null, seg);
    track("woods", affects(hex.level + (hex.woods === "ultra" ? 3 : 2)) ? hex.woods : null, seg);
    // Woods and smoke together count 2 points a hex at most.
    track("smoke", affects(hex.level + 2) && !["heavy", "ultra"].includes(hex.woods) ? (hex.woods && hex.smoke ? "light" : hex.smoke) : null, seg);
    track("fields", hex.fields && affects(hex.level + 1) ? "fields" : null, seg);
    track("industrial", hex.industrial && affects(hex.level + hex.industrial) ? "industrial" : null, seg);
    track("tcover", targetMech && nextToTarget && top === targetAbs && attackerAbs <= targetAbs ? (walls ? "building" : "cover") : null, seg);
    track("acover", attackerMech && nextToAttacker && top === attackerAbs && attackerAbs >= targetAbs ? "cover" : null, seg);
  }
  for (const k of Object.keys(runs)) close(k);
  out.points = out.lightWoods + out.lightSmoke + 2 * (out.heavyWoods + out.heavySmoke);
  out.thickWhy = out.ultraWoods ? "ultra-heavy woods or jungle" : out.points >= 3 ? `${out.points} woods / smoke points; 3 block`
    : out.fields > 5 ? `${out.fields} hexes of planted fields; 6 block` : out.industrial > 2 ? `${out.industrial} hexes of industrial zone; 3 block` : "";
  out.woodsBlocked = !!out.thickWhy;
  out.blocked = out.woodsBlocked || out.heightBlocked;
  if (out.heightBlocked) out.targetCover = out.buildingCover = out.attackerCover = false;
  return out;
}

/* -------------------------------------------- */
/*  Unit heights                                */
/* -------------------------------------------- */

/** A unit's height above its own ground, in levels (a standing 'Mech is 2 levels tall: 1). */
export function unitHeight(actor) {
  if (landed(actor)) return isShip(actor) ? actor.system.shipType === 'dropship_aerodyne' ? 4 : 9 : actor.type === 'small_craft' ? 1 : 0;
  return actor?.type === "mech" && !actor.system?.conditions?.prone ? 1 : beastOf(actor)?.height ?? 0;
}

/** Levels a unit is above the ground: a VTOL / WiGE's elevation, else the token's elevation (6 m a level). A submarine's is 0 or below. */
export function unitElevation(actor, tokenDoc = null) {
  if (actor?.type === "ground_vehicle" && ["vtol", "wige"].includes(actor.system?.movementType)) return Math.max(0, num(actor.system?.elevation));
  if (motiveOf(actor) === "submarine") return Math.min(0, Math.round(num(tokenDoc?.elevation) / LEVEL_M));
  return Math.max(0, Math.floor(num(tokenDoc?.elevation) / LEVEL_M));
}

/** A token's centre on the canvas for a top-left position (default: where it is). */
export function tokenCenter(doc, pos = doc) {
  const size = num(globalThis.canvas?.grid?.size) || 100;
  return { x: num(pos?.x) + (num(doc?.width) || 1) * size / 2, y: num(pos?.y) + (num(doc?.height) || 1) * size / 2 };
}

/**
 * How deep a swimmer is: a submarine as deep as its token's elevation says, troopers
 * with UMU just under the surface. 0 for everyone else, and out of the water.
 */
export function diveDepth(actor, hex, elevation = 0) {
  if (!hex?.water || !(hex.depth > 0) || hex.bridge) return 0;
  const motive = motiveOf(actor);
  return motive === "submarine" ? Math.min(hex.depth, Math.max(0, -num(elevation))) : motive === "umu" && num(elevation) <= 0 ? 1 : 0;
}

/** Is this a ship on the surface: a vessel in the water that isn't diving? */
export const shipAfloat = (actor, hex, elevation = 0) => NAVAL.has(motiveOf(actor)) && !!hex?.water && hex.depth > 0 && !hex.ice && !diveDepth(actor, hex, elevation);

/** The level a unit stands on: ground level + elevation; a 'Mech wading in water stands on the bottom, a swimmer is as deep as it dives. */
export function unitBase(actor, hex, elevation = 0) {
  const dive = diveDepth(actor, hex, elevation);
  if (dive || num(elevation) < 0) return num(hex?.level) - dive;
  const wading = actor?.type === "mech" && hex?.water && hex.depth > 0 && !hex.ice && !elevation;
  return num(hex?.level) + elevation - (wading ? hex.depth : 0);
}

/** Is conventional infantry in this hex in the open (double damage)? */
export function inTheOpen(hex) {
  return !hex?.woods && !hex?.rough && !hex?.rubble && !hex?.swamp && !hex?.building && !hex?.fortified;
}

const LEG_LOC = /^(ll|rl|left leg|right leg)\b/;

const WOODS_MOD = { none: 0, light: 1, heavy: 2, ultra: 3 };

/**
 * Terrain for a ground attack from the map, or null when the scene has no
 * terrain regions or a token is missing:
 * { lightWoods, heavyWoods (intervening woods + smoke), targetWoods ('none'|'light'|'heavy'),
 *   partialCover, solidCover, waterCover, coverWhy, smoke, inOpen, line, attackerHex, targetHex, attackerBase, targetBase,
 *   levelDiff (target − attacker), attackerSubmerged, targetSubmerged, attackerDepth, summary[] }.
 * opts: { regions, pxPerHex, attackerElevation, targetElevation } (levels above ground).
 */
export function mapAttackTerrain(actor, targetActor, from, to, opts = {}) {
  if (!from || !to) return null;
  const regions = opts.regions ?? terrainRegions();
  if (!regions.length && !shipsStanding(globalThis.canvas?.scene, [from, to], regions).length) return null;
  const attackerHex = hexAt(from, regions), targetHex = hexAt(to, regions);
  const mech = (a) => a?.type === "mech";
  const attackerBase = unitBase(actor, attackerHex, num(opts.attackerElevation));
  const targetBase = unitBase(targetActor, targetHex, num(opts.targetElevation));
  const inside = (hex, elev) => hex.buildingRec && num(elev) < hex.buildingRec.height ? hex.buildingRec : null;
  const tIn = inside(targetHex, opts.targetElevation), aIn = inside(attackerHex, opts.attackerElevation);
  const sameBuilding = !!tIn && tIn === aIn;
  const line = lineTerrain(from, to, { regions, pxPerHex: opts.pxPerHex ?? pixelsPerMeter() * GROUND_HEX_M,
    attackerAbs: attackerBase + unitHeight(actor), targetAbs: targetBase + unitHeight(targetActor),
    attackerMech: mech(actor) && unitHeight(actor) > 0, targetMech: mech(targetActor) && unitHeight(targetActor) > 0,
    sameBuilding: sameBuilding ? tIn.behavior : null });
  const cover = (h) => h.woods === "ultra" ? "ultra" : (h.woods === "heavy" || h.smoke === "heavy" || (h.woods && h.smoke)) ? "heavy" : (h.woods || h.smoke) ? "light" : "none";
  // Under water: standing in depth 2, or prone in depth 1 (tw-water.mjs).
  const dives = [diveDepth(actor, attackerHex, num(opts.attackerElevation)), diveDepth(targetActor, targetHex, num(opts.targetElevation))];
  const under = (a, h) => (mech(a) && h.water && !h.ice && h.depth >= (a.system?.conditions?.prone ? 1 : 2)) || dives[a === actor ? 0 : 1] > 0;
  const waterCover = mech(targetActor) && targetHex.water && targetHex.depth === 1 && !targetHex.ice && !under(targetActor, targetHex);
  const res = {
    line, attackerHex, targetHex, attackerBase, targetBase, levelDiff: targetBase - attackerBase,
    lightWoods: line.lightWoods + line.lightSmoke,
    heavyWoods: line.heavyWoods + line.heavySmoke,
    targetWoods: cover(targetHex),
    partialCover: waterCover || line.targetCover,
    // Cover that also stops what is lobbed or guided in: water and buildings (core rulebook p. 70).
    solidCover: waterCover || line.buildingCover,
    waterCover,
    // What smoke adds to the number (an active probe sees through it).
    smoke: line.lightSmoke + 2 * line.heavySmoke + WOODS_MOD[cover(targetHex)] - WOODS_MOD[cover({ ...targetHex, smoke: null })],
    coverWhy: waterCover ? "depth 1 water" : line.targetCover ? "terrain in front of it" : "",
    attackerCover: line.attackerCover,
    // Whatever else counts: { label, value }.
    extras: [
      line.fields > 1 && { label: `Planted fields between ×${line.fields}`, value: Math.floor(line.fields / 2) },
      line.industrial && { label: `Industrial zone between ×${line.industrial}`, value: line.industrial },
      targetHex.fields && ["infantry", "battle_armor"].includes(targetActor?.type) && { label: "Target in planted fields", value: 1 }
    ].filter(Boolean),
    targetFortified: targetHex.fortified,
    inOpen: inTheOpen(targetHex),
    targetBuilding: tIn, sameBuilding,
    attackerDepth: dives[0] || (mech(actor) && attackerHex.water && !attackerHex.ice ? attackerHex.depth : 0),
    targetDepth: dives[1] || (mech(targetActor) && targetHex.water && !targetHex.ice ? targetHex.depth : 0),
    // Ships on the surface: their torpedo tubes are under it, and so is their hull.
    attackerAfloat: shipAfloat(actor, attackerHex, num(opts.attackerElevation)), targetAfloat: shipAfloat(targetActor, targetHex, num(opts.targetElevation)),
    attackerSubmerged: under(actor, attackerHex), targetSubmerged: under(targetActor, targetHex)
  };
  const s = [];
  const between = [
    line.lightWoods && `${line.lightWoods} light woods`, line.heavyWoods && `${line.heavyWoods} heavy woods`,
    line.lightSmoke && `${line.lightSmoke} light smoke`, line.heavySmoke && `${line.heavySmoke} heavy smoke`,
    line.ultraWoods && `${line.ultraWoods} ultra-heavy woods`, line.fields && `${line.fields} planted fields`, line.industrial && `${line.industrial} industrial zone`
  ].filter(Boolean);
  s.push(between.length ? `${between.join(", ")} between` : "open ground between");
  s.push(`target in ${describeHex(targetHex).toLowerCase()}`);
  if (res.levelDiff) s.push(`target ${Math.abs(res.levelDiff)} level${Math.abs(res.levelDiff) === 1 ? "" : "s"} ${res.levelDiff > 0 ? "higher" : "lower"}`);
  if (res.partialCover) s.push(`partial cover (${res.coverWhy})`);
  if (res.targetBuilding && !sameBuilding) {
    const cf = Math.max(0, res.targetBuilding.cf - res.targetBuilding.damage);
    s.push(`target inside a ${res.targetBuilding.buildingClass} building: it absorbs ${Math.ceil(cf / 10)} of each hit (CF ${cf})`);
  } else if (sameBuilding) {
    const share = { heavy: 25, hardened: 50 }[tIn.buildingClass] ?? 0;
    const floors = num(opts.attackerElevation) !== num(opts.targetElevation);
    s.push(targetActor?.type === "infantry" && floors && share ? `both inside the same ${tIn.buildingClass} building, on different floors: it absorbs ${share}% of the damage to the infantry`
      : "both inside the same building: it neither blocks nor shields");
  }
  if (res.attackerCover) s.push("attacker in partial cover (leg weapons can't fire)");
  if (line.heightBlocked) s.push(`line of sight blocked by a ${line.blockedBy}`);
  else if (line.woodsBlocked) s.push(`line of sight blocked (${line.thickWhy})`);
  res.summary = s;
  return res;
}

/** Why the map stops this weapon firing ('' when it doesn't). */
export function terrainRowBlock(map, actor, weapon) {
  if (!map) return "";
  const sea = waterShot(map, actor, weapon), underwater = !!sea?.weapon;
  if (sea?.block) return sea.block;
  if (map.line.heightBlocked && !underwater) return `no line of sight (a ${map.line.blockedBy} between is too high)`;
  if (map.line.woodsBlocked && !underwater) return `no line of sight (between: ${map.line.thickWhy})`;
  const leg = LEG_LOC.test(String(weapon?.location ?? "").trim().toLowerCase());
  if (leg && actor?.type === "mech" && actor.system?.conditions?.hullDown) return "leg weapons can't fire while hull down";
  if (actor?.type === "ground_vehicle" && actor.system?.conditions?.hullDown && /^(f|front|fr)$/i.test(String(weapon?.location ?? "").trim())) return "a hull-down vehicle's front weapons can't fire";
  if (leg && map.attackerCover && !underwater) return "leg weapons can't fire from partial cover";
  return "";
}

/* -------------------------------------------- */
/*  Movement: terrain costs along a path        */
/* -------------------------------------------- */

/** Are these troopers flying (VTOL movement, their token above the ground)? */
const aloft = (actor) => num(actor.system?.movement?.vtol) > 0 && num((actor.token ?? actor.getActiveTokens?.()[0]?.document)?.elevation) > 0;

/** How a unit moves over terrain: mech, proto, tracked, wheeled, hover, vtol, wige, naval, hydrofoil, submarine, infantry, umu, aero. */
export function motiveOf(actor) {
  const t = actor?.type;
  if (t === "mech") return "mech";
  if (t === "protomech") return actor.system?.chassis === "glider" ? "wige" : "proto";
  if (t === "ground_vehicle") return actor.system?.movementType || "tracked";
  if (t === "infantry" || t === "battle_armor") return aloft(actor) ? "vtol" : num(actor.system?.movement?.umu) > 0 ? "umu" : "infantry";
  return landed(actor) ? "wheeled" : "aero"; // (taxiing)
}

/** MP to enter a building by class (MegaMek BuildingType.getTypeValue). */
const BUILDING_MP = { light: 1, medium: 2, heavy: 3, hardened: 4 };

/** Motive types that fly over terrain (no terrain costs). */
const AIRBORNE = new Set(["vtol", "wige", "aero"]);
const NAVAL = new Set(["naval", "hydrofoil", "submarine"]);

/** How a unit's infantry ride matters to terrain: { mechanized, foot (walks, rides motorcycles or jumps), suits, ride }. */
export function infantryRide(actor) {
  if (actor?.type === "battle_armor") return { mechanized: false, foot: true, suits: true, ride: "" };
  if (actor?.type !== "infantry") return {};
  const mechanized = actor.system?.platoonType === "mechanized";
  const beast = beastOf(actor);
  return { mechanized, foot: !mechanized, suits: false, ride: mechanized ? actor.system?.mechanizedType || "tracked" : "", ...(beast ? { wades: beast.wades, buildingMP: beast.building } : {}) };
}

/**
 * Entering one hex ('Mechs: core rulebook p. 48; the rest: Total Warfare
 * Movement Costs Table; MegaMek Terrain / MoveStep / isLocationProhibited): { mp, parts: [[label, mp]], prohibited }.
 * A road (paved) through woods, rough, rubble and the like removes their cost and ban.
 * @param {object} who  infantryRide() of the unit
 */
export function hexCost(motive, hex, { mechanized = false, foot = false, suits = false, ride = "", wades = 0, buildingMP = 0 } = {}) {
  const out = { mp: 0, parts: [], prohibited: "" };
  if (AIRBORNE.has(motive)) return out;
  const add = (label, mp) => { if (mp > 0) { out.mp += mp; out.parts.push([label, mp]); } };
  const ban = (why) => { if (!out.prohibited) out.prohibited = why; };
  const road = !!hex.paved, walker = motive === "mech" || motive === "proto", trooper = motive === "infantry" || motive === "umu";
  const water = hex.water && hex.depth > 0 && !hex.ice;
  if (NAVAL.has(motive)) {
    if (!water) ban(`${motive} vessels can't leave the water`);
    else add(hex.rapids === 2 ? "torrent" : "rapids", hex.rapids);
    return out;
  }
  // What rolls: vehicles, and mechanized infantry by what it rides in.
  const roll = ride || motive, on = ride ? `${ride} infantry` : `${motive} vehicles`;
  if (!road) {
    if (hex.woods) {
      const n = WOODS_POINTS[hex.woods] ?? 1, name = hex.jungle ? "jungle" : "woods", full = `${{ light: "light", heavy: "heavy", ultra: "ultra-heavy" }[hex.woods]} ${name}`;
      // Troopers on foot slip through woods, not through jungle.
      add(full, n + (hex.jungle && motive !== "mech" ? 1 : 0) - (foot && !hex.jungle ? 1 : 0));
      if (roll === "wheeled" || roll === "hover") ban(`${on} can't enter ${name}`);
      else if (roll === "tracked" && (hex.jungle || n > 1)) ban(`${on} can't enter ${hex.jungle ? name : full}`);
      else if (walker && n > 2) ban(`${motive === "mech" ? "'Mechs" : "ProtoMechs"} can't enter ${full}`);
    }
    for (const [key, ultra] of [["rough", "ultraRough"], ["rubble", "ultraRubble"]]) {
      if (!hex[key]) continue;
      const name = hex[ultra] ? `ultra-${key}` : key;
      add(name, hex[ultra] ? 2 : 1);
      if (roll === "wheeled" || (hex[ultra] && ["tracked", "hover"].includes(roll))) ban(`${on} can't enter ${name}`);
    }
    if (hex.swamp && roll !== "hover") add(hex.quicksand ? "quicksand" : "swamp", walker ? 1 : 2);
    if (hex.mud && roll !== "hover" && motive !== "mech") add("mud", 1);
    if (hex.sand && (roll === "wheeled" || foot)) add("sand", 1);
    if (hex.snow === "deep" && roll !== "hover") { add("deep snow", 1); if (roll === "wheeled") ban(`${on} can't enter deep snow`); }
    else if (hex.snow === "thin" && (roll === "wheeled" || (foot && !suits))) add("thin snow", 1);
    if (hex.industrial && walker) add("industrial zone", 1);
    if (hex.magma) {
      add("liquid magma", hex.magma === "liquid" ? 1 : 0);
      if (trooper || roll === "wheeled" || (hex.magma === "liquid" && ["tracked", "hover"].includes(roll))) ban(`${trooper ? "infantry" : on} can't enter ${hex.magma === "liquid" ? "liquid magma" : "magma crust"}`);
    }
  }
  // Entering a building: 'Mechs and vehicles pay by its class (light 1 … hardened 4); ProtoMechs pay 1, infantry nothing (mechanized 1).
  if (hex.building && motive === "proto") add("building", 1);
  else if (hex.building && !trooper) add(`${hex.buildingRec?.buildingClass ?? "medium"} building`, BUILDING_MP[hex.buildingRec?.buildingClass] ?? 2);
  else if (hex.building && mechanized) add("building (mechanized)", 1);
  else if (hex.building && buildingMP) add("building (large animals)", buildingMP);
  if (hex.ice && roll !== "hover" && motive !== "mech") add("ice", 1);
  if (water) {
    if (walker) add(`depth ${hex.depth} water`, hex.depth < 2 ? 1 : motive === "mech" ? 2 : 3);
    else if (motive === "tracked" || motive === "wheeled") ban(`${motive} vehicles can't enter water`);
    else if (motive === "infantry" && hex.depth > wades) ban("infantry can't enter water (without UMU)");
    if (hex.rapids && motive !== "hover") add(hex.rapids === 2 ? "torrent" : "rapids", hex.rapids);
  }
  return out;
}

/** What the ground adds to every Piloting / Driving Skill Roll made on it: [{ label, value }]. Of the core rulebook's terrain only ice does for a 'Mech (p. 124); the rest are Tactical Operations ground and other units (MegaMek applyPilotingModifier). */
export function groundRollMods(motive, hex) {
  const out = [], add = (label, value) => out.push({ label, value }), floats = motive === "hover" || AIRBORNE.has(motive), mech = motive === "mech";
  if (!hex || motive === "aero") return out;
  if (!hex.paved) {
    if (hex.jungle && !mech) add("Jungle", WOODS_POINTS[hex.woods] ?? 1);
    if (hex.magma) add(hex.magma === "liquid" ? "Liquid magma" : "Magma crust", hex.magma === "liquid" ? 4 : 1);
    if (hex.tundra) add("Tundra", 1);
    if (hex.sand && !mech) add("Sand", 1);
    if (hex.snow === "deep") add("Deep snow", 1);
    if (hex.swamp && !mech) add("Swamp", 2);
    if (hex.mud && !floats && !mech) add("Mud", 1);
    if (hex.ultraRubble) add("Ultra-rubble", 1);
    if (hex.industrial) add("Industrial zone", 1);
  }
  if (hex.water && hex.depth > 0 && !hex.ice && hex.rapids) add(hex.rapids === 2 ? "Torrent" : "Rapids", hex.rapids + 1);
  if (hex.ice && !floats) add("Ice", mech ? 1 : 4);
  return out;
}
/** The same for a unit where its token stands (or stood: `at`). */
export function groundMods(actor, at = null) {
  const token = actor?.getActiveTokens?.()[0], doc = token?.document;
  if (!token?.center) return [];
  const regions = terrainRegions(doc?.parent ?? globalThis.canvas?.scene);
  return !regions.length || unitElevation(actor, doc) > 0 ? [] : groundRollMods(motiveOf(actor), hexAt(at ?? token.center, regions));
}

/** The modifier of the roll to avoid bogging down here, 'auto' (quicksand), or null when the ground holds (MegaMek getBogDownModifier). */
export function bogMod(motive, hex) {
  if (!hex || hex.paved || motive === "hover" || AIRBORNE.has(motive) || NAVAL.has(motive)) return null;
  if (hex.quicksand) return "auto";
  const mods = [];
  if (hex.swamp && motive !== "mech") mods.push(0); // a 'Mech only wades slower (core rulebook p. 127)
  if (hex.mud && motive !== "mech" && motive !== "proto") mods.push(motive === "infantry" || motive === "umu" ? 0 : -1);
  if (hex.tundra || hex.snow === "deep") mods.push(-1);
  return mods.length ? Math.max(...mods) : null;
}
/** What a hex does to a unit coming into it, in order (tw-ground.mjs resolveHazards): [{ type, … }]. `landing`: it comes down there from a jump. */
export function groundHazards(motive, hex, { landing = false } = {}) {
  const out = [], trooper = motive === "infantry" || motive === "umu", wet = hex.water && hex.depth > 0;
  if (AIRBORNE.has(motive)) return out;
  if (hex.fire && !wet) out.push({ type: "fire" });
  if (wet && hex.ice && !trooper && motive !== "hover" && motive !== "mech") out.push({ type: "ice", depth: hex.depth });
  if (hex.magma && !hex.paved && motive !== "hover") out.push({ type: hex.magma === "liquid" ? "magma" : "crust", landing });
  if (hex.hazard && !hex.paved) out.push({ type: "liquid", depth: hex.depth });
  const mod = bogMod(motive, hex);
  if (mod !== null && !(landing && trooper)) out.push({ type: "bog", mod, why: bogName(hex), landing });
  if (hex.bridge && !trooper) out.push({ type: "bridge", uuid: hex.bridge.behavior?.uuid ?? "" });
  return out;
}
/** The ground a unit bogs down in, in words. */
export const bogName = (hex) => hex.quicksand ? "quicksand" : hex.swamp ? "swamp" : hex.mud ? "mud" : hex.tundra ? "tundra" : "deep snow";

/** Point `d` pixels along a polyline. */
function pointAlong(points, d) {
  let left = d;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= len && len > 0) return { x: a.x + (b.x - a.x) * left / len, y: a.y + (b.y - a.y) * left / len };
    left -= len;
  }
  return points[points.length - 1];
}

/** The Piloting Skill Roll for running into, or coming down in, water (core rulebook pp. 48, 50): the drop when it fails is as deep as the water for a jump. */
export function waterPSR(depth, verb = "Ran into", levels = 0) {
  return { key: "water", label: `${verb} depth ${depth} water`, mod: 0, ...(levels ? { levels } : {}) };
}

/**
 * Terrain along a move (canvas points, centre to centre), hex by hex (each 30 m
 * travelled enters the next hex; the last is where the unit stops):
 * { hexes, mp, parts: {label: mp}, levels, prohibited: [], psr: [{key, label, mod}], landing: [], notes: [], walls, open }.
 * The hexes run on from `priorMeters` moved earlier this turn, so a move costs
 * the same in one drag or several. `open` is what the hex the unit is partway
 * through has cost ({ parts, psr: [keys] }); pass it to the next move, which
 * pays only for terrain that hex hasn't been charged for. The first 15 m of a
 * turn are free until the unit moves on (it is still in the hex it started in).
 * - extra MP for terrain and for level changes ('Mechs 1 per level, at most 2
 *   per hex; vehicles and infantry 2 per level, at most 1);
 * - prohibited terrain for the unit's motive type (a warning, not a block);
 * - 'Mech Piloting Skill Rolls for entering rubble (+0) or water (depth 1 −1,
 *   2 +0, 3+ +1), each hex entered; a jump only checks where it lands (rubble:
 *   `landing`, worked out for every move in case it is declared a jump later);
 * - `hazards`: what the ground does to it, in order and with the Piloting Skill Rolls
 *   ('psr') in their place, for tw-ground.mjs: { type, p, … };
 * - `road`: the whole move was on pavement (vehicles gain 1 MP for a turn of that);
 * - `backedLevels`: given the unit's `facing`, it changed levels while backing up.
 * Jumping and flying units pay no terrain costs.
 */
export function pathTerrain(actor, points, { regions = terrainRegions(), pxPerHex = pixelsPerMeter() * GROUND_HEX_M, mode = "", priorMeters = 0, open = null, mines = null, facing = null } = {}) {
  const out = { hexes: 0, mp: 0, parts: {}, levels: 0, prohibited: [], psr: [], landing: [], notes: [], walls: [], hazards: [], road: false, backedLevels: false,
    open: { parts: { ...(open?.parts ?? {}) }, psr: [...(open?.psr ?? [])] } };
  if ((!regions.length && !mines) || !(pxPerHex > 0) || !points?.length) return out;
  const motive = motiveOf(actor);
  const deep = motive === "submarine" ? -unitElevation(actor, actor.token ?? actor.getActiveTokens?.()[0]?.document) : 0;
  let L = 0;
  for (let i = 1; i < points.length; i++) L += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  const before = num(priorMeters) * pxPerHex / GROUND_HEX_M; // travelled earlier this turn, in pixels
  const hexesAt = (px) => px < pxPerHex / 2 ? 0 : metersToHexes(px / pxPerHex * GROUND_HEX_M, GROUND_HEX_M, { sameHex: false });
  const H0 = hexesAt(before), H1 = L > 0 ? hexesAt(before + L) : H0;
  out.hexes = H1 - H0;
  const end = hexAt(points[points.length - 1], regions);
  const jumped = mode === "jumped";
  const mech = motive === "mech";
  const ban = (why) => { if (why && !out.prohibited.includes(why)) out.prohibited.push(why); };
  const who = infantryRide(actor);
  out.road = L > 0;
  if (mech && end.rubble && !end.paved) out.landing.push({ key: "rubble", label: "Landed in rubble", mod: 0 });
  if (mech && end.water && end.depth > 0 && !end.ice && !end.bridge) out.landing.push(waterPSR(end.depth, "Jumped into", end.depth));
  if (mech && end.ice && !end.paved) out.landing.push({ key: "ice", label: "Landed on ice", mod: 0 });
  // A lamed 'Mech takes one level at a time and none backward (core rulebook pp. 47, 90).
  const lame = mech && lameLegs(actor);
  let prev = hexAt(points[0], regions);
  // Still partway through the last hex: look at it again before the new ones.
  const partway = L > 0 && H0 > 0 && before < H0 * pxPerHex - 1e-6;
  for (let k = partway ? H0 : H0 + 1; k <= H1; k++) {
    const at = k === H1 ? points[points.length - 1] : pointAlong(points, k * pxPerHex - before), hex = k === H1 ? end : hexAt(at, regions);
    if (k > H0) out.open = { parts: {}, psr: [] };
    if (!hex.paved) out.road = false;
    // What the ground does to a unit coming into this hex, once a hex.
    const hazard = (type, more = {}) => {
      if (out.open.psr.includes(`!${type}`)) return;
      out.open.psr.push(`!${type}`);
      out.hazards.push({ type, p: { x: at.x, y: at.y }, ...more });
    };
    const flying = AIRBORNE.has(motive), landing = jumped && k === H1;
    // Mines on this hex's stretch, from the hex before to this one (`mines`: tw-mines.mjs minesAlong).
    if (mines && !flying) {
      const start = Math.max(0, (k - 1) * pxPerHex - before), stop = Math.min(L, k * pxPerHex - before), pts = Array.from({ length: 7 }, (_, i) => pointAlong(points, start + (stop - start) * i / 6));
      for (const uuid of mines(pts, { jumped, landing, hex })) {
        if (out.open.psr.includes(`!mine:${uuid}`)) continue;
        out.open.psr.push(`!mine:${uuid}`);
        out.hazards.push({ type: "mine", uuid, p: { x: at.x, y: at.y } });
      }
    }
    if (!flying && !jumped && k > H0) {
      if (prev.fire || prev.magma) hazard("heat", { heat: (prev.fire ? 2 : 0) + (prev.magma === "liquid" ? 5 : prev.magma ? 2 : 0), why: prev.fire && prev.magma ? "fire and magma" : prev.fire ? "fire" : "magma" });
    }
    if (!flying && (!jumped || landing)) {
      for (const { type, ...more } of groundHazards(motive, hex, { landing })) hazard(type, more);
    }
    // Passing a building wall: entering one, leaving one ('Mechs and vehicles; MegaMek passBuildingWall).
    if (!jumped && !AIRBORNE.has(motive) && !["infantry", "umu", "proto"].includes(motive) && !NAVAL.has(motive)) {
      // (plain data: this rides in the token update's options)
      const w = (rec, entering) => out.walls.push({ uuid: rec.behavior?.uuid ?? "", name: rec.region?.name ?? "building", entering, distance: k - 1 });
      if (hex.buildingRec && hex.buildingRec.behavior !== prev.buildingRec?.behavior) w(hex.buildingRec, true);
      else if (prev.buildingRec && !hex.buildingRec) w(prev.buildingRec, false);
    }
    if (jumped || AIRBORNE.has(motive)) {
      if (jumped && k === H1) { out.psr.push(...out.landing); out.hazards.push(...out.landing.map(r => ({ type: "psr", p: { x: at.x, y: at.y }, ...r }))); }
      prev = hex; continue;
    }
    const c = hexCost(motive, hex, who);
    for (const [label, mp] of c.parts) {
      const more = mp - (out.open.parts[label] ?? 0);
      if (more <= 0) continue;
      out.mp += more;
      out.parts[label] = (out.parts[label] ?? 0) + more;
      out.open.parts[label] = mp;
    }
    ban(c.prohibited || (deep > 0 && hex.depth < deep ? `the water is only ${hex.depth} deep there, and it is ${deep} down` : ""));
    const roll = (r) => { if (!out.open.psr.includes(r.key)) { out.psr.push(r); out.open.psr.push(r.key); out.hazards.push({ type: "psr", p: { x: at.x, y: at.y }, ...r }); } };
    // A 'Mech wading in goes down a level for each of depth.
    const delta = Math.abs(mech ? unitBase(actor, hex) - unitBase(actor, prev) : hex.level - prev.level);
    // Backing up: a 'Mech manages one level, with a roll; other units none.
    if (facing != null && !NAVAL.has(motive) && unitBase(actor, hex) !== unitBase(actor, prev)
      && backwardLegs(facing, [pointAlong(points, Math.max(0, Math.min(L, k * pxPerHex - before) - 5)), at])) {
      if (!mech || lame || delta > 1) out.backedLevels = true;
      else roll({ key: "backLevel", label: "Backed up a level change", mod: 0 });
    }
    if (delta && !NAVAL.has(motive)) {
      // From road to road a 'Mech pays a level less, and no slope is too steep (core rulebook p. 53).
      const ramp = mech && hex.paved && prev.paved, per = mech || motive === "proto" ? 1 : 2, max = mech ? (lame ? 1 : 2) : 1, cost = Math.max(0, delta * per - (ramp ? 1 : 0));
      if (cost) {
        out.levels += cost;
        out.mp += cost;
        out.parts["level changes"] = (out.parts["level changes"] ?? 0) + cost;
      }
      if (delta > max && !ramp) ban(`${mech ? (lame ? "a 'Mech with a damaged hip or leg" : "'Mechs") : "vehicles, ProtoMechs and infantry"} can't climb or drop more than ${max} level${max === 1 ? "" : "s"} in one hex (${delta} here)`);
      if (mech && hex.sand && !hex.paved) roll({ key: "sand", label: "Changed levels in sand", mod: 0 });
    }
    if (mech && hex.rubble && !hex.paved) roll({ key: "rubble", label: hex.ultraRubble ? "Entered ultra-rubble" : "Entered rubble", mod: 0 });
    if (mech && hex.ice && !hex.paved) roll({ key: "ice", label: "Entered ice", mod: 0 });
    if (mech && hex.water && hex.depth > 0 && !hex.ice && !hex.bridge) roll({ ...waterPSR(hex.depth), running: true });
    prev = hex;
  }
  return out;
}

/** "light woods +2, level changes +2" */
export function terrainPartsText(parts) {
  return Object.entries(parts ?? {}).map(([label, mp]) => `${label} +${mp}`).join(", ");
}

/* -------------------------------------------- */
/*  Canvas: region colours and hover readout    */
/* -------------------------------------------- */

const DEFAULT_NAME = /^(region|new region)?\s*\d*$/i;

async function styleRegion(behavior) {
  const region = behavior?.parent;
  const t = TERRAIN_TYPES[behavior?.system?.terrain];
  if (!region || !t) return;
  const labels = Object.values(TERRAIN_TYPES).map(x => x.label);
  const upd = { color: t.color };
  // A painted building that came down shows on the map for everyone.
  if (behavior.system.terrain === "rubble" && region.flags?.["mech-foundry"]?.paint?.layer === "structure") upd.visibility = CONST.REGION_VISIBILITY?.ALWAYS ?? 2;
  if (DEFAULT_NAME.test(String(region.name ?? "").trim()) || labels.includes(region.name)) upd.name = t.label;
  await region.update(upd);
}

function hoverLabel(token, hovered) {
  try {
    let label = token.mfTerrain;
    if (!hovered) { if (label && !label.destroyed) label.visible = false; return; }
    const regions = terrainRegions(token.scene ?? globalThis.canvas?.scene);
    if (!regions.length) return;
    if (!label || label.destroyed) {
      label = token.mfTerrain = token.addChild(new PIXI.Text("", {
        fontFamily: "Roboto Condensed, Signika, sans-serif", fontSize: 14, fontWeight: "700",
        fill: 0xffffff, stroke: 0x111111, strokeThickness: 3
      }));
      label.eventMode = "none";
    }
    label.text = describeHex(hexAt(token.center, regions));
    label.position.set((token.w - label.width) / 2, token.h + 4);
    label.visible = true;
  } catch (err) {
    console.warn("mech-foundry | terrain label", err);
  }
}

/** Hooks: colour / name new terrain regions; show the terrain under a hovered token. */
export function registerTerrainDisplay() {
  Hooks.on("createRegionBehavior", (behavior, options, userId) => {
    if (behavior.type === TERRAIN_BEHAVIOR && userId === game.user.id) styleRegion(behavior);
  });
  Hooks.on("updateRegionBehavior", (behavior, changes, options, userId) => {
    if (behavior.type === TERRAIN_BEHAVIOR && userId === game.user.id && foundry.utils.hasProperty(changes, "system.terrain")) styleRegion(behavior);
  });
  Hooks.on("hoverToken", hoverLabel);
}
