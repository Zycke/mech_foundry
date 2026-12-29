/**
 * Moving units that are displaced: pushed, charged, struck from above, skidding
 * or sideslipping (Total Warfare; MegaMek Compute.isValidDisplacement and
 * doEntityDisplacement).
 *
 * One hex is 30 m on the scene. A unit can't be displaced off the map, up more
 * levels than it could climb in one hex, or into terrain it can't enter (a
 * tracked or wheeled vehicle can end up in water). A 'Mech in the way of another
 * is displaced in turn (domino effect); other units can share the hex. Displaced
 * two or more levels down a unit falls; a 'Mech displaced into water makes the
 * Piloting Skill Roll for entering it. The world setting "Move Displaced Units"
 * turns this off: then the chat card says what to move.
 */
import { writeDoc, writeToken } from "./gm-relay.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { bearing, relativeAngle, tokenFacing } from "./tw-facing.mjs";
import { fiveGroups, FACING_AFTER_FALL, postCard, resolveFall } from "./tw-falls.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { queuePSR } from "./tw-psr.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { hexAt, hexCost, motiveOf, terrainRegions, tokenCenter, unitBase, unitElevation, waterPSR } from "./tw-terrain.mjs";

const num = (v) => Number(v) || 0;
const isMech = (a) => a?.type === 'mech';
export const flies = (a) => a?.type === 'ground_vehicle' && ['vtol', 'wige'].includes(a.system?.movementType);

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

/** Other units' tokens standing within half a hex of a point. */
export function unitsAt(p, { scene, px }, except = []) {
  return [...(scene?.tokens ?? [])].filter(d => d?.actor && !except.includes(d) && !except.some(x => x.id && x.id === d.id)
    && !unitDestroyed(d.actor) && Math.hypot(tokenCenter(d).x - p.x, tokenCenter(d).y - p.y) < px / 2 - 1e-6);
}

/**
 * Can this unit be displaced from one point to another?
 * { ok, why, drop (levels down), hex }.
 */
export function canEnter(actor, doc, from, to, map) {
  if (!onMap(to, map.scene)) return { ok: false, why: 'the edge of the map', drop: 0, hex: null };
  if (!map.regions.length) return { ok: true, why: '', drop: 0, hex: null };
  const elev = unitElevation(actor, doc), a = hexAt(from, map.regions), b = hexAt(to, map.regions);
  const drop = unitBase(actor, a, elev) - unitBase(actor, b, elev);
  if (flies(actor) && elev > 0) return b.level > a.level + elev ? { ok: false, why: 'higher ground', drop: 0, hex: b } : { ok: true, why: '', drop: 0, hex: b };
  if (-drop > (isMech(actor) ? 2 : 1)) return { ok: false, why: `ground ${-drop} levels higher`, drop, hex: b };
  const motive = motiveOf(actor), sinks = ['tracked', 'wheeled'].includes(motive) && b.water && b.depth > 0 && !b.ice;
  const ban = sinks ? '' : hexCost(motive, b).prohibited;
  return ban ? { ok: false, why: ban, drop, hex: b } : { ok: true, why: '', drop, hex: b };
}

/**
 * Where a unit ends up when displaced one hex: the moves it takes, its own first
 * and then those of 'Mechs pushed on by it, or { why } when it can't move.
 * @param {number[]} offsets  bearings to try around the given one, best first
 */
export function displacement(actor, doc, deg, map, { from = tokenCenter(doc), offsets = [0], leaving = [], domino = false } = {}) {
  let why = '';
  for (const off of offsets) {
    const to = stepPoint(from, deg + off, 1, map.px), at = canEnter(actor, doc, from, to, map);
    if (!at.ok) { why ||= at.why; continue; }
    const blocker = isMech(actor) ? unitsAt(to, map, [doc, ...leaving]).find(d => isMech(d.actor)) : null;
    const on = blocker ? displacement(blocker.actor, blocker, deg + off, map, { leaving: [doc, ...leaving], domino: true }) : null;
    if (on && !on.moves) { why ||= `${blocker.actor.name}, who can't move on (${on.why})`; continue; }
    return { moves: [{ actor, doc, from, to, drop: at.drop, hex: at.hex, domino }, ...(on?.moves ?? [])] };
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
export async function carryOut(moves, { notes = [], rolls = [], scene = null } = {}) {
  const out = { falls: [], walls: [], fell: new Set() };
  // From the far end, so no two units stand on the same spot meanwhile.
  for (const m of [...moves].reverse()) {
    const { actor, doc, from, to, drop, hex } = m, half = tokenCenter(doc, { x: 0, y: 0 });
    const moved = await writeToken(doc, { x: Math.round(to.x - half.x), y: Math.round(to.y - half.y) });
    if (!moved) { notes.push(`${actor.name}'s token could not be moved (no GM online?): move it one hex ${compass(bearing(from, to))}`); }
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
      if (isMech(actor)) reasons.push(waterPSR(hex.depth, 'Displaced into'));
      else if (['tracked', 'wheeled'].includes(motiveOf(actor))) notes.push(`${actor.name} ends up in water: a ${motiveOf(actor)} vehicle is destroyed there`);
    }
    if (reasons.length && !actor.system?.conditions?.prone) await writeDoc(actor, { 'flags.mech-foundry.psr': queuePSR(actor, reasons) });
    if (hex?.buildingRec && !airborne && ['mech', 'ground_vehicle'].includes(actor.type)) {
      const was = hexAt(from, terrainRegions(scene ?? doc.parent)).buildingRec;
      if (was?.behavior !== hex.buildingRec.behavior) out.walls.push({ actor, walls: [{ uuid: hex.buildingRec.behavior?.uuid ?? '', name: hex.buildingRec.region?.name ?? 'building', entering: true, distance: 1 }],
        backward: Math.abs(((relativeAngle(from, tokenFacing(doc), to) + 180) % 360) - 180) > 120 });
    }
  }
  return out;
}

/** A vehicle drops `levels`: 1 point per 10 tons × (levels + 1) in 5-point groups, on a side rolled like a 'Mech's fall. */
async function vehicleFall(actor, levels, rolls) {
  const r = await new Roll("1d6").evaluate();
  rolls.push(r);
  const damage = Math.ceil(num(actor.system.tonnage) / 10) * (levels + 1);
  return resolveDamageAgainst(actor, FACING_AFTER_FALL[r.total]?.dir ?? 'front', fiveGroups(damage), rolls, actor.name, { noIntercept: true, kind: 'fall' });
}

/** Post what follows a displacement on cards of its own: falls, and walls units were pushed through. */
export async function displacementCards({ falls = [], walls = [] } = {}) {
  for (const f of falls) await postCard(f.actor, 'Falls to Lower Ground', { results: [], fall: f.fall, frags: f.frag ? [f.frag] : [] }, []);
  if (walls.length) {
    const { resolveBuildingWalls } = await import("./tw-buildings.mjs");
    for (const w of walls) await resolveBuildingWalls(w.actor, w.walls, { backward: w.backward });
  }
}
