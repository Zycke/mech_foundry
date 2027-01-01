/**
 * Record-sheet importer: reads MegaMek unit files — `.mtf` ('Mechs) and `.blk`
 * (combat vehicles and VTOLs, aerospace fighters, small craft, ProtoMechs, battle
 * armor, conventional infantry, and the ships in megamek-import-ships.mjs) — into this system's unit actor data.
 *
 * Pure parsing (no Foundry document calls), so it runs under plain Node for
 * tests: `parseUnitFile(text, fileName)` → { type, name, system, warnings, sprite }
 * (sprite: what to look for among MegaMek's pictures, see unit-sprites.mjs).
 * Weapon statistics come from the generated catalog in data/tw-equipment.mjs.
 * Values the files don't carry are derived at import time: 'Mech internal
 * structure from the Internal Structure Table, vehicle structure (⌈t/10⌉),
 * fighter Structural Integrity (the higher of ⌊t/10⌋ and Safe Thrust) and
 * armor thresholds (⌈armor/10⌉).
 */
import { equipmentLines, isSupport, readSupport } from "./support-kinds.mjs";
import { meleeKind } from './tw-melee.mjs';
import { parseShip } from './megamek-import-ships.mjs'; // (which uses the helpers below)
import { AMMO_ROWS, WEAPON_ROWS } from "../data/tw-equipment.mjs";
import { BEASTS, armorKit, beastMP, infantryWeapon, CI_WEAPONS } from "./tw-infantry.mjs";
import { damageByRange, MUNITIONS, guidable, isArtillery, isArtilleryCannon } from "./tw-weapons.mjs";
import { keepLoad, setAmmoLookup } from "./tw-supplies.mjs";
import { protoStructure } from "./tw-proto.mjs";
import { armorKey, armorPoints, armorTons, patchworkTons, TECH_RATINGS } from "./armor-types.mjs";
import { ecmKind, gearFromNames, probeKind } from "./tw-gear.mjs";
import { blkSpriteQuery, mtfSpriteQuery } from "./unit-sprites.mjs";
import { isArray, isCapacitor, structureName } from "./tw-mech-gear.mjs";

const num = (v) => Number(v) || 0;
export const rid = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);
const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s\-_]+/g, '');

/* ------------------------------------------------------------------ */
/*  Equipment catalog                                                   */
/* ------------------------------------------------------------------ */

let CATALOG = null;

function catalog() {
  if (CATALOG) return CATALOG;
  const weapons = new Map(), ammo = new Map();
  const add = (map, key, obj) => { const k = norm(key); if (!map.has(k)) map.set(k, []); map.get(k).push(obj); };
  for (const [name, keys, heat, damage, cluster, min, s, m, l, e, family, inf, flags, slots, aeroRange, toHit, av, tons] of WEAPON_ROWS) {
    const w = { name, heat, damage, cluster, min, s, m, l, e, family, inf, slots: slots || 1, aeroRange, toHit: toHit || 0, av, tons, capital: flags.includes('cap'),
      streak: flags.includes('st'), ba: flags.includes('ba'), oneShot: flags.includes('os'), clan: flags.includes('cl') };
    for (const k of keys.split('|')) add(weapons, k, w);
  }
  for (const [name, shortName, keys, shots, rack, family, clan, tons] of AMMO_ROWS) {
    const a = { name, shortName, shots, rack, family, clan: !!clan, tons };
    for (const k of keys.split('|')) add(ammo, k, a);
  }
  CATALOG = { weapons, ammo };
  return CATALOG;
}

/** Every weapon of the catalog with that name (display, internal or lookup). */
export const weaponsNamed = (name) => catalog().weapons.get(norm(name)) ?? [];
let EVERY = null;
/** The whole catalog of weapons, once each; `rounds`: { name, shots } of a ton for those that fire some. */
export function catalogWeapons() {
  if (EVERY) return EVERY;
  EVERY = [...new Set([...catalog().weapons.values()].flat())];
  for (const w of EVERY) {
    if (!w.family || ['NA'].includes(w.family) || w.oneShot || w.ba || w.capital) continue;
    const size = w.cluster || w.damage, fit = [...new Set([...catalog().ammo.values()].flat())].filter(a => a.family === w.family && num(a.tons) === 1 && !/\[(Half|Full)\]|cluster|half-ton/i.test(a.name)), a = fit.filter(x => !x.rack || !size || x.rack === size).sort((x, y) => (y.clan === w.clan) - (x.clan === w.clan))[0];
    if (a) w.rounds = { name: ammoLabel(a), shots: a.shots };
  }
  return EVERY;
}

/** Best catalog match: same battle-armor-ness first, then the unit's tech base. */
function pick(list, { clan = false, ba = false } = {}) {
  if (!list?.length) return null;
  const score = (x) => (x.ba === ba ? 2 : 0) + (x.clan === clan ? 1 : 0);
  return [...list].sort((a, b) => score(b) - score(a))[0];
}

/** Look up a weapon by any MegaMek name (display, internal or lookup). */
export function findWeapon(name, opts = {}) {
  return pick(catalog().weapons.get(norm(name)), opts);
}

/**
 * A weapon's own to-hit modifier (pulse lasers −2, Clan ER pulse −1, heavy
 * lasers +1 …) from the catalog, by the weapon's name; 0 when unknown.
 */
export function catalogToHit(name, opts = {}) {
  const raw = String(name ?? '').trim();
  const hit = findWeapon(raw, opts) ?? findWeapon(cleanEquipmentName(raw).name, opts)
    ?? findWeapon(raw.replace(/^(IS|Clan|CL)\s+/i, ''), opts);
  return hit?.toHit || 0;
}

/** Look up ammunition; munition variants ("… Artemis-capable", "… (Clan) Swarm") fall back to the base bin. */
export function findAmmo(name, opts = {}) {
  const words = String(name ?? '').trim().split(/\s+/);
  for (let n = words.length; n >= 1; n--) {
    const hit = pick(catalog().ammo.get(norm(words.slice(0, n).join(' '))), opts);
    if (hit) return hit;
  }
  // Munition variants named in one word ("ISArrowIVHomingAmmo") → the standard bin.
  const base = String(name ?? '').replace(/(Homing|Cluster|Illumination|Flak|Caseless|Acid|Smoke|Inferno|Swarm\w*|Thunder\w*|Fragmentation|Precision|Armou?r-?Piercing|Flechette|Tracer|Incendiary|DeadFire|Tandem\w*|Artemis\w*|Narc\w*|Semi-?guided|ADA|Laser\w*)(?=\s*Ammo)/i, '');
  return base !== name ? findAmmo(base, opts) : null;
}

/** An ammunition bin's name on a ship's sheet: "LRM 20", "Machine Gun [Full]". */
export const shipAmmoName = (name) => name.replace(/\s*Ammo\b|\s*\[(IS|Clan)\]/gi, '').trim();

let LABELS = null;
/** Ammunition by that name. */
export function findAmmoLabel(label, opts = {}) {
  if (!LABELS) {
    LABELS = new Map();
    for (const a of new Set([...catalog().ammo.values()].flat())) { const k = norm(shipAmmoName(a.name)); LABELS.set(k, [...(LABELS.get(k) ?? []), a]); }
  }
  return pick(LABELS.get(norm(label)), opts);
}

/** The special munition an ammunition bin holds (tw-weapons.mjs MUNITIONS), or null for standard rounds. */
export function ammoMunition(name) {
  const n = String(name ?? '');
  if (/inferno[\s-]*iv/i.test(n) || (/inferno/i.test(n) && /arrow/i.test(n))) return 'inferno4';
  if (/inferno/i.test(n)) return 'inferno';
  if (/smoke/i.test(n)) return 'smoke';
  if (/swarm/i.test(n)) return 'swarm';
  if (/fragmentation/i.test(n)) return 'frag';
  if (/tandem/i.test(n)) return 'tandem';
  if (/acid|\bax\b|ax[\s-]?head/i.test(n)) return 'acid';
  if (/fl[eé]chette/i.test(n)) return 'flechette';
  if (/caseless/i.test(n)) return 'caseless';
  if (/\bflak\b/i.test(n)) return 'flak';
  if (/thunder(?!bolt)/i.test(n)) return 'thunder';
  if (/homing|copperhead/i.test(n)) return 'homing';
  if (/fascam/i.test(n)) return 'fascam';
  if (/semi-?guided/i.test(n)) return 'semiguided';
  if (/precision/i.test(n)) return 'precision';
  if (/armou?r-?piercing|\bAP\b(?!DS)/i.test(n)) return 'ap';
  return null;
}

/** Strip MegaMek mounting suffixes: (R) rear, (T) turret, (OMNIPOD), (ARMORED), … */
export function cleanEquipmentName(raw) {
  let name = String(raw ?? '').trim();
  const out = { rear: false, turret: false, omnipod: false, armored: false };
  const pre = name.match(/^\((R|T)\)\s*/i);
  if (pre) { out[pre[1].toUpperCase() === 'R' ? 'rear' : 'turret'] = true; name = name.slice(pre[0].length); }
  for (let guard = 0; guard < 6; guard++) {
    const m = name.match(/\s*\((R|T|OMNIPOD|ARMORED|FL|FR|RL|RR|ST|SPONSON|RS|LS)\)\s*$/i);
    if (!m) break;
    const tag = m[1].toUpperCase();
    if (tag === 'R') out.rear = true;
    if (tag === 'T') out.turret = true;
    if (tag === 'OMNIPOD') out.omnipod = true;
    if (tag === 'ARMORED') out.armored = true;
    name = name.slice(0, m.index).trim();
  }
  return { name, ...out };
}

/** Our weapon entry from a catalog weapon. */
export function weaponEntry(w, location, extra = {}) {
  const entry = {
    id: rid(), name: w.name, location, heat: w.heat, damage: w.damage ?? 0,
    clusterSize: w.cluster || 0, rangeMin: w.min, rangeS: w.s, rangeM: w.m, rangeL: w.l,
    ammoType: '', ammo: 0, shotsPerTon: 0, ...extra
  };
  if (w.streak) entry.streak = true;
  if (w.oneShot) entry.oneShot = true;
  if (w.aeroRange) entry.aeroRange = w.aeroRange;
  if (w.toHit) entry.toHit = w.toHit;
  // Damage that falls with range (Heavy Gauss, Snub-Nose PPC, variable-speed pulse lasers).
  const byRange = damageByRange(entry);
  if (byRange) [entry.damage, entry.damageM, entry.damageL] = byRange;
  // Capital-scale weapons do ten standard points for each of theirs.
  if (w.capital) { entry.capital = true; entry.damage = Math.round((w.av[0] || entry.damage) * 10); }
  // One large missile (Thunderbolt) puts all its damage in one location, not in 5-point groups.
  if (w.cluster === 1 && num(w.damage) > 5) entry.clusterGroup = 'each';
  if (w.inf?.startsWith('burst:')) { entry.infClass = 'burst'; entry.burst = w.inf.slice(6); }
  else if (w.inf && w.inf !== 'direct') entry.infClass = w.inf;
  return entry;
}

/** Ammo label for the Logistics roll-up: "LRM 20 Ammo [Half]" → "LRM 20". */
const ammoLabel = (a) => a.name.replace(/\s*\[[^\]]*\]\s*$/, '').replace(/\s+Ammo\b.*$/i, '').trim() || a.shortName || a.family;

/**
 * Hand ammunition bins to the weapons that fire them (same family, and rack
 * size / damage where known): shots are pooled per weapon type and split evenly
 * between the weapons sharing them. Returns the weapon id each bin feeds.
 */
function assignAmmo(weapons, bins, catalogOf, warnings) {
  const feeds = new Map();
  const groups = new Map();
  for (const bin of bins) {
    const a = bin.ammo;
    const users = weapons.filter(w => {
      const cw = catalogOf.get(w.id);
      if (!cw || cw.family !== a.family || isArray(w)) return false;
      const size = cw.cluster || cw.damage;
      return !a.rack || !size || a.rack === size;
    });
    const fallback = users.length ? users : weapons.filter(w => catalogOf.get(w.id)?.family === a.family && !isArray(w));
    if (!fallback.length) { warnings.push(`Ammunition "${bin.raw}" doesn't match any weapon.`); continue; }
    // LB-X cluster rounds are counted apart from slugs; Narc-capable missiles mark the launcher.
    const cluster = a.family === 'AC_LBX' && /cluster/i.test(bin.raw);
    // Inferno / semi-guided / precision / armor-piercing rounds: their own count on the weapon.
    const mk = ammoMunition(bin.raw);
    const munition = mk && fallback.every(w => MUNITIONS[mk].applies(w)) ? mk : null;
    if (mk && !munition) warnings.push(`${bin.raw}: special munition not supported — counted as standard rounds.`);
    if (/narc/i.test(bin.raw) && ['LRM', 'SRM', 'MML', 'LRM_IMP', 'SRM_IMP'].includes(a.family)) {
      for (const w of fallback) if (!w.guidance) w.guidance = 'narc';
    }
    const key = fallback.map(w => w.id).join('+') + (cluster ? ':cluster' : '') + (munition ? `:${munition}` : '');
    if (!groups.has(key)) groups.set(key, { users: fallback, shots: 0, perTon: 0, label: ammoLabel(a), cluster, munition });
    const g = groups.get(key);
    // Precision and armor-piercing rounds: half the shots a ton.
    g.shots += bin.shots ?? (['precision', 'ap'].includes(munition) ? Math.floor(a.shots / 2) : munition === 'caseless' ? a.shots * 2 : a.shots);
    g.perTon = Math.max(g.perTon, a.name.includes('[Half]') ? a.shots * 2 : a.shots);
    feeds.set(bin, fallback[0].id);
  }
  for (const g of groups.values()) {
    const each = Math.floor(g.shots / g.users.length);
    g.users.forEach((w, i) => {
      const n = each + (i < g.shots % g.users.length ? 1 : 0);
      if (g.cluster) { w.clusterAmmo = n; if (!w.ammoType) { w.ammoType = g.label.replace(/\s*cluster/i, ''); w.ammo = 0; } return; }
      if (g.munition) { w[MUNITIONS[g.munition].field] = n; if (!w.ammoType) { w.ammoType = g.label; w.ammo = 0; } return; }
      w.ammo = n;
      w.shotsPerTon = g.perTon;
      w.ammoType = g.label;
    });
  }
  for (const w of weapons) {
    const cw = catalogOf.get(w.id);
    if (cw?.family && !['NA', 'AMS'].includes(cw.family) && !w.ammoType && !cw.oneShot) {
      w.ammoType = cw.name;
      warnings.push(`${w.name} (${w.location}) has no ammunition in the file.`);
    }
  }
  weapons.forEach(keepLoad);
  return feeds;
}

/** The fire control an equipment name stands for ('artemis4' / 'artemis5'), or null. Artemis-capable ammunition isn't one. */
function artemisKind(name) {
  if (/ammo/i.test(name)) return null;
  if (/artemis\s*-?\s*iv/i.test(name)) return 'artemis4';
  return /artemis\s*-?\s*v\b/i.test(name) ? 'artemis5' : null;
}

/**
 * Link a location's Artemis units to its LRM / SRM / MML launchers. `list` is
 * the location in file order: weapon entries and 'artemis4' / 'artemis5'. A unit
 * belongs to the nearest launcher before it without one, else to the first
 * launcher without one (MegaMek's findEnhancementTarget).
 */
function linkArtemis(list) {
  const free = (w) => typeof w === 'object' && guidable(w) && (!w.guidance || w.guidance === 'narc');
  list.forEach((g, i) => {
    if (typeof g !== 'string') return;
    const w = list.slice(0, i).reverse().find(free) ?? list.find(free);
    if (w) w.guidance = g;
  });
}

/* ------------------------------------------------------------------ */
/*  'Mech (.mtf)                                                        */
/* ------------------------------------------------------------------ */

/** Internal Structure Table: tonnage → [head, CT, side torso, arm, leg]. */
const IS_TABLE = {
  10: [3, 4, 3, 1, 2], 15: [3, 5, 4, 2, 3], 20: [3, 6, 5, 3, 4], 25: [3, 8, 6, 4, 6], 30: [3, 10, 7, 5, 7],
  35: [3, 11, 8, 6, 8], 40: [3, 12, 10, 6, 10], 45: [3, 14, 11, 7, 11], 50: [3, 16, 12, 8, 12], 55: [3, 18, 13, 9, 13],
  60: [3, 20, 14, 10, 14], 65: [3, 21, 15, 10, 15], 70: [3, 22, 15, 11, 15], 75: [3, 23, 16, 12, 16], 80: [3, 25, 17, 13, 17],
  85: [3, 27, 18, 14, 18], 90: [3, 29, 19, 15, 19], 95: [3, 30, 20, 16, 20], 100: [3, 31, 21, 17, 21],
  105: [4, 32, 22, 17, 22], 110: [4, 33, 23, 18, 23], 115: [4, 35, 24, 19, 24], 120: [4, 36, 25, 20, 25],
  125: [4, 38, 26, 21, 26], 130: [4, 39, 27, 21, 27], 135: [4, 41, 28, 22, 28], 140: [4, 42, 29, 23, 29],
  145: [4, 44, 31, 24, 31], 150: [4, 45, 32, 25, 32], 155: [4, 47, 33, 26, 33], 160: [4, 48, 34, 26, 34], 165: [4, 50, 35, 27, 35], 170: [4, 51, 36, 28, 36],
  175: [4, 53, 37, 29, 37], 180: [4, 54, 38, 30, 38], 185: [4, 56, 39, 31, 39], 190: [4, 57, 40, 31, 40], 195: [4, 59, 41, 32, 41], 200: [4, 60, 42, 33, 42]
};

/** A 'Mech's structure by location. A four-legged one has legs where others have arms. */
export function mechInternalStructure(tons, quad = false) {
  const t = Math.min(200, Math.max(10, Math.round(num(tons) / 5) * 5));
  const [head, ct, side, arm, leg] = IS_TABLE[t];
  return { head, ct, lt: side, rt: side, la: quad ? leg : arm, ra: quad ? leg : arm, ll: leg, rl: leg };
}

export function mechWeightClass(tons) {
  const t = num(tons);
  return t >= 80 ? 'Assault' : t >= 60 ? 'Heavy' : t >= 40 ? 'Medium' : 'Light';
}

const MTF_LOCATIONS = {
  'left arm': 'la', 'right arm': 'ra', 'left torso': 'lt', 'right torso': 'rt', 'center torso': 'ct', 'head': 'head',
  'left leg': 'll', 'right leg': 'rl',
  // Quads: front legs in the arm locations, rear legs in the leg locations.
  'front left leg': 'la', 'front right leg': 'ra', 'rear left leg': 'll', 'rear right leg': 'rl'
};
const LOC_CODE = { la: 'LA', ra: 'RA', lt: 'LT', rt: 'RT', ct: 'CT', head: 'HD', ll: 'LL', rl: 'RL' };
const ARMOR_KEYS = {
  'hd armor': 'head', 'ct armor': 'ct', 'lt armor': 'lt', 'rt armor': 'rt', 'la armor': 'la', 'ra armor': 'ra',
  'll armor': 'll', 'rl armor': 'rl', 'rtc armor': 'ctRear', 'rtl armor': 'ltRear', 'rtr armor': 'rtRear',
  'fll armor': 'la', 'frl armor': 'ra', 'rll armor': 'll', 'rrl armor': 'rl'
};
const ACTUATORS = new Set(['shoulder', 'upper arm actuator', 'lower arm actuator', 'hand actuator', 'hip', 'upper leg actuator', 'lower leg actuator', 'foot actuator']);
// Structure / armor slots: "roll again" results — kept as named empty slots.
const STRUCTURAL = /endo[\s-]?steel|endo[\s-]?composite|ferro[\s-]?(fibrous|lamellor)|stealth|reactive|reflective|hardened|reinforced|impact[\s-]?resistant|ballistic[\s-]?reinforced|anti[\s-]?penetrative|heat[\s-]?dissipating|composite|light ferro|heavy ferro/i;
const titleCase = (s) => s.replace(/\b\w/g, c => c.toUpperCase());

/** Classify one crit slot name: { type, name, weapon?, ammo? }. */
function classifyMechSlot(raw, clan) {
  // "ISThumper#1": one weapon spread over several locations.
  const spread = String(raw).match(/#(\d+)\s*$/)?.[1], c = { ...cleanEquipmentName(String(raw).replace(/#\d+\s*$/, '')), ...(spread ? { spread } : {}) };
  const n = c.name.toLowerCase();
  if (!n || n === '-empty-' || n === 'empty') return { ...c, type: 'empty', name: '' };
  if (ACTUATORS.has(n)) return { ...c, type: 'actuator', name: titleCase(c.name) };
  if (/\bengine\b/i.test(n)) return { ...c, type: 'engine', name: 'Engine' };
  if (/gyro/i.test(n)) return { ...c, type: 'gyro', name: 'Gyro' };
  if (n === 'life support') return { ...c, type: 'lifeSupport', name: 'Life Support' };
  if (n === 'sensors') return { ...c, type: 'sensors', name: 'Sensors' };
  if (/cockpit/i.test(n)) return { ...c, type: 'cockpit', name: 'Cockpit' };
  // sinkSlots: the slots one sink fills (double: 2 for a Clan or laser one, else 3).
  if (/heat\s*sink/i.test(n) && !/radical/i.test(n)) return /double|laser/i.test(n)
    ? { ...c, type: 'heatSink', name: 'Double Heat Sink', sinkSlots: /^cl|laser/i.test(n) ? 2 : 3 } : { ...c, type: 'heatSink', name: 'Heat Sink', sinkSlots: 1 };
  if (/jump\s*jet|jumpjet|jump booster/i.test(n)) return { ...c, type: 'jumpJet', name: /improved|\bUJJ|\bIJJ/i.test(n) ? 'Improved Jump Jet' : 'Jump Jet' };
  if (/^(is|cl|clan)?\s*case(\s*ii)?$/i.test(c.name)) return { ...c, type: 'case', name: /ii$/i.test(c.name) ? 'CASE II' : 'CASE' };
  if (STRUCTURAL.test(n)) return { ...c, type: 'empty', name: c.name, structural: true };
  const ammo = /ammo|pods/i.test(n) ? findAmmo(c.name, { clan }) : null;
  if (ammo || /ammo|pods/i.test(n)) return { ...c, type: 'ammo', name: c.name, ammo };
  const weapon = findWeapon(c.name, { clan });
  if (weapon) return { ...c, type: 'weapon', name: weapon.name, weapon };
  return { ...c, type: 'equipment', name: c.name };
}

/** Split an .mtf into key:value lines and location blocks. */
function readMtf(text) {
  const kv = {}, blocks = {}, weaponList = [], nocrit = [];
  const lines = String(text).replace(/\r/g, '').split('\n');
  let block = null, weaponsLeft = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) { block = null; continue; }
    const loc = MTF_LOCATIONS[line.replace(/:$/, '').toLowerCase()];
    if (line.endsWith(':') && loc) { block = loc; blocks[block] = []; continue; }
    if (block) { blocks[block].push(line); continue; }
    if (weaponsLeft > 0) { weaponList.push(line); weaponsLeft--; continue; }
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase(), value = line.slice(i + 1).trim();
    if (key === 'weapons') { weaponsLeft = num(value); continue; }
    if (key === 'nocrit') { nocrit.push(value); continue; } // equipment without slots, "name:location"
    if (!(key in kv)) kv[key] = value;
  }
  return { kv, blocks, weaponList, nocrit };
}

/** Biography HTML from the fluff fields. */
function fluffHtml(sections) {
  return sections.filter(([, t]) => t && t.trim())
    .map(([h, t]) => `<h3>${h}</h3>${/^\s*</.test(t) ? t : `<p>${t}</p>`}`).join('');
}

/** Location code ("LT", or a quad's "FLL") → our location key. */
const LOC_KEY = { ...Object.fromEntries(Object.entries(LOC_CODE).map(([k, code]) => [code, k])), FLL: 'la', FRL: 'ra', RLL: 'll', RRL: 'rl' };

/**
 * Locations with Clan CASE, which fills no slot. The file lists it only when
 * MegaMek wouldn't add it on loading: a Clan 'Mech (or one with any Clan CASE
 * listed) has it wherever something explosive is mounted, unless opted out
 * (MegaMek's Mek.addClanCase).
 */
function clanCaseLocations({ clan, nocrit, kv, critSlots }) {
  const listed = nocrit.filter(l => /^CLCASE:/i.test(l)).map(l => LOC_KEY[l.split(':')[1].trim().toUpperCase()]).filter(Boolean);
  const out = new Set(listed);
  if (clan || listed.length) {
    const optedOut = String(kv.clancaseoptedoutlocs ?? '').split(',').map(c => LOC_KEY[c.trim().toUpperCase()]);
    const explosive = (x) => x.type === 'ammo' || /gauss|improved heavy .*laser|capacitor/i.test(x.name);
    for (const [loc, slots] of Object.entries(critSlots)) if (!optedOut.includes(loc) && slots.some(explosive)) out.add(loc);
  }
  return [...out].filter(loc => !critSlots[loc]?.some(x => x.type === 'case'));
}

/** Equipment read from the critical slots by tw-mech-gear.mjs. */
const OWN_RULES = /ppc\s*capacitor|(small|medium|large)\s*shield|spikes|environmental\s*sealing|industrial\s*(triple|tsm)/i;

/** Parse a MegaMek .mtf 'Mech file. */
export function parseMtf(text) {
  const warnings = [];
  const { kv, blocks, weaponList, nocrit } = readMtf(text);
  const tons = num(kv.mass);
  const config = kv.config || 'Biped';
  const clan = /clan/i.test(kv.techbase || '') && !/mixed \(is/i.test(kv.techbase || '');
  if (/quad/i.test(config)) warnings.push("Quad 'Mech: the front legs are stored as the arm locations and the rear legs as the legs (four-legged rules aren't automated).");
  if (/lam|tripod/i.test(config)) warnings.push(`${config} configuration isn't modelled; imported as a biped.`);
  if (!tons) warnings.push('No tonnage (mass) found.');

  // Armor and internal structure.
  const armor = {}, structure = {};
  for (const k of ['head', 'ct', 'ctRear', 'lt', 'ltRear', 'rt', 'rtRear', 'la', 'ra', 'll', 'rl']) armor[k] = { value: 0, max: 0 };
  for (const [key, loc] of Object.entries(ARMOR_KEYS)) {
    // Patchwork armor names the type first: "IS Reactive(Inner Sphere):26".
    if (kv[key] !== undefined) { const v = num(kv[key].split(':').pop()); armor[loc] = { value: v, max: v }; }
  }
  const is = mechInternalStructure(tons, /quad/i.test(kv.config || ''));
  // Two critical slots of equipment fit in one slot of a superheavy 'Mech.
  const slotsOf = (w) => tons > 100 ? Math.ceil(w.slots / 2) : w.slots;
  for (const [loc, v] of Object.entries(is)) structure[loc] = { value: v, max: v };

  // Critical slots → our slot model; weapons are built from runs of their slots
  // (which also tells rear-mounted weapons apart).
  const critSlots = {}, weapons = [], catalogOf = new Map(), bins = [], spreads = new Map();
  let sinks = 0;
  for (const loc of ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl']) {
    const lines = [...(blocks[loc] || [])];
    const size = ['head', 'll', 'rl'].includes(loc) ? 6 : 12;
    // Heads and legs carry 6 slots; .mtf pads them to 12 with empties.
    while (lines.length > size && /^-?empty-?$/i.test(lines[lines.length - 1])) lines.pop();
    if (lines.length > size) warnings.push(`${LOC_CODE[loc]} lists ${lines.length} slots (expected ${size}).`);
    let run = null, sink = null;
    critSlots[loc] = lines.map((raw) => {
      const c = classifyMechSlot(raw, clan);
      const slot = { name: c.name, type: c.type, hit: false };
      if (c.type === 'weapon') {
        const key = c.spread ? `#${c.spread}` : `${c.weapon.name}|${c.rear}`;
        if (c.spread && spreads.has(key)) run = spreads.get(key);
        else if (!run || run.key !== key || run.count >= slotsOf(c.weapon)) {
          const entry = weaponEntry(c.weapon, `${LOC_CODE[loc]}${c.rear ? ' (R)' : ''}`);
          weapons.push(entry);
          catalogOf.set(entry.id, c.weapon);
          run = { key, count: 0, id: entry.id };
          if (c.spread) spreads.set(key, run);
        }
        run.count++;
        slot.weaponId = run.id;
      } else run = null;
      // Number the heat sinks: combat takes hit slots with the same name for one sink.
      if (c.sinkSlots) {
        if (sink?.slots !== c.sinkSlots || sink.count >= sink.slots) sink = { slots: c.sinkSlots, count: 0, name: `${c.name} #${++sinks}` };
        sink.count++;
        slot.name = sink.name;
      } else sink = null;
      if (c.type === 'ammo') {
        if (c.ammo) bins.push({ raw, ammo: c.ammo, slot });
        else warnings.push(`Unknown ammunition "${raw}" (${LOC_CODE[loc]}).`);
      }
      if (c.type === 'equipment') slot.name = c.name;
      return slot;
    });
  }
  // Split weapons: a run shorter than the weapon's slot count continues in the
  // adjacent location (arm ↔ side torso, side torso ↔ center torso, leg ↔ side
  // torso). Merge the two halves into one weapon, listed in the torso.
  const ADJ = { la: 'lt', ra: 'rt', ll: 'lt', rl: 'rt', lt: 'ct', rt: 'ct' };
  const runLen = (id, loc) => (critSlots[loc] || []).filter(x => x.weaponId === id).length;
  for (const w of [...weapons]) {
    const cw = catalogOf.get(w.id);
    const loc = Object.keys(LOC_CODE).find(k => LOC_CODE[k] === w.location.slice(0, 2));
    if (!cw || !loc || runLen(w.id, loc) >= slotsOf(cw)) continue;
    for (const other of [ADJ[loc], ...Object.keys(ADJ).filter(k => ADJ[k] === loc)].filter(Boolean)) {
      const mate = weapons.find(x => x !== w && x.name === w.name && catalogOf.get(x.id) === cw && x.location.slice(0, 2) === LOC_CODE[other] && runLen(x.id, other) < slotsOf(cw));
      if (!mate || runLen(w.id, loc) + runLen(mate.id, other) !== slotsOf(cw)) continue;
      const keep = ['la', 'ra', 'll', 'rl'].includes(loc) ? mate : w, drop = keep === w ? mate : w;
      for (const sl of Object.values(critSlots).flat()) if (sl.weaponId === drop.id) sl.weaponId = keep.id;
      weapons.splice(weapons.indexOf(drop), 1);
      break;
    }
  }

  // Artemis fire control: each location's units link to its launchers.
  for (const slots of Object.values(critSlots)) {
    const list = [];
    let v5 = 0;
    for (const x of slots) {
      if (x.type === 'weapon') { const w = weapons.find(y => y.id === x.weaponId); if (w && !list.includes(w)) list.push(w); }
      const kind = x.type === 'equipment' ? artemisKind(x.name) : null;
      if (kind === 'artemis4' || (kind === 'artemis5' && v5++ % 2 === 0)) list.push(kind); // Artemis V fills 2 slots
    }
    linkArtemis(list);
  }

  // Record-sheet order: arms, torsos, head, legs.
  const ORDER = ['LA', 'RA', 'LT', 'RT', 'CT', 'HD', 'LL', 'RL'];
  weapons.sort((x, y) => ORDER.indexOf(x.location.slice(0, 2)) - ORDER.indexOf(y.location.slice(0, 2)));
  const feeds = assignAmmo(weapons, bins, catalogOf, warnings);
  for (const bin of bins) if (feeds.has(bin)) bin.slot.weaponId = feeds.get(bin);

  // Cross-check against the file's weapon list.
  const listed = weaponList.filter(l => l.includes(',')).length;
  if (listed && listed !== weapons.length) warnings.push(`The file lists ${listed} weapons; ${weapons.length} were found in the critical slots.`);
  // Vehicular mine dispensers: a slot each, two loads.
  for (const [loc, slots] of Object.entries(critSlots)) for (const sl of slots) if (sl.type === 'equipment' && /mine\s*dispenser/i.test(sl.name)) {
    const d = mineDispenser(loc.toUpperCase());
    weapons.push(d);
    Object.assign(sl, { type: 'weapon', name: d.name, weaponId: d.id });
  }
  const equipNames = Object.values(critSlots).flat().filter(s => s.type === 'equipment' && !/artemis/i.test(s.name)).map(s => s.name);
  const known = gearFromNames(equipNames).used; // MASC, TSM, ECM, probes, C3: read from the slots (tw-gear.mjs)
  const unknown = equipNames.filter(n => !known.includes(n) && !meleeKind(n) && !OWN_RULES.test(n) && !isSupport(n)); // physical weapons: tw-melee.mjs
  if (unknown.length) warnings.push(`Other equipment (no automated effect): ${[...new Set(unknown)].join(', ')}.`);

  // Heat sinks: "20 Single" / "17 Clan Double" / "10 IS Double".
  const hs = String(kv['heat sinks'] || '').match(/(\d+)\s*(.*)/);
  const engine = String(kv.engine || '').match(/(\d+)\s*(.*?)\s*Engine/i);
  const name = [kv.chassis, kv.model].filter(Boolean).join(' ');
  const system = {
      tonnage: tons, weightClass: mechWeightClass(tons), techBase: kv.techbase || '', omni: /omni/i.test(config), era: kv.era || '',
      movement: { walk: num(kv['walk mp']), jump: num(kv['jump mp']) },
      engineType: engine ? engine[2] || 'Fusion' : (kv.engine || ''), engineRating: engine ? num(engine[1]) : 0, gyroType: /standard/i.test(kv.gyro ?? '') ? '' : kv.gyro ?? '', cockpitType: /standard/i.test(kv.cockpit ?? '') ? '' : kv.cockpit ?? '',
      heatSinks: { count: hs ? num(hs[1]) : 10, type: /double|laser/i.test(hs?.[2] || '') ? 'double' : 'single' },
      structureType: structureName(kv.structure), armor, structure, critSlots, caseLocations: clanCaseLocations({ clan, nocrit, kv, critSlots }), weapons,
      biography: fluffHtml([['Overview', kv.overview], ['Capabilities', kv.capabilities], ['Deployment', kv.deployment], ['History', kv.history]])
  };
  // "Ferro-Fibrous(Clan)"; patchwork names each location's type before its points.
  const read = (text) => { const m = /^(?:IS |Clan )?(.*?)\s*\((Clan|Inner Sphere)[^)]*\)/i.exec(text || ''); return [armorKey('mech', m ? m[1] : text || ''), /clan/i.test(m?.[2] || '') ? 'clan' : 'is']; };
  const [key, tech] = read(kv.armor), at = Object.entries(kv).filter(([k]) => / armor$/.test(k) && k !== 'armor').map(([k, v]) => [k, v, num(v.split(':').pop())]);
  const front = { rtl: 'lt', rtr: 'rt', rtc: 'ct' }; // a torso's rear has its front's armor
  const patch = key === 'patchwork' ? at.map(([k, , n]) => { const loc = k.split(' ')[0]; return [...read(kv[`${front[loc] ?? loc} armor`]), n]; }) : null;
  const byLoc = Object.fromEntries(at.map(([k, v]) => [ARMOR_KEYS[k], read(v)[0]]).filter(([loc]) => loc && !/Rear$/.test(loc)));
  Object.assign(system, armorData('mech', system, { byLoc, key, tech, points: at.reduce((t, [, , n]) => t + n, 0), patch }));
  return { type: 'mech', name: kv.clanname ? `${name} (${kv.clanname})` : name, warnings, system, sprite: mtfSpriteQuery(kv) };
}

/* ------------------------------------------------------------------ */
/*  .blk (vehicles, aerospace, battle armor, infantry)                  */
/* ------------------------------------------------------------------ */

/** Read the <tag> … </tag> blocks of a .blk file into { tag: [lines] }. */
export function readBlk(text) {
  const out = {};
  const re = /<([^/>][^>]*)>\s*\n?([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(String(text).replace(/\r/g, '')))) {
    out[m[1].trim()] = m[2].split('\n').map(s => s.trim()).filter(s => s.length);
  }
  return out;
}
export const first = (b, k) => b[k]?.[0] ?? '';

/** Load a location's equipment lines into weapons / ammo bins. */
/** A mine dispenser with its two loads (laid from the sheet's Lay mines…). */
/** Battle armor's tube artillery (TO:AUE p. 96), which the catalog leaves out: what it does is in tw-artillery.mjs. */
const TUBE = { name: 'BA Tube Artillery', family: 'BA_TUBE', heat: 0, damage: 0, cluster: 0, min: 0, s: 0, m: 0, l: 0 };
const mineDispenser = (location) => ({ id: rid(), name: 'Mine Dispenser', location, heat: 0, damage: 0, clusterSize: 0, rangeMin: 0, rangeS: 0, rangeM: 0, rangeL: 0, ammoType: 'Mines', ammo: 2, shotsPerTon: 0 });

function loadEquipment(lines, location, { clan }, weapons, catalogOf, bins, other) {
  const inOrder = [];
  for (const raw of lines || []) {
    const c = cleanEquipmentName(raw.split(':')[0]);
    const fcs = artemisKind(c.name);
    if (fcs) { inOrder.push(fcs); continue; }
    if (/minedispenser|mine dispenser/i.test(c.name)) {
      weapons.push(mineDispenser(c.turret && location !== 'Turret' ? 'Turret' : location));
      continue;
    }
    if (/ammo|pods/i.test(c.name)) {
      const a = findAmmo(c.name, { clan });
      if (a) bins.push({ raw, ammo: a });
      else other.push(c.name);
      continue;
    }
    const w = findWeapon(c.name, { clan });
    if (w) {
      const entry = weaponEntry(w, c.turret && location !== 'Turret' ? 'Turret' : `${location}${c.rear ? ' (rear)' : ''}`);
      weapons.push(entry);
      inOrder.push(entry);
      catalogOf.set(entry.id, w);
    } else other.push(c.name);
  }
  linkArtemis(inOrder);
}

export const blkClan = (b) => /clan/i.test(first(b, 'type'));
export const blkName = (b) => [first(b, 'Name'), first(b, 'Model')].filter(Boolean).join(' ');
export const blkBio = (b) => fluffHtml([['Overview', b.overview?.join(' ')], ['Capabilities', b.capabilities?.join(' ')], ['Deployment', b.deployment?.join(' ')], ['History', b.history?.join(' ')]]);
const ENGINE_CODES = { 0: 'Fusion', 1: 'ICE', 2: 'XL', 3: 'XXL', 4: 'Light', 5: 'Compact', 6: 'Fuel Cell', 7: 'Fission', 8: 'None' };

/**
 * The armor type of a unit: what goes in its system data. `points` is the file's
 * total (battle armor: one trooper's), `patch` [[key, tech, points]] for armor of
 * several types, `byLoc` which location has which. The weight is only stored where the sheet can't work it out.
 */
function armorData(type, sys, { key, tech, points, patch = null, byLoc = {} }) {
  const data = { armorType: patch ? 'patchwork' : key, armorTech: tech };
  if (patch) Object.assign(data, { armorTons: patchworkTons(type, sys, patch), armorByLoc: byLoc });
  else if (points !== armorPoints(type, sys)) data.armorTons = armorTons(type, { ...sys, ...data }, points) ?? 0;
  return data;
}

/** Whether a .blk unit's armor is Clan-made: by the file's tech level for it (MegaMek TechConstants), else as the unit. */
export function blkArmorClan(b) {
  const level = first(b, 'armor_tech_level') || first(b, 'armor_tech');
  return level === '' ? blkClan(b) : [2, 6, 8, 10, 12].includes(num(level));
}

/** The same from a .blk file. `parts`: [name in the file, points, location on the sheet] of each location. */
function blkArmor(b, type, sys, parts, { support = false } = {}) {
  const tech = blkArmorClan(b) ? 'clan' : 'is';
  const code = num(first(b, 'armor_type')), points = parts.reduce((t, [, n]) => t + n, 0);
  if (support && code !== 7 && code !== 0) return armorData(type, { ...sys, armorType: 'bar' }, { key: 'bar', tech, points });
  const patch = code === 7 ? parts.map(([name, n]) => [armorKey(type, num(first(b, `${name}_armor_type`))), /clan/i.test(first(b, `${name}_armor_tech`)) ? 'clan' : 'is', n]) : null;
  const byLoc = patch ? Object.fromEntries(parts.map(([, , loc], i) => [loc, patch[i][0]]).filter(([loc]) => loc)) : {};
  return armorData(type, sys, { key: armorKey(type, code), tech, points, patch, byLoc });
}

/** The sheet's facing for a vehicle location (a superheavy's front sides, a dual turret's rear one). */
const FACING_OF = { Front: 'front', Right: 'right', Left: 'left', 'Front Right': 'right', 'Front Left': 'left', Rear: 'rear', Turret: 'turret', Rotor: 'rotor' };

function parseVehicle(b, warnings) {
  const clan = blkClan(b);
  const tons = num(first(b, 'tonnage'));
  const unitType = first(b, 'UnitType');
  const motion = first(b, 'motion_type').toLowerCase();
  const movementType = unitType === 'VTOL' || motion === 'vtol' ? 'vtol' : ({ tracked: 'tracked', wheeled: 'wheeled', hover: 'hover', naval: 'naval', hydrofoil: 'hydrofoil', submarine: 'submarine', wige: 'wige' }[motion] || 'tracked');
  const armorVals = (b.armor || []).map(num);
  const vtol = movementType === 'vtol';
  // Superheavy and large support vehicles have two facings on each side: front, front right, front left, rear right, rear left, rear, turrets.
  const big = 'Front Right Equipment' in b;
  const [front, right, left, rear, turret, second] = big ? [0, 1, 2, 5, 6, 7] : vtol ? [0, 1, 2, 3, 5, 6] : [0, 1, 2, 3, 4, 5];
  const hasTurret = armorVals.length > turret;
  const av = (i) => ({ value: armorVals[i] ?? 0, max: armorVals[i] ?? 0 });
  const armor = { front: av(front), right: av(right), left: av(left), rear: av(rear), turret: av(turret), rotor: vtol ? av(4) : av(-1) };
  if (big) warnings.push(`The sheet has one side facing where this vehicle has two: it shows the front sides' armor. The rear sides have ${armorVals[3] ?? 0} (right) and ${armorVals[4] ?? 0} (left).`);
  if (armorVals.length > second) warnings.push(`The sheet has one turret where this vehicle has two: it shows the rear turret's armor, with the weapons of both. The front turret has ${armorVals[second]}.`);
  const weapons = [], catalogOf = new Map(), bins = [], other = [];
  for (const [tag, loc] of [['Front Equipment', 'Front'], ['Right Equipment', 'Right'], ['Left Equipment', 'Left'], ['Rear Equipment', 'Rear'], ['Turret Equipment', 'Turret'], ['Rear Turret Equipment', 'Turret'], ['Front Turret Equipment', 'Turret'],
    ['Front Right Equipment', 'Right'], ['Rear Right Equipment', 'Right'], ['Front Left Equipment', 'Left'], ['Rear Left Equipment', 'Left'], ['Rotor Equipment', 'Rotor'], ['Body Equipment', 'Body']]) {
    loadEquipment(b[tag], loc, { clan }, weapons, catalogOf, bins, other);
  }
  assignAmmo(weapons, bins, catalogOf, warnings);
  // Special equipment (MASC, supercharger, ECM, probes, C3) goes to the unit's gear record.
  const { gear, used } = gearFromNames(other);
  // PPC capacitors: one for each PPC, as far as they go.
  const caps = other.filter(n => isCapacitor({ name: n })).length;
  for (const w of weapons.filter(x => /PPC/i.test(x.name)).slice(0, caps)) w.capacitor = true;
  const extras = other.filter(n => !/^(is|cl|clan)?\s*case(\s*ii)?$/i.test(n) && !used.includes(n) && !isCapacitor({ name: n }) && !isSupport(n));
  if (extras.length) warnings.push(`Other equipment (no automated effect): ${[...new Set(extras)].join(', ')}.`);
  const structure = Math.ceil(tons / 10);
  warnings.push(`Internal structure set to ${structure} (⌈tonnage / 10⌉, the per-location value) for the sheet's single structure pool.`);
  const system = {
      tonnage: tons, weightClass: tons >= 80 ? 'Assault' : tons >= 60 ? 'Heavy' : tons >= 40 ? 'Medium' : 'Light',
      techBase: clan ? 'Clan' : 'Inner Sphere', omni: first(b, 'omni') === '1' || /omni/i.test(first(b, 'UnitType')), era: first(b, 'year'),
      movementType, movement: { cruise: num(first(b, 'cruiseMP')), flank: Math.ceil(num(first(b, 'cruiseMP')) * 1.5) },
      engineType: ENGINE_CODES[num(first(b, 'engine_type'))] ?? '', hasTurret, armor,
      structure: { value: structure, max: structure }, ...troopSpace(b),
      hasCASE: other.some(n => /case/i.test(n)), weapons, gear, support: readSupport(equipmentLines(b)), biography: blkBio(b)
  };
  // Support vehicles have armor by its Barrier Armor Rating and tech rating (A–F).
  const support = /support/i.test(unitType);
  if (support) Object.assign(system, { bar: num(first(b, 'barrating')) || 10, armorRating: TECH_RATINGS[num(first(b, 'armor_tech_rating'))] ?? '' });
  const names = big ? ['Front', 'Front Right', 'Front Left', 'Rear Right', 'Rear Left', 'Rear', 'Turret', 'Front Turret'] : ['Front', 'Right', 'Left', 'Rear', ...(vtol ? ['Rotor'] : []), 'Turret', 'Front Turret'];
  Object.assign(system, blkArmor(b, 'ground_vehicle', system, armorVals.map((n, k) => [names[k], n, FACING_OF[names[k]]]), { support }));
  return { type: 'ground_vehicle', name: blkName(b), warnings, system };
}

const DROGUE = /refuel+ing\s*drogue/i;
/** A tanker: its drogues, and the tons in its liquid cargo bays, which it is there to give away. */
function tanker(b) {
  const drogues = equipmentLines(b).filter(l => DROGUE.test(l)).length;
  return { drogues, giveFuel: drogues ? Math.round((b.transporters ?? []).map(l => l.toLowerCase().split(':')).reduce((t, [kind, size]) => t + (kind === 'liquidcargobay' ? num(size) : 0), 0) * 100) / 100 : 0 };
}
function parseAero(b, warnings, type) {
  const clan = blkClan(b);
  const tons = num(first(b, 'tonnage'));
  const safe = num(first(b, 'SafeThrust'));
  const armorVals = (b.armor || []).map(num);
  const loc = (i) => ({ value: armorVals[i] ?? 0, max: armorVals[i] ?? 0, threshold: Math.ceil((armorVals[i] ?? 0) / 10) });
  const si = num(first(b, 'structural_integrity')) || Math.max(Math.floor(tons / 10), safe);
  const weapons = [], catalogOf = new Map(), bins = [], other = [];
  for (const [tag, where] of [['Nose Equipment', 'Nose'], ['Left Wing Equipment', 'Left Wing'], ['Right Wing Equipment', 'Right Wing'], ['Aft Equipment', 'Aft'], ['Fuselage Equipment', 'Fuselage'], ['Body Equipment', 'Fuselage'], ['Wings Equipment', 'Fuselage'],
    ['Left Side Equipment', 'Left Wing'], ['Right Side Equipment', 'Right Wing']]) {
    loadEquipment(b[tag], where, { clan }, weapons, catalogOf, bins, other);
  }
  assignAmmo(weapons, bins, catalogOf, warnings);
  const { gear } = gearFromNames(other);
  const extras = other.filter(n => !/^(is|cl|clan)?\s*case(\s*ii)?$|targeting\s*computer/i.test(n) && !isSupport(n) && !DROGUE.test(n));
  if (extras.length) warnings.push(`Other equipment (no automated effect): ${[...new Set(extras)].join(', ')}.`);
  const system = {
      tonnage: tons, weightClass: tons >= 75 ? 'Heavy' : tons >= 50 ? 'Medium' : 'Light', techBase: clan ? 'Clan' : 'Inner Sphere',
      era: first(b, 'year'), omni: first(b, 'omni') === '1', conventional: ['ConvFighter', 'FixedWingSupport'].includes(first(b, 'UnitType')), vstol: num(first(b, 'vstol')) > 0,
      thrust: { safe, max: Math.ceil(safe * 1.5) }, structuralIntegrity: { value: si, max: si },
      engineType: ENGINE_CODES[num(first(b, 'engine_type'))] ?? '',
      heatSinks: { count: num(first(b, 'heatsinks')), type: num(first(b, 'sink_type')) === 1 ? 'double' : 'single' },
      fuel: num(first(b, 'fuel')), fuelMax: num(first(b, 'fuel')), ...tanker(b),
      // The file lists nose, right wing, left wing, aft.
      armor: { nose: loc(0), leftWing: loc(2), rightWing: loc(1), aft: loc(3) },
      // Clan fighters have CASE without listing it (MegaMek's Aero.addClanCase).
      hasCASE: (clan && type === 'aerospace_fighter') || other.some(n => /case/i.test(n)), weapons, gear: { tc: gear.tc }, support: readSupport(equipmentLines(b)), biography: blkBio(b),
      ...(type === 'small_craft' ? { cargoCapacity: cargoBays(b) } : {})
  };
  const names = type === 'small_craft' ? ['Nose', 'Right Side', 'Left Side', 'Aft'] : ['Nose', 'Right Wing', 'Left Wing', 'Aft'];
  Object.assign(system, blkArmor(b, type, system, armorVals.map((n, k) => [names[k], n, ['nose', 'rightWing', 'leftWing', 'aft'][k]]), { support: first(b, 'UnitType') === 'FixedWingSupport' }));
  // Early primitive small craft: their points are what was left of the armor bought (two thirds).
  if (type === 'small_craft' && num(first(b, 'armor_type')) === 40) system.armorTons = armorTons(type, system, Math.ceil(armorVals.reduce((t, n) => t + n, 0) / 0.66));
  return { type, name: blkName(b), warnings, system };
}

/** Room for infantry, and whether there is any cargo space at all: "troopspace:6", "cargobay:4.5:1:1". */
function troopSpace(b) {
  const list = (b.transporters ?? []).map(l => l.toLowerCase().split(':')), sum = (...kinds) => list.reduce((t, [kind, size]) => t + (kinds.includes(kind.trim()) ? num(size) : 0), 0), tons = Math.round(sum('troopspace', 'cargobay', 'infantrybay') * 100) / 100;
  return { troopSpace: tons, hasCargo: tons > 0 };
}
/** Tons of cargo space in the <transporters> block (whole tons: supplies are counted in them). */
const cargoBays = (b) => Math.floor((b.transporters ?? []).map(l => l.toLowerCase().split(':')).reduce((t, [kind, size]) => t + (kind === 'cargobay' ? num(size) : 0), 0));

const BA_WEIGHT = { 0: 'pal', 1: 'light', 2: 'medium', 3: 'heavy', 4: 'assault' };
const BA_ARMOR = { 31: 'basic', 32: 'standard', 33: 'improved', 34: 'prototype' };
const MANIPULATOR_NAMES = [
  [/heavy\s*battle\s*claw/i, 'heavyClaw'], [/vibro/i, 'vibroClaw'], [/magnet/i, 'magneticClaw'], [/battle\s*claw/i, 'battleClaw'],
  [/armored\s*glove/i, 'armoredGlove'], [/cargo\s*lifter/i, 'cargoLifter'], [/basic\s*manipulator|manipulator/i, 'basic']
];

/** A battle armor suit's or ProtoMech's armor type. */
const blkSuitArmor = (b, type, sys, points) => blkArmor(b, type, sys, [['', points]]);

/** Jumping MP with what helps a suit jump (MegaMek BattleArmor.getJumpMP): mechanical boosters make 1 of none, a partial wing (in an atmosphere) and a jump booster 1 more each. */
function suitJump(jets, { mechanical, wing, booster }) {
  const mp = jets || (mechanical ? 1 : 0);
  return mp ? mp + (wing ? 1 : 0) + (booster ? 1 : 0) : 0;
}

function parseBattleArmor(b, warnings) {
  const clan = blkClan(b);
  const troopers = num(first(b, 'Trooper Count')) || (clan ? 5 : 4);
  const motion = first(b, 'motion_type').toLowerCase();
  const jumpish = num(first(b, 'jumpingMP'));
  // What each trooper carries: the same for everyone, or a piece only some have (then one fires it).
  const each = Array.from({ length: troopers }, (_, i) => b[`Trooper ${i + 1} Equipment`] || []), dispenser = /mine\s*dispenser/i;
  const own = (each[0] ?? []).filter(l => !dispenser.test(l) && each.every(t => t.includes(l))), some = [...new Set(each.flat().filter(l => !dispenser.test(l) && !each.every(t => t.includes(l))))];
  const lines = [...(b['Point Equipment'] || []), ...(b['Squad Equipment'] || []), ...own, ...some.map(l => /ammo/i.test(l) ? l : `${l}:SSWM`)];
  const weapons = [], catalogOf = new Map(), manipulators = { left: 'none', right: 'none' }, mineClearing = Object.values(b).flat().some(l => /MineClearance/i.test(String(l)));
  const equipment = { stealth: BA_ARMOR[num(first(b, 'armor_type'))] || 'none', mimetic: num(first(b, 'armor_type')) === 36, camo: false,
    fireResistant: num(first(b, 'armor_type')) === 35, magneticClamps: false, bodyMissiles: false, missilesJettisoned: false };
  const other = [], bins = [], gear = { ecm: '', ecmMode: '', probe: '', c3: '', c3Network: '', destroyed: {} }, boost = {};
  let apDone = false;
  for (const raw of lines) {
    // "name[:DWP][:SSWM][:APM][:OMNI][:Body|LA|RA|TU][:Shots4#]"
    const [nameRaw, ...tags] = raw.split(':').map(x => x.trim());
    const name = cleanEquipmentName(nameRaw).name;
    const loc = tags.map(x => x.toUpperCase()).find(x => ['BODY', 'LA', 'RA', 'TU'].includes(x)) ?? '';
    const manip = MANIPULATOR_NAMES.find(([re]) => re.test(name));
    if (manip && /manipulator|claw|glove|lifter/i.test(name)) {
      if (loc === 'LA') manipulators.left = manip[1];
      else if (loc === 'RA') manipulators.right = manip[1];
      else if (manipulators.left === 'none') manipulators.left = manip[1]; else manipulators.right = manip[1];
      continue;
    }
    if (/magnetic\s*clamp/i.test(name)) { equipment.magneticClamps = true; continue; }
    // What makes them faster, their electronics, and the slots that armor takes up (its kind has a tag of its own).
    const quick = /myomer\s*booster/i.test(name) ? 'myomer' : /mechanical\s*jump\s*booster/i.test(name) ? 'mechanical' : /jump\s*booster/i.test(name) ? 'booster' : /partial\s*wing/i.test(name) ? 'wing' : '';
    if (quick) { boost[quick] = true; continue; }
    if (/ECM/.test(name)) { gear.ecm = /angel/i.test(name) ? 'baAngel' : 'ba'; continue; }
    if (/improved\s*sensors/i.test(name)) { gear.probe = 'baImproved'; continue; }
    if (/active\s*probe/i.test(name)) { gear.probe = clan || /^CL/i.test(name) ? 'baClanLight' : 'baLight'; continue; }
    if (/C3/.test(name) && !/ammo/i.test(name)) { gear.c3 = /C3i/i.test(name) ? 'c3i' : 'slave'; continue; }
    if (/\b(reactive|reflective|reflec)\b/i.test(name)) continue;
    if (/mine\s*dispenser/i.test(name)) continue; // counted below
    if (/camo/i.test(name)) { equipment.camo = true; continue; }
    if (/stealth|mimetic|fire[\s-]?resist/i.test(name) || /APMount|AP Mount|Detachable\s*Weapon\s*Pack|BA Advanced|jump\s*jet|vtol|umu/i.test(name)) continue;
    if (/ammo/i.test(name)) { bins.push({ raw, name }); continue; }
    // Anti-personnel weapons ride an AP mount ("…:APM:LA"): one AP attack per turn.
    if (tags.some(x => /^APM$/i.test(x)) || /^Infantry/i.test(name)) {
      if (!apDone) weapons.push({ id: rid(), name: name.replace(/^Infantry/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim() || 'Anti-personnel weapon', location: 'arm', ap: true, heat: 0, damage: 0, clusterSize: 0, rangeMin: 0, rangeS: 0, rangeM: 0, rangeL: 0, ammoType: '', ammo: 0 });
      apDone = true;
      continue;
    }
    const w = /tube\s*artillery/i.test(name) ? TUBE : findWeapon(name, { clan, ba: true });
    if (!w) { other.push(name); continue; }
    const has = (t) => tags.some(x => x.toUpperCase() === t);
    const entry = weaponEntry(w, loc === 'LA' || loc === 'RA' ? 'arm' : loc === 'TU' ? 'turret' : 'body', { ...(has('SSWM') ? { support: true } : {}), ...(has('DWP') ? { dwp: true } : {}) });
    weapons.push(entry);
    catalogOf.set(entry.id, w);
    if (w.cluster && loc === 'BODY' && !clan && !has('DWP')) equipment.bodyMissiles = true;
  }
  // "BA-SRM2 Ammo:Body:Shots2#": a bin feeds a launcher of its size, the one with
  // the fewest shots so far (several bins can feed one launcher).
  for (const bin of bins) {
    const a = findAmmo(bin.name, { clan });
    const users = weapons.filter(x => a && catalogOf.get(x.id)?.family === a.family);
    const w = (users.some(x => x.clusterSize === a.rack) ? users.filter(x => x.clusterSize === a.rack) : users).sort((x, y) => x.ammo - y.ammo)[0];
    if (!w) { other.push(bin.name); continue; }
    w.ammo += num((bin.raw.match(/Shots(\d+)/i) || [])[1]) || a.shots || 0;
    w.ammoType = ammoLabel(a);
  }
  // Mine dispensers: two loads each, whoever carries them.
  const mines = [...(b['Point Equipment'] || []), ...(b['Squad Equipment'] || []), ...each.flat()].filter(l => dispenser.test(l));
  if (mines.length) weapons.push({ ...mineDispenser(mines.some(l => /:(LA|RA)\b/i.test(l)) ? 'arm' : 'body'), ammo: 2 * mines.length });
  if (other.length) warnings.push(`Other equipment (no automated effect): ${[...new Set(other)].join(', ')}.`);
  if (equipment.bodyMissiles) warnings.push('Inner Sphere body-mounted missile launchers: marked as not yet jettisoned (no jumping or anti-\'Mech attacks until they are).');
  return {
    type: 'battle_armor', name: blkName(b), warnings,
    system: {
      squadSize: troopers, techBase: clan ? 'clan' : 'is', weightClass: BA_WEIGHT[num(first(b, 'weightclass'))] || 'medium',
      chassis: /quad/i.test(first(b, 'chassis')) ? 'quad' : 'humanoid', armorValue: num(first(b, 'armor')), troopers: [],
      movement: { ground: num(first(b, 'cruiseMP')) + (boost.myomer ? BA_WEIGHT[num(first(b, 'weightclass'))] === 'heavy' || BA_WEIGHT[num(first(b, 'weightclass'))] === 'assault' ? 1 : 2 : boost.mechanical ? 1 : 0),
        jump: suitJump(motion === 'jump' ? jumpish : 0, boost), vtol: motion === 'vtol' ? jumpish : 0, umu: motion === 'umu' ? jumpish : 0 },
      manipulators, mineClearing, equipment, gear, era: first(b, 'year'), weapons, biography: blkBio(b),
      ...blkSuitArmor(b, 'battle_armor', { armorValue: num(first(b, 'armor')) }, num(first(b, 'armor')))
    }
  };
}

const PROTO_SECTIONS = [['Head Equipment', 'Head'], ['Torso Equipment', 'Torso'], ['Right Arm Equipment', 'Right Arm'], ['Left Arm Equipment', 'Left Arm'],
  ['Legs Equipment', 'Legs'], ['Main Gun Equipment', 'Main Gun'], ['Body Equipment', 'Body']];

function parseProtoMech(b, warnings) {
  const clan = blkClan(b);
  const tons = num(first(b, 'tonnage'));
  const motion = first(b, 'motion_type').toLowerCase();
  const chassis = motion === 'quad' ? 'quad' : motion === 'wige' ? 'glider' : 'biped';
  // Head, torso, right arm, left arm, legs and, with six values, the main gun.
  const armorVals = (b.armor || []).flatMap(l => l.split(/\s+/)).map(num);
  const armor = Object.fromEntries(['head', 'torso', 'ra', 'la', 'legs', 'mainGun'].map((k, i) => [k, { value: armorVals[i] ?? 0, max: armorVals[i] ?? 0 }]));
  const structure = Object.fromEntries(Object.entries(protoStructure(tons, { quad: chassis === 'quad', mainGun: armorVals.length > 5 })).map(([k, n]) => [k, { value: n, max: n }]));
  const weapons = [], catalogOf = new Map(), bins = [], other = [];
  for (const [tag, location] of PROTO_SECTIONS) {
    // Ammunition is counted in shots: "Clan Ammo SRM-2 (10)".
    const lines = (b[tag] || []).map(l => l.replace(/:SIZE:[\d.]+/i, '').replace(/^\(R\)\s*/, ''));
    const n = bins.length;
    loadEquipment(lines.map(l => l.replace(/\s*\((\d+)\)$/, '')), location, { clan }, weapons, catalogOf, bins, other);
    const counts = lines.filter(l => /ammo/i.test(l) && findAmmo(cleanEquipmentName(l.replace(/\s*\((\d+)\)$/, '')).name, { clan })).map(l => num(l.match(/\((\d+)\)$/)?.[1]) || null);
    bins.slice(n).forEach((bin, i) => { if (counts[i]) bin.shots = counts[i]; });
  }
  assignAmmo(weapons, bins, catalogOf, warnings);
  const has = (re) => other.some(n => re.test(n));
  const gear = {
    ecm: has(/ECM/i) ? ecmKind(other.find(n => /ECM/i.test(n))) : '', probe: has(/probe/i) ? probeKind(other.find(n => /probe/i.test(n))) : '',
    booster: has(/myomer\s*booster/i), magneticClamp: has(/magnetic\s*clamp/i), melee: has(/quad\s*melee/i) ? 'quad' : has(/melee/i) ? 'weapon' : '', destroyed: {}
  };
  const wing = has(/partial\s*wing/i);
  const extras = other.filter(n => !/jump\s*jet|EI\s*Interface|ECM|probe|myomer\s*booster|magnetic\s*clamp|partial\s*wing|melee/i.test(n));
  if (extras.length) warnings.push(`Other equipment (no automated effect): ${[...new Set(extras)].join(', ')}.`);
  if (wing) warnings.push('Partial wing: +2 Jumping MP (standard atmosphere) included.');
  return {
    type: 'protomech', name: blkName(b), warnings,
    system: {
      tonnage: tons, techBase: clan ? 'Clan' : 'Inner Sphere', era: first(b, 'year'), chassis,
      movement: { walk: num(first(b, 'cruiseMP')), jump: num(first(b, 'jumpingMP')) + (wing ? 2 : 0) },
      armor, structure, gear, weapons, biography: blkBio(b), ...blkSuitArmor(b, 'protomech', { armor }, armorPoints('protomech', { armor }))
    }
  };
}

/** Fliers and divers: their platoon type and MP (MegaMek ConvInfantry.setMovementMode). */
const RARE_MOTION = {
  microcopter: ['mechanized', { ground: 1, vtol: 5 }], microlite: ['mechanized', { ground: 1, vtol: 6 }], submarine: ['mechanized', { ground: 0, umu: 3 }],
  scuba: ['foot', { ground: 1, umu: 1 }], 'motorized scuba': ['motorized', { ground: 1, umu: 2 }]
};

/** Classify a platoon's weapon for the generic tables. */
function platoonWeaponType(name) {
  const n = String(name || '').toLowerCase();
  if (/lrm/.test(n)) return 'lrm';
  if (/srm/.test(n)) return 'srm';
  if (/flamer/.test(n)) return 'flamer';
  if (/(?<!sub)machine\s*gun|\bmg\b/.test(n)) return 'mg';
  if (/laser|pulse|energy|ppc|plasma|blazer|particle/.test(n)) return 'rifleEnergy';
  return 'rifleBallistic';
}

/** What a platoon is trained for (MegaMek's bits); only the minesweepers do anything here. */
const TRAINING = ['bridge-building engineers', 'demolition engineers', 'firefighting engineers', '', 'sensor engineers', 'trench and fieldworks engineers', 'marines', 'mountain troops', 'paramedics', 'paratroops', 'TAG troops', 'xenoplanetary troops', 'SCUBA troops'];
const TAG_TROOPS = 1 << 10;

/** A platoon's own MP (TechManual; MegaMek ConvInfantry.getWalkMP): by how it moves, less for encumbering armor, two support weapons a squad and field artillery. */
function platoonMP(motion, { encumbered, heavy, second, artillery, implants }) {
  const jumps = motion === 'jump', base = { motorized: 3, tracked: 3, wheeled: 4, hover: 5 }[motion] ?? 1, slow = heavy && !implants.has('tsm_implant') && !implants.has('dermal_armor');
  let ground = encumbered ? Math.max(base - 1, 1) : base;
  if (slow && motion !== 'tracked' && !jumps) ground = Math.max(ground - 1, 0);
  if (implants.has('pl_masc') && ['leg', 'foot'].includes(motion)) ground += 1;
  if (/^Particle Cannon \(Support\)$/i.test(second?.name ?? '')) ground = Math.min(ground, 2);
  if (artillery) ground = Math.min(ground, 1);
  return { ground, jump: jumps ? 3 - (slow ? 1 : 0) : 0 };
}

function parseInfantry(b, warnings) {
  const clan = blkClan(b);
  const motion = first(b, 'motion_type').toLowerCase();
  // "Beast:Horse": the animal by name (MegaMek InfantryMount).
  const ridden = motion.match(/^beast:\s*(.+)$/)?.[1], beast = ridden ? Object.keys(BEASTS).find(k => BEASTS[k].label.toLowerCase() === ridden) : '';
  const rare = RARE_MOTION[motion];
  const platoonType = beast ? 'beast' : rare ? rare[0] : motion === 'jump' ? 'jump' : motion === 'motorized' ? 'motorized' : ['tracked', 'wheeled', 'hover'].includes(motion) ? 'mechanized' : 'foot';
  if (!beast && !rare && !['leg', 'jump', 'motorized', 'tracked', 'wheeled', 'hover'].includes(motion)) warnings.push(`Movement "${motion}" imported as foot infantry.`);
  const troopers = (num(first(b, 'squad_size')) * num(first(b, 'squadn'))) || 28;
  const secondary = num(first(b, 'secondn')) > 0 ? first(b, 'Secondary') : '';
  const weaponType = platoonWeaponType(secondary || first(b, 'Primary'));
  const sys = { techBase: clan ? 'clan' : 'is', platoonType, mechanizedType: rare ? 'hover' : platoonType === 'mechanized' ? motion : 'tracked', ...(beast ? { beast } : {}), weaponType };
  // Its own weapons and armor when the catalog has them (TechManual); else the generic tables.
  const main = infantryWeapon(first(b, 'Primary')), second = secondary ? infantryWeapon(secondary) : null;
  const arms = { primary: main?.name ?? '', secondary: second?.name ?? '', perSquad: second ? num(first(b, 'secondn')) : 0, squadSize: num(first(b, 'squad_size')) || 7, damage: 0, range: 0 };
  if (!main || (secondary && !second)) {
    arms.primary = '';
    warnings.push(`Unknown infantry weapon "${main ? secondary : first(b, 'Primary')}": the platoon uses the generic ${CI_WEAPONS[weaponType]} damage and range tables.`);
  }
  const suit = armorKit((b['Troopers Equipment'] || []).find(l => armorKit(l)));
  const yes = (tag) => /true/i.test(first(b, tag)), implants = new Set((b.augmentation ?? []).map(x => x.trim()).filter(Boolean)), worn = suit?.divisor ?? (num(first(b, 'armordivisor')) || 1);
  const sneak = { sneakCamo: yes('sneakcamo'), sneakIR: yes('sneakir'), sneakECM: yes('sneakecm'), dest: yes('dest') };
  // Dermal armor adds 1 to whatever is worn.
  const divisor = worn + (implants.has('dermal_armor') ? 1 : 0);
  const kit = { name: suit?.name ?? (sneak.dest ? 'DEST suit' : sneak.sneakCamo || sneak.sneakIR || sneak.sneakECM ? 'Sneak suit' : divisor !== 1 ? implants.has('dermal_armor') && worn === 1 ? 'Dermal armor' : 'Custom armor' : ''), divisor, encumbering: suit?.encumbering || /true/i.test(first(b, 'encumberingarmor')) };
  // Field guns with their ammunition; each needs a crew of its tonnage, at least 2.
  const weapons = [], catalogOf = new Map(), bins = [], other = [];
  loadEquipment(b['Field Guns Equipment'], 'Field gun', { clan }, weapons, catalogOf, bins, other);
  assignAmmo(weapons, bins, catalogOf, warnings);
  for (const w of weapons) w.crew = Math.max(2, Math.ceil(num(catalogOf.get(w.id)?.tons)));
  const bits = num(first(b, 'specialization')), training = TRAINING.filter((t, i) => t && bits & (1 << i));
  if (num(first(b, 'secondn')) > 1 && bits & TAG_TROOPS) implants.add('dermal_armor'); // (theirs don't slow them; only for the MP below)
  const mp = platoonMP(motion, { encumbered: kit.encumbering, heavy: num(first(b, 'secondn')) > 1 && !!second?.flags.includes('s'), second, artillery: weapons.some(w => isArtillery(w) || isArtilleryCannon(w)), implants });
  other.push(...training, ...(yes('spacesuit') ? ['space suits'] : []), ...(sneak.sneakECM ? ['the ECM of their sneak suits'] : []), ...(b.disposableWeapon ?? []).filter(Boolean).map(w => `disposable weapon: ${w}`),
    ...[...new Set((b.augmentation ?? []).map(x => x.trim()).filter(x => x && !['dermal_armor', 'pl_masc', 'tsm_implant'].includes(x)))].map(x => `implant: ${x.replace(/_/g, ' ')}`), ...[1, 2].map(n => first(b, `prostheticEnhancement${n}`)).filter(Boolean).map(x => `prosthetic: ${x}`));
  if (other.length) warnings.push(`No automated effect: ${[...new Set(other)].join(', ')}.`);
  return {
    type: 'infantry', name: blkName(b), warnings,
    system: {
      ...sys, arms, kit, mineClearing: !!(num(first(b, 'specialization')) & 8), // MegaMek's Minesweeping Engineers
      weapons, troopers: { value: troopers, max: troopers, wound: 0 },
      movement: beast ? beastMP(BEASTS[beast]) : rare ? { jump: 0, vtol: 0, umu: 0, ...rare[1] } : { ground: mp.ground, jump: mp.jump, vtol: 0, umu: 0 }, equipment: sneak, era: first(b, 'year'), biography: blkBio(b)
    }
  };
}

/** Parse a MegaMek .blk unit file. */
export function parseBlk(text) {
  const b = readBlk(text);
  return { ...parseBlocks(b), sprite: blkSpriteQuery(b) };
}

function parseBlocks(b) {
  const unitType = first(b, 'UnitType');
  const warnings = [];
  switch (unitType) {
    case 'Tank': case 'VTOL': case 'SupportTank': case 'SupportVTOL': case 'LargeSupportTank': case 'Naval':
      if (/support/i.test(unitType)) warnings.push('Support vehicle imported as a combat vehicle (BAR and support rules aren\'t modelled).');
      return parseVehicle(b, warnings);
    case 'AeroSpaceFighter': case 'Aero': case 'ConvFighter':
      return parseAero(b, warnings, 'aerospace_fighter');
    case 'FixedWingSupport':
      warnings.push('Fixed-wing support aircraft imported as an aerospace fighter (BAR and support rules aren\'t modelled).');
      return parseAero(b, warnings, 'aerospace_fighter');
    case 'SmallCraft':
      return parseAero(b, warnings, 'small_craft');
    case 'BattleArmor':
      return parseBattleArmor(b, warnings);
    case 'Infantry':
      return parseInfantry(b, warnings);
    case 'ProtoMek': case 'ProtoMech':
      return parseProtoMech(b, warnings);
    case 'Dropship': case 'Jumpship': case 'Warship': case 'SpaceStation':
      return parseShip(b, warnings);
    default:
      throw new Error(`Unsupported unit type "${unitType || 'unknown'}" (gun emplacements, buildings and handheld weapons aren't supported).`);
  }
}

/** Parse either format by file name / content. */
export function parseUnitFile(text, fileName = '') {
  const isBlk = /\.blk$/i.test(fileName) || /<UnitType>/i.test(text);
  return isBlk ? parseBlk(text) : parseMtf(text);
}

setAmmoLookup(findAmmoLabel);
