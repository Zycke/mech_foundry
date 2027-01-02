/**
 * Units on the battle map that play themselves (this system's own): 'Mechs, vehicles, ProtoMechs, infantry and battle armor with an order.
 *
 * Every unit is played by hand or by its order, and can be switched at any time; what it has moved and fired this turn stays done. With an order it does in its turn what a player
 * could: it moves (tw-ground-plan.mjs picks the place), turns and twists, fires within what its heat sinks carry away, and strikes what is next to it, by the same code and dice.
 * - It knows what its side can see: nobody hidden, in ambush or out of everybody's sight. With nobody in sight it goes to where its side saw one last, or else across the map, away from where its side began.
 * - It stops and asks when it is crippled, its target is gone, or there is no way to where it was sent. Its turn then waits for its player.
 * - Not by order: artillery, mines, aimed shots, charges, death from above, getting in and out of carriers and buildings.
 * - The turns are played on the active GM's client, which has to have the scene open (tw-orders.mjs runs them).
 *
 * In the actor's flag `order`: { auto, kind, to (a token's uuid), at (canvas point), asks, why, ok: [what it was told to carry on with], combat }.
 */
import { registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { crippled, gunsOf, punch } from "./ground-sheets.mjs";
import { choosePlace, gunList, hexesBetween, opponent, P, volleyWorth, wayTo } from "./tw-ground-plan.mjs";
import { ableTo, appeals, troopersHit } from "./tw-prey.mjs";
import { aimGain, places, shareFire } from "./tw-fire-plan.mjs";
import { canAim, targetingMods } from "./tw-weapons.mjs";
import { unitGear } from "./tw-gear.mjs";
import { stealthActive } from "./tw-armor.mjs";
import { antiMechBlock, antiMechMods, armRemovalBlock, removeSwarmers, resolveAntiMech, swarmAttack, swarmDamageBlock } from "./tw-antimech.mjs";
import { attachment, isInfantry, swarmersOf } from "./tw-infantry.mjs";
import { aimsAt, fireWeapons, measureHexes, movementHeat, turnHeat, unitWeapons, weaponBlock, weaponToHitPreview } from "./tw-combat.mjs";
import { physicalOptions, resolvePhysicalAttack } from "./tw-physical.mjs";
import { rollPendingPSR, standUp } from "./tw-falls.mjs";
import { gyroState, pendingPSR } from "./tw-psr.mjs";
import { footing, knockWorth } from "./tw-knockdown.mjs";
import { locationGone } from "./tw-mech-locations.mjs";
import { attackSide, facingRotation, inArc, relativeAngle, tokenFacing, twistOf } from "./tw-facing.mjs";
import { setTorsoTwist } from "./tw-facing-ui.mjs";
import { isImmobile, lameLegs, legDamage, movedThisTurn, pilotUnconscious, setMovement, weaponArm } from "./tw-movement.mjs";
import { maySpeakFor } from "./tw-join.mjs";
import { moveBlockReason, movementLimit } from "./tw-phase.mjs";
import { usesAmmo } from "./tw-combat.mjs";
import { flies } from "./tw-aero.mjs";
import { landed } from "./tw-ship.mjs";
import { mapAttackTerrain, pathTerrain, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
const GROUND = new Set(["mech", "ground_vehicle", "protomech", "infantry", "battle_armor"]);

/** The orders: `needs`: 'foe' or 'friend' (a unit) or 'point' (a place on the map). */
export const GROUND_ORDERS = {
  advance: { label: "Advance", hint: "Closes to where its guns do the most, and fights on the move" },
  assault: { label: "Assault", hint: "Goes right up to the enemy, and kicks, punches or swarms what is next to it" },
  flank: { label: "Flank", hint: "Works its way around the enemy for shots at the side and rear" },
  hold: { label: "Hold", hint: "Stays around where it is now, in cover if there is some, and fires at whoever it sees" },
  support: { label: "Support", hint: "Keeps to long range" },
  target: { label: "Attack one target…", hint: "Stays on one enemy; guns that can't reach it may fire at others", needs: "foe" },
  goto: { label: "Go to a place…", hint: "Moves to a point on the map, fighting on the way, and holds there", needs: "point" },
  escort: { label: "Escort…", hint: "Stays close to a friend", needs: "friend" },
  fallback: { label: "Fall back", hint: "Gives ground while it fires" }
};
export const plays = (actor) => GROUND.has(actor?.type);
/** Its order, whether it plays itself or not; null without one for this encounter. */
export function orderOn(actor) { const o = actor?.flags?.["mech-foundry"]?.order; return o && GROUND_ORDERS[o.kind] && game.combat && o.combat === game.combat.id ? o : null; }
/** Does it play itself? */
export const automated = (actor) => plays(actor) && !!orderOn(actor)?.auto;
/** "Escort: Atlas". */
export function groundOrderText(o) { const who = o?.to ? globalThis.fromUuidSync?.(o.to)?.name : ""; return !o ? "" : `${GROUND_ORDERS[o.kind].label.replace("…", "")}${who ? `: ${who}` : ""}`; }

/** Give orders: `list`: [{ uuid (the actor's), auto, kind, to, at }]. What is left out stays as it is. Players' go through the GM's client where a unit isn't theirs to write. */
export async function orderGround(list) {
  const own = [], rest = [];
  for (const o of list) { const a = globalThis.fromUuidSync?.(o.uuid); if (a) (a.isOwner || game.user.isGM ? own : rest).push(o); }
  for (const o of own) await write(globalThis.fromUuidSync(o.uuid), o);
  return !rest.length || relayRequest("groundOrders", { list: rest });
}
async function write(actor, { auto, kind, to, at }) {
  if (!plays(actor) || !game.combat) return;
  const was = orderOn(actor), c = combatantOf(actor), next = { auto: !!(auto ?? was?.auto ?? false), kind: GROUND_ORDERS[kind] ? kind : was?.kind ?? "advance", to: String(to ?? was?.to ?? ""), at: at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: Math.round(at.x), y: Math.round(at.y) } : was?.at ?? null, asks: "", why: "", ok: [], combat: game.combat.id };
  // Holding is where it stands now.
  if (next.kind === "hold" && (!was || was.kind !== "hold" || !was.auto) && !at && c?.token) { const p = tokenCenter(c.token); next.at = { x: Math.round(p.x), y: Math.round(p.y) }; }
  await actor.update({ "flags.mech-foundry.order": next });
}
registerRelayHandler("groundOrders", async ({ list = [] } = {}, userId) => {
  const user = game.users.get(userId), all = (Array.isArray(list) ? list : []).slice(0, 60).map(o => ({ o, a: globalThis.fromUuidSync?.(String(o?.uuid)) })).filter(x => x.a);
  if (!user || all.some(x => !maySpeakFor(x.a, user))) throw new Error("Only your own units.");
  for (const { o, a } of all) await write(a, { auto: o.auto, kind: String(o.kind ?? ""), to: o.to, at: o.at });
});
/** It has asked: it is to carry on. */
export async function carryOnGround(actor) { const o = orderOn(actor); if (o) await actor.update({ "flags.mech-foundry.order": { ...o, kind: ["gone", "noway"].includes(o.why) ? "advance" : o.kind, asks: "", why: "", ok: [...(o.ok ?? []), o.why] } }); }

/* ---------------- Who is there ---------------- */

const combatantOf = (actor) => [...(game.combat?.combatants ?? [])].find(c => c.actor && (c.actor === actor || c.actor.uuid === actor.uuid)) ?? null;
/** The units of this encounter on a scene: token documents. */
const tokensOn = (scene) => [...(game.combat?.combatants ?? [])].map(c => c.token).filter(t => t?.actor && t.parent === scene && !unitDestroyed(t.actor) && (!flies(t.actor) || landed(t.actor)));
const foeOf = (a, b) => num(a.disposition) * num(b.disposition) < 0;
const sees = (a, b, regions) => { if (!regions.length) return true; const m = mapAttackTerrain(a.actor, b.actor, tokenCenter(a), tokenCenter(b), { regions, attackerElevation: unitElevation(a.actor, a), targetElevation: unitElevation(b.actor, b) }); return !m?.line || !(m.line.heightBlocked || m.line.woodsBlocked); };
/** The enemies of a unit that somebody of its side can see: nobody hidden. */
export function inSight(doc) {
  const scene = doc.parent, all = tokensOn(scene), regions = terrainRegions(scene), friends = all.filter(t => !foeOf(t, doc) && Math.sign(num(t.disposition)) === Math.sign(num(doc.disposition)) && !t.hidden && !attachment(t.actor) && !pilotUnconscious(t.actor));
  return all.filter(t => foeOf(t, doc) && !t.hidden && !attachment(t.actor)).filter(t => sees(doc, t, regions) || friends.some(f => f !== doc && sees(f, t, regions)));
}
/** Where each side saw its enemies last (on this client): by encounter and side, { uuid: { p, round } }. */
const memory = new Map(), began = new Map();
function remember(doc, seen) {
  const key = `${game.combat?.id}|${Math.sign(num(doc.disposition))}`, mind = memory.get(key) ?? {}, px = sceneHexPixels(doc.parent), round = num(game.combat?.round);
  for (const t of seen) mind[t.uuid] = { p: tokenCenter(t), round };
  // Forgotten: those shot down, what is old, and a place where somebody of its side stands and sees nobody.
  const friends = tokensOn(doc.parent).filter(t => num(t.disposition) * num(doc.disposition) > 0);
  for (const [uuid, m] of Object.entries(mind)) { const t = docOf(uuid); if (!t?.actor || unitDestroyed(t.actor) || round - m.round > 8 || round < m.round || (!seen.some(x => x.uuid === uuid) && friends.some(f => { const c = tokenCenter(f); return Math.hypot(c.x - m.p.x, c.y - m.p.y) < 3.5 * px; }))) delete mind[uuid]; }
  memory.set(key, mind);
  if (!began.has(key) && friends.length) began.set(key, { x: friends.reduce((t, f) => t + tokenCenter(f).x, 0) / friends.length, y: friends.reduce((t, f) => t + tokenCenter(f).y, 0) / friends.length });
  return mind;
}
/** Where to look for the enemy with nobody in sight: { p, known }, or null when there is nowhere left to go. */
function lookFor(doc, o, mind) {
  const c = tokenCenter(doc), px = sceneHexPixels(doc.parent), d = (p) => Math.hypot(p.x - c.x, p.y - c.y), known = Object.entries(mind).filter(([uuid]) => o.kind !== "target" || !mind[o.to] || uuid === o.to).map(([, m]) => m.p).sort((a, b) => d(a) - d(b))[0];
  if (known) return { p: known, known: true };
  const r = doc.parent?.dimensions?.sceneRect ?? doc.parent?.dimensions, mid = num(r?.width) > 0 ? { x: num(r.x) + r.width / 2, y: num(r.y) + r.height / 2 } : null;
  // Across the map: as far beyond its middle as its side began on this side of it.
  const home = began.get(`${game.combat?.id}|${Math.sign(num(doc.disposition))}`), far = mid && home ? { x: 2 * mid.x - home.x, y: 2 * mid.y - home.y } : mid;
  return far && d(far) > 3 * px ? { p: far, known: false } : null;
}
/** As the code that fires sees a token. */
const objectOf = (doc) => doc.object ?? { id: doc.id, name: doc.name, actor: doc.actor, center: tokenCenter(doc), document: doc };

/** Why it stops to ask: [key, words], or null. */
export function groundTrouble(actor, o = orderOn(actor)) {
  const ok = new Set(o?.ok ?? []), unit = (uuid) => { const t = globalThis.fromUuidSync?.(uuid), d = t?.document ?? t; return d?.actor && !unitDestroyed(d.actor) ? d : null; };
  if (!o) return null;
  if (!ok.has("crippled") && crippled(actor)) return ["crippled", gunsOf(actor).length ? "it is crippled" : "it has nothing left to shoot with"];
  if (o.kind === "target" && !unit(o.to) && !ok.has("gone")) return ["gone", "its target is gone"];
  if (o.kind === "escort" && !unit(o.to) && !ok.has("gone")) return ["gone", "whoever it escorted is gone"];
  return o.kind === "goto" && !o.at ? ["noway", "it was not told where to go"] : null;
}

/* ---------------- Moving ---------------- */

/** How long the others get to watch (0 in tests). */
export const pace = { factor: 1 };
const wait = (ms) => pace.factor ? new Promise(r => setTimeout(r, ms * pace.factor)) : null;
const tell = (actor, text, { icon = "fa-person-walking", whisper = null } = {}) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), ...(whisper ? { whisper } : {}), content: `<div class="mech-foundry tw-phase-psr"><i class="fas ${icon}"></i> ${text}</div>` });

/** Until what follows from a step has been dealt with: the rolls of the ground, a skid, a fall (tw-movement.mjs). */
function settled(actor) {
  return new Promise(resolve => {
    let timer = 0;
    const done = () => { clearTimeout(timer); Hooks.off?.("mechFoundryUnitMoved", id); resolve(); }, id = Hooks.on("mechFoundryUnitMoved", (a) => { if (a === actor || a?.uuid === actor.uuid) done(); });
    timer = setTimeout(done, 8000);
  });
}
const cornerOf = (doc, p) => { const c = tokenCenter(doc, { x: 0, y: 0 }); return { x: Math.round(p.x - c.x), y: Math.round(p.y - c.y) }; };
async function step(doc, to) {
  const rest = settled(doc.actor);
  await doc.move(cornerOf(doc, to), { method: "api", autoRotate: false, showRuler: false });
  await rest;
  await Promise.race([Promise.resolve(doc.object?.movementAnimationPromise), new Promise(r => setTimeout(r, pace.factor ? 4000 : 0))]);
}
async function face(doc, f) {
  if (tokenFacing(doc) === f) return;
  const rest = settled(doc.actor);
  await doc.update({ rotation: facingRotation((f + twistOf(doc) + 6) % 6) }); // (the token shows the torso)
  await rest;
}
/** Is it where it should be, and on its feet? */
const onTrack = (doc, p) => { const c = tokenCenter(doc); return Math.hypot(c.x - p.x, c.y - p.y) < 4 && !doc.actor.system.conditions?.prone && !unitDestroyed(doc.actor) && !doc.actor.system.conditions?.immobile; };
/** Do what the planner says. False when something came in between. */
async function follow(doc, top) {
  const actor = doc.actor, { end } = top;
  if (end.mode === "jumped") {
    await setMovement(actor, { mode: "jumped" });
    await step(doc, end.p);
    if (!onTrack(doc, end.p)) return false;
    if (top.reach.turning) await face(doc, end.f);
    return true;
  }
  for (const s of wayTo(end)) {
    if (s.to) { await step(doc, s.to); if (!onTrack(doc, s.to)) return false; } else if (top.reach.turning) await face(doc, s.turn);
  }
  return true;
}

/** Has it the legs, the arms and the gyro for it (tw-falls.mjs standUp)? */
const canStand = (actor) => { const { gone } = legDamage(actor), arms = ["la", "ra"].filter(a => locationGone(actor, a)).length; return gone < 1 + (arms < 2 ? 1 : 0) && !gyroState(actor.system).destroyed && !actor.system.conditions?.shutdown && !pilotUnconscious(actor); };
const MODES = { walked: "walks", ran: "runs", jumped: "jumps" };
/** The movement of its turn. True when it is done. */
async function move(doc, o) {
  const actor = doc.actor, name = esc(doc.name || actor.name), mode0 = movedThisTurn(actor);
  if (pendingPSR(actor) && actor.type === "mech") await rollPendingPSR(actor);
  if (attachment(actor) || pilotUnconscious(actor) || actor.system.conditions?.shutdown || moveBlockReason(doc, { isGM: false })) return true;
  // Down: up again, twice at most.
  for (let i = 0; i < 2 && actor.type === "mech" && actor.system.conditions?.prone && canStand(actor) && num(movementLimit(actor, "")?.run) - movedThisTurn(actor).mp >= 2; i++) await standUp(actor);
  if (unitDestroyed(actor) || pilotUnconscious(actor)) return true;
  const scene = doc.parent, seen = inSight(doc), foes = seen.map(t => opponent(t, actor)), px = sceneHexPixels(scene), lure = appeals(foes.map(f => ({ actor: f.actor, threat: threatOf(f.doc, doc, f.guns) })), o.kind);
  // (guns do little to foot soldiers)
  foes.forEach((f, i) => { f.appeal = lure[i] * (f.actor.type === "infantry" && !isInfantry(actor) ? 0.3 : 1); });
  const taken = tokensOn(scene).filter(t => t !== doc && !attachment(t.actor)).map(t => ({ p: tokenCenter(t), foe: foeOf(t, doc), small: isInfantry(t.actor) || !!t.actor.system.conditions?.prone })).filter(t => !t.foe || seen.some(x => tokenCenter(x).x === t.p.x && tokenCenter(x).y === t.p.y));
  // Nobody to be seen: it goes looking, unless it has somewhere to be.
  const mind = remember(doc, seen), idle = !foes.length && !["goto", "escort", "hold"].includes(o.kind), search = idle && o.kind !== "fallback" ? lookFor(doc, o, mind) : null;
  if (idle && !search) { await tell(actor, `<b>${name}</b> sees no enemy, and waits.`, { icon: "fa-binoculars" }); return true; }
  const ward = o.kind === "escort" ? docOf(o.to) : null, t = actor.type === "mech" ? turnHeat(actor) : null, room = t ? t.sinks + num(t.water) - num(actor.system.heat?.value) - num(t.made) + num(t.move) + 4 : Infinity;
  const top = choosePlace(doc, { kind: search ? "seek" : o.kind, at: search?.p ?? o.at, ward: ward ? tokenCenter(ward) : null, mark: o.kind === "target" ? docOf(o.to)?.actor?.uuid ?? "" : "" }, foes, { taken, room, moveHeat: (mode, hexes) => t ? movementHeat(actor.system, mode, mode === "jumped" ? hexes : 0) : 0, unsound: actor.type === "mech" && lameLegs(actor) });
  if (!top) return true;
  if (o.kind === "goto" && top.left > 55 && !new Set(o.ok ?? []).has("noway")) { await ask(doc, o, ["noway", "it finds no way to where it was sent"]); return false; }
  const went = await follow(doc, top);
  // (somebody may have come into sight on the way)
  if (!seen.length) remember(doc, inSight(doc));
  if (went && o.kind === "assault" && isInfantry(actor)) await closeIn(doc, seen);
  if (actor.type === "mech" && !actor.system.conditions?.prone && twistOf(doc) !== top.twist) await setTorsoTwist(doc, top.twist - 0);
  const mv = movedThisTurn(actor), far = mv.hexes - mode0.hexes, spoken = !foeSide(doc) || played(actor);
  if (far > 0 || (doc.actor.system.conditions?.prone && !went)) await tell(actor, `<b>${name}</b>${spoken ? ` · ${esc(groundOrderText(o))}` : ""}: ${MODES[mv.mode] ?? "moves"} ${far} hex${far === 1 ? "" : "es"}${search ? search.known ? ", to where the enemy was seen last" : ", looking for the enemy" : ""}${went ? "" : ", and comes to a stop on the way"}.`);
  // There: it holds the place.
  if (o.kind === "goto" && o.at && Math.hypot(tokenCenter(doc).x - o.at.x, tokenCenter(doc).y - o.at.y) <= 1.1 * px) await actor.update({ "flags.mech-foundry.order": { ...o, kind: "hold", at: o.at } });
  await wait(300);
  return true;
}
/** Infantry goes the last steps to the feet of a 'Mech or vehicle it can climb. */
async function closeIn(doc, seen) {
  const actor = doc.actor, px = sceneHexPixels(doc.parent), at = tokenCenter(doc), mv = movedThisTurn(actor), lim = movementLimit(actor, ""), most = Math.max(num(lim?.run), mv.mode === "jumped" ? num(lim?.jump) : 0);
  const t = seen.map(x => ({ x, p: tokenCenter(x) })).map(x => ({ ...x, d: Math.hypot(x.p.x - at.x, x.p.y - at.y) })).filter(x => ["leg", "swarm"].some(k => !antiMechBlock(actor, k, x.x.actor))).sort((a, b) => a.d - b.d)[0];
  if (!t || t.d / px * 30 < 14 || num(mv.mp) + Math.ceil(t.d / px) > most) return;
  const regions = terrainRegions(doc.parent), k = 1 - 0.28 * px / t.d, p = { x: at.x + (t.p.x - at.x) * k, y: at.y + (t.p.y - at.y) * k }, way = regions.length && mv.mode !== "jumped" ? pathTerrain(actor, [at, p], { regions, priorMeters: 30 }) : null;
  if (way && (way.prohibited.length || num(mv.mp) + Math.ceil(t.d / px) + way.mp > most)) return;
  await step(doc, p);
}
const docOf = (uuid) => { const t = uuid ? globalThis.fromUuidSync?.(uuid) : null; return t?.document ?? t ?? null; };
const foeSide = (doc) => num(doc.disposition) < 0;
const played = (actor) => [...(game.users ?? [])].some(u => !u.isGM && maySpeakFor(actor, u));

/* ---------------- Attacking ---------------- */

/** The damage an enemy can expect to do in a turn to whoever of this unit's side is nearest to it. */
function threatOf(foe, doc, guns = gunList(foe.actor)) {
  const able = ableTo(foe.actor), px = sceneHexPixels(doc.parent), c = tokenCenter(foe), t = foe.actor.type === "mech" ? turnHeat(foe.actor) : null;
  const near = Math.min(...tokensOn(doc.parent).filter(x => !foeOf(x, doc) && num(x.disposition) * num(doc.disposition) > 0 && !x.hidden).map(x => hexesBetween(c, tokenCenter(x), px)));
  return able && guns.length ? able * volleyWorth(guns, Math.max(1, Math.min(40, near)), 2, { room: t ? t.sinks + 4 : Infinity }) : 0;
}
/**
 * What each of its guns can do to a target: Map of weapon id → [as the primary target, as a secondary one (+1)], each { tn, p, damage, gain, aim } or null. `gain`: how much more a hit is worth for being aimed.
 * Only with fair odds: 11 at most, 10 when it costs ammunition.
 */
export function shotsAt(actor, doc, target, guns) {
  const hit = weaponToHitPreview(actor, target), out = new Map(), t = target.actor, foot = t.type === "infantry", still = isImmobile(t), computer = ["mech", "ground_vehicle"].includes(actor.type) && !!unitGear(actor).tc?.working;
  const spots = ["mech", "ground_vehicle"].includes(actor.type) && aimsAt(actor, t) ? places(t, attackSide(t, tokenFacing(target.document), tokenCenter(target.document), tokenCenter(doc))) : null;
  for (const w of guns) {
    const row = hit[w.id];
    if (!row || row.oor) continue;
    const own = actor.type === "infantry" && !w.fieldGun, raw = own ? 5 : Math.max(0.5, punch(w)), damage = foot && !own ? troopersHit(w, actor, raw) : raw, most = usesAmmo(w) ? 10 : 11, ways = [{ aim: "", tn: row.tn, gain: 1 }];
    if (spots && canAim(w, row.mode, still)) {
      const extra = (aim) => targetingMods(w, row.mode, { computer, aim, immobile: still }).reduce((s, m) => s + num(m.value), 0);
      // (at a 'Mech behind cover it picks a place above it)
      for (const aim of spots.keys()) if ((aim !== "head" || (still && !computer)) && !(row.cover && ["ll", "rl"].includes(aim))) ways.push({ aim, tn: row.tn + extra(aim) - extra("") - (row.cover && t.type === "mech" ? 1 : 0), gain: aimGain(spots, aim, damage) });
    }
    const best = (more) => ways.map(x => ({ ...x, tn: x.tn + more, p: P(x.tn + more), damage })).filter(x => x.tn <= most && x.p > 0).sort((a, b) => b.p * b.gain - a.p * a.gain)[0] ?? null, two = [best(0), best(1)];
    if (two[0]) out.set(w.id, two);
  }
  return out;
}
async function shoot(doc, o) {
  const actor = doc.actor, mode = attachment(actor)?.mode;
  if (mode === "swarm") { if (!swarmDamageBlock(actor)) await swarmAttack(actor); return true; }
  if (mode || unitDestroyed(actor) || pilotUnconscious(actor)) return true;
  const mark = o.kind === "target" ? docOf(o.to) : null, scene = doc.parent;
  // Up on a 'Mech, or at its legs: in place of firing.
  if (isInfantry(actor)) {
    const on = inSight(doc).filter(t => measureHexes(objectOf(doc), objectOf(t)) === 0).flatMap(t => ["swarm", "leg"].filter(k => !antiMechBlock(actor, k, t.actor, 0)).map(type => ({ t, type, tn: antiMechMods(actor, type, t.actor).reduce((s, m) => s + num(m.value), 0) }))).filter(x => x.tn <= 9).sort((a, b) => a.tn - b.tn)[0];
    if (on) { await resolveAntiMech(actor, objectOf(on.t), { type: on.type }); return true; }
  }
  const over = [...(scene.tokens ?? [])].filter(t => t.flags?.["mech-foundry"]?.overflight && t.actor && foeOf(t, doc) && !t.hidden && !unitDestroyed(t.actor));
  const seen = [...inSight(doc), ...over], lure = appeals(seen.map(t => ({ actor: t.actor, threat: threatOf(t, doc) })), o.kind), mech = actor.type === "mech", t = mech ? turnHeat(actor) : null, arcs = mech || actor.type === "ground_vehicle";
  let ready = unitWeapons(actor).filter(w => !weaponBlock(actor, w));
  const turret = actor.type === "ground_vehicle" ? ready.filter(w => /turret/i.test(w.location ?? "")).map(w => w.id) : [], prey = seen.map((x, i) => {
    const shots = shotsAt(actor, doc, objectOf(x), ready), angle = relativeAngle(tokenCenter(doc), tokenFacing(doc), tokenCenter(x)) - 60 * twistOf(doc);
    return { shots, appeal: lure[i] * (x === mark ? 4 : 1), stance: footing(x.actor), front: !arcs || inArc("forward", angle) || turret.some(id => shots.has(id)), alone: over.includes(x), hides: stealthActive(x.actor) };
  });
  // On the ground one arm props it up: the better one fires.
  if (mech && actor.system.conditions?.prone) { const arm = (a) => ready.filter(w => weaponArm(w) === a).reduce((s, w) => s + Math.max(0, ...prey.map(x => x.shots.get(w.id)?.[0]).filter(Boolean).map(y => y.p * y.damage)), 0), less = arm("la") > arm("ra") ? "ra" : "la"; ready = ready.filter(w => weaponArm(w) !== less); }
  const room = mech ? t.sinks + num(t.water) - num(actor.system.heat?.value) - num(t.made) + 4 : Infinity, foot = actor.type === "infantry";
  const share = (list) => shareFire(prey, list.map(w => ({ id: w.id, heat: mech ? num(w.heat) : 0, ap: !!w.ap })), { room, split: !foot });
  // A platoon fires its own weapons or its field guns.
  const plan = foot ? [share(ready.filter(w => !w.fieldGun)), share(ready.filter(w => w.fieldGun))].sort((a, b) => b.worth - a.worth)[0] : share(ready);
  for (const v of plan.volleys) {
    const at = seen[v.target];
    if (unitDestroyed(at.actor)) continue;
    await fireWeapons(actor, v.ids, { target: objectOf(at), auto: { aim: v.aim, secondary: v.secondary } });
    await wait(400);
  }
  return true;
}
/** The Physical Attack Phase: what swarms it comes off first, else the best blow at somebody next to it. */
async function strike(doc, o) {
  const actor = doc.actor;
  if (!["mech", "protomech"].includes(actor.type) || unitDestroyed(actor) || pilotUnconscious(actor) || actor.system.conditions?.shutdown) return true;
  if (actor.type === "mech" && swarmersOf(actor).length && !actor.system.conditions?.prone) { const arms = ["la", "ra"].filter(a => !armRemovalBlock(actor, a)); if (arms.length) { await removeSwarmers(actor, { arms }); return true; } }
  const all = inSight(doc).map(objectOf).filter(t => measureHexes(objectOf(doc), t) <= 1).flatMap(t => physicalOptions(actor, t).map(x => ({ ...x, t })));
  // A kick that misses can throw it: only with fair odds, unless it was told to close in.
  const stance = new Map([...new Set(all.map(x => x.t))].map(t => [t, footing(t.actor)])), near = [...stance.keys()], lure = appeals(near.map(t => ({ actor: t.actor, threat: threatOf(t.document, doc) })), o.kind), draw = (t) => lure[near.indexOf(t)];
  const falls = (x) => knockWorth(stance.get(x.t), [{ damage: x.damage, p: P(x.tn) }], { roll: ["kick", "club"].includes(x.r.type) });
  const worth = (x) => (x.damage * P(x.tn) + falls(x)) * draw(x.t) * (x.r.type === "kick" && P(x.tn) < 0.55 && o.kind !== "assault" ? 0.3 : 1), fists = (t) => ["punchL", "punchR"].map(k => all.find(x => x.t === t && x.r.type === k)).filter(Boolean);
  const single = all.filter(x => !/^punch/.test(x.r.type)).sort((a, b) => worth(b) - worth(a))[0], targets = [...new Set(all.map(x => x.t))], both = targets.map(t => ({ t, l: fists(t) })).map(x => ({ ...x, shots: x.l.map(y => ({ damage: y.damage, p: P(y.tn) })) })).map(x => ({ ...x, worth: draw(x.t) * (x.shots.reduce((s, y) => s + y.damage * y.p, 0) + knockWorth(stance.get(x.t), x.shots)) })).sort((a, b) => b.worth - a.worth)[0];
  if (both?.worth > (single ? worth(single) : 0)) { for (const x of both.l) if (!unitDestroyed(x.t.actor)) await resolvePhysicalAttack(actor, x.t, x.r); } else if (single && worth(single) > 0.5) await resolvePhysicalAttack(actor, single.t, single.r);
  return true;
}

/** Stop and ask whoever plays it. */
async function ask(doc, o, [why, words]) {
  const actor = doc.actor;
  await writeDoc(actor, { "flags.mech-foundry.order": { ...o, asks: words, why } });
  const to = [...(game.users ?? [])].filter(u => u.isGM || maySpeakFor(actor, u)).map(u => u.id);
  await tell(actor, `<b>${esc(doc.name || actor.name)}</b> asks for orders: ${esc(words)}. Its turn waits for you: see the command bar.`, { icon: "fa-circle-question", whisper: to });
  ui.notifications.warn(`${doc.name || actor.name} asks for orders: ${words}.`);
}

/** Play this unit's turn in this phase by its order. True when it is done, false when it waits for somebody. */
export async function playGround(combatant, phase = game.combat?.phaseName) {
  const doc = combatant?.token, actor = doc?.actor, o = orderOn(actor);
  if (!doc || !automated(actor) || o.asks) return false;
  if (phase === "Movement") { const t = groundTrouble(actor, o); if (t) { await ask(doc, o, t); return false; } return move(doc, o); }
  return phase === "Weapon Attack" ? shoot(doc, o) : phase === "Physical Attack" ? strike(doc, o) : true;
}
/** Something went wrong: its player takes over for now. */
export const giveUp = async (combatant) => { const o = orderOn(combatant?.token?.actor); if (o) await ask(combatant.token, o, ["error", "something went wrong; play this turn by hand"]); };
/** May its turn be played now: on the scene this client has open? */
export const mayPlay = (combatant) => { const a = combatant?.token?.actor; return automated(a) && !orderOn(a).asks && !unitDestroyed(a) && globalThis.canvas?.scene === combatant.token.parent; };
/** A phase of attacks ends (GM): the Piloting Skill Rolls automated units owe. */
export async function groundRollsOwed(combat) { for (const c of combat?.combatants ?? []) if (c.actor?.type === "mech" && automated(c.actor) && !unitDestroyed(c.actor) && pendingPSR(c.actor)) await rollPendingPSR(c.actor); }
