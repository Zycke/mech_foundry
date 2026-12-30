/**
 * Physical weapons a 'Mech carries (hatchets, swords, saws …), read from its
 * critical slots, and the claws and talons that change its punches and kicks.
 */
import { locationGone } from "./tw-mech-locations.mjs";

const num = (v) => Number(v) || 0;

/**
 * Physical Weapon Attacks Table (core rulebook pp. 81, 194–196; tools, flails
 * and chain whips as in Total Warfare / Tactical Operations). `table: 'punch'`
 * resolves on the Punch Location Table; `option`: the attacker may choose the
 * Punch or Kick Location Table for +4. `ignoresHand`: hand actuator damage
 * doesn't matter. `tsm`: Triple-Strength Myomer doubles its damage. `lance`: a
 * hit the armor stops may still get through. `selfHit`: a roll of 2 strikes the
 * attacker. `heat`: heat of an attack with it. Actuator damage makes them harder
 * to swing but takes nothing off their damage.
 */
export const PHYSICAL_WEAPONS = {
  backhoe: { label: 'Backhoe', name: /backhoe/i, mod: 1, dmg: () => 6 },
  chainWhip: { label: 'Chain Whip', name: /chain\s*whip/i, mod: -2, dmg: () => 3, ignoresHand: true },
  chainsaw: { label: 'Chainsaw', name: /chainsaw/i, mod: 0, dmg: () => 5 },
  combine: { label: 'Combine', name: /^combine$/i, mod: -2, dmg: () => 3 },
  dualSaw: { label: 'Dual Saw', name: /dual\s*saw/i, mod: 0, dmg: () => 7 },
  flail: { label: 'Flail', name: /^flail$/i, mod: 0, dmg: () => 9, ignoresHand: true, selfHit: true },
  hatchet: { label: 'Hatchet', name: /^hatchet$/i, mod: -1, dmg: (t) => Math.ceil(t / 5), tsm: true, option: true },
  lance: { label: 'Lance', name: /^lance$/i, lance: true, mod: 1, dmg: (t) => Math.ceil(t / 5), ignoresHand: true, tsm: true },
  mace: { label: 'Mace', name: /^mace$/i, mod: 1, dmg: (t) => Math.ceil(t / 4), tsm: true, option: true },
  pileDriver: { label: 'Heavy-Duty Pile Driver', name: /pile\s*-?driver/i, mod: 2, dmg: () => 9, forward: true },
  miningDrill: { label: 'Mining Drill', name: /mining\s*drill/i, mod: -1, dmg: () => 4 },
  retractableBlade: { label: 'Retractable Blade', name: /retractable\s*blade/i, mod: -2, dmg: (t) => Math.ceil(t / 10), ignoresHand: true, tsm: true, option: true },
  rockCutter: { label: 'Rock Cutter', name: /rock\s*cutter/i, mod: 1, dmg: () => 5 },
  spotWelder: { label: 'Spot Welder', name: /spot\s*welder/i, mod: 0, dmg: () => 5, table: 'punch' },
  sword: { label: 'Sword', name: /^sword$/i, mod: -2, dmg: (t) => Math.ceil(t / 10) + 1, tsm: true, option: true },
  vibroLarge: { label: 'Large Vibroblade', name: /large\s*vibroblade/i, mod: -2, dmg: () => 14, heat: 7, option: true },
  vibroMedium: { label: 'Medium Vibroblade', name: /medium\s*vibroblade/i, mod: -2, dmg: () => 10, heat: 5, option: true },
  vibroSmall: { label: 'Small Vibroblade', name: /small\s*vibroblade/i, mod: -2, dmg: () => 7, heat: 3, option: true },
  wreckingBall: { label: 'Wrecking Ball', name: /wrecking\s*ball/i, mod: 1, dmg: () => 8, forward: true, selfHit: true }
};

/** An equipment name as MegaMek or a sheet writes it, without tech base, "(R)" and the like. */
const plain = (name) => String(name ?? '').replace(/\(.*?\)/g, '').trim().replace(/^(IS|CL|Clan)\s*(?=[A-Z])/, '').trim();

/** The PHYSICAL_WEAPONS key of an equipment name, 'claw' / 'talons', or ''. */
export function meleeKind(name) {
  const n = plain(name);
  if (/^claw$/i.test(n)) return 'claw';
  if (/^talons?$/i.test(n)) return 'talons';
  return Object.keys(PHYSICAL_WEAPONS).find(k => PHYSICAL_WEAPONS[k].name.test(n)) ?? '';
}

/**
 * The physical weapons in a 'Mech's critical slots: [{ key, label, loc, works, why }].
 * One takes several slots; a hit on any of them puts it out of action, as does
 * the loss of its location. `kinds`: also list claws and talons.
 */
export function carriedMelee(actor, { fittings = false } = {}) {
  if (actor?.type !== 'mech') return [];
  const out = [];
  for (const [loc, slots] of Object.entries(actor.system?.critSlots ?? {})) {
    const found = new Map();
    for (const s of Object.values(slots ?? {})) {
      const key = s && s.type !== 'empty' ? meleeKind(s.name) : '';
      if (!key) continue;
      const rec = found.get(key) ?? { key, label: PHYSICAL_WEAPONS[key]?.label ?? (key === 'claw' ? 'Claw' : 'Talons'), loc, works: true, why: '' };
      if (s.hit) Object.assign(rec, { works: false, why: 'hit by a critical' });
      found.set(key, rec);
    }
    if (locationGone(actor, loc)) for (const r of found.values()) Object.assign(r, { works: false, why: 'its location is destroyed' });
    out.push(...[...found.values()].filter(r => fittings || PHYSICAL_WEAPONS[r.key]));
  }
  return out;
}

/** A working claw on this arm (la / ra)? It replaces the hand. */
export const hasClaw = (actor, arm) => carriedMelee(actor, { fittings: true }).some(m => m.key === 'claw' && m.loc === arm && m.works);
/** Working talons on both legs, feet included? (core rulebook p. 196) */
export const hasTalons = (actor) => ['ll', 'rl'].every(leg => carriedMelee(actor, { fittings: true }).some(m => m.key === 'talons' && m.loc === leg && m.works)
  && !(actor.system?.critSlots?.[leg] ?? []).some(x => x?.hit && /foot/i.test(x.name ?? '')));

/** Heat from physical weapons used this turn (vibroblades). */
export function physicalHeat(actor, turnKey) {
  const rec = actor?.flags?.['mech-foundry']?.physical;
  return turnKey && rec?.key === turnKey ? num(rec.heat) : 0;
}
