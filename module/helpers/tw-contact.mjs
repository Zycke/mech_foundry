/**
 * Craft that touch: ramming and collisions (Total Warfare pp. 93, 241; Strategic Operations p. 84) and docking (Strategic Operations pp. 54-56).
 *
 * - Ramming: end the move in the target's hex after it has moved, find the nerve (11+ on 2D6) in the Weapon Attack Phase, no shots; it happens as that
 *   phase ends. Flag `ram` { key, uuid }.
 * - Out of control into somebody's hex: 11+ on 2D6 (10+ with a ship) and they collide, unless the other one, still to move, dodges with a Control Roll.
 * - Damage: a tenth of the other's tons for every point of net velocity. More than twice the full armor of the place struck destroys the craft.
 * - Docking: two ships in one hex, on one heading, with one velocity, for as long as it takes (half an hour, or quicker and harder); a Control Roll at the
 *   end. In the air flag: `dock` { to, since, turns, arc } while it lasts, then `docked` { to, arc }: it goes where the other goes.
 */
import { rolled } from "./dice.mjs";
import { airBattle, airDistance, airState, airUnits, altitudeOf, drifter, flightRank, hasFlown, hexAhead, inSpace, turned } from "./tw-air.mjs";
import { controlRoll } from "./tw-aero-flight.mjs";
import { aeroTurnState, isAero, safeThrust, targetEvasiveMod } from "./tw-aero.mjs";
import { alongside, closing, vectorsOn } from "./tw-vectors.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { hitChance, resolveDamageAgainst } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { isDropShip, isShip, shipTurn } from "./tw-ship.mjs";
import { skillMod } from "./tw-skills.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { firedThisTurn } from "./tw-combat.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, m) => t + num(m.value), 0);
const unitOf = (actor) => airUnits().find(u => u.actor === actor || u.actor.uuid === actor?.uuid);
const speedOf = (actor) => num(actor.system.flight?.velocity);
const thrustless = (actor) => !!actor.system.conditions?.outOfControl || !!actor.system.conditions?.shutdown || (safeThrust(actor.system) <= 0 && drifter(actor) !== 'jumpship');
const together = (a, b) => a && b && a.q === b.q && a.r === b.r && !a.low === !b.low;

/* ---------------- Impact ---------------- */

/** The velocity at which one strikes another: with it, against it, or at an angle. */
export function netVelocity(v, head, vt, headT) { const d = turned(headT - head, 0); return Math.max(1, d === 0 ? v - vt : d === 3 ? v + vt : d === 1 || d === 5 ? v - Math.floor(vt / 2) : v + Math.floor(vt / 2)); }
/** What each does to the other: { net, to (the target), back }. */
export function impact(actor, target) {
  const a = airState(actor), b = airState(target), net = vectorsOn() ? closing(actor, target) : netVelocity(speedOf(actor), a.head, speedOf(target), b.head);
  return { net, to: Math.round(num(actor.system.tonnage) / 10 * net), back: Math.round(num(target.system.tonnage) / 10 * net) };
}
/** The side of the target that is struck: the hexside the other came in by. */
function struckSide(actor, target) {
  const t = airState(actor).trail ?? [], b = airState(target), from = t.length > 1 ? { q: t.at(-2)[0], r: t.at(-2)[1] } : hexAhead(airState(actor), turned(airState(actor).head, 3));
  const way = [0, 1, 2, 3, 4, 5].find(h => together(hexAhead(b, h), from)) ?? turned(airState(actor).head, 3), d = turned(way - b.head, 0), side = d === 0 ? 'front' : d === 3 ? 'rear' : d < 3 ? 'right' : 'left';
  return b.rolled ? { left: 'right', right: 'left' }[side] ?? side : side;
}
async function crash(actor, target, rolls, notes) {
  const hit = impact(actor, target), r = await rolled("1d6"), half = r.total === 6 ? 2 : 1, side = struckSide(actor, target), frags = [];
  rolls.push(r);
  notes.push(`Net velocity ${hit.net}${half === 2 ? ', a glancing blow (6): half damage' : ''}.`);
  frags.push({ title: `${target.name}: ${Math.floor(hit.to / half)} damage`, ...await resolveDamageAgainst(target, side, [Math.floor(hit.to / half)], rolls, target.name, { air: { by: actor.uuid, crush: true } }) });
  frags.push({ title: `${actor.name}: ${Math.floor(hit.back / half)} damage`, ...await resolveDamageAgainst(actor, 'front', [Math.floor(hit.back / half)], rolls, actor.name, { air: { by: target.uuid, crush: true } }) });
  return frags;
}

/* ---------------- Ramming ---------------- */

const KIND = (a) => isAero(a) ? 'fighter' : isDropShip(a) ? 'dropship' : a.system.shipType, AT = { fighter: 4, dropship: 2, jumpship: 0, warship: 1, station: -1 }, BY = { fighter: -2, dropship: -1, warship: 1 };
/** What a ram needs: { mods, tn, chance }. */
export function ramNumber(actor, target) {
  const c = actor.system.crits ?? {}, mods = [{ label: 'Ramming', value: 6 }, { label: `${target.name}'s Piloting`, value: num(skillMod(target, 'piloting').value) }, { label: 'Its own Piloting', value: -num(skillMod(actor, 'piloting').value) }, { label: 'Sensor damage', value: num(c.sensors) ? 1 : 0 }, { label: 'Avionics damage', value: num(c.avionics) },
    { label: `At a ${KIND(target) === 'fighter' ? 'fighter or small craft' : KIND(target) === 'dropship' ? 'DropShip' : KIND(target)}`, value: AT[KIND(target)] ?? 0 }, { label: 'It can\'t dodge', value: thrustless(target) ? -2 : 0 }, { label: 'Target evading', value: aeroTurnState(target).evading ? targetEvasiveMod(target) : 0 }, { label: `By a ${KIND(actor)}`, value: BY[KIND(actor)] ?? 0 }, { label: 'In the air', value: inSpace(actor) ? 0 : 2 }].filter(m => m.value);
  const tn = sum(mods);
  return { mods, tn, chance: hitChance(tn) };
}
const ramming = (actor) => { const r = actor?.flags?.['mech-foundry']?.ram, key = currentTurnKey(); return key && r?.key === key ? r : null; };
/** Whom it could ram now: [{ actor, name, tn, chance, to, back, why }]. */
export function ramTargets(actor) {
  const me = unitOf(actor), at = me?.state, tried = actor.flags?.['mech-foundry']?.ram?.tried === currentTurnKey() && currentTurnKey();
  if (!at || at.docked) return [];
  const fired = isShip(actor) ? shipTurn(actor).fired.size : Object.keys(firedThisTurn(actor)).length;
  return airUnits().filter(u => u.state && !u.lost && u.actor !== actor && (u.side < 0) !== (me.side < 0) && together(u.state, at) && altitudeOf(u.actor) === altitudeOf(actor)).map(u => {
    const n = ramNumber(actor, u.actor), hit = impact(actor, u.actor);
    return { actor: u.actor, name: u.name, tn: n.tn, chance: n.chance, to: hit.to, back: hit.back, on: ramming(actor)?.uuid === u.actor.uuid, why: ramming(actor) ? 'It is set to ram.' : tried ? 'They haven\'t found the nerve this turn.' : fired ? 'It has fired this turn.' : actor.system.conditions?.outOfControl ? 'It is out of control.' : !hasFlown(actor) ? 'It hasn\'t moved this turn.' : !hasFlown(u.actor) && !thrustless(u.actor) ? 'The target has yet to move.' : ramming(u.actor) ? 'The target is ramming somebody itself.' : '' };
  });
}
/** Weapon Attack Phase: find the nerve for it. */
export async function declareRam(actor, target) {
  const t = ramTargets(actor).find(x => x.actor === target);
  if (!t || t.why) { ui.notifications.warn(t?.why || 'They have to be in the same hex.'); return false; }
  beginRecording();
  const roll = await rolled("2d6"), ok = roll.total >= 11, key = currentTurnKey();
  await writeDoc(actor, { 'flags.mech-foundry.ram': ok ? { key, uuid: target.uuid, tried: key } : { tried: key } });
  await postCard(actor, 'Ramming', { results: [{ label: 'The nerve to ram', mods: [], tn: 11, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success: ok }], notes: [ok ? `${actor.name} is going to ram ${target.name} as this phase ends (${t.tn}+). It can't fire.` : `They can't bring themselves to do it. ${actor.name} can still fire.`], icon: 'fa-burst' }, [roll]);
  return ok;
}
/** The Weapon Attack Phase ends (GM): the rams. */
export async function resolveRams(combat) {
  if (!game.user.isGM) return;
  for (const u of airUnits(combat).filter(x => x.state && ramming(x.actor)).sort((a, b) => flightRank(a.actor) - flightRank(b.actor))) {
    const target = airUnits(combat).find(x => x.actor.uuid === ramming(u.actor).uuid)?.actor;
    if (unitDestroyed(u.actor) || !target || !airState(target) || unitDestroyed(target) || u.actor.system.conditions?.shutdown) continue;
    beginRecording();
    const n = ramNumber(u.actor, target), roll = await rolled("2d6"), ok = roll.total >= n.tn, rolls = [roll], notes = [];
    const frags = ok ? await crash(u.actor, target, rolls, notes) : [];
    if (!ok) notes.push('It misses.');
    await postCard(u.actor, 'Ramming', { who: `${u.actor.name} rams ${target.name}`, results: [{ label: 'Ram', mods: n.mods, tn: n.tn, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success: ok }], notes, frags, icon: 'fa-burst' }, rolls);
  }
}

/* ---------------- Collisions ---------------- */

/**
 * An out-of-control craft comes into this hex: does it strike somebody there? True ends its flight. (Its place has been written already.)
 */
export async function collide(actor) {
  const at = airState(actor), here = airUnits().filter(u => u.state && !u.lost && u.actor.uuid !== actor.uuid && !u.state.entering && together(u.state, at) && altitudeOf(u.actor) === altitudeOf(actor) && u.state.docked?.to !== actor.uuid && at.docked?.to !== u.actor.uuid);
  if (!here.length) return false;
  const roll = await rolled("2d6"), need = isShip(actor) || here.some(u => isShip(u.actor)) ? 10 : 11;
  if (roll.total < need) return false;
  // The heaviest is struck first; among equals the dice choose.
  const least = Math.min(...here.map(u => flightRank(u.actor))), list = here.filter(u => flightRank(u.actor) === least), pick = list.length > 1 ? await rolled(`1d${list.length}`) : null, target = list[pick ? pick.total - 1 : 0].actor;
  beginRecording();
  const rolls = [roll, ...(pick ? [pick] : [])], results = [], notes = [`2D6 = ${roll.total} (${need}+): ${actor.name} comes straight at ${target.name}.`];
  if (!hasFlown(target) && !thrustless(target) && !drifter(target)) {
    const r = await controlRoll(target, 'Get out of the way', [], rolls);
    results.push(r);
    if (r.success) {
      await writeDoc(target, { 'flags.mech-foundry.air': { ...airState(target), dodged: currentTurnKey() } });
      notes.push(`${target.name} gets out of the way, and has no thrust left this turn.`);
      await postCard(target, 'Collision', { results, notes, icon: 'fa-burst' }, rolls);
      return false;
    }
  }
  const frags = await crash(actor, target, rolls, notes);
  await postCard(actor, 'Collision', { who: `${actor.name} strikes ${target.name}`, results, notes, frags, icon: 'fa-burst' }, rolls);
  return true;
}

/* ---------------- Docking ---------------- */

/** Those docked to a ship. */
export const dockedTo = (ship) => airUnits().filter(u => u.state?.docked?.to === ship.uuid);
const alike = (a, b) => isDropShip(a) === isDropShip(b);
/** Docking collars she has left, for DropShips. */
export const collarsFree = (ship) => Math.max(0, num(ship.system.dockingCollars) - num(ship.system.crits?.collars) - dockedTo(ship).filter(u => isDropShip(u.actor)).length);
/** The arcs that can't fire: { arc: 'docked to …' }. The smaller ship's, on the side she is docked with; both, when they are alike. */
export function dockedArcs(ship) {
  const out = {}, side = (s, who) => { for (const k of [`${s}Broadside`, `${s}Front`, `${s}Rear`, `${s[0]}wFront`, `${s[0]}wRear`]) if (/Broadside/.test(k) === (ship.system.shipType === 'warship')) out[k] = `docked to ${who}`; };
  const d = airState(ship)?.docked, to = d && airUnits().find(u => u.actor.uuid === d.to)?.actor;
  if (to) { if (alike(ship, to)) side('right', to.name); else out[d.arc === 'nose' ? 'nose' : 'aft'] = `docked to ${to.name}`; }
  for (const u of dockedTo(ship)) if (alike(ship, u.actor)) side('left', u.name);
  return out;
}
/** Minutes a docking can take, with what the haste costs. */
export const DOCK_TIMES = [[5, 5], [10, 4], [15, 3], [20, 2], [25, 1], [30, 0], [45, -1], [60, -2]];
/** What a docking roll adds to the pilot's own numbers. */
export function dockMods(actor, target, turns) {
  const c = (a) => a.system.crits ?? {}, tons = num(actor.system.tonnage), me = unitOf(actor), near = airUnits().some(u => u.state && !u.lost && (u.side < 0) !== (me?.side < 0) && u.actor !== target && airDistance(u.state, me.state) <= 10);
  return [{ label: 'Thruster damage', value: num(c(actor).thrusterLeft) + num(c(actor).thrusterRight) }, { label: 'In the middle of a battle', value: near ? 2 : 0 }, { label: { jumpship: 'A JumpShip', warship: 'A WarShip' }[actor.system.shipType] ?? 'Her size', value: actor.system.shipType === 'jumpship' ? 4 : actor.system.shipType === 'warship' ? 3 : tons > 20000 ? 2 : tons < 5000 ? -1 : 0 },
    { label: `${turns} minutes`, value: DOCK_TIMES.find(([t]) => t === turns)?.[1] ?? 0 }, { label: 'Sensor damage', value: num(c(actor).sensors) + num(c(target).sensors) }, { label: `${target.name}'s avionics`, value: num(c(target).avionics) }].filter(m => m.value);
}
/** Whom she could dock with: [{ actor, name, foe, why }]. (Small craft only grapple the enemy.) */
export function dockTargets(actor) {
  const me = unitOf(actor), at = me?.state;
  if (!at || !inSpace(actor) || at.docked || at.dock || at.entering || (!isShip(actor) && actor.type !== 'small_craft') || drifter(actor) === 'station') return [];
  return airUnits().filter(u => u.state && !u.lost && u.actor !== actor && isShip(u.actor) && !u.state.docked && together(u.state, at) && (isShip(actor) || (u.side < 0) !== (me.side < 0))).map(u => {
    const foe = (u.side < 0) !== (me.side < 0), b = u.actor;
    return { actor: b, name: u.name, foe, why: actor.system.conditions?.outOfControl ? 'Not while she is out of control.' : b.system.conditions?.outOfControl ? `${u.name} is out of control.` : foe && !thrustless(b) ? `${u.name} is an enemy that can still use its drive.` : u.state.head !== at.head ? 'They have to be on the same heading.' : !alongside(actor, b) ? vectorsOn() ? 'They need the same course and speed.' : `They need the same velocity: hers is ${speedOf(b)}.` : '' };
  });
}
/** Begin. `turns`: minutes; 0: docked already (the GM, setting up). */
export async function startDocking(actor, target, { turns = 30, arc = 'nose' } = {}) {
  const at = airState(actor), t = dockTargets(actor).find(x => x.actor === target);
  if (!turns && game.user.isGM) return joinUp(actor, target, arc);
  if (!t || t.why) { ui.notifications.warn(t?.why || 'They have to be in the same hex.'); return false; }
  const slow = actor.system.crits?.dockingCollar || (target.system.crits?.dockingCollar && !collarsFree(target));
  await writeDoc(actor, { 'flags.mech-foundry.air': { ...at, dock: { to: target.uuid, since: num(game.combat?.round), turns: slow ? 2 * turns : turns, haste: turns, arc } } });
  await postCard(actor, 'Docking', { results: [], notes: [`${actor.name} starts to dock with ${target.name}: ${slow ? `${2 * turns} minutes, twice as long with a damaged collar` : `${turns} minutes`}. Until then both hold their heading and velocity.`], icon: 'fa-link' }, []);
  return true;
}
const lay = (actor, patch) => { const { dock, docked, ...rest } = airState(actor); void dock; void docked; return writeDoc(actor, { 'flags.mech-foundry.air': { ...rest, dock: null, docked: null, ...patch } }); };
async function joinUp(actor, target, arc) {
  const b = airState(target);
  if (!b) return false;
  await writeDoc(actor, { 'flags.mech-foundry.air': { ...airState(actor), q: b.q, r: b.r, head: b.head, done: b.done, trail: b.trail ?? [], drift: b.drift ?? null, entering: false, dock: null, docked: { to: target.uuid, arc } }, 'system.flight.velocity': speedOf(target) });
  return true;
}
export async function stopDocking(actor) { await lay(actor, {}); }
/** Cast off in the End Phase (at once while nothing is running). */
export async function castOff(actor) { const at = airState(actor); if (!at?.docked) return; if (!currentTurnKey()) return lay(actor, {}); await writeDoc(actor, { 'flags.mech-foundry.air': { ...at, docked: { ...at.docked, off: !at.docked.off } } }); }

/** Those docked to a ship go along; when she thrusts, each needs a Control Roll to hold on. */
export async function takeAlong(ship, thrust = 0) {
  const at = airState(ship);
  for (const u of dockedTo(ship)) {
    await writeDoc(u.actor, { 'flags.mech-foundry.air': { ...u.state, q: at.q, r: at.r, head: at.head, done: at.done, trail: at.trail, drift: at.drift ?? null }, 'system.flight.velocity': speedOf(ship) });
    if (!thrust) continue;
    beginRecording();
    const rolls = [], r = await controlRoll(u.actor, 'Hold on to her', [{ label: `${ship.name} spends ${thrust} thrust`, value: thrust }], rolls);
    if (!r.success) { await lay(u.actor, {}); await wreckCollars(u.actor, ship); }
    await postCard(u.actor, 'Docked', { results: [r], notes: [r.success ? `${u.name} stays docked.` : `${u.name} is torn off ${ship.name}: both docking collars are wrecked.`], icon: 'fa-link-slash' }, rolls);
  }
}
async function wreckCollars(...ships) {
  for (const s of ships) {
    const all = num(s.system.dockingCollars), big = isShip(s) && !isDropShip(s) && all > 0, n = big ? Math.min(all, num(s.system.crits?.collars) + 1) : 0;
    if (isShip(s)) await writeDoc(s, { 'system.crits': { ...s.system.crits, ...(big ? { collars: n, dockingCollar: n >= all } : { dockingCollar: true }) } });
  }
}

/** End Phase (GM): dockings whose time is up, and those that cast off. */
export async function dockingEndPhase(combat) {
  if (!game.user.isGM || !airBattle(combat).space) return;
  for (const u of airUnits(combat).filter(x => x.state && !x.lost)) {
    const a = u.actor, at = u.state, d = at.dock, to = airUnits(combat).find(x => x.actor.uuid === (d?.to ?? at.docked?.to));
    if (at.docked) {
      if (!at.docked.off && to?.state && !to.lost) continue;
      beginRecording();
      const rolls = [], loose = to?.actor.system.conditions?.outOfControl, r = loose ? await controlRoll(a, 'Casting off from a ship out of control', [], rolls) : null;
      await lay(a, {});
      if (r && !r.success) await writeDoc(a, { 'system.conditions': { ...a.system.conditions, outOfControl: true } });
      await postCard(a, 'Docking', { results: r ? [r] : [], notes: [`${u.name} casts off${to ? ` from ${to.name}` : ''}${r && !r.success ? ', out of control' : ''}.`], icon: 'fa-link-slash' }, rolls);
      continue;
    }
    if (!d) continue;
    const b = to?.actor, why = !to?.state || to.lost ? 'the other ship is gone' : !together(at, to.state) || !alongside(a, b) ? 'they have drifted apart' : a.system.conditions?.outOfControl || b.system.conditions?.outOfControl ? 'one of them is out of control' : '';
    if (why) { await lay(a, {}); await postCard(a, 'Docking', { results: [], notes: [`${u.name} breaks off: ${why}.`], icon: 'fa-link-slash' }, []); continue; }
    if (num(combat.round) - num(d.since) + 1 < num(d.turns)) continue;
    beginRecording();
    const rolls = [], r = await controlRoll(a, `Docking with ${to.name}`, dockMods(a, b, d.haste), rolls), miss = r.success ? 0 : r.mof, notes = [], frags = [];
    if (miss <= 1) { await joinUp(a, b, d.arc); notes.push(`${u.name} is docked to ${to.name}.`); } else { await lay(a, {}); notes.push('They miss each other. Another try can start in 10 minutes.'); }
    if (miss === 1 || miss === 3) { await wreckCollars(a, b); notes.push('Both docking collars are damaged.'); }
    if (miss >= 4) { const n = (miss - 3) * 10; for (const [x, side] of [[a, d.arc === 'nose' ? 'front' : 'rear'], [b, 'left']]) frags.push({ title: `${x.name}: ${n} damage`, ...await resolveDamageAgainst(x, side, [n], rolls, x.name, {}) }); }
    await postCard(a, 'Docking', { results: [r], notes, frags, icon: 'fa-link' }, rolls);
  }
}
