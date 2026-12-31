/**
 * Which MegaMek top-down picture belongs to a unit. Pure logic, no Foundry
 * globals, so it can run under node.
 *
 * Follows MegaMek's MekTileset: the unit's full name, then its chassis, then
 * the default picture for its kind and weight. The names come from
 * data/unit-sprites.mjs (large, so load it with import() when it's needed).
 */

const num = (v) => Number.parseFloat(v) || 0;
const up = (s) => String(s ?? '').trim().toUpperCase();

/** Look-up tables from the generated lines: { exact, chassis } Maps, name → path. */
export function spriteIndex(lines) {
  const exact = new Map(), chassis = new Map();
  for (const line of lines.trim().split('\n')) {
    const [head, full] = line.split('||');
    const [path, ...names] = head.split('|');
    for (const n of names) if (n) chassis.set(n, path);
    for (const n of full?.split('|') ?? []) exact.set(n, path);
  }
  return { exact, chassis };
}

/* ------------------------------------------------------------------ */
/*  Default pictures (MekTileset.genericFor)                            */
/* ------------------------------------------------------------------ */

function mechDefault(tons, config = '') {
  if (/tripod/i.test(config)) return 'tripod';
  if (/quadvee/i.test(config)) return 'quadvee';
  if (/lam/i.test(config)) return 'lam';
  if (/quad/i.test(config)) return 'quad';
  return tons <= 15 ? 'ultra_light' : tons <= 35 ? 'light' : tons <= 55 ? 'medium' : tons <= 75 ? 'heavy' : tons <= 100 ? 'assault' : 'super_heavy';
}

/** Heaviest medium support vehicle by motion type (larger ones are "large"). */
const LARGE_SUPPORT = { wheeled: 80, tracked: 100 };

function vehicleDefault(motion, tons, { support = false, trailer = false, tractor = false } = {}) {
  if (['naval', 'submarine', 'hydrofoil', 'hover', 'vtol', 'wige'].includes(motion)) return motion;
  if (motion === 'rail' || motion === 'maglev') return tractor ? `${motion}_tractor` : trailer ? 'rail_car' : 'rail';
  const wheeled = motion === 'wheeled';
  const large = support && tons > (LARGE_SUPPORT[motion] ?? Infinity);
  if (trailer) return large || (!support && tons > 59) ? 'trailer_large' : support && tons < 5 ? 'trailer_small' : 'trailer';
  if (wheeled) return large || (!support && tons > 59) ? 'wheeled_heavy' : 'wheeled';
  if (large || (!support && tons > 79)) return 'tracked_assault';
  return !support && tons > 59 ? 'tracked_heavy' : 'tracked';
}

const SHIP_DEFAULT = { jumpship: 'jumpship', warship: 'warship', station: 'space_station', dropship_aerodyne: 'dropship_aero', dropship_spheroid: 'dropship_sphere' };

/* ------------------------------------------------------------------ */
/*  What to look for                                                    */
/* ------------------------------------------------------------------ */

const query = (chassis, clan, model, kind, icon) => {
  const full = clan ? `${chassis} (${clan})` : chassis;
  return { chassis: full, name: model ? `${full} ${model}` : full, kind, ...(icon ? { icon } : {}) };
};

/** The query for an .mtf file's key:value lines. */
export function mtfSpriteQuery(kv) {
  return query(kv.chassis ?? '', kv.clanname, kv.model, mechDefault(num(kv.mass), kv.config), kv.icon);
}

/** The query for a .blk file's blocks ({ tag: [lines] }). */
export function blkSpriteQuery(b) {
  const get = (k) => b[k]?.[0] ?? '';
  const type = get('UnitType'), tons = num(get('tonnage')), motion = get('motion_type').toLowerCase();
  const sphere = motion === 'spheroid', support = /support/i.test(type);
  const has = (re) => Object.entries(b).some(([tag, lines]) => /equipment$/i.test(tag) && lines.some(l => re.test(l)));
  const kind = {
    BattleArmor: 'ba', Infantry: 'infantry', ProtoMek: motion === 'quad' ? 'proto_quad' : 'proto', ProtoMech: motion === 'quad' ? 'proto_quad' : 'proto',
    AeroSpaceFighter: 'aero', Aero: 'aero', ConvFighter: 'aero', FixedWingSupport: 'aero', SmallCraft: sphere ? 'small_craft_sphere' : 'small_craft_aero',
    Dropship: sphere ? 'dropship_sphere' : 'dropship_aero', Jumpship: 'jumpship', Warship: 'warship', SpaceStation: 'space_station'
  }[type] ?? vehicleDefault(type === 'VTOL' ? 'vtol' : motion, tons, {
    support,
    trailer: support ? has(/\[Trailer\]|^Trailer(ChassisMod)?$/i) : 'trailer' in b,
    tractor: support && has(/\[Tractor\]|^Tractor(ChassisMod)?$/i)
  });
  return query(get('Name'), '', get('Model'), kind, b.icon?.join(''));
}

/** The query for a unit already in the world, from its name and type. */
export function actorSpriteQuery({ name = '', type = '', system = {} }) {
  const s = system, tons = num(s.tonnage);
  const kind = {
    mech: () => mechDefault(tons),
    ground_vehicle: () => vehicleDefault(s.movementType, tons),
    aerospace_fighter: () => 'aero', small_craft: () => 'small_craft_aero',
    protomech: () => s.chassis === 'quad' ? 'proto_quad' : 'proto',
    battle_armor: () => 'ba', infantry: () => 'infantry',
    naval_ship: () => SHIP_DEFAULT[s.shipType] ?? 'dropship_sphere'
  }[type]?.();
  return kind ? { name, kind, guess: type } : null;
}

/** Folders a guessed chassis may come from ("Scorpion Light Tank" isn't the Scorpion 'Mech). */
const FOLDERS = {
  mech: /^meks\//, ground_vehicle: /^(vehicles|sea)\//, aerospace_fighter: /^(conv)?fighter\//, small_craft: /^(dropships|fighter)\//,
  protomech: /^protomeks\//, battle_armor: /^battle armor\//, infantry: /^Infantry\//, naval_ship: /^(dropships|jumpships|warships|Space Stations)\//
};

/** Names to try for a guess: our "Timber Wolf Prime (Mad Cat)" is MegaMek's "Timber Wolf (Mad Cat) Prime". */
function guesses(name) {
  const [, base, clan] = /^(.*?)\s+\(([^()]+)\)$/.exec(name) ?? [];
  const heads = (text) => { const w = text.split(/\s+/); return w.map((_, i) => [w.slice(0, w.length - i).join(' '), w.slice(w.length - i).join(' ')]); };
  return {
    exact: [name, ...(clan ? heads(base).map(([c, m]) => `${c} (${clan}) ${m}`.trim()) : [])],
    chassis: [...(clan ? heads(base).map(([c]) => `${c} (${clan})`) : []), ...heads(name).map(([c]) => c)]
  };
}

/**
 * The picture for a query: { path, match } with match "exact", "chassis" or
 * "default" (path is relative to MegaMek's data/images/units).
 */
export function findSprite(q, { exact, chassis }) {
  const tries = q.guess ? guesses(up(q.name)) : { exact: [up(q.name)], chassis: [up(q.chassis)] };
  for (const n of tries.exact) if (exact.has(n)) return { path: exact.get(n), match: 'exact' };
  for (const n of tries.chassis) {
    const path = chassis.get(n);
    if (path && (!q.guess || n === up(q.name) || FOLDERS[q.guess].test(path))) return { path, match: 'chassis' };
  }
  const path = exact.get(`DEFAULT_${up(q.kind)}`) ?? exact.get('DEFAULT_UNKNOWN');
  return { path, match: 'default' };
}

/** File name for a picture saved in the world: safe on every file system, still one per picture. */
export const spriteFile = (path) => path.toLowerCase().replace(/ /g, '_').replace(/[^a-z0-9/._-]+/g, '-');
