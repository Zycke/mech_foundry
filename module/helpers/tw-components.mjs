/**
 * Weapons and components of units as things of their own: `component` items (compendium: data/unit-components.mjs), what is fitted
 * on a unit, and taking it off, putting it on and moving it by the rules for customization (Campaign Operations pp. 211-213).
 *
 * An item's system: { kind: 'weapon' | 'equipment' | 'heatSink' | 'jumpJet' | 'case' | 'part', techBase, tons, slots, fits: { mech, vehicle, aero,
 * proto, ba, ship }, minTons / maxTons (of the unit; 0: any), formula (sized for the unit: SIZED), quality, pod (made for an Omni), weapon (its
 * entry on a unit's sheet, with `name`, and `av` for a ship's bay) }. 'part': an engine, gyro, limb … that only replaces a lost one.
 *
 * Whether a design is legal is only checked against what changes: a unit has as much weight free as is entered for it (flag
 * `spareTons`, none by default), a 'Mech its empty critical slots, a fighter 5 weapons an arc, a vehicle its item slots. Armor, engines, gyros,
 * structure and turrets aren't changed here. Weapons aren't split over two locations.
 */
import { ammoMunition, catalogWeapons, rid, weaponEntry, weaponsNamed } from "./megamek-import.mjs";
import { bayRow, shortName } from "./megamek-import-ships.mjs";
import { gearFromNames } from "./tw-gear.mjs";
import { mechWeaponLocation } from "./tw-mech-locations.mjs";
import { isCapacitor } from "./tw-mech-gear.mjs";
import { meleeKind } from "./tw-melee.mjs";
import { MUNITIONS, munitionKeys } from "./tw-weapons.mjs";
import { keepLoad, perTon, roundName } from "./tw-supplies.mjs";

const num = (v) => Number(v) || 0, cents = (v) => Math.round(v * 100) / 100, clone = (v) => foundry.utils.deepClone(v);
const isClan = (t) => /clan/i.test(t ?? '');
export const FITS = { mech: 'mech', ground_vehicle: 'vehicle', aerospace_fighter: 'aero', small_craft: 'aero', protomech: 'proto', battle_armor: 'ba', naval_ship: 'ship' };
export const FIT_NAMES = { mech: "'Mechs", vehicle: 'Vehicles', aero: 'Fighters and small craft', proto: 'ProtoMechs', ba: 'Battle armor', ship: 'Large craft' };
export const KINDS = { weapon: 'Weapon', equipment: 'Equipment', heatSink: 'Heat sink', jumpJet: 'Jump jet', case: 'CASE', part: 'Replacement part' };
export const isComponent = (item) => item?.type === 'component';

/* ---------------- Equipment ---------------- */

const half = (t) => Math.ceil(t * 2 - 1e-6) / 2;
/** What is built for one unit: its tons and slots by the unit's tonnage. */
export const SIZED = {
  mascIS: (t) => ({ tons: Math.max(1, Math.round(t / 20)), slots: Math.max(1, Math.round(t / 20)) }), mascClan: (t) => ({ tons: Math.max(1, Math.round(t / 25)), slots: Math.max(1, Math.round(t / 25)) }),
  hatchet: (t) => ({ tons: Math.ceil(t / 15), slots: Math.ceil(t / 15) }), sword: (t) => ({ tons: half(t / 20), slots: Math.ceil(t / 15) }), mace: (t) => ({ tons: Math.ceil(t / 10), slots: Math.ceil(t / 10) }),
  claw: (t) => ({ tons: Math.ceil(t / 15), slots: Math.ceil(t / 15) }), lance: (t) => ({ tons: half(t / 20), slots: Math.ceil(t / 20) }), blade: (t) => ({ tons: half(t / 20) + 0.5, slots: Math.ceil(t / 20) + 1 })
};
const ALL = ['mech', 'vehicle', 'aero'], GROUND = ['mech', 'vehicle'];
/** [name, Clan-made, tons, slots, fits, more]. A name is what the rules find it by on a sheet (tw-gear.mjs, tw-melee.mjs …). */
const EQUIPMENT = [
  ['Guardian ECM Suite', 0, 1.5, 2, ALL], ['Clan ECM Suite', 1, 1, 1, [...ALL, 'proto']], ['Angel ECM Suite', 0, 2, 2, ALL], ['Watchdog CEWS', 1, 1.5, 2, GROUND],
  ['Beagle Active Probe', 0, 1.5, 2, ALL], ['Clan Active Probe', 1, 1, 1, [...ALL, 'proto']], ['Light Active Probe', 1, 0.5, 1, [...ALL, 'proto']], ['Bloodhound Active Probe', 0, 2, 3, GROUND],
  ['C3 Slave', 0, 1, 1, ALL], ['Improved C3 Computer', 0, 2.5, 2, ALL], ['Artemis IV FCS', 0, 1, 1, ALL], ['Artemis IV FCS', 1, 1, 1, ALL], ['Artemis V FCS', 1, 1.5, 2, ALL], ['PPC Capacitor', 0, 1, 1, GROUND],
  ['Targeting Computer', 0, 1, 1, ALL, { formula: 'tc' }], ['Targeting Computer', 1, 1, 1, ALL, { formula: 'tc' }], ['MASC', 0, 0, 0, ['mech'], { formula: 'mascIS' }], ['MASC', 1, 0, 0, ['mech'], { formula: 'mascClan' }],
  ['Supercharger', 0, 1, 1, GROUND, { notes: 'It weighs a tenth of the engine, rounded up to half a ton: enter it.' }], ['Mine Sweeper', 0, 3, 1, ['vehicle']],
  ['Hatchet', 0, 0, 0, ['mech'], { formula: 'hatchet', arms: true }], ['Sword', 0, 0, 0, ['mech'], { formula: 'sword', arms: true }], ['Mace', 0, 0, 0, ['mech'], { formula: 'mace', arms: true }], ['Claw', 0, 0, 0, ['mech'], { formula: 'claw', arms: true }],
  ['Lance', 0, 0, 0, ['mech'], { formula: 'lance', arms: true }], ['Retractable Blade', 0, 0, 0, ['mech'], { formula: 'blade', arms: true }], ['Flail', 0, 5, 4, ['mech'], { arms: true }], ['Chain Whip', 0, 3, 2, ['mech'], { arms: true }], ['Wrecking Ball', 0, 4, 5, ['mech']]
];
const fitsOf = (list) => Object.fromEntries(Object.keys(FIT_NAMES).map(k => [k, list.includes(k)]));
const IMG = { weapon: 'icons/weapons/guns/gun-pistol-flintlock-metal.webp', equipment: 'icons/commodities/tech/cog-brass.webp', heatSink: 'icons/tools/laboratory/vial-blue.webp', jumpJet: 'icons/weapons/thrown/bomb-timed-red.webp', case: 'icons/svg/shield.svg', part: 'icons/tools/hand/hammer-and-nail.webp', melee: 'icons/weapons/axes/axe-battle-worn.webp' };
/** A component item's data. */
export function component(name, kind, { clan = false, tons = 0, slots = 1, fits = [], ...more } = {}) {
  return { name, type: 'component', img: more.img ?? IMG[kind], system: { description: '', kind, techBase: clan ? 'Clan' : 'Inner Sphere', tons, slots, fits: fitsOf(fits), minTons: 0, maxTons: 0, formula: '', part: '', quality: 'D', pod: false, arms: false, weapon: {}, notes: '', ...Object.fromEntries(Object.entries(more).filter(([k]) => k !== 'img')) } };
}
const titled = (name, clan) => clan && !/clan/i.test(name) ? `${name} (Clan)` : name;
const equipment = ([name, clan, tons, slots, fits, more = {}]) => component(titled(name, clan), 'equipment', { clan: !!clan, tons, slots, fits, ...(meleeKind(name) ? { img: IMG.melee } : {}), part: name, ...more });
const JETS = [[10, 55, 0.5], [60, 85, 1], [90, 200, 2]];
const jet = (improved, [min, max, tons]) => component(`${improved ? 'Improved ' : ''}Jump Jet, ${max > 100 ? `${min} t and more` : `up to ${max} t`}`, 'jumpJet', { tons: tons * (improved ? 2 : 1), slots: improved ? 2 : 1, fits: ['mech'], minTons: min, maxTons: max, part: improved ? 'Improved Jump Jet' : 'Jump Jet' });
const sink = (double, clan) => component(double ? titled('Double Heat Sink', clan) : 'Heat Sink', 'heatSink', { clan: double && clan, tons: 1, slots: double ? clan ? 2 : 3 : 1, fits: ['mech', 'aero'], part: double ? 'double' : 'single' });
const caseOf = (two, clan) => component(titled(two ? 'CASE II' : 'CASE', clan), 'case', { clan, tons: two ? clan ? 0.5 : 1 : clan ? 0 : 0.5, slots: two || !clan ? 1 : 0, fits: two ? ['mech'] : ALL, part: two ? 'CASE II' : 'CASE' });
/** All but the weapons, as the compendium has them. */
export const equipmentItems = () => [...EQUIPMENT.map(equipment), ...JETS.map(j => jet(false, j)), ...JETS.map(j => jet(true, j)), sink(false), sink(true, false), sink(true, true), caseOf(false, false), caseOf(false, true), caseOf(true, false), caseOf(true, true)];
/** What is part of a 'Mech's frame, or has rules this doesn't know. */
const BUILT_IN = /TSM|triple[\s-]?strength|shield|conversion|tracks|avionics|landing\s*gear|signature|modular\s*armor|\bAES\b|ISAES|CLAES|actuator|turret|radical|spikes|booster:|nova|harjel|blue\s*shield|sealing|partial\s*wing|talon/i;
const same = (a, b) => a.replace(/\W/g, '').toLowerCase() === b.replace(/\W/g, '').toLowerCase();
/** The equipment a slot's name on a 'Mech stands for ("ISGuardianECM"), as [row] of EQUIPMENT, or null. */
function equipmentNamed(name, clan) {
  const n = String(name ?? ''), of = (x) => EQUIPMENT.filter(e => e[0] === x).sort((a, b) => (!!b[1] === clan) - (!!a[1] === clan))[0] ?? null, exact = EQUIPMENT.find(e => same(e[0], n));
  if (exact) return of(exact[0]);
  if (/artemis/i.test(n)) return of(/\bV\b|artemisv(?!i)/i.test(n) && !/iv/i.test(n) ? 'Artemis V FCS' : 'Artemis IV FCS');
  if (isCapacitor({ name: n })) return of('PPC Capacitor');
  const k = meleeKind(n), melee = k && EQUIPMENT.find(e => meleeKind(e[0]) === k);
  if (melee) return melee;
  const { gear } = gearFromNames([n]);
  const found = ownGear(gear)[0]?.row;
  return found ? of(found[0]) : null;
}
const GEAR = { ecm: { guardian: 'Guardian ECM Suite', clan: 'Clan ECM Suite', angel: 'Angel ECM Suite', watchdog: 'Watchdog CEWS' }, probe: { beagle: 'Beagle Active Probe', clan: 'Clan Active Probe', light: 'Light Active Probe', bloodhound: 'Bloodhound Active Probe' }, c3: { slave: 'C3 Slave', c3i: 'Improved C3 Computer' }, masc: { true: 'MASC' }, supercharger: { true: 'Supercharger' }, tc: { true: 'Targeting Computer' }, sweeper: { true: 'Mine Sweeper' } };
/** The equipment in a unit's gear record: [{ key, row }]. */
const ownGear = (gear, clan = false) => Object.entries(GEAR).flatMap(([key, names]) => { const name = names[String(gear?.[key] || '')]; return name ? [{ key, row: EQUIPMENT.filter(e => e[0] === name).sort((a, b) => (!!b[1] === clan) - (!!a[1] === clan))[0] }] : []; });

/* ---------------- Weapons ---------------- */

/** What a weapon's entry on a sheet has that belongs to the unit or the battle, not to the weapon. */
const NOT_ITS_OWN = new Set(['id', 'location', 'arc', 'ammo', 'clusterAmmo', 'load', 'destroyed', 'jammed', 'spent', 'acHit', 'capCharge', 'malfunction', 'guidance', 'capacitor', 'support', 'dwp', ...Object.values(MUNITIONS).map(m => m.field)]);
const protoTube = (w) => w.ba && w.clan && w.cluster > 0 && num(w.tons) >= 0.2 * w.cluster - 1e-6 && /^(LRM|LRT|SRM|SRT|Streak)/i.test(w.name);
const itemName = (w) => titled(`${shortName(w.name)}${protoTube(w) ? ' (ProtoMech)' : w.ba && !/\[|battle armor|^BA /i.test(w.name) ? ' (battle armor)' : ''}`, w.clan);
/** A weapon of the catalog as an item. */
export function weaponItem(w) {
  const { id, location, ...entry } = weaponEntry(w, ''), rounds = w.rounds;
  if (rounds) Object.assign(entry, { ammoType: rounds.name, shotsPerTon: rounds.shots });
  const fits = w.capital ? ['ship'] : protoTube(w) ? ['proto'] : w.ba ? ['ba'] : ['mech', 'vehicle', 'aero', 'ship', ...(w.clan ? ['proto'] : [])];
  return component(itemName(w), 'weapon', { clan: w.clan, tons: num(w.tons), slots: w.slots, fits, weapon: { ...entry, ...((w.av ?? []).some(Boolean) ? { av: [...w.av] } : {}) } });
}
/** The catalog's weapon that an entry on a sheet is, by its name and its numbers; null for one made by hand. */
function weaponOf(w, clan, ba = false) {
  const list = weaponsNamed(w.name).filter(x => x.ba === ba || (!ba && protoTube(x))), fit = (x) => (x.l === num(w.rangeL)) * 4 + (x.heat === num(w.heat)) * 2 + (x.clan === (w.techBase ? isClan(w.techBase) : clan)) * 3;
  return [...list].sort((a, b) => fit(b) - fit(a))[0] ?? null;
}
/** A weapon on a sheet as an item. */
export function fittedWeapon(w, clan, ba = false) {
  const row = weaponOf(w, clan, ba), own = Object.fromEntries(Object.entries(w).filter(([k]) => !NOT_ITS_OWN.has(k)));
  const item = row ? weaponItem(row) : component(w.name || 'Weapon', 'weapon', { clan, tons: 1, slots: 1, fits: ba ? ['ba'] : ['mech', 'vehicle', 'aero'] });
  Object.assign(item.system.weapon, own);
  if (num(w.tons)) item.system.tons = num(w.tons);
  return item;
}

/* ---------------- 'Mechs: slots ---------------- */

const CODE = { head: 'HD', ct: 'CT', lt: 'LT', rt: 'RT', la: 'LA', ra: 'RA', ll: 'LL', rl: 'RL' };
const MECH = { head: 'Head', ct: 'Center Torso', lt: 'Left Torso', rt: 'Right Torso', la: 'Left Arm', ra: 'Right Arm', ll: 'Left Leg', rl: 'Right Leg' };
const FIXED = new Set(['actuator', 'engine', 'gyro', 'sensors', 'lifeSupport', 'cockpit']);
const SIZE = (loc) => ['head', 'll', 'rl'].includes(loc) ? 6 : 12;
const blank = (x) => !x || (x.type === 'empty' && !x.name), filler = (x) => x?.type === 'empty' && !!x.name;
/** Does the 'Mech have its critical slots filled in? */
const slotted = (s) => Object.values(s.critSlots ?? {}).some(l => l?.length);
const blanks = (s, loc) => { const l = s.critSlots?.[loc] ?? []; return l.filter(blank).length + Math.max(0, SIZE(loc) - l.length); };
/** Free slots of a location; Endo Steel and Ferro-Fibrous make room if there is some elsewhere. */
export function freeSlots(s, loc) { return blanks(s, loc) + Math.min((s.critSlots?.[loc] ?? []).filter(filler).length, Object.keys(CODE).reduce((t, l) => t + (l === loc ? 0 : blanks(s, l)), 0)); }
/** Things together, then structure and armor, then what is empty; engine, actuators and the like stay. */
function repack(s, loc) {
  const l = s.critSlots[loc] ??= []; while (l.length < SIZE(loc)) l.push({ name: '', type: 'empty', hit: false });
  const rest = l.filter(x => !(x && FIXED.has(x.type))), things = rest.filter(x => !blank(x) && !filler(x)), next = [...things, ...rest.filter(filler), ...rest.filter(blank)][Symbol.iterator]();
  s.critSlots[loc] = l.map(x => x && FIXED.has(x.type) ? x : next.next().value ?? { name: '', type: 'empty', hit: false });
}
function fill(s, loc, list) {
  repack(s, loc);
  const need = list.length - blanks(s, loc);
  for (let i = 0; i < need; i++) { // structure moves to where there is room
    const to = Object.keys(CODE).find(l => l !== loc && blanks(s, l) > 0), at = s.critSlots[loc].findIndex(filler);
    if (!to || at < 0) break;
    repack(s, to);
    s.critSlots[to][s.critSlots[to].findIndex(blank)] = s.critSlots[loc][at];
    s.critSlots[loc][at] = { name: '', type: 'empty', hit: false };
    repack(s, to);
  }
  for (const x of list) { const i = s.critSlots[loc].findIndex(blank); if (i >= 0) s.critSlots[loc][i] = x; }
  repack(s, loc);
}
const clear = (s, test) => { for (const loc of Object.keys(s.critSlots ?? {})) { let any = false; s.critSlots[loc] = (s.critSlots[loc] ?? []).map((x, i) => x && test(x, loc, i) ? (any = true, { name: '', type: 'empty', hit: false }) : x); if (any) repack(s, loc); } };
const isDouble = (s) => /double|laser/i.test(s.heatSinks?.type ?? '');
const engineSinks = (s) => Math.max(0, num(s.heatSinks?.count) - new Set(Object.values(s.critSlots ?? {}).flat().filter(x => x?.type === 'heatSink' && !x.hit).map(x => x.name)).size);

/* ---------------- What is fitted ---------------- */

/** The weapons that share ammunition with this one. */
const pool = (s, w) => String(w.ammoType ?? '').trim() ? (s.weapons ?? []).filter(x => x.ammoType === w.ammoType && num(x.shotsPerTon) === num(w.shotsPerTon) && !x.oneShot) : [];
const fieldOf = (key) => key === 'cluster' ? 'clusterAmmo' : key ? MUNITIONS[key].field : 'ammo';
const keyOf = (name) => /cluster/i.test(name) && /\bLB|lbx/i.test(name) ? 'cluster' : ammoMunition(name) ?? '';
const roundsOf = (w) => ['', ...(/\bLB\b.*X|lb-?x/i.test(w.name) ? ['cluster'] : []), ...munitionKeys(w)];
/** Change how many shots a pool's bins hold; returns the shots that are over then. */
function resize(s, w, key, shots) {
  const users = pool(s, w), field = fieldOf(key);
  for (const x of users) keepLoad(x);
  const load = Math.max(0, users.reduce((t, x) => t + num(x.load?.[field]), 0) + shots), have = users.reduce((t, x) => t + num(x[field]), 0), left = Math.min(have, load), share = (n, i) => Math.floor(n / users.length) + (i < n % users.length ? 1 : 0);
  users.forEach((x, i) => { (x.load ??= {})[field] = share(load, i); x[field] = share(left, i); });
  return have - left;
}
const words = (k) => String(k).replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());

/**
 * What a unit carries that can be taken off: [{ key, kind, name, loc (its place), tons (null: not known), slots, down (destroyed), fixed (why it stays), item }].
 * kind 'bin': a ton of ammunition space (no item).
 */
export function fitted(actor) {
  const s = actor.system, out = [], type = actor.type, clan = isClan(s.techBase), add = (key, kind, name, loc, o) => { if (o.item) o.item.system.fits[FITS[type]] = true; out.push({ key, kind, name, loc, tons: 0, slots: 0, down: false, fixed: '', ...o }); };
  if (type === 'naval_ship') {
    for (const row of s.weapons ?? []) for (const { name, n, w } of bayWeapons(row, clan)) for (let i = 0; i < n; i++) {
      const item = w ? weaponItem(w) : null;
      add(`s:${row.id}:${name}:${i}`, 'weapon', name, row.arc, { tons: item?.system.tons ?? null, item, down: !!row.destroyed, fixed: !w ? 'not in the catalog' : /AR10/i.test(name) ? 'its bay depends on its missiles' : '' });
    }
    return out;
  }
  const mech = type === 'mech' && slotted(s), all = Object.entries(s.critSlots ?? {}).flatMap(([loc, l]) => (l ?? []).map((x, i) => ({ loc, x, i }))).filter(a => a.x), inBins = new Set();
  for (const w of s.weapons ?? []) {
    if (w.ap && !num(w.damage)) continue;
    const own = all.filter(a => a.x.type === 'weapon' && a.x.weaponId === w.id), item = fittedWeapon(w, clan, type === 'battle_armor');
    add(`w:${w.id}`, 'weapon', w.name, type === 'mech' ? mechWeaponLocation(w) ?? '' : String(w.location ?? '').replace(/\s*\((r|rear)\)\s*$/i, ''), { tons: item.system.tons, slots: own.length || (mech ? 0 : item.system.slots), down: !!w.destroyed || own.some(a => a.x.hit), item, weaponId: w.id, rear: /\((r|rear)\)\s*$/i.test(w.location ?? '') });
  }
  if (mech) {
    for (const { loc, x, i } of all) if (x.type === 'ammo') { const w = (s.weapons ?? []).find(y => y.id === x.weaponId); if (w) for (const y of pool(s, w)) inBins.add(y.id); add(`a:${loc}:${i}`, 'bin', w ? roundName(w, keyOf(x.name ?? '')) : x.name || 'Ammunition', loc, { tons: /half/i.test(x.name) ? 0.5 : 1, slots: 1, down: !!x.hit, weaponId: x.weaponId ?? '', round: keyOf(x.name ?? '') }); }
    const groups = new Map();
    for (const { loc, x, i } of all) if (['heatSink', 'equipment', 'case', 'jumpJet'].includes(x.type)) {
      // Two slots to an improved jump jet or an Artemis V; one to other jump jets and capacitors; else a name is one thing.
      const size = x.type === 'jumpJet' ? /improved/i.test(x.name) ? 2 : 1 : /artemis/i.test(x.name) ? /iv/i.test(x.name) ? 1 : 2 : isCapacitor(x) ? 1 : 0, run = `${loc}|${x.type}|${x.name}`, n = groups.get(run)?.at(-1);
      if (!n || (size && n.at.length >= size)) groups.set(run, [...(groups.get(run) ?? []), { loc, x, at: [i], down: !!x.hit }]); else { n.at.push(i); n.down ||= !!x.hit; }
    }
    const spread = new Map(); for (const g of [...groups.values()].flat()) if (g.x.type === 'equipment') spread.set(g.x.name, new Set([...(spread.get(g.x.name) ?? []), g.loc]));
    for (const g of [...groups.values()].flat()) {
      const { x, loc } = g, base = { slots: g.at.length, down: g.down, at: g.at };
      if (x.type === 'heatSink') add(`h:${loc}:${g.at[0]}`, 'heatSink', isDouble(s) ? 'Double Heat Sink' : 'Heat Sink', loc, { ...base, tons: 1, item: sink(isDouble(s), g.at.length === 2) });
      else if (x.type === 'jumpJet') { const item = jet(/improved/i.test(x.name), JETS.find(j => num(s.tonnage) <= j[1]) ?? JETS[2]); add(`j:${loc}:${g.at[0]}`, 'jumpJet', x.name || 'Jump Jet', loc, { ...base, tons: item.system.tons, item }); }
      else if (x.type === 'case') { const two = /ii/i.test(x.name), item = caseOf(two, two && clan); add(`c:${loc}`, 'case', x.name || 'CASE', loc, { ...base, tons: item.system.tons, item }); }
      else {
        const row = equipmentNamed(x.name, clan), item = row ? size(equipment(row), s, g.at.length) : component(x.name || 'Equipment', 'equipment', { clan, tons: 0, slots: g.at.length, fits: ['mech'], part: x.name });
        item.system.slots = g.at.length;
        add(`e:${loc}:${g.at[0]}`, 'equipment', x.name || 'Equipment', loc, { ...base, tons: row ? item.system.tons : null, item, fixed: !row && spread.get(x.name).size > 1 || BUILT_IN.test(x.name) ? 'built into the \'Mech' : '' });
      }
    }
    const inside = engineSinks(s);
    if (inside > 0) add('h:engine', 'heatSink', `Heat sinks in the engine (${inside})`, 'engine', { tons: num(s.heatSinks.count) > 10 ? 1 : 0, item: sink(isDouble(s), clan), fixed: num(s.heatSinks.count) <= 10 ? 'at least 10 stay' : '' });
  } else {
    for (const { key, row } of ownGear(s.gear, clan)) { const item = size(equipment(row), s); add(`g:${key}`, 'equipment', row[0], '', { tons: item.system.tons, slots: 1, down: !!s.gear?.destroyed?.[key], item }); }
    if (['aerospace_fighter', 'small_craft'].includes(type) && num(s.heatSinks?.count)) add('h:engine', 'heatSink', `Heat sinks (${s.heatSinks.count})`, 'engine', { tons: num(s.heatSinks.count) > 10 ? 1 : 0, item: sink(isDouble(s), clan), fixed: num(s.heatSinks.count) <= 10 ? 'at least 10 stay' : '' });
    if (s.hasCASE && !clan) add('c:', 'case', 'CASE', '', { tons: 0.5, slots: 1, item: caseOf(false, false) });
  }
  // Ammunition that no slot stands for.
  const done = new Set(inBins);
  for (const w of s.weapons ?? []) {
    if (done.has(w.id) || !num(w.shotsPerTon) || !pool(s, w).length || type === 'battle_armor') continue;
    const users = pool(s, w); users.forEach(x => done.add(x.id));
    for (const key of roundsOf(w)) { const ton = perTon(w, key), shots = users.reduce((t, x) => t + num(x.load?.[fieldOf(key)] ?? x[fieldOf(key)]), 0); for (let i = 0; ton && i < Math.ceil(shots / ton); i++) add(`b:${w.id}:${key}:${i}`, 'bin', roundName(w, key), type === 'mech' ? '' : 'Body', { tons: 1, slots: 1, weaponId: w.id, round: key }); }
  }
  return out;
}

/** Equipment built for one unit gets its size: for a unit ({ tonnage }), or as many slots as it has there. */
export function size(item, unit, slots = 0) {
  const f = SIZED[item.system.formula], t = num(unit?.tonnage);
  if (f && t) { Object.assign(item.system, f(t), { minTons: t, maxTons: t }); if (!/\d t\)$/.test(item.name)) item.name = `${item.name} (for ${t} t)`; }
  else if (item.system.formula === 'tc' && slots) Object.assign(item.system, { tons: slots, slots });
  return item;
}

/* ---------------- Large craft: bays ---------------- */

let byShort = null;
/** The weapons in a bay's row on a ship's sheet: [{ name, n, w (the catalog's, or null) }]. */
export function bayWeapons(row, clan) {
  byShort ??= catalogWeapons().filter(w => !w.ba).reduce((m, w) => m.set(shortName(w.name), [...(m.get(shortName(w.name)) ?? []), w]), new Map());
  return String(row.name ?? '').split(/,\s*/).filter(Boolean).map(t => { const m = /^(?:(\d+)\s*[×x]\s*)?(.*)$/.exec(t.trim()), plain = m[2].replace(/\s*\(Artemis IV\)$/, ''), list = byShort.get(plain) ?? []; return { name: m[2], n: num(m[1]) || 1, w: list.find(w => w.clan === clan) ?? list[0] ?? null, artemis: plain !== m[2] }; });
}
/** A bay's row with other weapons in it; its ammunition, name in the arc and effects stay. */
function setBay(row, list) {
  const made = bayRow({ weapons: list.flatMap(x => Array.from({ length: x.n }, () => ({ w: x.w, artemis: !!x.artemis }))), ammo: [], capital: list[0]?.w.capital }, row.arc), { id, ammo, arc, ...rest } = made;
  Object.assign(row, rest);
  return row;
}

/* ---------------- Off, on ---------------- */

/** Take something off, on a copy of the unit's system: { item (null: scrap, or none), ammo: [{ name, tons }] that comes out with it }. */
export function takeOff(type, s, f) {
  const out = { item: f.down ? null : f.item ?? null, ammo: [] }, spill = (w, key, shots) => { const ton = perTon(w, key); if (shots > 0 && ton) out.ammo.push({ name: roundName(w, key), tons: cents(shots / ton) }); };
  if (type === 'naval_ship') {
    const [, id, name] = f.key.split(':'), row = s.weapons.find(x => x.id === id), list = row ? bayWeapons(row, isClan(s.techBase)) : [], it = list.find(x => x.name === name);
    if (it) { it.n--; const left = list.filter(x => x.n > 0); if (left.length) setBay(row, left); else s.weapons.splice(s.weapons.indexOf(row), 1); }
    return out;
  }
  if (f.kind === 'weapon') {
    const w = s.weapons.find(x => x.id === f.weaponId), users = pool(s, w).filter(x => x !== w);
    // The bins stay for others of its kind; else what is in them comes out.
    if (users.length) { keepLoad(w); for (const key of roundsOf(w)) { const k = fieldOf(key); if (num(w.load?.[k])) { keepLoad(users[0]); users[0].load[k] = num(users[0].load[k]) + num(w.load[k]); users[0][k] = num(users[0][k]) + num(w[k]); resize(s, users[0], key, 0); } } }
    else if (num(w.shotsPerTon)) for (const key of roundsOf(w)) spill(w, key, num(w[fieldOf(key)]));
    s.weapons.splice(s.weapons.indexOf(w), 1);
    if (users.length) for (const x of Object.values(s.critSlots ?? {}).flat()) if (x?.type === 'ammo' && x.weaponId === w.id) x.weaponId = users[0].id;
    clear(s, (x) => x.type === 'weapon' && x.weaponId === w.id);
  } else if (f.kind === 'bin') {
    const w = s.weapons.find(x => x.id === f.weaponId);
    if (w && pool(s, w).length) spill(w, f.round, resize(s, w, f.round, -Math.round(perTon(w, f.round) * f.tons)));
    if (f.key.startsWith('a:')) { const [, loc, i] = f.key.split(':'); clear(s, (_x, l, k) => l === loc && k === Number(i)); }
  } else if (f.kind === 'heatSink') {
    if (!f.down) s.heatSinks.count = Math.max(0, num(s.heatSinks.count) - 1);
    if (f.at) clear(s, (_x, l, k) => l === f.loc && f.at.includes(k));
  } else if (f.kind === 'case') { if (f.at) clear(s, (_x, l, k) => l === f.loc && f.at.includes(k)); else s.hasCASE = false; }
  else {
    if (f.at) clear(s, (_x, l, k) => l === f.loc && f.at.includes(k)); else { const key = f.key.slice(2); s.gear[key] = typeof s.gear[key] === 'boolean' ? false : ''; if (s.gear.destroyed) s.gear.destroyed[key] = false; }
    if (f.kind === 'jumpJet' && num(s.movement?.jump)) s.movement.jump = num(s.movement.jump) - 1;
    if (/artemis/i.test(f.name)) { const w = s.weapons.find(x => /^artemis/.test(x.guidance ?? '') && mechWeaponLocation(x) === f.loc); if (w) w.guidance = ''; }
  }
  return out;
}

const VEHICLE = ['Front', 'Left', 'Right', 'Rear', 'Turret'], AERO = ['Nose', 'Left Wing', 'Right Wing', 'Aft'], PROTO = { Torso: [2, 2], 'Right Arm': [1, 0.5], 'Left Arm': [1, 0.5], 'Main Gun': [1, Infinity] };
/** Where on a unit a component may go: [{ key, label, free (slots; null: not counted) }]. `arcs`: a ship's. */
export function placesFor(actor, item, arcs = []) {
  const s = actor.system, c = item.system, type = actor.type;
  if (type === 'naval_ship') return arcs.map(a => ({ key: a.key, label: a.label, free: null }));
  if (type === 'mech') {
    const ok = c.kind === 'jumpJet' ? ['ct', 'lt', 'rt', 'll', 'rl'] : c.arms ? ['la', 'ra'] : c.kind === 'case' && c.part === 'CASE' && !isClan(c.techBase) ? ['lt', 'rt', 'ct'] : Object.keys(CODE), inside = c.kind === 'heatSink' && engineRoom(s) > 0;
    return [...(inside ? [{ key: 'engine', label: `In the engine`, free: engineRoom(s) }] : []), ...ok.map(l => ({ key: l, label: MECH[l], free: slotted(s) ? freeSlots(s, l) : null }))];
  }
  if (c.kind !== 'weapon') return [{ key: c.kind === 'heatSink' ? 'engine' : '', label: 'In the hull', free: null }];
  if (type === 'ground_vehicle') return VEHICLE.filter(l => l !== 'Turret' || s.hasTurret).map(l => ({ key: l, label: l, free: null }));
  if (type === 'protomech') return Object.keys(PROTO).filter(l => l !== 'Main Gun' || num(s.armor?.mainGun?.max) || num(s.structure?.mainGun?.max)).map(l => ({ key: l, label: l, free: PROTO[l][0] - (s.weapons ?? []).filter(w => w.location === l).length }));
  if (type === 'battle_armor') return [['arm', 'Arm'], ['body', 'Body'], ['turret', 'Turret']].map(([key, label]) => ({ key, label, free: null }));
  return AERO.map(l => ({ key: l, label: l, free: 5 - (s.weapons ?? []).filter(w => String(w.location ?? '').startsWith(l)).length }));
}
const engineRoom = (s) => Math.max(0, Math.floor(num(s.engineRating) / 25) - engineSinks(s));
export const placeName = (type, loc, arcs = []) => type === 'mech' ? MECH[loc] ?? (loc === 'engine' ? 'the engine' : '') : arcs.find(a => a.key === loc)?.label ?? (loc === 'engine' ? '' : words(loc));

/** Why a component can't go there, or ''. `anyway` leaves room out. */
export function noFit(type, s, item, loc) {
  const c = item.system, t = num(s.tonnage), n = type === 'mech' && t > 100 ? Math.ceil(c.slots / 2) : c.slots;
  if (c.kind === 'part') return `${item.name} only replaces a lost one: use it on the Repairs page.`;
  if (!c.fits?.[FITS[type]]) return `${item.name} isn't made for ${FIT_NAMES[FITS[type]].toLowerCase().replace("'mechs", "'Mechs").replace('protomechs', 'ProtoMechs')}.`;
  if ((num(c.minTons) && t < c.minTons) || (num(c.maxTons) && t > c.maxTons)) return `${item.name} is made for units of ${c.minTons === c.maxTons ? c.minTons : `${c.minTons}–${c.maxTons}`} t.`;
  if (c.kind === 'heatSink' && (c.part === 'double') !== isDouble(s)) return `Its heat sinks are ${isDouble(s) ? 'double' : 'single'}: all have to be of one kind.`;
  if (type === 'mech' && slotted(s)) {
    if (loc === 'engine') return engineRoom(s) > 0 ? '' : 'There is no more room for heat sinks in the engine.';
    if (num(s.structure?.[loc]?.max) > 0 && num(s.structure[loc].value) <= 0) return `Its ${MECH[loc].toLowerCase()} is gone.`;
    if (n > freeSlots(s, loc)) return `${item.name} takes ${n} critical slot${n === 1 ? '' : 's'}: ${freeSlots(s, loc)} free in the ${MECH[loc].toLowerCase()}.`;
  }
  if (['aerospace_fighter', 'small_craft'].includes(type) && c.kind === 'weapon' && (s.weapons ?? []).filter(w => String(w.location ?? '').startsWith(loc)).length >= 5) return `Five weapons are all that fit in the ${loc.toLowerCase()}.`;
  if (type === 'ground_vehicle' && (s.weapons ?? []).length + ownGear(s.gear).length >= 5 + Math.floor(t / 5)) return `All its ${5 + Math.floor(t / 5)} item slots are taken.`;
  if (type === 'protomech' && c.kind === 'weapon' && t < 10) { const [most, tons] = PROTO[loc] ?? [0, 0], in_ = (s.weapons ?? []).filter(w => w.location === loc); if (in_.length >= most) return `There is no more room in the ${loc.toLowerCase()}.`; if (c.tons + in_.reduce((x, w) => x + fittedWeapon(w, true).system.tons, 0) > tons) return `The ${loc.toLowerCase()} holds ${tons} t.`; }
  if (type !== 'mech' && c.kind === 'equipment') { const { gear } = gearFromNames([c.part || item.name]), key = ownGear(gear)[0]?.key; if (key && s.gear?.[key]) return `It has one already.`; }
  if (/capacitor/i.test(c.part) && !(s.weapons ?? []).some(w => /PPC/i.test(w.name) && !w.capacitor && (type !== 'mech' || mechWeaponLocation(w) === loc))) return 'A capacitor goes with a PPC in the same place.';
  if (/artemis/i.test(c.part) && !artemisWeapon(type, s, loc)) return 'There is no launcher without fire control there.';
  return '';
}
const artemisWeapon = (type, s, loc) => (s.weapons ?? []).find(w => /\b(LRM|SRM|MML)\b/i.test(w.name) && !/streak/i.test(w.name) && !/^artemis/.test(w.guidance ?? '') && (type !== 'mech' || mechWeaponLocation(w) === loc));

/** Put a component on, on a copy of the unit's system. Returns the new weapon's id, if it is one. */
export function putOn(type, s, item, loc, { rear = false } = {}) {
  const c = item.system, clan = isClan(c.techBase), n = type === 'mech' && num(s.tonnage) > 100 ? Math.ceil(c.slots / 2) : c.slots, slots = (name, kind, more = {}) => Array.from({ length: n }, () => ({ name, type: kind, hit: false, ...more })), withSlots = type === 'mech' && slotted(s);
  // Of the other tech base: it is a mixed unit now.
  if (type !== 'battle_armor' && clan !== isClan(s.techBase) && !/mixed/i.test(s.techBase ?? '') && !['Heat Sink'].includes(item.name)) s.techBase = `Mixed (${isClan(s.techBase) ? 'Clan' : 'IS'} Chassis)`;
  s.weapons ??= [];
  if (c.kind === 'weapon') {
    const { av, ...entry } = clone(c.weapon ?? {}), id = rid();
    if (type === 'naval_ship') {
      const w = weaponsNamed(entry.name ?? item.name).find(x => !x.ba && x.clan === clan) ?? weaponsNamed(entry.name ?? item.name).find(x => !x.ba) ?? { name: entry.name ?? item.name, heat: num(entry.heat), av: av ?? [0, 0, 0, 0], capital: !!entry.capital, clan };
      const bay = s.weapons.find(r => r.arc === loc && !r.destroyed && !!r.capital === !!w.capital && bayWeapons(r, clan).length === 1 && bayWeapons(r, clan)[0].name === shortName(w.name));
      if (bay) { const list = bayWeapons(bay, clan); list[0].n++; list[0].w = w; setBay(bay, list); return bay.id; }
      const row = bayRow({ weapons: [{ w, artemis: false }], ammo: [], capital: w.capital }, loc); s.weapons.push(row);
      return row.id;
    }
    s.weapons.push({ ammoType: '', shotsPerTon: 0, ...entry, id, name: entry.name || item.name, location: type === 'mech' ? `${CODE[loc] ?? ''}${rear ? ' (R)' : ''}` : `${loc}${rear && type !== 'battle_armor' ? ' (rear)' : ''}`, ammo: 0, load: { ammo: 0 }, tons: c.tons, techBase: c.techBase });
    if (withSlots) fill(s, loc, slots(entry.name || item.name, 'weapon', { weaponId: id }));
    // One of a kind that is there shares its bins.
    const w = s.weapons.at(-1); if (pool(s, w).length > 1) for (const key of roundsOf(w)) if (pool(s, w).some(x => num(x.load?.[fieldOf(key)] ?? x[fieldOf(key)]))) resize(s, w, key, 0);
    return id;
  }
  if (c.kind === 'heatSink') {
    s.heatSinks.count = num(s.heatSinks.count) + 1;
    if (withSlots && loc !== 'engine') { const used = new Set(Object.values(s.critSlots).flat().map(x => x?.name)); let k = 1; while (used.has(`${c.part === 'double' ? 'Double ' : ''}Heat Sink #${k}`)) k++; fill(s, loc, slots(`${c.part === 'double' ? 'Double ' : ''}Heat Sink #${k}`, 'heatSink')); }
  } else if (c.kind === 'jumpJet') { s.movement.jump = num(s.movement?.jump) + 1; if (withSlots) fill(s, loc, slots(c.part || 'Jump Jet', 'jumpJet')); }
  else if (c.kind === 'case') { if (type !== 'mech') s.hasCASE = true; else if (c.slots && withSlots) fill(s, loc, slots(c.part || 'CASE', 'case')); else s.caseLocations = [...new Set([...(Array.isArray(s.caseLocations) ? s.caseLocations : []), loc])]; }
  else {
    const name = c.part || item.name.replace(/\s*\((Clan|for \d+ t)\)/g, '');
    if (/artemis/i.test(name)) { const w = artemisWeapon(type, s, loc); if (w) w.guidance = /\bV\b/.test(name) ? 'artemis5' : 'artemis4'; }
    if (/capacitor/i.test(name) && type !== 'mech') { const w = s.weapons.find(x => /PPC/i.test(x.name) && !x.capacitor); if (w) w.capacitor = true; }
    if (withSlots) { const w = /capacitor/i.test(name) ? s.weapons.find(x => /PPC/i.test(x.name) && mechWeaponLocation(x) === loc && !Object.values(s.critSlots).flat().some(y => isCapacitor(y) && y.weaponId === x.id)) : null; fill(s, loc, slots(clan && /^(MASC|Targeting)/.test(name) ? `CL${name}` : name, 'equipment', w ? { weaponId: w.id } : {})); }
    else { const { gear } = gearFromNames([name]); s.gear ??= {}; for (const { key } of ownGear(gear)) { s.gear[key] = gear[key]; if (s.gear.destroyed) s.gear.destroyed[key] = false; } }
  }
  return '';
}
/** Room for a ton of ammunition: for this weapon and those that share with it. */
export function addBin(type, s, weaponId, key, loc) {
  const w = s.weapons.find(x => x.id === weaponId);
  if (!w || !num(w.shotsPerTon)) return;
  if (key && w[fieldOf(key)] === undefined) w[fieldOf(key)] = 0;
  resize(s, w, key, perTon(w, key));
  if (type === 'mech' && slotted(s)) fill(s, loc, [{ name: `${roundName(w, key)} Ammo`, type: 'ammo', hit: false, weaponId }]);
}
/** The kinds of rounds a weapon could have a bin for: [{ key, name }]. */
export const binsFor = (w) => num(w.shotsPerTon) && !w.oneShot && !w.capital ? roundsOf(w).map(key => ({ key, name: roundName(w, key), shots: perTon(w, key) })) : [];

/* ---------------- Parts of a unit ---------------- */

const SYSTEMS = { gyro: 'Gyro', engine: 'Engine', sensors: 'Sensors', lifeSupport: 'Life Support', cockpit: 'Cockpit', avionics: 'Avionics', fcs: 'Fire Control', landingGear: 'Landing Gear' };
/** One of a unit's own systems or limbs as an item: it fits units like it. */
export function partItem(actor, what, tons = 0.5) {
  const s = actor.system, t = num(s.tonnage), clan = isClan(s.techBase), kind = FITS[actor.type], limb = /^loc:(\w+)$/.exec(what)?.[1], sized = limb || ['gyro', 'engine'].includes(what);
  const name = limb ? `${MECH[limb] ?? words(limb)}, ${t} t` : what === 'engine' ? `Engine${num(s.engineRating) ? ` ${s.engineRating}` : ''}${s.engineType ? ` ${s.engineType}` : ''}, ${t} t` : what === 'gyro' ? `${s.gyroType ? `${s.gyroType} ` : ''}Gyro, ${t} t` : SYSTEMS[what] ?? words(what);
  return component(`${titled(name, clan)}${kind === 'mech' ? " ('Mech)" : ` (${{ vehicle: 'vehicle', aero: 'fighter', proto: 'ProtoMech', ba: 'battle armor', ship: 'ship' }[kind]})`}`, 'part', { clan, tons: cents(tons), slots: 0, fits: [kind], part: what, ...(sized ? { minTons: t, maxTons: t } : {}) });
}
/** What item replaces what a repair job is about, or comes out of a wreck by that key; null where only spare parts will do. */
export function itemOf(actor, { key = '', weaponId = '', tons = 0.5 }) {
  const s = actor.system, clan = isClan(s.techBase);
  if (weaponId && actor.type !== 'naval_ship' && !/^(ammo|jam|fault)/.test(key)) { const w = (s.weapons ?? []).find(x => x.id === weaponId); return w ? fittedWeapon(w, clan) : null; }
  if (key === 'sinks') return sink(isDouble(s), clan);
  if (key in SYSTEMS || /^loc:(la|ra|lt|rt|ll|rl|head)$/.test(key)) return partItem(actor, key, tons);
  const at = /^(head|ct|lt|rt|la|ra|ll|rl):(?:(\w+):)?(.*)$/.exec(key);
  if (!at) return null;
  const list = s.critSlots?.[at[1]] ?? [], x = at[2] && !/^\d+$/.test(at[3]) ? list.find(y => y?.type === at[2] && y.name === at[3]) : list[Number(at[3])];
  if (!x) return null;
  if (x.type === 'heatSink') return sink(isDouble(s), list.filter(y => y?.name === x.name).length === 2);
  if (x.type === 'jumpJet') return jet(/improved/i.test(x.name), JETS.find(j => num(s.tonnage) <= j[1]) ?? JETS[2]);
  if (x.type === 'case') return caseOf(/ii/i.test(x.name), /ii/i.test(x.name) && clan);
  if (x.type !== 'equipment') return null;
  const row = equipmentNamed(x.name, clan), n = list.filter(y => y?.name === x.name).length;
  return row ? size(equipment(row), s, n) : component(x.name, 'equipment', { clan, tons: 1, slots: n, fits: ['mech'], part: x.name });
}
/** Is an entry of the stores such an item? */
export const isSuch = (entry, item) => !!item && entry.type === 'component' && entry.name === item.name && entry.data?.system?.techBase === item.system.techBase && entry.data.system.kind === item.system.kind;

/* ---------------- Refits ---------------- */

export const CLASSES = { A: { mult: 2, mod: 2, where: 'field' }, B: { mult: 3, mod: 3, where: 'field' }, C: { mult: 5, mod: 3, where: 'facility' }, D: { mult: 8, mod: 4, where: 'facility' }, P: { mult: 1, mod: -2, where: 'field' } };
const TIME = { weapon: 120, equipment: 120, heatSink: 90, jumpJet: 60, case: 120, bin: 120 };
const POD = 30, directFire = (n) => /laser|PPC|autocannon|\bAC\b|gauss|rifle/i.test(n) && !/anti-?missile|\bAMS|machine/i.test(n);

/**
 * A refit as it would turn out: `plan` { out: [keys], move: [[key, location]], add: [{ item, loc, rear }], bins: [{ weapon (its id, or 'new:<index of add>'), round, loc }] }, `o` { kit }.
 * Returns { system, class, steps: [{ text, cls, min }], minutes (before extra time), mod, tech: [names of what goes in], free (tons left), problems, items, ammo }.
 */
export function refit(actor, plan, { kit = false, arcs = [] } = {}) {
  const type = actor.type, s = clone(actor.system), before = fitted(actor), steps = [], problems = [], items = [], ammo = [], tech = [], opened = new Set(), touched = new Set();
  const at = (loc) => placeName(type, loc, arcs), omni = !!s.omni, ship = type === 'naval_ship', spare = num(actor.flags?.['mech-foundry']?.spareTons), turret = (x) => half((x.weapons ?? []).filter(w => /turret/i.test(w.location ?? '')).reduce((t, w) => t + num(fittedWeapon(w, isClan(x.techBase)).system.tons), 0) * 0.1);
  let free = spare;
  const step = (text, cls, kind, loc) => { steps.push({ text, cls, min: ship ? 1800 : TIME[kind] ?? 120 }); touched.add(loc); };
  const out = new Set(plan.out ?? []), move = new Map(plan.move ?? []), leaving = before.filter(f => out.has(f.key) || (move.has(f.key) && move.get(f.key) !== f.loc));
  // Bins of a weapon that goes, with nothing left that fires them, go with it.
  const stays = new Set(before.filter(f => f.kind === 'weapon' && !out.has(f.key)).map(f => f.weaponId));
  if (!ship) for (const f of before) if (f.kind === 'bin' && !leaving.includes(f)) { const w = (actor.system.weapons ?? []).find(x => x.id === f.weaponId); if (w && !pool(actor.system, w).some(x => stays.has(x.id))) { out.add(f.key); leaving.push(f); } }
  const again = [];
  // From the back, so that the numbers of slots stay right.
  const kinds = ['bin', 'equipment', 'case', 'jumpJet', 'heatSink', 'weapon'];
  for (const f of [...leaving].sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind))) {
    if (f.fixed) { problems.push(`${f.name}: ${f.fixed}.`); continue; }
    // Where it is now: others may have moved up.
    const now = fitted({ type, system: s, flags: actor.flags }).filter(x => x.kind === f.kind && x.name === f.name && x.loc === f.loc && x.down === f.down && (x.weaponId ?? '') === (f.weaponId ?? '') && (x.round ?? '') === (f.round ?? '')).at(-1) ?? (f.key === 'h:engine' ? { ...f } : null);
    if (!now) continue;
    const got = takeOff(type, s, now);
    if (f.kind !== 'bin' || out.has(f.key)) ammo.push(...got.ammo);
    opened.add(f.loc);
    if (out.has(f.key)) { free += num(f.tons); if (got.item) items.push(got.item); step(`${f.kind === 'bin' ? `Ammunition bin (${f.name})` : f.name} out${at(f.loc) ? `, ${at(f.loc)}` : ''}${f.down ? ' (scrap)' : ''}`, f.loc === 'engine' && f.kind === 'heatSink' ? 'B' : 'A', f.kind, f.loc); }
    else again.push({ f, loc: move.get(f.key), ammo: got.ammo });
  }
  for (const { f, loc } of again) {
    if (f.down) { problems.push(`${f.name} is destroyed: repair or replace it first.`); continue; }
    if (f.kind === 'bin') { if (type === 'mech' && freeSlots(s, loc) < 1) problems.push(`No critical slot free in the ${at(loc).toLowerCase()} for ${f.name}.`); addBin(type, s, f.weaponId, f.round, loc); }
    else {
      const why = noFit(type, s, f.item, loc);
      if (why) problems.push(why);
      const id = putOn(type, s, f.item, loc, { rear: f.rear });
      // It is the same weapon still.
      if (f.kind === 'weapon' && !ship) { const was = (actor.system.weapons ?? []).find(w => w.id === f.weaponId), w = s.weapons.find(x => x.id === id); if (was && w) { for (const x of Object.values(s.critSlots ?? {}).flat()) if (x?.weaponId === id) x.weaponId = was.id; Object.assign(w, { ...clone(was), location: w.location }); } }
    }
    step(`${f.kind === 'bin' ? `Ammunition bin (${f.name})` : f.name}: ${at(f.loc) || 'hull'} → ${at(loc)}`, 'C', f.kind, loc);
  }
  const ids = [];
  for (const { item, loc, rear } of plan.add ?? []) {
    const why = noFit(type, s, item, loc), c = item.system, before2 = type === 'ground_vehicle' ? turret(s) : 0;
    if (why) problems.push(why);
    if (c.formula && !num(c.minTons) && c.formula !== 'tc') problems.push(`${item.name} has to be made for a tonnage first.`);
    ids.push(putOn(type, s, item, loc, { rear }));
    // The first ten heat sinks come with the engine.
    free -= c.kind === 'heatSink' && num(s.heatSinks?.count) <= 10 ? 0 : num(c.tons); tech.push({ name: item.name, clan: isClan(c.techBase) });
    const heavier = type === 'ground_vehicle' && turret(s) > before2;
    step(`${item.name} in${at(loc) ? `, ${at(loc)}` : ''}${rear ? ' (rear)' : ''}`, c.kind === 'case' || (omni && !c.pod) || heavier ? 'D' : loc === 'engine' || opened.has(loc) ? 'B' : 'C', c.kind, loc);
  }
  for (const b of plan.bins ?? []) {
    const id = String(b.weapon).startsWith('new:') ? ids[Number(String(b.weapon).slice(4))] : b.weapon, w = s.weapons.find(x => x.id === id);
    if (!w) { problems.push('There is no weapon for some of the ammunition.'); continue; }
    if (type === 'mech' && slotted(s) && freeSlots(s, b.loc) < 1) problems.push(`No critical slot free in the ${at(b.loc).toLowerCase()} for ${roundName(w, b.round)}.`);
    addBin(type, s, id, b.round, b.loc); free -= 1;
    step(`Bin for a ton of ${roundName(w, b.round)}${at(b.loc) ? `, ${at(b.loc)}` : ''}`, opened.has(b.loc) ? 'B' : 'C', 'bin', b.loc);
  }
  if (type === 'ground_vehicle') free -= turret(s) - turret(actor.system);
  if (num(s.heatSinks?.count) < 10 && num(s.heatSinks?.count) < num(actor.system.heatSinks?.count)) problems.push('At least 10 heat sinks stay.');
  const tc = fitted({ type, system: s, flags: {} }).find(f => /^targeting computer/i.test(f.item?.system.part ?? '') && f.item.system.formula === 'tc');
  if (tc && (plan.add ?? []).length && type === 'mech') { const guns = (x) => (x.weapons ?? []).filter(w => directFire(w.name)).reduce((t, w) => t + num(fittedWeapon(w, isClan(x.techBase)).system.tons), 0), need = (x) => Math.ceil(guns(x) / (isClan(tc.item.system.techBase) ? 5 : 4)); if (tc.tons < need(s) && need(s) > need(actor.system)) problems.push(`With ${cents(guns(s))} t of direct-fire weapons its targeting computer has to weigh ${need(s)} t, not ${tc.tons}.`); }
  free = Math.round(free * 1000) / 1000;
  if (free < -1e-6) problems.push(`${cents(-free)} t too heavy.`);
  // An Omni's pods are swapped a location at a time; what isn't made for one has to be adapted first.
  const pods = omni && steps.length && steps.every(x => x.cls !== 'D' || (plan.add ?? []).length) && !['protomech', 'battle_armor', 'naval_ship'].includes(type), adapt = pods ? (plan.add ?? []).filter(a => !a.item.system.pod) : [];
  const cls = !steps.length ? '' : pods ? adapt.length ? 'D' : 'P' : [...steps.map(x => x.cls)].sort().at(-1), c = CLASSES[cls] ?? CLASSES.A, mult = pods ? 1 : c.mult * (kit ? 0.5 : 1);
  const base = pods ? touched.size * POD + adapt.length * 120 * CLASSES.D.mult : steps.reduce((t, x) => t + x.min, 0);
  if (pods) for (const it of items) it.system.pod = true;
  return { system: s, class: cls, pods, steps, minutes: Math.ceil(base * mult), mod: steps.length ? c.mod - (kit && !pods ? 2 : 0) : 0, where: ship ? 'yard' : c.where, worse: !pods && !kit && 'CD'.includes(cls || '-'), tech, free, problems, items, ammo };
}
/** The parts of a unit's data a refit changes. */
export const refitData = (actor, r) => ({ ...Object.fromEntries(['weapons', 'critSlots', 'heatSinks', 'movement', 'gear', 'hasCASE', 'caseLocations', 'techBase'].filter(k => r.system[k] !== undefined && JSON.stringify(r.system[k]) !== JSON.stringify(actor.system[k])).map(k => [`system.${k}`, r.system[k]])), 'flags.mech-foundry.spareTons': Math.max(0, r.free) });
