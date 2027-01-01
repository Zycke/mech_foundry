/**
 * Ground units in a battle that is worked out (ground-battle.mjs): each fights on a copy of its sheet, by the rules of the battle map, and what became of it is written
 * back after the round. Units that only exist as a number ("12 Vedettes") are copies of their type, with what happened to them kept as the difference (`delta`).
 *
 * A fighter of a battle, `x`: { actor (null: a stand-in), name, state (kept between rounds), copy, first (the copy's system before the round) }.
 */
import { afterLosses, isLed } from "./tw-leader.mjs";
import { rolled } from "./dice.mjs";
import { applyCrewDamage, CREW_DAMAGE } from "./atow-conversion.mjs";
import { fieldShot, groundNumber, gunneryFor, heatToHit, locationGone, movementHeat, resolveDamageAgainst, resolveMechHeat, sharedMods, unitWeapons, weaponBlock, weaponTracksAmmo } from "./tw-combat.mjs";
import { crewConditionMods, pilotingMods, skillSource } from "./tw-skills.mjs";
import { crewedGuns, infantryMP, liveTroopers, platoonWeapon, trooperCapacity } from "./tw-infantry.mjs";
import { gyroState, psrDamageMods, queuePSR } from "./tw-psr.mjs";
import { hasAnyAmmo, isArtillery } from "./tw-weapons.mjs";
import { linkedCrew, legDamage, mechEffectiveMP, pilotUnconscious, terrainMods, vehicleEffectiveCruise } from "./tw-movement.mjs";
import { physicalDamage, physicalMods, rollKickLocation } from "./tw-physical.mjs";
import { firesIndirectly } from "./tw-indirect.mjs";
import { resolveFall, rollPendingPSR } from "./tw-falls.mjs";
import { passOn, sideOf, usedUp } from "./tw-supplies.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { writeDoc } from "./gm-relay.mjs";

const num = (v) => Number(v) || 0, clone = (v) => foundry.utils.deepClone(v), sum = (l) => l.reduce((t, v) => t + num(v), 0);
export const GROUND = ['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry'];
export const TROOPS = ['battle_armor', 'infantry'];
const isShip = (c) => c?.type === 'naval_ship';
const crewField = (type) => type === 'mech' || type === 'protomech' ? 'pilot' : 'crew';

/* ---------------- Differences ---------------- */

const plain = (v) => v !== null && typeof v === 'object';
/** What is different in `to`, as nested keys (arrays by index); undefined when nothing is. */
export function delta(from, to) {
  if (!plain(to) || !plain(from) || Array.isArray(from) !== Array.isArray(to)) return JSON.stringify(from) === JSON.stringify(to) ? undefined : clone(to);
  const out = {};
  for (const k of Object.keys(to)) { const d = delta(from[k], to[k]); if (d !== undefined) out[k] = d; }
  return Object.keys(out).length ? out : undefined;
}
/** Put a difference into something; changes and returns it. */
export function patch(into, d) {
  for (const [k, v] of Object.entries(d ?? {})) if (plain(v) && !Array.isArray(v) && plain(into[k])) patch(into[k], v); else into[k] = clone(v);
  return into;
}

/* ---------------- Copies ---------------- */

/** Skill of a force that only exists as numbers: [gunnery, piloting]. */
export const QUALITY = { green: ['Green', 5, 6], regular: ['Regular', 4, 5], veteran: ['Veteran', 3, 4], elite: ['Elite', 2, 3] };

/** As new: every armor and structure value at its most. */
function fresh(sys) {
  for (const part of [sys.armor, sys.structure]) { if (plain(part) && 'max' in part && 'value' in part) part.value = num(part.max); else for (const a of Object.values(part ?? {})) if (plain(a) && 'max' in a) a.value = num(a.max); }
  if (sys.heat) sys.heat.value = 0;
  return sys;
}
/** The sheet of a stand-in. */
export function standInSheet(type, state = null, quality = '') {
  const s = patch(fresh(clone(type.system)), state?.delta), q = QUALITY[quality], f = crewField(type.type);
  if (q) s[f] = { ...(s[f] ?? {}), gunnery: q[1], piloting: q[2], driving: q[2], antiMech: q[2] };
  s[f] = { ...(s[f] ?? {}), actorId: '' };
  return s;
}
function shadow(base, name, system, flags, also = null) {
  const c = Object.create(base, {
    system: { value: system, writable: true }, flags: { value: flags, writable: true }, name: { value: name }, isOwner: { value: true }, getActiveTokens: { value: () => [] },
    update: { value: async (data) => { for (const [k, v] of Object.entries(data)) { const was = c.system.weapons; foundry.utils.setProperty(c, k, clone(v)); if (also && k === 'system.weapons') passOn(also.system.weapons, was, v); else if (also && /fired/.test(k)) foundry.utils.setProperty(also, k, clone(v)); } return c; } }
  });
  return c;
}
/** As it is now, to fire with whatever happens to it meanwhile. */
const asItIs = (c) => shadow(c, c.name, clone(c.system), clone(c.flags), c);

/** Get a unit ready to fight: its copy. `type`: the actor a stand-in is one of. */
export function ready(x, type, quality = '') {
  if (x.copy) return x;
  const base = x.actor ?? type, f = crewField(base.type), system = x.actor ? clone(base.system) : standInSheet(base, x.state, quality), out = x.actor ? pilotUnconscious(base) : !!system[f]?.unconscious;
  if (x.actor) {
    // (its warrior's skill and wounds are in the numbers; what happens to them goes to them afterwards)
    const more = sum(crewConditionMods(base).map(m => m.value)), p = num(skillSource(base, 'piloting').rating) + more;
    system[f] = { ...(system[f] ?? {}), gunnery: num(gunneryFor(base)) + more, piloting: p, driving: p, actorId: '', unconscious: out };
  }
  if (base.type === 'ground_vehicle') system.conditions = { ...(system.conditions ?? {}), stunned: false };
  const flags = { 'mech-foundry': { ...clone(base.flags?.['mech-foundry'] ?? {}), ...(x.actor && isLed(base) ? { led: true } : {}), fired: null, psr: null, moved: null, externalHeat: null, attached: null } };
  x.copy = shadow(base, x.name, system, flags);
  x.first = clone(system);
  return x;
}
/** What a unit has to remember between rounds. */
export function packed(x, type, quality = '') {
  if (!x.copy) return x.state ?? null;
  const own = x.stun ? { stun: true } : {};
  if (x.actor) return Object.keys(own).length ? own : null; // (the rest is on its sheet)
  const d = delta(standInSheet(type, null, quality), x.copy.system);
  return d || Object.keys(own).length ? { ...own, ...(d ? { delta: d } : {}) } : null;
}

/* ---------------- How it is ---------------- */

const crewOf = (c) => c.system[crewField(c.type)] ?? {};
export const dead = (c) => unitDestroyed(c) || num(crewOf(c).hits) >= 6;
/** Still in the fight: neither destroyed nor out cold. */
export const awake = (c) => !dead(c) && !pilotUnconscious(c);
/** Average damage of a weapon's shot. */
export const punch = (w) => num(w.damage) * (num(w.clusterSize) > 0 ? num(w.clusterSize) * 0.6 : 1);
const aft = (w) => !!w.rear || /rear|\(r\)/i.test(w.location ?? '');
const loaded = (c, w) => !weaponTracksAmmo(c, w) || hasAnyAmmo(w);
/** Everything it can shoot with, facing the enemy. */
export const gunsOf = (c) => c.type === 'infantry' ? [platoonWeapon(c), ...(c.system.weapons ?? []).filter(w => crewedGuns(c).has(w.id)).map(w => ({ ...w, fieldGun: true }))]
  : unitWeapons(c).filter(w => !w.destroyed && !aft(w) && punch(w) > 0 && !isArtillery(w) && loaded(c, w));
const sinksOf = (sys) => num(sys.heatSinks?.count) * (sys.heatSinks?.type === 'double' ? 2 : 1);

/** { walk, run } hexes a round. */
export function paceOf(c) {
  const s = c.system;
  if (dead(c) || isShip(c)) return { walk: 0, run: 0 };
  if (c.type === 'mech') { const m = mechEffectiveMP(c); return { walk: m.walk, run: Math.max(m.run, m.walk) }; }
  if (c.type === 'ground_vehicle') { const m = vehicleEffectiveCruise(c); return { walk: m, run: Math.ceil(m * 1.5) }; }
  if (TROOPS.includes(c.type)) { const m = infantryMP(c), n = Math.max(m.ground, m.jump, m.vtol); return { walk: n, run: n }; }
  const n = num(s.movement?.walk); return { walk: n, run: Math.ceil(n * 1.5) };
}

/** Points it has left, and those it had: { now, full }, armor and structure, or troopers. */
export function health(c) {
  const s = c.system;
  if (c.type === 'infantry') return { now: liveTroopers(c), full: Math.max(1, num(s.troopers?.max)) };
  if (c.type === 'battle_armor') { const cap = num(s.armorValue) + 1, n = num(s.squadSize) || (s.troopers ?? []).length || 4; return { now: Math.max(0, n * cap - sum((s.troopers ?? []).map(t => Math.min(cap, num(t?.damage))))), full: n * cap }; }
  const all = [...(num(s.structuralIntegrity?.max) ? [s.structuralIntegrity] : []), ...Object.values(s.armor ?? {}), ...(plain(s.structure) && 'value' in s.structure ? [s.structure] : Object.values(s.structure ?? {}))].filter(a => plain(a) && num(a.max) > 0);
  return { now: sum(all.map(a => a.value)), full: Math.max(1, sum(all.map(a => a.max))) };
}
/** Fit only to leave (core rulebook p. 228): two engine hits, two limbs with a leg, a torso; or no gun left. A vehicle that can't move, or with half its structure; half the troopers. */
export function crippled(c) {
  const s = c.system;
  if (dead(c)) return false;
  if (TROOPS.includes(c.type)) { const h = health(c); return (c.type === 'infantry' ? h.now : liveTroopers(c)) * 2 <= (c.type === 'infantry' ? h.full : num(s.squadSize) || 4); }
  if (isShip(c)) return num(s.structuralIntegrity?.value) * 2 <= num(s.structuralIntegrity?.max);
  if (!gunsOf(c).length) return true;
  if (c.type === 'ground_vehicle') return !vehicleEffectiveCruise(c) && num(s.movement?.cruise) > 0 || num(s.structure?.value) * 2 <= num(s.structure?.max);
  if (c.type !== 'mech') return false;
  const gone = (l) => locationGone(c, l), legs = ['ll', 'rl'].filter(gone).length, arms = ['la', 'ra'].filter(gone).length;
  return num(s.systemHits?.engine) >= 2 || (legs > 0 && legs + arms > 1) || gone('lt') || gone('rt');
}
/** What to show of it: [{ key, label, icon, bad }]. */
export function marksOf(c) {
  const s = c.system, k = s.conditions ?? {}, out = [], add = (on, key, label, icon, bad = false) => on && out.push({ key, label, icon, bad });
  if (dead(c)) return out;
  add(pilotUnconscious(c), 'out', 'out cold', 'fa-face-dizzy', true); add(k.shutdown, 'shut', 'shut down', 'fa-power-off', true); add(k.prone, 'prone', 'down', 'fa-arrow-down', false);
  add(c.type === 'ground_vehicle' && num(s.movement?.cruise) > 0 && !vehicleEffectiveCruise(c), 'still', 'can\'t move', 'fa-anchor', true); add(crippled(c), 'crippled', 'crippled', 'fa-heart-crack', true);
  return out;
}

/** The range at which its guns do the most, 1 to 12 hexes. */
export function bestRange(c) {
  if (isShip(c)) return 6;
  const guns = gunsOf(c);
  let best = 3, most = -1;
  for (let r = 1; r <= 12; r++) { const v = sum(guns.map(w => { const n = groundNumber(c, w, null, { range: r, extra: 3 }); return n.oor ? 0 : n.chance * (c.type === 'infantry' ? 1 : punch(w)); })); if (v > most * 1.02) { most = v; best = r; } }
  return best;
}

/* ---------------- Firing ---------------- */

/** The movement of a round goes on the copy: the modifiers of an attack come from there. */
export function moved(x, { hexes = 0, mode = 'stationary' }) { x.moved = { hexes, mode }; x.copy.flags['mech-foundry'].moved = { key: currentTurnKey(), hexes, meters: hexes * 30, mode, modeSet: true }; }
/** Before the shooting: the way it is as the round begins, with which it fires. */
export function begin(x) { x.gun = asItIs(x.copy); x.heatUp = 0; x.was = clone(x.copy.system.weapons ?? []); }
export const canFire = (x) => awake(x.gun) && !x.gun.system.conditions?.shutdown && !x.stunned;

/**
 * Everything one unit fires at another: `view` { range, side, terrain, lob (only what fires over others) }. `all`: whatever the heat. Adds to `tally`.
 */
export async function volley(x, t, view, { all = false } = {}, tally) {
  const a = x.gun, sys = a.system, hot = a.type === 'mech' ? heatToHit(sys.heat?.value) : 0, target = { name: t.name, actor: t.copy }, auto = sharedMods(a, t.copy), extra = sum(auto.map(m => m.value)) + sum(terrainMods({ secondary: 'none', extras: [], ...view.terrain }).map(m => m.value));
  const tracks = a.type === 'mech', room = !tracks || all ? Infinity : sinksOf(sys) + 4 - num(sys.heat?.value) - movementHeat(sys, x.moved?.mode, x.moved?.hexes) - 5 * num(sys.systemHits?.engine);
  const guns = gunsOf(a).filter(w => !weaponBlock(a, w)).map(w => ({ w, lob: !!view.lob && firesIndirectly(w), n: groundNumber(a, w, t.copy, { range: view.range, extra }) }))
    .filter(g => !g.n.oor && g.n.tn + hot + (g.lob ? 1 : 0) <= (weaponTracksAmmo(a, g.w) ? 10 : 11) && (!view.lob || g.lob)).sort((p, q) => q.n.chance * punch(q.w) / (num(q.w.heat) + 1) - p.n.chance * punch(p.w) / (num(p.w.heat) + 1));
  for (const { w, lob } of guns) {
    if (tracks && num(w.heat) && x.heatUp + num(w.heat) > room) continue;
    if (weaponBlock(a, w)) continue; // (a platoon has fired its own weapons or its field guns)
    const shot = await fieldShot(a, w, target, { range: view.range, side: view.side, auto: auto.map(({ key, label, value }) => ({ key, label, value })), terrain: view.terrain, other: lob ? 1 : 0 });
    x.heatUp += num(shot.heat);
    tally.shots++;
    if (!shot.hit) continue;
    tally.hits++;
    const h = shot.hitResult;
    tally.damage += num(h?.total) || sum((h?.groups ?? []).map(g => g.damage)) || num(h?.damage);
  }
}
/** A kick, 'Mech against 'Mech or vehicle, next to each other. */
export async function kick(x, t, side, tally) {
  const a = x.copy;
  if (a.type !== 'mech' || !['mech', 'ground_vehicle'].includes(t.copy.type) || dead(a) || dead(t.copy) || pilotUnconscious(a) || a.system.conditions?.prone || a.system.conditions?.shutdown || legDamage(a).gone || legDamage(a).hips) return;
  const { mods, act } = physicalMods(a, t.copy, { type: 'kick', arm: null, weaponKey: null, piloting: num(crewOf(a).piloting), auto: sharedMods(a, t.copy), terrain: {}, other: 0, levelDiff: 0 }), tn = sum(mods.map(m => m.value)), r = await rolled('2d6');
  tally.kicks = num(tally.kicks) + 1;
  if (r.total < tn) { a.flags['mech-foundry'].psr = queuePSR(a, [{ key: 'missedKick', label: 'Missed a kick', mod: 0 }]); return; }
  const damage = physicalDamage(a, 'kick', { halvings: act?.halvings ?? 0 });
  tally.damage += damage;
  await resolveDamageAgainst(t.copy, side, [damage], [], t.name, t.copy.type === 'mech' ? { locationRoller: rollKickLocation, kind: 'physical' } : { kind: 'physical' });
  if (t.copy.type === 'mech' && !dead(t.copy)) t.copy.flags['mech-foundry'].psr = queuePSR(t.copy, [{ key: 'kicked', label: 'Kicked', mod: 0 }]);
}

/** A 'Mech on the ground tries to get up. True if it lies there. */
export async function getUp(x) {
  const c = x.copy;
  if (c.type !== 'mech' || !c.system.conditions?.prone) return false;
  const { gone } = legDamage(c), arms = ['la', 'ra'].filter(a => locationGone(c, a)).length;
  if (gone > 1 || (gone && arms > 1) || gyroState(c.system).destroyed || c.system.conditions.shutdown || !awake(c)) return true;
  const tn = sum([...pilotingMods(c), ...psrDamageMods(c.system)].map(m => m.value)) - 1, r = await rolled('2d6');
  if (r.total >= tn) { c.system.conditions = { ...c.system.conditions, prone: false }; return false; }
  await resolveFall(c, {});
  return true;
}

/** After the shooting: falls, heat, a stunned crew. Returns what there is to tell: ['falls', …]. */
export async function aftermath(x) {
  const c = x.copy, out = [];
  if (!dead(c) && c.type === 'mech') {
    const r = await rollPendingPSR(c, { quiet: true });
    if (r?.fall) out.push('fell');
    if (!dead(c)) { const was = !!c.system.conditions?.shutdown, h = await resolveMechHeat(c, true, { quiet: true }); if (h?.shutsDown && !was) out.push('shut down'); if (h?.exploded) out.push('ammunition exploded'); }
  }
  if (dead(c)) return ['destroyed'];
  x.stun = !!c.system.conditions?.stunNext;
  if (x.stun) { delete c.system.conditions.stunNext; out.push('crew stunned'); }
  if (pilotUnconscious(c) && !x.wasOut) out.push('warrior out cold');
  else if (pilotUnconscious(c) && c.type === 'mech') { // (a roll to come round)
    const r = await rolled('2d6'), need = { 1: 3, 2: 5, 3: 7, 4: 10, 5: 11 }[num(crewOf(c).hits)] ?? 12;
    if (r.total >= need) c.system.pilot = { ...c.system.pilot, unconscious: false, unconsciousKey: '' };
  }
  return out;
}

/* ---------------- Afterwards ---------------- */

const PARTS = { engine: 'engine', gyro: 'gyro', sensors: 'sensors', lifeSupport: 'life support' };
/** "Atlas (−41 armor and structure, engine)", or '' for one that is as it was. */
export function harm(x) {
  if (!x.copy) return '';
  const was = { type: x.copy.type, system: x.first }, lost = health(was).now - health(x.copy).now, man = TROOPS.includes(x.copy.type), bits = [];
  if (lost > 0) bits.push(x.copy.type === 'infantry' ? `−${lost} trooper${lost === 1 ? '' : 's'}` : man ? `−${lost} armor` : `−${lost}`);
  for (const [k, l] of Object.entries(PARTS)) if (num(x.copy.system.systemHits?.[k]) > num(x.first.systemHits?.[k])) bits.push(l);
  if (num(crewOf(x.copy).hits) > num((x.first[crewField(x.copy.type)] ?? {}).hits)) bits.push('warrior hurt');
  return bits.length ? `${x.name} (${bits.join(', ')})` : '';
}
/** Rounds used, by side. */
export function spent(x, side, tally, detail) { usedUp(x.was, (detail ? x.gun : x.copy).system.weapons ?? [], sideOf(tally, side).ammo); }

/** Write what happened to a copy on the unit's sheet: every part of it that changed. */
export async function writeBack(x) {
  if (!x.actor || !x.copy) return true;
  const from = x.first, to = x.copy.system, f = crewField(x.copy.type), linked = linkedCrew(x.actor), data = {};
  for (const k of ['armor', 'structure', 'critSlots', 'systemHits', 'weapons', 'heat', 'heatSinks', 'conditions', 'crits', 'troopers', 'structuralIntegrity', 'pilotDamage', 'gear', 'shields']) if (k in to && delta(from[k], to[k]) !== undefined) data[`system.${k}`] = clone(to[k]);
  if (data['system.conditions']) data['system.conditions'].stunned = !!x.actor.system.conditions?.stunned;
  const was = from[f] ?? {}, now = to[f] ?? {}, hurt = num(now.hits) - num(was.hits);
  if (!linked && delta(was, now) !== undefined) { const { gunnery, piloting, driving, actorId, ...rest } = now; void gunnery; void piloting; void driving; void actorId; data[`system.${f}`] = { ...clone(x.actor.system[f] ?? {}), ...clone(rest) }; }
  else if (linked && f === 'crew') for (const k of ['driverHit', 'commanderHit', 'coPilotHit']) if (now[k] && !was[k]) data[`system.crew.${k}`] = true;
  // What their character gets of it: a vehicle's crew, or the last one up of a squad or platoon.
  const blows = linked && x.copy.type === 'ground_vehicle' ? [...['driverHit', 'commanderHit', 'coPilotHit'].filter(k => now[k] && !was[k]).map(() => CREW_DAMAGE.vehicleCrewHit), ...(to.conditions?.crewKilled && !from.conditions?.crewKilled ? [CREW_DAMAGE.vehicleKilled] : [])] : [];
  if (data['system.troopers']) data['system.troopers'] = (await afterLosses(x.actor, data['system.troopers'], { capacity: trooperCapacity(x.actor) })).troopers;
  const ok = Object.keys(data).length ? await writeDoc(x.actor, data) : true;
  if (linked && f === 'pilot') for (let i = 0; i < hurt; i++) await applyCrewDamage(linked, CREW_DAMAGE.pilotHit);
  for (const b of blows) await applyCrewDamage(linked, b);
  return ok;
}
