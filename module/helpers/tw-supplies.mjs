/**
 * What a unit's guns hold, use up and need: full loads, the shots of a round, and
 * the tons that fill its bins again (TechManual shots per ton, as imported).
 *
 * A weapon remembers its full load in `load` ({ field: shots }): what it was imported with, or had before its first shot
 * or the first change on the sheet. Without one, what it has rounded up to whole tons.
 */
import { BOMB_KINDS } from "./tw-bombs.mjs";
import { weaponFaults } from "./tw-faults.mjs";
import { MUNITIONS, ammoPools } from "./tw-weapons.mjs";

const num = (v) => Number(v) || 0;
/** A ship's bay keeps its rounds as text: "Gauss Rifle ×16, LRM 20 ×12". */
const LOAD = /\s*×\s*(\d+)\s*$/;
export const loadsOf = (text) => String(text ?? '').split(/,\s*/).filter(Boolean).map(t => ({ name: t.replace(LOAD, '').trim(), n: LOAD.test(t) ? num(LOAD.exec(t)[1]) : 0 }));
export const loadText = (loads) => loads.map(l => `${l.name} ×${l.n}`).join(', ');
/** The catalog's look-up of ammunition by name (megamek-import.mjs, which needs this file itself). */
var findAmmo;
export function setAmmoLookup(f) { findAmmo = f; }
const tracked = (w) => !!String(w?.ammoType ?? '').trim() && !w.oneShot;
/** The units that carry ammunition in bins. */
export const ARMED = new Set(['mech', 'protomech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'naval_ship']);

/** What a weapon's rounds are called: "SRM 6 Inferno". */
export const roundName = (w, key = null) => `${w.ammoType || w.name}${key === 'cluster' ? ' Cluster' : key ? ` ${MUNITIONS[key].label}` : ''}`;
/** Shots of a kind of round in a ton (0: not on the sheet). Precision and armor-piercing half, caseless double. */
export const perTon = (w, key) => ['precision', 'ap'].includes(key) ? Math.floor(num(w.shotsPerTon) / 2) : num(w.shotsPerTon) * (key === 'caseless' ? 2 : 1);
export const loadOf = (w) => Object.fromEntries(ammoPools(w).map(p => [p.field, p.shots]));
/** Remember a weapon's full load before it changes. */
export function keepLoad(w) { if (tracked(w) && !w.load) w.load = loadOf(w); return w; }

/** A bin that isn't quite right holds half. */
const halved = (actor, w) => weaponFaults(actor, w.id)?.half ? 0.5 : 1;

/** What fills a unit's bins: [{ weaponId ('' for bombs and tanks), field, name (the round), weapon, have, full, missing, perTon }]. */
export function ammoNeeds(actor) {
  const sys = actor?.system ?? {}, out = [];
  if (!ARMED.has(actor?.type)) return out;
  // A ship's bays: rounds as text, "Gauss Rifle ×16", and `ammoMax` when they were full.
  if (actor.type === 'naval_ship') {
    for (const w of sys.weapons ?? []) if (w.ammoMax && w.ammoMax !== w.ammo && !w.destroyed) {
      const now = loadsOf(w.ammo);
      for (const l of loadsOf(w.ammoMax)) { const have = num(now.find(x => x.name === l.name)?.n), a = findAmmo?.(l.name); if (l.n > have) out.push({ weaponId: w.id, field: l.name, name: l.name, weapon: w.name, have, full: l.n, missing: l.n - have, perTon: a?.shots ? a.shots / (num(a.tons) || 1) : 0 }); }
    }
    return out;
  }
  for (const w of sys.weapons ?? []) {
    if (!tracked(w) || w.destroyed) continue;
    const pools = ammoPools(w), empty = pools.every(p => !p.shots);
    for (const { field, key, shots } of pools) {
      const ton = perTon(w, key), full = Math.floor(halved(actor, w) * (w.load ? num(w.load[field]) : ton ? Math.max(Math.ceil(shots / ton), empty && field === 'ammo' ? 1 : 0) * ton : shots));
      if (full > shots) out.push({ weaponId: w.id, field, name: roundName(w, key), weapon: w.name, have: shots, full, missing: full - shots, perTon: ton });
    }
  }
  for (const { field, load, item } of BOMB_KINDS) if (num(sys[load]) > num(sys[field])) out.push({ weaponId: '', field, name: item, weapon: 'Under the wings', have: num(sys[field]), full: num(sys[load]), missing: num(sys[load]) - num(sys[field]), perTon: 1 });
  const tanks = num(sys.tankLoad) - num(sys.tanks);
  if (tanks > 0) out.push({ weaponId: '', field: 'tanks', name: 'External Fuel Tank', weapon: 'Under the wings', have: num(sys.tanks), full: num(sys.tankLoad), missing: tanks, perTon: 2 });
  return out;
}
/** Put rounds (`need`: a line of ammoNeeds) into a weapon or a ship's bay; changes it. */
export function loadRound(w, need, shots) {
  if (w.ammoMax !== undefined && typeof w.ammoMax === 'string') { const now = loadsOf(w.ammo); w.ammo = loadText(loadsOf(w.ammoMax).map(l => ({ name: l.name, n: num(now.find(x => x.name === l.name)?.n) + (l.name === need.field ? num(shots) : 0) }))); return w; }
  keepLoad(w);
  w.load[need.field] = Math.max(num(w.load[need.field]), num(need.full));
  w[need.field] = num(w[need.field]) + num(shots);
  return w;
}
/** Tons of ammunition for that many shots, to a hundredth. */
export const ammoTons = (shots, ton) => ton > 0 ? Math.ceil(shots / ton * 100 - 1e-6) / 100 : 0;

/** A name's words, whichever way it is written: "IS LRM-20 Ammo" and "LRM20" are the same. */
const words = (name) => String(name ?? '').toLowerCase().replace(/auto\s*cannon/g, 'ac').replace(/\b(inner sphere|is|clan|cl|ammo|ammunition|rounds?|shots?|standard|tons?)\b/g, ' ').replace(/bombs\b/g, 'bomb').replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').match(/[a-zé0-9]+/g) ?? [];
/** Of what a place has in store ([{ group, id, name, tons }]), the entry that holds these rounds: its own name, or its family's ("SRM" for "SRM 6"). */
export function stockFor(name, stock) {
  const want = words(name), key = [...want].sort().join(' '), have = stock.filter(s => s.tons > 0).map(s => ({ s, w: words(s.name) })).filter(x => x.w.length);
  const special = Object.values(MUNITIONS).flatMap(m => words(m.label)).concat('cluster', 'guided').filter(x => want.includes(x));
  return (have.find(x => [...x.w].sort().join(' ') === key) ?? have.find(x => /[a-z]/.test(x.w.join('')) && x.w.every(y => want.includes(y)) && special.every(y => x.w.includes(y))))?.s ?? null;
}
/** Are two names the same round ("LRM-20 Ammo", "LRM 20")? */
export const sameRound = (a, b) => { const key = (n) => [...words(n)].sort().join(' '); return key(a) ? key(a) === key(b) : String(a ?? '') === String(b ?? ''); };
/** The ammunition in a location's stores. */
export const ammoStock = (location) => ['groundAmmo', 'shipAmmo'].flatMap(group => (location?.system?.cargoSupplies?.[group] ?? []).filter(a => a.name).map(a => ({ group, id: a.id, name: a.name, tons: Math.max(0, num(a.value)) })));

/* ---------------- Used up ---------------- */

/** The shots gone between two states of the same weapons: Map(round → shots). */
export function usedUp(before, after, into = new Map()) {
  (before ?? []).forEach((w, i) => {
    if (!tracked(w)) return;
    const now = loadOf(after?.[i] ?? {});
    for (const { field, key, shots } of ammoPools(w)) { const n = shots - num(after?.[i]?.[field] ?? now[field]); if (n > 0) into.set(roundName(w, key), num(into.get(roundName(w, key))) + n); }
  });
  return into;
}
/**
 * A unit fires as it was when the round began, while its copy takes damage: what firing did to its weapons (rounds gone, jams) goes on the copy's, and nothing else.
 * `now`: the copy's weapons (changed), `from` and `to`: those of the unit that fires, before and after a shot.
 */
export function passOn(now, from, to) {
  (to ?? []).forEach((w, i) => {
    const n = (now ?? []).find(x => x.id === w.id) ?? now?.[i];
    if (!n) return;
    for (const [k, v] of Object.entries(w)) { const was = from?.[i]?.[k]; if (JSON.stringify(was) === JSON.stringify(v)) continue; n[k] = typeof v === 'number' && typeof was === 'number' ? Math.max(0, num(n[k]) + v - was) : foundry.utils.deepClone(v); }
  });
  return now;
}
/** One shot from each of these weapons that has any left; changes them. */
export function shootOnce(weapons, which = () => true) {
  for (const w of weapons ?? []) {
    if (!tracked(w) || w.destroyed || !which(w)) continue;
    const pool = ammoPools(w).find(p => p.shots > 0);
    if (pool) { keepLoad(w); w[pool.field] = pool.shots - 1; }
  }
  return weapons;
}
/** The flag that keeps a turn's shots, with these added: { key, list: [{ name, n }] }. */
export function shotsFlag(actor, key, name, n) {
  const was = actor.flags?.['mech-foundry']?.shots, list = was?.key === key ? was.list.map(x => ({ ...x })) : [], same = list.find(x => x.name === name);
  if (same) same.n += n; else list.push({ name, n });
  return { key, list };
}
/** "132 fuel; LRM 20 ×9, SRM 4 ×3", or 'nothing'. `spent`: { fuel, ammo: Map }. */
export const spentText = ({ fuel, ammo }) => [fuel > 0 && `${fuel} fuel`, ammo.size && [...ammo].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ×${n}`).join(', ')].filter(Boolean).join('; ') || 'nothing';
export const newSpent = () => ({ friend: { fuel: 0, ammo: new Map() }, foe: { fuel: 0, ammo: new Map() } });
export const sideOf = (spent, side) => side < 0 ? spent.foe : spent.friend;
/** The lines of a summary, a side each. */
export const spentLines = (spent) => [['Friendly', spent.friend], ['Hostile', spent.foe]].filter(([, s]) => s.fuel > 0 || s.ammo.size).map(([who, s]) => `${who} side spent: ${spentText(s)}.`);
