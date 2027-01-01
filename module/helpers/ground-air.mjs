/**
 * Air support in a ground battle that is worked out (ground-battle.mjs): the squadrons of the quick air battle (tw-air-quick.mjs) of the same encounter.
 *
 * - Each round the air battle is fought first. A squadron on an attack run that gets through then attacks the ground unit it was sent at (`mission` in `air.wings`:
 *   { type, target }), each fighter once: a strike with everything at one of them, strafing with energy weapons at two of them, or bombs (cluster bombs hit two); as hard, and with the same guns, heat,
 *   rounds and bombs as over the battle map (tw-wing-runs.mjs).
 * - Strafing or bombing a unit with friends within a hex of it can hit one of those (house rule).
 * - Ground units that were told to (`aa`) fire at the squadrons attacking in their sector instead of at the enemy on the ground: the range is how far off the unit attacked
 *   is, and 2 hexes for each of 3 altitudes (1 for a dive). What hits lands on the squadron at the end of the round.
 */
import { BOMBS, HARDER, RUNS, bombsOf, drops, gunsFor, keepRuns, keyOf, readyFor } from "./tw-wing-runs.mjs";
import { TROOPS, dead } from "./ground-sheets.mjs";
import { addHeat, mayLead, quickEntries, resolveQuick, spendShots, wings } from "./tw-air-quick.mjs";
import { airBattle } from "./tw-air.mjs";
import { bombText } from "./tw-bombs.mjs";
import { fiveGroups } from "./tw-falls.mjs";
import { resolveDamageAgainst, sharedMods } from "./tw-combat.mjs";
import { resolvePlatoonHit } from "./tw-infantry.mjs";
import { settleFlak } from "./tw-wings.mjs";
import { terrainMods } from "./tw-movement.mjs";
import { thrustValue } from "./tw-aero.mjs";

const KINDS = ['he', 'cluster', 'laser'];
const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, v) => t + num(v), 0);
const d6s = async (n = 1) => (await new Roll(`${n}d6`).evaluate()).total;

/** Is an air battle part of this encounter, one that is worked out too? */
export const withAir = (combat) => !!combat && combat === globalThis.game?.combat && airBattle(combat).on && airBattle(combat).mode === 'quick';
/** The squadrons that could support the ground, those in the air (`all`: and those in space): [{ …entry, mission }]. */
export const squadrons = (combat, all = false) => withAir(combat) ? quickEntries(combat).filter(e => e.wing && (all || !e.deep)).map(e => {
  const mission = { type: 'strike', target: '', ...(wings(combat)[e.id]?.mission ?? {}) };
  // (out of bombs they strike)
  if (BOMBS.includes(mission.type) && !e.list.some(x => bombsOf(e, x))) mission.type = 'strike';
  return Object.assign(e, { mission });
}) : [];
export { RUNS, mayLead };

/** Craft lost so far: [friendly, hostile]. */
export const airLosses = (combat) => [false, true].map(foe => !withAir(combat) ? 0 : sum(Object.values(wings(combat)).filter(w => w && (num(w.side) < 0) === foe).map(w => w.lost)) + quickEntries(combat).filter(e => !e.wing && (e.side < 0) === foe && !e.planes).length);
/** The round in the air, and in space when it has a turn. Returns what to tell. */
export async function airRound(combat, space = true) { const r = withAir(combat) ? await resolveQuick({ rounds: 1, ground: true, space }) : null; return (r?.notes ?? []).filter(t => !/^Nobody engages|spent: [\d.]+ fuel\.$/.test(t)); }

/** Who attacks whom this round: [{ e, mission, t }]. `all`: the ground units. */
export function missions(combat, all) {
  const out = [];
  for (const e of squadrons(combat).filter(x => x.through && x.planes)) {
    const foes = all.filter(t => t.list.length && !t.off && (t.side < 0) !== (e.side < 0)), front = foes.filter(t => t.order !== 'reserve'), pool = front.length ? front : foes;
    const t = foes.find(x => x.id === e.mission.target) ?? pool[Math.floor(Math.random() * pool.length)];
    if (t) out.push({ e, mission: e.mission, t });
  }
  return out;
}

/** A squadron as a target for ground units: looks like one of its fighters, three altitudes up. */
export function overhead(run) {
  const { e, mission } = run, system = foundry.utils.deepClone(e.actor.system), altitude = mission.type === 'dive' ? 1 : 3, flak = [];
  Object.assign(system, { flight: { ...(system.flight ?? {}), altitude, inAtmosphere: true }, conditions: { ...(system.conditions ?? {}), shutdown: false, outOfControl: false } });
  const copy = Object.create(e.actor, { system: { value: system }, name: { value: e.name }, isOwner: { value: true }, getActiveTokens: { value: () => [] }, flags: { value: { 'mech-foundry': { wing: e.id, flak: { list: [] } } } }, update: { value: async () => copy } });
  return { name: e.name, copy, altitude, flak, took: 0, thrust: thrustValue(e.actor.system) };
}

/** Put damage on a unit: `groups`, from a `side` of it, or `area` damage from above. `clear`: a platoon without any cover. */
export async function hurtOne(m, groups, { side = 'front', area = false, clear = false, detail = true } = {}) {
  const all = sum(groups);
  if (!all || dead(m.copy)) return;
  if (!detail) { m.took = num(m.took) + (m.copy.type === 'infantry' && !area ? Math.ceil(all / 5) : all); return; }
  if (area && m.copy.type === 'infantry') await resolvePlatoonHit(m.copy, { dv: all, cls: 'ae', clear }, []);
  else await resolveDamageAgainst(m.copy, side, area && !TROOPS.includes(m.copy.type) ? groups.flatMap(fiveGroups) : groups, [], m.name, area ? { areaEffect: true } : {});
}

/**
 * One squadron's attack. `marksIn(t)`: the units of an entry, with their copies; `coverOf(t, x)`: the terrain in the way; `near(t)`: an entry of its own side within a hex, or null.
 * Returns what to tell.
 */
export async function attackGround({ e, mission, t }, { marksIn, coverOf, near, detail }) {
  const type = mission.type, list = readyFor(e), marks = marksIn(t).filter(x => !dead(x.copy)), close = near(t), done = [], lost = [], news = [], dropped = { he: 0, cluster: 0, laser: 0 };
  if (!list.length || !marks.length) return [];
  let hits = 0, shots = 0, friend = 0;
  const first = Math.floor(Math.random() * marks.length);
  const number = (x, m, where) => Math.max(2, x.card.skill + HARDER[type] + sum(sharedMods(e.actor, m.copy).filter(k => k.key !== 'attackerMove').map(k => k.value)) + sum(terrainMods({ secondary: 'none', extras: [], ...coverOf(where, m) }).map(k => k.value)));
  const sideOf = async () => { const r = await d6s(); return r <= 2 ? 'front' : r === 3 ? 'left' : r === 4 ? 'right' : 'rear'; };
  const hurt = async (m, groups, area) => hurtOne(m, groups, { side: await sideOf(), area, clear: !!coverOf(t, m).inOpen, detail });
  // Friends next to them are in the strip or the blast as well.
  const mates = close && type !== 'strike' ? marksIn(close).filter(x => !dead(x.copy)) : [];
  for (const [i, x] of list.entries()) {
    const mark = marks[(first + i) % marks.length];
    if (BOMBS.includes(type)) {
      const gone = drops(e, x, type), n = sum(Object.values(gone));
      if (!n) { done.push(keyOf(e, x)); continue; }
      for (const k of KINDS) for (let b = 0; b < num(gone[k]); b++) {
        shots++;
        const need = Math.max(2, x.card.skill + HARDER[type]), total = await d6s(2);
        if (total >= need) { hits++; for (const m of k === 'cluster' ? [0, 1].map(j => marks[(first + i + j) % marks.length]).filter((m, j, l) => l.indexOf(m) === j) : [mark]) await hurt(m, [k === 'cluster' ? 5 : 10], true); }
        else if (mates.length && await d6s() === 1) { friend++; await hurt(mates[Math.floor(Math.random() * mates.length)], [k === 'cluster' ? 5 : 10], true); }
      }
      for (const k of KINDS) dropped[k] += num(gone[k]);
      x.bombed = gone;
      if (!x.actor) x.state = { ...(x.state ?? {}), ...Object.fromEntries([['he', 'bombs'], ['cluster', 'clusterBombs'], ['laser', 'laserBombs']].filter(([k]) => gone[k]).map(([k, f]) => [f, num(x.state?.[f]) + gone[k]])) };
    } else {
      const g = gunsFor(e, x, type), at = type === 'strafe' ? [0, 1].map(j => marks[(first + i + j) % marks.length]).filter((m, j, l) => l.indexOf(m) === j) : [mark];
      if (mates.length && await d6s() <= 2) at.push(mates[Math.floor(Math.random() * mates.length)]);
      for (const m of at) {
        const own = mates.includes(m), tn = number(x, m, own ? close : t), got = [];
        for (let k = 0; k < g.groups; k++) { shots++; if (await d6s(2) >= tn) { hits++; got.push(g.damage); } }
        if (own && got.length) friend += got.length;
        await hurt(m, got, false);
      }
      x.shot = type === 'strike' && !!g.groups;
      spendShots(x, e, new Map());
      if (g.groups && g.heat) { const what = await addHeat(x, e, g.heat); if (what) { news.push(`${e.real ? x.name : 'a fighter'} ${what} from the heat`); if (what === 'blows up') lost.push(x); } }
    }
    done.push(keyOf(e, x));
  }
  await keepRuns(e, done, lost);
  const how = { strike: 'striking', strafe: 'strafing', bomb: 'bombing', dive: 'dive-bombing' }[type];
  const what = BOMBS.includes(type) ? sum(Object.values(dropped)) ? `${hits} of ${sum(Object.values(dropped))} on target (${bombText(dropped)})` : 'no bombs left' : shots ? `${hits} of ${shots} hit` : 'nothing to fire, or too hot';
  return [`${e.name}, ${how} ${t.name}: ${what}${friend ? `, ${friend} of them on ${close.name}` : ''}${news.length ? `; ${news.join('; ')}` : ''}.`];
}

/** What the flak of a round does: `shots`: [{ run, target (overhead()), list: [{ name, damage, groups }] }]. Returns what to tell. */
export async function flakRound(combat, shots, runs) {
  const out = [];
  for (const { run, list } of shots) {
    if (!list.some(x => x.damage > 0)) { out.push(`${run.e.name} under fire from the ground: no hits.`); continue; }
    const r = await settleFlak(combat, run.e.id, list.filter(x => x.damage > 0));
    if (r) out.push(`${run.e.name} under fire from the ground: ${r.notes.join(' ')}`);
  }
  // They are on their way back.
  for (const { e } of runs) if (wings(combat)[e.id]?.through) await combat.update({ [`flags.mech-foundry.air.wings.${e.id}.through`]: false });
  return out;
}
