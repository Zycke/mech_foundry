/**
 * The simple way to work out ground fire (ground-battle.mjs): after the Assets of the core rulebook (BFS, pp. 137-160), for 'Mechs too (house rule).
 *
 * - A unit fires the guns that reach that far, as many as its heat allows, each for its average damage in groups of 5 points, on the numbers of the battle map: Gunnery, range,
 *   movement and terrain.
 * - Damage comes off the armor evenly. A 'Mech or vehicle that took 5 points or more in a round makes a Destroy Check on 2D6: the less armor and structure it has left, the
 *   lower the number that destroys it.
 * - Infantry and battle armor just lose troopers.
 */
import { isLed } from "./tw-leader.mjs";
import { rolled } from "./dice.mjs";
import { ciDamage, liveTroopers } from "./tw-infantry.mjs";
import { groundNumber, movementHeat, resolveDamageAgainst, sharedMods } from "./tw-combat.mjs";
import { fiveGroups } from "./tw-falls.mjs";
import { terrainMods } from "./tw-movement.mjs";
import { TROOPS, dead, gunsOf, health, punch } from "./ground-sheets.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, v) => t + num(v), 0);
const d6s = async (n) => (await rolled(`${n}d6`)).total;
export const THRESHOLD = 5;
/** What its Destroy Check needs on 2D6 now: the less is left of it, the lower. (Fitted to how much it takes weapon by weapon: about 70% of a 'Mech, 60% of a vehicle.) */
export const checkOf = (c) => { const { now, full } = health(c); return Math.max(2, Math.round((c.type === 'mech' ? 17 : 15.5) - 14 * (1 - now / full))); };

/** Average damage of what a gun does in a round. */
function worth(c, w) {
  if (c.type === 'infantry') { const n = liveTroopers(c); let d = 0; try { d = num(ciDamage(w.ciType, Math.max(1, Math.round(n * 0.6)))); } catch { d = 0; } return w.fieldGun ? punch(w) : d || n / 4; }
  return punch(w) * (c.type === 'battle_armor' && !w.support ? Math.max(1, liveTroopers(c) * 0.6) : 1);
}

/** One unit's fire at another. Adds to `tally` and to what the target `took`. */
export async function throwAt(x, t, view, { all = false } = {}, tally) {
  const a = x.gun, sys = a.system, extra = sum(sharedMods(a, t.copy).map(m => m.value)) + sum(terrainMods({ secondary: 'none', extras: [], ...view.terrain }).map(m => m.value)) + (view.lob ? 1 : 0);
  const guns = gunsOf(a).map(w => ({ w, n: groundNumber(a, w, t.copy, { range: view.range, extra }) })).filter(g => !g.n.oor && (!view.lob || /LRM|MML|thunderbolt/i.test(g.w.name ?? '')));
  const heat = a.type === 'mech' && !all, sinks = num(sys.heatSinks?.count) * (sys.heatSinks?.type === 'double' ? 2 : 1);
  let hit = 0, room = heat ? sinks + 4 - movementHeat(sys, x.moved?.mode, x.moved?.hexes) : Infinity;
  for (const { w, n } of guns.sort((p, q) => q.n.chance * worth(a, q.w) / (num(q.w.heat) + 1) - p.n.chance * worth(a, p.w) / (num(p.w.heat) + 1))) {
    if (n.tn > 11 || num(w.heat) > room) continue;
    room -= num(w.heat);
    (x.fired ??= new Set()).add(w.id);
    for (let left = Math.round(worth(a, w)); left > 0; left -= 5) { tally.shots++; if (await d6s(2) >= n.tn) { tally.hits++; hit += Math.min(5, left); } }
  }
  if (!x.fired?.size) return;
  // Guns made for armor do little to a platoon in cover.
  if (t.copy.type === 'infantry' && !TROOPS.includes(a.type)) hit = Math.ceil(hit / (view.terrain.inOpen ? 2.5 : 5));
  tally.damage += hit;
  t.took = num(t.took) + hit;
}

/** Take damage off a copy: troopers, or armor evenly and then structure. */
export function wearOff(c, points) {
  const s = c.system;
  if (c.type === 'infantry') { const per = s.platoonType === 'mechanized' ? 2 : 1; s.troopers = { ...s.troopers, value: Math.max(0, num(s.troopers?.value) - Math.floor(points / per)) }; return; }
  if (c.type === 'battle_armor') {
    const cap = num(s.armorValue) + 1, n = num(s.squadSize) || (s.troopers ?? []).length || 4, list = Array.from({ length: n }, (_, i) => ({ damage: num(s.troopers?.[i]?.damage) }));
    const own = isLed(c) ? list.find(t => t.damage < cap) : null; // (the leader comes last)
    for (let left = points; left > 0; left--) { const all = list.filter(t => t.damage < cap), up = all.length > 1 ? all.filter(t => t !== own) : all; if (!up.length) break; up[left % up.length].damage++; }
    s.troopers = list;
    return;
  }
  const off = (parts, left, keep) => {
    while (left > 0) { const l = parts.filter(p => num(p.value) > keep).sort((p, q) => num(q.value) / Math.max(1, num(q.max)) - num(p.value) / Math.max(1, num(p.max))); if (!l.length) break; l[0].value = num(l[0].value) - 1; left--; }
    return left;
  };
  const rest = off(Object.values(s.armor ?? {}).filter(a => a && typeof a === 'object' && num(a.max) > 0), Math.round(points), 0), inner = 'value' in (s.structure ?? {}) ? [s.structure] : Object.values(s.structure ?? {}).filter(a => a && num(a.max) > 0);
  if (rest) off(inner, rest, 1);
}

/** After the shooting. Returns what there is to tell. */
export async function check(x) {
  const c = x.copy, took = num(x.took);
  x.took = 0;
  if (!took || dead(c)) return [];
  // A ship takes it as she does weapon by weapon.
  if (c.type === 'naval_ship') { await resolveDamageAgainst(c, 'front', fiveGroups(took), [], c.name, {}); return dead(c) ? ['destroyed'] : []; }
  wearOff(c, took);
  if (TROOPS.includes(c.type)) return dead(c) ? ['destroyed'] : [];
  if (took < THRESHOLD) return [];
  if (await d6s(2) < checkOf(c)) return [];
  // Gone: a vehicle burns out; a 'Mech's engine is shot out, or its center torso.
  const s = c.system;
  if (c.type === 'mech' && await d6s(1) <= 3) s.systemHits = { ...(s.systemHits ?? {}), engine: 3 };
  else if (c.type === 'mech') s.structure.ct = { ...s.structure.ct, value: 0 };
  else if (s.structure && 'value' in s.structure) s.structure = { ...s.structure, value: 0 };
  else for (const p of Object.values(s.structure ?? {})) if (p && 'value' in p) p.value = 0;
  return ['destroyed'];
}
