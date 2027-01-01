/**
 * The rest of a base's work (Campaign Operations pp. 191-199, 210, 214-216): weekly
 * maintenance, stripping wrecks for parts, and medical care. Numbers and dice; the window
 * is apps/workshop.mjs, the writes shared-writes.mjs `upkeep`.
 *
 * - Maintenance: a check for each unit a week in the field, every four in garrison. It changes the unit's quality and can wear
 *   something out (the Damage Status Tables). Conventional infantry sees to itself.
 * - Salvage: what still works in a wreck goes into the spare parts by its weight, ammunition and half the fuel into their own stores.
 * - Medical: a team looks after 25 people a day, one roll and one hit each. Without care 15 days heal it all. Of those lost
 *   in infantry and battle armor a 7+ finds one wounded rather than dead. Linked characters heal by A Time of War instead.
 */
import { rolled } from "./dice.mjs";
import { supportAt } from "./support-gear.mjs";
import { itemOf } from "./tw-components.mjs";
import { fuelType, isAero } from "./tw-aero.mjs";
import { armorTons } from "./armor-types.mjs";
import { departmentType, unitsAt } from "./locations.mjs";
import { veterancy } from "./mtoe.mjs";
import { roundName } from "./tw-supplies.mjs";
import { ammoPools } from "./tw-weapons.mjs";
import { baTroopers, squadSize } from "./tw-infantry.mjs";
import { mechWeaponLocation } from "./tw-mech-locations.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { coverOf, peopleOf, troopActors, unitOf } from "./ranks.mjs";
import { worseQuality, QUALITY, RANKS, equip, hopeless, beyond, placeState, recordOf, siteMods, storeRecord, techOf, way, weaponTons } from "./tw-workshop.mjs";

const num = (v) => Number(v) || 0;
const clone = (v) => foundry.utils.deepClone(v);
const hundredth = (v) => Math.max(0.01, Math.ceil(v * 100 - 1e-6) / 100);
const words = (key) => key.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
const TECH = { A: -4, B: -2, C: 0, D: 1, E: 2, F: 3 };

/** Dice that remember their rolls. */
export function dicer(rolls = []) {
  const throwDice = async (n, faces) => { const r = await rolled(`${n}d${faces}`); rolls.push(r); return { total: r.total, dice: r.dice?.[0]?.results?.map(x => x.result) ?? [] }; };
  return { d2: () => throwDice(2, 6), d6: async () => (await throwDice(1, 6)).total, pick: async (list) => list.length > 1 ? list[Math.min(list.length, (await throwDice(1, list.length)).total) - 1] : list[0] };
}

/* ---------------- Maintenance ---------------- */

/** Minutes of maintenance (p. 192). 0: it needs none. */
export function upkeepMinutes(actor) {
  const s = actor.system, t = num(s.tonnage), by = (rows) => rows.find(([max]) => t <= max)[1];
  switch (actor.type) {
    case 'mech': return by([[15, 30], [35, 45], [55, 60], [75, 75], [Infinity, 90]]);
    case 'protomech': return 20;
    case 'battle_armor': return 10 * squadSize(actor);
    case 'ground_vehicle': return by([[39, 30], [59, 50], [79, 75], [100, 90], [Infinity, 120]]);
    case 'aerospace_fighter': return by([[45, 45], [70, 60], [Infinity, 75]]);
    case 'small_craft': return 90;
    case 'naval_ship': return /dropship/.test(s.shipType) ? 180 : s.shipType === 'warship' ? 1440 : s.shipType === 'station' ? 1140 : 360;
    default: return 0;
  }
}
/** A unit's technology: its most advanced part. */
export function unitTech(actor) {
  const s = actor.system;
  if (/clan/i.test(s.techBase ?? '')) return 'F';
  const names = [s.engineType, s.armorType, s.structureType, s.heatSinks?.type === 'double' ? 'double' : '', ...(s.weapons ?? []).map(w => w.name)];
  return actor.type === 'battle_armor' || names.some(n => techOf(n, false) === 'E') ? 'E' : 'D';
}
export const upkeepEvery = (location) => placeState(location).garrison ? 28 : 7;
/** Days until a unit's next maintenance (0 or less: due). */
export const upkeepDue = (actor, location) => { const last = recordOf(actor).kept, now = placeState(location).cycle; return last === null ? 0 : last + upkeepEvery(location) - now; };
/** The modifiers of a Maintenance Check. Without a team (null) it is made on 10 (p. 191). */
export function upkeepMods(actor, team, o) {
  const tech = unitTech(actor), quality = recordOf(actor).quality;
  return [team ? { key: 'skill', label: `${RANKS[team.rank].label} team`, value: RANKS[team.rank].tn } : { key: 'skill', label: 'Unattended', value: 10 }, { label: `Technology ${tech}`, value: TECH[tech] }, { label: `Quality ${quality}`, value: QUALITY.find(q => q.key === quality).mod }, ...siteMods(team ?? { short: 0 }, o)].filter(m => m.value || m.key === 'skill');
}

// Maintenance Check Table (p. 194): by quality, rolls on the damage table for a failure by 1-7+, from which failure on it gets worse, and what a success by 4, 5, 6+ makes it.
const FAIL = { A: [0, 1, 1, 2, 3, 3, 4], B: [0, 0, 1, 1, 1, 1, 2], C: [0, 0, 0, 1, 1, 1, 2], D: [0, 0, 0, 0, 1, 1, 1], E: [0, 0, 0, 0, 0, 1, 1], F: [0, 0, 0, 0, 0, 0, 1] };
const WORSE = { A: 99, B: 6, C: 5, D: 4, E: 3, F: 3 }, BETTER = { A: ['B', 'C', 'D'], B: ['C', 'D', 'E'], C: ['C', 'D', 'E'], D: ['D', 'E', 'E'], E: ['E', 'E', 'F'], F: ['F', 'F', 'F'] };
/** What a Maintenance Check that beat (or missed, below 0) its number by `margin` does: { quality, damage: rolls on the damage table }. */
export function upkeepResult(quality, margin) {
  if (margin >= 0) return { quality: margin < 4 ? quality : BETTER[quality][Math.min(6, margin) - 4], damage: 0 };
  const by = Math.min(7, -margin);
  return { quality: by >= WORSE[quality] ? String.fromCharCode(quality.charCodeAt(0) - 1) : quality, damage: FAIL[quality][by - 1] };
}

/** Roll on the Damage Status Table for a unit, on a copy of its data. Adds to `faults`; returns what happened. */
export async function wearOut(type, system, faults, roll, again = true) {
  const out = [], { d6, pick } = roll, tell = (t) => out.push(t);
  const keysOf = (o, ok = () => true) => Object.keys(o ?? {}).filter(k => num(o[k]?.max) > 0 && ok(k));
  const fault = (label, effect, ways, more = {}) => { faults.push({ key: `worn:${foundry.utils.randomID()}`, label, effect, kind: '', weaponId: '', rank: -1, ways, tech: 'C', tons: 0.5, ...more }); tell(`${label}: ${effect}`); };
  const armor = async (times = 1) => { for (let i = 0; i < times; i++) { const loc = await pick(keysOf(system.armor)), n = await d6(); if (!loc) return; const took = Math.min(n, num(system.armor[loc].value)); system.armor[loc].value = num(system.armor[loc].value) - took; tell(`${took} armor lost, ${words(loc)}`); } };
  const gun = async (what) => { const w = await pick((system.weapons ?? []).filter(x => !x.destroyed)); return w ? what(w) : armor(); };
  const kill = (w) => { w.destroyed = true; tell(`${w.name} destroyed`); }, balky = (w) => fault(w.name, 'fails to fire on a 9+ (2D6, before the to-hit roll)', { repair: equip(1), replace: way(0, 120) }, { weaponId: w.id });
  const crit = (key, max, label) => { system.crits[key] = typeof system.crits[key] === 'boolean' ? true : Math.min(max, num(system.crits[key]) + 1); tell(`${label} hit`); };
  const d2 = type === 'battle_armor' ? await d6() : (await roll.d2()).total;
  if (type === 'battle_armor') {
    const suits = (system.troopers ?? []).map((t, i) => i).filter(i => num(system.troopers[i].damage) < num(system.cap)), hurt = async (whole) => { const i = await pick(suits); if (i === undefined) return; const n = whole ? 99 : await d6(); system.troopers[i].damage = Math.min(num(system.cap) - 1, num(system.troopers[i].damage) + n); tell(whole ? `suit ${i + 1} ruined` : `suit ${i + 1} worn by ${n}`); };
    if (d2 === 1) { if (again) for (let i = 0; i < 2; i++) out.push(...await wearOut(type, system, faults, roll, false)); else await hurt(); } else { await hurt(d2 === 2 || d2 === 6); if (d2 >= 5) await hurt(d2 === 6); }
    return out;
  }
  if (d2 === 2) { if (!again) return wearOut(type, system, faults, roll, true); for (let i = 0; i < 2; i++) out.push(...await wearOut(type, system, faults, roll, false)); return out; }
  if (d2 === 7) { await armor(); return out; }
  if (type === 'mech') {
    const all = Object.entries(system.critSlots ?? {}).flatMap(([loc, l]) => l.map((x) => ({ loc, x }))).filter(({ loc, x }) => x && !x.hit && x.type !== 'empty' && x.type !== 'cockpit' && num(system.structure?.[loc]?.value) > 0);
    const hit = async (list, label) => {
      const it = await pick(list);
      if (!it) return armor();
      it.x.hit = true;
      if (['engine', 'gyro', 'sensors', 'lifeSupport'].includes(it.x.type)) system.systemHits[it.x.type] = num(system.systemHits[it.x.type]) + 1;
      if (it.x.type === 'heatSink') system.heatSinks.count = Math.max(0, num(system.heatSinks.count) - 1);
      const w = it.x.weaponId && system.weapons.find(y => y.id === it.x.weaponId);
      if (w && it.x.type === 'weapon') w.destroyed = true;
      tell(`critical hit: ${label ?? it.x.name}`);
    }, of = (t) => all.filter(a => a.x.type === t);
    if (d2 === 3) await hit(of('jumpJet')); else if (d2 === 4) await hit(of('engine'), 'engine'); else if (d2 === 5) await hit(all); else if (d2 === 11) await hit(of('gyro'), 'gyro'); else if (d2 === 12) await hit(of('sensors'), 'sensors');
    else if (d2 === 6) await gun((w) => fault(w.name, '2 heat more a shot', { repair: equip(1), replace: way(0, 120) }, { weaponId: w.id }));
    else if (d2 === 8) {
      // Those in the engine first.
      const slots = of('heatSink'), n = Math.min(await d6(), num(system.heatSinks?.count)), inside = Math.min(n, Math.max(0, num(system.heatSinks?.count) - new Set(slots.map(a => a.x.name)).size));
      if (inside) { system.heatSinks.count -= inside; fault('Heat sinks in the engine', `${inside} out of order`, { repair: way(-1, 120), replace: way(-2, 90) }, { sinks: inside, tons: inside }); }
      for (let i = inside; i < n; i++) await hit(slots.filter(a => !a.x.hit));
    } else if (d2 === 9) await gun(balky); else await armor(2);
    return out;
  }
  if (type === 'protomech') {
    const c = async (loc) => { const at = loc ?? await pick(keysOf(system.structure)); if (at) { system.crits[at] = Math.min(3, num(system.crits[at]) + 1); tell(`critical hit, ${words(at)}`); } };
    if (d2 === 3) fault('Jump jets', 'Jumping MP 1 lower', { repair: way(0, 100), replace: way(0, 120) }); else if (d2 === 4 || d2 === 8) fault('Legs', 'Walking MP 1 lower', { repair: way(0, 100), replace: way(0, 120) }); else if (d2 === 6) await gun(kill); else if (d2 === 9) await gun(balky); else if (d2 === 10) await armor(2); else await c(d2 === 12 ? 'head' : null);
    return out;
  }
  if (type === 'ground_vehicle') {
    const slow = (n) => fault('Motive system', `Cruising MP ${n} lower`, { repair: way(-1, 60), replace: way(0, 360) });
    if (d2 === 3) await armor(3); else if (d2 === 4 || d2 === 8) slow(1); else if (d2 === 6) await gun(kill); else if (d2 === 9) await gun(balky); else if (d2 === 10) await armor(2); else if (d2 === 12) crit('sensorHits', 4, 'Sensors');
    else if (d2 === 11) { if (num(system.armor?.turret?.max)) { system.crits.turretLocked = true; tell('turret jammed'); } else slow(2); }
    else { const k = await pick(['sensorHits', 'engineHit', 'stabFront', 'weapon']); if (k === 'weapon') await gun(kill); else crit(k, 4, words(k.replace('Hits', 's').replace('Hit', ''))); }
    return out;
  }
  // Aerospace; large craft keep no record of system hits: there it is their armor.
  const c = system.crits, sys = async (k, max, label) => c ? crit(k, max, label) : armor();
  if (d2 === 3) await sys('avionics', 3, 'Avionics'); else if (d2 === 4) await sys('engine', 3, 'Engine'); else if (d2 === 6) await gun(kill); else if (d2 === 9) await gun(balky); else if (d2 === 11) await sys('fcs', 3, 'Fire control'); else if (d2 === 12) await sys('sensors', 3, 'Sensors');
  else if (d2 === 8) { const n = Math.min(await d6(), num(system.heatSinks?.count)); if (n) { system.heatSinks.count -= n; fault('Heat sinks', `${n} out of order`, { repair: way(-1, 90), replace: way(-2, 20) }, { sinks: n, tons: n }); } else await armor(); }
  else { const k = await pick(['avionics', 'fcs', 'sensors', 'engine', 'landingGear', 'lifeSupport', 'weapon']); if (k === 'weapon') await gun(kill); else await sys(k, 3, words(k)); }
  return out;
}

/** The parts of a unit's data that wear and repairs change. */
const changed = (before, after) => Object.fromEntries(['armor', 'structure', 'crits', 'critSlots', 'systemHits', 'heatSinks', 'weapons', 'troopers'].filter(k => after[k] !== undefined && JSON.stringify(after[k]) !== JSON.stringify(before[k])).map(k => [`system.${k}`, after[k]]));

/** A Maintenance Check: { data (the unit's update), minutes, result, notes }. */
export async function maintain(actor, team, o, cycle, rolls = []) {
  const roll = dicer(rolls), record = recordOf(actor), mods = upkeepMods(actor, team, o), tn = mods.reduce((t, m) => t + m.value, 0), r = await roll.d2(), res = upkeepResult(record.quality, r.total - tn), notes = [];
  const system = clone(actor.system);
  if (actor.type === 'battle_armor') { const t = baTroopers(actor); system.cap = t[0]?.capacity ?? 1; system.troopers = t.map(x => ({ damage: x.damage })); }
  for (let i = 0; i < res.damage; i++) notes.push(...(await wearOut(actor.type, system, record.faults, roll)).map(t => `${actor.name}: ${t}.`));
  if (res.quality !== record.quality) notes.unshift(`${actor.name}: quality ${record.quality} → ${res.quality}.`);
  record.quality = res.quality;
  record.kept = cycle;
  return { data: { ...changed(actor.system, system), 'flags.mech-foundry.workshop': storeRecord(record) }, minutes: team ? upkeepMinutes(actor) : 0, result: { label: `${actor.name}: maintenance`, mods, tn, total: r.total, dice: r.dice, success: r.total >= tn }, notes };
}

/* ---------------- Salvage ---------------- */

const LIMB = { la: 0.1, ra: 0.1, ll: 0.1, rl: 0.1, lt: 0.15, rt: 0.15, head: 0.05 };
const NAMES = { head: 'Head', lt: 'Left Torso', rt: 'Right Torso', la: 'Left Arm', ra: 'Right Arm', ll: 'Left Leg', rl: 'Right Leg' };
/** Is the machine itself lost? One whose crew is dead isn't: it waits for another. */
export const wrecked = (a) => !!beyond(a) || (a.type === 'mech' ? unitDestroyed({ type: a.type, system: { ...a.system, pilot: {} } }) : a.type === 'protomech' && unitDestroyed(a));
/** Minutes to get a wreck off the field (p. 214). */
export const recovery = (actor) => ({ mech: 60, protomech: 20, battle_armor: 10, aerospace_fighter: 60, small_craft: 120, naval_ship: 180 })[actor.type] ?? (num(actor.system.tonnage) <= 39 ? 20 : num(actor.system.tonnage) <= 59 ? 40 : num(actor.system.tonnage) <= 79 ? 60 : 80);

/**
 * What still works in a wreck: [{ key, name, way, units, count, tech, tons (for each roll), ammo: { name, tons }, fuel: { kind, tons }, auto, take(system) }].
 * `take` marks it gone. What is destroyed can't be salvaged, nor a 'Mech's center torso or a vehicle's hull.
 */
export function salvageOf(actor) {
  const s = actor.system, clan = /clan/i.test(s.techBase ?? ''), out = [], tons = num(s.tonnage), aero = isAero(actor);
  const add = (key, name, w, t, take, o = {}) => out.push({ key, name, way: w, units: 1, count: 1, tech: techOf(name, clan), tons: hundredth(t), take, ...o });
  const all = Object.values(s.armor ?? {}).reduce((t, a) => t + num(a?.max), 0), weight = all ? num(armorTons(actor.type, s)) || all / 16 : 0;
  const alive = (loc) => actor.type !== 'mech' || num(s.structure?.[String(loc).replace('Rear', '')]?.value) > 0;
  const slots = Object.values(s.critSlots ?? {}).flat();
  for (const w of s.weapons ?? []) {
    if (w.destroyed || (actor.type === 'mech' && mechWeaponLocation(w) && !alive(mechWeaponLocation(w)))) continue;
    const mark = (d, f) => { const x = d.weapons.find(y => y.id === w.id); if (x) f(x); };
    if (String(w.ammoType ?? '').trim() && num(w.shotsPerTon)) for (const p of ammoPools(w)) if (p.shots) add(`ammo:${w.id}:${p.field}`, `Ammunition, ${roundName(w, p.key)} ×${p.shots}`, way(0, 0), p.shots / num(w.shotsPerTon), (d) => mark(d, x => { x[p.field] = 0; }), { auto: true, ammo: { name: roundName(w, p.key) } });
    if (slots.some(x => x?.hit && x.weaponId === w.id)) continue;
    add(`w:${w.id}`, `${w.name}${w.location ? `, ${w.location}` : ''}`, aero ? way(-1, 180) : actor.type === 'protomech' ? way(0, 200) : equip(1), weaponTons(w.name, clan) || 1, (d) => { mark(d, x => { x.destroyed = true; }); for (const x of Object.values(d.critSlots ?? {}).flat()) if (x?.weaponId === w.id) x.hit = true; });
  }
  for (const [loc, a] of Object.entries(s.armor ?? {})) if (num(a?.value) > 0 && alive(loc)) add(`armor:${loc}`, `Armor, ${actor.type === 'mech' ? `${NAMES[loc.replace('Rear', '')] ?? 'Center Torso'}${/Rear$/.test(loc) ? ' (rear)' : ''}` : words(loc)}`, way(-2, actor.type === 'ground_vehicle' ? 3 : 5), weight / all * num(a.value), (d) => { d.armor[loc].value = 0; }, { units: num(a.value), tech: techOf(s.armorType, clan, 'D') });
  if (aero) {
    const c = s.crits ?? {}, part = (key, name, w, t = 0.5) => { if (!num(c[key])) add(key, name, w, t, (d) => { d.crits[key] = typeof c[key] === 'boolean' ? true : 3; }); };
    part('avionics', 'Avionics', way(0, 480)); part('fcs', 'Fire control', way(1, 120)); part('sensors', 'Sensors', way(-1, 120)); part('landingGear', 'Landing gear', way(3, 120)); part('lifeSupport', 'Life support', way(1, 120)); part('engine', 'Engine', way(1, 300), tons * 0.15);
    const spare = Math.max(0, num(s.heatSinks?.count) - 10);
    if (spare) add('sinks', 'Heat sinks', way(-1, 90), 1, (d) => { d.heatSinks.count -= 1; }, { count: spare, tech: techOf(s.heatSinks?.type, clan, 'D') });
    const fuel = fuelType(s), left = Math.floor(num(s.fuel) / 2);
    if (left) add('fuel', `Fuel, half of what is left (${left} points)`, way(0, 0), left / fuel.perTon, (d) => { d.fuel = 0; }, { auto: true, fuel: { kind: fuel.kind } });
  } else if (actor.type === 'mech') {
    const h = s.systemHits ?? {}, gone = (type) => (d) => { d.systemHits[type] = 3; for (const x of Object.values(d.critSlots).flat()) if (x?.type === type) x.hit = true; };
    if (!num(h.engine)) add('engine', 'Engine', way(-1, 100), tons * 0.15, gone('engine'), { tech: techOf(s.engineType, clan, 'D') });
    if (!num(h.gyro)) add('gyro', 'Gyro', way(1, 120), tons * 0.04, gone('gyro'), { tech: techOf('', clan, 'D') });
    if (!num(h.sensors) && alive('head')) add('sensors', 'Sensors', way(0, 75), 0.5, gone('sensors'));
    if (!num(h.lifeSupport) && alive('head')) add('lifeSupport', 'Life support', way(-1, 60), 0.5, gone('lifeSupport'));
    for (const [loc, list] of Object.entries(s.critSlots ?? {})) {
      if (!alive(loc)) continue;
      list.forEach((x, i) => {
        if (!x || x.hit) return;
        const take = (d) => { d.critSlots[loc][i].hit = true; };
        if (x.type === 'heatSink' && list.findIndex(y => y?.name === x.name) === i) add(`${loc}:${i}`, `${x.name}, ${NAMES[loc] ?? 'Center Torso'}`, way(-1, 120), 1, (d) => { for (const y of d.critSlots[loc]) if (y?.name === x.name) y.hit = true; d.heatSinks.count = Math.max(0, num(d.heatSinks.count) - 1); }, { tech: techOf(s.heatSinks?.type, clan, 'D') });
        else if (x.type === 'jumpJet') add(`${loc}:${i}`, `Jump jet, ${NAMES[loc] ?? 'Center Torso'}`, way(0, 90), tons <= 55 ? 0.5 : tons <= 85 ? 1 : 2, take, { tech: techOf('', clan, 'D') });
      });
      if (LIMB[loc]) add(`loc:${loc}`, `${NAMES[loc]}, with its actuators`, way(-1, 90), tons * 0.1 * LIMB[loc], (d) => { d.structure[loc].value = 0; if (d.armor[loc]) d.armor[loc].value = 0; if (d.armor[`${loc}Rear`]) d.armor[`${loc}Rear`].value = 0; }, { tech: 'D', last: true });
    }
  } else if (actor.type === 'ground_vehicle') {
    if (!num(s.crits?.sensorHits)) add('sensors', 'Sensors', way(0, 65), 0.5, (d) => { d.crits.sensorHits = 4; });
    if (!s.crits?.engineHit) add('engine', 'Engine', way(0, 90), tons * 0.15, (d) => { d.crits.engineHit = true; }, { tech: techOf(s.engineType, clan, 'D') });
  }
  return out.sort((a, b) => num(a.last) - num(b.last));
}
/** `help` { arm: a salvage arm or lift hoist, mech: a 'Mech, base: a mobile field base }. */
export function salvageMods(item, wreck, team, o = {}) {
  const q = recordOf(wreck).quality;
  return [{ key: 'skill', label: `${RANKS[team.rank].label} team`, value: RANKS[team.rank].tn }, { label: 'Taking it out', value: item.way.mod }, { label: `Technology ${item.tech}`, value: TECH[item.tech] }, { label: `Quality ${q}`, value: QUALITY.find(x => x.key === q).mod }, ...siteMods(team, o),
    { label: 'Salvage arm or hoist', value: o.arm ? -1 : 0 }, { label: 'A \'Mech helps', value: o.mech ? -1 : 0 }, { label: 'Mobile field base', value: o.base ? -2 : 0 }].filter(m => m.value || m.key === 'skill');
}
export const salvageMinutes = (item, team) => item.ammo ? Math.ceil(Math.max(1, Math.ceil(item.tons)) * RANKS[team.rank].rearm) : item.way.min * item.units * item.count;
/** Why a team can't try for this part, or ''. */
export const salvageBlock = (item, team, record) => { const t = record.tried.get(`salvage:${item.key}`); return t && t.rank >= team.rank ? t.rank < 3 ? `${RANKS[t.rank].label} technicians have failed at it.` : 'It can\'t be got out whole.' : ''; };

/** What comes out of a wreck as an item of its own; null for what is only spare parts. */
export const salvaged = (actor, it) => it.ammo || it.fuel ? null : itemOf(actor, { key: it.key, weaponId: it.key.startsWith('w:') ? it.key.slice(2) : '', tons: it.tons });

/** Strip a wreck: { data, minutes, parts (tons), items (their data), ammo: [{ name, tons }], fuel: [{ kind, tons }], results, notes, hurt, dead }. */
export async function strip(wreck, keys, team, o, rolls = []) {
  const roll = dicer(rolls), system = clone(wreck.system), record = recordOf(wreck), view = { type: wreck.type, name: wreck.name, system, flags: wreck.flags }, out = { minutes: 0, parts: 0, items: [], ammo: [], fuel: [], results: [], notes: [], hurt: 0, dead: 0 };
  let left = team.left ?? Infinity;
  for (const key of keys) {
    const it = salvageOf(view).find(x => x.key === key);
    if (!it) continue;
    const why = salvageBlock(it, team, record) || (it.auto ? '' : hopeless(salvageMods(it, wreck, team, o).reduce((t, m) => t + m.value, 0)));
    if (why) { out.notes.push(`${it.name}: ${why}`); continue; }
    if (left <= 0) { out.notes.push('No time left today for the rest.'); break; }
    const spent = salvageMinutes(it, team);
    out.minutes += spent; left -= spent;
    if (it.auto) { it.take(system); (it.ammo ? out.ammo : out.fuel).push({ ...(it.ammo ?? it.fuel), tons: Math.floor(it.tons * 100) / 100 }); continue; }
    const mods = salvageMods(it, wreck, team, o), tn = mods.reduce((t, m) => t + m.value, 0);
    for (let i = 0; i < it.count; i++) {
      const r = await roll.d2(), ok = r.total >= tn;
      out.results.push({ label: `${it.name}${it.count > 1 ? ` (${i + 1} of ${it.count})` : ''}`, mods, tn, total: r.total, dice: r.dice, success: ok });
      if (ok) {
        // Something of its own is kept as such, a quality level lower (p. 214); armor is spare parts.
        const item = salvaged(view, it), q = item && worseQuality(record.quality);
        if (item && record.quality === 'A') out.notes.push(`${item.name}: of such poor quality that it falls apart.`);
        else if (item) { item.system.quality = q; out.items.push(item); }
        else out.parts += it.tons;
        it.take(system);
      } else record.tried.set(`salvage:${key}`, { rank: team.rank, cycle: 0, how: 'salvage' });
      if (r.total === 2) {
        // A mishap: 1D6 of the team are hurt, some of them for good.
        const n = Math.min(num(team.size) || 7, await roll.d6()); let dead = 0;
        for (let k = 0; k < n; k++) if ((await roll.d2()).total < 7) dead++;
        out.hurt += n - dead; out.dead += dead;
        out.notes.push(`A mishap: ${n} of the team hurt${dead ? `, ${dead} of them killed` : ''}.`);
      }
    }
  }
  out.parts = Math.round(out.parts * 100) / 100;
  out.data = { ...changed(wreck.system, system), ...(system.fuel !== wreck.system.fuel ? { 'system.fuel': system.fuel } : {}), 'flags.mech-foundry.workshop': storeRecord(record) };
  return out;
}

/* ---------------- Medical care ---------------- */

export const MEDICS = [10, 8, 7, 6], CARE = 25, NATURAL = 15;
const CREW = { mech: 'pilot', protomech: 'pilot', aerospace_fighter: 'crew', small_craft: 'crew' };
/** The medical teams at a location: those of its Medical departments (5 people each), or the one a ship's crew has (more on a WarShip or station), one for each operating theater based there, and as many as entered. */
export function medTeams(location) {
  const { medics, seen } = placeState(location), s = location?.system ?? {}, depts = (s.departments ?? []).filter(d => departmentType(d.type).key === 'medical' && num(d.assignedPrimary) + num(d.assignedOfficers) > 0), out = [];
  const add = (id, name, rank) => out.push({ id, name, rank, left: CARE - num(seen.get(id)) });
  depts.forEach((d, i) => { for (let k = 0; k < Math.max(1, Math.floor((num(d.assignedPrimary) + num(d.assignedOfficers)) / 5)); k++) add(`${d.id || i}-${k + 1}`, `Medical team ${out.length + 1}`, veterancy(d.xp).index); });
  if (!depts.length && location?.type === 'naval_ship') { const crew = Object.values(s.personnel ?? {}).reduce((t, n) => t + num(n), 0), n = s.shipType === 'warship' ? 2 * Math.ceil(crew / 100) : s.shipType === 'station' ? 3 * Math.ceil(crew / 100) : 1; for (let k = 0; k < Math.max(1, n); k++) add(`crew-${k + 1}`, `Ship's medical team ${k + 1}`, 1); }
  for (const m of supportAt(location).mash) for (let k = 0; k < m.n; k++) add(`mash-${m.actor.id}-${k + 1}`, `${m.actor.name}${m.n > 1 ? `, theater ${k + 1}` : ''}`, m.rank);
  for (let k = 0; k < num(medics?.n); k++) add(`own-${k + 1}`, `Medical team ${out.length + 1}`, num(medics.rank));
  return out;
}

/**
 * The wounded at a location: [{ id, name, hits, text, linked (heals by A Time of War) }]. Pilots and crews by their unit's sheet, the
 * people of MTOE units, and the wounded of platoons and squads.
 */
export function patientsAt(location, units) {
  const out = placeState(location).hurt.map(t => ({ id: `b|${location.id}|${t.id}`, name: t.name, of: 'Bay Techs', hits: 1, linked: false }));
  for (const a of units) {
    const s = a.system, crew = s[CREW[a.type]];
    if (crew && num(crew.hits) > 0 && num(crew.hits) < 6) out.push({ id: `a|${a.id}`, name: crew.name || `Pilot of ${a.name}`, of: a.name, hits: num(crew.hits), linked: !!(crew.actorId && game.actors.get(crew.actorId)) });
    if (a.type === 'ground_vehicle' && !s.conditions?.crewKilled) for (const [k, label] of [['driverHit', 'Driver'], ['commanderHit', 'Commander'], ['coPilotHit', 'Co-pilot']]) if (s.crew?.[k]) out.push({ id: `v|${a.id}|${k}`, name: label, of: a.name, hits: 1, linked: false });
    const c = casualties(a);
    // Those with a name are on the MTOE, below.
    const named = (c?.wounded && namesIn(a).filter(p => recordOf(a).lost.who.includes(p.id) && p.status !== 'Healthy').length) || 0;
    for (let i = 0; i < num(c?.wounded) - named; i++) out.push({ id: `t|${a.id}|${i}`, name: 'Trooper', of: a.name, hits: 1, linked: false });
  }
  for (const { company, box } of unitsAt(location)) for (const p of box.personnel ?? []) if (p.status === 'Wounded' && !p.vehicleId) out.push({ id: `p|${company.id}|${box.id}|${p.id}`, name: p.name, of: box.name, hits: Math.max(1, num(p.hits)), linked: false });
  return out;
}
/** The people a platoon or squad stands for on the MTOE (ranks.mjs). */
const namesIn = (actor) => { const at = unitOf(actor); return at ? peopleOf(at.company.system.mtoe, at.box) : []; };
/**
 * Whose names go with `found` wounded and `dead` of a platoon or squad: { company, wounded: [person ids], dead: [person ids], who (all the wounded), named (all the dead) }, or
 * null when its MTOE unit names nobody. Those the GM already marked there come first.
 */
export function nameLosses(actor, found, dead) {
  const at = unitOf(actor), people = namesIn(actor);
  if (!people.length || !(found + dead)) return null;
  const { box, company } = at, mates = troopActors(box), taken = new Set(mates.flatMap(a => recordOf(a).lost.who)), free = people.filter(p => !p.vehicleId && !taken.has(p.id));
  // `named`: the killed who are already accounted for.
  const told = new Set(mates.flatMap(a => recordOf(a).lost.named)), marked = people.filter(p => p.status === 'KIA' && !told.has(p.id)).map(p => p.id).slice(0, dead);
  const mix = free.filter(p => p.status === 'Healthy').map(p => [Math.random(), p.id]).sort((a, b) => a[0] - b[0]).map(x => x[1]), hurt = free.filter(p => p.status === 'Wounded').map(p => p.id).slice(0, found);
  const wounded = mix.splice(0, found - hurt.length);
  const lost = mix.splice(0, dead - marked.length);
  return { company, wounded, dead: lost, who: [...hurt, ...wounded], named: [...marked, ...lost] };
}
/** `n` more troopers up: in battle armor, in a suit without armor left. */
function backUp(a, n) {
  if (a.type === 'infantry') return { 'system.troopers.value': Math.min(num(a.system.troopers.max), num(a.system.troopers.value) + n) };
  let k = n;
  return { 'system.troopers': baTroopers(a).map(t => ({ damage: !t.alive && k-- > 0 ? t.capacity - 1 : t.damage })) };
}
/** Whether a vehicle's crew may turn out to be wounded rather than dead (the setting is on at first; the book has it for infantry, battle armor and teams only). */
export const crewsSurvive = () => { try { return !!game.settings.get("mech-foundry", "vehicleCrewsSurvive"); } catch { return false; } };
/** Those a platoon or squad lost: { lost, wounded, dead, open (not looked for yet) }, or null for other units. */
export function casualties(actor) {
  if (!['infantry', 'battle_armor'].includes(actor?.type) && !(actor?.type === 'ground_vehicle' && actor.system.conditions?.crewKilled && crewsSurvive())) return null;
  const c = recordOf(actor).lost;
  if (actor.type === 'ground_vehicle') return { lost: 1, wounded: 0, dead: num(c.dead), open: c.dead ? 0 : 1 };
  const lost = actor.type === 'infantry' ? Math.max(0, num(actor.system.troopers?.max) - num(actor.system.troopers?.value)) : baTroopers(actor).filter(t => !t.alive).length, wounded = Math.min(lost, num(c.wounded)), dead = Math.min(lost - wounded, num(c.dead));
  return { lost, wounded, dead, open: lost - wounded - dead };
}
/** Look for the wounded among a unit's lost (p. 198): { data, found, dead, aided }. A 7+ each, 5+ in Clan battle armor; 1 easier for the people paramedics still have time for (`aid` { left }). */
export async function searchField(actor, rolls = [], aid = { left: 0 }) {
  let aided = 0;
  const helped = () => { if (!(aid.left > 0)) return 0; aid.left--; aided++; return 1; }, roll = dicer(rolls), c = casualties(actor), record = recordOf(actor), tn = actor.type === 'battle_armor' && /clan/i.test(actor.system.techBase ?? '') && !/pal|exo/i.test(actor.system.weightClass ?? '') ? 5 : 7;
  if (actor.type === 'ground_vehicle') {
    // One person on the MTOE stands for the crew: 7+ alive, 10+ without a scratch (ours).
    if (!c?.open) return { data: {}, found: 0, dead: 0, tn };
    const need = tn - helped(), { total } = await roll.d2(), crew = actor.system.crew ?? {}, hurt = total < 10, who = crew.name || 'The crew';
    record.lost = { ...record.lost, dead: total < need ? 1 : 0 };
    const hits = !hurt ? { driverHit: false, commanderHit: false, coPilotHit: false } : crew.driverHit || crew.commanderHit || crew.coPilotHit ? {} : { commanderHit: true };
    return { data: { 'flags.mech-foundry.workshop': storeRecord(record), ...(total >= need ? { 'system.conditions.crewKilled': false, ...Object.fromEntries(Object.entries(hits).map(([k, v]) => [`system.crew.${k}`, v])) } : {}) }, found: total >= need ? 1 : 0, dead: total < need ? 1 : 0, tn, told: `${who} ${total < need ? 'is dead' : hurt ? 'is wounded' : 'is uninjured'} (rolled ${total}: ${need}+ alive${aided ? ' with paramedics' : ''}, 10+ uninjured).` };
  }
  let found = 0;
  for (let i = 0; i < num(c?.open); i++) if ((await roll.d2()).total >= tn - helped()) found++;
  const dead = num(c?.open) - found;
  const names = nameLosses(actor, found, dead);
  record.lost = { wounded: num(c?.wounded) + found, dead: num(c?.dead) + dead, who: [...record.lost.who, ...(names?.who ?? [])], named: [...record.lost.named, ...(names?.named ?? [])] };
  return { data: { 'flags.mech-foundry.workshop': storeRecord(record) }, found, dead, tn, names, aided };
}
export const careMods = (team, o) => [{ key: 'skill', label: `${RANKS[team.rank].label} doctor`, value: MEDICS[team.rank] }, ...siteMods({ short: 0 }, { ...o, clan: false })].filter(m => m.value || m.key === 'skill');

/** Heal `n` hits of patients (Map id → hits): writes to gather, { updates: Map(actor → data), roster: Map(company id → [{ box, person, hits }]), techs: Map(location → [ids of its technicians]) }. */
export function healing(healed) {
  const updates = new Map(), roster = new Map(), put = (a, d) => updates.set(a, { ...(updates.get(a) ?? {}), ...d }), back = new Map(), gone = new Map(), techs = new Map();
  for (const [id, n] of healed) {
    const [kind, uid, x, y] = id.split('|'), a = game.actors.get(uid);
    if (!a) continue;
    if (kind === 'a') { const path = CREW[a.type], hits = Math.max(0, num(a.system[path].hits) - n); put(a, { [`system.${path}.hits`]: hits, ...(hits ? {} : { [`system.${path}.unconscious`]: false }) }); }
    else if (kind === 'v') put(a, { [`system.crew.${x}`]: false });
    else if (kind === 'b') techs.set(a, [...(techs.get(a) ?? []), x]);
    else if (kind === 't') back.set(a, num(back.get(a)) + 1);
    else if (kind === 'p') {
      // A named trooper who is well again is back in the ranks.
      const box = a.system.mtoe?.find(b => b.id === x), p = box?.personnel?.find(q => q.id === y), unit = p && (num(p.hits) || 1) <= n && troopActors(coverOf(a.system.mtoe, box)).find(u => recordOf(u).lost.who.includes(y));
      if (unit) { back.set(unit, num(back.get(unit)) + 1); gone.set(unit, [...(gone.get(unit) ?? []), y]); }
      roster.set(uid, [...(roster.get(uid) ?? []), { box: x, person: y, n }]);
    }
  }
  for (const [a, n] of back) {
    const record = recordOf(a);
    record.lost.wounded = Math.max(0, num(record.lost.wounded) - n);
    record.lost.who = record.lost.who.filter(id => !gone.get(a)?.includes(id));
    put(a, { 'flags.mech-foundry.workshop': storeRecord(record) });
    put(a, backUp(a, n));
  }
  return { updates, roster, techs };
}
