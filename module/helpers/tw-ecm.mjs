/**
 * Electronic warfare on the map (core rulebook pp. 196–201; details checked against MegaMek
 * ComputeECM / ComputeC3Spotter / ComputeTerrainMods): ECM suites, active
 * probes and C3 networks. What a unit carries comes from tw-gear.mjs.
 *
 * Sides: Foundry token disposition. Units are enemies when their dispositions
 * differ (a secret token counts as hostile).
 *
 * - ECM suite: a 6-hex bubble around the unit (not while shut down or destroyed).
 *   Against an enemy's attack, an ECM bubble over the attacker or the target
 *   cancels Artemis IV / V; one over the target cancels the Narc-capable missile
 *   bonus. An active probe can't see out of one or into one (a Bloodhound can).
 *   An Angel suite also stops Bloodhounds and boosted C3, and makes Streak
 *   launchers roll for how many missiles hit.
 * - ECCM (Tactical Operations; MegaMek ComputeECM, not in the core rulebook): a
 *   suite set to it makes no bubble, but undoes one enemy suite standing within its
 *   range (an Angel any number of lesser ones), and otherwise counts against the
 *   enemy ECM over a place. An Angel can do both at once, as two ordinary suites.
 * - Active probe (Beagle 4, Clan 5, Bloodhound 8, light 3 hexes): smoke adds
 *   nothing to hit a target within the probe's range (a C3 network mate's
 *   probe counts too).
 * - C3: units sharing a network name on their sheets (and a side) fire with the
 *   range bracket of the member closest to the target that can see it — the
 *   attacker's own distance still sets the minimum range modifier and whether
 *   the target is in range at all. A standard network needs a working C3
 *   master; a C3i network is C3i units only. With the attacker, that member or
 *   the master inside an enemy ECM bubble it still works, but each range
 *   bracket gained costs +1 (core rulebook p. 199).
 * - A unit with its stealth armor on uses its ECM for that: no bubble, C3,
 *   probe, Artemis or Narc bonus of its own (tw-armor.mjs).
 */
import { unitGear } from "./tw-gear.mjs";
import { stealthActive, stealthOn } from "./tw-armor.mjs";
import { GROUND_HEX_M, metersToHexes, pixelsPerMeter } from "./tw-scale.mjs";
import { mapAttackTerrain, unitElevation } from "./tw-terrain.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { narcPods } from "./tw-weapons.mjs";

const num = (v) => Number(v) || 0;

/** A token's side from its disposition: hostile and secret both count as hostile. */
export function sideOf(token) {
  const d = token?.document?.disposition ?? token?.disposition ?? 0;
  return d === -2 ? -1 : num(d);
}

/** Are two tokens on opposing sides? */
export const opposed = (a, b) => sideOf(a) !== sideOf(b);

const centerOf = (t) => t?.center ?? null;
const sceneTokens = () => (globalThis.canvas?.tokens?.placeables ?? []).filter(t => t.actor?.system?.attached?.mode !== 'inside'); // (nothing works from inside a vehicle)
const pxHex = () => pixelsPerMeter() * GROUND_HEX_M;

/** Can this unit's electronics work now (not shut down or destroyed)? */
function operating(actor) {
  return !!actor && !actor.system?.conditions?.shutdown && !unitDestroyed(actor);
}

/** What a unit's ECM suite is set to: 'ecm', 'eccm' or (Angel only) 'both'. */
export function ecmMode(actor) {
  const mode = actor?.system?.gear?.ecmMode;
  return mode === 'eccm' || (mode === 'both' && /angel/i.test(unitGear(actor).ecm.kind ?? '')) ? mode : 'ecm';
}

/**
 * The electronic fields on the scene, once ECCM has undone what it can: [{ token, name,
 * range (hexes), side, angel, eccm }], and the ECM pods ({ pod: true, side: the side of
 * the unit they jam }).
 */
export function ecmSources(tokens = sceneTokens(), { pxPerHex = pxHex() } = {}) {
  const ecm = [], eccm = [], pods = [];
  for (const t of tokens) {
    const a = t?.actor;
    if (a && centerOf(t) && narcPods(a, 'ecm').length) pods.push({ token: t, name: 'an ECM pod', range: 0, side: sideOf(t), pod: true });
    // A suite running its unit's stealth armor makes no bubble.
    if (!a || !centerOf(t) || !operating(a) || stealthOn(a)) continue;
    const suite = unitGear(a).ecm;
    if (!suite?.working) continue;
    const mode = ecmMode(a), field = { token: t, name: a.name, range: suite.range ?? 6, side: sideOf(t), angel: /angel/i.test(suite.kind ?? '') && mode !== 'both' };
    if (mode !== 'eccm') ecm.push(field);
    if (mode !== 'ecm') eccm.push({ ...field, eccm: true });
  }
  if (!eccm.length) return [...pods, ...ecm];
  const spent = new Set(), strongest = (x, y) => Number(y.angel) - Number(x.angel);
  const left = ecm.sort(strongest).filter(e => {
    const c = eccm.sort(strongest).find(k => !spent.has(k) && k.side !== e.side && (k.angel || !e.angel)
      && hexesFromPx(Math.hypot(centerOf(k.token).x - centerOf(e.token).x, centerOf(k.token).y - centerOf(e.token).y), pxPerHex) <= k.range);
    if (c && c.angel === e.angel) spent.add(c); // one for one; an Angel undoes lesser suites for nothing
    return !c;
  });
  return [...pods, ...left, ...eccm.filter(c => !spent.has(c))];
}

/**
 * Canvas pixels → Total Warfare hexes, the same way weapon range is measured
 * (tw-scale.mjs metersToHexes: distance in metres, 30 m a hex, rounded up).
 */
const hexesFromPx = (px, pxPerHex) => metersToHexes(px / pxPerHex * GROUND_HEX_M, GROUND_HEX_M);

/** Is enemy ECM stronger than the side's own ECCM at a point? Angels first, then the rest, by number. */
function beats(sources, side, p, pxPerHex) {
  const n = (eccm, angel) => sources.filter(s => !s.pod && !!s.eccm === eccm && (s.side === side) === eccm && !!s.angel === angel
    && hexesFromPx(Math.hypot(centerOf(s.token).x - p.x, centerOf(s.token).y - p.y), pxPerHex) <= s.range).length;
  const over = n(false, true) - n(true, true);
  return over > 0 || (!over && n(false, false) > n(true, false));
}

/** Distance from point p to the segment a–b (pixels). */
function segDist(p, a, b) {
  const c = closestOn(p, a, b);
  return Math.hypot(p.x - c.x, p.y - c.y);
}
/** The point of the segment a–b closest to p. */
function closestOn(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/**
 * The enemy ECM (to `side`) covering any hex on the line from a to b — a single
 * hex when b is omitted — or null. Covered when the closest point of the line
 * is within the suite's range, measured like weapon range (6 hexes = 180 m), and
 * the side's own ECCM there doesn't make up for it. `angel`: Angel suites only.
 */
export function enemyECM(side, a, b = a, { sources = ecmSources(), pxPerHex = pxHex(), angel = false } = {}) {
  if (!a || !b || !(pxPerHex > 0)) return null;
  for (const s of sources) {
    // A pod only jams the unit it sits on: lines that start or end there, for its own side.
    if (s.pod) { const c = centerOf(s.token); if (s.side === side && [a, b].some(p => Math.hypot(p.x - c.x, p.y - c.y) < 1)) return s; continue; }
    if (s.side === side || s.eccm || (angel && !s.angel)) continue;
    const c = centerOf(s.token);
    if (hexesFromPx(segDist(c, a, b), pxPerHex) > s.range) continue;
    if (!sources.some(x => x.eccm) || beats(sources, side, closestOn(c, a, b), pxPerHex)) return s;
  }
  return null;
}

/** Hex distance between two tokens, measured like weapon range. */
function hexDist(a, b, pxPerHex = pxHex()) {
  const p = centerOf(a), q = centerOf(b);
  return p && q && pxPerHex > 0 ? hexesFromPx(Math.hypot(q.x - p.x, q.y - p.y), pxPerHex) : null;
}

/**
 * The C3 network a unit belongs to right now: { role, name, members: [token] }
 * (members include the unit itself), or null when it has no working link.
 */
export function c3Network(token, { tokens = sceneTokens(), sources = ecmSources(tokens), pxPerHex = pxHex() } = {}) {
  const actor = token?.actor;
  const own = actor && operating(actor) && !stealthActive(actor) ? unitGear(actor).c3 : null;
  if (!own?.working || !own.network) return null;
  const side = sideOf(token);
  const all = tokens.filter(t => {
    if (!t?.actor || !centerOf(t) || sideOf(t) !== side || !operating(t.actor) || stealthActive(t.actor)) return false;
    const c3 = unitGear(t.actor).c3;
    return c3?.working && c3.network === own.network && (c3.role === 'c3i') === (own.role === 'c3i');
  });
  if (!all.some(t => t === token)) all.push(token);
  // Standard C3 needs a working master; every member links to it.
  const master = own.role === 'c3i' ? null : all.find(t => unitGear(t.actor).c3.role === 'master');
  if (own.role !== 'c3i' && !master) return null;
  // Enemy ECM on a member, or on its master, degrades the link instead of cutting it (core rulebook p. 199).
  const at = (t) => enemyECM(side, centerOf(t), undefined, { sources, pxPerHex, angel: !!unitGear(t.actor).c3.boosted });
  const jam = new Map(all.map(t => [t, (at(t) ?? (master ? at(master) : null))?.name ?? '']));
  return { role: own.role, name: own.network, members: all, jam, master: master ?? null };
}

/**
 * The network mate that lends its range: the closest (to the target) member with
 * line of sight, closer than the attacker; one free of enemy ECM if there is any.
 * { token, name, range, jammed (the ECM's name, or '') } or null.
 */
export function c3Spotter(attackerToken, targetToken, opts = {}) {
  const net = c3Network(attackerToken, opts);
  if (!net || !targetToken) return null;
  const pxPerHex = opts.pxPerHex ?? pxHex();
  const own = hexDist(attackerToken, targetToken, pxPerHex);
  let best = null;
  const mine = net.jam.get(attackerToken) ?? '';
  for (const t of net.members) {
    if (t === attackerToken || t === targetToken) continue;
    const d = hexDist(t, targetToken, pxPerHex);
    const jammed = mine || net.jam.get(t) || '';
    if (d == null || d >= (own ?? Infinity) || (best && (!!jammed === !!best.jammed ? d >= best.range : !!jammed))) continue;
    // Line of sight from the spotter, levels included (no terrain regions: clear).
    const map = mapAttackTerrain(t.actor, targetToken.actor, centerOf(t), centerOf(targetToken), {
      pxPerHex, attackerElevation: unitElevation(t.actor, t.document), targetElevation: unitElevation(targetToken.actor, targetToken.document) });
    if (map?.line?.blocked) continue;
    best = { token: t, name: t.actor?.name ?? t.name ?? '', range: d, jammed };
  }
  return best;
}

/**
 * A working active probe that reaches the target (the attacker's, or a C3
 * network mate's), not looking through enemy ECM: { name, owner } or null.
 */
export function probeReaching(attackerToken, targetToken, opts = {}) {
  if (!attackerToken?.actor || !targetToken) return null;
  const sources = opts.sources ?? ecmSources(opts.tokens);
  const pxPerHex = opts.pxPerHex ?? pxHex();
  const net = c3Network(attackerToken, { ...opts, sources, pxPerHex });
  const candidates = [attackerToken, ...(net?.members ?? []).filter(t => t !== attackerToken)];
  for (const t of candidates) {
    if (!operating(t.actor) || stealthActive(t.actor)) continue;
    const p = unitGear(t.actor).probe;
    if (!p?.working) continue;
    const d = hexDist(t, targetToken, pxPerHex);
    if (d == null || d > num(p.range)) continue;
    if ([t, targetToken].some(x => enemyECM(sideOf(t), centerOf(x), undefined, { sources, pxPerHex, angel: p.kind === 'bloodhound' }))) continue;
    return { name: p.name || 'Active probe', owner: t.actor.name, range: p.range };
  }
  return null;
}

/**
 * Everything the fire dialog needs for one attacker → target pair:
 * { artemisECM, narcECM, angelECM, probe, c3 } (the ECM entries name the suite, or '').
 */
export function electronicWarfare(attackerToken, targetToken, opts = {}) {
  const tokens = opts.tokens ?? sceneTokens();
  const sources = opts.sources ?? ecmSources(tokens);
  const pxPerHex = opts.pxPerHex ?? pxHex();
  const o = { tokens, sources, pxPerHex };
  const side = sideOf(attackerToken);
  const a = centerOf(attackerToken), b = centerOf(targetToken);
  const own = stealthActive(attackerToken?.actor) ? 'its own stealth armor' : '';
  const atSelf = a ? enemyECM(side, a, a, o) : null;
  const atTarget = b ? enemyECM(side, b, b, o) : null;
  return {
    artemisECM: (atSelf ?? atTarget)?.name ?? own,
    angelECM: [a, b].map(p => p && enemyECM(side, p, p, { ...o, angel: true })).find(Boolean)?.name ?? '',
    narcECM: atTarget ? atTarget.name : own,
    probe: probeReaching(attackerToken, targetToken, o),
    c3: c3Spotter(attackerToken, targetToken, o)
  };
}
