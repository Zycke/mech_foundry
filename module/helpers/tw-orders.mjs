/**
 * Standing orders on the air and space maps (this system's own): a craft or squadron with one plays its turns by itself.
 *
 * It does what a player could do, by the same rules and dice: of all the flights its Safe Thrust allows it takes the one that promises the best shots for the least
 * in return, then fires at the best target its order names (or whoever else it can reach) with what its heat sinks carry away.
 * - It stops and asks when it is crippled, low on fuel, or has nobody left to go for; its turn then waits for its player.
 * - Whoever is out of control or unconscious drifts on as the rules say.
 * - The turns are played on the active GM's client, those of units on the ground too (tw-ground-orders.mjs). The GM can hold all orders (flag `ordersHeld` of the encounter),
 *   or have them wait after each unit (setting `orderPace`): it keeps its turn until the GM says Next (flag `ordersWait`; apps/auto-step.mjs).
 *
 * In the craft's `air` flag (tw-air.mjs): `order` { kind, to (uuid), at (hold: { q, r }), asks, why, ok: [what it was told to carry on with] }.
 */
import { automated, giveUp, mayPlay, playGround } from "./tw-ground-orders.mjs";
import { writeDoc } from "./gm-relay.mjs";
import { airBattle, airDistance, airPoint, airShot, airState, airUnits, altitudeOf, coast, drifter, fieldHexes, flightPlan, flyPlan, hasFlown, hexAhead, hovers, inSpace, sameMap, turned, zoneOf } from "./tw-air.mjs";
import { aeroAngleMod, aeroAttackMods, aeroFireBlock, aeroRangeBracket, aeroSinks, flies, isAero } from "./tw-aero.mjs";
import { attackRun, battleScene, registerSquadRuns } from "./tw-air-runs.mjs";
import { crippled } from "./tw-air-detail.mjs";
import { facingCost, rollPendingControl } from "./tw-aero-flight.mjs";
import { firedThisTurn, gunneryFor, heatToHitMod, hitChance, unitWeapons, weaponBlock } from "./tw-combat.mjs";
import { arcCheck, attackSide, bearing, inArc, weaponArc } from "./tw-facing.mjs";
import { homeOf, roomOn } from "./tw-homecoming.mjs";
import { pilotUnconscious } from "./tw-movement.mjs";
import { endTurn, isUp, oneAtATime } from "./tw-phase-lock.mjs";
import { pendingPSR } from "./tw-psr.mjs";
import { rocksOf } from "./tw-rocks.mjs";
import { asWeapon, crewOut, isDefensive, isShip, landed, shipSinks, shipTurn, volleyDamage } from "./tw-ship.mjs";
import { landIn, landingAt } from "./tw-space.mjs";
import { NEAR, bestKinds, errand, runsErrand, fireLone, fireSquad, joinSquad, leadOf, leadsOf, limitsOf, punch, squadGuns, squadGunnery, squadName, squadOf, squadsNear } from "./tw-squad.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { tokenCenter } from "./tw-terrain.mjs";
import { byVectors, courseOf, driftOf, vectorsOn } from "./tw-vectors.mjs";
import { onUnitUpdate } from "./unit-updates.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
/** The orders: `needs`: whom it names; `air` / `space`: only there. */
export const ORDERS = {
  intercept: { label: "Intercept fighters", hint: "Goes for enemy fighters and small craft" },
  ships: { label: "Attack ships", hint: "Goes for enemy ships" },
  any: { label: "Attack anybody", hint: "Goes for whoever it can hit best" },
  target: { label: "Attack one target…", hint: "Stays on one enemy", needs: "foe" },
  ground: { label: "Attack the ground", hint: "Flies over the battle map and strikes a unit there", air: true },
  escort: { label: "Escort…", hint: "Stays close to a friend and fights whoever comes near it", needs: "friend" },
  hold: { label: "Hold position", hint: "Stays around where it is now and fires at whoever comes into reach" },
  home: { label: "Return and land", hint: "Flies to its ship and lands; without one it leaves the battle" },
  join: { label: "Join its squadron", hint: "Flies after its squadron and takes its place there", hidden: true }
};
/** The order of a craft, its squadron's if it flies in one; or null. */
export const orderOf = (actor) => { const o = airState(leadOf(actor))?.order; return ORDERS[o?.kind] ? o : null; };
/** In words: "Escort: Union Hope". */
export function orderText(o) { const who = o?.to ? globalThis.fromUuidSync?.(o.to)?.name : ""; return !o ? "" : `${ORDERS[o.kind].label.replace("…", "")}${who ? `: ${who}` : ""}`; }
/** Give it an order; '' takes it away. The whole squadron has it. */
export async function giveOrder(actor, kind, { to = "" } = {}) { const lead = leadOf(actor); return airState(lead) ? errand("order", [lead, ...squadOf(lead).slice(1)], { kind, to }, orderNow) : false; }
async function orderNow([actor], { kind, to }) {
  const lead = leadOf(actor), s = airState(lead), list = squadOf(lead);
  if (!s) return false;
  const order = Object.hasOwn(ORDERS, kind) ? { kind, to: String(to ?? ""), at: kind === "hold" ? { q: s.q, r: s.r } : null, asks: "", why: "", ok: [] } : null;
  for (const a of list.length ? list : [lead]) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), order } });
  return true;
}
/** It has asked: it is to carry on. */
export const carryOn = (actor) => errand("carry", everyoneIn(actor), {}, carryNow);
async function carryNow([actor]) { const o = orderOf(actor); if (o) for (const a of everyoneIn(actor)) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), order: { ...o, kind: o.why === "nobody" ? "any" : o.kind, asks: "", why: "", ok: [...(o.ok ?? []), o.why] } } }); }
const everyoneIn = (actor) => { const l = squadOf(actor); return l.length ? l : [actor]; };
/** Are all orders on hold? */
export const onHold = (combat = globalThis.game?.combat) => !!combat?.flags?.["mech-foundry"]?.ordersHeld;
export const holdOrders = (on) => game.user.isGM && game.combat ? game.combat.update({ "flags.mech-foundry.ordersHeld": !!on }) : null;

/** Do units that play themselves wait for the GM after each of them? */
export const stepping = () => { try { return game.settings.get("mech-foundry", "orderPace") === "step"; } catch { return false; } };
const waitKey = (combat) => `${combat.id}|${combat.round}|${combat.phaseName}|${oneAtATime() ? combat.combatant?.id ?? "" : ""}`;
/** The unit that has just played its turn, while the next one waits for the GM: { key, name, uuid }, or null. Whoever passes the turn on ends the wait. */
export const waitingOn = (combat = globalThis.game?.combat) => { const w = combat?.started ? combat.flags?.["mech-foundry"]?.ordersWait : null; return w?.key && w.key === waitKey(combat) ? w : null; };
let passing = false;
/** On to the next (GM). */
export async function nextOrder() {
  const combat = game.combat;
  if (passing || !game.user.isGM || !waitingOn(combat)) return false;
  passing = true;
  try { if (oneAtATime()) await combat.nextTurn(); else await combat.update({ "flags.mech-foundry.ordersWait": null }); } finally { passing = false; }
  return true;
}

/* ---------------- Who is there ---------------- */

const sideOf = (actor) => airUnits().find(u => u.actor.uuid === actor.uuid)?.side ?? 0;
const unitsOn = (actor, foe) => { const mine = sideOf(actor) < 0; return leadsOf(airUnits()).filter(u => u.state && !u.lost && !u.state.entering && u.actor.uuid !== actor.uuid && (u.side < 0) !== mine === foe && sameMap(u.actor, actor)); };
/** The enemies an order goes for. */
function preyOf(actor, o, foes = unitsOn(actor, true)) {
  if (o.kind === "intercept") return foes.filter(u => isAero(u.actor));
  if (o.kind === "ships") return foes.filter(u => isShip(u.actor));
  if (o.kind === "target") return foes.filter(u => u.actor.uuid === o.to || squadOf(u.actor).some(a => a.uuid === o.to));
  return ["home", "join", "ground"].includes(o.kind) ? [] : foes;
}
/** Where it lands: the ship named, its own, or the nearest of its side with room; null when there is none. */
function haven(actor, o) {
  const friends = unitsOn(actor, false).filter(u => isShip(u.actor) && !u.state.low), at = airState(actor), own = o.to || homeOf(actor)?.uuid;
  return !inSpace(actor) ? null : friends.find(u => u.actor.uuid === own) ?? friends.filter(u => roomOn(u.actor, actor.type) > 0).sort((a, b) => airDistance(a.state, at) - airDistance(b.state, at))[0] ?? null;
}
/** Why it stops to ask: [key, words], or null. */
export function troubleOf(actor, o = orderOf(actor)) {
  if (!o || ["home", "join"].includes(o.kind)) return null;
  const list = everyoneIn(actor), bad = list.filter(a => crippled(a.system)), { fuel, safe } = limitsOf(actor), ok = new Set(o.ok ?? []);
  if (!ok.has("crippled") && bad.length * 2 >= list.length && bad.length) return ["crippled", list.length > 1 ? `${bad.length} of ${list.length} are crippled` : "it is crippled"];
  if (!ok.has("fuel") && fuel !== null && fuel <= 3 * safe) return ["fuel", `it has fuel for about ${Math.max(0, Math.floor(fuel / Math.max(1, safe)))} more turns`];
  const foes = unitsOn(actor, true);
  if (ok.has("nobody")) return null;
  if (["intercept", "ships", "target"].includes(o.kind) && !preyOf(actor, o, foes).length) return ["nobody", { intercept: "there are no enemy fighters left", ships: "there are no enemy ships left", target: "its target is gone" }[o.kind]];
  if (o.kind === "escort" && !unitsOn(actor, false).some(u => u.actor.uuid === o.to)) return ["nobody", "whoever it escorted is gone"];
  return o.kind === "ground" && !groundTargets(actor).length ? ["nobody", "there is nobody left on the ground to attack"] : null;
}

/* ---------------- What a place is worth ---------------- */

const POSITION = new Set(["drift", "debris", "air", "screen", "aeroThrust"]);
const P = (tn) => tn > 12 ? 0 : hitChance(Math.max(2, tn)) / 100;
/** What it shoots with, for many looks at it: { guns: [{ damage, heat, bears(angle), mods (by range) }], skill, sinks }. */
function eyeOf(actor) {
  const list = everyoneIn(actor), ship = isShip(actor), share = list.length > 1 ? 0.62 : 1, guns = [];
  const add = (w, arcs, damage, heat) => { if (damage > 0) guns.push({ damage, heat, bears: (a) => arcs.some(arc => arc === "any" || inArc(arc, a)), mods: Array.from({ length: 51 }, (_, r) => { const b = aeroRangeBracket(r, w); return b.inRange ? b.mod : null; }) }); };
  if (ship) { for (const b of actor.system.weapons ?? []) if (!b.destroyed && !isDefensive(b)) add(asWeapon(b), [weaponArc(actor, b).arc], volleyDamage(b, "short").damage || volleyDamage(b, "medium").damage, num(b.heat)); }
  else for (const a of list) for (const w of unitWeapons(a)) if (!w.destroyed && !(String(w.ammoType ?? "").trim() && num(w.ammo) <= 0)) add(w, (list.length > 1 && !/aft|rear/i.test(w.location ?? "") ? ["Nose", "Left Wing", "Right Wing"] : [w.location]).map(location => weaponArc(actor, { ...w, location }).arc), punch(w) * share, num(w.heat));
  return { guns, skill: num(list.length > 1 ? squadGunnery(actor) : gunneryFor(actor)) + (ship ? 0 : num(heatToHitMod(actor))), sinks: (ship ? shipSinks(actor) : list.reduce((t, a) => t + aeroSinks(a.system), 0)) || 1, block: (ship ? crewOut(actor) : pilotUnconscious(actor)) || !!actor.system.conditions?.shutdown };
}
/** What one does to another from there, on average. `a`, `b`: { q, r, head, course, alt }. */
function worth(eye, base, a, b, target, space) {
  if (eye.block) return 0;
  const d = airDistance(a, b), up = space ? 0 : Math.abs(num(a.alt) - num(b.alt));
  if (up && up >= d) return 0;
  const range = d + up, from = d ? a : hexAhead(a, turned(a.head, 3)), p = airPoint(from), t = airPoint(b), angle = ((bearing(p, t) - a.head * 60) % 360 + 360) % 360;
  let heat = 0, sum = 0, side = null;
  for (const g of eye.guns) {
    const mod = g.mods[Math.min(50, range)];
    if (mod === null || !g.bears(angle)) continue;
    side ??= num(aeroAngleMod(target, attackSide(target, b.course ?? b.head, t, p))?.value);
    heat += g.heat; sum += g.damage * P(eye.skill + base + mod + side);
  }
  return sum * Math.min(1, eye.sinks / Math.max(1, heat));
}
/** What every shot of one at another has in it, wherever they are. */
const baseOf = (a, b) => aeroAttackMods(a, b).filter(m => !POSITION.has(m.key)).reduce((t, m) => t + num(m.value), 0);
/** A craft as the planner sees it: where it is, or will be when it has yet to fly; `next`: a turn on. */
function spotOf(u) {
  const s = u.state, v = num(u.actor.system.flight?.velocity), d = vectorsOn() && inSpace(u.actor) ? driftOf(u.actor, s) : null, go = (h) => d ? { q: h.q + d.q, r: h.r + d.r } : hovers(u.actor) ? h : hexAhead(h, s.head, v), at = hasFlown(u.actor) || s.docked ? { q: s.q, r: s.r } : go(s), course = d ? courseOf(d) : null;
  return { ...at, head: turned(s.head, 0), course: course === null ? turned(s.head, 0) : course / 60, alt: altitudeOf(u.actor), next: go(at), v };
}

/* ---------------- The flights there are ---------------- */

const turnsOf = (n) => Array(Math.abs(n)).fill(n < 0 ? "L" : "R"), ahead = (n) => Array(Math.max(0, n)).fill("F");
/** Plans to look at, in the steps of flightPlan. */
function* plansFor(actor, { alts = [], thrust }) {
  const v0 = num(actor.system.flight?.velocity), space = inSpace(actor);
  if (hovers(actor)) { for (const altitude of alts.length ? alts : [altitudeOf(actor)]) for (const moves of [[], ...[0, 1, 2, 3, 4, 5].map(h => [`H${h}`])]) for (const roll of [false, true]) yield { altitude, moves, roll }; return; }
  if (byVectors(actor)) {
    const cost = (n) => Math.abs(n) === 3 ? 2 : Math.abs(n), turn = (n) => Math.abs(n) === 3 ? ["Y"] : turnsOf(n);
    for (let a = -2; a <= 3; a++) for (let n = 0; n + cost(a) <= thrust; n++) for (let b = n ? -2 : 0; b <= (n ? 3 : 0); b++) {
      if (n + cost(a) + cost(b) > thrust || (Math.abs(a) === 3 && Math.abs(b) === 3)) continue;
      for (const jet of n + cost(a) + cost(b) < thrust ? ["", "J1", "J2", "J3", "J4", "J5"] : [""]) yield { moves: [...turn(a), ...Array(n).fill("T"), ...turn(b), ...(jet ? [jet] : [])] };
    }
    return;
  }
  const slow = !!drifter(actor), low = space ? 0 : 1;
  for (let v = Math.max(low, v0 - thrust); v <= v0 + thrust; v++) {
    const left = slow ? 9 : thrust - Math.abs(v - v0), each = slow ? 0 : space ? facingCost(v) : 1, most = slow ? 1 : each ? Math.floor(left / each) : 6;
    for (const altitude of space ? [null] : alts) {
      const plan = (moves) => ({ velocity: v, moves, ...(altitude === null ? {} : { altitude }) });
      yield plan(ahead(v));
      if (!v) { if (space) for (const n of [-3, -2, -1, 1, 2]) if (Math.abs(n) <= most) yield plan(turnsOf(n)); continue; }
      for (let i = 1; i <= v; i++) {
        for (const n of space ? [-3, -2, -1, 1, 2] : [-1, 1]) if (Math.abs(n) <= most) yield plan([...ahead(i), ...turnsOf(n), ...ahead(v - i)]);
        if (most >= 2) for (let j = i + 1; j <= v; j++) for (const [m, n] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) yield plan([...ahead(i), ...turnsOf(m), ...ahead(j - i), ...turnsOf(n), ...ahead(v - j)]);
      }
    }
  }
}

/** The flight its order asks for: { plan, flight, note }, or null when there is none it could fly. */
export function choosePlan(actor, o = orderOf(actor)) {
  const state = airState(actor), space = inSpace(actor), opts = { space, field: fieldHexes() }, foes = unitsOn(actor, true).map(u => ({ u, at: spotOf(u) })), prey = new Set(preyOf(actor, o).map(u => u.actor.uuid)), { safe } = limitsOf(actor);
  const me = eyeOf(actor), deal = new Map(foes.map(f => [f, baseOf(actor, f.u.actor)])), takes = foes.filter(f => hasFlown(f.u.actor) || airDistance(f.at, state) < 40).map(f => ({ f, eye: eyeOf(f.u.actor), base: baseOf(f.u.actor, actor) }));
  const K = 0.5 + me.guns.reduce((t, g) => t + g.damage, 0) / 40, rocks = space ? new Set(rocksOf().filter(k => !k.debris).map(k => `${k.q},${k.r}`)) : new Set(), planet = airBattle().planet;
  const friend = (uuid) => unitsOn(actor, false).find(u => u.actor.uuid === uuid || squadOf(u.actor).some(a => a.uuid === uuid)), ship = o.kind === "home" ? haven(actor, o) : o.kind === "join" ? friend(o.to) : o.kind === "escort" ? friend(o.to) : null, goal = ship ? spotOf(ship) : o.kind === "hold" ? { ...o.at, next: o.at } : null;
  const field = opts.field.length ? opts.field : [{ q: 0, r: 0 }], toField = (h) => Math.min(...field.map(x => airDistance(x, h))), a0 = altitudeOf(actor), near = (to) => [...new Set([a0, a0 + Math.max(-2, Math.min(2, to - a0))])].filter(a => a >= 2 && a <= 10);
  const mark = foes.filter(f => !prey.size || prey.has(f.u.actor.uuid)).sort((a, b) => airDistance(a.at, state) - airDistance(b.at, state))[0], alts = space ? [] : o.kind === "ground" ? near(4) : near(mark ? mark.at.alt : Math.max(5, a0));
  const rate = (f) => {
    const drift = f.vector?.drift, course = drift ? courseOf(drift) : null, e = { ...f.end, course: course === null ? f.end.head : course / 60, alt: f.altitude }, next = drift ? { q: e.q + drift.q, r: e.r + drift.r } : f.hover ? e : hexAhead(e, e.head, f.velocity);
    let best = 0, score = 0;
    for (const x of foes) { const w = worth(me, deal.get(x), e, x.at, x.u.actor, space) * (prey.has(x.u.actor.uuid) ? 1 : prey.size ? 0.25 : 0.6); if (w > best) best = w; }
    const taken = takes.reduce((t, x) => t + worth(x.eye, x.base, x.f.at, e, actor, space), 0);
    score += (["home", "join"].includes(o.kind) ? 0 : best) - taken * (o.kind === "home" ? 0.8 : 0.45) - f.thrust * 0.04 * K;
    if (f.warn.some(w => /Control Roll|stalls|breaks up|dead stop|damage\./.test(w))) score -= 60 * K;
    if (rocks.size && f.path.slice(1).some(h => rocks.has(`${h.q},${h.r}`))) score -= 80 * K;
    if (space && planet !== null && zoneOf(state) === "space" && f.path.some(h => zoneOf(h) !== "space")) score -= 200 * K;
    if (!["home", "join", "ground"].includes(o.kind)) {
      // Towards the next of them, and where it will be.
      const aim = foes.filter(x => !prey.size || prey.has(x.u.actor.uuid)).map(x => airDistance(e, x.at) * (best > 0 ? 0.15 : 0.7) + Math.max(0, airDistance(next, x.at.next) - 5) * 0.45 + (best > 0 ? 0 : Math.abs(((bearing(airPoint(e), airPoint(x.at)) - e.head * 60 + 540) % 360) - 180) / 60 * 0.6)).sort((a, b) => a - b)[0];
      if (aim !== undefined && !(goal && ["hold"].includes(o.kind))) score -= aim * K * (goal ? 0.3 : 1);
      if (goal) score -= K * (2.2 * Math.max(0, airDistance(e, goal) - 3) + 1.2 * Math.max(0, airDistance(next, goal.next ?? goal) - 4));
      if (!isShip(actor) && f.velocity > 2 * safe) score -= (f.velocity - 2 * safe) * K;
    } else if (o.kind === "ground") {
      score -= K * (f.over ? f.altitude > 5 || f.altitude < 2 ? 12 : 0 : 20 + 2.5 * toField(e) + 1.2 * toField(next));
    } else if (goal) {
      const off = Math.abs(((e.head - goal.head + 9) % 6) - 3), d = airDistance(e, goal), same = drift ? airDistance(drift, driftOf(ship.actor, ship.state)) : Math.abs(f.velocity - goal.v);
      score -= K * (o.kind === "join" ? 4 * Math.max(0, d - NEAR) + d : 5 * d + 1.5 * same + (d ? 0.4 : 2) * off + 2.5 * airDistance(next, goal.next) + (!d && !same && !off ? -40 : 0));
    } else score += K * (space ? Math.min(...[40, ...foes.map(x => airDistance(e, x.at))]) * 2 : 2.5 * toField(e) + toField(next));
    return { score, best };
  };
  let top = null;
  const look = (thrust) => {
    for (const plan of plansFor(actor, { alts, thrust })) {
      const f = flightPlan(actor, state, plan, opts);
      if (f.error || f.left > 0) continue;
      const r = rate(f);
      if (!top || r.score > top.score) top = { plan, flight: f, ...r };
    }
  };
  look(safe);
  if (!top) look(Math.ceil(safe * 1.5));
  // Going home nobody wants a fight: it is harder to hit when it evades.
  if (top && o.kind === "home" && foes.length && !drifter(actor) && top.flight.thrust + 2 <= safe) { const plan = { ...top.plan, evade: true }, f = flightPlan(actor, state, plan, opts); if (!f.error) Object.assign(top, { plan, flight: f }); }
  return top;
}

/* ---------------- Doing it ---------------- */

/** How long the others get to watch a flight (0 in tests). */
export const watch = { pace: 1, seen: 0 }; // (`seen`: chat messages so far; a turn without one had nothing to show)
const wait = (ms) => watch.pace ? new Promise(r => setTimeout(r, ms * watch.pace)) : null;
const tell = (actor, text, { icon = "fa-plane", whisper = null } = {}) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), ...(whisper ? { whisper } : {}), content: `<div class="mech-foundry tw-phase-psr"><i class="fas ${icon}"></i> ${text}</div>` });
const played = (actor) => everyoneIn(actor).some(a => [...(game.users ?? [])].some(u => !u.isGM && a.testUserPermission?.(u, "OWNER")));

/** Movement: fly as ordered. */
async function move(actor, o) {
  const name = esc(squadName(actor));
  if (actor.system.conditions?.outOfControl) { await coast(actor); return true; }
  const top = choosePlan(actor, o);
  if (!top) { await coast(actor); return true; }
  const ship = o.kind === "home" ? haven(actor, o) : null, f = await flyPlan(actor, top.plan, { run: o.kind === "ground", quiet: true });
  if (!f) return false;
  await tell(actor, `<b>${name}</b>${played(actor) || sideOf(actor) >= 0 ? ` · ${esc(orderText(o))}` : ""}: ${f.hexes || "no"} hex${f.hexes === 1 ? "" : "es"}${inSpace(actor) ? "" : `, altitude ${f.altitude}`}, thrust ${f.thrust}${top.plan.evade ? ", evading" : ""}.`);
  await wait(Math.min(2200, 450 + 170 * f.hexes) + 250);
  if (o.kind === "home") {
    if (ship) for (const a of everyoneIn(actor).reverse()) { const l = landingAt(a); if (l && !l.why) await landIn(a); }
    else await leave(actor);
  }
  return true;
}
/** Nobody to land with: once it is far enough away it is out of the battle. */
async function leave(actor) {
  const at = airState(actor), foes = unitsOn(actor, true), far = inSpace(actor) ? foes.every(u => airDistance(u.state, at) >= 20) : Math.min(...fieldHexes().map(h => airDistance(h, at))) >= 12;
  if (!far) return;
  await tell(actor, `<b>${esc(squadName(actor))}</b> has left the battle.`);
  for (const a of everyoneIn(actor)) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), combat: "", sq: null, order: null } });
}
/** What one fighter can fire at a target now within its heat sinks: { ids, worth }. */
function volley(actor, target) {
  const shot = airShot(actor, target);
  if (!shot || shot.why || aeroFireBlock(actor)) return { ids: [], worth: 0 };
  const base = num(gunneryFor(actor)) + num(heatToHitMod(actor)) + aeroAttackMods(actor, target).reduce((t, m) => t + num(m.value), 0) + num(aeroAngleMod(target, shot.side)?.value);
  const guns = unitWeapons(actor).filter(w => punch(w) > 0 && !weaponBlock(actor, w)).map(w => ({ w, rb: aeroRangeBracket(shot.range, w) })).filter(({ w, rb }) => rb.inRange && arcCheck({ actor, weapon: w, from: shot.from.center, facing: shot.facing, to: shot.to.bears ?? shot.to.center }).ok).map(({ w, rb }) => ({ w, heat: num(w.heat), worth: punch(w) * P(base + rb.mod) })).filter(g => g.worth > 0).sort((a, b) => b.worth / (b.heat + 1) - a.worth / (a.heat + 1));
  let room = aeroSinks(actor.system) - num(actor.system.heat?.value) - Object.values(firedThisTurn(actor)).reduce((t, h) => t + num(h), 0);
  const on = guns.filter(g => { if (g.heat && g.heat > room) return false; room -= g.heat; return true; });
  return { ids: on.map(g => g.w.id), worth: on.reduce((t, g) => t + g.worth, 0) };
}
/** The ground units it could strike: tokens. */
function groundTargets(actor) {
  const scene = battleScene(), side = sideOf(actor) < 0;
  return [...(scene?.tokens ?? [])].filter(t => t.actor && !t.hidden && !flies(t.actor) && ["mech", "ground_vehicle", "protomech", "battle_armor", "infantry"].includes(t.actor.type) && !unitDestroyed(t.actor) && num(t.disposition) !== 0 && (num(t.disposition) < 0) !== side);
}
/** Weapon Attack Phase: fire as ordered. */
async function shoot(actor, o) {
  const list = everyoneIn(actor);
  if (o.kind === "ground" && airState(actor)?.over) {
    const t = groundTargets(actor).sort((a, b) => num(b.actor.system.tonnage) - num(a.actor.system.tonnage));
    for (const a of list) { const mark = t.find(x => !unitDestroyed(x.actor)); if (mark) await attackRun(a, "strike", { at: tokenCenter(mark), auto: true }); }
    return true;
  }
  const foes = unitsOn(actor, true), first = new Set(preyOf(actor, o, foes).map(u => u.actor.uuid)), rank = (x) => x.worth * (first.has(x.u.actor.uuid) ? 4 : 1), done = [];
  if (isShip(actor)) {
    const { bayRows, bestBays, fireBays } = await import("../apps/ship-fire.mjs");
    // All the bays at once at the best target; what doesn't bear on it at the next.
    for (let i = 0; i < 4 && !aeroFireBlock(actor); i++) {
      const best = foes.filter(u => !done.includes(u) && !unitDestroyed(u.actor)).map(u => {
        const s = airShot(actor, u.actor), v = s && !s.why ? { range: s.range, angle: s.angle, side: s.side, atmo: 0, screen: false, other: 0 } : null, rows = v ? bayRows(actor, u.actor, v).rows : [], ids = bestBays(rows, shipSinks(actor) - shipTurn(actor).heat);
        return { u, v, ids: [...ids], worth: rows.filter(r => ids.has(r.id)).reduce((t, r) => t + r.damage * r.chance / 100, 0) };
      }).filter(x => x.ids.length && x.worth > 0).sort((a, b) => rank(b) - rank(a))[0];
      if (!best) break;
      done.push(best.u);
      await fireBays(actor, { actor: best.u.actor, name: squadName(best.u.actor, best.u.name) }, best.ids, best.v);
    }
    return true;
  }
  if (list.length > 1) {
    const best = foes.map(u => { const { kinds } = squadGuns(actor, u.actor), keys = bestKinds(actor, kinds); return { u, keys, worth: kinds.filter(k => keys.has(k.key)).reduce((t, k) => t + k.n * k.damage * 0.62 * P(k.tn), 0) }; }).filter(x => x.keys.size).sort((a, b) => rank(b) - rank(a))[0];
    if (best) await fireSquad(actor, best.u.actor, best.keys);
    return true;
  }
  const best = foes.map(u => ({ u, ...volley(actor, u.actor) })).filter(x => x.ids.length).sort((a, b) => rank(b) - rank(a))[0];
  if (best) await fireLone(actor, best.u.actor, best.ids);
  return true;
}

/** Stop and ask whoever flies it. */
async function ask(actor, o, [why, words]) {
  for (const a of everyoneIn(actor)) await writeDoc(a, { "flags.mech-foundry.air": { ...airState(a), order: { ...o, asks: words, why } } });
  const to = [...(game.users ?? [])].filter(u => u.isGM || everyoneIn(actor).some(a => a.testUserPermission?.(u, "OWNER"))).map(u => u.id);
  await tell(actor, `<b>${esc(squadName(actor))}</b> asks for orders: ${esc(words)}. Its turn waits for you on the map.`, { icon: "fa-circle-question", whisper: to });
  ui.notifications.warn(`${squadName(actor)} asks for orders: ${words}.`);
}

/** Play this craft's turn in this phase as ordered. True when it is done, false when it waits for somebody. */
export async function playTurn(actor, phase = game.combat?.phaseName) {
  const lead = leadOf(actor), o = orderOf(lead), s = airState(lead);
  if (!o || o.asks || !s || s.docked) return false;
  if (s.entering) await writeDoc(lead, { "flags.mech-foundry.air": { ...s, entering: false } });
  if (phase === "Movement") {
    if (hasFlown(lead)) return true;
    const t = troubleOf(lead, o);
    if (t) { await ask(lead, o, t); return false; }
    return move(lead, o);
  }
  return phase === "Weapon Attack" ? shoot(lead, o) : true;
}

/* ---------------- The turns, one after the other (the active GM's client) ---------------- */

let busy = false, timer = 0;
const turnsDone = new Set();
/** Is there a turn to play? */
export function nudge() { clearTimeout(timer); timer = setTimeout(() => run().catch(e => { busy = false; console.error("Mech Foundry | standing orders", e); }), watch.pace ? 300 : 0); }
/** Whose turn is to be played now, or null. */
function due(combat) {
  const b = airBattle(combat), phase = combat?.phaseName, key = `${combat?.id}|${combat?.round}|${phase}`;
  if (!combat?.started || onHold(combat) || !["Movement", "Weapon Attack", "Physical Attack"].includes(phase)) return null;
  // On the ground. (The map has to be open here: the code that moves and fires works on it.)
  const away = oneAtATime() && automated(combat.combatant?.actor) && combat.combatant.token?.parent !== globalThis.canvas?.scene ? combat.combatant : null;
  if (away && !turnsDone.has(`${key}|away`)) { turnsDone.add(`${key}|away`); ui.notifications.warn(`${away.name} plays by itself, but its map isn't open here: open ${away.token?.parent?.name ?? "it"}, and it goes on.`); }
  const walks = (oneAtATime() ? [combat.combatant] : [...combat.combatants]).find(c => c && mayPlay(c) && !turnsDone.has(`${key}|${c.id}`));
  if (walks) return { combatant: walks, actor: walks.actor, phase, key: `${key}|${walks.id}` };
  if (!b.on || b.mode !== "fly" || phase === "Physical Attack") return null;
  const list = oneAtATime() ? [combat.combatant?.actor] : leadsOf(airUnits(combat)).filter(u => !u.lost).map(u => u.actor);
  const actor = list.find(a => a && flies(a) && airState(a, combat) && !airState(a, combat).docked && !landed(a) && !unitDestroyed(a) && leadOf(a) === a && orderOf(a) && !orderOf(a).asks && !turnsDone.has(`${key}|${a.uuid}`) && !(phase === "Movement" && hasFlown(a) && !isUp(a)));
  return actor ? { actor, phase, key: `${key}|${actor.uuid}` } : null;
}
export async function run() {
  if (busy || !game.users?.activeGM?.isSelf) return;
  // The last one's turn is still to be looked at.
  if (waitingOn()) { if (!stepping()) await nextOrder(); return; }
  const now = due(game.combat), seen = watch.seen;
  if (!now) return;
  busy = true;
  let over = false;
  try {
    over = now.combatant ? await playGround(now.combatant, now.phase) : await playTurn(now.actor, now.phase);
    if (over) turnsDone.add(now.key);
    else if (!now.combatant) if (orderOf(now.actor) && !orderOf(now.actor).asks) await ask(now.actor, orderOf(now.actor), ["stuck", "it can't fly any way its order asks for"]);
  } catch (e) {
    console.error("Mech Foundry | standing orders", e);
    const o = now.combatant ? null : orderOf(now.actor);
    if (now.combatant) await giveUp(now.combatant);
    if (o) await ask(now.actor, o, ["error", "something went wrong; fly this turn by hand"]);
  } finally { busy = false; }
  const same = over && game.combat?.phaseName === now.phase;
  if (same && stepping() && watch.seen > seen && (isUp(now.actor) || !oneAtATime())) { await game.combat.update({ "flags.mech-foundry.ordersWait": { key: waitKey(game.combat), name: now.combatant?.name ?? squadName(now.actor), uuid: now.actor.uuid } }); return; }
  if (same && isUp(now.actor)) await endTurn(now.actor);
  nudge();
}

/** The Weapon Attack Phase ends (GM): Control Rolls owed by those who fly by orders or in a squadron. */
export async function rollsOwed(combat) { for (const u of airUnits(combat)) if (u.state && !u.lost && (u.state.order || squadOf(u.actor).length) && pendingPSR(u.actor)) await rollPendingControl(u.actor); }
/** End Phase (GM): those after their squadron take their place when they are near enough. */
export async function joinUps(combat) {
  for (const u of airUnits(combat).filter(x => x.state?.order?.kind === "join" && !x.lost)) {
    const lead = globalThis.fromUuidSync?.(u.state.order.to), near = lead && squadsNear(u.actor).find(q => q.lead === leadOf(lead));
    if (!lead || unitDestroyed(lead) || !airState(lead)) { await giveOrder(u.actor, ""); continue; }
    if (near ? !near.why : !squadOf(lead).length && airDistance(airState(lead), u.state) <= NEAR) await joinSquad(u.actor, leadOf(lead));
  }
}

/** During init. */
export function registerOrders() {
  runsErrand("order", orderNow); runsErrand("carry", carryNow); registerSquadRuns();
  for (const name of ["updateCombat", "combatStart", "updateCombatant"]) Hooks.on(name, nudge);
  onUnitUpdate((actor, changes) => { const f = changes?.flags?.["mech-foundry"]; if (actor && ((flies(actor) && f?.air) || f?.order)) nudge(); });
  Hooks.on("createChatMessage", () => { watch.seen++; });
  Hooks.on("canvasReady", nudge);
  Hooks.once("ready", nudge);
}
