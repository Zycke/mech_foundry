/**
 * Ships in the quick battle (tw-air-quick.mjs), always bay by bay on copies of their sheets (tw-air-detail.mjs). What the space map decides by flying is
 * settled by rule, this system's own:
 *
 * - Fighters settle their business first; those sent at a ship who get through attack her. Ships fire at the same time as they do.
 * - Distance: as for fighters, 18 hexes at first, closer each round by the Safe Thrust of both.
 * - Two ships each roll 2D6 + half their Safe Thrust - Piloting: 4 or more ahead, one gets at the other's tail; ahead, at a side; behind, at the nose. The one
 *   that is ahead also turns the arc on it that does most; the other fires what happens to bear.
 * - A ship with no enemy ship to fight and nobody coming at her fires at the enemy's fighters, from where they are.
 * - A bay fires where it does the most for its heat: at the ship she fights, or at a fighter that comes at her. No more heat than the sinks take.
 */
import { rolled } from "./dice.mjs";
import { bayRows, bestBays, shootBay, spendBays } from "../apps/ship-fire.mjs";
import { safeThrust } from "./tw-aero.mjs";
import { crewOut, isShip, shipSinks } from "./tw-ship.mjs";
import { skillSource } from "./tw-skills.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, x) => t + num(x), 0);
const d2 = async () => (await rolled("2d6")).total, pick = async (n) => (await rolled(`1d${n}`)).total - 1;
const dead = (c) => num(c.system.structuralIntegrity?.value) <= 0;
export const shipReady = (c) => !dead(c) && !crewOut(c) && !c.system.conditions?.shutdown && num(c.system.crits?.fcs) < 3;
const foes = (a, b) => (a.side < 0) !== (b.side < 0);
const ANGLES = Array.from({ length: 12 }, (_, i) => i * 30);
/** What it takes to be rid of a target, about: its armor and twice its structure, in standard points. */
const tough = (sys, big) => (sum(Object.values(sys.armor ?? {}).map(a => a?.value)) / 3 + 2 * num(sys.structuralIntegrity?.value)) * (big ? 10 : 1) || 1;
const flies = async (c) => await d2() + safeThrust(c.system) / 2 - num(skillSource(c, 'piloting').rating) - (c.system.conditions?.outOfControl ? 4 : 0);

/** Whom a ship or those sent at ships go for: the one they were told, else the one with the fewest on her, the weakest first. */
export function shipTargetsFor(entries) {
  const out = new Map(), ships = entries.filter(e => isShip(e.actor) && e.planes), load = new Map();
  for (const e of entries.filter(x => x.planes && (x.job === 'strike' || (isShip(x.actor) && x.job !== 'station')))) {
    const list = ships.filter(s => foes(e, s)), told = list.find(s => s.id === e.target), t = told ?? [...list].sort((a, b) => num(load.get(a)) - num(load.get(b)) || tough(a.actor.system) - tough(b.actor.system))[0];
    if (t) { out.set(e, t); if (isShip(e.actor)) load.set(t, num(load.get(t)) + 1); }
  }
  return out;
}

/**
 * The ships' part of a round. `ctx`: { gap(e, t), reachName, snapshot(copy), openFire, engaged }. Changes the copies and adds to `lines`.
 */
export async function fightShips(entries, lines, { gap, reachName, snapshot, openFire, engaged }) {
  const aims = shipTargetsFor(entries), ships = entries.filter(e => isShip(e.actor) && e.planes), at = (s) => [...aims].filter(([e, t]) => t === s && !isShip(e.actor)).map(([e]) => e);
  if (!ships.length) return;
  const jets = (s) => { const own = at(s); return own.length || aims.get(s) || s.job === 'station' ? own : entries.filter(e => e.planes && !isShip(e.actor) && foes(e, s) && e.job !== 'station'); };
  const live = entries.filter(e => e.planes), before = new Map(live.map(e => [e, [...e.list]])), tallies = [];
  for (const e of live) for (const x of e.list) { x.gun = snapshot(x.copy); x.sunk = dead(x.copy); }
  const line = (e, t) => { let l = tallies.find(y => y.e === e && y.t === t); if (!l) tallies.push(l = { e, t, hits: 0, shots: 0, damage: 0, crits: 0, apart: gap(e, t) }); engaged.add(e); engaged.add(t); return l; };
  // Who gets behind whom, once for every pair of ships.
  const lead = new Map(), ahead = async (a, b) => { const k = `${a.id}|${b.id}`; if (!lead.has(k)) { const d = await flies(a.list[0].copy) - await flies(b.list[0].copy); lead.set(k, d); lead.set(`${b.id}|${a.id}`, -d); } return lead.get(k); };
  const sideFor = async (d) => d >= 4 ? 'rear' : d >= 0 ? await pick(2) ? 'left' : 'right' : 'front';

  for (const s of ships) {
    const x = s.list[0], gun = x.gun;
    if (!shipReady(gun)) continue;
    const main = aims.get(s), rows = new Map(), add = (r, target, o, worth, big) => { if (r.why) return; const v = r.damage * r.chance / 100 / worth, was = rows.get(r.id); if (!was || v > was.value) rows.set(r.id, { r, target, o, value: v, big }); };
    if (main) {
      const t = main.list[0], d = await ahead(s, main), o = { range: gap(s, main), side: await sideFor(d), atmo: 0, screen: false, other: 0, from: await pick(12) * 30 }, worth = tough(t.copy.system, !/^dropship/.test(t.copy.system.shipType ?? 'dropship'));
      // Ahead, she turns the arc that does most.
      let best = null;
      for (const angle of d >= 0 ? ANGLES : [ANGLES[await pick(12)]]) { const l = bayRows(gun, t.copy, { ...o, angle }).rows.filter(r => !r.why), v = sum(l.map(r => r.damage * r.chance)); if (!best || v > best.v) best = { angle, l, v }; }
      for (const r of best.l) add(r, { e: main, x: t }, { ...o, angle: best.angle }, worth, true);
    }
    const near = jets(s), mine = at(s);
    for (const e of near) for (const m of e.list) {
      const o = { range: mine.includes(e) ? Math.min(gap(e, s), 6) : gap(e, s), angle: await pick(12) * 30, side: ['front', 'front', 'left', 'right'][await pick(4)], atmo: 0, screen: false, other: 0 };
      for (const r of bayRows(gun, m.copy, o).rows) add(r, { e, x: m }, o, tough(m.copy.system), false);
    }
    // Several bays at one fighter is a waste: each goes for another, as long as there are some.
    const marks = near.flatMap(e => e.list.map(m => ({ e, x: m }))); let i = marks.length ? await pick(marks.length) : 0;
    const on = bestBays([...rows.values()].map(v => ({ id: v.r.id, heat: v.r.heat, why: '', damage: v.value * 1e4, chance: 100 })), shipSinks(gun)), shots = [...rows.values()].filter(v => on.has(v.r.id));
    for (const v of shots) if (!v.big) { const m = marks[i++ % marks.length], r = bayRows(gun, m.x.copy, v.o).rows.find(y => y.id === v.r.id); if (r && !r.why) { v.r = r; v.target = m; } }
    await spendBays(x.copy, shots.map(v => v.r));
    for (const v of shots) {
      const l = line(s, v.target.e), out = await shootBay(gun, { actor: v.target.x.copy, name: v.target.x.name }, v.r, v.o, []);
      l.shots++; if (out.hit) { l.hits++; l.damage += sum((out.hitResult?.groups ?? []).map(g => g.damage)); l.crits += out.hitResult?.critResults?.length ?? 0; }
    }
  }
  // The fighters' attacks, from what they were before that.
  for (const s of ships) for (const e of at(s)) for (const x of e.list) {
    if (dead(x.gun) || x.gun.system.crew?.unconscious || x.gun.system.conditions?.shutdown || num(x.gun.system.crits?.fcs) >= 3) continue;
    const l = line(e, s), d = await flies(x.gun) - await flies(s.list[0].copy);
    await openFire(x.gun, x, s.list[0].copy, { at: l.apart, side: d >= 4 ? 'rear' : await pick(2) ? 'left' : 'right' }, l);
    x.copy.system.weapons = x.gun.system.weapons.map((w, i) => ({ ...x.copy.system.weapons[i], ammo: w.ammo })); // (its rounds)
  }
  for (const l of tallies) {
    const lost = before.get(l.t).filter(x => dead(x.copy) && !x.sunk && !x.told), big = isShip(l.t.actor);
    for (const x of lost) x.told = true;
    l.e.reach = l.t.reach = reachName(l.apart);
    lines.push({ text: `${isShip(l.e.actor) ? 'Ships' : 'Strike'} — ${l.e.name} at ${l.t.name}, ${reachName(l.apart)}: ${l.hits} of ${l.shots} ${isShip(l.e.actor) ? 'bays' : 'shots'} hit. ${l.damage || 'No'} damage${lost.length ? big ? ', and she is destroyed' : l.t.wing && l.t.real ? `, shot down: ${lost.map(x => x.name).join(', ')}` : lost.length === 1 && l.t.planes === 1 ? ', shot down' : `, ${lost.length} shot down` : ''}.` });
  }
  for (const e of live) { e.list = e.list.filter(x => !dead(x.copy)); e.planes = e.list.length; for (const x of before.get(e)) { delete x.told; delete x.sunk; } }
}
