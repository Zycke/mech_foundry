/**
 * DropShips, JumpShips, WarShips and space stations from MegaMek .blk files,
 * as Naval Ship actors.
 *
 * Weapons are grouped into the file's weapon bays, one row each, with the bay's
 * heat and its attack value per range bracket. Attack values, drive and sail
 * integrity and fuel use follow MegaMek (WeaponType, Jumpship / Warship,
 * MissileBayWeaponHandler).
 */
import { equipmentLines, isSupport, readSupport } from "./support-kinds.mjs";
import { cargoUse, componentTons, openLargestHold, shipMasses } from './ship-tonnage.mjs';
import { blkArmorClan, blkBio, blkClan, blkName, cleanEquipmentName, findAmmo, findWeapon, first, rid, shipAmmoName } from './megamek-import.mjs';

const num = (v) => Number(v) || 0;
const RANGES = ['short', 'medium', 'long', 'ext'];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** File section → [arc, arc of a rear-mounted (R) bay], by ship type. */
const SIDES = (left, right, leftRear, rightRear) => ({
  'Nose Equipment': ['nose', 'nose'], 'Aft Equipment': ['aft', 'aft'],
  'Left Side Equipment': [left, leftRear], 'Right Side Equipment': [right, rightRear],
  'Left Front Side Equipment': [left, left], 'Right Front Side Equipment': [right, right],
  'Front Left Side Equipment': [left, left], 'Front Right Side Equipment': [right, right],
  'Aft Left Side Equipment': [leftRear, leftRear], 'Aft Right Side Equipment': [rightRear, rightRear],
  'Left Broadsides Equipment': ['leftBroadside', 'leftBroadside'], 'Right Broadsides Equipment': ['rightBroadside', 'rightBroadside'],
  'Left Broadside Equipment': ['leftBroadside', 'leftBroadside'], 'Right Broadside Equipment': ['rightBroadside', 'rightBroadside']
});
const WINGED = SIDES('lwFront', 'rwFront', 'lwRear', 'rwRear');
const ROUND = SIDES('leftFront', 'rightFront', 'leftRear', 'rightRear');
const ARCS = { dropship_aerodyne: WINGED, warship: WINGED, dropship_spheroid: ROUND, jumpship: ROUND, station: ROUND };

/** Capital missiles an AR10 launcher may carry → attack value (nuclear warheads aside). */
const AR10_AV = [[/killer\s*whale/i, 4], [/white\s*shark/i, 3], [/barracuda/i, 2]];

/* ------------------------------------------------------------------ */
/*  Weapon bays                                                         */
/* ------------------------------------------------------------------ */

/** One arc section's lines → bays: [{ rear, weapons: [{ w, artemis }], ammo: [{ name, shots }] }]. */
function readBays(lines, clan, other) {
  const bays = [];
  const marked = lines.some(l => /\(B\)/.test(l)); // files from before bays were written group by weapon
  let bay = null;
  const open = (rear, capital) => { bay = { rear, capital, weapons: [], ammo: [] }; bays.push(bay); };
  for (const raw of lines) {
    let line = raw.replace(/:SIZE:[\d.]+/i, '').trim();
    let rear = false, starts = false;
    for (let m; (m = line.match(/^\((R|B)\)\s*/)); line = line.slice(m[0].length)) { if (m[1] === 'R') rear = true; else starts = true; }
    const [nameRaw, shots] = line.split(':');
    const name = cleanEquipmentName(nameRaw).name;
    if (/artemis\s*-?\s*(iv|v)\b/i.test(name) && !/ammo/i.test(name)) {
      const last = bay?.weapons.at(-1);
      if (last && /iv/i.test(name)) last.artemis = true;
      continue;
    }
    const w = findWeapon(name, { clan });
    if (w) {
      if (!bay || starts || bay.rear !== rear || bay.capital !== w.capital || (!marked && bay.weapons[0]?.w.name !== w.name)) open(rear, w.capital);
      bay.weapons.push({ w, artemis: false });
      continue;
    }
    const a = findAmmo(name, { clan });
    if (a) { (bay ?? bays[0])?.ammo.push({ name: shipAmmoName(a.name), family: a.family, raw: name, shots: num(shots) || a.shots || 1 }); continue; }
    other.push(name);
  }
  return bays;
}

/** "Naval Autocannon (NAC/40)" → "NAC/40", "Capital Missile Launcher (Kraken)" → "Kraken". */
export const shortName = (name) => name.match(/^(?:Naval Autocannon|(?:Sub-)?Capital Missile Launcher) \((.+)\)$/)?.[1] ?? name;

/** A bay as a row of the ship sheet's weapon table. */
export function bayRow(bay, arc) {
  const counts = new Map();
  let heat = 0;
  const low = [0, 0, 0, 0], high = [0, 0, 0, 0];
  const guided = bay.ammo.some(a => /artemis/i.test(a.raw));
  const ar10 = bay.ammo.filter(a => a.family === 'AR10').map(a => AR10_AV.find(([re]) => re.test(a.raw))?.[1]).filter(Boolean);
  for (const { w, artemis } of bay.weapons) {
    const label = `${shortName(w.name)}${artemis ? ' (Artemis IV)' : ''}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    heat += w.heat;
    w.av.forEach((av, i) => {
      if (!av) return;
      const bonus = artemis && guided ? (w.family === 'SRM' ? 2 : Math.ceil(w.cluster / 5)) : 0;
      low[i] += (w.family === 'AR10' && ar10.length ? Math.min(...ar10) : av) + bonus;
      high[i] += (w.family === 'AR10' && ar10.length ? Math.max(...ar10) : av) + bonus;
    });
  }
  const fmt = (n) => String(Math.round(n * 100) / 100);
  const av = Object.fromEntries(RANGES.map((k, i) => [k, !high[i] ? '' : low[i] === high[i] ? fmt(high[i]) : `${fmt(low[i])}–${fmt(high[i])}`]));
  const ammo = new Map();
  for (const a of bay.ammo) ammo.set(a.name, (ammo.get(a.name) ?? 0) + a.shots);
  return {
    id: rid(), arc, name: [...counts].map(([n, c]) => c > 1 ? `${c}× ${n}` : n).join(', '), heat: String(heat), ...av,
    capital: !!bay.capital, ammo: [...ammo].map(([n, s]) => `${n} ×${s}`).join(', ')
  };
}

/* ------------------------------------------------------------------ */
/*  Transport bays                                                      */
/* ------------------------------------------------------------------ */

/** Transporter keyword → what it holds. `each`: component type, one per `per` of its size. */
const TRANSPORT = {
  mekbay: { name: "'Mech Bay", each: 'mechCubicle' }, mechbay: { name: "'Mech Bay", each: 'mechCubicle' },
  asfbay: { name: 'Fighter Bay', each: 'aeroCubicle' }, smallcraftbay: { name: 'Small Craft Bay', each: 'smallCraftCubicle' },
  lightvehiclebay: { name: 'Light Vehicle Bay', each: 'lightVeeCubicle' }, heavyvehiclebay: { name: 'Heavy Vehicle Bay', each: 'heavyVeeCubicle' },
  superheavyvehiclebay: { name: 'Superheavy Vehicle Bay', each: 'superVeeCubicle' },
  battlearmorbay: { name: 'Battle Armor Bay', each: 'baSquadBay' }, infantrybay: { name: 'Infantry Bay', each: 'infantryCompartment' },
  protomekbay: { name: 'ProtoMech Bay', each: 'protoCubicle', per: 5 },
  cargobay: { name: 'Cargo Bay', cargo: 'standard' }, liquidcargobay: { name: 'Liquid Cargo Bay', cargo: 'liquid' },
  insulatedcargobay: { name: 'Insulated Cargo Bay', cargo: 'insulated' }, refrigeratedcargobay: { name: 'Refrigerated Cargo Bay', cargo: 'refrigerated' },
  livestockcargobay: { name: 'Livestock Bay', cargo: 'livestock' }, bay: { name: 'Bay', cargo: 'standard' }, troopspace: { name: 'Infantry Compartment', cargo: 'standard' },
  // Bays for ships: `mass` is their own tonnage, for the size of ship they take.
  dropshuttlebay: { name: 'DropShuttle Bay', mass: () => 11000 }, navalrepairpressurized: { name: 'Repair Bay (pressurized)', mass: (n) => n * 0.075 },
  navalrepairunpressurized: { name: 'Repair Bay (unpressurized)', mass: (n) => n * 0.025 }, reinforcedrepairfacility: { name: 'Reinforced Repair Bay', mass: (n) => n * 0.1 }
};
/** Fighter and small craft cubicles with an automated resupply system weigh more. */
const ARTS_TONS = { aeroCubicle: 187.5, smallCraftCubicle: 250 };
/** Quarters → tons per person. */
const QUARTERS = {
  '1stclassquarters': ['first class', 10], '2ndclassquarters': ['second class', 7], crewquarters: ['crew', 7], steeragequarters: ['steerage', 5]
};

/** MegaMek's armor type numbers for ships (others: standard). */
const SHIP_ARMOR_CODES = { 11: 'ferroCarbide', 12: 'lamellor', 13: 'improvedFerro', 19: 'ferroAluminum', 20: 'heavyFerro', 21: 'lightFerro' };

/** The <transporters> block → { bays, fighters, collars, quarters: [text], quarterTons, space, unknown: [text] }. */
function readTransporters(lines, clan) {
  const out = { bays: [], fighters: 0, collars: 0, quarters: [], quarterTons: 0, unknown: [] };
  for (const raw of lines) {
    const arts = /^arts/i.test(raw), line = raw.toLowerCase().replace(/:omni$/, '').replace(/^arts/, '');
    const [kind, size = '0', doors = '0', ...rest] = line.split(':');
    const platoon = rest.find(x => /^(foot|jump|motorized|mechanized)$/.test(x)) ?? '', bits = rest[3] ?? '0';
    const n = num(size);
    if (kind === 'dockingcollar') { out.collars++; continue; }
    const quarters = QUARTERS[kind];
    if (quarters) { out.quarterTons += n; const people = Math.floor(n / quarters[1]); if (people) out.quarters.push(`${people} ${quarters[0]}`); continue; }
    const t = TRANSPORT[kind];
    if (!t) { out.unknown.push(raw); continue; }
    const bay = { id: rid(), name: t.name + (num(doors) ? ` (${plural(num(doors), 'door')})` : ''), ...(num(doors) ? { doors: num(doors) } : {}), components: [] };
    const add = (type, extra = {}) => bay.components.push({ id: rid(), type, unitId: '', squadSize: 0, tonnage: 0, ...extra });
    if (t.each) {
      // Battle armor bits: 1 = ComStar squads of six, 2 = Clan points of five (MegaMek ParsedBayInfo).
      const squadSize = kind === 'battlearmorbay' ? (num(bits) & 1 ? 6 : num(bits) & 2 || clan ? 5 : 4) : 0;
      for (let i = 0; i < Math.round(n * (t.per ?? 1)); i++) add(t.each, { ...(squadSize ? { squadSize } : {}), ...(platoon ? { platoon } : {}), ...(arts && ARTS_TONS[t.each] ? { mass: ARTS_TONS[t.each] } : {}) });
      if (t.each === 'aeroCubicle') out.fighters += Math.round(n);
      if (platoon) bay.name += `, ${platoon}`;
    } else if (t.cargo) add('cargo', { tonnage: n, ...(t.cargo === 'standard' ? {} : { cargoKind: t.cargo }) });
    else {
      if (n > 1) bay.name += `, for ${n.toLocaleString('en-US')} t`;
      add('facility', { mass: Math.ceil(t.mass(n) * 2 - 1e-6) / 2 });
    }
    out.bays.push(bay);
  }
  // The bays' tonnage: with cubicles added or taken away, the main cargo hold takes up the difference.
  out.space = out.bays.flatMap(b => b.components).reduce((t, c) => t + (c.type === 'cargo' ? c.tonnage / cargoUse(c) : componentTons(c, clan)), 0);
  out.space = Math.round(out.space * 100) / 100;
  openLargestHold(out.bays);
  return out;
}

/* ------------------------------------------------------------------ */
/*  The ship                                                            */
/* ------------------------------------------------------------------ */

/** Early primitive DropShip drives burn more: [from this year, factor]. */
const PRIMITIVE_BURN = [[2500, 1], [2400, 1.1], [2351, 1.3], [2251, 1.4], [2201, 1.6], [2151, 1.8], [0, 2]];

/** Tons of fuel per day at 1 G (MegaMek getStrategicFuelUse). */
function burnDay(type, tons, civilian, early) {
  const factor = early && type.startsWith('dropship') ? PRIMITIVE_BURN.find(([from]) => early >= from)[1] : 1;
  return Math.round(baseBurn(type, tons, civilian || !!early) * factor * 100) / 100;
}
function baseBurn(type, tons, civilian) {
  const pick = (rows, base) => rows.find(([min]) => tons >= min)?.[1] ?? base;
  if (type === 'station') return 0;
  if (type === 'jumpship' || type === 'warship') return pick([[200000, 39.52], [100000, 19.75], [50000, 9.77]], 2.82);
  if (!civilian) return 1.84;
  return pick([[70000, 8.83], [50000, 8.37], [40000, 7.71], [30000, 6.52], [20000, 5.19], [9000, 4.22], [4000, 2.82]], 1.84);
}

/** K-F drive and sail integrity (MegaMek initializeKFIntegrity / initializeSailIntegrity). */
function jumpDrive(b, type, tons) {
  if (!['jumpship', 'warship'].includes(type)) return { drive: 0, sail: 0 };
  const warship = type === 'warship';
  const core = b.kf_core ? num(first(b, 'kf_core')) : warship ? 1 : 0;
  const share = core === 4 ? 0.05 + 0.03 * num(first(b, 'jump_range') || 30) : [0.95, 0.4525, 0.5, 0][core] ?? 0.95;
  const weight = Math.ceil(tons * share);
  return {
    drive: share ? Math.ceil(warship ? 2 + weight / 25000 : 1.2 + weight / 60000) : 0,
    sail: b.sail && !num(first(b, 'sail')) ? 0 : 1 + Math.ceil((30 + tons / (warship ? 20000 : 7500)) / 20)
  };
}

const TYPES = { Jumpship: 'jumpship', Warship: 'warship', SpaceStation: 'station' };

/** Parse a DropShip, JumpShip, WarShip or space station. */
export function parseShip(b, warnings) {
  const clan = blkClan(b);
  const unitType = first(b, 'UnitType');
  const type = TYPES[unitType] ?? (/spheroid/i.test(first(b, 'motion_type')) ? 'dropship_spheroid' : 'dropship_aerodyne');
  const tons = num(first(b, 'tonnage'));
  const values = (b.armor ?? []).flatMap(l => l.split(/\s+/)).map(num);
  const av = (i) => ({ value: values[i] ?? 0, max: values[i] ?? 0 });
  // DropShips: nose, one per side (the same), aft. Larger ships: nose, fore-left, fore-right, aft, aft-left, aft-right.
  const armor = { nose: av(0), left: av(TYPES[unitType] ? 1 : 2), right: av(TYPES[unitType] ? 2 : 1), aft: av(3), aftLeft: av(4), aftRight: av(5) };

  const other = [], weapons = [];
  for (const [tag, [arc, rearArc]] of Object.entries(ARCS[type])) {
    for (const bay of readBays(b[tag] ?? [], clan, other)) if (bay.weapons.length) weapons.push(bayRow(bay, bay.rear ? rearArc : arc));
  }
  for (const raw of b['Hull Equipment'] ?? []) other.push(cleanEquipmentName(raw.replace(/:SIZE:[\d.]+/i, '').replace(/^(\((R|B)\)\s*)+/, '').split(':')[0]).name);
  const plain = [...new Set(other.filter(n => !isSupport(n)))];
  if (plain.length) warnings.push(`Other equipment (no automated effect): ${plain.join(', ')}.`);
  if (weapons.some(w => w.capital)) warnings.push('Rows marked Capital use capital-scale attack values (1 = 10 standard points).');

  const transport = readTransporters(b.transporters ?? [], clan);
  transport.collars += num(first(b, 'docking_collar'));
  if (transport.unknown.length) warnings.push(`Transport bays not recognised: ${[...new Set(transport.unknown)].join(', ')}.`);

  const crew = num(first(b, 'crew')), officers = num(first(b, 'officers')), gunners = num(first(b, 'gunners'));
  const rest = Math.max(0, crew - officers - gunners);
  const departments = [];
  if (gunners) departments.push({ id: rid(), type: 'gunnery', requiredPrimary: gunners, requiredOfficers: 0 });
  if (rest || officers) departments.push({ id: rid(), type: 'engineering', requiredPrimary: rest, requiredOfficers: officers });
  if (departments.length) warnings.push('The file only gives crew totals: gunners are in Gunnery, everyone else in Engineering. Split them on the Crew tab as you like.');

  const { drive, sail } = jumpDrive(b, type, tons);
  const si = num(first(b, 'structural_integrity')), safe = num(first(b, 'SafeThrust')), fuel = num(first(b, 'fuel'));
  const civilian = first(b, 'designtype') === '0', armorCode = num(first(b, 'armor_type')), armorClan = blkArmorClan(b);
  const early = armorCode === 40 ? num(first(b, 'originalBuildYear')) || num(first(b, 'year')) : 0;
  const role = [first(b, 'role'), first(b, 'use')].find(r => r && !/^none$/i.test(r)) ?? '';
  const decks = (b.grav_decks ?? []).flatMap(l => l.split(/\s+/)).map(num).filter(Boolean);
  const oldDecks = num(first(b, 'grav_deck')) + num(first(b, 'grav_deck_large')) + num(first(b, 'grav_deck_huge'));
  const bio = blkBio(b) + (transport.quarters.length ? `<h3>Quarters</h3><p>${transport.quarters.join(', ')}.</p>` : '');
  warnings.push('Naval ships have a full record sheet, but their attacks and damage are not automated yet.');

  const system = {
      shipType: type, tonnage: tons, vessel: { class: first(b, 'Name'), role },
      techBase: clan ? 'Clan' : 'Inner Sphere', era: first(b, 'year'),
      armor, structuralIntegrity: { value: si, max: si }, kfDrive: { value: drive, max: drive }, sail: { value: sail, max: sail },
      movement: {
        safeThrust: safe, maxThrust: Math.ceil(safe * 1.5), initialFuel: fuel, currentFuel: fuel,
        tonsBurnDay: burnDay(type, tons, civilian, early), fighters: transport.fighters, heatSinks: num(first(b, 'heatsinks'))
      },
      heatSinkType: num(first(b, 'sink_type')) === 1 ? 'double' : 'single',
      dockingCollars: transport.collars, gravDecks: decks.length ? decks.map(d => `${d} m`).join(', ') : oldDecks ? String(oldDecks) : '',
      complement: {
        crew, officers, gunners, passengers: num(first(b, 'passengers')) + num(first(b, 'otherpassenger')) + num(first(b, 'other_crew')),
        marines: num(first(b, 'marines')), battleArmor: num(first(b, 'battlearmor')),
        lifeBoats: num(first(b, 'life_boat')), escapePods: num(first(b, 'escape_pod'))
      },
      weapons, bays: transport.bays, baySpace: { tons: transport.space, auto: false }, quarters: transport.quarterTons, civilian, lfBattery: 'lithium-fusion' in b,
      armorType: SHIP_ARMOR_CODES[armorCode] ?? 'standard', armorTech: armorClan === clan ? '' : armorClan ? 'clan' : 'is', departments, support: readSupport(equipmentLines(b)), biography: bio
  };
  // The file doesn't say what special equipment weighs (a mobile HPG, say): it is what the rest leaves.
  if (other.length) system.otherTons = Math.max(0, Math.round((tons - transport.space - shipMasses(system).masses.reduce((t, m) => t + m.tons, 0)) * 10) / 10);
  return { type: 'naval_ship', name: blkName(b), warnings, system };
}
