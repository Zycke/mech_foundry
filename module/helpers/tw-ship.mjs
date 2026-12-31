/**
 * Large craft in combat (Total Warfare pp. 161, 234-240; Strategic Operations pp. 82-87): the numbers. Who shoots at what: apps/ship-fire.mjs;
 * damage: resolveAeroAttack in tw-combat.mjs.
 *
 * - A weapon bay fires as one weapon: a to-hit roll, a hit location (clusters of 5 for missiles and scatter shot, two halves for Ultra autocannon).
 * - Heat: a ship fires no more than its heat sinks take. Counted by bay, not by arc (the option on p. 82 of Strategic Operations).
 * - Its crew's skills are those of its departments: Gunnery, and the Bridge for Piloting.
 * - Capital weapons do ten times their number to DropShips, small craft and fighters.
 *
 * - WarShips, JumpShips and stations have capital armor: a standard hit does a tenth (all of one attacker's hits on a facing together, rounded),
 *   and what breaks comes from a table of their own (Strategic Operations p. 83).
 * - Point defense (Strategic Operations p. 84): anti-missile systems fire at every missile attack, small weapons set to it (`bay.pd`) once a turn.
 *
 * This turn: flag `shipTurn` { key, heat, fired: [bay ids] }. A bay keeps its rounds as text ("Gauss Rifle ×16"), what is left; `ammoMax`: when full.
 */
import { inArc, weaponArc } from "./tw-facing.mjs";
import { departmentType } from "./locations.mjs";
import { veterancy } from "./mtoe.mjs";
import { shipArcs } from "./ship-arcs.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
export const isShip = (actor) => actor?.type === 'naval_ship';
/** DropShips have standard armor; WarShips, JumpShips and stations capital armor, ten times as thick. */
export const isDropShip = (actor) => isShip(actor) && /^dropship/.test(actor.system?.shipType || 'dropship');

/** Where a DropShip, small craft or fighter has landed (tw-landed.mjs): { scene, … }, or null. */
export const landed = (actor) => { const l = isShip(actor) || ['aerospace_fighter', 'small_craft'].includes(actor?.type) ? actor.flags?.['mech-foundry']?.landed : null; return l?.scene ? l : null; };

/* ---------------- Crew ---------------- */

const GRADES = { gunnery: [5, 4, 3, 2], piloting: [6, 5, 4, 3] }, DEPARTMENT = { gunnery: 'gunnery', piloting: 'bridge' }, USUAL = 1;
/** A ship's skill: { rating, label, from }: by the people in its Gunnery departments, or on its Bridge; without any, a Regular crew's 4 and 5 (p. 40). */
export function shipSkill(actor, kind) {
  const key = kind === 'gunnery' ? 'gunnery' : 'piloting', list = (actor?.system?.departments ?? []).filter(d => departmentType(d.type).key === DEPARTMENT[key]).map(d => ({ n: num(d.assignedPrimary) + num(d.assignedOfficers), xp: num(d.xp) })).filter(d => d.n > 0);
  const people = list.reduce((t, d) => t + d.n, 0), vet = people ? veterancy(Math.floor(list.reduce((t, d) => t + d.xp * d.n, 0) / people)) : null, name = departmentType(DEPARTMENT[key]).label;
  return { rating: GRADES[key][vet?.index ?? USUAL], label: key === 'gunnery' ? 'Gunnery' : 'Piloting', from: vet ? `${name}: ${vet.label}` : `nobody in ${name}: a Regular crew's` };
}

/* ---------------- Systems ---------------- */

/** What critical hits do to a ship: { key, label, max (boxes), does }. */
export const SHIP_CRITS = [
  { key: 'fcs', label: 'Fire control', max: 3, does: '+2 to hit each; at 3 it can\'t fire' }, { key: 'sensors', label: 'Sensors', max: 3, does: '+1 to hit each; +5 at 3' },
  { key: 'avionics', label: 'Avionics', max: 3, does: '+1 on Control Rolls each; +5 at 3' }, { key: 'engine', label: 'Engine', max: 6, does: 'Safe Thrust 1 lower each; at 6 it is gone' },
  { key: 'thrusterLeft', label: 'Left thrusters', max: 4, does: 'Turning right costs 1 more each; at 4 it can\'t' }, { key: 'thrusterRight', label: 'Right thrusters', max: 4, does: 'Turning left costs 1 more each; at 4 it can\'t' }
];
export const SHIP_FLAGS = [
  { key: 'lifeSupport', label: 'Life support', does: '+1 on Control Rolls' }, { key: 'landingGear', label: 'Landing gear', does: '+5 on Control Rolls to land' },
  { key: 'dockingCollar', label: 'Docking collar', does: 'Can\'t dock with a JumpShip or WarShip' }, { key: 'kfBoom', label: 'K-F boom', does: 'Can\'t be taken along through hyperspace' }
];
export const CREW_BOXES = 6;
/** Is its crew out of action? */
export const crewOut = (actor) => isShip(actor) && num(actor.system.crew?.hits) >= CREW_BOXES;
/** Safe Thrust left after engine hits. */
export const shipThrust = (sys) => { const hits = num(sys?.crits?.engine); return hits >= 6 ? 0 : Math.max(0, num(sys?.movement?.safeThrust) - hits); };
/** What a facing can take without a critical hit: a tenth of its full armor, rounded up. */
export const shipThreshold = (slot) => num(slot?.threshold) || Math.ceil(num(slot?.max) / 10);

/* ---------------- Heat ---------------- */

/** What its heat sinks take a turn. */
export const shipSinks = (actor) => { const s = actor?.system ?? {}; return Math.max(0, num(s.movement?.heatSinks) - num(s.crits?.heatSinks)) * (s.heatSinkType === 'double' ? 2 : 1); };
/** This turn: { heat, fired: Set }. Outside a battle nothing is counted. */
export function shipTurn(actor) { const key = currentTurnKey(), f = actor?.flags?.['mech-foundry']?.shipTurn, now = key && f?.key === key; return { key, heat: now ? num(f.heat) : 0, fired: new Set(now ? f.fired ?? [] : []), pd: now ? f.pd ?? [] : [] }; }

/* ---------------- Weapon bays ---------------- */

const LOAD = /\s*×\s*(\d+)\s*$/;
/** The rounds of a bay: [{ name, n }]. */
export const loadsOf = (text) => String(text ?? '').split(/,\s*/).filter(Boolean).map(t => ({ name: t.replace(LOAD, '').trim(), n: LOAD.test(t) ? num(LOAD.exec(t)[1]) : 0 }));
const loadText = (loads) => loads.map(l => `${l.name} ×${l.n}`).join(', ');
/** Its weapons: [{ name, count, uses (rounds a volley, each) }]. */
export const weaponsOf = (bay) => String(bay?.name ?? '').split(/,\s*/).filter(Boolean).map(t => { const m = /^(\d+)\s*[×x]\s*(.+)$/.exec(t.trim()), name = (m ? m[2] : t).trim(); return { name, count: m ? num(m[1]) : 1, uses: /^ultra/i.test(name) ? 2 : /rotary|\brac\b/i.test(name) ? 6 : 1 }; });
/** A weapon and its ammunition are not always called the same. */
const plain = (name) => String(name).toLowerCase().replace(/\s*\(artemis[^)]*\)/, '').replace(/ launcher$/, '').replace(/^(lb \d+-x).*$/, '$1').replace(/^hag/, 'hyper-assault gauss rifle').replace(/^sub-capital cannon \((\w+)\)$/, '$1 scc').replace(/^tele-operated missile \(([\w ]+?)[ -]t\)$/, '$1').replace(/^(?:standard|extended-range|high-explosive) atm\//, 'atm ').replace(/\s*\[[^\]]*\]/, '');
const fits = (load, weapon, only) => only || plain(load.name).startsWith(plain(weapon.name));

/** Capital missiles: what they do, and their own number for a critical hit (Total Warfare p. 239; the sub-capital ones as in MegaMek, 0: none). */
const MISSILES = [[/kraken/i, 10, 8], [/killer\s*whale/i, 4, 10], [/white\s*shark/i, 3, 9], [/barracuda/i, 2, 11], [/piranha/i, 3, 0], [/swordfish/i, 4, 11], [/stingray/i, 3.5, 12], [/manta\s*ray/i, 5, 10]];
const missile = (name) => MISSILES.find(([re]) => re.test(name)) ?? null;
/** A missile flown by remote control (tw-missiles.mjs). */
export const isTele = (bay) => /tele-?operated|\b(kraken|white shark|killer whale|barracuda)[ -]?t\b/i.test(bay?.name ?? '') && !!missile(bay?.name ?? '');
/** What a capital missile is: [name, damage (capital), its critical roll]. */
export function capitalMissile(name) { const m = missile(name); return m ? [{ 10: 'Kraken', 4: 'Killer Whale', 3: 'White Shark', 2: 'Barracuda' }[m[1]] ?? 'Missile', m[1], m[2]] : null; }
export const isCapitalMissile = (bay) => !!bay?.capital && /ar10/i.test(bay.name) || !!missile(bay?.name ?? '');
/** The missiles an AR10 bay fires: the heaviest it still has. */
const ar10Load = (bay) => loadsOf(bay.ammo).filter(l => l.n > 0 && missile(l.name)).sort((a, b) => missile(b.name)[1] - missile(a.name)[1])[0] ?? null;

/** A volley as it could be fired now: { share (of its weapons that have rounds), volleys (left; Infinity: needs none), ammo (its rounds afterwards) }. */
export function volleyOf(bay) {
  const weapons = weaponsOf(bay), loads = loadsOf(bay.ammo), total = weapons.reduce((t, w) => t + w.count, 0) || 1;
  if (!loads.length && !bay.ammoMax) return { share: 1, volleys: Infinity, ammo: bay.ammo ?? '' };
  const only = weapons.length === 1, ar10 = /ar10/i.test(bay.name) ? ar10Load(bay) : null;
  let ready = 0, volleys = 0;
  const after = loads.map(l => ({ ...l }));
  for (const w of weapons) {
    const mine = after.filter(l => ar10 ? l.name === ar10.name : fits(l, w, only));
    // One that isn't in the list needs no ammunition (or it was typed in some other way).
    if (!mine.length && loads.length) { ready += w.count; volleys = Math.max(volleys, 1); continue; }
    const have = mine.reduce((t, l) => t + l.n, 0), can = Math.min(w.count, Math.floor(have / w.uses));
    ready += can; volleys = Math.max(volleys, Math.ceil(have / (w.uses * w.count)));
    for (let left = can * w.uses, i = 0; left > 0 && i < mine.length; i++) { const take = Math.min(left, mine[i].n); mine[i].n -= take; left -= take; }
  }
  return { share: ready / total, volleys: ready ? volleys : 0, ammo: loadText(after) };
}

const COLUMNS = { short: 'short', medium: 'medium', long: 'long', extreme: 'ext' }, BRACKETS = Object.keys(COLUMNS);
/** "15" or "2–4" (an AR10's, by missile): the most of it. */
const value = (text) => Math.max(0, ...(String(text ?? '').match(/\d+(?:\.\d+)?/g) ?? [0]).map(Number));
/** Its Attack Value at a range bracket, as printed. */
export const attackValue = (bay, bracket) => value(bay?.[COLUMNS[bracket]]);
/** The longest bracket it reaches, or ''. */
export const reachOf = (bay) => [...BRACKETS].reverse().find(b => attackValue(bay, b) > 0) ?? '';
/** Anti-missile systems, screens: nothing to shoot at a ship with. */
export const isDefensive = (bay) => isAMS(bay) || isScreen(bay) || !reachOf(bay);
const everyWeapon = (bay, re) => { const l = weaponsOf(bay); return l.length > 0 && l.every(w => re.test(w.name)); };
export const isAMS = (bay) => everyWeapon(bay, /anti-?\s?missile|\bAMS\b/i);
export const isScreen = (bay) => everyWeapon(bay, /screen launcher/i);
/** Light enough to shoot at missiles instead of ships. */
export const canDefend = (bay) => !isAMS(bay) && everyWeapon(bay, /machine gun|flamer|small.*laser|micro.*laser|anti-?\s?missile|\bAMS\b/i);
const MISSILE = /\b(LRM|SRM|MRM|MML|ATM|NLRM|ELRM|iATM)\b|streak|rocket|thunderbolt|arrow|missile/i;
/** Does it fire missiles that point defense can stop? */
export const firesMissiles = (bay) => isCapitalMissile(bay) || (!isDefensive(bay) && everyWeapon(bay, MISSILE));
const CLUSTER = /\b(LRM|SRM|MRM|MML|ATM|NLRM|ELRM|HAG)\b|streak|rocket|rotary|\bLB \d+-?X/i;

/**
 * What a volley does at a bracket: { damage (standard scale), groups (each with a hit location of its own), capital, missile: { tn (its own
 * critical roll) } | null, kind }.
 */
export function volleyDamage(bay, bracket) {
  const v = volleyOf(bay), weapons = weaponsOf(bay), scale = bay.capital ? 10 : 1, load = /ar10/i.test(bay.name) ? ar10Load(bay) : null, m = load ? missile(load.name) : isCapitalMissile(bay) ? missile(bay.name) : null;
  const full = load ? m[1] * weapons.reduce((t, w) => t + w.count, 0) : attackValue(bay, bracket), damage = Math.round(full * v.share * scale);
  const all = (re) => weapons.length > 0 && weapons.every(w => re.test(w.name));
  let groups = [damage];
  if (!bay.capital && all(CLUSTER)) groups = [...Array(Math.floor(damage / 5)).fill(5), ...(damage % 5 ? [damage % 5] : [])];
  else if (!bay.capital && all(/^ultra/i) && damage > 1) groups = [Math.ceil(damage / 2), Math.floor(damage / 2)];
  return { damage, groups: damage ? groups : [], capital: !!bay.capital, missile: m ? { tn: m[2], name: load?.name ?? bay.name } : null };
}
/** Bays as the shared attack rules see a weapon: its longest bracket, scale and what kind it is. */
export const asWeapon = (bay) => ({ id: bay.id, name: bay.name, location: bay.arc, capital: !!bay.capital, aeroRange: reachOf(bay) || 'short', capitalMissile: isCapitalMissile(bay), subCapital: !!bay.capital && /sub-capital|\bSC[CL]\b/i.test(bay.name), barracuda: /barracuda/i.test(bay.name) && !/tele|-T\b/i.test(bay.name) });

/** Why a bay can't fire at all now, or ''. */
export function bayBlock(actor, bay) {
  if (bay.destroyed) return 'destroyed';
  if (isDefensive(bay)) return 'defensive';
  if (bay.pd && canDefend(bay)) return 'set to point defense';
  if (shipTurn(actor).fired.has(bay.id)) return 'has fired this turn';
  return volleyOf(bay).volleys > 0 ? '' : 'out of ammunition';
}

/* ---------------- Damage to bays ---------------- */

/** The arcs behind an armor facing. */
const BEHIND = { nose: /^nose$/, aft: /^aft$/, left: /^(left|lw)/, right: /^(right|rw)/, aftLeft: /^(left|lw)Rear$/, aftRight: /^(right|rw)Rear$/ };
/** On a big ship the front and the aft sides have their own, and the broadsides are hit separately (`left` / `right` + 'Broadside'). */
const BEHIND_BIG = { ...BEHIND, left: /^(left|lw)Front$/, right: /^(right|rw)Front$/, leftBroadside: /^leftBroadside$/, rightBroadside: /^rightBroadside$/ };
export const baysBehind = (weapons, facing, big = false) => (weapons ?? []).filter(w => ((big ? BEHIND_BIG : BEHIND)[facing] ?? /$^/).test(w.arc ?? ''));
export const bayStrength = (bay) => Math.max(...BRACKETS.map(b => attackValue(bay, b))) * (bay.capital ? 10 : 1);
export const arcLabel = (actor, key) => shipArcs(actor?.system?.shipType).find(a => a.key === key)?.label ?? key ?? '';

/* ---------------- Point defense ---------------- */

/**
 * What a ship has against missiles from `angle` (from dead ahead; '' anywhere): { points (standard scale), bays: [{ id, ams, points, heat }] }.
 * Anti-missile systems do 3 each, against every attack; the others half their Attack Value (`capital`: all of it, and only bays of two or more), once a
 * turn. Only as far as the heat sinks go.
 */
export function pointDefense(ship, angle, { capital = false } = {}) {
  const out = { points: 0, bays: [] };
  if (!isShip(ship) || crewOut(ship) || ship.system.conditions?.shutdown) return out;
  const turn = shipTurn(ship);
  let room = shipSinks(ship) - turn.heat;
  for (const bay of ship.system.weapons ?? []) {
    const ams = isAMS(bay);
    if (bay.destroyed || (!ams && (!bay.pd || !canDefend(bay) || turn.pd.includes(bay.id) || turn.fired.has(bay.id)))) continue;
    const { arc } = weaponArc(ship, bay), count = weaponsOf(bay).reduce((t, w) => t + w.count, 0), av = attackValue(bay, 'short'), heat = num(bay.heat);
    if ((angle !== '' && angle != null && !inArc(arc, num(angle))) || volleyOf(bay).volleys <= 0 || heat > room || (capital && count < 2)) continue;
    const points = ams ? 3 * count : capital ? av : Math.ceil(av / 2);
    if (!points) continue;
    room -= heat; out.points += points; out.bays.push({ id: bay.id, name: bay.name, ams, points, heat });
  }
  return out;
}
/** The update for having used it: heat, and a round for each firing of a bay. */
export function pointDefenseUpdate(ship, pd) {
  if (!pd.bays.length) return null;
  const turn = shipTurn(ship), weapons = structuredClone(ship.system.weapons ?? []);
  let spent = false;
  for (const b of pd.bays) { const w = weapons.find(x => x.id === b.id), l = loadsOf(w.ammo); if (l.length) { w.ammoMax ??= w.ammo; const i = l.findIndex(x => x.n > 0); if (i >= 0) l[i].n--; w.ammo = loadText(l); spent = true; } }
  return { ...(spent ? { 'system.weapons': weapons } : {}), ...(turn.key ? { 'flags.mech-foundry.shipTurn': { key: turn.key, heat: turn.heat + pd.bays.reduce((t, b) => t + b.heat, 0), fired: [...turn.fired], pd: [...turn.pd, ...pd.bays.filter(b => !b.ams).map(b => b.id)] } } : {}) };
}
