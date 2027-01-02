/**
 * Where a unit on the battle map could go this turn, and what it is worth to be there (for tw-ground-orders.mjs).
 *
 * - On a gridless map a unit goes straight ahead or back, and turns by hexsides: from where it stands the places it can reach are a hex grid of its own, 30 m from one to the next.
 *   The MP are counted as the map counts them (tw-terrain.mjs pathTerrain), so that nobody gets further than a player would.
 * - A place is worth what the unit could do from there to those its side can see, less what they could do to it, and how well it suits its order.
 *   All places are looked at roughly first, the best of them again with the terrain between.
 */
import { attackSide, hexsideTurns, inArc, relativeAngle, tokenFacing, turnsCostMP, twistOf, weaponArc } from "./tw-facing.mjs";
import { groundNumber, hitChance, unitWeapons, weaponBlock } from "./tw-combat.mjs";
import { gunsOf, punch } from "./ground-sheets.mjs";
import { MODE_MODS, autoAttackMods, isImmobile, moveRecord, movedThisTurn, targetMoveMod, terrainMods } from "./tw-movement.mjs";
import { movementLimit } from "./tw-phase.mjs";
import { hexAt, hexCost, infantryRide, mapAttackTerrain, motiveOf, pathTerrain, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { onMap } from "./tw-displace.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { liveTroopers } from "./tw-infantry.mjs";
import { footing, knockWorth } from "./tw-knockdown.mjs";

const num = (v) => Number(v) || 0, TROOPS = ["infantry", "battle_armor"];
/** The six steps of the grid, by facing (0 up the map, clockwise), and which way they go. */
const STEP = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]], UP = { x: 0, y: -1 }, RIGHT = { x: Math.sin(Math.PI / 3), y: -0.5 };
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), steps = (q, r) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
export const P = (tn) => tn > 12 ? 0 : hitChance(Math.max(2, tn)) / 100;

/* ---------------- The ground ---------------- */

/** The grid of a unit: cells by q and r, each { q, r, p (canvas point), hex, level, in (on the map), barred (a building it isn't in), why it can't be entered }. */
function gridOf(doc, { taken = [] } = {}) {
  const actor = doc.actor, scene = doc.parent ?? globalThis.canvas?.scene, px = sceneHexPixels(scene), regions = terrainRegions(scene), from = tokenCenter(doc), motive = motiveOf(actor), ride = infantryRide(actor), cells = new Map(), edges = new Map();
  const here = regions.length ? hexAt(from, regions) : {};
  const cell = (q, r) => {
    const k = `${q},${r}`;
    let c = cells.get(k);
    if (!c) {
      const p = { x: from.x + (UP.x * q + RIGHT.x * r) * px, y: from.y + (UP.y * q + RIGHT.y * r) * px }, inside = onMap(p, scene), hex = inside && regions.length ? hexAt(p, regions) : {}, by = taken.find(t => apart(t.p, p) < 0.62 * px);
      const cost = regions.length ? hexCost(motive, hex, ride) : { mp: 0, prohibited: "" };
      c = { q, r, k, p, hex, level: num(hex.level), in: inside, barred: !!hex.buildingRec && hex.buildingRec.behavior !== here.buildingRec?.behavior, mp: cost.mp, no: cost.prohibited, full: !!by && !(TROOPS.includes(actor.type) && by.foe), wall: !!by?.foe && !by.small };
      cells.set(k, c);
    }
    return c;
  };
  /** One step from a cell: { mp (1 and the terrain), psr, hazard, level } or null when it can't be made. */
  const edge = (a, d, b) => {
    const k = `${a.k}>${d}`;
    if (edges.has(k)) return edges.get(k);
    let out = null;
    if (b.in && !b.barred && !b.wall && !collides(a.p, b.p, scene)) {
      if (!regions.length) out = { mp: 1, psr: 0, hazard: 0, level: 0 };
      else { const t = pathTerrain(actor, [a.p, b.p], { regions, priorMeters: 30 }); if (!t.prohibited.length) out = { mp: 1 + t.mp, psr: t.psr.length, hazard: t.hazards.filter(h => h.type !== "psr").length, level: Math.abs(a.level - b.level) }; }
    }
    edges.set(k, out);
    return out;
  };
  return { actor, scene, px, regions, from, motive, cell, edge, cells, here };
}
/** A wall of the scene in between? */
function collides(a, b, scene) {
  const move = globalThis.CONFIG?.Canvas?.polygonBackends?.move;
  if (!move?.testCollision || globalThis.canvas?.scene !== scene || !scene?.walls?.size) return false;
  try { return !!move.testCollision(a, b, { type: "move", mode: "any" }); } catch { return false; }
}

/* ---------------- Where it can get to ---------------- */

/**
 * The places a unit can reach with what MP it has left: { grid, ends: [{ cell, p, f (facing), mp, hexes, mode, psr, hazard, turns, back, node }], walk, run, jump }.
 * `taken`: [{ p, foe, small }], where others stand.
 */
export function reachOf(doc, { taken = [], jumps = true } = {}) {
  const actor = doc.actor, grid = gridOf(doc, { taken }), mv = movedThisTurn(actor), rec = moveRecord(actor), lim = movementLimit(actor, "") ?? {}, set = rec?.modeSet ? rec.mode : "", f0 = tokenFacing(doc), turning = turnsCostMP(actor), prone = actor.type === "mech" && !!actor.system.conditions?.prone;
  const walk = num(lim.walk), run = num(lim.run), jump = prone || mv.mp || set ? 0 : num(lim.jump), ends = [], best = new Map();
  // (moved by hand part of a hex: a little less, to be sure)
  const slack = num(rec?.meters) % 30 > 0.5 ? 1 : 0, used = mv.mp + slack, most = (set === "walked" || num(rec?.backward) > 0 ? walk : run) - used, slow = walk - used;
  const mode = (mp) => mv.mp + mp === 0 ? "stationary" : mv.mp + mp <= walk || TROOPS.includes(actor.type) ? "walked" : "ran";
  const start = { cell: grid.cell(0, 0), f: f0, mp: 0, hexes: 0, psr: 0, hazard: 0, turns: 0, back: false, prev: null };
  const search = (limit, backing) => {
    const rows = Array.from({ length: Math.max(0, limit) + 1 }, () => []), seen = new Map(), put = (n) => { const k = `${n.cell.k}:${turning ? n.f : 0}`; if (n.mp > limit || (seen.get(k)?.mp ?? Infinity) <= n.mp) return; seen.set(k, n); rows[n.mp].push(n); };
    put({ ...start });
    for (const row of rows) for (const n of row) {
      if (seen.get(`${n.cell.k}:${turning ? n.f : 0}`) !== n) continue;
      if (turning) for (const d of [-1, 1]) put({ ...n, f: (n.f + d + 6) % 6, mp: n.mp + 1, turns: n.turns + 1, prev: n });
      if (prone || set === "jumped") continue;
      for (const [d, back] of turning ? [[n.f, false], ...(backing ? [[(n.f + 3) % 6, true]] : [])] : [0, 1, 2, 3, 4, 5].map(x => [x, false])) {
        const to = grid.cell(n.cell.q + STEP[d][0], n.cell.r + STEP[d][1]), e = grid.edge(n.cell, d, to);
        if (!e || (back && e.level)) continue;
        // However dear the ground, one hex can always be made.
        const mp = n === row[0] && !n.mp && !mv.mp && walk > 0 && e.mp > limit ? limit : n.mp + e.mp;
        put({ cell: to, f: turning ? n.f : d, mp, hexes: n.hexes + 1, psr: n.psr + e.psr, hazard: n.hazard + e.hazard, turns: n.turns, back: n.back || back, prev: n });
      }
    }
    for (const [k, n] of seen) if ((best.get(k)?.mp ?? Infinity) > n.mp) best.set(k, n);
  };
  search(Math.max(0, most), false);
  if (turning && slow > 0) search(slow, true);
  for (const n of best.values()) if (!n.cell.full || n.cell === start.cell) ends.push({ cell: n.cell, p: n.cell.p, f: n.f, mp: n.mp, hexes: mv.hexes + n.hexes, mode: mode(n.mp), psr: n.psr, hazard: n.hazard, turns: n.turns, back: n.back, node: n });
  // Jumps: over everything no higher than its jets carry it, and facing any way.
  if (jumps && jump > 0 && !actor.system.conditions?.shutdown) for (let q = -jump; q <= jump; q++) for (let r = Math.max(-jump, -q - jump); r <= Math.min(jump, -q + jump); r++) {
    const c = grid.cell(q, r), far = steps(q, r);
    if (!far || !c.in || c.full || c.barred || c.no || c.level - start.cell.level > jump || (!TROOPS.includes(actor.type) && c.wall)) continue;
    if (TROOPS.includes(actor.type) && best.has(`${c.k}:0`) && best.get(`${c.k}:0`).mp <= run) continue;
    if (grid.regions.length && !clearJump(grid, start.cell, c, far, jump)) continue;
    const t = grid.regions.length ? pathTerrain(actor, [start.cell.p, c.p], { regions: grid.regions, mode: "jumped" }) : { psr: [], hazards: [] };
    for (const f of turning ? [0, 1, 2, 3, 4, 5] : [0]) ends.push({ cell: c, p: c.p, f, mp: far, hexes: far, mode: "jumped", psr: t.psr.length, hazard: t.hazards.filter(h => h.type !== "psr").length, turns: 0, back: false, node: null });
  }
  return { grid, ends, walk, run, jump, turning, f0 };
}
function clearJump(grid, a, b, far, jump) {
  for (let i = 1; i < far; i++) { const h = hexAt({ x: a.p.x + (b.p.x - a.p.x) * i / far, y: a.p.y + (b.p.y - a.p.y) * i / far }, grid.regions); if (num(h.level) + num(h.buildingRec?.height) - a.level > jump) return false; }
  return true;
}
/** What to do to get to an end, in order: [{ turn: facing }, { to: point, back }], a straight stretch as one. */
export function wayTo(end) {
  if (!end.node) return [];
  const list = [];
  for (let n = end.node; n.prev; n = n.prev) list.unshift(n);
  const out = [];
  let was = null;
  for (const n of list) {
    const p = n.prev, moved = n.cell !== p.cell, last = out.at(-1);
    if (!moved) { if (last && "turn" in last) last.turn = n.f; else out.push({ turn: n.f }); was = null; continue; }
    const d = `${n.cell.q - p.cell.q},${n.cell.r - p.cell.r}`;
    if (was === d && last?.to) last.to = n.cell.p; else out.push({ to: n.cell.p });
    was = d;
  }
  return out;
}

/** What it takes to get from every cell of the grid to a point, in MP, over the ground there is: a function of a cell. Without terrain: the hexes. */
export function wayLeft(grid, goal, cells) {
  const { px, from, actor } = grid, straight = (c) => apart(c.p, goal) / px;
  if (!grid.regions.length) return straight;
  // The cell nearest to it.
  const y = (goal.x - from.x) / (RIGHT.x * px), x = -((goal.y - from.y) / px) - y * 0.5, near = [[Math.floor(x), Math.floor(y)], [Math.ceil(x), Math.floor(y)], [Math.floor(x), Math.ceil(y)], [Math.ceil(x), Math.ceil(y)]].map(([q, r]) => grid.cell(q, r)).sort((a, b) => straight(a) - straight(b))[0];
  const climb = actor.type === "mech" ? 2 : TROOPS.includes(actor.type) || actor.type === "ground_vehicle" ? 1 : 2, rows = [[near]], cost = new Map([[near.k, 0]]), want = new Set(cells.map(c => c.k));
  let looked = 0;
  for (let n = 0; n < rows.length && want.size && looked < 9000; n++) for (const c of rows[n] ?? []) {
    if (cost.get(c.k) !== n) continue;
    want.delete(c.k); looked++;
    for (const [dq, dr] of STEP) {
      const b = grid.cell(c.q + dq, c.r + dr), up = Math.abs(c.level - b.level);
      if (!b.in || (b.no && b !== grid.cell(0, 0)) || b.barred || up > climb || (c.no && c !== near)) continue;
      const m = n + 1 + Math.max(0, Math.round(c.mp)) + up * (climb > 1 ? 1 : 2);
      if (m >= (cost.get(b.k) ?? Infinity)) continue;
      cost.set(b.k, m); (rows[m] ??= []).push(b);
    }
  }
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return (c) => cost.get(c.k) ?? 60 + straight(c);
}

/* ---------------- Guns ---------------- */

/** What a unit shoots with, for many looks at it: [{ id, damage, heat, tn: by range (null out of it), arc, twists }]. */
export function gunList(actor, { ready = false } = {}) {
  const troops = TROOPS.includes(actor.type), n = troops ? Math.max(0, liveTroopers(actor)) : 1, ids = new Set(gunsOf(actor).map(w => w.id));
  return unitWeapons(actor).filter(w => (ids.has(w.id) || (/rear|\(r\)/i.test(w.location ?? "") && !w.destroyed && punch(w) > 0)) && (!ready || !weaponBlock(actor, w))).map(w => {
    const damage = actor.type === "infantry" && !w.fieldGun ? n * 0.35 : actor.type === "battle_armor" ? punch(w) * n * 0.6 : punch(w), arc = weaponArc(actor, w);
    return { id: w.id, damage, heat: actor.type === "mech" ? num(w.heat) : 0, arc: arc.arc, twists: arc.twists, tn: Array.from({ length: 41 }, (_, r) => { const x = groundNumber(actor, w, null, { range: r, extra: 0 }); return x.oor ? null : x.tn; }) };
  }).filter(g => g.damage > 0);
}
/** What they do on average: at this range, with these modifiers, at something `angle` from the legs' facing (null: wherever it is), with the torso turned `twist`. `stance` (tw-knockdown.mjs footing): and what it is worth that it may fall. */
export function volleyWorth(guns, range, extra, { angle = null, twist = 0, room = Infinity, stance = null } = {}) {
  let sum = 0, heat = 0;
  const shots = [];
  for (const g of guns) {
    const tn = g.tn[Math.min(40, range)];
    if (tn === null || (angle !== null && g.arc !== "all" && !inArc(g.arc, angle - (g.twists ? twist * 60 : 0)))) continue;
    const p = P(tn + extra), w = g.damage * p;
    if (w > 0) { sum += w; heat += g.heat; if (stance && heat <= room) shots.push({ damage: g.damage, p }); }
  }
  return (heat > room ? sum * Math.max(0.15, room / heat) : sum) + (stance ? knockWorth(stance, shots) : 0);
}
/** How far off it may stay and still do nearly all it can. */
export function bestReach(guns) { const all = Array.from({ length: 24 }, (_, r) => volleyWorth(guns, r + 1, 3)), most = Math.max(...all); return most > 0 ? all.findLastIndex(v => v >= most * 0.9) + 1 : 3; }
const METERS = 30;
/** Hexes between two points, as the rules count them (any part of a hex counts). */
export const hexesBetween = (a, b, px) => { const m = apart(a, b) / px * METERS; return m < METERS / 2 ? 0 : Math.max(1, Math.ceil(m / METERS - 0.05)); };

/* ---------------- What a place is worth ---------------- */

const SIDES = { rear: 1.7, left: 1.15, right: 1.15, front: 1 };
/** Somebody to shoot at, or who shoots: { doc, actor, p, f, guns, stance (how firmly it stands), appeal (how much more than others it is worth a shot), mods (to hit it, whoever fires), moved }. */
export function opponent(doc, me) {
  const actor = doc.actor, mv = movedThisTurn(actor), still = isImmobile(actor);
  return { doc, actor, p: tokenCenter(doc), f: tokenFacing(doc), twist: twistOf(doc), guns: gunList(actor), stance: footing(actor), moved: mv.mp > 0 || mv.modeSet, still, elevation: unitElevation(actor, doc),
    // (one that has yet to move will probably be harder to hit than it is now)
    mods: autoAttackMods(me, null, actor).filter(m => !["attackerMove", "attackerProne", "attackerSkid"].includes(m.key)).reduce((t, m) => t + num(m.value), 0) + (mv.mp || still ? 0 : 1) };
}
/** To hit this unit when it has gone so far. */
const dodge = (end) => targetMoveMod(end.hexes) + (end.mode === "jumped" ? 1 : 0);
/** Damage a kick would do, if it can kick. */
const boot = (actor) => actor.type === "mech" && !actor.system.conditions?.prone ? num(actor.system.tonnage) / 5 * 0.6 : 0;

/**
 * The best place for an order: { end, twist, deal, take, best (the opponent it would fire at), left (MP to its goal) }, or null without any.
 * `o`: { kind (an order, or 'seek': to a point, on the lookout), at (point), ward (point), mark (the uuid of a target) }; `foes`: opponents its side can see; `room`: heat it may still make before it moves.
 */
export function choosePlace(doc, o, foes, { taken = [], room = Infinity, moveHeat = () => 0, unsound = false } = {}) {
  const actor = doc.actor, reach = reachOf(doc, { taken }), { grid, ends } = reach, { px, regions } = grid, guns = gunList(actor, { ready: true }), legs = ["mech", "ground_vehicle", "protomech"].includes(actor.type), mine = unitElevation(actor, doc);
  if (!ends.length) return null;
  const mark = o.mark ? foes.find(f => f.actor.uuid === o.mark) : null, prey = mark ? [mark] : foes, fire = guns.reduce((t, g) => t + g.damage, 0), K = 0.4 + fire * 0.05, far = (p, f) => apart(p, f.p) / px;
  const nearest = [...prey].sort((a, b) => far(grid.from, a) - far(grid.from, b))[0] ?? null, ideal = ["flank", "assault"].includes(o.kind) ? o.kind === "flank" ? 3 : 1 : bestReach(guns), reachOfGuns = Math.max(3, ...guns.map(g => g.tn.reduce((m, tn, r) => tn !== null && tn <= 9 ? r : m, 0)));
  const goal = ["goto", "seek"].includes(o.kind) ? o.at : o.kind === "escort" ? o.ward : ["advance", "assault", "flank", "target"].includes(o.kind) && nearest ? nearest.p : null, cells = [...new Set(ends.map(e => e.cell))], left = goal ? wayLeft(grid, goal, cells) : null;
  const weigh = { advance: 0.5, target: 0.45, assault: 0.25, flank: 0.4, hold: 0.8, support: 0.8, goto: 0.45, escort: 0.55, fallback: 0.9 }[o.kind] ?? 0.5;
  // (who attacks wants to hit, and not only to be hard to hit)
  const keen = ["advance", "target", "assault", "flank", "support"].includes(o.kind) ? 1.5 : 1;
  /** What its order has to say about a place. */
  const suits = (e) => {
    const d = prey.length ? Math.min(...prey.map(f => far(e.p, f))) : 99, go = left ? left(e.cell) : 0;
    let s = 0;
    if (["advance", "target"].includes(o.kind) && nearest) s -= K * (go > ideal ? 1.3 * (go - ideal) : 0.3 * (ideal - go) + (go < 2.2 && ideal > 1 ? 3 : 0));
    if (o.kind === "assault" && nearest) s -= K * 2.4 * Math.max(0, go - 1);
    if (o.kind === "flank" && nearest) { s -= K * (go > ideal ? 1.2 * (go - ideal) : 0.3 * (ideal - go)); s += { rear: 5, left: 2.5, right: 2.5, front: 0 }[attackSide(nearest.actor, nearest.f, nearest.p, e.p)] * K * (d <= 9 ? 1 : 0.4); }
    if (o.kind === "hold" && o.at) s -= K * (3 * Math.max(0, apart(e.p, o.at) / px - 2) + 0.5 * (e.hexes - reach.ends[0].hexes)); // (it stands, rather than run about for a harder shot)
    if (o.kind === "support" && nearest) s -= K * (1.5 * Math.max(0, Math.min(reachOfGuns, 15) * 0.7 - d) + 0.8 * Math.max(0, d - reachOfGuns));
    if (o.kind === "goto") s -= K * 3.2 * go;
    // Looking for them: no faster than it can shoot from, and with something to stand behind.
    if (o.kind === "seek") s -= K * 1.5 * go + (e.mode === "ran" ? K * 1.2 : 0) - (e.cell.hex.woods ? K : 0);
    if (o.kind === "escort") s -= K * 2.2 * Math.max(0, go - 2);
    if (o.kind === "fallback" && foes.length) s += K * 1.8 * Math.min(30, Math.min(...foes.map(f => far(e.p, f))));
    // The risks of getting there, and standing about for nothing.
    s -= e.psr * K * 3 + e.hazard * K * 5 + (unsound && e.mode === "ran" ? K * 5 : 0) + e.mp * 0.03 * K + (e.mode === "jumped" ? K * 0.6 : 0);
    if (actor.type === "ground_vehicle" && e.mode === "ran" && e.turns > 1 && ["hover", "vtol", "wige"].includes(actor.system.movementType)) s -= K * (e.turns - 1);
    return s;
  };
  const own = (e) => legs ? MODE_MODS[e.mode] ?? 0 : 0;
  /** What it gives and gets there; `full`: with the terrain between. */
  const look = (e, full) => {
    let deal = 0, take = 0, at = null, twist = 0;
    const heat = room - moveHeat(e.mode, e.hexes), woods = !full && regions.length ? { light: 1, heavy: 2, ultra: 3 }[e.cell.hex.woods] ?? 0 : 0;
    for (const f of foes) {
      const r = hexesBetween(e.p, f.p, px), to = full && regions.length ? mapAttackTerrain(actor, f.actor, e.p, f.p, { regions, attackerElevation: mine, targetElevation: f.elevation }) : null, out = !to?.line || !(to.line.heightBlocked || to.line.woodsBlocked), want = !mark || f === mark ? 1 : 0.3;
      if (out) {
        const extra = f.mods + own(e) + (to ? terrainMods(to).reduce((t, m) => t + m.value, 0) : 0), angle = legs ? relativeAngle(e.p, e.f, f.p) : null, side = SIDES[attackSide(f.actor, f.f, f.p, e.p)] ?? 1;
        for (const t of actor.type === "mech" && !actor.system.conditions?.prone ? [0, -1, 1] : [0]) { const w = volleyWorth(guns, r, extra, { angle, twist: t, room: heat, stance: f.stance }) * want * (f.appeal ?? 1) * (o.kind === "flank" ? side ** 1.5 : Math.sqrt(side)); if (w > deal * (t ? 1.05 : 1)) { deal = w; at = f; twist = t; } }
        if (r <= 1 && o.kind !== "support" && o.kind !== "fallback" && angle !== null && inArc("forward", angle) && ["mech", "ground_vehicle"].includes(f.actor.type)) deal += boot(actor) * (o.kind === "assault" ? 0.6 : 0.2) * want;
      }
      const back = full && regions.length ? mapAttackTerrain(f.actor, actor, f.p, e.p, { regions, attackerElevation: f.elevation, targetElevation: mine }) : null;
      if (back?.line && (back.line.heightBlocked || back.line.woodsBlocked)) continue;
      const bearing = f.moved ? relativeAngle(f.p, f.f, e.p) : null, turned = bearing === null ? 0 : bearing > 30 && bearing <= 180 ? 1 : bearing > 180 && bearing < 330 ? -1 : 0;
      take += volleyWorth(f.guns, r, dodge(e) + woods + (back ? terrainMods(back).reduce((t, m) => t + m.value, 0) : 0) + 1, { angle: bearing, twist: f.actor.type === "mech" ? turned : 0 }) * (legs ? SIDES[attackSide(actor, e.f, e.p, f.p)] ?? 1 : 1) * (f.moved ? 1 : 0.8);
    }
    return { deal, take, at, twist };
  };
  const rough = ends.map(e => { const s = suits(e), v = look(e, false); return { e, s, v, score: s + keen * v.deal - weigh * v.take }; }).sort((a, b) => b.score - a.score);
  if (!regions.length || !foes.length) { const top = rough[0]; return { end: top.e, twist: top.v.twist, deal: top.v.deal, take: top.v.take, best: top.v.at, left: left ? left(top.e.cell) : 0, reach }; }
  // The best places again, two facings of each at most, with what lies between.
  const count = new Map(), again = [];
  for (const x of rough) { const n = count.get(x.e.cell.k) ?? 0; if (n >= 2 || (!n && count.size >= 34)) continue; count.set(x.e.cell.k, n + 1); again.push(x); }
  const stay = rough.find(x => x.e.cell === grid.cell(0, 0) && x.e.f === reach.f0 && x.e.mode === "stationary");
  if (stay && !again.includes(stay)) again.push(stay);
  let top = null;
  for (const x of again) { const v = look(x.e, true), score = x.s + keen * v.deal - weigh * v.take; if (!top || score > top.score) top = { e: x.e, v, score }; }
  return { end: top.e, twist: top.v.twist, deal: top.v.deal, take: top.v.take, best: top.v.at, left: left ? left(top.e.cell) : 0, reach };
}
/** Hexsides from one facing to another (for who reads a plan). */
export const turnsTo = hexsideTurns;
