/**
 * What comes from above in a ground battle that is worked out (ground-battle.mjs): troops dropped, DropShips that land, and fire from orbit.
 *
 * - The ships are those of the quick air battle of the same encounter, in space over the planet or in the air. A ship's order for the ground (`mission` in its flag `air`):
 *   { type: 'bombard', target } | { type: 'drop', box ('' all), sector, depth } | { type: 'land', sector }. The GM's client carries it out as the next round begins.
 * - Troops aboard are the company's units based there. Dropped (Strategic Operations pp. 20-22) they fall for 2 rounds from the air, for 6 from space (platoons can't from there, VTOLs never);
 *   then each rolls to land: failed, it takes the damage of a fall and the unit is strewn about; by more than 7 it is lost. They can't do anything that round and are 3 harder to hit.
 * - A DropShip in the air needs 2 rounds to land at her own side of a sector: a Control Roll by the ground (Total Warfare pp. 86-88), 10 damage for each point it fails by. Down, she is a
 *   unit of the battle: immobile, firing the bays that point at the enemy, and her troops come out beside her.
 * - Whoever is coming down can be fired at by units told to fire at aircraft.
 * - Orbital fire (Strategic Operations pp. 91-95; tw-orbital.mjs): capital bays at where the target is now, as many as the heat sinks allow. A turn in space is a minute, six rounds on the ground: ships up there fight, fire at the ground and drop troops in every sixth round. Lasers land at once, shells a
 *   round later, missiles after 1 to 6. Full damage where it lands, a fifth less a hex, out to four hexes, on friend and foe.
 */
import { chance, rolled } from "./dice.mjs";
import { aboardUnits } from "./ground-places.mjs";
import { addLayer, layerWhy, toSpaceTurn } from "./tw-layers.mjs";
import { airBattle, airState, airUnits } from "./tw-air.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { controlRoll } from "./tw-aero-flight.mjs";
import { dropWay, landingRoll } from "./tw-drop.mjs";
import { fiveGroups, resolveFall } from "./tw-falls.mjs";
import { groundNumber, resolveDamageAgainst, sharedMods } from "./tw-combat.mjs";
import { groundWeapons, landedArc, landingMods, winged } from "./tw-landed.mjs";
import { inArc } from "./tw-facing.mjs";
import { flyAll, quickEntries, setJob } from "./tw-air-quick.mjs";
import { bayBlock, isDefensive, isDropShip, isShip, landed, shipSinks, volleyOf } from "./tw-ship.mjs";
import { bestTurn, orbitalBlast, orbitalRows } from "./tw-orbital.mjs";
import { terrainMods } from "./tw-movement.mjs";
import { resolvePlatoonHit } from "./tw-infantry.mjs";
import { withAir } from "./ground-air.mjs";
import { writeDoc } from "./gm-relay.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, v) => t + num(v), 0), TROOPS = ['battle_armor', 'infantry'];
const d6s = async (n = 1) => (await rolled(`${n}d6`)).total;
/** Where troops come down: what it is called, and how far from the middle of the field (towards the enemy). */
export const DEPTHS = { near: ['Near your own lines', -8], middle: ['Between the lines', 0], deep: ['Behind the enemy', 10] };
/** Rounds on the way down. */
export const FALL = { air: 2, space: 6 };
/** What a landing on the terrain of a sector adds (Landing Modifiers Table). */
const LANDING = { open: ['Clear ground', 2], hills: ['Uneven ground', 3], woods: ['Woods', 4], city: ['Buildings', 3], rough: ['Rough ground', 3] };

/* ---------------- Ships ---------------- */

/** The ships over the battle: [{ …entry of the quick air battle, mission }]. */
export const shipsAbove = (combat) => withAir(combat) ? quickEntries(combat).filter(e => !e.wing && isShip(e.actor) && e.planes).map(e => Object.assign(e, { mission: airState(e.actor)?.mission ?? null })) : [];
const capital = (ship) => (ship.system.weapons ?? []).some(b => b.capital && !isDefensive(b));
/** What a ship can do for the ground, by where she is: ['bombard', 'drop', 'land']. */
export function canDo(e) {
  return [e.deep && capital(e.actor) ? 'bombard' : '', aboardUnits(e.actor).length ? 'drop' : '', !e.deep && isDropShip(e.actor) ? 'land' : ''].filter(Boolean);
}
/** Give a ship an order for the ground, or none (null). Whoever owns her, or the GM. */
export async function orderShip(e, mission) {
  const s = airState(e.actor);
  if (!s || !e.actor.isOwner) return false;
  // (who fires at the ground or drops troops doesn't fight up there that round)
  if (mission && e.job !== 'station') await setJob(e, 'station'); else if (!mission && e.job === 'station') await setJob(e, 'line');
  await writeDoc(e.actor, { 'flags.mech-foundry.air': { ...airState(e.actor), mission } });
  return true;
}

/** Bring a ship into the air battle of this encounter (GM), in space over the planet (`deep`) or in the air. Returns why not, or ''. */
export async function joinShip(ship, { side = 1, deep = true } = {}) {
  if (!game.user.isGM || !withAir(game.combat)) return 'there is no air battle';
  const why = layerWhy(ship, deep);
  if (why) return why;
  if (deep && !airBattle().space && !await addLayer(true)) return 'space can\'t be added';
  return (await flyAll([ship], side, { low: !deep })).length ? '' : 'she can\'t come';
}
/** Ships that could come: [actor]. */
export const shipsReady = () => { const up = new Set(airUnits().filter(u => u.state).map(u => u.actor.uuid)); return [...(game.actors ?? [])].filter(a => isShip(a) && !unitDestroyed(a) && !landed(a) && !up.has(a.uuid)).sort((a, b) => a.name.localeCompare(b.name)); };

/** Why a unit can't be dropped from there, or ''. `deep`: from space. */
export const dropWhy = (actor, deep) => dropWay(actor, { space: deep }).why;
/** Needs a drop pack, a chute or training. */
export const needsPack = (actor) => dropWay(actor, {}).pack;

/* ---------------- Coming down ---------------- */

/** How high a falling unit is, with so many rounds to go. */
export const altitudeAt = (falls) => Math.max(1, Math.min(10, 3 * num(falls) - 1));

/** A unit gets to the ground. Changes it; returns what to tell. */
export async function comeDown(e, terrain, key) {
  const out = [], rolls = [];
  if (e.ship) {
    const x = e.list[0], c = x.copy, [label, full] = LANDING[terrain[e.sector]] ?? LANDING.open, vertical = !winged(c);
    c.system.flight = { ...(c.system.flight ?? {}), altitude: 0, velocity: 0, inAtmosphere: true };
    const r = await controlRoll(c, 'Landing', landingMods(c, { label, value: vertical ? Math.floor(full / 2) : full }, { velocity: 1, vertical }), rolls);
    if (!r.success) await resolveDamageAgainst(c, vertical ? 'rear' : 'front', [10 * Math.max(1, num(r.mof))], rolls, c.name, {});
    c.flags['mech-foundry'].landed = { scene: 'ground' };
    c.flags['mech-foundry'].dropped = { key };
    return [`${e.name}: landed in the ${e.sector} sector${r.success ? '' : `, hard: ${10 * Math.max(1, num(r.mof))} damage`}.`];
  }
  const off = [], lost = [], hurt = [];
  for (const x of e.list) {
    const c = x.copy, tn = sum(landingRoll(c).map(m => m.value)), miss = Math.max(0, tn - await d6s(2));
    c.flags['mech-foundry'].dropped = { key };
    c.flags['mech-foundry'].psr = null;
    if (!miss) { off.push(0); continue; }
    off.push((await d6s(1) <= 3 ? -1 : 1) * Math.min(8, miss * 2));
    if (miss > 7) { lost.push(x.name); x.smashed = true; continue; }
    hurt.push(x.name);
    if (c.type === 'mech') await resolveFall(c, { levels: miss, rolls });
    else if (c.type === 'infantry') await resolvePlatoonHit(c, { dv: await d6s(Math.ceil(miss / 2)), cls: 'ae', clear: false }, rolls);
    else if (c.type === 'battle_armor') await resolveDamageAgainst(c, 'front', [Math.ceil(miss / 2)], rolls, c.name, { areaEffect: true });
    else await resolveDamageAgainst(c, 'front', fiveGroups(Math.ceil(num(c.system.tonnage) / 10) * (miss + 1)), rolls, c.name, { kind: 'fall' });
  }
  const drift = Math.round(sum(off) / Math.max(1, off.length));
  e.at = Math.max(-15, Math.min(15, e.at + drift));
  out.push(`${e.name}: down in the ${e.sector} sector${drift ? `, ${Math.abs(drift)} hex${Math.abs(drift) === 1 ? '' : 'es'} off` : ''}${hurt.length ? `. Hard landings: ${e.real ? hurt.join(', ') : hurt.length}` : ''}${lost.length ? `. Lost: ${e.real ? lost.join(', ') : lost.length}` : ''}.`);
  return out;
}
/** Break what didn't survive the landing. */
export function smash(c) {
  const s = c.system;
  if (c.type === 'infantry') s.troopers = { ...s.troopers, value: 0 };
  else if (c.type === 'battle_armor') s.troopers = Array.from({ length: num(s.squadSize) || (s.troopers ?? []).length || 4 }, () => ({ damage: num(s.armorValue) + 1 }));
  else if (s.structure && 'value' in s.structure) s.structure = { ...s.structure, value: 0 };
  else if (s.structure?.ct) s.structure.ct = { ...s.structure.ct, value: 0 };
}

/* ---------------- A landed ship's guns ---------------- */

/**
 * What a landed DropShip can fire at the enemy in front of her: [{ bay, guns: [{ weapon, count }], heat }]. Round ones have half their bays toward it, winged ones those that point
 * ahead. `up`: at what flies.
 */
export function shipBays(c, up = false) {
  const bays = (c.system.weapons ?? []).filter(b => !b.capital && !isDefensive(b) && !bayBlock(c, b)).map(bay => { const v = volleyOf(bay); return { bay, arc: landedArc(c, bay), heat: num(bay.heat), guns: groundWeapons(c, bay).map(g => ({ weapon: g.weapon, count: Math.round(g.count * v.share) })).filter(g => g.count > 0) }; }).filter(b => b.guns.length);
  if (up) return bays.filter(b => b.arc === 'up' || winged(c));
  if (winged(c)) return bays.filter(b => inArc(b.arc, 0));
  const half = (k) => bays.filter(b => b.arc === k), worth = (l) => sum(l.flatMap(b => b.guns.map(g => g.count * num(g.weapon.damage) * Math.max(1, num(g.weapon.clusterSize) * 0.6)))), left = half('leftHalf'), right = half('rightHalf');
  return worth(left) >= worth(right) ? left : right;
}
/** She fires: every weapon by itself at one of `marks`, each bay at another. `view(m)`: { range, side, terrain }; `hurt(m, groups, side)`. */
export async function broadside(x, marks, view, hurt, tally, { up = false } = {}) {
  const c = x.gun, room = shipSinks(c), alive = marks.length;
  let heat = 0, i = Math.floor(chance() * Math.max(1, alive));
  if (!alive) return;
  for (const { bay, guns, heat: h } of shipBays(c, up)) {
    if (heat + h > room) continue;
    const m = marks[i++ % alive], v = view(m), extra = sum(sharedMods(c, m.copy).map(k => k.value)) + sum(terrainMods({ secondary: 'none', extras: [], ...v.terrain }).map(k => k.value)) - (up ? 0 : 2), got = [];
    let fired = 0;
    for (const g of guns) {
      const n = groundNumber(c, g.weapon, m.copy, { range: v.range, extra });
      if (n.oor || n.tn > 11) continue;
      for (let k = 0; k < g.count; k++) { fired++; tally.shots++; if (await d6s(2) < n.tn) continue; tally.hits++; const d = Math.round(num(g.weapon.damage) * Math.max(1, num(g.weapon.clusterSize) * 0.6)); got.push(...(num(g.weapon.clusterSize) > 1 ? fiveGroups(d) : [d])); }
    }
    if (!fired) continue;
    heat += h;
    const w = x.copy.system.weapons.find(b => b.id === bay.id), load = w && volleyOf(w);
    if (load && load.volleys !== Infinity) { w.ammoMax ||= w.ammo; w.ammo = load.ammo; }
    tally.damage += sum(got);
    if (got.length) await hurt(m, got, v.side);
  }
}

/* ---------------- From orbit ---------------- */

/** A ship's bays that can fire at the ground now, those that do the most first, as many as her sinks allow. */
export function orbitalPick(ship) {
  const rows = orbitalRows(ship, { angle: bestTurn(ship, { above: true }), above: true }).rows.filter(r => !r.why && r.chance > 0).sort((a, b) => b.chance * b.damage - a.chance * a.damage), room = shipSinks(ship), out = [];
  let heat = 0;
  for (const r of rows) if (heat + r.heat <= room) { heat += r.heat; out.push(r); }
  return out;
}
/** She fires at a unit: where it stands now. Spends the rounds; returns the shots on their way: [{ lands, ship, name, damage, tn, spread, side, sector, at }]. */
export async function fireFromOrbit(ship, t, round, side) {
  const picked = orbitalPick(ship), weapons = foundry.utils.deepClone(ship.system.weapons), out = [];
  for (const r of picked) {
    const w = weapons.find(b => b.id === r.id), v = volleyOf(w);
    if (v.volleys !== Infinity) { w.ammoMax ||= w.ammo; w.ammo = v.ammo; }
    out.push({ lands: round + (r.way === 'beam' ? 0 : r.way === 'shell' ? 1 : await d6s(1)), ship: ship.name, name: r.name, damage: r.damage, tn: r.tn, spread: r.way === 'missile' ? 1 : 2, side, sector: t.sector, at: t.at });
  }
  if (picked.length) await writeDoc(ship, { 'system.weapons': weapons });
  return out;
}
/** One of them lands. `units`: [{ e, list }] of those in its sector; `hurt(x, damage, e)`. Returns { ship, name, damage, off, caught: [[name, how many]] }. */
export async function impact(s, units, hurt) {
  const total = await d6s(2), miss = Math.max(0, s.tn - total) * s.spread, way = miss ? chance() * 2 * Math.PI : 0, p = { at: s.at + Math.cos(way) * miss, off: Math.sin(way) * miss }, blast = orbitalBlast(s.name, s.damage), caught = new Map();
  for (const { e, list } of units) for (const [i, x] of list.entries()) {
    // (a unit stands spread out, two hexes between one and the next)
    const d = Math.round(Math.hypot(e.at - p.at, (i - (list.length - 1) / 2) * 2 - p.off)), n = d > blast.radius ? 0 : Math.round(s.damage - blast.falloff * d);
    if (n <= 0) continue;
    caught.set(e.name, num(caught.get(e.name)) + 1);
    await hurt(x, n, e);
  }
  return { ship: s.ship, name: s.name, damage: s.damage, off: Math.round(miss), caught: [...caught] };
}
/** What landed, in a line for each ship: those that caught somebody by name, the others counted. */
export function salvoText(list) {
  return [...new Set(list.map(s => s.ship))].map(ship => {
    const mine = list.filter(s => s.ship === ship), good = mine.filter(s => s.caught.length), rest = mine.length - good.length;
    return `From orbit, ${ship}: ${[...good.map(s => `${s.name} (${s.damage}), ${s.off ? `${s.off} hex${s.off === 1 ? '' : 'es'} off` : 'on target'}, catches ${s.caught.map(([n, k]) => `${k} of ${n}`).join(' and ')}`), rest ? `${rest} ${good.length ? 'more ' : ''}land${rest === 1 ? 's' : ''} where nobody is` : ''].filter(Boolean).join('; ')}.`;
  });
}
/** "2× Naval Laser 55 ×3, AR10": the same bays together. */
export const bayNames = (list) => [...new Set(list)].map(n => { const k = list.filter(x => x === n).length; return k > 1 ? `${n} (${k} bays)` : n; }).join(', ');
/** Rounds until ships in space have their next turn: what they do for the ground they do then. */
export const waits = (b) => toSpaceTurn(b?.round);
