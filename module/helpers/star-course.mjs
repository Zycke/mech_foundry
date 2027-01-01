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
  forced: { label: "Forced burn", g: 2, cap: 0.4, text: "At 2 G: faster still, and hard on the crew" },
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
 * burn day, the fuel) }. A leg { t0, t1, a, b, v0 (its speed at the start: a ship that brakes), peak, acc }, or, for a ship that makes for another one under way (chase),
 * { t0, t1, a, v (its velocity), u (its thrust, both as x, y, z in AU and days) }.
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
  // Any thrust from any motion: what a chase is made of.
  if (leg.u) {
    const all = (leg.t1 - leg.t0) / DAY, d = Math.max(0, Math.min(all, (t - leg.t0) / DAY)), at = (k) => num(leg.a[k]) + num(leg.v[k]) * d + num(leg.u[k]) * d * d / 2, v = { x: num(leg.v.x) + num(leg.u.x) * d, y: num(leg.v.y) + num(leg.u.y) * d, z: num(leg.v.z) + num(leg.u.z) * d }, push = size(leg.u);
    return { pos: { x: at("x"), y: at("y"), z: at("z") }, vel: v, v: size(v), burning: push < 1e-9 ? "coast" : leg.last ? "match" : "burn", thrust: 0, push: push / G * d };
  }
  const all = (leg.t1 - leg.t0) / DAY, d = Math.max(0, Math.min(all, (t - leg.t0) / DAY)), au = Math.max(1e-12, gap(leg.a, leg.b)), { acc } = leg;
  if (leg.v0 > 0) return { f: Math.min(1, (leg.v0 * d - acc * d * d / 2) / au), v: Math.max(0, leg.v0 - acc * d), burning: "brake", thrust: d }; // (coming to a stop)
  const up = Math.min(all / 2, leg.peak / acc), down = all - up, full = acc * up * up / 2 * 2 + leg.peak * (down - up);
  const way = d <= up ? acc * d * d / 2 : d <= down ? acc * up * up / 2 + leg.peak * (d - up) : full - acc * (all - d) ** 2 / 2;
  return { f: full > 0 ? Math.max(0, Math.min(1, way / full)) : 1, v: d <= up ? acc * d : d <= down ? leg.peak : acc * (all - d), burning: d < up ? "burn" : d < down ? "coast" : "brake", thrust: Math.min(d, up) + Math.max(0, d - down) };
}
/** A trip at a time: { pos, v, doing: 'burn' | 'coast' | 'brake' | 'there', effort (so far), done (0 to 1), way: a unit vector, leg }. */
export function tripAt(trip, t) {
  const leg = trip.legs.find(l => t < l.t1) ?? trip.legs.at(-1), s = along(leg, t), spent = (x) => x.push ?? x.thrust * trip.g, before = trip.legs.slice(0, trip.legs.indexOf(leg)).reduce((n, l) => n + spent(along(l, l.t1)), 0), au = leg.u ? 1 : Math.max(1e-12, gap(leg.a, leg.b));
  const done = Math.max(0, Math.min(1, (t - trip.depart) / Math.max(1, trip.arrive - trip.depart)));
  if (leg.u) { const v = s.v || 1e-12; return { pos: s.pos, v: s.v, doing: t >= trip.arrive ? "there" : s.burning, effort: before + spent(s), done, leg, way: { x: s.vel.x / v, y: s.vel.y / v, z: s.vel.z / v } }; }
  return { pos: toward(leg.a, leg.b, s.f), v: s.v, doing: t >= trip.arrive ? "there" : s.burning, effort: before + spent(s), done, leg,
    way: { x: (leg.b.x - leg.a.x) / au, y: (leg.b.y - leg.a.y) / au, z: (num(leg.b.z) - num(leg.a.z)) / au } };
}
/** Somewhere else instead, from where a ship is now: it brakes to a stop first. */
export function divert(system, trip, to, t0, { g = trip.g, cap = trip.cap } = {}) {
  const now = tripAt(trip, t0), acc = g * G;
  if (now.v < 1e-6) return plot(system, now.pos, to, t0, { g, cap });
  const days = now.v / acc, far = now.v * days / 2, stop = { x: now.pos.x + now.way.x * far, y: now.pos.y + now.way.y * far, z: now.pos.z + now.way.z * far }, halt = Math.round(t0 + days * DAY), next = plot(system, stop, to, halt, { g, cap });
  return { ...next, depart: t0, days: next.days + days, burn: next.burn + days, effort: (next.burn + days) * g, legs: [{ t0, t1: halt, a: now.pos, b: stop, v0: now.v, peak: now.v, acc }, ...next.legs] };
}

const size = (v) => Math.hypot(num(v.x), num(v.y), num(v.z));
/**
 * To another ship under way, `prey` (its trip): to where it is at some time, with its velocity, in the least time that takes at `g`. Half the way with one thrust, half with
 * another, so that place and speed fit at the end. A course like plot(), with `chase` left to the caller; null when it can't be done before the other arrives.
 */
export function catchUp(pos, vel, prey, t0, { g = 1 } = {}) {
  const last = (prey.arrive - t0) / DAY, most = g * G;
  const thrusts = (days) => {
    const q = tripAt(prey, t0 + days * DAY), out = [{}, {}];
    for (const k of ["x", "y", "z"]) {
      const v1 = q.way[k] * q.v, sum = 2 * (v1 - num(vel[k])) / days, lead = 8 * (num(q.pos[k]) - num(pos[k]) - num(vel[k]) * days) / (days * days); // (a1 + a2, and 3 a1 + a2)
      out[0][k] = (lead - sum) / 2; out[1][k] = (3 * sum - lead) / 2;
    }
    return out;
  }, fits = (days) => thrusts(days).every(u => size(u) <= most * (1 + 1e-9));
  if (!(last > 0.02)) return null;
  // The first time it can be done: in steps, then closer.
  const n = 400; let hi = 0;
  for (let i = 1; i <= n && !hi; i++) { const d = last * (i / n) ** 2; if (d >= 0.01 && fits(d)) hi = d; }
  if (!hi) return null;
  let lo = Math.max(0.005, hi - last * 3 / n); for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; }
  const t1 = Math.round(t0 + hi * DAY), days = (t1 - t0) / DAY, [u, w] = thrusts(days), half = t0 + (t1 - t0) / 2, first = { t0, t1: half, a: pos, v: vel, u }, turn = along(first, half);
  const effort = (size(u) + size(w)) / G * days / 2;
  return { from: "", to: prey.to, g, cap: 0, depart: t0, arrive: t1, au: gap(pos, tripAt(prey, t1).pos), days, burn: days, peak: turn.v, effort, legs: [first, { t0: half, t1, a: turn.pos, v: turn.vel, u: w, last: true }] };
}
/** Coasting on from a place, and braking at the end, to a body: for traffic that has been under way for long. `v`: AU a day. */
export function drifting(system, pos, to, t0, v = PROFILES.commercial.cap) {
  const brake = v / G; let t1 = t0 + DAY, b = pos;
  for (let i = 0; i < 40; i++) { b = bodyAt(system, to, t1); t1 = t0 + Math.max(brake * 1.01, gap(pos, b) / v + brake / 2) * DAY; }
  const all = Math.max(NEAR, gap(pos, bodyAt(system, to, t1))), f = Math.max(0, 1 - v * brake / 2 / all), end = bodyAt(system, to, t1), mid = toward(pos, end, f), t = Math.round(t1 - brake * DAY);
  return { from: "", to, g: 1, cap: v, depart: t0, arrive: Math.round(t1), au: all, days: (t1 - t0) / DAY, burn: brake, peak: v, effort: brake, legs: [{ t0, t1: t, a: pos, v: { x: (end.x - pos.x) / all * v, y: (end.y - pos.y) / all * v, z: (num(end.z) - num(pos.z)) / all * v }, u: { x: 0, y: 0, z: 0 } }, { t0: t, t1: Math.round(t1), a: mid, b: end, v0: v, peak: v, acc: G }] };
}

/* ---------------- Systems as written in a file ---------------- */

/** C-bills for a ton of hydrogen (Campaign Operations p. 25). */
export const FUEL_PRICE = 15000;
/** What a ton costs at a body, 0 where there is none (systems saved before this had no prices: then the usual one where people live). */
export const priceOf = (b) => !b ? 0 : b.fuel === undefined ? ["planet", "station", "moon"].includes(b.kind) ? FUEL_PRICE : 0 : num(b.fuel);
/** Whom a ship may meet on its way, and how often of all (weight); the GM can write others. */
export const MEETINGS = [
  { w: 30, name: "Merchant DropShip", side: "neutral", look: "Worn hull, cargo markings" }, { w: 22, name: "Ore hauler", side: "neutral", look: "Slow, heavily laden" }, { w: 12, name: "Passenger liner", side: "neutral", look: "Bright running lights" },
  { w: 12, name: "System patrol", side: "neutral", look: "Armed, wants to know who you are" }, { w: 8, name: "Ship in distress", side: "neutral", look: "Engine trouble, calling for help" }, { w: 6, name: "Smuggler", side: "neutral", look: "No markings, in a hurry", iff: false }, { w: 10, name: "Raider", side: "enemy", look: "Guns run out", iff: false }
];
const COLORS = { planet: "#7fa7c9", station: "#c9d3da", moon: "#a9b0b8", giant: "#d2a679", belt: "#8a8478", jump: "#b08cff" };
const text = (v, most = 4000) => String(v ?? "").replace(/<[^>]*>/g, "").slice(0, most).trim(), key = (v) => text(v, 60).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const cleanMeetings = (l) => { const out = (Array.isArray(l) ? l : []).slice(0, 40).map(m => ({ w: Math.max(0, num(m?.w)), name: text(m?.name, 60), side: ["company", "neutral", "enemy"].includes(m?.side) ? m.side : "neutral", look: text(m?.look, 120), ...(m?.iff === false ? { iff: false } : {}) })).filter(m => m.w > 0 && m.name); return out.length ? out : MEETINGS.map(m => ({ ...m })); };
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
      note: text(b.note, 160), text: text(b.text), fuel: b.fuel === undefined || b.fuel === "" ? ["planet", "station", "moon"].includes(kind) ? FUEL_PRICE : 0 : Math.max(0, num(b.fuel)), facts: (Array.isArray(b.facts) ? b.facts : []).filter(f => Array.isArray(f) && f.length > 1).slice(0, 30).map(f => [text(f[0], 60), text(f[1], 300)]), hidden: !!b.hidden });
  }
  for (const b of bodies) { const p = bodies.find(x => x.id === b.parent); if (!p || p === b || p.parent || p.kind === "jump") b.parent = ""; if (b.parent && !(b.au > 0)) b.au = 0.006; if (!b.parent && b.kind !== "jump" && !(b.au > 0)) b.au = 1; }
  return { id: key(raw.id || raw.name) || "system", name: text(raw.name, 60) || "Star system", star, mass: Math.max(0.05, num(raw.mass) || 1), color: /^#[0-9a-f]{6}$/i.test(raw.color ?? "") ? raw.color : { O: "#9db8ff", B: "#aac4ff", A: "#d5e0ff", F: "#fff6e0", G: "#ffe08a", K: "#ffb765", M: "#ff8a5c" }[star[0]] ?? "#ffe08a", note: text(raw.note, 400), full: raw.full !== false, meet: { chance: Math.max(0, Math.min(100, num(raw.meet?.chance))), list: cleanMeetings(raw.meet?.list) }, bodies };
}
/** A new, empty one: the star and its two jump points. */
export const blankSystem = (name, star = "G2") => cleanSystem({ name, star, bodies: [{ name: "Zenith jump point", kind: "jump" }, { name: "Nadir jump point", kind: "jump" }] });
