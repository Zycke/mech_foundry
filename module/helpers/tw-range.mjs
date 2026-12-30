/**
 * What a move would cost before it is made: the MP of everything so far this
 * turn plus the path in question, counted the way tw-movement.mjs charges it,
 * against what the unit has. The drag ruler shows it (tw-ruler.mjs) and moves
 * past the limit are refused with it (tw-heading.mjs).
 */
import { GROUND_HEX_M, measureMeters, metersToHexes, sceneHexPixels } from "./tw-scale.mjs";
import { backwardLegs, turnsCostMP } from "./tw-facing.mjs";
import { pathTerrain, terrainRegions } from "./tw-terrain.mjs";
import { TRACKED_TYPES, moveCounts, moveRecord, movedThisTurn, standMP } from "./tw-movement.mjs";
import { movementLimit } from "./tw-phase.mjs";

const num = (v) => Number(v) || 0;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('x') ? 'es' : 's'}`;

/**
 * @param {Actor} actor
 * @param {{x, y}[]} points   the path, centre to centre in canvas pixels
 * @param {object} [o]        { scene, facing }
 * @returns {object|null}     null for a unit whose movement isn't tracked. Otherwise:
 *   mp, before     MP used this turn with this move, and without it;
 *   parts          what this move costs: [{ label, mp }] (hexes, terrain, levels, getting up);
 *   used           what went before: [{ label, mp }];
 *   walk, run, jump, limit, limitLabel
 *   mode           'walk' | 'run' | 'jump': the least that covers it; 'over': none does;
 *   counts         whether it would be charged (its Movement Phase in a running combat);
 *   backedLevels   it changes levels while backing up.
 */
export function movePreview(actor, points, { scene = globalThis.canvas?.scene, facing = null } = {}) {
  if (!TRACKED_TYPES.has(actor?.type) || !(points?.length > 1)) return null;
  const counts = moveCounts(actor), rec = counts ? moveRecord(actor) : null;
  const set = rec?.modeSet ? rec.mode : '', jumped = set === 'jumped', meters0 = rec?.meters ?? 0;
  const d = measureMeters(points), meters = d.meters ?? num(d.hexes) * GROUND_HEX_M;
  const hexesAt = (m) => metersToHexes(m, GROUND_HEX_M, { sameHex: false });
  const hexes = hexesAt(meters0 + meters), added = hexes - hexesAt(meters0);
  const regions = terrainRegions(scene);
  const t = regions.length ? pathTerrain(actor, points, { regions, mode: set, priorMeters: meters0, facing, open: { parts: rec?.openParts, psr: rec?.openPsr } }) : null;

  const parts = [{ label: plural(added, 'hex'), mp: added }];
  if (!jumped) {
    for (const [label, mp] of Object.entries(t?.parts ?? {})) if (mp) parts.push({ label, mp });
    if (actor.type === 'mech' && actor.system?.conditions?.hullDown) parts.push({ label: 'getting up', mp: 2 });
  }
  const now = counts ? movedThisTurn(actor) : null, before = now?.mp ?? 0, stand = counts && !jumped ? standMP(actor) : 0;
  const turns = now && turnsCostMP(actor, set) ? now.turns : 0;
  const used = [];
  if (now?.hexes) used.push({ label: plural(now.hexes, 'hex'), mp: now.hexes });
  if (turns) used.push({ label: plural(turns, 'turn'), mp: turns });
  if (!jumped && now?.terrain) used.push({ label: 'terrain', mp: now.terrain });
  if (stand) used.push({ label: 'standing up', mp: stand });
  const mp = before + parts.reduce((n, p) => n + p.mp, 0);

  const lim = movementLimit(actor, jumped ? 'jumped' : '') ?? {};
  // A vehicle's extra MP for keeping to the pavement: with this move or without it?
  const paved = actor.type === 'ground_vehicle' && ['tracked', 'wheeled', 'hover'].includes(actor.system?.movementType) ? (!!t?.road && (now?.road || !now?.hexes) ? 1 : 0) - (now?.road ? 1 : 0) : 0;
  const walk = num(lim.walk) + paved, run = num(lim.run) + paved, jump = num(lim.jump);
  const infantry = ['infantry', 'battle_armor'].includes(actor.type);
  const backs = facing != null && turnsCostMP(actor) && (num(rec?.backward) > 0 || backwardLegs(facing, points) > 0);
  let limit = run, limitLabel = lim.limitLabel ?? '';
  if (jumped) { limit = jump; limitLabel = 'Jumping'; }
  else if (set === 'walked' || backs) { limit = walk; limitLabel = lim.walkLabel ?? limitLabel; }
  else if (infantry && jump > run) { limit = jump; limitLabel = 'Jumping'; } // going further than its ground MP means it jumped
  // However dear the ground, a unit that can walk at all can always go one hex (TW, minimum movement).
  const least = !before && hexes <= 1 && walk > 0;
  const over = mp > limit && !least;
  const mode = over ? 'over' : jumped || (infantry && mp > run) ? 'jump' : mp <= walk || least || infantry ? 'walk' : 'run';
  return { mp, before, hexes, parts, used, walk, run, jump, limit, limitLabel, mode, over, backs, counts, backedLevels: !!t?.backedLevels };
}

/** "3 hexes · light woods +2 · level changes +1" */
export function costText(p) {
  const [first, ...rest] = p.parts;
  return [first.label, ...rest.map(x => `${x.label} +${x.mp}`)].join(' · ');
}

/** The point `d` pixels along a path, with the path up to it. */
function upTo(points, d) {
  const out = [points[0]];
  for (let i = 1, left = d; i < points.length; i++) {
    const a = points[i - 1], b = points[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= len) { out.push(len ? { x: Math.round(a.x + (b.x - a.x) * left / len), y: Math.round(a.y + (b.y - a.y) * left / len) } : b); return out; }
    left -= len;
    out.push(b);
  }
  return out;
}

/** As much of a path as the unit has MP for, or null when it can't get anywhere. */
export function pathInReach(actor, points, opts = {}) {
  if (!movePreview(actor, points, opts)?.over) return points;
  let L = 0;
  for (let i = 1; i < points.length; i++) L += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  let ok = 0, no = L;
  for (let i = 0; i < 14; i++) { const mid = (ok + no) / 2; if (movePreview(actor, upTo(points, mid), opts)?.over) no = mid; else ok = mid; }
  // A pixel short, so that rounding doesn't put it into the next hex; and not just the slack at the end of the last one.
  return ok > sceneHexPixels(opts.scene ?? globalThis.canvas?.scene) / 6 ? upTo(points, ok - 1.5) : null;
}
