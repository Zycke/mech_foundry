/**
 * What faulty repairs, wear and jury-rigs do to a unit in play (Campaign Operations pp. 194-215). A fault keeps its effect in words
 * (`flags.mech-foundry.workshop.faults`: tw-workshop.mjs, tw-upkeep.mjs); this reads them. To-hit, Piloting and Control Rolls
 * go by the fault's `kind` (tw-workshop.mjs faultMods).
 */
import { writeUnit, unitNow } from "./tw-shield.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
const faultsOf = (actor) => actor?.flags?.["mech-foundry"]?.workshop?.faults ?? [];
/** What an effect takes from the unit as a whole: [pattern, what]. */
const WHOLE = [
  [/^(\d+) heat more a turn/i, 'heat'], [/^(\d+) heat more when jumping/i, 'jumpHeat'], [/Safe Thrust (\d+) lower/i, 'thrust'], [/(?:Cruising|Walking) MP (\d+) lower/i, 'mp'], [/^(\d+) MP lower/i, 'mp'],
  [/Jumping MP (\d+) lower/i, 'jump'], [/^\+(\d+) on Control Rolls to land/i, 'landing']
];
/** … and what it does to the weapon it is about. */
const OWN = [[/^(\d+) heat more a shot/i, 'heat'], [/^(\d+) less damage/i, 'damage'], [/^(\d+) less on the Cluster/i, 'cluster']];

/** { heat, jumpHeat, thrust, mp, jump, landing, halfSinks (heat sinks at half capacity), notes: [text] }. */
export function faultEffects(actor) {
  const out = { heat: 0, jumpHeat: 0, thrust: 0, mp: 0, jump: 0, landing: 0, halfSinks: 0, notes: [] };
  for (const f of faultsOf(actor)) {
    const text = String(f.effect ?? '');
    if (/half capacity/i.test(text)) { out.halfSinks++; out.notes.push(`${f.label}: ${text}`); continue; }
    const hit = WHOLE.map(([re, k]) => [re.exec(text), k]).find(([m]) => m);
    if (hit) { out[hit[1]] += num(hit[0][1]); out.notes.push(`${f.label}: ${text}`); }
  }
  return out;
}
/** Heat its faults make in a turn, or that its sinks don't get rid of. */
export const faultHeat = (actor, jumped = false) => { const f = faultEffects(actor), each = actor?.system?.heatSinks?.type === 'double' ? 1 : 0.5; return f.heat + (jumped ? f.jumpHeat : 0) + Math.ceil(f.halfSinks * each); };
/** What is wrong with one weapon: { heat, damage, cluster, jam (it jams on a 2 or 3), fail (it doesn't fire on a 9+), half (its ammunition) }, or null. */
export function weaponFaults(actor, id) {
  const list = faultsOf(actor).filter(f => f.weaponId && f.weaponId === id);
  if (!list.length) return null;
  const out = { heat: 0, damage: 0, cluster: 0, jam: false, fail: false, half: false };
  for (const { effect } of list) {
    const text = String(effect ?? ''), hit = OWN.map(([re, k]) => [re.exec(text), k]).find(([m]) => m);
    if (hit) out[hit[1]] += num(hit[0][1]);
    if (/jams on a 2 or 3/i.test(text)) out.jam = true;
    if (/fails to fire on a 9/i.test(text)) out.fail = true;
    if (/holds half its ammunition/i.test(text)) out.half = true;
  }
  return out;
}
/** A weapon as its faults leave it. */
export function faultyWeapon(actor, w) {
  const f = weaponFaults(actor, w.id);
  if (!f || !(f.heat || f.damage || f.cluster || f.jam || f.fail)) return w;
  const less = (v) => v === undefined || v === null || v === '' ? v : Math.max(0, num(v) - f.damage);
  return { ...w, heat: num(w.heat) + f.heat, ...(f.damage ? { damage: less(w.damage), damageM: less(w.damageM), damageL: less(w.damageL) } : {}), ...(f.cluster ? { faultCluster: -f.cluster } : {}), ...(f.jam ? { faultJam: true } : {}), ...(f.fail ? { faultFail: true } : {}) };
}
/** +1 to hit from a side whose stabilizer isn't quite right. */
export const stabilizerFault = (actor, side) => !!side && faultsOf(actor).some(f => /to hit from there/i.test(f.effect ?? '') && String(f.key).toLowerCase() === `stab${side}`.toLowerCase());

/** A fall, a skid or being out of control: do its jury-rigs hold? Told in a card of its own. */
export async function shake(actor) {
  if (!faultsOf(actor).some(f => f.rig)) return;
  const { shakeRigs } = await import("./tw-workshop.mjs"), { postCard } = await import("./tw-falls.mjs"), rolls = [], now = unitNow(actor);
  const r = await shakeRigs({ type: actor.type, name: actor.name, system: now.system, flags: now.flags ?? actor.flags }, rolls);
  if (!r) return;
  await writeUnit(actor, r.data);
  await postCard(actor, 'Jury-Rigs', { results: r.results, notes: r.notes, icon: 'fa-screwdriver-wrench' }, rolls);
}

/** A jump jet that isn't quite right: harder Piloting Skill Rolls in a turn it jumped. */
export function jumpFault(actor) {
  const n = faultsOf(actor).filter(f => /Piloting Skill Rolls when it jumps/i.test(f.effect ?? '')).length, moved = actor?.flags?.["mech-foundry"]?.moved;
  return n && moved?.mode === 'jumped' && moved.key === currentTurnKey() ? [{ key: 'fault', label: 'Jury-rigged jump jets', value: 2 * n }] : [];
}

/** As a battle begins: a turret that was put right badly starts it jammed; that is over then. */
export async function startFaults(actor) {
  const list = faultsOf(actor), stuck = list.filter(f => /starts the next game jammed/i.test(f.effect ?? ''));
  if (stuck.length) await actor.update({ 'system.conditions.turretJammed': true, 'flags.mech-foundry.workshop.faults': list.filter(f => !stuck.includes(f)) });
}
