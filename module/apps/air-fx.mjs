/**
 * Weapon fire on the air and space map. That map is a window of this system's own and no scene, so Sequencer can't play on it: the same clips (fx-library.mjs) are laid over the map here, and follow it when it is moved or zoomed.
 *
 * Whoever fires sends word to the others (tw-animate.mjs animateAir); each client that has the map open draws it, between the craft as they stand there.
 */
import { AIR_FX, fxMode, planBoom, planShots } from "../helpers/tw-animate.mjs";
import { leadOf } from "../helpers/tw-squad.mjs";
import { AirMap, MAP_UNIT as U } from "./air-map.mjs";

/** Most projectiles drawn for one weapon here. */
const MOST = 12;
/** How long the clips may take to load before it starts anyway, in ms. */
const LOADING = 1500;
/** Shots of a large salvo within this many ms go off together, and share a clip: videos are what costs. */
const TOGETHER = 150;
const now = () => globalThis.performance?.now?.() ?? Date.now();

/** What is drawn now: [{ film (the video, and when it starts), and where }]; all of it on one canvas over the map. */
let live = [], canvas = null, frame = 0;

/** Where a craft (or the squadron it flies in) is drawn and how large, { x, y, r } in the units of the map; null when it isn't on the part of it in view. */
function spotOf(svg, uuid) {
  const all = [...svg.querySelectorAll(".fighter")], find = (id) => all.find(x => x.dataset.uuid === id), actor = globalThis.fromUuidSync?.(uuid), el = find(uuid) ?? (actor ? find(leadOf(actor)?.uuid) : null), art = el?.querySelector(".turns");
  return art?.dataset.x === undefined ? null : { x: Number(art.dataset.x), y: Number(art.dataset.y), r: Number(el.querySelector("circle")?.getAttribute("r")) || U * 0.42 };
}
const video = (url) => Object.assign(document.createElement("video"), { src: url, muted: true, playsInline: true, preload: "auto" });
const loaded = (v) => v.readyState >= 3 ? null : new Promise(res => { v.addEventListener("canplay", res, { once: true }); v.addEventListener("error", res, { once: true }); });

const mapOf = () => { const root = AirMap.instance?.rendered ? AirMap.instance.element : null; return root?.querySelector(".mf-air-map svg") ?? null; };
const unseen = () => !!globalThis.document?.hidden || !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
/** Where a craft is on this client's map, or null. */
export const spotOnAir = (uuid) => { const svg = mapOf(); return svg ? spotOf(svg, uuid) : null; };
/** A craft blows up where it was seen. Returns when the fireball covers it, in ms. */
export function boomOnAir(spot, actor) {
  if (!mapOf() || unseen() || fxMode() === "off") return 0;
  const { shots, main } = planBoom(spot, actor, spot.r * (actor?.type === "naval_ship" ? 4.6 : 4.2), { space: true });
  return roll(shots) ? main + 250 : 0;
}

/** Draw a volley: { from, to (uuids; no `from`: only the hits), fired: [{ look, fx }] }. Returns how many ms it takes to land, or 0 when this client doesn't show it. */
export function showAir({ from, to, fired }) {
  const svg = mapOf();
  if (!svg || unseen()) return 0;
  const a = from ? spotOf(svg, from) : null, b = spotOf(svg, to);
  if (!b || (from && !a)) return 0;
  const { shots, over } = planShots({ from: a, to: b, radius: b.r, hex: U }, fired.map(f => ({ weapon: {}, look: f.look, shot: { fx: f.fx } })), { most: MOST });
  if (!shots.length) return 0;
  roll(shots);
  return over + 200;
}
/** Start planned shots. False when there are none. */
function roll(shots) {
  if (!shots.length) return false;
  const many = new Map(), films = new Map(), group = { t0: null };
  for (const s of shots) for (const url of [s.url, s.hit?.url]) if (url) many.set(url, (many.get(url) ?? 0) + 1);
  const film = (url, at, rate = 1) => { const t = many.get(url) > 6 ? Math.round(at / TOGETHER) * TOGETHER : at, k = `${url}|${t}`; if (!films.has(k)) films.set(k, { v: Object.assign(video(url), { playbackRate: rate }), rate, at: t, group, on: false }); return films.get(k); };
  live.push(...shots.flatMap(s => [s.url && { film: film(s.url, s.delay), a: s.a, b: s.b, start: s.start, end: s.end, cut: s.cut }, s.hit && { film: film(s.hit.url, s.hit.at, s.hit.rate), p: s.hit.p, size: s.hit.size }]).filter(Boolean));
  // All of them start from the same moment, once they are there.
  Promise.race([Promise.all([...films.values()].map(f => loaded(f.v))), new Promise(res => setTimeout(res, LOADING))]).then(() => { group.t0 = now(); go(); });
  return true;
}
const go = () => { globalThis.cancelAnimationFrame(frame); frame = globalThis.requestAnimationFrame(draw); };
/** Everything where it belongs on the map as it is now. */
function draw() {
  const root = AirMap.instance?.rendered ? AirMap.instance.element : null, map = root?.querySelector(".mf-air-map"), m = map?.querySelector("svg")?.getScreenCTM?.();
  if (!m) { clearAir(); return; }
  if (canvas?.parentElement !== root) { canvas?.remove(); canvas = Object.assign(document.createElement("canvas"), { className: "mf-air-fx" }); root.append(canvas); }
  const r = map.getBoundingClientRect(), o = root.getBoundingClientRect(), time = now(), dpr = Math.min(2, globalThis.devicePixelRatio || 1), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr), ctx = canvas.getContext("2d");
  Object.assign(canvas.style, { left: `${r.left - o.left - root.clientLeft}px`, top: `${r.top - o.top - root.clientTop}px`, width: `${r.width}px`, height: `${r.height}px` });
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const at = (p) => ({ x: (p.x * m.a + m.e - r.left) * dpr, y: (p.y * m.d + m.f - r.top) * dpr });
  live = live.filter(c => {
    const { film } = c, v = film.v, t = film.group.t0 === null ? -1 : time - film.group.t0 - film.at;
    if (t < 0) return true;
    if (!film.on) { film.on = true; v.playbackRate = film.rate; v.play()?.catch?.(() => {}); }
    if (v.error || v.ended || (c.cut && t > c.cut) || t > (v.duration || 3) * 1000 / film.rate + 800) return false;
    const W = v.videoWidth, H = v.videoHeight;
    if (!W || v.readyState < 2) return true;
    if (c.p) { const p = at(c.p), k = c.size * m.a * dpr / W; ctx.setTransform(k, 0, 0, k, p.x, p.y); ctx.globalAlpha = 1; ctx.drawImage(v, -W / 2, -H / 2); return true; }
    const p = at(c.a), q = at(c.b), k = 1 / Math.max(1, W - c.start - c.end), cos = (q.x - p.x) * k, sin = (q.y - p.y) * k;
    ctx.setTransform(cos, sin, -sin, cos, p.x, p.y);
    ctx.globalAlpha = c.cut ? Math.max(0, Math.min(1, (c.cut - t) / 250)) : 1;
    ctx.drawImage(v, -c.start, -H / 2);
    return true;
  });
  if (live.length) go(); else clearAir();
}
/** Nothing more to be seen. */
export function clearAir() { globalThis.cancelAnimationFrame(frame); for (const c of live) c.film.v.pause?.(); live = []; canvas?.remove(); canvas = null; }
/** How many clips are under way (for tests). */
export const clipsLive = () => ({ drawn: live.length, videos: new Set(live.map(c => c.film)).size });

/** When the world is ready: what the others fire. */
export function registerAirFx() {
  game.socket?.on?.("system.mech-foundry", (data) => { if (data?.eventType === AIR_FX && Array.isArray(data.fired) && data.fired.length <= 200) showAir(data); });
}
