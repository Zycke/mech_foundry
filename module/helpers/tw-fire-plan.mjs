/**
 * Which weapon a unit that plays itself fires at whom, and where it aims (tw-ground-orders.mjs).
 *
 * - Splitting fire (core rulebook p. 64): one target is the primary, every other one is at +1. With anybody in the forward arc the primary is one of those. Foot soldiers fire at one target (Total Warfare p. 109).
 * - Aimed shots (core rulebook p. 70): at a target that can't move, or with a targeting computer (+3); on a hit a 4+ on 1D6 strikes the spot. Worth it where the armor is gone.
 * - Everything is in points of damage, times how much the target is worth a shot (tw-prey.mjs appeals), and what it is worth that it may fall (tw-knockdown.mjs).
 */
import { MECH_HIT_LOCATION, REAR_ARMOR_KEY, VEHICLE_HIT_LOCATION, VTOL_HIT_LOCATION } from "./tw-combat.mjs";
import { knockWorth } from "./tw-knockdown.mjs";

const num = (v) => Number(v) || 0, ODDS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
const INWARD = { la: "lt", ra: "rt", ll: "lt", rl: "rt", lt: "ct", rt: "ct" };
/** What it is worth to take a place off, and to get a critical hit there, where the whole unit is worth 30. */
const PRICE = { ct: 30, head: 30, lt: 10, rt: 10, ll: 9, rl: 9, la: 5, ra: 5 }, CRIT = { ct: 8, head: 6, lt: 5, rt: 5, ll: 4, rl: 4, la: 2, ra: 2 };

/* ---------------- Where to aim ---------------- */

/** The places an attack from this side may strike: Map of location → { share (of the hits), armor, left (armor and structure), price, crit }. */
export function places(actor, side) {
  const s = actor.system, share = new Map(), out = new Map(), add = (l, n) => share.set(l, (share.get(l) ?? 0) + n), mech = actor.type === "mech";
  if (mech) {
    for (const [n, l] of Object.entries(MECH_HIT_LOCATION[side === "rear" ? "front" : side] ?? MECH_HIT_LOCATION.front)) add(l, ODDS[n] / 36);
    // What is gone passes its hits on inward.
    for (const l of ["la", "ra", "ll", "rl", "lt", "rt"]) if (num(s.structure?.[l]?.max) > 0 && num(s.structure[l].value) <= 0) { add(INWARD[l], share.get(l) ?? 0); share.delete(l); }
  } else if (actor.type === "ground_vehicle") {
    const table = (s.movementType === "vtol" ? VTOL_HIT_LOCATION : VEHICLE_HIT_LOCATION)[["left", "right"].includes(side) ? "side" : side] ?? VEHICLE_HIT_LOCATION.front;
    for (const [n, [l]] of Object.entries(table)) { const at = l === "side" || (l === "turret" && !num(s.armor?.turret?.max)) ? side : l; if (at !== "rotor") add(at, ODDS[n] / 36); }
  }
  for (const [l, n] of share) { const armor = num(s.armor?.[(side === "rear" && REAR_ARMOR_KEY[l]) || l]?.value); out.set(l, { share: n, armor, left: Math.max(1, armor + num(mech ? s.structure?.[l]?.value : s.structure?.value)), price: mech ? PRICE[l] : 30, crit: mech ? CRIT[l] : 6 }); }
  return out;
}
/** What a hit of so much does at a place: how far it takes it towards its end, and the chance of a critical hit once through the armor. */
const bite = (at, damage) => at.price * Math.min(1, damage / at.left) + (damage > at.armor ? at.crit * 0.42 : 0);
/** How much more a hit of so much is worth when it was aimed at this place than one that falls where it may (1: no more). */
export function aimGain(all, spot, damage) {
  const at = all.get(spot);
  if (!at) return 0;
  const any = [...all.values()].reduce((t, x) => t + x.share * bite(x, damage), 0);
  return any > 0 ? Math.min(5, (0.5 * bite(at, damage) + 0.5 * any) / any) : 1;
}

/* ---------------- Who gets what ---------------- */

/**
 * The best way to share out its fire: { worth, volleys: [{ target (index), ids, aim, secondary }] }, in the order they are fired, the primary target's first.
 * `prey`: [{ shots: Map of weapon id → [{ tn, p, damage, gain, aim }] by role ([as primary, as secondary]; null when it can't), appeal, stance, front (in the forward arc), alone (not to be one of several), hides (stealth: no secondary target) }];
 * `guns`: [{ id, heat, ap }]; `room`: heat it may make; `split`: may it fire at several.
 */
export function shareFire(prey, guns, { room = Infinity, split = true } = {}) {
  const shot = (g, i, first) => prey[i].shots.get(g.id)?.[i === first ? 0 : 1] ?? null, value = (x) => x ? x.p * x.damage * x.gain : 0;
  const may = (i, first) => i === first || (split && !prey[i].alone && !prey[first].alone && !prey[i].hides && (prey[first].front || !prey[i].front));
  /** What a plan is worth; `plan`: Map of gun → target. */
  const worth = (plan, first) => prey.reduce((t, x, i) => { const on = [...plan].filter(([, n]) => n === i).map(([g]) => shot(g, i, first)).filter(Boolean); return on.length ? t + x.appeal * (on.reduce((s, y) => s + value(y), 0) + knockWorth(x.stance, on)) : t; }, 0);
  const heatOf = (plan) => [...plan.keys()].reduce((t, g) => t + g.heat, 0), fits = (plan, g) => (!g.heat || heatOf(plan) + g.heat <= room) && !(g.ap && [...plan.keys()].some(x => x.ap));
  let best = null;
  prey.forEach((x, first) => {
    for (const by of [(v, g) => v / (g.heat + 1), (v) => v]) {
      const plan = new Map();
      for (const { g } of guns.map(g => ({ g, v: by(value(shot(g, first, first)), g) })).filter(y => y.v > 0).sort((a, b) => b.v - a.v)) if (fits(plan, g)) plan.set(g, first);
      if (!plan.size) continue;
      let now = worth(plan, first);
      const others = prey.map((_x, i) => i).filter(i => i !== first && may(i, first));
      // Guns with nothing to do, and those that do more elsewhere.
      if (others.length) for (let pass = 0; pass < 2; pass++) for (const g of guns) for (const i of others) {
        if (plan.get(g) === i || !shot(g, i, first) || (!plan.has(g) && !fits(plan, g))) continue;
        const was = plan.get(g);
        plan.set(g, i);
        const then = [...plan.values()].includes(first) ? worth(plan, first) : 0;
        if (then > now * 1.02) now = then; else if (was === undefined) plan.delete(g); else plan.set(g, was);
      }
      if (!best || now > best.worth * (best.first === first ? 1.05 : 1.01)) best = { worth: now, plan, first };
    }
  });
  if (!best) return { worth: 0, volleys: [] };
  const volleys = new Map();
  for (const [g, i] of best.plan) { const aim = shot(g, i, best.first).aim, k = `${i}|${aim}`; if (!volleys.has(k)) volleys.set(k, { target: i, ids: [], aim, secondary: i !== best.first }); volleys.get(k).ids.push(g.id); }
  return { worth: best.worth, volleys: [...volleys.values()].sort((a, b) => a.secondary - b.secondary || !a.aim - !b.aim) };
}
