/**
 * The picture of a star system (star-map.mjs), as SVG: from straight above, or from any side, turned about the star. Everything is worked out in pixels for each picture, so
 * lines and letters stay the same size at any zoom.
 */
import { bodyAt, bodyOf, tripAt } from "../helpers/star-course.mjs";
import { nameOf, placeAt } from "../helpers/star-traffic.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? "")), r1 = (n) => Math.round(n * 10) / 10;
/** Even from straight above the jump points stand a little off the star, or they would lie upon it. */
const LIFT = 0.18, rad = (d) => num(d) * Math.PI / 180;
export const VIEWS = { top: { tilt: 90, turn: 0 }, side: { tilt: 33, turn: 0 } };
/** What can be named on the map. */
export const LABELS = { planets: "Planets and stations", moons: "Moons", jump: "Jump points", company: "Company ships", neutral: "Neutral contacts", enemy: "Enemy contacts", times: "Time to arrival" };
export const SIDE_COLORS = { company: "#59e0d0", neutral: "#e6d9a2", enemy: "#ff6a5a" };
const SIZE = { giant: 15, planet: 8.5, station: 6.5, moon: 4.5, jump: 6 };

/** How far out the map goes, in AU. */
export const reachOf = (system) => Math.max(1, ...system.bodies.filter(b => !b.parent).map(b => b.kind === "jump" ? Math.abs(b.z) : b.au));
/**
 * Turns places into pixels: { at(pos), scale(au), flat (how round the orbits look), turn }. `view`: { w, h, x, y (moved by), k (zoom), tilt (90: from straight above), turn
 * (about the star), even: distances as they are, or drawn closer together the further out }.
 */
export function eye(system, view) {
  const far = reachOf(system), part = (au) => view.even ? au / far : Math.sqrt(Math.max(0, au) / far), flat = Math.max(0.06, Math.sin(rad(view.tilt ?? 90))), up = Math.max(LIFT, Math.cos(rad(view.tilt ?? 90))), turn = rad(view.turn);
  const high = Math.max(0, ...system.bodies.filter(b => b.kind === "jump").map(b => part(Math.abs(b.z)))), R = Math.min(view.w / 2, view.h / 2 / Math.max(flat, high * up)) * 0.88 * view.k, scale = (au) => part(au) * R, c = Math.cos(turn), n = Math.sin(turn);
  return { scale, flat, turn, at: (p) => { const r = Math.hypot(p.x, p.y, num(p.z)), f = r > 0 ? scale(r) / r : 0; return { x: view.w / 2 + view.x + (p.x * c - p.y * n) * f, y: view.h / 2 + view.y - ((p.x * n + p.y * c) * flat + num(p.z) * up) * f }; } };
}
/** Where a body is drawn. A moon stands clear of its planet, however close it is. */
export function spotOf(system, b, t, e) {
  if (!b.parent) return e.at(bodyAt(system, b, t));
  const p = bodyOf(system, b.parent), at = e.at(bodyAt(system, p, t)), o = bodyAt(system, b, t), c = bodyAt(system, p, t), a = Math.atan2(o.y - c.y, o.x - c.x) + e.turn, r = moonRing(system, b);
  return { x: at.x + Math.cos(a) * r, y: at.y - Math.sin(a) * r * round(e) };
}
const round = (e) => Math.max(0.4, e.flat);
const moonRing = (system, b) => 30 + 13 * system.bodies.filter(x => x.parent === b.parent).indexOf(b);

const shade = (hex, f) => `#${[1, 3, 5].map(i => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))).toString(16).padStart(2, "0")).join("")}`;
const label = (x, y, t, cls = "", anchor = "middle") => `<text x="${r1(x)}" y="${r1(y)}" text-anchor="${anchor}" class="${cls}">${esc(t)}</text>`;
/** Puts words where no others are: of several places the first that is free, or the first of all. { add(lines, [[x, y, anchor]], cls) → svg, block(x, y, r): keep words off this spot }. */
function words() {
  const taken = [], hit = (a) => taken.some(b => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
  return {
    block: (x, y, r) => taken.push({ x: x - r, y: y - r, w: 2 * r, h: 2 * r }),
    add: (lines, places) => {
      const w = Math.max(...lines.map(([t]) => String(t).length)) * 6.6, h = lines.length * 13, box = ([x, y, side]) => ({ x: side === "start" ? x : side === "end" ? x - w : x - w / 2, y: y - 10, w, h }), at = places.find(p => !hit(box(p))) ?? places[0];
      taken.push(box(at));
      return lines.map(([t, cls], i) => label(at[0], at[1] + i * 13, t, cls, at[2])).join("");
    }
  };
}
/** A ship's sign: whose it is by color and by shape. */
const sign = (side, x, y, turn = 0, s = 6) => side === "neutral" ? `<circle cx="${r1(x)}" cy="${r1(y)}" r="${s * 0.8}" class="ship ${side}"/>`
  : `<path transform="translate(${r1(x)} ${r1(y)}) rotate(${r1(turn)})" d="${side === "enemy" ? `M0 ${-s} L${s * 0.9} 0 L0 ${s} L${-s * 0.9} 0Z` : `M0 ${-s * 1.15} L${s * 0.85} ${s * 0.85} L0 ${s * 0.4} L${-s * 0.85} ${s * 0.85}Z`}" class="ship ${side}"/>`;

function planet(b, at, star, on, flat = 0.5) {
  const s = SIZE[b.kind] ?? 7, a = Math.atan2(star.y - at.y, star.x - at.x), id = `mfs-${b.id}`, lit = `<defs><radialGradient id="${id}" cx="${r1(50 + 38 * Math.cos(a))}%" cy="${r1(50 + 38 * Math.sin(a))}%" r="75%"><stop offset="0" stop-color="${shade(b.color, 1.25)}"/><stop offset="0.55" stop-color="${b.color}"/><stop offset="1" stop-color="${shade(b.color, 0.28)}"/></radialGradient></defs>`;
  const x = r1(at.x), y = r1(at.y), halo = on ? `<circle cx="${x}" cy="${y}" r="${s + 7}" class="pick"/>` : "";
  if (b.kind === "jump") return `${halo}<path d="M${x} ${y - s}L${x + s} ${y}L${x} ${y + s}L${x - s} ${y}Z" fill="none" stroke="${b.color}" stroke-width="1.6"/><circle cx="${x}" cy="${y}" r="1.7" fill="${b.color}"/>`;
  if (b.kind === "station") return `${halo}<circle cx="${x}" cy="${y}" r="${s}" fill="#0b1118" stroke="${b.color}" stroke-width="2"/><path d="M${x - s - 4} ${y}H${x + s + 4}M${x} ${y - s - 4}V${y + s + 4}" stroke="${b.color}" stroke-width="1.5"/><circle cx="${x}" cy="${y}" r="2" fill="${b.color}"/>`;
  const ring = b.kind === "giant" ? (top) => `<path d="M${r1(at.x - s * 1.75)} ${y}A${s * 1.75} ${r1(s * (0.22 + 0.42 * flat))} 0 0 ${top ? 1 : 0} ${r1(at.x + s * 1.75)} ${y}" fill="none" stroke="${shade(b.color, 1.15)}" stroke-width="2" opacity="0.65"/>` : () => "";
  return `${lit}${halo}${ring(true)}<circle cx="${x}" cy="${y}" r="${s}" fill="url(#${id})"/>${ring(false)}`;
}

/** The line of a course, in two parts: what is behind, and what is ahead. */
function wake(trip, t, e, cls) {
  const points = (from, to) => { const out = []; for (let i = 0; i <= 28; i++) out.push(e.at(tripAt(trip, from + (to - from) * i / 28).pos)); return out.map((p, i) => `${i ? "L" : "M"}${r1(p.x)} ${r1(p.y)}`).join(""); };
  const now = Math.max(trip.depart, Math.min(trip.arrive, t));
  return (now > trip.depart ? `<path d="${points(trip.depart, now)}" class="trail ${cls}"/>` : "") + (now < trip.arrive ? `<path d="${points(now, trip.arrive)}" class="ahead ${cls}"/>` : "");
}
/** Those under way, grouped: ships on one course are drawn once. */
export function convoys(list, t) {
  const out = new Map();
  for (const s of list) { const p = placeAt(s, t); if (!p.trip) continue; const k = `${s.side}|${p.trip.to}|${p.trip.depart}|${p.trip.arrive}|${s.hidden}`; if (!out.has(k)) out.set(k, { key: k, side: s.side, trip: p.trip, now: p.now, ships: [], hidden: s.hidden }); out.get(k).ships.push(s); }
  return [...out.values()];
}

/**
 * The whole picture. `o`: { system, ships, t, view, pick: 'body:x' | 'ship:x' | '', plan (a course being planned), left(seconds) → words, hide: a Set of LABELS left out,
 * know(ship) → what the reader knows of it (star-traffic.mjs: { level, name }) }.
 */
export function drawSystem({ system, ships, t, view, pick = "", plan = null, left = () => "", hide = new Set(), know = (x) => ({ level: "full", name: nameOf(x) }) }) {
  const e = eye(system, view), star = e.at({ x: 0, y: 0, z: 0 }), out = [], glow = Math.max(26, Math.min(70, 30 * view.k)), text = words(), said = [];
  text.block(star.x, star.y, 12);
  // Orbits, and the line between the jump points.
  for (const b of system.bodies) {
    if (b.parent || b.kind === "jump") continue;
    const r = e.scale(b.au), on = pick === `body:${b.id}`;
    out.push(`<ellipse cx="${r1(star.x)}" cy="${r1(star.y)}" rx="${r1(r)}" ry="${r1(r * e.flat)}" class="orbit${b.kind === "belt" ? " belt" : ""}${on ? " on" : ""}"${b.kind === "belt" ? ` data-pick="body:${b.id}" stroke="${b.color}"` : ""}/>`);
    if (b.kind === "belt" && !hide.has("planets")) out.push(label(star.x, star.y + r * e.flat + 4, b.name, "name"));
  }
  const gates = system.bodies.filter(b => b.kind === "jump").map(b => e.at(bodyAt(system, b, t)));
  for (const g of gates) out.push(`<path d="M${r1(star.x)} ${r1(star.y)}L${r1(g.x)} ${r1(g.y)}" class="pole"/>`);
  out.push(`<defs><radialGradient id="mfs-sun"><stop offset="0" stop-color="#fffdf2"/><stop offset="0.2" stop-color="${system.color}"/><stop offset="0.35" stop-color="${system.color}" stop-opacity="0.35"/><stop offset="1" stop-color="${system.color}" stop-opacity="0"/></radialGradient></defs><circle cx="${r1(star.x)}" cy="${r1(star.y)}" r="${glow}" fill="url(#mfs-sun)" data-pick="star" class="sun"/>`);
  // Courses, under everything that stands on them.
  const fleets = convoys(ships, t), on = (c) => c.ships.some(s => pick === `ship:${s.id}`), open = (c) => ["full", "open"].includes(know(c.ships[0]).level);
  // Those who fly side by side are drawn so.
  const spot = (c) => { const p = e.at(c.now.pos), i = fleets.slice(0, fleets.indexOf(c)).filter(o => { const q = e.at(o.now.pos); return Math.hypot(q.x - p.x, q.y - p.y) < 9; }).length; return { x: p.x - i * 16, y: p.y + i * 9 }; };
  for (const c of fleets) { const w = c.now.way, p = c.now.pos; c.now.ahead = { x: p.x + w.x * 0.05, y: p.y + w.y * 0.05, z: num(p.z) + w.z * 0.05 }; }
  for (const c of fleets) if (open(c)) out.push(`<g class="course${on(c) ? " on" : ""}">${wake(c.trip, t, e, c.side)}</g>`);
  const ghost = (trip, cls) => { if (trip.chase) { const m = e.at(tripAt(trip, trip.arrive - 1).pos); return `<path d="M${r1(m.x - 8)} ${r1(m.y)}h16M${r1(m.x)} ${r1(m.y - 8)}v16" class="ghost ${cls}"/><circle cx="${r1(m.x)}" cy="${r1(m.y)}" r="6" class="ghost ${cls}"/>`; } const b = bodyOf(system, trip.to), at = b && spotOf(system, b, trip.arrive, e); return at ? `<circle cx="${r1(at.x)}" cy="${r1(at.y)}" r="${(SIZE[b.kind] ?? 7) + 5}" class="ghost ${cls}"/>` : ""; };
  for (const c of fleets) if (open(c)) out.push(ghost(c.trip, c.side));
  // Of one that isn't identified only the way it heads is known, by its drive plume.
  for (const c of fleets) if (know(c.ships[0]).level === "plume" || (!open(c) && know(c.ships[0]).level === "seen")) { const a = e.at(c.now.pos), q = e.at(c.now.ahead ?? c.now.pos), d = Math.hypot(q.x - a.x, q.y - a.y) || 1; out.push(`<path d="M${r1(a.x)} ${r1(a.y)}L${r1(a.x + (q.x - a.x) / d * 46)} ${r1(a.y + (q.y - a.y) / d * 46)}" class="ahead ${c.side}"/>`); }
  if (plan) out.push(`<g class="plan">${wake(plan, plan.depart, e, "")}${ghost(plan, "")}</g>`);
  // Bodies, those behind first.
  const spots = system.bodies.filter(b => b.kind !== "belt").map(b => ({ b, at: spotOf(system, b, t, e) })).sort((p, q) => p.at.y - q.at.y);
  for (const { b, at } of spots) text.block(at.x, at.y, (SIZE[b.kind] ?? 7) - 1);
  for (const { b, at } of spots) {
    if (b.parent) { const p = e.at(bodyAt(system, b.parent, t)), r = moonRing(system, b); out.push(`<ellipse cx="${r1(p.x)}" cy="${r1(p.y)}" rx="${r}" ry="${r1(r * round(e))}" class="orbit moon"/>`); }
    const s = SIZE[b.kind] ?? 7, up = at.y - s - (b.parent ? 11 : 1), here = ships.filter(x => placeAt(x, t).body === b.id);
    const marks = Object.keys(SIDE_COLORS).map(side => [side, here.filter(x => x.side === side).length]).filter(([, n]) => n);
    out.push(`<g data-pick="body:${b.id}" class="body${b.hidden ? " hid" : ""}"><circle cx="${r1(at.x)}" cy="${r1(at.y)}" r="${s + (b.parent ? 5 : 12)}" fill="transparent"/>${planet(b, at, star, pick === `body:${b.id}`, e.flat)}
      ${marks.map(([side, n], i) => `<g data-mark="${b.id}:${side}"><rect x="${r1(at.x + s + 3)}" y="${r1(up - 8 + i * 14 * (b.parent ? -1 : 1))}" width="28" height="15" fill="transparent"/>${sign(side, at.x + s + 11, up + i * 14 * (b.parent ? -1 : 1), 0, 5)}${label(at.x + s + 19, up + 4 + i * 14 * (b.parent ? -1 : 1), n, `n ${side}`, "start")}</g>`).join("")}</g>`);
    for (const [i] of marks.entries()) text.block(at.x + s + 15, up + i * 14 * (b.parent ? -1 : 1), 9);
    // A moon's name stands on the side away from its planet.
    const right = !b.parent || at.x >= spotOf(system, bodyOf(system, b.parent), t, e).x, r = [at.x + s + 6, at.y + 4, "start"], l = [at.x - s - 6, at.y + 4, "end"], low = [at.x, at.y + s + 15, "middle"], high = [at.x, at.y - s - 9, "middle"];
    if (!hide.has(b.kind === "jump" ? "jump" : b.parent ? "moons" : "planets") || pick === `body:${b.id}`) said.push([b.parent ? 1 : 0, `<g data-pick="body:${b.id}"${b.hidden ? ' class="hid"' : ""}>`, [[b.name, "name"]], b.parent ? (right ? [r, high, low, l] : [l, high, low, r]) : b.kind === "jump" && b.z > 0 ? [high, r, l, low] : [low, high, r, l]]);
  }
  for (const c of fleets) { const at = spot(c); text.block(at.x, at.y, 7); }
  for (const [, g, lines, places] of said.sort((p, q) => p[0] - q[0])) out.push(`${g}${text.add(lines, places)}</g>`);
  for (const c of fleets) {
    const at = spot(c), here = e.at(c.now.pos), next = e.at(c.now.ahead), first = know(c.ships[0]), blip = first.level === "blip", turn = Math.atan2(next.y - here.y, next.x - here.x) * 180 / Math.PI + 90, name = c.ships.length > 1 ? `${c.ships.length} ${open(c) ? "ships" : "contacts"}` : first.name;
    const lines = [!hide.has(c.side) || on(c) ? [name, `tag ${c.side}`] : null, open(c) && (!hide.has("times") || on(c)) ? [left(c.trip.arrive - t), "eta"] : null].filter(Boolean);
    out.push(`<g data-pick="ship:${c.ships[0].id}" data-fleet="${c.ships.map(x => x.id).join(" ")}" class="fleet${on(c) ? " on" : ""}${c.hidden ? " hid" : ""}"><circle cx="${r1(at.x)}" cy="${r1(at.y)}" r="15" fill="transparent"/>${on(c) ? `<circle cx="${r1(at.x)}" cy="${r1(at.y)}" r="12" class="pick"/>` : ""}${sign(c.side, at.x, at.y, blip ? 0 : turn, 7.5)}${lines.length ? text.add(lines, [[at.x + 13, at.y - 3, "start"], [at.x - 13, at.y - 3, "end"], [at.x + 9, at.y + 20, "start"], [at.x + 9, at.y - 22, "start"], [at.x - 9, at.y + 20, "end"], [at.x - 9, at.y - 22, "end"], ...[38, 54].flatMap(d => [[at.x + 9, at.y + d, "start"], [at.x + 9, at.y - d, "start"], [at.x - 9, at.y + d, "end"], [at.x - 9, at.y - d, "end"]])]) : ""}</g>`);
  }
  return out.join("");
}
