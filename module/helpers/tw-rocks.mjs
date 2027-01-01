/**
 * Asteroids and wreckage on the space map (Strategic Operations pp. 36-37). Combat flag `air.rocks`: [{ id, q, r, size (1 small, 2 medium, 3 large), dq, dr (hexes a turn),
 * debris, name, hurt (points of standard damage) }].
 *
 * - Asteroids on the move go at the start of the Movement Phase. Whoever flies into the hex of one, or has one come into its own, makes a Control Roll (+1, ships +2); failed,
 *   1D6 × the margin in capital damage on the side it strikes with (who flies), or that the asteroid comes from. The asteroid takes a capital point for every 10,000 tons.
 * - An asteroid blocks lines of sight; the debris of a ship makes shots through it harder, 1 for a DropShip's, 2 for larger ones.
 * - They can be shot at by ships' bays, and break at 200, 600 or 1,200 capital points. Two in one hex collide on a 6.
 * - A ship destroyed in space leaves debris, on her course.
 */
import { AHEAD, airBattle, airDistance, airState, airUnits, hexAhead, hexLine, inSpace, turned } from "./tw-air.mjs";
import { controlRoll } from "./tw-aero-flight.mjs";
import { chance, rolled } from "./dice.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { isDropShip, isShip } from "./tw-ship.mjs";
import { driftOf } from "./tw-vectors.mjs";

const num = (v) => Number(v) || 0, EDGE = 24;
/** What each size can take, in capital points. */
export const ROCKS = { 1: { label: "Small asteroid", hp: 200 }, 2: { label: "Medium asteroid", hp: 600 }, 3: { label: "Large asteroid", hp: 1200 } };
export const rocksOf = (combat = globalThis.game?.combat) => { const l = combat?.flags?.["mech-foundry"]?.air?.rocks; return Array.isArray(l) && airBattle(combat).space ? l : []; };
export const rockName = (k) => k.debris ? `Debris${k.name ? ` of ${k.name}` : ""}` : ROCKS[k.size]?.label ?? "Asteroid";
/** Points of standard damage it can still take. */
export const rockLeft = (k) => Math.max(0, (ROCKS[k.size]?.hp ?? 200) * 10 - num(k.hurt));
const at = (list, h) => list.filter(k => k.q === h.q && k.r === h.r);
/** Is a shot along this line blocked by an asteroid in between? */
export const rockBlocks = (line) => line.slice(1, -1).some(h => at(rocksOf(), h).some(k => !k.debris));
/** What debris on the way adds to a shot, its own hexes included. */
export const debrisMod = (line) => line.reduce((t, h) => t + at(rocksOf(), h).filter(k => k.debris).reduce((n, k) => n + (k.size > 1 ? 2 : 1), 0), 0);

const standIns = new WeakMap();
/** Stand-ins, as missileUnits() has them: what the map and a ship's bays read of a target. */
export function rockUnits(combat = globalThis.game?.combat) {
  const list = rocksOf(combat);
  if (!list.length) return [];
  if (!standIns.has(list)) standIns.set(list, list.map(k => {
    const actor = {
      rock: k, id: k.id, uuid: `rock.${k.id}`, name: rockName(k), type: "aerospace_fighter", img: "", items: [], effects: [], statuses: new Set(), prototypeToken: { disposition: 0, texture: { src: "" } }, isOwner: false, testUserPermission: () => false, getActiveTokens: () => [], update: async () => actor,
      flags: { "mech-foundry": { air: { combat: combat.id, q: k.q, r: k.r, head: 0, done: "", trail: [] } } },
      system: { tonnage: 1e6, flight: { velocity: airDistance({ q: 0, r: 0 }, { q: num(k.dq), r: num(k.dr) }), altitude: 0 }, thrust: { safe: 0, max: 0 }, structuralIntegrity: { value: 999, max: 999 }, armor: { nose: { value: rockLeft(k), max: ROCKS[k.size].hp * 10 } }, crits: {}, conditions: {}, crew: {}, weapons: [], heatSinks: { count: 0, type: "single" } }
    };
    return { combatant: { token: null }, actor, side: 0, state: actor.flags["mech-foundry"].air, name: actor.name, lost: false, rock: k };
  }));
  return standIns.get(list);
}

const save = (rocks, combat = game.combat) => combat.update({ "flags.mech-foundry.air.rocks": rocks });
/** Wear one down by so many points of standard damage; gone, it leaves the map. */
async function wear(id, n) {
  if (!game.user.isGM) return relayRequest("airRocks", { combat: game.combat?.id, id, n });
  const list = rocksOf().map(k => k.id === id ? { ...k, hurt: num(k.hurt) + num(n) } : k);
  await save(list.filter(k => rockLeft(k) > 0)); return true;
}
registerRelayHandler("airRocks", async ({ combat, id, n } = {}, userId) => { if (!game.users.get(userId) || game.combat?.id !== combat || !(num(n) > 0 && num(n) <= 20000)) throw new Error("No such asteroid."); await wear(String(id), num(n)); });
/** Damage to one: resolveDamageAgainst in tw-combat.mjs hands it over. */
export async function hitRock(actor, groups) {
  const k = rocksOf().find(x => x.id === actor.rock.id), total = (groups ?? []).reduce((t, g) => t + num(g), 0), base = { isMech: false, applied: true, hasTarget: true, targetId: actor.uuid, targetName: actor.name };
  if (!k) return { ...base, groups: [] };
  const left = Math.max(0, rockLeft(k) - total); await wear(k.id, total);
  return { ...base, destroyed: !left, groups: (groups ?? []).map(damage => ({ damage, facingLabel: left ? `${Math.ceil(left / 10)} capital points left` : "it breaks up" })) };
}

const wayTo = (a, b) => [0, 1, 2, 3, 4, 5].find(h => { const x = hexAhead(a, h); return x.q === b?.q && x.r === b?.r; });
/** It comes to a collision, or not. `to`: the way the other lies as they meet: ahead on its path for who flies into it, where it comes from for an asteroid on the move. */
async function steer(actor, rock, to) {
  const here = airState(actor), rolls = [], r = await controlRoll(actor, `Steer clear of ${rock.debris ? "the debris" : "the asteroid"}`, [{ label: isShip(actor) ? "A large craft" : "A fighter or small craft", value: isShip(actor) ? 2 : 1 }], rolls), notes = [], frags = [];
  if (!r.success) {
    const d = await rolled("1d6"), capital = d.total * Math.max(1, num(r.mof)), turn = turned((to ?? here.head) - here.head, 0), side = turn === 0 ? "front" : turn === 3 ? "rear" : turn < 3 ? "right" : "left", back = Math.floor(num(actor.system.tonnage) / 10000);
    rolls.push(d); notes.push(`1D6 × ${Math.max(1, num(r.mof))}: ${capital} points of capital damage.`);
    frags.push({ title: `${actor.name}: ${capital * 10} damage`, ...await resolveDamageAgainst(actor, here.rolled ? { left: "right", right: "left" }[side] ?? side : side, [capital * 10], rolls, actor.name, { air: { crush: true } }) });
    if (back) { await wear(rock.id, back * 10); notes.push(`The ${rock.debris ? "debris" : "asteroid"} takes ${back}.`); }
  }
  await postCard(actor, rock.debris ? "Debris" : "Asteroid", { who: `${actor.name} and ${rockName(rock).toLowerCase()}`, results: [r], notes: r.success ? ["They miss each other."] : notes, frags, icon: "fa-meteor" }, rolls);
  return !r.success;
}
/** It has flown this way: [{ q, r }], the first its old hex. */
export async function flewThrough(actor, path) {
  if (!rocksOf().length || !inSpace(actor)) return;
  for (let i = 1; i < path.length; i++) for (const k of at(rocksOf(), path[i])) { beginRecording(); await steer(actor, k, wayTo(path[i - 1], path[i])); }
}
/** The Movement Phase begins (GM): those on the move go, before anybody else. */
export async function moveRocks(combat) {
  if (!game.user.isGM || !airBattle(combat).on || airBattle(combat).mode !== "fly" || !rocksOf(combat).some(k => k.dq || k.dr)) return;
  const hits = [], next = rocksOf(combat).map(k => {
    if (!k.dq && !k.dr) return k;
    const line = hexLine(k, { q: k.q + k.dq, r: k.r + k.dr }), end = line.at(-1);
    for (let i = 1; i < line.length; i++) for (const u of airUnits(combat)) if (u.state && !u.lost && !u.state.entering && !u.state.low && !u.state.docked && u.state.q === line[i].q && u.state.r === line[i].r) hits.push({ actor: u.actor, id: k.id, here: line[i], from: line[i - 1] });
    // Off the map, and another like it comes in over the other side.
    return airDistance(end, { q: 0, r: 0 }) > EDGE ? k.debris ? null : { ...k, q: -end.q + k.dq, r: -end.r + k.dr, hurt: 0 } : { ...k, ...end };
  }).filter(Boolean);
  await save(next, combat);
  for (const h of hits) { const k = rocksOf(combat).find(x => x.id === h.id); if (k) { beginRecording(); await steer(h.actor, { ...k, ...h.here }, wayTo(h.here, h.from)); } }
  // Two that end in one hex.
  let list = rocksOf(combat), gone = [];
  for (const k of list) for (const o of list) if (k.id < o.id && k.q === o.q && k.r === o.r && !gone.includes(k.id) && !gone.includes(o.id) && (await rolled("1d6")).total === 6) gone.push(k.size < o.size || (k.size === o.size && (num(k.hurt) > num(o.hurt) || (num(k.hurt) === num(o.hurt) && chance() < 0.5))) ? k.id : o.id);
  if (gone.length) { await save(list.filter(k => !gone.includes(k.id)), combat); await ChatMessage.create({ content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-meteor"></i> Asteroids collide: ${gone.length} break${gone.length === 1 ? "s" : ""} up.</div>` }); }
}
/** End Phase (GM): ships lost this turn leave their wreckage. */
export async function leaveDebris(combat) {
  if (!game.user.isGM || !airBattle(combat).space || airBattle(combat).mode !== "fly") return;
  const fresh = [];
  for (const u of airUnits(combat)) {
    if (!u.lost || !u.state || u.state.wreck || !isShip(u.actor) || !inSpace(u.actor, combat)) continue;
    const d = driftOf(u.actor, u.state);
    fresh.push({ id: foundry.utils.randomID(), q: u.state.q, r: u.state.r, size: isDropShip(u.actor) ? 1 : 2, dq: d.q, dr: d.r, debris: true, name: u.name, hurt: 0 });
    await writeDoc(u.actor, { "flags.mech-foundry.air": { ...u.state, wreck: true } });
  }
  if (fresh.length) await save([...rocksOf(combat), ...fresh], combat);
}
/** Strew some about (GM): 'few', 'field', 'drifting' (all one way), or 'wild' (each its own way). None on top of anybody. */
export async function scatter(kind, combat = game.combat) {
  const n = { few: 6, field: 16, drifting: 16, wild: 12 }[kind] ?? 0, taken = new Set(airUnits(combat).filter(u => u.state).flatMap(u => [u.state, ...[0, 1, 2, 3, 4, 5].map(h => hexAhead(u.state, h))]).map(h => `${h.q},${h.r}`)), pick = (k) => Math.floor(chance() * k), all = pick(6), fast = 1 + pick(3), out = [];
  for (let tries = 0; out.length < n && tries < 600; tries++) {
    const q = pick(25) - 12, r = pick(25) - 12, h = { q, r };
    if (airDistance(h, { q: 0, r: 0 }) > 12 || taken.has(`${q},${r}`)) continue;
    taken.add(`${q},${r}`);
    const way = AHEAD[kind === "wild" ? pick(6) : all], v = kind === "drifting" ? fast : kind === "wild" ? 1 + pick(6) : 0, s = chance();
    out.push({ id: foundry.utils.randomID(), q, r, size: s < 0.5 ? 1 : s < 0.85 ? 2 : 3, dq: way[0] * v + 0, dr: way[1] * v + 0, debris: false, name: "", hurt: 0 });
  }
  await save([...rocksOf(combat).filter(k => k.debris), ...out], combat);
}
