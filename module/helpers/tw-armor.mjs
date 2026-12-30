/**
 * What special armor does in combat (core rulebook pp. 201–202; commercial,
 * BAR and battle armor types as in Tactical Operations / MegaMek).
 * Which armor a unit has: armor-types.mjs. An armor type works in a location
 * while armor is left there.
 *
 * Damage comes in kinds: 'energy', 'reengineered' (re-engineered lasers), 'flame', 'plasma', 'ballistic', 'ap'
 * (armor-piercing rounds), 'acid' (acid missiles), 'missile', 'physical', 'fall' (falls, skids,
 * collisions), 'area', or '' (infantry attacks and anything else).
 *
 * - Hardened: each point stops 2 damage; −2 on the hit table's critical rolls;
 *   no armor-piercing criticals. 'Mechs: Run −1 with it on a leg, +1 to Piloting
 *   Skill Rolls.
 * - Reactive: each point stops 2 damage of missiles and area attacks; a critical
 *   on one of its slots explodes it on a 2D6 roll of 2.
 * - Reflective: each point stops 2 damage of energy weapons, flamers and plasma;
 *   physical attacks, falls and area attacks do double (not to battle armor).
 * - Ballistic-reinforced: each point stops 2 damage of ballistic weapons and
 *   missiles; no armor-piercing criticals.
 * - Impact-resistant: physical attacks do a third less, falls half.
 * - Ferro-lamellor: every hit does a fifth less.
 * - Anti-penetrative ablation: no criticals from the hit table or armor-piercing
 *   hits.
 * - Heat-dissipating: flamers and plasma do half damage; no heat from outside at all.
 * - Armor-piercing rounds treat hardened, ballistic-reinforced and ablation armor,
 *   and re-engineered lasers hardened, ferro-lamellor and reflective armor, as plain.
 * - Stealth: switched on, with a working ECM suite, +1 / +2 to be hit at medium
 *   / long range, for 10 heat a turn. Its unit's own ECM, C3, probe, Artemis
 *   and Narc bonuses stop, and it can't be anyone's secondary target.
 * - Commercial armor and support vehicles' armor below BAR 10: a hit of more
 *   than its Barrier Armor Rating also rolls for a critical hit.
 */
import { PATCHWORK_LOCATIONS, armorTypeOf, armorTypes } from "./armor-types.mjs";
import { unitGear } from "./tw-gear.mjs";

const num = (v) => Number(v) || 0;
const has = (list, kind) => list.includes(kind);

const HALVED = {
  reactive: ['missile', 'area'], reflective: ['energy', 'flame', 'plasma'], ballistic: ['ballistic', 'missile'], heatDissipating: ['flame', 'plasma']
};
const ACID = ['reactive', 'reflective', 'ballistic', 'ferroLamellor'];
const KIND_LABEL = { acid: 'acid', energy: 'energy', reengineered: 'energy', flame: 'flamer', plasma: 'plasma', ballistic: 'ballistic', ap: 'armor-piercing', missile: 'missile', physical: 'physical', fall: 'impact', area: 'area' };

/** The type of armor on one location of a unit ('ct', 'front', 'nose' …). */
export function armorAt(type, sys, loc) {
  const key = armorTypeOf(type, sys);
  return key === 'patchwork' ? sys.armorByLoc?.[loc] || 'standard' : key;
}

/** Whether any location has this type of armor. */
export function hasArmor(type, sys, key) {
  const own = armorTypeOf(type, sys);
  return own === key || (own === 'patchwork' && Object.values(sys.armorByLoc ?? {}).includes(key));
}

/** The kind of damage a weapon does with the ammunition it fires; its `damageType` field overrides. */
export function damageKind(weapon, mode = '') {
  if (mode === 'ap' || mode === 'acid') return mode;
  if (KIND_LABEL[weapon?.damageType]) return weapon.damageType;
  const n = String(weapon?.name ?? '');
  if (/flamer/i.test(n)) return 'flame';
  if (/plasma/i.test(n)) return 'plasma';
  if (/re-?engineered/i.test(n)) return 'reengineered';
  if (/laser|\bPPC|particle|blazer|pulse|\bERPPC|TSEMP/i.test(n)) return 'energy';
  if (/\bHAG\b|hyper-?assault|\bLB\s*-?\s*\d|grenade launcher \(micro\)/i.test(n)) return 'ballistic';
  if (/\b(LRM|SRM|MRM|MML|ATM|iATM|SRT|LRT|ELRM|NLRM|RL|SSRM|SLRM)\b|\b[LSM]R[MT]\s*-?\d|missile|rocket|mortar|thunderbolt|\bTBolt|arrow|narc|torpedo/i.test(n) && !/anti-?missile/i.test(n)) return 'missile';
  if (/\bU?R?L?P?H?V?AC\b|\bAC\s*\/?\s*\d|autocannon|gauss|rifle|machine gun|\bMG\b|magshot|cannon|silver bullet|\bAMS\b|anti-?missile|shotgun|needler|grenade|taser|bearhunter/i.test(n)) return 'ballistic';
  if (weapon?.infClass === 'clusterMissile') return 'missile';
  if (weapon?.infClass === 'clusterBallistic' || String(weapon?.ammoType ?? '').trim()) return num(weapon?.clusterSize) && weapon?.infClass !== 'clusterBallistic' ? 'missile' : 'ballistic';
  return num(weapon?.clusterSize) ? 'missile' : num(weapon?.heat) ? 'energy' : '';
}

/** Is this battle armor fire-resistant (it ignores heat-causing weapons)? */
export const fireResistant = (sys) => !!sys?.equipment?.fireResistant || armorTypeOf('battle_armor', sys) === 'fireResistant';

/**
 * One hit against the armor of a location: takes the points off `slot`
 * ({ value, half }) and returns { lost: whole armor points gone, shown: the same
 * with a hardened half point, through: damage that goes on inside, changed:
 * whether the armor type made a difference }.
 * @param {string} key    the armor type there
 * @param {boolean} [o.suit]  battle armor
 */
export function hitArmor(key, slot, amount, kind = '', { suit = false } = {}) {
  const a = Math.max(0, num(slot?.value)), d = num(amount);
  if (a <= 0 || d <= 0) return { lost: 0, shown: 0, through: d, changed: false };
  const take = (points, through, changed) => { slot.value = a - points; return { lost: points, shown: points, through, changed }; };
  const plain = (points, changed) => take(Math.min(a, points), Math.max(0, points - a), changed);
  // Acid eats special armor: 3 a missile while 3 points of it are left, and it never does less than its 2.
  if (kind === 'acid' && ACID.includes(key)) return a >= 3 ? plain(d * 3 / 2, true) : plain(d, false);
  if (kind === 'reengineered' && ['hardened', 'ferroLamellor', 'reflective'].includes(key)) return plain(d, false);
  if (key === 'hardened' && kind !== 'ap') {
    // A lone point of damage takes half a point of armor, kept in `half`.
    const left = 2 * a - (slot.half ? 1 : 0) - d;
    const shown = Math.min(d, d + left) / 2;
    slot.half = left > 0 && left % 2 === 1;
    return { ...take(a - Math.max(0, Math.ceil(left / 2)), Math.max(0, -left), true), shown };
  }
  if (HALVED[key] && has(HALVED[key], kind)) {
    // Two damage a point; a single point left over still takes one.
    if (2 * a < d) return take(a, d - 2 * a, true);
    return take(Math.ceil(d / 2), 0, true);
  }
  if (key === 'reflective' && !suit && has(['physical', 'fall', 'area'], kind)) return plain(d + Math.min(d, Math.floor(a / 2)), true);
  if (key === 'impact' && has(['physical', 'fall'], kind)) return plain(Math.max(1, kind === 'fall' ? Math.floor(d / 2) : d - Math.ceil(d / 3)), true);
  if (key === 'ferroLamellor') return plain(Math.floor(d * 4 / 5), true);
  return plain(d, false);
}

/**
 * Follows the armor through one attack: `hit(loc, slot, amount)` applies a hit
 * and returns what gets through; `notes()` are the lines of the last hit,
 * `totals()` the whole attack's, for the chat card's alerts.
 */
export function armorTracker(type, sys, kind = '') {
  const totals = new Map();
  let last = [], effective = 0, stopped = false;
  const label = (key) => (armorTypes(type)[key] ?? armorTypes('mech')[key])?.label ?? key;
  return {
    kind,
    /** Damage the last hits did after the armor's effect (what falls and thresholds count). */
    get effective() { return effective; },
    /** Whether the armor reduced the last hit to nothing at all. */
    get stopped() { return stopped; },
    start() { last = []; effective = 0; stopped = false; },
    hit(loc, slot, amount) {
      const key = armorAt(type, sys, loc);
      const r = hitArmor(key, slot, amount, kind, { suit: type === 'battle_armor' });
      effective += r.lost;
      if (r.changed) {
        stopped = !r.shown && !r.through;
        const t = totals.get(key) ?? { damage: 0, lost: 0, through: 0 };
        totals.set(key, { damage: t.damage + amount, lost: t.lost + r.shown, through: t.through + r.through });
        last.push(`${label(key)} armor: ${amount} ${KIND_LABEL[kind] ? `${KIND_LABEL[kind]} ` : ''}damage takes off ${r.shown} armor${r.through ? `, ${r.through} gets through` : ''}`);
      }
      return r.through;
    },
    notes: () => last,
    totals: () => [...totals].map(([key, t]) => ({ label: `${label(key)} armor`, kind: KIND_LABEL[kind] ?? '', ...t }))
  };
}

/** Modifier on a critical roll from the hit location table (a "2", or a vehicle's 2 / 12), or `blocked`. `before`: armor there when hit. */
export function tableCritMod(type, sys, loc, before, left) {
  const key = armorAt(type, sys, loc);
  if (key === 'hardened' && num(before) > 0) return { value: -2, label: 'hardened armor' };
  if (key === 'ablative' && num(left) > 0) return { blocked: true, value: 0, label: 'ablative armor' };
  return null;
}

/** What armor does to an armor-piercing critical: { blocked, value, label } or null. */
export function piercingMod(type, sys, loc, left) {
  const key = armorAt(type, sys, loc);
  if (['hardened', 'ballistic'].includes(key) || (key === 'ablative' && num(left) > 0)) return { blocked: true, value: 0, label: `${(armorTypes(type)[key]?.label ?? '').toLowerCase()} armor` };
  return barrier(type, sys, loc) < 10 ? { value: 2, label: `BAR ${barrier(type, sys, loc)} armor` } : null;
}

/** A location's Barrier Armor Rating: a harder hit may pierce it. Full combat armor has none (Infinity). */
export function barrier(type, sys, loc) {
  const key = armorAt(type, sys, loc);
  if (key === 'bar') return num(sys.bar) || 10;
  return key === 'commercial' && type === 'mech' ? 5 : Infinity;
}

/** Is there heat-dissipating armor left on it? Then no heat reaches it from outside (fire, flamers, infernos, plasma). */
export const shedsHeat = (type, sys) => hasArmor(type, sys, 'heatDissipating')
  && Object.entries(sys.armor ?? {}).some(([l, a]) => num(a?.value) > 0 && armorAt(type, sys, l.replace(/Rear$/, '')) === 'heatDissipating');

/* ------------------------------------------------------------------ */
/*  Stealth armor                                                       */
/* ------------------------------------------------------------------ */

export const STEALTH_HEAT = 10;
const STEALTH_KEYS = ['stealth', 'vehicularStealth'];

/** Does the unit have a stealth system it can switch on? (Battle armor's stealth always works.) */
export const hasStealth = (actor) => ['mech', 'ground_vehicle', 'aerospace_fighter'].includes(actor?.type) && STEALTH_KEYS.includes(armorTypeOf(actor.type, actor.system ?? {}));

/** Is it switched on (and making heat)? */
export const stealthOn = (actor) => hasStealth(actor) && !!actor.system.stealthOn && !actor.system.conditions?.shutdown;

/** Is it hiding the unit now? A 'Mech or vehicle needs its ECM suite working (a fighter's isn't on its sheet). */
export const stealthActive = (actor) => stealthOn(actor) && (actor.type === 'aerospace_fighter' || unitGear(actor).ecm.working);

/* ------------------------------------------------------------------ */
/*  What players see                                                    */
/* ------------------------------------------------------------------ */

const EFFECTS = {
  hardened: (t) => ['Each point stops 2 damage (not of armor-piercing rounds)', '−2 on criticals from the hit table; no armor-piercing criticals', ...(t === 'mech' ? ['Run −1, Piloting rolls +1'] : [])],
  reactive: (t) => ['Each point stops 2 damage of missiles and area attacks', ...(t === 'mech' ? ['A critical on it can set it off'] : [])],
  reflective: (t) => ['Each point stops 2 damage of energy weapons, flamers and plasma', ...(t === 'battle_armor' ? [] : ['Physical attacks, falls and area attacks: double damage'])],
  ballistic: () => ['Each point stops 2 damage of ballistic weapons and missiles', 'No armor-piercing criticals'],
  impact: () => ['Physical attacks: a third less damage; falls: half'],
  ferroLamellor: () => ['Every hit: a fifth less damage'],
  ablative: () => ['No criticals from the hit table or armor-piercing hits'],
  heatDissipating: () => ['Flamers and plasma: half damage', 'No heat from enemy weapons or fire'],
  stealth: () => ['Switched on: +1 to be hit at medium range, +2 at long', '10 heat a turn; its own ECM, C3, probe, Artemis and Narc bonuses stop'],
  vehicularStealth: (t) => ['Switched on: +1 to be hit at medium range, +2 at long', `${t === 'aerospace_fighter' ? '10 heat a turn; its' : 'Its'} own ECM, C3, probe, Artemis and Narc bonuses stop`],
  commercial: (t) => t === 'mech' ? ['Hits of more than 5 also roll for a critical'] : [],
  bar: (t, sys) => barrier(t, sys, '') < 10 ? [`Hits of more than ${barrier(t, sys, '')} also roll for a critical`] : [],
  fireResistant: () => ['Flamers and infernos do nothing; plasma weapons do half damage'],
  edp: () => ['Its electric discharge isn\'t automated']
};

/** The special armor on a unit: [{ key, label, where, effects }], empty for plain armor. */
export function armorEffects(type, sys, locLabels = {}) {
  const own = armorTypeOf(type, sys);
  const keys = own === 'patchwork' ? [...new Set(Object.values(sys.armorByLoc ?? {}))] : type === 'battle_armor' && fireResistant(sys) ? ['fireResistant'] : [own];
  return keys.map(key => ({
    key, label: key === 'bar' ? `BAR ${num(sys.bar) || 10}` : armorTypes(type)[key]?.label ?? key,
    where: own === 'patchwork' ? Object.entries(sys.armorByLoc).filter(([, k]) => k === key).map(([l]) => locLabels[l] ?? l).join(', ') : '',
    effects: EFFECTS[key]?.(type, sys) ?? []
  })).filter(a => a.effects.length);
}

/** For the sheet (parts/armor-effects.hbs): the effects, the stealth switch and half-gone hardened points; null for plain armor. */
export function armorSheet(actor) {
  const type = actor.type, sys = actor.system, labels = PATCHWORK_LOCATIONS[type] ?? {};
  if (!Object.keys(armorTypes(type)).length) return null;
  const list = armorEffects(type, sys, labels);
  if (!list.length) return null;
  const name = (k) => labels[k] ?? (k.endsWith('Rear') ? `${labels[k.slice(0, -4)] ?? k} (rear)` : k);
  const half = Object.entries(sys.armor ?? {}).filter(([, a]) => a?.half).map(([k]) => name(k)).join(', ');
  const on = stealthOn(actor), active = stealthActive(actor);
  return { list, half, stealth: hasStealth(actor) ? { on: !!sys.stealthOn, active, why: sys.stealthOn && !active ? (on ? 'no working ECM suite' : 'shut down') : '' } : null };
}

/** One line on a target's special armor for the attack dialogs, or ''. */
export function armorLine(actor) {
  if (!actor?.system || !Object.keys(armorTypes(actor.type)).length) return '';
  return armorEffects(actor.type, actor.system, PATCHWORK_LOCATIONS[actor.type]).map(a => {
    const state = hasStealth(actor) ? ` (${stealthActive(actor) ? 'on' : 'off'})` : '';
    return `${a.label} armor${a.where ? ` (${a.where})` : ''}${state}: ${a.effects.map(e => e[0].toLowerCase() + e.slice(1)).join('; ')}`;
  }).join(' · ');
}
