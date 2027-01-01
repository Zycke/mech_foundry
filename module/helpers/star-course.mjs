/**
 * A star system and the ways through it, as numbers: where its bodies are at a time, and how long a ship takes from one to another, for how much fuel. Nothing here
 * touches the world: star-traffic.mjs keeps and moves the ships, apps/star-map.mjs draws it all.
 *
 * Distances in AU, times in seconds of the campaign's clock, speeds in AU a day. The star is at the origin, the orbits lie in one plane (x, y) and are circles; the jump
 * points stand over the star's poles (z).
 *
 * Courses (Strategic Operations pp. 32, 166): thrust all the way, turning over in the middle, or only up to a cruising speed, coasting, and braking at the end, which takes
 * longer and saves fuel. The course leads to where the destination will be on arrival. Fuel: the ship's tons a burn day × the days of thrust × G.
 */
import { DAY } from "./tw-clock.mjs";
import { STARS } from "./tw-dates.mjs";

const num = (v) => Number(v) || 0;
export const AU_KM = 149597870.7;
/** 1 G in AU a day, for each day. */
export const G = 9.80665 * DAY * DAY / (AU_KM * 1000);
/** As near as ships come to another place of the same planet: 300,000 km. */
const NEAR = 0.002;
export const KINDS = { planet: "Planet", station: "Station", moon: "Moon", giant: "Gas giant", belt: "Asteroid belt", jump: "Jump point" };
/** How ships travel. `cap`: the speed they stop thrusting at (0: never). `gm`: only if the system allows it to players. */
export const PROFILES = {
  commercial: { label: "Commercial", g: 1, cap: 0.085, text: "A short burn, then a long coast: slow and cheap" },
  priority: { label: "Priority", g: 1, cap: 0.25, text: "Three times as fast, for three times the fuel" },
  full: { label: "Continuous burn", g: 1, cap: 0, text: "1 G all the way, turning over in the middle" },
  custom: { label: "Own figures", g: 1, cap: 0.25, text: "Any thrust and cruising speed" }
};

/* ---------------- Bodies ---------------- */

/** AU from the star to its standard jump points: what 1 G covers in the days Campaign Operations gives (pp. 100-102). */
export function jumpDistance(star) { const days = (STARS.find(s => s.key === star) ?? STARS.find(s => s.key === "G2")).days; return G * days * days / 4; }
export const bodyOf = (system, id) => system?.bodies?.find(b => b.id === id) ?? null;
/** Days around the star (or its planet): as given, else by Kepler from the star's mass. */
export const periodOf = (system, b) => num(b.period) || 365.25 * Math.sqrt(Math.max(1e-9, num(b.au)) ** 3 / (num(system.mass) || 1));
/** Where it stands on its orbit, in degrees, at a time. `phase`: at the clock's zero. */
export const angleOf = (system, b, t) => ((num(b.phase) + 360 * (t / DAY) / periodOf(system, b)) % 360 + 360) % 360;
/** Where a body is at a time: { x, y, z }. */
export function bodyAt(system, id, t) {
  const b = typeof id === "string" ? bodyOf(system, id) : id;
  if (!b || b.kind === "star") return { x: 0, y: 0, z: 0 };
  if (b.kind === "jump") return { x: 0, y: 0, z: num(b.z) };
  const a = angleOf(system, b, t) * Math.PI / 180, r = b.parent ? Math.min(0.02, num(b.au) || 0.006) : num(b.au), o = b.parent && b.parent !== b.id ? bodyAt(system, bodyOf(system, b.parent) ?? { kind: "star" }, t) : { x: 0, y: 0, z: 0 };
  return { x: o.x + Math.cos(a) * r, y: o.y + Math.sin(a) * r, z: o.z };
}
export const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, num(a.z) - num(b.z));
const toward = (a, b, f) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: num(a.z) + (num(b.z) - num(a.z)) * f });

/* ---------------- Courses ---------------- */

/** From rest to rest over a distance: { days, burn (days of thrust), peak (speed) }. */
export function transit(au, g = 1, cap = 0) {
  const acc = Math.max(1e-6, num(g) * G), top = Math.sqrt(acc * au);
  return cap > 0 && top > cap ? { days: au / cap + cap / acc, burn: 2 * cap / acc, peak: cap } : { days: 2 * Math.sqrt(au / acc), burn: 2 * Math.sqrt(au / acc), peak: top };
}
/**
 * A course: `from` a body's id or a point, `to` a body's id, leaving at `t0`. { legs, depart, arrive, g, cap, au, days, burn, peak, effort (G × days of thrust: times the tons a
 * burn day, the fuel) }. A leg { t0, t1, a, b, v0 (its speed at the start: a ship that brakes), peak, acc }.
 */
export function plot(system, from, to, t0, { g = 1, cap = 0 } = {}) {
  const a = typeof from === "string" ? bodyAt(system, from, t0) : from;
  let t1 = t0, b = a, way = transit(NEAR, g, cap), au = NEAR;
  // (where it will be when they get there, which depends on when that is)
  for (let i = 0; i < 40; i++) { b = bodyAt(system, to, t1); au = Math.max(NEAR, gap(a, b)); way = transit(au, g, cap); const next = t0 + way.days * DAY; if (Math.abs(next - t1) < 1) { t1 = next; break; } t1 = next; }
  t1 = Math.round(t1);
  return { from: typeof from === "string" ? from : "", to, g, cap, depart: t0, arrive: t1, au, days: way.days, burn: way.burn, peak: way.peak, effort: way.burn * g, legs: [{ t0, t1, a, b: bodyAt(system, to, t1), v0: 0, peak: way.peak, acc: g * G }] };
}
/** How much of a leg is behind the ship: { f (of the way), v (speed), burning, thrust (days of it so far) }. */
function along(leg, t) {
  const all = (leg.t1 - leg.t0) / DAY, d = Math.max(0, Math.min(all, (t - leg.t0) / DAY)), au = Math.max(1e-12, gap(leg.a, leg.b)), { acc } = leg;
  if (leg.v0 > 0) return { f: Math.min(1, (leg.v0 * d - acc * d * d / 2) / au), v: Math.max(0, leg.v0 - acc * d), burning: "brake", thrust: d }; // (coming to a stop)
  const up = Math.min(all / 2, leg.peak / acc), down = all - up, full = acc * up * up / 2 * 2 + leg.peak * (down - up);
  const way = d <= up ? acc * d * d / 2 : d <= down ? acc * up * up / 2 + leg.peak * (d - up) : full - acc * (all - d) ** 2 / 2;
  return { f: full > 0 ? Math.max(0, Math.min(1, way / full)) : 1, v: d <= up ? acc * d : d <= down ? leg.peak : acc * (all - d), burning: d < up ? "burn" : d < down ? "coast" : "brake", thrust: Math.min(d, up) + Math.max(0, d - down) };
}
/** A trip at a time: { pos, v, doing: 'burn' | 'coast' | 'brake' | 'there', effort (so far), done (0 to 1), way: a unit vector, leg }. */
export function tripAt(trip, t) {
  const leg = trip.legs.find(l => t < l.t1) ?? trip.legs.at(-1), s = along(leg, t), before = trip.legs.slice(0, trip.legs.indexOf(leg)).reduce((n, l) => n + along(l, l.t1).thrust, 0), au = Math.max(1e-12, gap(leg.a, leg.b));
  return { pos: toward(leg.a, leg.b, s.f), v: s.v, doing: t >= trip.arrive ? "there" : s.burning, effort: (before + s.thrust) * trip.g, done: Math.max(0, Math.min(1, (t - trip.depart) / Math.max(1, trip.arrive - trip.depart))), leg,
    way: { x: (leg.b.x - leg.a.x) / au, y: (leg.b.y - leg.a.y) / au, z: (num(leg.b.z) - num(leg.a.z)) / au } };
}
/** Somewhere else instead, from where a ship is now: it brakes to a stop first. */
export function divert(system, trip, to, t0, { g = trip.g, cap = trip.cap } = {}) {
  const now = tripAt(trip, t0), acc = g * G;
  if (now.v < 1e-6) return plot(system, now.pos, to, t0, { g, cap });
  const days = now.v / acc, far = now.v * days / 2, stop = { x: now.pos.x + now.way.x * far, y: now.pos.y + now.way.y * far, z: now.pos.z + now.way.z * far }, halt = Math.round(t0 + days * DAY), next = plot(system, stop, to, halt, { g, cap });
  return { ...next, depart: t0, days: next.days + days, burn: next.burn + days, effort: (next.burn + days) * g, legs: [{ t0, t1: halt, a: now.pos, b: stop, v0: now.v, peak: now.v, acc }, ...next.legs] };
}

/* ---------------- Systems as written in a file ---------------- */

const COLORS = { planet: "#7fa7c9", station: "#c9d3da", moon: "#a9b0b8", giant: "#d2a679", belt: "#8a8478", jump: "#b08cff" };
const text = (v, most = 4000) => String(v ?? "").replace(/<[^>]*>/g, "").slice(0, most).trim(), key = (v) => text(v, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** A system from a file or a form, with everything in its place: unknown kinds, loops and names used twice are put right. Throws when it holds no system. */
export function cleanSystem(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.bodies)) throw new Error("This isn't a star system: it has no list of bodies.");
  const star = STARS.find(s => s.key === String(raw.star ?? "").toUpperCase())?.key ?? "G2", taken = new Set(), bodies = [];
  for (const [i, b] of raw.bodies.slice(0, 200).entries()) {
    const name = text(b?.name, 60) || `Body ${i + 1}`, kind = Object.hasOwn(KINDS, b?.kind) ? b.kind : "planet";
    let id = key(b?.id || name) || `body-${i + 1}`;
    while (taken.has(id)) id += "-2";
    taken.add(id);
    // (without an angle of their own they are spread about)
    bodies.push({ id, name, kind, au: Math.max(0, num(b.au)), z: kind === "jump" ? num(b.z) || jumpDistance(star) * (/nadir/i.test(name) ? -1 : 1) : 0, period: Math.max(0, num(b.period)), phase: b.phase === undefined || b.phase === "" ? Math.round(i * 137.5 % 360) : num(b.phase), parent: kind === "jump" ? "" : key(b.parent), color: /^#[0-9a-f]{6}$/i.test(b.color ?? "") ? b.color : COLORS[kind],
      note: text(b.note, 160), text: text(b.text), facts: (Array.isArray(b.facts) ? b.facts : []).filter(f => Array.isArray(f) && f.length > 1).slice(0, 30).map(f => [text(f[0], 60), text(f[1], 300)]), hidden: !!b.hidden });
  }
  for (const b of bodies) { const p = bodies.find(x => x.id === b.parent); if (!p || p === b || p.parent || p.kind === "jump") b.parent = ""; if (b.parent && !(b.au > 0)) b.au = 0.006; if (!b.parent && b.kind !== "jump" && !(b.au > 0)) b.au = 1; }
  return { id: key(raw.id || raw.name) || "system", name: text(raw.name, 60) || "Star system", star, mass: Math.max(0.05, num(raw.mass) || 1), color: /^#[0-9a-f]{6}$/i.test(raw.color ?? "") ? raw.color : { O: "#9db8ff", B: "#aac4ff", A: "#d5e0ff", F: "#fff6e0", G: "#ffe08a", K: "#ffb765", M: "#ff8a5c" }[star[0]] ?? "#ffe08a", note: text(raw.note, 400), full: raw.full !== false, bodies };
}
/** A new, empty one: the star and its two jump points. */
export const blankSystem = (name, star = "G2") => cleanSystem({ name, star, bodies: [{ name: "Zenith jump point", kind: "jump" }, { name: "Nadir jump point", kind: "jump" }] });
