/**
 * Weapon fire as everybody sees it, for everything on a unit sheet: 'Mechs, vehicles, infantry, fighters and ships. Purely visual: nothing here changes a roll or the card.
 *
 * - Each weapon gets one of JB2A's animations by what it is (fx-library.mjs), played by Sequencer on a scene and by this system itself on the air and space map, which is no scene (apps/air-fx.mjs).
 * - A weapon on a unit sheet can name an animation of its own (a JB2A path such as "jb2a.lasershot.red", with a hit, a delay between projectiles, a travel time, a number of shots and a size).
 * - The module Automated Animations can have the rest instead (world setting `weaponFx`), or when there is no JB2A: it goes by the weapons' names. It doesn't know which shots of a volley hit.
 *
 * What flies: one projectile per missile (but see drawnVolley: half of them, and ten at most), pellet, or Ultra or Rotary shot (the Cluster Hits Table says how many land), else one, or a short burst for what fires bursts. Hits strike the target;
 * misses go by it, or fall short. Shots out of range, jammed, or of a Streak without a lock aren't drawn.
 */
import { clipUrl, flightClip, libraryThere, lookOf, LOOKS, shotLook } from "./fx-library.mjs";

const num = (v) => Number(v) || 0;

/** Most projectiles drawn for one weapon (an LRM 20 draws all 20). */
const MAX_PROJECTILES = 20;
/** Most projectiles a weapon's own "Shots" setting may ask for. */
const MAX_SETTING_SHOTS = 50;
/** Longest the volley's chat card waits for its animations (ms); they may play on after it. */
const ANIMATION_LIMIT = 10000;
/** Pause between one weapon's animation and the next in a volley (ms). */
const WEAPON_STAGGER = 250;

/** Is the Sequencer module active? */
export function sequencerActive() {
  return typeof globalThis.Sequence !== 'undefined' && !!game.modules?.get?.('sequencer')?.active;
}

/** Is the Automated Animations module active with its API? */
export function automatedAnimationsActive() {
  return !!game.modules?.get?.('autoanimations')?.active && typeof globalThis.AutomatedAnimations?.playAnimation === 'function';
}

/**
 * How a fired shot animates: { count, hits } projectiles, or null when the
 * weapon didn't fire (out of range, jammed, a Streak without a lock).
 */
export function shotProjectiles(weapon, shot) {
  if (!shot || shot.outOfRange || shot.jammed) return null;
  if (shot.fx) return shot.fx;
  if (weapon?.streak && !shot.hit) return null;
  const hr = shot.hitResult;
  const ci = hr?.clusterInfo;
  if (ci) {
    // (of more than are ever drawn, the same share hits)
    const size = num(ci.size) || 1, all = { count: size, hits: Math.min(size, num(ci.missiles)) };
    return size > MAX_PROJECTILES ? plannedProjectiles(all, MAX_PROJECTILES) : all;
  }
  if (hr?.baFire) {
    const b = hr.baFire;
    const count = num(b.kind === 'missile' ? b.missiles : b.troopers) || 1;
    return { count: Math.min(MAX_PROJECTILES, count), hits: Math.min(MAX_PROJECTILES, num(b.hits)) };
  }
  const n = Math.min(MAX_PROJECTILES, Math.max(1, num(weapon?.clusterSize) || 1));
  return { count: n, hits: shot.hit ? n : 0 };
}

/**
 * Where a missed projectile lands: just outside the target token's edge — 15–50 %
 * of its radius beyond it — at a random angle, never on a line that would
 * cross the token (a shot "through" the target would read as a hit), so it
 * flies past a side or falls short.
 * @param {{x,y}} from     the attacker's centre
 * @param {{x,y}} to       the target's centre
 * @param {number} radius  the target token's radius in pixels
 */
export function missPoint(from, to, radius, rand = Math.random) {
  const R = Math.max(1, num(radius));
  const clear = (p) => segDist(to, from, p) > R;
  for (let tries = 0; tries < 24; tries++) {
    const angle = rand() * 2 * Math.PI;
    const d = R * (1.15 + 0.35 * rand());
    const p = { x: to.x + Math.cos(angle) * d, y: to.y + Math.sin(angle) * d };
    if (clear(p)) return p;
  }
  // Fallback: square to the line of fire, off one side.
  const base = Math.atan2(to.y - from.y, to.x - from.x) + (rand() < 0.5 ? 1 : -1) * Math.PI / 2;
  return { x: to.x + Math.cos(base) * R * 1.3, y: to.y + Math.sin(base) * R * 1.3 };
}

/** Distance from point p to the segment a–b. */
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * The target's radius in pixels: half the larger side of its token, or half a
 * 30 m hex for a building's wall point (no token).
 */
export function targetRadius(target, pxPerMeter = 1) {
  const size = num(globalThis.canvas?.grid?.size) || 100;
  const w = num(target?.w) || num(target?.document?.width) * size;
  const h = num(target?.h) || num(target?.document?.height) * size;
  return Math.max(w, h) > 0 ? Math.max(w, h) / 2 : 15 * pxPerMeter;
}

/** Pixels per metre on the current scene (tw-scale.mjs, imported lazily to keep this leaf light). */
async function pxPerMeter() {
  try { return (await import("./tw-scale.mjs")).pixelsPerMeter() || 1; } catch { return 1; }
}

/** A real canvas token (not a building's wall point, which is only a location). */
const isToken = (t) => t?.document?.documentName === 'Token';

/**
 * The projectile count after the weapon's "Shots" setting: -1 (or blank) keeps
 * the rules count; a positive number replaces it, with the same share landing on
 * the target (at least one when anything hit, none on a miss).
 */
export function plannedProjectiles(proj, shotsSetting) {
  const n = Math.trunc(num(shotsSetting));
  if (!proj || shotsSetting === undefined || shotsSetting === '' || n <= 0) return proj;
  const count = Math.min(MAX_SETTING_SHOTS, n);
  if (!proj.hits) return { count, hits: 0 };
  return { count, hits: Math.min(count, Math.max(1, Math.round(count * proj.hits / proj.count))) };
}

/** Most missiles drawn for everything a unit fires at once. */
export const MOST_MISSILES = 10;
/**
 * What is drawn of a volley: for each of `fired` ({ weapon, shot, look? }) its { count, hits }, or null. Every missile is a clip of its own, and a pair of MRM 40s would bring a game to its knees: of a launcher's
 * missiles half are drawn, rounded up, and of all launchers together MOST_MISSILES, shared out by size with one for each at least. As many of them hit as in the attack. A number of shots set on the sheet stands.
 */
export function drawnVolley(fired) {
  const out = fired.map(f => plannedProjectiles(shotProjectiles(f.weapon, f.shot), f.weapon?.animationShots)), set = (f) => Math.trunc(num(f.weapon?.animationShots)) > 0;
  const racks = fired.map((f, i) => ({ i, all: out[i], want: Math.ceil((out[i]?.count ?? 0) / 2) })).filter(({ i, all }) => all && !set(fired[i]) && (fired[i].look ?? lookOf(fired[i].weapon)) === 'missile');
  const total = racks.reduce((t, r) => t + r.want, 0), share = Math.min(1, MOST_MISSILES / Math.max(1, total));
  for (const r of racks) r.n = Math.max(1, Math.floor(r.want * share));
  for (const r of [...racks].sort((a, b) => (b.want * share - b.n) - (a.want * share - a.n))) if (r.n < r.want && racks.reduce((t, x) => t + x.n, 0) < MOST_MISSILES) r.n++;
  for (const r of racks) out[r.i] = plannedProjectiles(r.all, r.n);
  return out;
}

/** The weapon's animation size multiplier (1 = as drawn). */
export function animationSize(weapon) {
  const v = Number(weapon?.animationSize);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

/** Which of `count` projectiles hit: `hits` different indices at random (all of them if hits ≥ count). */
export function pickHits(count, hits, rand = Math.random) {
  const order = Array.from({ length: Math.max(0, count) }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return new Set(order.slice(0, Math.max(0, hits)));
}

/**
 * One weapon's Sequencer animation: each projectile flies (hits to the target,
 * misses just past its edge), and on a hit the impact effect plays on the
 * target as that projectile arrives. Each projectile is its own sequence, so
 * its impact waits for it alone.
 */
async function playSequencer(source, target, weapon, shot, proj, startDelay, ppm) {
  const gap = weapon.animationDelay === undefined || weapon.animationDelay === '' ? 50 : num(weapon.animationDelay);
  const size = animationSize(weapon);
  const impact = String(weapon.animationImpact ?? '').trim();
  const hitSet = pickHits(proj.count, proj.hits);
  const to = target.center ?? target;
  const radius = targetRadius(target, ppm);
  const runs = [], hexes = Math.hypot(to.x - source.center.x, to.y - source.center.y) / (30 * ppm);
  for (let i = 0; i < proj.count; i++) {
    const hit = hitSet.has(i);
    const dest = !hit ? missPoint(source.center, to, radius) : isToken(target) ? target : to;
    const seq = new globalThis.Sequence();
    const clip = flightClip(String(weapon.animation).trim(), hexes, { thick: 1 });
    let fx = seq.effect().file(clip?.url ?? weapon.animation);
    if (clip) fx = fx.template({ gridSize: 200, startPoint: clip.start, endPoint: clip.end });
    fx = fx.atLocation(isToken(source) ? source : source.center).stretchTo(dest).delay(startDelay + i * gap);
    if (num(weapon.animationDuration) > 0) fx = fx.duration(num(weapon.animationDuration));
    if (size !== 1) fx = fx.scale(size);
    if (hit && impact) {
      // The impact starts just before the projectile's end, on the target.
      fx.waitUntilFinished(-100);
      const im = seq.effect().file(impact).atLocation(dest);
      if (isToken(target)) im.scaleToObject(size); else if (size !== 1) im.scale(size);
    }
    runs.push(seq.play());
  }
  await Promise.all(runs);
}

/** How weapon fire is shown: 'builtin' (JB2A by what each weapon is), 'aa' (Automated Animations first) or 'off'. */
export function fxMode() { try { const v = game.settings.get("mech-foundry", "weaponFx"); return ["aa", "off"].includes(v) ? v : "builtin"; } catch { return "builtin"; } }

/**
 * Where a shot that misses goes: past one side of the target and on, or short of it, but never across it (see missPoint).
 */
export function strayPoint(from, to, radius, rand = Math.random) {
  const R = Math.max(1e-6, num(radius)), d = Math.hypot(to.x - from.x, to.y - from.y);
  if (d > 2.5 * R && rand() < 0.75) {
    const ux = (to.x - from.x) / d, uy = (to.y - from.y) / d, on = R * (1.5 + 2.5 * rand()), side = (rand() < 0.5 ? 1 : -1) * R * (1.3 + 0.5 * rand()) * (d + on) / d;
    const p = { x: to.x + ux * on - uy * side, y: to.y + uy * on + ux * side };
    if (segDist(to, from, p) > R * 1.05) return p;
  }
  return missPoint(from, to, R, rand);
}

/** Most shots drawn for one weapon that fires bursts. */
const MAX_BURST = 14;
/**
 * Everything to be drawn for a volley, in any unit of length: { shots: [{ url, start, end, a, b, delay, cut, hit: { url, p, at (ms), size } | null }], over (ms until the last has landed) }.
 * @param {object} o  from, to: { x, y } (from null: only what is seen at the target); radius: of the target; hex: the length of a hex
 * @param {object[]} fired  [{ weapon, shot, look? }]
 */
export function planShots({ from, to, radius, hex }, fired, { most = MAX_PROJECTILES, rand = Math.random } = {}) {
  const shots = [], list = fired.map(f => ({ ...f, proj: shotProjectiles(f.weapon, f.shot) })).filter(f => f.proj), stagger = Math.min(WEAPON_STAGGER, 2500 / Math.max(1, list.length));
  const d = from ? Math.hypot(to.x - from.x, to.y - from.y) : 0, hexes = d / hex;
  let over = 0;
  list.forEach(({ weapon, proj, look: kind }, slot) => {
    const look = shotLook(weapon, hexes, kind ?? lookOf(weapon));
    if (!look) return;
    // One shot of a weapon that fires bursts is several; a great many missiles are fewer, as many of them good.
    const n = Math.min(Math.max(proj.count, MAX_BURST), proj.count * look.burst), p = n !== proj.count || n > most ? plannedProjectiles(proj, Math.min(n, most)) : proj, good = pickHits(p.count, p.hits, rand);
    const swing = LOOKS[look.kind].pad?.[0] > 0 && d > 0;
    for (let i = 0; i < p.count; i++) {
      const hit = good.has(i), spread = p.count > 1 ? radius * 0.55 * Math.sqrt(rand()) : 0, turn = rand() * 2 * Math.PI, delay = slot * stagger + i * look.gap;
      const dodge = swing ? (rand() < 0.5 ? 0.8 : -0.8) : 0;
      const b = hit || !from ? { x: to.x + Math.cos(turn) * spread, y: to.y + Math.sin(turn) * spread }
        : swing ? { x: from.x + (to.x - from.x) * Math.cos(dodge) - (to.y - from.y) * Math.sin(dodge), y: from.y + (to.x - from.x) * Math.sin(dodge) + (to.y - from.y) * Math.cos(dodge) } : strayPoint(from, to, radius + hex * 0.3, rand); // (clear of it with the spark at its end)
      const flies = !!look.url && !!from && Math.hypot(b.x - from.x, b.y - from.y) > hex * 0.15, at = delay + (flies ? look.land : 0);
      if (!flies && !hit) continue;
      shots.push({ url: flies ? look.url : null, start: look.start, end: look.end, a: from, b, delay, cut: look.cut, hit: hit && look.hitUrl ? { url: look.hitUrl, p: b, at, size: look.hitSize * hex } : null });
      over = Math.max(over, at + 350);
    }
  });
  return { shots, over };
}
const pause = (ms) => new Promise(res => setTimeout(res, ms));
/** Play planned shots on the scene in view, for everybody. */
function playOnScene(shots, source = null, { local = false } = {}) {
  const seq = new globalThis.Sequence();
  for (const s of shots) {
    if (s.url) { const fx = seq.effect().file(s.url).template({ gridSize: 200, startPoint: s.start, endPoint: s.end }).atLocation(isToken(source) ? source : s.a).stretchTo(s.b).delay(s.delay); if (s.cut) fx.duration(s.cut).fadeOut(250); }
    if (s.hit) { const fx = seq.effect().file(s.hit.url).atLocation(s.hit.p).size({ width: s.hit.size, height: s.hit.size }).delay(s.hit.at); if (s.hit.rate) fx.playbackRate(s.hit.rate); if (s.hit.cut) fx.duration(s.hit.cut).fadeOut(900); if (s.hit.under) fx.belowTokens(); }
  }
  Promise.resolve(seq.play(local ? { local: true } : undefined)).catch(e => console.warn('mech-foundry | weapon animation failed', e));
}

/**
 * Animate a resolved volley. `fired`: [{ weapon, shot }] in firing order
 * (shot = the resolveWeaponShot context). Never throws, and never holds up the
 * caller for more than `limit` ms, even if a module's animation never ends.
 */
export async function animateVolley(attackerToken, target, fired = [], { limit = ANIMATION_LIMIT } = {}) {
  if (!attackerToken?.center || !(target?.center ?? (target?.x !== undefined ? target : null))) return;
  const how = fxMode();
  if (how === 'off') return;
  const seq = sequencerActive();
  const aa = automatedAnimationsActive() && (how === 'aa' || !seq || !libraryThere());
  if (!seq && !aa) return;
  const ppm = await pxPerMeter();
  const jobs = [], ours = [];
  let slot = 0;
  const drawn = drawnVolley(fired);
  for (const [i, { weapon, shot, look }] of fired.entries()) {
    const proj = drawn[i];
    if (!proj) continue;
    const startDelay = slot++ * WEAPON_STAGGER;
    try {
      if (seq && String(weapon.animation ?? '').trim()) {
        jobs.push(playSequencer(attackerToken, target, weapon, shot, proj, startDelay, ppm).catch(e => console.warn('mech-foundry | weapon animation failed', e)));
      } else if (seq && !(aa && isToken(target) && !look)) {
        ours.push({ weapon, shot: { ...shot, fx: proj }, look });
      } else if (aa && isToken(target)) {
        // A-A needs real target tokens (not a building's wall point).
        const item = { name: weapon.name, flags: {} };
        const run = () => globalThis.AutomatedAnimations.playAnimation(attackerToken, item, {
          targets: [target], hitTargets: proj.hits > 0 ? [target] : [], playOnMiss: true
        });
        jobs.push(new Promise(res => setTimeout(res, startDelay)).then(run).catch(e => console.warn('mech-foundry | Automated Animations failed', e)));
      }
    } catch (e) {
      console.warn('mech-foundry | weapon animation failed', e);
    }
  }
  if (ours.length) try {
    const { shots, over } = planShots({ from: attackerToken.center, to: target.center ?? target, radius: targetRadius(target, ppm), hex: 30 * ppm }, ours);
    if (shots.length) { playOnScene(shots, attackerToken); jobs.push(pause(over)); }
  } catch (e) { console.warn('mech-foundry | weapon animation failed', e); }
  let timer;
  await Promise.race([Promise.all(jobs), new Promise(res => { timer = setTimeout(res, limit); })]);
  clearTimeout(timer);
}

/** Shots as a card tells of them, for those that keep no list of their own. */
export const firedOf = (shots) => shots.map(shot => ({ weapon: { name: shot.weaponName }, shot }));

/** An explosion on the ground of a scene, so many hexes around a point. Nobody waits for it. */
export async function animateBlast(scene, p, radius = 0) {
  if (fxMode() === 'off' || !sequencerActive() || globalThis.canvas?.scene !== scene || !p) return;
  try {
    const hex = 30 * await pxPerMeter(), { shots } = planShots({ from: null, to: p, radius: 0, hex: hex * (radius ? (2 * radius + 1) * 0.8 : 1) }, [{ weapon: { name: '' }, shot: { hit: true }, look: 'blast' }]);
    if (shots.length) playOnScene(shots);
  } catch (e) { console.warn('mech-foundry | explosion failed', e); }
}

const TROOPS = new Set(['infantry', 'battle_armor']);
/**
 * A unit blows up at `c`: { shots, over } like planShots, and `main`: when the fireball comes. A few bursts across it, the fireball, more bursts, and smoke over cracked ground. `size`: how wide the fireball is; foot soldiers get less of it.
 */
export function planBoom(c, actor, size, { space = false, rand = Math.random } = {}) {
  const small = TROOPS.has(actor?.type), big = actor?.type === 'naval_ship', shots = [], put = (paths, at, width, more = {}) => { const url = clipUrl(paths); if (url) shots.push({ url: null, hit: { url, p: more.p ?? c, at, size: width, ...more } }); };
  const around = () => { const a = rand() * 2 * Math.PI, d = size * 0.2 * Math.sqrt(rand()); return { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d }; }, burst = (at, k) => put(['jb2a.explosion.01.orange', 'jb2a.explosion.01'], at, size * k, { p: around() });
  if (small) { for (let i = 0; i < 3; i++) burst(i * 140, 0.6); return { shots, over: 900, main: 250 }; }
  const before = big ? 7 : 3, main = before * 150 + 100;
  for (let i = 0; i < before; i++) burst(i * 150, 0.35);
  if (!space) put(['jb2a.impact.ground_crack.orange.02', 'jb2a.impact.ground_crack.orange'], main, size * 1.05, { under: true });
  put(['jb2a.explosion.03.blueyellow', 'jb2a.explosion.03'], main - 60, size * 0.9);
  put(['jb2a.fireball.explosion.orange', 'jb2a.fireball.explosion', 'jb2a.explosion.01.orange'], main, size * 1.15, { rate: 2.2 }); // (it burns for four seconds otherwise)
  for (let i = 0; i < (big ? 5 : 2); i++) burst(main + 750 + i * 190, 0.35);
  if (!space) put(['jb2a.smoke.plumes.01.grey', 'jb2a.smoke.plumes'], main + 900, size * 0.8, { cut: 5000 });
  return { shots, over: main + 1800, main };
}
const calm = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
/** A token's unit blows up, on this client's screen alone: each of them sees to it (apps/wrecks.mjs). */
export async function boomOnScene(token, actor) {
  if (fxMode() === 'off' || calm() || !sequencerActive() || !token?.center) return;
  const hex = 30 * await pxPerMeter(), wide = TROOPS.has(actor?.type) ? 1.8 : 2.6 + Math.min(1.4, num(actor?.system?.tonnage) / 90), { shots } = planBoom(token.center, actor, Math.max(wide * hex, targetRadius(token) * 2.6));
  if (shots.length) playOnScene(shots, null, { local: true });
}

/** What is sent to the others, and what they answer to (apps/air-fx.mjs). */
export const AIR_FX = 'airFx';
/**
 * A volley on the air or space map, for everybody who has it open. `attacker` null: only what is seen at the target. Returns when the last shot has landed.
 * @param {object[]} fired  [{ weapon, shot, look? }]
 */
export async function animateAir(attacker, target, fired = []) {
  if (fxMode() === 'off' || !target?.uuid || !libraryThere()) return;
  try {
    const drawn = drawnVolley(fired), list = fired.map((f, i) => ({ look: f.look ?? lookOf(f.weapon), fx: drawn[i] })).filter(f => f.fx);
    if (!list.length) return;
    const data = { from: attacker?.uuid ?? '', to: target.uuid, fired: list };
    globalThis.game.socket?.emit?.("system.mech-foundry", { eventType: AIR_FX, ...data });
    const { showAir } = await import("../apps/air-fx.mjs"), over = showAir(data);
    if (over) await pause(Math.min(4500, over));
  } catch (e) { console.warn('mech-foundry | weapon animation failed', e); }
}
