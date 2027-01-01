/**
 * Repairs by the book (Campaign Operations pp. 189-210): what is damaged, who puts it
 * right, with which parts, in what time, on which roll. The numbers and the work itself;
 * the window is apps/workshop.mjs, the writes shared-writes.mjs `work`.
 *
 * - A Technical Team is 7 Bay Techs of the ship or installation: Green 8+, Regular 6+, Veteran 5+,
 *   Elite 3+ (the table of the third printing; its examples still have 7, 6, 5). A repair cycle is a day of 8 hours.
 * - Each job: the skill, the job's own modifier, the unit's quality, the item's technology, the place, extra time.
 *   Repairing needs no parts; replacing takes them from the spare parts in store, or an Availability Check a day.
 * - A weapon or piece of equipment knocked out can be repaired on a 10+ (Diagnosis), else it has to be replaced. Failed by a
 *   little, some jobs leave a fault. Nobody of the same or less experience can try a failed repair again.
 *
 * - Rushed work takes half, a quarter or an eighth of the time at 1, 2 or 3 grades less; its rolls come when the unit's next battle begins.
 *   Overtime: 4 hours more a day, at +3. A ship is repaired by its own crew.
 *
 * House numbers, where the book leaves it to the record sheet: tons of parts of what weighs nothing of its own (`TONS`), the
 * technology of an item by its name (`techOf`), one structure for all of a vehicle.
 *
 * On the unit: flag `workshop` { quality, diag: [[key, 'repair' | 'replace']], tried: [[key, { rank, cycle, how }]], sought: [[key, cycle]],
 * rushed: [key], pending: rolls of rushed work with what to undo, kept (day of the last maintenance), lost: { wounded, dead, who, named: [ids of the wounded, the dead who are named in the MTOE] },
 * faults: [{ key, label, effect, kind, weaponId, rank (who did it), ways, tech, tons, rig (jury-rigged: what to undo when it gives out) }] }. On the place: flag `workshop` { cycle, used: [[team, minutes]], place, rank, yard,
 * overtime: [team], garrison, medics: { n, rank }, seen: [[medical team, patients]], treated: [patient], sick: [[patient, { since, hits }]], wrecks: [uuid],
 * hurt: technicians who can't work [{ id, name, dept: a department or 'free' }], queue: orders (tw-clock.mjs),
 * auto: maintenance is ordered by itself when due, skip: [patients the doctors leave alone] }.
 */
import { rolled } from "./dice.mjs";
import { supportAt } from "./support-gear.mjs";
import { spiritAt } from "./spirit.mjs";
import { WEAPON_ROWS } from "../data/tw-equipment.mjs";
import { armorTons } from "./armor-types.mjs";
import { companiesOf, companyLocations, departmentType } from "./locations.mjs";
import { veterancy } from "./mtoe.mjs";
import { mechWeaponLocation } from "./tw-mech-locations.mjs";
import { restoreWeapon, weaponDown } from "./tw-repair.mjs";
import { baTroopers } from "./tw-infantry.mjs";
import { isSuch, itemOf } from "./tw-components.mjs";

const num = (v) => Number(v) || 0;
const clone = (v) => foundry.utils.deepClone(v);
const hundredth = (v) => Math.max(0.01, Math.ceil(v * 100 - 1e-6) / 100);

/* ---------------- Tables ---------------- */

/** Technical Teams by experience: their number, and minutes to load a ton of ammunition. */
export const RANKS = [{ label: 'Green', tn: 8, rearm: 15 }, { label: 'Regular', tn: 6, rearm: 10 }, { label: 'Veteran', tn: 5, rearm: 8 }, { label: 'Elite', tn: 3, rearm: 6 }];
export const CYCLE = 480, OVERTIME = 240;
const TEAM = 7, SHORT = [0, 1, 1, 2, 2, 3, 4];
export const PLACES = [{ key: 'field', label: 'Improvised, in the field', mod: 2 }, { key: 'workshop', label: 'Field workshop', mod: 1 }, { key: 'basic', label: 'Transport bay or basic facility', mod: 0 }, { key: 'maintenance', label: 'Maintenance facility', mod: -2 }, { key: 'factory', label: 'Factory', mod: -4 }];
/** Where a ship is repaired; in a yard it takes half the time. */
export const YARDS = [{ key: 'space', label: 'In space', mod: 0 }, { key: 'ground', label: 'On a planet (DropShips)', mod: -1 }, { key: 'yard', label: 'Yard, unpressurized', mod: -3, half: true }, { key: 'dock', label: 'Yard, pressurized', mod: -5, half: true }];
export const QUALITY = [{ key: 'A', label: 'A Salvage', mod: 3 }, { key: 'B', label: 'B Poor', mod: 2 }, { key: 'C', label: 'C Fair', mod: 1 }, { key: 'D', label: 'D Average', mod: 0 }, { key: 'E', label: 'E Good', mod: -1 }, { key: 'F', label: 'F Excellent', mod: -2 }];
export const AVAILABILITY = [['A', -4], ['B', -3], ['C', -2], ['D', -1], ['E', 0], ['F', 2], ['X', 5]].map(([key, mod]) => ({ key, mod }));
const TECH = { A: -4, B: -2, C: 0, D: 1, E: 2, F: 3 };
export const STORES = { mech: 'sparePartsMech', protomech: 'sparePartsMech', ground_vehicle: 'sparePartsVehicle', aerospace_fighter: 'sparePartsAero', small_craft: 'sparePartsAero', battle_armor: 'sparePartsBA', naval_ship: 'spareParts' };
/** The spare parts in store for a type of unit: { path, tons }. */
export const partsFor = (location, type) => { const g = type === 'naval_ship' ? 'ship' : 'ground'; return { path: `system.cargoSupplies.${g}.${STORES[type]}`, tons: Math.max(0, num(location?.system?.cargoSupplies?.[g]?.[STORES[type]])) }; };
export const REPAIRABLE = new Set(Object.keys(STORES));

export const way = (mod, min, partial = 0, effect = '', kind = '') => ({ mod, min, partial, effect, kind });
const LOST = { arm: 0.1, leg: 0.1, torso: 0.15, head: 0.05 };
/** Tons of parts for what has no weight on a record sheet. */
const TONS = { system: 0.5, small: 0.1, sink: 1 };

/** The technology rating of an item (TechManual, roughly, by its name). */
const ADVANCED = /\b(ER|XL|XXL|LB|MASC|ECM|C3|MRM|light (engine|fusion|gauss|ppc|ac)|ultra|rotary|gauss|pulse|streak|artemis|targeting|probe|double|ferro|endo|stealth|plasma|i?narc|anti-?missile|x-pulse|heavy .*laser)\b|\bUAC|\bRAC/i;
export const techOf = (name, clan, base = 'C') => clan ? 'F' : ADVANCED.test(String(name ?? '')) ? 'E' : base;

let tonsByName = null;
/** A weapon's tons by its name (0: not in the catalog). */
export function weaponTons(name, clan = false) {
  if (!tonsByName) {
    tonsByName = new Map();
    for (const row of WEAPON_ROWS) {
      if (/ba|cap/.test(row[12])) continue;
      for (const n of [row[0], ...String(row[1]).split('|')]) { const key = `${/cl/.test(row[12]) ? 'c' : 'i'}:${n.toLowerCase()}`; if (!tonsByName.has(key)) tonsByName.set(key, num(row[17])); }
    }
  }
  const n = String(name ?? '').replace(/\s*\([^)]*\)\s*$/, '').toLowerCase();
  return tonsByName.get(`${clan ? 'c' : 'i'}:${n}`) ?? tonsByName.get(`${clan ? 'i' : 'c'}:${n}`) ?? 0;
}

/* ---------------- What is damaged ---------------- */

const MECH = { head: 'Head', ct: 'Center Torso', lt: 'Left Torso', rt: 'Right Torso', la: 'Left Arm', ra: 'Right Arm', ll: 'Left Leg', rl: 'Right Leg' };
const MECH_ARMOR = { ...MECH, ctRear: 'Center Torso (rear)', ltRear: 'Left Torso (rear)', rtRear: 'Right Torso (rear)' };
const AERO = { nose: 'Nose', leftWing: 'Left Wing', rightWing: 'Right Wing', aft: 'Aft' };
const PROTO = { head: 'Head', torso: 'Torso', ra: 'Right Arm', la: 'Left Arm', legs: 'Legs', mainGun: 'Main Gun' };
const shareOf = (loc) => /^(la|ra)$/.test(loc) ? LOST.arm : /^(ll|rl)$/.test(loc) ? LOST.leg : loc === 'head' ? LOST.head : LOST.torso;
const words = (key) => key.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());

/** Why a unit is beyond repair ("truly destroyed", p. 198), or ''. */
export function beyond(actor) {
  const s = actor.system;
  if (actor.type === 'mech') return num(s.structure?.ct?.max) > 0 && num(s.structure.ct.value) <= 0 ? 'its center torso is gone' : '';
  if (actor.type === 'protomech') return num(s.structure?.torso?.max) > 0 && num(s.structure.torso.value) <= 0 ? 'its torso is gone' : '';
  if (actor.type === 'battle_armor') return '';
  if (actor.type === 'ground_vehicle') return num(s.structure?.max) > 0 && num(s.structure.value) <= 0 ? 'its structure is gone' : '';
  return num(s.structuralIntegrity?.max) > 0 && num(s.structuralIntegrity.value) <= 0 ? 'its Structural Integrity is gone' : '';
}

const internal = (lost, max) => { const f = lost / max; return f <= 0.25 ? way(-1, 90, 1, 'loses 1 point for good') : f <= 0.5 ? way(0, 135, 1, 'loses 2 points for good') : f <= 0.75 ? way(1, 180, 2, 'loses 3 points for good') : way(2, 270, 2, 'loses 4 points for good'); };
const forGood = (w) => num(/(\d+) point/.exec(w.effect)?.[1]);
export const equip = (hits) => hits <= 1 ? way(-3, 100) : hits === 2 ? way(-2, 150) : hits === 3 ? way(0, 200) : way(2, 250);

/** Can a team rig something up for a while (Campaign Operations p. 211)? Not armor, structure or a whole location. */
const riggable = (j) => !!j.ways.repair && !j.auto && !j.armor && !/^(is:|si|structure|loc:|kf|breach|jam:|motive$)/.test(j.key) && !j.key.startsWith('fault:');
/** What is wrong with something of salvage quality, by 1D6 (p. 215): what it is, and what its effect does (tw-faults.mjs reads it). */
export function rigEffect(job, name, d6) {
  const n = String(name ?? ''), pick = (list) => list[d6 <= 2 ? 0 : d6 <= 4 ? 1 : d6 === 5 ? 2 : 3], toHit = ['+1 to hit with it', 'weapon'];
  if (job.weaponId) return /LRM|SRM|MRM|MML|ATM|rocket|streak|narc|thunderbolt/i.test(n) ? pick([toHit, ['2 less on the Cluster Hits Table', ''], ['jams on a 2 or 3', ''], ['holds half its ammunition', '']])
    : /\bAC\b|AC\/|autocannon|gauss|machine gun|rifle|cannon|long tom|sniper|thumper|arrow/i.test(n) ? pick([toHit, ['1 less damage', ''], ['jams on a 2 or 3', ''], ['holds half its ammunition', '']]) : pick([toHit, ['1 less damage', ''], ['jams on a 2 or 3', ''], ['2 heat more a shot', '']]);
  if (job.key === 'engine') return d6 <= 2 ? ['3 heat more a turn', ''] : d6 <= 4 ? ['1 MP lower', ''] : ['+1 on Piloting Skill Rolls', 'piloting'];
  if (['gyro', 'avionics'].includes(job.key)) return d6 <= 3 ? ['1 MP lower', ''] : [job.key === 'gyro' ? '+2 on Piloting Skill Rolls' : '+2 on Control Rolls', job.key === 'gyro' ? 'piloting2' : 'control2'];
  if (/jumpJet|jump jet/i.test(job.key + n)) return d6 <= 3 ? ['Jumping MP 2 lower', ''] : d6 <= 5 ? ['+2 on Piloting Skill Rolls when it jumps', ''] : ['3 heat more when jumping', ''];
  if (/heatSink/.test(job.key)) return ['works at half capacity', ''];
  if (['sensors', 'fcs'].includes(job.key)) return ['+1 to hit', 'toHit'];
  return d6 <= 4 ? ['works at half effect', ''] : ['+1 to hit', 'toHit'];
}

/**
 * The jobs a unit needs: [{ key, name, ways: { repair, replace } (each { mod, min (for one), partial, effect, kind }), count (rolls: one for each hit or
 * point), units (minutes are for each: points of armor), tech, tons (parts for one roll), diagnose, auto (no roll), armor, weaponId, fix(system, { partial }) }].
 * `fix` puts one of them right on a copy of the unit's data.
 */
export function jobsOf(actor) {
  if (!REPAIRABLE.has(actor?.type) || beyond(actor)) return [];
  const s = actor.system, out = [], clan = /clan/i.test(s.techBase ?? ''), tons = num(s.tonnage);
  if (actor.type === 'battle_armor') {
    for (const t of baTroopers(actor)) if (t.alive && t.damage) out.push({ key: `suit:${t.n}`, name: `Armor, suit ${t.n}`, ways: { replace: way(-2, 5) }, count: 1, units: t.damage, armor: true, tech: clan ? 'F' : 'E', tons: hundredth(t.damage * 0.05), fix: (d) => { d.troopers = baTroopers({ ...actor, system: d }).map((x) => ({ damage: x.n === t.n ? 0 : x.damage })); } });
    return out;
  }
  const add = (key, name, ways, fix, o = {}) => out.push({ key, name, ways, fix, count: 1, units: 1, tech: techOf(name, clan), tons: TONS.system, ...o });
  // Armor: replaced, a roll for each location.
  const all = Object.values(s.armor ?? {}).reduce((t, a) => t + num(a?.max), 0), weight = all ? num(armorTons(actor.type, s)) || all / 16 : 0, names = actor.type === 'mech' ? MECH_ARMOR : actor.type === 'protomech' ? PROTO : ['ground_vehicle', 'naval_ship'].includes(actor.type) ? {} : AERO;
  const gone = (loc) => actor.type === 'mech' && num(s.structure?.[loc.replace('Rear', '')]?.max) > 0 && num(s.structure[loc.replace('Rear', '')].value) <= 0;
  for (const [loc, a] of Object.entries(s.armor ?? {})) {
    const lost = num(a?.max) - num(a?.value);
    if (lost <= 0 && !a?.half) continue;
    add(`armor:${loc}`, `Armor, ${names[loc] ?? words(loc)}`, { replace: way(-2, actor.type === 'ground_vehicle' ? 3 : actor.type !== 'naval_ship' ? 5 : /dropship/.test(s.shipType) ? 15 : 120) }, (d) => { d.armor[loc].value = num(d.armor[loc].max); if (d.armor[loc].half) d.armor[loc].half = false; },
      { units: Math.max(1, lost), tons: hundredth(weight / all * Math.max(1, lost)), armor: true, tech: techOf(s.armorType, clan, 'D'), after: gone(loc) ? `loc:${loc.replace('Rear', '')}` : '' });
  }
  if (actor.type === 'mech') mechJobs(actor, add, { clan, tons });
  else if (actor.type === 'protomech') protoJobs(actor, add, { tons });
  else if (actor.type === 'ground_vehicle') vehicleJobs(actor, add);
  else if (actor.type === 'naval_ship') shipJobs(actor, add, { tons, clan });
  else aeroJobs(actor, add, { tons, clan });
  // Weapons without slots of their own.
  const slotted = new Set(Object.values(s.critSlots ?? {}).flat().filter(x => x?.weaponId).map(x => x.weaponId)), aero = 'structuralIntegrity' in s;
  (s.weapons ?? []).forEach((w) => {
    if (!weaponDown(w) || slotted.has(w.id)) return;
    const back = (d) => restoreWeapon(d.weapons.find(x => x.id === w.id));
    if (!w.destroyed && !w.acHit) add(`jam:${w.id}`, `${w.name}: clear it`, { repair: way(0, 0) }, back, { auto: true });
    else add(`w:${w.id}`, `${w.name}${w.location ? `, ${w.location}` : ''}`, { repair: aero ? way(-1, 180, 1, '+1 to hit with it', 'weapon') : actor.type === 'protomech' ? way(0, 200) : equip(1), replace: actor.type === 'naval_ship' ? way(-2, 1800, 1, '+1 to hit with it', 'weapon') : way(0, 120) }, back, { diagnose: true, weaponId: w.id, tons: weaponTons(w.name, clan) || 1 });
  });
  const slotsHit = Object.values(s.critSlots ?? {}).flat().some(x => x?.hit && x.type === 'equipment');
  if (!slotsHit) for (const [k, v] of Object.entries(s.gear?.destroyed ?? {})) if (v) add(`gear:${k}`, `Equipment: ${words(k)}`, { repair: aero ? way(-1, 180) : equip(1), replace: way(0, 120) }, (d) => { d.gear.destroyed[k] = false; }, { diagnose: true, tons: 1, tech: techOf('targeting', clan) });
  // A repair that wasn't quite right: better technicians can put it right, or it is replaced.
  for (const f of actor.flags?.['mech-foundry']?.workshop?.faults ?? []) if (f.ways && !out.some(j => j.key === f.key)) add(`fault:${f.key}`, `${f.label}: ${f.rig ? 'do away with the jury-rig' : 'put the faulty repair right'}`, f.ways, (d) => { if (f.sinks) d.heatSinks.count = num(d.heatSinks.count) + f.sinks; }, { tech: f.tech ?? 'C', tons: f.tons ?? TONS.system, fault: f.rank, weaponId: f.weaponId });
  for (const j of out) if (riggable(j)) j.ways.jury = way(0, j.ways.repair.min);
  return out;
}

function aeroJobs(actor, add, { tons, clan }) {
  const s = actor.system, c = s.crits ?? {}, si = s.structuralIntegrity ?? {}, lost = Math.max(0, num(si.max) - num(si.value)), each = hundredth(tons * 0.1 / Math.max(1, num(si.max)));
  // Only a quarter of the Structural Integrity can be repaired, the rest has to be replaced.
  const mend = Math.min(lost, Math.floor(num(si.max) / 4)), point = (d) => { d.structuralIntegrity.value = Math.min(num(si.max), num(d.structuralIntegrity.value) + 1); };
  if (lost - mend) add('si:new', 'Structural Integrity, to replace', { replace: way(2, CYCLE) }, point, { count: lost - mend, tons: each, tech: techOf('', clan, 'D') });
  if (mend) add('si', 'Structural Integrity', { repair: way(1, 300) }, point, { count: mend, tech: techOf('', clan, 'D') });
  const hit = (key, name, repair, replace) => { const n = num(c[key]); if (n) add(key, name, { repair, replace }, (d) => { d.crits[key] = typeof c[key] === 'boolean' ? false : Math.max(0, num(d.crits[key]) - 1); }, { count: n }); };
  hit('avionics', 'Avionics', way(0, 480, 2, '+1 on Control Rolls', 'control'), way(0, 120));
  hit('fcs', 'Fire control', way(1, 120, 1, '+1 to hit', 'toHit'), way(0, 120));
  hit('sensors', 'Sensors', way(-1, 120, 1, '+1 to hit', 'toHit'), way(0, 260));
  hit('engine', 'Engine', way(1, 300, 2, 'Safe Thrust 1 lower'), way(-1, 360, 1, '1 heat more a turn'));
  hit('heatSinks', 'Heat sinks', way(-1, 90), way(-2, 20));
  // (the book has no row for these two on a small craft: a large craft's)
  for (const [key, name] of [['thrusterLeft', 'Left thrusters'], ['thrusterRight', 'Right thrusters']]) hit(key, name, way(-1, 90), way(-2, 600));
  hit('doors', 'Bay doors', way(-3, 60), way(-1, 600));
  hit('landingGear', 'Landing gear', way(3, 120, 3, '+2 on Control Rolls to land'), way(0, 120));
  hit('lifeSupport', 'Life support', way(1, 120), way(-1, 180));
}

/** Large craft (Campaign Operations pp. 205-207). */
function shipJobs(actor, add, { tons, clan }) {
  const s = actor.system, si = s.structuralIntegrity ?? {}, kf = s.kfDrive ?? {}, lost = Math.max(0, num(si.max) - num(si.value)), mend = Math.min(lost, Math.floor(num(si.max) / 4)), D = techOf('', clan, 'D');
  // Five points of Structural Integrity at a time.
  const five = (d) => { d.structuralIntegrity.value = Math.min(num(si.max), num(d.structuralIntegrity.value) + 5); }, each = hundredth(tons * 0.05 / Math.max(1, num(si.max)));
  if (lost - mend) add('si:new', `Structural Integrity, ${lost - mend} to replace`, { replace: way(2, 14 * CYCLE) }, five, { count: Math.ceil((lost - mend) / 5), tons: each * 5, tech: D });
  if (mend) add('si', `Structural Integrity, ${mend} to repair`, { repair: way(1, 600) }, five, { count: Math.ceil(mend / 5), tech: D });
  const drive = num(kf.max) - num(kf.value);
  if (drive > 0) add('kf', 'K-F drive', { repair: way(5, 10 * CYCLE), replace: way(2, 60 * CYCLE) }, (d) => { d.kfDrive.value = Math.min(num(kf.max), num(d.kfDrive.value) + 1); }, { count: drive, tech: techOf('XL', clan), tons: 10 });
  const c = s.crits ?? {}, H = 60, hit = (key, name, repair, replace, o = {}) => { const n = num(c[key]); if (n) add(key, name, { repair, replace }, (d) => { d.crits[key] = typeof c[key] === 'boolean' ? false : Math.max(0, num(d.crits[key]) - 1); }, { count: n, ...o }); };
  hit('avionics', 'Avionics', way(0, 8 * H, 2, '+1 on Control Rolls', 'control'), way(1, 80 * H, 2, '+1 on Control Rolls', 'control'));
  hit('fcs', 'Fire control', way(1, 2 * H, 1, '+1 to hit', 'toHit'), way(0, 72 * H, 1, '+1 to hit', 'toHit'));
  hit('sensors', 'Sensors', way(-1, 2 * H, 1, '+1 to hit', 'toHit'), way(-2, 20 * H, 1, '+1 to hit', 'toHit'));
  hit('engine', 'Engine', way(1, 5 * H, 2, 'Safe Thrust 1 lower'), way(1, 90 * CYCLE));
  for (const [key, name] of [['thrusterLeft', 'Left thrusters'], ['thrusterRight', 'Right thrusters']]) hit(key, name, way(-1, 90), way(-2, 10 * H));
  hit('heatSinks', 'Heat sinks', way(-1, 90), way(-2, H));
  hit('doors', 'Bay doors', way(-3, H), way(-1, 10 * H));
  hit('lifeSupport', 'Life support', way(1, 2 * H), way(0, 14 * CYCLE));
  hit('landingGear', 'Landing gear', way(3, 2 * H, 3, '+2 on Control Rolls to land'), way(2, 20 * H, 3, '+2 on Control Rolls to land'));
  if (num(c.collars)) add('collars', 'Docking collars', { repair: way(3, 2 * H), replace: way(-2, 48 * H) }, (d) => { d.crits.collars = Math.max(0, num(d.crits.collars) - 1); d.crits.dockingCollar = false; }, { count: num(c.collars) });
  else hit('dockingCollar', 'Docking collar', way(3, 2 * H), way(-2, 48 * H));
  hit('kfBoom', 'K-F boom', way(-1, 6 * H), way(0, 60 * H));
}

function vehicleJobs(actor, add) {
  const s = actor.system, c = s.crits ?? {}, cond = s.conditions ?? {}, st = s.structure ?? {}, lost = num(st.max) - num(st.value);
  if (lost > 0) add('structure', 'Internal structure', { repair: way(0, 60, 1, 'loses 1 point for good') }, (d, { partial } = {}) => { d.structure.value = num(d.structure.max) - (partial ? 1 : 0); }, { tech: 'D' });
  const motive = num(c.motiveHits) || (c.motiveMinor || c.motiveModerate || c.motiveHeavy || num(c.motiveHalvings) || num(c.motiveDriving) || (cond.immobile && !cond.immobileCrew) ? 1 : 0);
  if (motive) add('motive', 'Motive system', { repair: way(-1, 60), replace: way(0, 360) }, (d) => {
    d.crits.motiveHits = Math.max(0, num(d.crits.motiveHits) - 1);
    if (!d.crits.motiveHits) { Object.assign(d.crits, { motiveHalvings: 0, motiveDriving: 0, motiveMinor: false, motiveModerate: false, motiveHeavy: false }); d.conditions.immobile = !!d.conditions.immobileCrew; }
  }, { count: motive });
  if (num(c.sensorHits)) add('sensors', 'Sensors', { repair: way(0, 65), replace: way(0, 260) }, (d) => { d.crits.sensorHits = Math.max(0, num(d.crits.sensorHits) - 1); }, { count: num(c.sensorHits) });
  if (c.engineHit) add('engine', 'Engine', { repair: way(0, 90), replace: way(0, 360) }, (d) => { d.crits.engineHit = false; });
  for (const k of ['stabFront', 'stabLeft', 'stabRight', 'stabRear', 'stabTurret', 'flightStabilizer']) if (c[k]) add(k, k === 'flightStabilizer' ? 'Flight stabilizer' : `Stabilizer, ${k.slice(4).toLowerCase()}`, { repair: way(1, 60, 1, '+1 to hit from there'), replace: way(0, 60) }, (d) => { d.crits[k] = false; });
  if (c.turretLocked || num(c.turretJams) || cond.turretJammed) add('turret', 'Turret, locked or jammed', { repair: way(-1, 90, 1, 'starts the next game jammed forward'), replace: way(-1, 160) }, (d) => { Object.assign(d.crits, { turretLocked: false, turretJams: 0 }); d.conditions.turretJammed = false; });
}

function structureJobs(s, names, add, share, onNew = () => {}) {
  for (const [loc, a] of Object.entries(s.structure ?? {})) {
    const max = num(a?.max), lost = max - num(a?.value);
    if (!max || lost <= 0) continue;
    const full = (d, { partial, w } = {}) => { d.structure[loc].value = Math.max(1, max - (partial ? forGood(w) : 0)); };
    if (num(a.value) <= 0) add(`loc:${loc}`, `${names[loc] ?? words(loc)}, a new one`, { replace: way(3, 240) }, (d) => { full(d); onNew(d, loc); }, { tons: hundredth(share(loc)), tech: 'D' });
    else add(`is:${loc}`, `Internal structure, ${names[loc] ?? words(loc)}`, { repair: internal(lost, max) }, full, { tech: 'D' });
  }
}

function protoJobs(actor, add, { tons }) {
  const s = actor.system;
  structureJobs(s, PROTO, add, () => tons * 0.1 * 0.2);
  for (const [loc, n] of Object.entries(s.crits ?? {})) if (num(n)) {
    const i = Math.min(3, num(n)) - 1, mod = [0, 1, 3][i];
    add(`crit:${loc}`, `Critical hits, ${PROTO[loc] ?? words(loc)}`, { repair: way(mod, [100, 150, 200][i]), replace: way(mod, [120, 240, 480][i]) }, (d) => { d.crits[loc] = 0; if (d.pilotDamage && loc in d.pilotDamage) d.pilotDamage[loc] = 0; }, { tons: TONS.small });
  }
  if (num(s.wingHits)) add('wings', 'Partial wings', { repair: way(0, 200), replace: way(0, 120) }, (d) => { d.wingHits = 0; }, { tons: TONS.system });
}

const inSlot = { weapon: 1, heatSink: 1, jumpJet: 1, equipment: 1, ammo: 1, case: 1, actuator: 1 };
/** The things in a 'Mech's location that critical hits knocked out: [{ key, type, name, weaponId, slots, hits }]. */
function itemsHit(slots, loc) {
  const items = new Map();
  (slots ?? []).forEach((x, i) => {
    if (!x || !inSlot[x.type]) return;
    const key = x.weaponId ? `w:${x.weaponId}` : ['weapon', 'heatSink', 'equipment', 'case'].includes(x.type) ? `${x.type}:${x.name}` : `${x.type}:${i}`, it = items.get(key) ?? { key: `${loc}:${key}`, type: x.type, name: x.name, weaponId: x.weaponId ?? '', slots: [], hits: 0 };
    it.slots.push(i);
    if (x.hit) it.hits++;
    items.set(key, it);
  });
  return [...items.values()].filter(it => it.hits);
}

function mechJobs(actor, add, { clan, tons }) {
  const s = actor.system, hits = s.systemHits ?? {}, slots = s.critSlots ?? {}, limb = tons * 0.1;
  const clear = (type) => (d) => { for (const x of Object.values(d.critSlots).flat()) if (x?.type === type) x.hit = false; d.systemHits[type] = 0; };
  // A new limb or torso is empty: what was in the old one has to be put in again.
  const empty = (d, loc) => {
    const had = new Set((d.critSlots[loc] ?? []).filter(x => x?.type === 'heatSink' && x.hit).map(x => x.name)), sinks = new Set();
    for (const x of d.critSlots[loc] ?? []) {
      if (!x || !inSlot[x.type]) { if (loc === 'head' && x) x.hit = false; continue; }
      if (/^(shoulder|hip)$/i.test(x.name ?? '')) { x.hit = false; continue; }
      if (x.type === 'heatSink' && !had.has(x.name)) sinks.add(x.name);
      x.hit = true;
      const w = x.weaponId && d.weapons.find(y => y.id === x.weaponId);
      if (w) w.destroyed = true;
    }
    if (sinks.size) d.heatSinks.count = Math.max(0, num(d.heatSinks.count) - sinks.size);
    // A head comes with its cockpit, sensors and life support.
    if (loc === 'head') for (const k of ['sensors', 'lifeSupport']) d.systemHits[k] = Object.values(d.critSlots).flat().filter(x => x?.type === k && x.hit).length;
  };
  structureJobs(s, MECH, add, (loc) => limb * shareOf(loc), empty);
  const alive = (loc) => !(num(s.structure?.[loc]?.max) > 0 && num(s.structure[loc].value) <= 0), engine = techOf(s.engineType, clan, 'D');
  if (num(hits.engine)) add('engine', 'Engine', { repair: [way(-1, 100, 2, '3 heat more a turn'), way(0, 200, 3, '5 heat more a turn'), way(2, 300, 4, '8 heat more a turn')][Math.min(3, num(hits.engine)) - 1], replace: way(-1, 360, 1, '1 heat more a turn') }, clear('engine'), { tech: engine, tons: hundredth(tons * 0.15) });
  if (num(hits.gyro)) add('gyro', 'Gyro', { repair: num(hits.gyro) > 1 ? way(4, 240, 4, '+2 on Piloting Skill Rolls', 'piloting2') : way(1, 120, 3, '+1 on Piloting Skill Rolls', 'piloting'), replace: way(0, 200, 2, '+1 on Piloting Skill Rolls', 'piloting') }, clear('gyro'), { tech: techOf('', clan, 'D'), tons: hundredth(tons * 0.04) });
  if (num(hits.sensors)) add('sensors', 'Sensors', { repair: num(hits.sensors) > 1 ? way(3, 150, 4, '+2 to hit', 'toHit2') : way(0, 75, 3, '+1 to hit', 'toHit'), replace: way(0, 260) }, clear('sensors'));
  if (num(hits.lifeSupport)) add('lifeSupport', 'Life support', { repair: num(hits.lifeSupport) > 1 ? way(1, 120) : way(-1, 60), replace: way(-1, 180) }, clear('lifeSupport'));
  for (const [loc, list] of Object.entries(slots)) {
    if (!alive(loc)) continue;
    const free = (it, more = () => {}) => (d) => {
      for (const i of it.slots) d.critSlots[loc][i].hit = false;
      if (it.weaponId && !Object.values(d.critSlots).flat().some(x => x?.hit && x.weaponId === it.weaponId)) { const w = d.weapons.find(x => x.id === it.weaponId); if (w) restoreWeapon(w); }
      if (it.type === 'equipment' && !Object.values(d.critSlots).flat().some(x => x?.hit && x.type === 'equipment')) for (const k of Object.keys(d.gear?.destroyed ?? {})) d.gear.destroyed[k] = false;
      more(d);
    };
    const pit = list.findIndex(x => x?.type === 'cockpit' && x.hit);
    if (pit >= 0) add('cockpit', 'Cockpit', { replace: way(0, 120) }, (d) => { d.critSlots[loc][pit].hit = false; }, { tons: 3, tech: techOf('', clan, 'D') });
    for (const it of itemsHit(list, loc)) {
      const name = `${it.name || words(it.type)}, ${MECH[loc]}`;
      if (it.type === 'actuator' && /^(shoulder|hip)$/i.test(it.name)) add(it.key, `${MECH[loc]}, a new one (${it.name.toLowerCase()} destroyed)`, { replace: way(3, 240) }, free(it, (d) => { d.structure[loc].value = num(d.structure[loc].max); }), { tons: hundredth(limb * shareOf(loc)), tech: 'D' });
      else if (it.type === 'actuator') add(it.key, name, { repair: way(0, 120), replace: way(-3, 90) }, free(it), { tons: TONS.small });
      else if (it.type === 'heatSink') add(it.key, name, { repair: way(-1, 120, 3, 'works at half capacity'), replace: way(-2, 90) }, free(it, (d) => { d.heatSinks.count = num(d.heatSinks.count) + 1; }), { tons: TONS.sink, tech: techOf(s.heatSinks?.type, clan, 'D') });
      else if (it.type === 'jumpJet') add(it.key, name, { repair: way(0, 90, 1, '1 heat more when jumping'), replace: way(0, 60) }, free(it), { tons: tons <= 55 ? 0.5 : tons <= 85 ? 1 : 2, tech: techOf('', clan, 'D') });
      else if (it.type === 'ammo') add(it.key, `Ammunition bin (${it.name}), ${MECH[loc]}`, { replace: way(-2, 120, 1, 'holds half its ammunition') }, free(it), { tons: TONS.small });
      else if (it.type === 'case') add(it.key, name, { replace: way(-1, 120) }, free(it), { tons: 0.5 });
      else add(it.key, name, { repair: equip(it.hits), replace: way(0, 120) }, free(it), { diagnose: true, weaponId: it.weaponId, tons: weaponTons(it.name, clan) || 1 });
    }
  }
  for (const loc of actor.flags?.['mech-foundry']?.breached ?? []) if (alive(loc)) add(`breach:${loc}`, `Hull breach, ${MECH[loc] ?? words(loc)}`, { repair: way(0, 60) }, (d) => { d.dried = [...(d.dried ?? []), loc]; }, { auto: true });
  for (const [loc, x] of Object.entries(s.shields ?? {})) if (num(x?.used) || num(x?.floating)) add(`shield:${loc}`, `Shield, ${MECH[loc] ?? words(loc)}`, { repair: way(0, 120), replace: way(0, 120) }, (d) => { Object.assign(d.shields[loc], { used: 0, floating: 0 }); }, { tons: 2 });
  // Weapons knocked out some other way than through a slot.
  for (const w of s.weapons ?? []) if (weaponDown(w) && mechWeaponLocation(w) && !Object.values(slots).flat().some(x => x?.hit && x.weaponId === w.id) && Object.values(slots).flat().some(x => x?.weaponId === w.id) && alive(mechWeaponLocation(w))) {
    const back = (d) => restoreWeapon(d.weapons.find(x => x.id === w.id));
    if (w.destroyed || w.acHit) add(`w:${w.id}`, `${w.name}, ${w.location}`, { repair: equip(1), replace: way(0, 120) }, back, { diagnose: true, weaponId: w.id, tons: weaponTons(w.name, clan) || 1 });
    else add(`jam:${w.id}`, `${w.name}: clear it`, { repair: way(0, 0) }, back, { auto: true });
  }
}

/* ---------------- Who does it ---------------- */

/** The places that share a day: those of the companies a location belongs to. */
export const sites = (location) => [...new Set([location, ...(location?.id ? companiesOf(location).flatMap(companyLocations) : [])])].filter(Boolean);
/** Where work is done: { place, mobile }. In the field a mobile field base is a workshop; `mobile` says that it is one for that reason (p. 193). */
const placeOf = (location, place) => place === 'field' && supportAt(location).fieldBase ? { place: 'workshop', mobile: true } : { place: PLACES.some(p => p.key === place) ? place : 'basic', mobile: false };
/** What a place remembers (see the top). `cycle`: the day, the same everywhere in a company. */
export function placeState(location) {
  const f = location?.flags?.['mech-foundry']?.workshop ?? {};
  return { spirit: spiritAt(location), cycle: Math.max(1, ...sites(location).map(l => num(l.flags?.['mech-foundry']?.workshop?.cycle))), used: new Map(f.used ?? []), yard: YARDS.some(y => y.key === f.yard) ? f.yard : 'space', overtime: [...(f.overtime ?? [])], garrison: f.garrison !== false, medics: f.medics ?? { n: 0, rank: 1 }, seen: new Map(f.seen ?? []), treated: [...(f.treated ?? [])], sick: new Map(f.sick ?? []), wrecks: [...(f.wrecks ?? [])], hurt: [...(f.hurt ?? [])], queue: [...(f.queue ?? [])], auto: !!f.auto, skip: [...(f.skip ?? [])], ...placeOf(location, f.place), rank: Number.isInteger(f.rank) ? f.rank : 1 };
}
/** A team's day: minutes left, whether it works overtime, and whether it is at that (`late`). */
const clock = (id, used, overtime) => { const u = num(used.get(id)), over = overtime.includes(id); return { left: CYCLE + (over ? OVERTIME : 0) - u, overtime: over, late: over && u >= CYCLE }; };
/** A ship's crew as the team that repairs the ship itself, with the experience of its engineers. */
export function crewTeam(ship) {
  const { used, rank, overtime } = placeState(ship), eng = (ship.system.departments ?? []).filter(d => departmentType(d.type).key === 'engineering' && num(d.assignedPrimary) + num(d.assignedOfficers) > 0); // (an empty department knows nothing)
  return { id: 'crew', name: 'The ship\'s crew', rank: eng.length ? Math.max(...eng.map(d => veterancy(d.xp).index)) : rank, size: 7, short: 0, ...clock('crew', used, overtime) };
}
/** Who can work on a unit at a location. */
export const teamsFor = (location, actor) => actor && actor === location ? [crewTeam(location)] : teamsAt(location);
/**
 * The Technical Teams at a location: 7 Bay Techs each, with the experience of their Bay Maintenance department, or for those in none
 * (an installation's) `rank`. What is left over makes one below strength. [{ id, name, rank, size, short (modifier), left (minutes today), overtime, late }]
 */
export function teamsAt(location) {
  const { used, rank, overtime, hurt } = placeState(location), sys = location?.system ?? {}, out = [], away = (id) => hurt.filter(t => t.dept === id).length;
  const crews = (id, name, n, r) => { for (let i = 0; i * TEAM < n; i++) { const size = Math.min(TEAM, n - i * TEAM), key = `${id}-${i + 1}`; out.push({ id: key, name: `${name} ${i + 1}`, rank: r, size, short: SHORT[TEAM - size], ...clock(key, used, overtime) }); } };
  const depts = (sys.departments ?? []).filter(d => departmentType(d.type).primary === 'bayTechs');
  depts.forEach((d, i) => crews(d.id || `d${i}`, 'Tech team', Math.trunc(num(d.assignedPrimary)) - away(d.id || `d${i}`), veterancy(d.xp).index));
  const free = Math.trunc(num(sys.personnel?.bayTechs)) - depts.reduce((t, d) => t + num(d.assignedPrimary), 0) - away('free');
  if (free > 0) crews('free', depts.length ? 'Spare tech team' : 'Tech team', free, rank);
  return out;
}

/* ---------------- The roll ---------------- */

/** What a unit's record in the workshop holds. */
export function recordOf(actor) {
  const f = actor.flags?.['mech-foundry']?.workshop ?? {};
  return { quality: QUALITY.some(q => q.key === f.quality) ? f.quality : /clan/i.test(actor.system?.techBase ?? '') ? 'F' : 'D', diag: new Map(f.diag ?? []), tried: new Map(f.tried ?? []), sought: new Map(f.sought ?? []), rushed: [...(f.rushed ?? [])], pending: clone(f.pending ?? []), kept: Number.isInteger(f.kept) ? f.kept : null, lost: { wounded: num(f.lost?.wounded), dead: num(f.lost?.dead), who: [...(f.lost?.who ?? [])], named: [...(f.lost?.named ?? [])] }, faults: clone(f.faults ?? []) };
}
export const storeRecord = (r) => ({ rushed: r.rushed, pending: r.pending, kept: r.kept, lost: r.lost, quality: r.quality, diag: [...r.diag], tried: [...r.tried], sought: [...r.sought], faults: r.faults });
/** A job as it stands now: damaged further, it is another one. */
const stamp = (job) => `${job.key}#${job.count}x${job.units}`;

/** The modifiers of the circumstances: `team` { short, late }, `o` { place or yard, clan, extra, other }. */
export function siteMods(team, o = {}) {
  const p = PLACES.find(x => x.key === o.place), y = YARDS.find(x => x.key === o.yard);
  return [{ label: (y ?? p)?.label ?? '', value: num((y ?? p)?.mod) }, { label: 'Team below strength', value: num(team.short) }, { label: `${num(team.help)} more team${num(team.help) === 1 ? '' : 's'}`, value: -num(team.help) }, { label: 'Clan technology', value: o.clan ? 2 : 0 }, { label: 'Overtime', value: team.late ? 3 : 0 }, { label: 'Extra time', value: -num(o.extra) }, { label: num(o.spirit) > 0 ? 'Rested, in good spirits' : 'Morale and fatigue', value: -num(o.spirit) }, { label: 'Other', value: num(o.other) }].filter(m => m.value);
}
/** The modifiers of a job: [{ label, value }]; their sum is what 2D6 have to reach. `team` { rank, short, late }, `o` { place, yard, quality, extra (0-3), rush (0-3), other, clan, rushed: [keys] }. */
export function jobMods(job, how, team, o = {}) {
  const w = job.ways[how], rank = RANKS[Math.max(0, team.rank - num(o.rush))], q = QUALITY.find(x => x.key === o.quality);
  return [{ key: 'skill', label: `${RANKS[team.rank].label} team${o.rush ? `, rushed (as ${rank.label})` : ''}`, value: rank.tn }, { label: how === 'replace' ? 'Replacing it' : how === 'jury' ? 'Rigging it up' : 'Repairing it', value: w.mod }, { label: `Technology ${job.tech}`, value: TECH[job.tech] }, { label: `Quality ${o.quality}`, value: num(q?.mod) },
    ...siteMods(team, o.rush ? { ...o, extra: 0 } : o), { label: 'Rushed before', value: o.rushed?.includes(job.key) ? 1 : 0 }, { label: 'Salvaged part', value: o.salvaged ? 1 : 0 }].filter(m => m.value || m.key === 'skill');
}
export const jobNumber = (job, how, team, o) => jobMods(job, how, team, o).reduce((t, m) => t + m.value, 0);
/** How long it takes: `o` { extra, rush, yard }. */
export const timeOf = (min, o = {}) => Math.ceil(min * (YARDS.find(y => y.key === o.yard)?.half ? 0.5 : 1) * (o.rush ? 1 / 2 ** o.rush : 1 + num(o.extra)));
export const jobMinutes = (job, how, o = {}) => job.count * timeOf(job.ways[how].min * job.units, o);
export const hours = (min) => min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
/** Why this can't be tried now, or ''. */
export function jobBlock(job, how, team, record, cycle, jobs = []) {
  if (!job.ways[how]) return how === 'jury' ? 'It can\'t be rigged up.' : how === 'repair' ? 'It can only be replaced.' : 'It can only be repaired.';
  if (how !== 'replace' && record.diag.get(job.key) === 'replace') return 'Beyond repair: it has to be replaced.';
  if (how === 'repair' && Number.isInteger(job.fault) && job.fault >= team.rank) return job.fault < 3 ? `It takes better technicians than the ${RANKS[job.fault].label} ones who did it.` : 'An Elite team did it: only a new one will be right.';
  if (job.after && jobs.some(j => j.key === job.after)) return 'The location has to be replaced first.';
  const t = record.tried.get(stamp(job));
  if (t && t.how === how && t.rank >= team.rank && (how !== 'replace' || t.cycle === cycle)) return how !== 'replace' ? `${RANKS[t.rank].label} technicians have failed at it: ${t.rank < 3 ? 'only better ones can try, or replace it' : 'it has to be replaced'}.` : 'Failed today: try again tomorrow, or with better technicians.';
  return '';
}

/** A 10+ tells that something knocked out can be repaired (Campaign Operations p. 199). */
async function diagnose(job, record, d2, results, notes) {
  const r = await d2(), good = r.total >= 10;
  record.diag.set(job.key, good ? 'repair' : 'replace');
  results.push({ label: `${job.name}: can it be repaired?`, mods: [], tn: 10, total: r.total, dice: r.dice, success: good });
  if (!good) notes.push(`${job.name}: beyond repair, it needs replacing.`);
  return good;
}
/** Look for a part, once a day: { salvaged }, or null when there is none. */
async function findPart(job, avail, team, record, cycle, d2, results, notes) {
  if (record.sought.get(job.key) === cycle) { notes.push(`${job.name}: they have looked for one today.`); return null; }
  const a = AVAILABILITY.find(x => x.key === avail) ?? AVAILABILITY[3], tn = RANKS[team.rank].tn + a.mod, r = await d2();
  record.sought.set(job.key, cycle);
  results.push({ label: `${job.name}: finding a part`, mods: [{ key: 'skill', label: `${RANKS[team.rank].label} team`, value: RANKS[team.rank].tn }, { label: `Availability ${a.key}`, value: a.mod }], tn, total: r.total, dice: r.dice, success: r.total >= tn });
  if (r.total < tn - 2) { notes.push(`${job.name}: no part to be found today.`); return null; }
  if (r.total < tn) notes.push(`${job.name}: only a salvaged part (Campaign Operations p. 215 for what may be wrong with it).`);
  return { salvaged: r.total < tn };
}
const roller = (rolls) => async () => { const r = await rolled("2d6"); rolls.push(r); return { total: r.total, dice: r.dice?.[0]?.results?.map(x => x.result) ?? [] }; };
/** What comes before the work itself: can it be done, is it worth repairing, is there a part. { list: what is left to do, jobs (theirs), data, results, notes }. */
export async function prepareWork(actor, list, team, o = {}, { cycle = 1 } = {}, rolls = []) {
  const record = recordOf(actor), jobs = jobsOf(actor), out = { list: [], jobs: [], results: [], notes: [] }, d2 = roller(rolls);
  if (o.quality) record.quality = o.quality;
  for (const item of list) {
    const job = jobs.find(j => j.key === item.key), { how, from = 'stock', avail = 'D' } = item;
    if (!job) continue;
    const why = (o.rush && team.rank < o.rush ? `${RANKS[team.rank].label} technicians can't rush${o.rush > 1 && team.rank ? ' that much' : ''}.` : '') || jobBlock(job, how, team, record, cycle, jobs) || (job.auto ? '' : hopeless(jobNumber(job, how, team, { ...o, rushed: record.rushed })));
    if (why) { out.notes.push(`${job.name}: ${why}`); continue; }
    if (job.diagnose && how !== 'replace' && !record.diag.has(job.key) && !await diagnose(job, record, d2, out.results, out.notes)) continue;
    let ready = { key: item.key, how, from, ...(from === 'item' ? { item: item.item, worn: !!item.worn } : {}) };
    if (how === 'replace' && from === 'search') { const found = await findPart(job, avail, team, record, cycle, d2, out.results, out.notes); if (!found) continue; ready = { ...ready, from: 'found', found }; }
    out.list.push(ready); out.jobs.push(job);
  }
  return { ...out, data: { 'flags.mech-foundry.workshop': storeRecord(record) } };
}

/** The entry in a place's stores that a job could use, one of the best kept: { id, qty (not promised to other work), quality, name }, or null. */
export function inStock(location, actor, job, taken = new Map()) {
  const list = location?.system?.cargoSupplies?.items ?? [], item = list.some(e => e.type === 'component') && job.ways.replace ? itemOf(actor, job) : null;
  if (!item) return null;
  const e = list.filter(x => isSuch(x, item)).map(x => ({ id: x.id, name: x.name, qty: x.qty - num(taken.get(x.id)), quality: x.data.system.quality ?? 'D' })).filter(x => x.qty > 0).sort((a, b) => b.quality.localeCompare(a.quality))[0];
  return e ?? null;
}
/** The modifiers of a refit's one roll (Campaign Operations pp. 211-212): `r` from tw-components.mjs refit(). */
export function refitMods(actor, r, team, o = {}) {
  const rank = RANKS[Math.max(0, team.rank - num(o.rush))], quality = recordOf(actor).quality, hard = r.tech.map(t => techOf(t.name, t.clan)).sort().at(-1);
  return [{ key: 'skill', label: `${RANKS[team.rank].label} team${o.rush ? `, rushed (as ${rank.label})` : ''}`, value: rank.tn }, { label: r.pods && r.class === 'P' ? 'OmniPods' : `Class ${r.class}${o.kit ? ', with a refit kit' : ''}`, value: r.mod }, { label: `Technology ${hard}`, value: hard ? TECH[hard] : 0 },
    { label: `Quality ${quality}`, value: num(QUALITY.find(x => x.key === quality)?.mod) }, ...siteMods(team, o.rush ? { ...o, extra: 0 } : o)].filter(m => m.value || m.key === 'skill');
}
/** Why a refit can't be done here, or ''. */
export const refitPlace = (r, o) => r.where === 'facility' && o.place === 'field' ? `A class ${r.class} refit takes a transport bay, a field workshop or better.` : r.where === 'yard' && !['yard', 'dock'].includes(o.yard) ? 'A ship can only be refitted in a repair yard.' : '';
/** Refurbishing a unit (Campaign Operations p. 213): a class E refit, a level of quality better. { days (of work, before the class's multiplier), minutes, mods, cost, to (its new quality), why (not possible) }. */
export function refurbish(actor, team, o = {}) {
  const q = recordOf(actor).quality, days = ({ ground_vehicle: 7, battle_armor: 7, protomech: 7, mech: 14, aerospace_fighter: 14, small_craft: 14 })[actor.type] ?? (/warship|station/.test(actor.system?.shipType ?? '') ? 90 : 30), ship = actor.type === 'naval_ship';
  const mods = [{ key: 'skill', label: `${RANKS[team.rank].label} team`, value: RANKS[team.rank].tn }, { label: 'Class E', value: 4 }, { label: `Quality ${q}`, value: num(QUALITY.find(x => x.key === q)?.mod) }, ...siteMods(team, o)].filter(m => m.value || m.key === 'skill');
  return { days, minutes: timeOf(days * CYCLE * 9, o), mods, cost: Math.round(num(actor.system?.cost) * 0.1), to: q === 'F' ? 'F' : String.fromCharCode(q.charCodeAt(0) + 1), why: q === 'F' ? 'It is as good as new.' : ship ? ['yard', 'dock'].includes(o.yard) ? '' : 'A ship is refurbished in a repair yard.' : o.place === 'factory' ? '' : 'It takes a factory: see the conditions.' };
}
export const worseQuality = (q) => q === 'A' ? 'A' : String.fromCharCode(q.charCodeAt(0) - 1);

/** Why a number can't be rolled at all, or ''. */
export const hopeless = (tn) => tn > 12 ? `${tn}+ can't be rolled: it takes better technicians, a better place or more time.` : '';

/**
 * Do the work: `list` of { key, how, from: 'stock' | 'item' (with `item`, its id in the stores, `worn`) | 'search' | 'outside', avail }, in this order. Rolls the dice; changes nothing but returns
 * { data (the unit's update), minutes, parts (tons taken), results, notes, done }.
 */
export async function workOn(actor, list, team, o = {}, { cycle = 1, held = 0, items = new Map() } = {}, rolls = []) {
  const used = new Map(), system = clone(actor.system), record = recordOf(actor), view = { type: actor.type, name: actor.name, system, flags: clone(actor.flags ?? {}) }, results = [], notes = [];
  let minutes = 0, parts = 0, done = 0, left = team.left ?? Infinity;
  if (o.quality) record.quality = o.quality;
  const d2 = roller(rolls);
  for (const { key, how, from = 'stock', avail = 'D', found = null, item = '', worn = false } of list) {
    const jobs = jobsOf(view), job = jobs.find(j => j.key === key);
    if (!job) continue;
    if (o.rush && how === 'jury') { notes.push(`${job.name}: rigging something up can't be rushed.`); continue; }
    if (o.rush && team.rank < 1) { notes.push('Green technicians can\'t rush.'); break; }
    if (o.rush && team.rank < o.rush) { notes.push(`${RANKS[team.rank].label} technicians can't rush that much.`); break; }
    const why = jobBlock(job, how, team, record, cycle, jobs);
    if (why) { notes.push(`${job.name}: ${why}`); continue; }
    if (left <= 0) { notes.push('No time left today for the rest.'); break; }
    const w = job.ways[how], time = () => { const t = timeOf(w.min * job.units, job.auto ? { yard: o.yard } : o); minutes += t; left -= t; };
    if (job.auto) { job.fix(system, {}); done++; time(); notes.push(`${job.name}: done.`); continue; }
    const never = hopeless(jobNumber(job, how, team, { ...o, rushed: record.rushed }));
    if (never) { notes.push(`${job.name}: ${never}`); continue; }
    if (job.diagnose && how !== 'replace' && !record.diag.has(key) && !await diagnose(job, record, d2, results, notes)) continue;
    let salvaged = !!found?.salvaged || (how === 'replace' && from === 'item' && worn);
    if (how === 'replace' && from === 'search') {
      const part = await findPart(job, avail, team, record, cycle, d2, results, notes);
      if (!part) continue;
      salvaged = part.salvaged;
    }
    const mods = jobMods(job, how, team, { ...o, salvaged, rushed: record.rushed }), tn = mods.reduce((t, m) => t + m.value, 0);
    // The faulty repair this one takes the place of.
    const of = key.replace(/^fault:/, ''), was = record.faults.find(f => f.key === of), settle = () => {
      record.faults = record.faults.filter(f => f.key !== of);
      view.flags['mech-foundry'] = { ...(view.flags['mech-foundry'] ?? {}), workshop: { ...(view.flags['mech-foundry']?.workshop ?? {}), faults: record.faults } };
    };
    let good = 0;
    for (let i = 0; i < job.count; i++) {
      if (how === 'replace' && from === 'stock' && Math.round((held - parts) * 100) < Math.round(job.tons * 100)) { notes.push(`${job.name}: ${job.tons} t of spare parts needed, ${Math.round((held - parts) * 100) / 100} t in store.`); break; }
      if (how === 'replace' && from === 'item' && num(items.get(item)) - num(used.get(item)) < 1) { notes.push(`${job.name}: there is none in store any more.`); break; }
      if (o.rush) {
        // The roll comes when it is first used: until then it seems to work.
        const before = clone(system);
        job.fix(system, {});
        record.pending.push({ key, fault: i ? null : was ?? null, name: was?.label ?? job.name, mods, tn, undo: differences(before, system), partial: w.partial, effect: w.effect, kind: w.kind, weaponId: job.weaponId ?? '', ways: job.ways, tech: job.tech, tons: job.tons, rank: team.rank });
        if (!record.rushed.includes(key)) record.rushed.push(key);
        if (how === 'replace' && from === 'stock') parts += job.tons;
        if (how === 'replace' && from === 'item') used.set(item, num(used.get(item)) + 1);
        settle(); time(); good++;
        continue;
      }
      const r = await d2(), ok = r.total >= tn && !(num(o.extra) && r.total === 2), faulty = !ok && w.partial && tn - r.total <= w.partial;
      time();
      results.push({ label: `${job.name}${job.count > 1 ? ` (${i + 1} of ${job.count})` : ''}`, mods, tn, total: r.total, dice: r.dice, success: ok || !!faulty });
      // The part is used up when it is in, when it was armor, and when an Elite team spoils it.
      if (how === 'replace' && from === 'stock' && (ok || faulty || job.armor || team.rank === 3)) parts += job.tons;
      if (how === 'replace' && from === 'item' && (ok || faulty || team.rank === 3)) used.set(item, num(used.get(item)) + 1);
      if (!ok && !faulty) { record.tried.set(stamp(job), { rank: team.rank, cycle, how }); continue; }
      const before = how === 'jury' ? clone(system) : null;
      job.fix(system, { partial: !!faulty, w });
      good++;
      settle();
      if (how === 'jury') { // it works, badly, until somebody does it right or it gives out
        const r6 = await rolled("1d6"); rolls.push(r6);
        const [effect, kind] = rigEffect(job, job.name, r6.total);
        record.faults.push({ key: of, ways: Object.fromEntries(Object.entries(job.ways).filter(([k]) => k !== 'jury')), tech: job.tech, tons: job.tons, label: was?.label ?? job.name, effect, kind, weaponId: job.weaponId ?? '', rank: -1, rig: differences(before, system) });
        notes.push(`${job.name}: rigged up, ${effect}. It may give out in a fall, a skid or out of control.`);
        break;
      }
      if (faulty) { record.faults.push({ key: of, ways: job.ways, tech: job.tech, tons: job.tons, label: was?.label ?? job.name, effect: w.effect, kind: w.kind, weaponId: job.weaponId ?? '', rank: team.rank }); notes.push(`${job.name}: not quite right, ${w.effect}.`); }
    }
    if (good) done++;
    if (how === 'jury') { if (good) done += 0; }
    else if (o.rush && good) notes.push(`${job.name}: rushed, ${mods.reduce((t, m) => t + m.value, 0)}+ to be rolled when its next battle begins.`);
    else if (good) record.rushed = record.rushed.filter(k => k !== key);
    if (good === job.count && how !== 'jury') { record.diag.delete(key); record.sought.delete(key); for (const k of [...record.tried.keys()]) if (k.startsWith(`${key}#`)) record.tried.delete(k); }
  }
  const dried = system.dried ?? [], data = { 'flags.mech-foundry.workshop': storeRecord(record) };
  if (done) {
    for (const k of ['armor', 'structure', 'structuralIntegrity', 'crits', 'conditions', 'critSlots', 'systemHits', 'heatSinks', 'weapons', 'shields', 'gear', 'wingHits', 'pilotDamage', 'troopers', 'kfDrive']) if (system[k] !== undefined && JSON.stringify(system[k]) !== JSON.stringify(actor.system[k])) data[`system.${k}`] = system[k];
    if (dried.length) data['flags.mech-foundry.breached'] = (actor.flags?.['mech-foundry']?.breached ?? []).filter(l => !dried.includes(l));
  }
  return { data, minutes, parts: Math.round(parts * 100) / 100, used, results, notes, done };
}

/* ---------------- Rushed work ---------------- */

/** Where two states of a unit's data differ: [{ path, was }]; weapons are found by their id. */
function differences(a, b, path = [], out = []) {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a) && Array.isArray(b)) a.forEach((x, i) => { const j = x?.id ? b.findIndex(y => y?.id === x.id) : i; if (j >= 0) differences(x, b[j], [...path, x?.id ? `#${x.id}` : i], out); });
    else for (const k of Object.keys(a)) if (k in b) differences(a[k], b[k], [...path, k], out);
  } else if (a !== b) out.push({ path, was: a });
  return out;
}
function putBack(system, list) {
  for (const { path, was } of list) {
    let at = system;
    for (const k of path.slice(0, -1)) at = typeof k === 'string' && k[0] === '#' ? at?.find?.(x => x.id === k.slice(1)) : at?.[k];
    if (at) at[path.at(-1)] = was;
  }
}
/** The rolls of rushed work, as the unit goes into battle: { data, results, notes }, or null when there are none. What fails is broken again. */
export async function rushedRolls(actor, rolls = []) {
  const record = recordOf(actor), system = clone(actor.system), results = [], notes = [];
  if (!record.pending.length) return null;
  // The last work first: what an earlier one leaves is what it was before any of them.
  for (const p of [...record.pending].reverse()) {
    const r = await rolled("2d6");
    rolls.push(r);
    const ok = r.total >= p.tn, faulty = !ok && p.partial && p.tn - r.total <= p.partial;
    results.push({ label: p.name, mods: p.mods, tn: p.tn, total: r.total, dice: r.dice?.[0]?.results?.map(x => x.result) ?? [], success: ok || !!faulty });
    if (ok) continue;
    const of = p.key.replace(/^fault:/, '');
    if (faulty) { record.faults = record.faults.filter(f => f.key !== of); record.faults.push({ key: of, label: p.name, effect: p.effect, kind: p.kind, weaponId: p.weaponId, rank: p.rank, ways: p.ways, tech: p.tech, tons: p.tons }); notes.push(`${p.name}: not quite right, ${p.effect}.`); }
    else { putBack(system, p.undo); if (p.fault && !record.faults.some(f => f.key === of)) record.faults.push(p.fault); notes.push(`${p.name}: the rushed work gives out.`); }
  }
  record.pending = [];
  const data = { 'flags.mech-foundry.workshop': storeRecord(record) };
  for (const k of Object.keys(system)) if (JSON.stringify(system[k]) !== JSON.stringify(actor.system[k])) data[`system.${k}`] = system[k];
  return { data, results, notes };
}

/* ---------------- Jury-rigs ---------------- */

/** A fall, a skid or being out of control shakes what is rigged up: 7+ on 2D6 and it gives out. { data, results, notes }, or null without any. */
export async function shakeRigs(actor, rolls = []) {
  const record = recordOf(actor), rigs = record.faults.filter(f => f.rig), system = clone(actor.system), results = [], notes = [];
  if (!rigs.length) return null;
  for (const f of rigs) {
    const r = await rolled("2d6"), gone = r.total >= 7;
    rolls.push(r);
    results.push({ label: `${f.label}: does the jury-rig hold?`, mods: [], tn: 7, total: r.total, dice: r.dice?.[0]?.results?.map(x => x.result) ?? [], success: !gone, compare: 'under 7', out: gone ? 'gives out' : 'holds' });
    if (!gone) continue;
    putBack(system, f.rig);
    record.faults = record.faults.filter(x => x !== f);
    notes.push(`${f.label}: the jury-rig gives out.`);
  }
  const data = { 'flags.mech-foundry.workshop': storeRecord(record) };
  for (const k of Object.keys(system)) if (JSON.stringify(system[k]) !== JSON.stringify(actor.system[k])) data[`system.${k}`] = system[k];
  return { data, results, notes: notes.length ? notes : ['It all holds.'] };
}

/* ---------------- Faults ---------------- */

/** What faulty repairs do to a unit's rolls: 'toHit' (with a weapon: its own too), 'control' or 'piloting'. */
export function faultMods(actor, what, weapon = null) {
  const value = (actor?.flags?.['mech-foundry']?.workshop?.faults ?? []).reduce((t, f) => t + (what === 'weapon' ? (f.kind === 'weapon' && f.weaponId === weapon?.id ? 1 : 0) : f.kind === what ? 1 : f.kind === `${what}2` ? 2 : 0), 0);
  return value ? [{ key: what === 'weapon' ? 'weaponMod' : 'fault', label: 'Faulty repair', value, hint: 'Until it is replaced, or better technicians see to it' }] : [];
}
