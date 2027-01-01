/**
 * Moving units that are displaced: pushed, charged, struck from above, skidding
 * or sideslipping (Total Warfare; MegaMek Compute.isValidDisplacement and
 * doEntityDisplacement).
 *
 * One hex is 30 m on the scene, at any angle; the ground is looked at all along the
 * way, so a narrow ditch or wall counts too. A unit can't be displaced off the map, up more
 * levels than it could climb in one hex, or into terrain it can't enter (a
 * tracked or wheeled vehicle can end up in water). A 'Mech in the way of another
 * is displaced in turn (domino effect); other units can share the hex. Displaced
 * two or more levels down a unit falls; a 'Mech displaced into water makes the
 * Piloting Skill Roll for entering it. The world setting "Move Displaced Units"
 * turns this off: then the chat card says what to move.
 */
import { rolled } from "./dice.mjs";
import { writeDoc, writeToken } from "./gm-relay.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { bearing, relativeAngle, tokenFacing } from "./tw-facing.mjs";
import { fiveGroups, FACING_AFTER_FALL, postCard, resolveFall } from "./tw-falls.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { queuePSR } from "./tw-psr.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { hexAt, hexCost, infantryRide, motiveOf, terrainRegions, tokenCenter, unitBase, unitElevation } from "./tw-terrain.mjs";

const num = (v) => Number(v) || 0;
const isMech = (a) => a?.type === 'mech';
export const flies = (a) => (a?.type === 'ground_vehicle' && ['vtol', 'wige'].includes(a.system?.movementType)) || (['infantry', 'battle_armor'].includes(a?.type) && num(a.system?.movement?.vtol) > 0);

/** World setting: does the system move displaced tokens itself? (on by default) */
export function displaceOn() {
  try { return game.settings.get("mech-foundry", "autoDisplace") !== false; } catch { return true; }
}

/** The point `hexes` away from `p` along a bearing (degrees clockwise from straight up). */
export function stepPoint(p, deg, hexes, pxPerHex) {
  const a = deg * Math.PI / 180;
  return { x: p.x + Math.sin(a) * hexes * pxPerHex, y: p.y - Math.cos(a) * hexes * pxPerHex };
}

/** A bearing in words: "north-east". */
export function compass(deg) {
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round((((num(deg) % 360) + 360) % 360) / 45) % 8];
}

/** Is a point on the scene (its image, without the padding around it)? */
export function onMap(p, scene) {
  const r = scene?.dimensions?.sceneRect ?? scene?.dimensions;
  if (!r || !(num(r.width) > 0)) return true;
  const x = num(r.x), y = num(r.y);
  return p.x >= x && p.y >= y && p.x <= x + num(r.width) && p.y <= y + num(r.height);
}

/** What a displacement needs to know about a scene. */
export function mapOf(doc) {
  const scene = doc?.parent ?? globalThis.canvas?.scene;
  return { scene, regions: terrainRegions(scene), px: sceneHexPixels(scene) };
}

/** Metres between the points at which the ground is looked at. */
const SAMPLE_M = 1;

/** The ground along a line, not counting its start: [{ p, hex }], the last one at `to`. */
export function groundAlong(from, to, map) {
  const d = Math.hypot(to.x - from.x, to.y - from.y), n = Math.max(1, Math.ceil(d / (map.px * SAMPLE_M / 30)));
  return Array.from({ length: n }, (_, i) => {
    const f = (i + 1) / n, p = i + 1 === n ? { ...to } : { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f };
    return { p, hex: hexAt(p, map.regions) };
  });
}

/** Where a unit comes to rest in a stretch of ground that stops it: halfway across a narrow one, else the end of its way. */
export function restIn(ground, i, within) {
  let j = i;
  while (j + 1 < ground.length && within(ground[j + 1])) j++;
  return j === ground.length - 1 ? ground[j] : ground[Math.floor((i + j) / 2)];
}

/**
 * Other units in the way between two points: those within half a hex (15 m) of
 * the line, ahead of the start; nearest first, with `ahead`, their distance along it.
 */
export function unitsBetween(from, to, { scene, px }, except = []) {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1, u = { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
  return [...(scene?.tokens ?? [])].filter(d => d?.actor && !except.some(x => x === d || (x.id && x.id === d.id)) && !unitDestroyed(d.actor)).map(doc => {
    const c = tokenCenter(doc), ahead = (c.x - from.x) * u.x + (c.y - from.y) * u.y, t = Math.min(len, Math.max(0, ahead));
    return { doc, ahead, off: Math.hypot(c.x - from.x - u.x * t, c.y - from.y - u.y * t) };
  }).filter(o => o.ahead >= px / 4 && o.off < px / 2 - 1e-6).sort((x, y) => x.ahead - y.ahead);
}

/**
 * Can this unit be displaced from one point to another?
 * { ok, why, to (where it ends: short of `to` when it drops into something on the
 * way), drop (levels down there), hex, water (depth it goes through), walls (of buildings) }.
 * @param {boolean} opts.landing  it comes from above: only the ground at `to` matters
 */
export function canEnter(actor, doc, from, to, map, { landing = false } = {}) {
  const no = (why, hex = null) => ({ ok: false, why, to, drop: 0, hex, water: 0, walls: [] });
  const out = { ok: true, why: '', to, drop: 0, hex: null, water: 0, walls: [] };
  if (!onMap(to, map.scene)) return no('the edge of the map');
  if (!map.regions.length) return out;
  const elev = unitElevation(actor, doc), start = hexAt(from, map.regions), motive = motiveOf(actor), who = infantryRide(actor);
  const ground = landing ? groundAlong(from, to, map).slice(-1) : groundAlong(from, to, map);
  if (flies(actor) && elev > 0) {
    const high = ground.find(g => g.hex.level > start.level + elev);
    return high ? no('higher ground', high.hex) : { ...out, hex: ground.at(-1).hex };
  }
  const base = unitBase(actor, start, elev), dropAt = (g) => base - unitBase(actor, g.hex, elev);
  const wet = (hex) => hex.water && hex.depth > 0 && !hex.ice, heavy = ['tracked', 'wheeled'].includes(motive), sinks = (g) => heavy && wet(g.hex);
  const usual = hexCost(motive, start, who).prohibited; // what it is in already doesn't hold it there
  let rec = start.buildingRec;
  for (const [i, g] of ground.entries()) {
    const drop = dropAt(g);
    if (-drop > (isMech(actor) ? 2 : 1)) return no(`ground ${-drop} levels higher`, g.hex);
    const ban = sinks(g) ? '' : hexCost(motive, g.hex, who).prohibited;
    if (ban && ban !== usual) return no(ban, g.hex);
    if (g.hex.buildingRec?.behavior !== rec?.behavior) {
      const b = g.hex.buildingRec ?? rec;
      out.walls.push({ uuid: b.behavior?.uuid ?? '', name: b.region?.name ?? 'building', entering: !!g.hex.buildingRec, distance: 1 });
      rec = g.hex.buildingRec;
    }
    if (isMech(actor) && wet(g.hex)) out.water = Math.max(out.water, g.hex.depth);
    const stop = drop > 1 ? restIn(ground, i, x => dropAt(x) > 1) : sinks(g) ? restIn(ground, i, sinks) : null;
    if (stop) return { ...out, to: stop.p, drop: dropAt(stop), hex: stop.hex };
  }
  return { ...out, drop: dropAt(ground.at(-1)), hex: ground.at(-1).hex };
}

/**
 * Where a unit ends up when displaced one hex: the moves it takes, its own first
 * and then those of 'Mechs pushed on by it, or { why } when it can't move.
 * @param {number[]} offsets  bearings to try around the given one, best first
 */
export function displacement(actor, doc, deg, map, { from = tokenCenter(doc), offsets = [0], leaving = [], domino = false, hexes = 1 } = {}) {
  let why = '';
  for (const off of offsets) {
    const at = canEnter(actor, doc, from, stepPoint(from, deg + off, hexes, map.px), map);
    if (!at.ok) { why ||= at.why; continue; }
    const way = Math.hypot(at.to.x - from.x, at.to.y - from.y);
    const block = isMech(actor) ? unitsBetween(from, at.to, map, [doc, ...leaving]).find(o => isMech(o.doc.actor)) : null, blocker = block?.doc;
    // Pushed on until it stands a hex past where this one ends up.
    const on = blocker ? displacement(blocker.actor, blocker, deg + off, map, { leaving: [doc, ...leaving], domino: true, hexes: Math.max(1, (way + map.px - block.ahead) / map.px) }) : null;
    if (on && !on.moves) { why ||= `${blocker.actor.name}, who can't move on (${on.why})`; continue; }
    return { moves: [{ actor, doc, from, ...at, domino }, ...(on?.moves ?? [])] };
  }
  return { moves: null, why };
}

/** Directions tried around the first choice when a unit must go somewhere (MegaMek getValidDisplacement). */
export const ANYWHERE = [0, 60, -60, 120, -120, 180];

/** The best hex for a unit that may choose (a missed death from above): level ground nobody stands on, nearest to the way it was struck. */
export function preferredDisplacement(actor, doc, deg, map) {
  const free = ANYWHERE.map(o => displacement(actor, doc, deg + o, map)).filter(d => d.moves);
  return free.sort((a, b) => a.moves.length - b.moves.length || Math.abs(a.moves[0].drop) - Math.abs(b.moves[0].drop))[0] ?? displacement(actor, doc, deg, map);
}

/**
 * Move the units of a displacement and settle what the new place does to them.
 * Adds to `notes`; returns { falls: [{ actor, fall }], walls: [{ actor, walls, backward }], fell: Set of actor uuids }.
 */
export async function carryOut(moves, { notes = [], rolls = [] } = {}) {
  const out = { falls: [], walls: [], landed: [], fell: new Set() };
  // From the far end, so no two units stand on the same spot meanwhile.
  for (const m of [...moves].reverse()) {
    const { actor, doc, from, to, drop = 0, hex = null, walls = [] } = m, half = tokenCenter(doc, { x: 0, y: 0 });
    const moved = await writeToken(doc, { x: Math.round(to.x - half.x), y: Math.round(to.y - half.y) });
    if (!moved) { notes.push(`${actor.name}'s token could not be moved (no GM online?): move it one hex ${compass(bearing(from, to))}`); }
    // Displaced out of soft ground, it is free of it (and a 'Mech falls).
    if (moved && actor.flags?.['mech-foundry']?.stuck?.why) {
      await writeDoc(actor, { 'flags.mech-foundry.stuck': null });
      if (isMech(actor) && !actor.system?.conditions?.prone && !(drop > 1)) { notes.push(`${actor.name} is torn out of the soft ground and falls`); out.falls.push({ actor, fall: await resolveFall(actor, { levels: 0, rolls }) }); }
    }
    if (moved) out.landed.push({ doc, slid: !!m.slid, landing: !!m.landing });
    if (m.domino) notes.push(`${actor.name} is in the way and displaced too (domino effect)`);
    const airborne = flies(actor) && unitElevation(actor, doc) > 0;
    if (drop > 1 && !airborne) {
      notes.push(`${actor.name} is displaced ${drop} levels down and falls`);
      out.fell.add(actor.uuid);
      if (isMech(actor)) out.falls.push({ actor, fall: await resolveFall(actor, { levels: drop, rolls }) });
      else if (actor.type === 'ground_vehicle') out.falls.push({ actor, frag: await vehicleFall(actor, drop, rolls) });
      continue;
    }
    const reasons = m.domino && isMech(actor) ? [{ key: 'domino', label: 'Displaced (domino effect)', mod: 0 }] : [];
    if (hex?.water && hex.depth > 0 && !hex.ice && !airborne) {
      if (['tracked', 'wheeled'].includes(motiveOf(actor))) notes.push(`${actor.name} ends up in water: a ${motiveOf(actor)} vehicle is destroyed there`);
    }
    if (reasons.length && !actor.system?.conditions?.prone) await writeDoc(actor, { 'flags.mech-foundry.psr': queuePSR(actor, reasons) });
    if (walls.length && !airborne && ['mech', 'ground_vehicle'].includes(actor.type)) {
      out.walls.push({ actor, walls, backward: Math.abs(((relativeAngle(from, tokenFacing(doc), to) + 180) % 360) - 180) > 120 });
    }
  }
  return out;
}

/** A vehicle drops `levels`: 1 point per 10 tons × (levels + 1) in 5-point groups, on a side rolled like a 'Mech's fall. */
async function vehicleFall(actor, levels, rolls) {
  const r = await rolled("1d6");
  rolls.push(r);
  const damage = Math.ceil(num(actor.system.tonnage) / 10) * (levels + 1);
  return resolveDamageAgainst(actor, FACING_AFTER_FALL[r.total]?.dir ?? 'front', fiveGroups(damage), rolls, actor.name, { noIntercept: true, kind: 'fall' });
}

/** Post what follows a displacement on cards of its own: falls, and walls units were pushed through. */
export async function displacementCards({ falls = [], walls = [], landed = [] } = {}) {
  for (const f of falls) await postCard(f.actor, 'Falls to Lower Ground', { results: [], fall: f.fall, frags: f.frag ? [f.frag] : [] }, []);
  if (walls.length) {
    const { resolveBuildingWalls } = await import("./tw-buildings.mjs");
    for (const w of walls) await resolveBuildingWalls(w.actor, w.walls, { backward: w.backward });
  }
  if (landed.length) {
    const { arrival } = await import("./tw-ground.mjs");
    for (const l of landed) await arrival(l.doc, l);
  }
}
