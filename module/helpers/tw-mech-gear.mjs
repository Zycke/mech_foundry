/**
 * 'Mech construction and equipment with rules of its own (core rulebook pp.
 * 185, 188, 195-196, 205; IndustrialMechs as in Total Warfare / MegaMek):
 *
 * - Composite structure loses 2 points for each point of damage; reinforced
 *   structure 1 for every 2, and criticals on it roll at -1.
 * - PPC capacitors (`capCharge` on the weapon: the turn it was charged, or
 *   'ready'). Charging takes the PPC's turn; charged, it makes 5 heat a turn, and
 *   the next shot does 5 more damage for 5 more heat. Hit while charged, both blow up.
 * - Machine gun arrays fire up to four machine guns of their kind in the same
 *   location as one weapon: +2 on the Cluster Hits Table, all hits in one place.
 * - Shields take damage meant for their arm; raised for a phase, also for the
 *   center torso, the side torso and the leg beside it, whose weapons can't fire then.
 *   `system.shields[arm]`: { used: hits taken, floating: criticals taken }.
 * - Spikes take 4 off a physical attack on their location and hurt whoever
 *   strikes it with a fist, a foot or its body.
 * - IndustrialMechs: criticals at +2, +1 to hit without advanced fire control, no
 *   heat from moving, sensors out with one hit, a critical check in the End Phase
 *   after a fall or a physical attack, and no diving without sealing.
 */
import { locationGone, mechWeaponLocation } from "./tw-mech-locations.mjs";
import { currentPhaseKey, currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
const slotsOf = (sys, loc) => Object.values(sys?.critSlots?.[loc] ?? {}).filter(Boolean);

/* ---------------- Structure ---------------- */

/** The structure types with rules or a name: value → label. */
export const STRUCTURES = { '': 'Standard', 'Endo Steel': 'Endo Steel', 'Endo-Composite': 'Endo-Composite', Composite: 'Composite', Reinforced: 'Reinforced', Industrial: 'Industrial (IndustrialMech)' };

/** A structure type from a unit file ("IS Reinforced") as the sheet has it. */
export function structureName(text) {
  const t = String(text ?? '');
  return /endo.*composite/i.test(t) ? 'Endo-Composite' : /endo/i.test(t) ? 'Endo Steel' : /composite/i.test(t) ? 'Composite' : /reinforced/i.test(t) ? 'Reinforced' : /industrial/i.test(t) ? 'Industrial' : '';
}
/** 'composite', 'reinforced', 'industrial' or '' (nothing special in play). */
export function structureKind(sys) {
  const n = structureName(sys?.structureType);
  return ['Composite', 'Reinforced', 'Industrial'].includes(n) ? n.toLowerCase() : '';
}
/** What the structure does to rolls for criticals: { value, label } or null. */
export const structureCrit = (kind) => ({ reinforced: { value: -1, label: 'reinforced structure' }, industrial: { value: 2, label: 'IndustrialMech' } })[kind] ?? null;

/**
 * Damage to one location's internal structure ({ value, half }), which it changes.
 * Returns { used: points of damage it took, lost: structure gone, spare: a half
 * point of damage to composite structure left over (the last point there took it) }.
 */
export function hurtStructure(st, points, kind = '') {
  const v = Math.max(0, num(st?.value)), d = Math.max(0, num(points));
  if (!v || !d) return { used: 0, lost: 0, spare: false };
  if (kind === 'composite') {
    const used = Math.min(d, Math.ceil(v / 2)), lost = Math.min(v, used * 2);
    st.value = v - lost;
    return { used, lost, spare: used * 2 > v };
  }
  if (kind === 'reinforced') {
    const total = 2 * v - (st.half ? 1 : 0), used = Math.min(d, total), left = total - used;
    st.value = Math.ceil(left / 2);
    st.half = left > 0 && left % 2 === 1;
    return { used, lost: v - st.value, spare: false };
  }
  const used = Math.min(v, d);
  st.value = v - used;
  return { used, lost: used, spare: false };
}

/* ---------------- PPC capacitors ---------------- */

const isPPC = (w) => /PPC|particle projector/i.test(w?.name ?? '') && !/capacitor/i.test(w?.name ?? '');
export const isCapacitor = (slot) => !!slot && slot.type !== 'empty' && /ppc\s*capacitor/i.test(slot.name ?? '');
export const CAPACITOR_HEAT = 5;

/** The critical slot of a PPC's capacitor, or null: linked by weapon id, else the capacitors and PPCs of a location in order. */
export function capacitorSlot(sys, weapon) {
  if (!isPPC(weapon)) return null;
  const linked = Object.values(sys?.critSlots ?? {}).flatMap(l => Object.values(l ?? {})).find(s => isCapacitor(s) && s.weaponId === weapon.id);
  if (linked) return linked;
  const loc = mechWeaponLocation(weapon), free = loc ? slotsOf(sys, loc).filter(s => isCapacitor(s) && !s.weaponId) : [];
  if (!free.length) return null;
  return free[(sys.weapons ?? []).filter(w => isPPC(w) && mechWeaponLocation(w) === loc).findIndex(w => w.id === weapon.id)] ?? null;
}

/** A PPC's capacitor: null, or { works, state: '' | 'charging' | 'charged', locked: only firing it lets the charge go }. */
export function capacitor(actor, weapon) {
  const slot = actor?.type === 'mech' ? capacitorSlot(actor.system, weapon) : null;
  if (!slot && !(weapon?.capacitor && isPPC(weapon))) return null;
  const loc = actor?.type === 'mech' ? mechWeaponLocation(weapon) : null;
  const works = !weapon.destroyed && !slot?.hit && !(loc && locationGone(actor, loc)), key = currentTurnKey();
  const state = !works || !weapon.capCharge ? '' : key && weapon.capCharge === key ? 'charging' : 'charged';
  return { works, state, locked: !!key && state === 'charged' };
}

/** Heat of the capacitors charging or held charged this turn. */
export const capacitorHeat = (actor) => CAPACITOR_HEAT * (actor?.system?.weapons ?? []).filter(w => capacitor(actor, w)?.state).length;

/** Charge a PPC's capacitor instead of firing it, or think better of it in the same turn. Before a battle it is charged at once. */
export async function chargeCapacitor(actor, weaponId, { fired = false } = {}) {
  const weapons = foundry.utils.deepClone(actor.system.weapons ?? []), w = weapons.find(x => x.id === weaponId), cap = capacitor(actor, w), key = currentTurnKey();
  if (!cap) return null;
  let why = '';
  if (!cap.works) why = `${w.name}'s capacitor is out of action.`;
  else if (cap.state === 'charged' && key) why = `${w.name} is charged: only firing it lets the charge go.`;
  else if (!cap.state && fired) why = `${w.name} has fired this turn: its capacitor can charge next turn.`;
  else if (!cap.state && actor.system.conditions?.shutdown) why = `${actor.name} is shut down.`;
  if (why) { ui.notifications.warn(why); return null; }
  w.capCharge = cap.state ? '' : key ?? 'ready';
  await actor.update({ 'system.weapons': weapons });
  return w.capCharge;
}

/* ---------------- Machine gun arrays ---------------- */

const mgClass = (w) => { const m = /\b(light|heavy)?\s*machine gun\b/i.exec(w?.name ?? ''); return m ? (m[1] ?? '').toLowerCase() || 'standard' : ''; };
export const isArray = (w) => /machine gun array|\bMGA\b/i.test(w?.name ?? '');

/** The machine guns an array fires: up to four of its kind in its location, those of an earlier array aside. */
export function arrayGuns(actor, array) {
  const same = (w) => String(w.location ?? '') === String(array.location ?? '') && mgClass(w) === mgClass(array), all = (actor?.system?.weapons ?? []).filter(same);
  const n = all.filter(isArray).findIndex(w => w.id === array.id);
  return n < 0 ? [] : all.filter(w => !isArray(w)).slice(n * 4, n * 4 + 4);
}
/** … and those of them that can fire now. `fired`: this turn's record. */
export const arrayReady = (actor, array, fired = {}) => arrayGuns(actor, array).filter(w => !w.destroyed && !w.jammed && num(w.ammo) > 0 && fired[w.id] === undefined);

/** A weapon as it fires now: a PPC with its capacitor charged, an array with its machine guns. */
export function fittedWeapon(actor, w, fired = {}) {
  if (isArray(w)) {
    const guns = arrayReady(actor, w, fired);
    return { ...w, clusterSize: guns.length, clusterGroup: 'each', damage: num(guns[0]?.damage ?? w.damage), ammoType: '', ammo: 0, array: guns.map(g => g.id) };
  }
  if (capacitor(actor, w)?.state !== 'charged') return w;
  const more = (v) => v === undefined || v === null || v === '' ? v : num(v) + 5;
  return { ...w, damage: num(w.damage) + 5, damageM: more(w.damageM), damageL: more(w.damageL), heat: num(w.heat) + CAPACITOR_HEAT, charged: true };
}

/* ---------------- Shields ---------------- */

const SIZE = { small: { rank: 1, slots: 3, da: 3, dc: 11 }, medium: { rank: 2, slots: 5, da: 5, dc: 18 }, large: { rank: 3, slots: 7, da: 7, dc: 25 } };
const shieldSize = (name) => /polari|particle|field/i.test(name ?? '') ? '' : /(small|medium|large)\s*shield/i.exec(name ?? '')?.[1].toLowerCase() ?? '';
const SIDE = { la: ['la', 'ct', 'lt', 'll'], ra: ['ra', 'ct', 'rt', 'rl'] };

/** The shield an arm's critical slots hold, as damaged: { size, rank, da, dc, works } or null. `rec`: its damage record. */
export function shieldState(slots, rec = {}) {
  const list = Object.values(slots ?? {}).filter(Boolean), own = list.filter(s => s.type !== 'empty' && shieldSize(s.name)), size = shieldSize(own[0]?.name);
  if (!size) return null;
  const crits = own.filter(s => s.hit).length + num(rec?.floating);
  const arm = list.filter(s => s.type === 'actuator' && s.hit).reduce((t, s) => t + (/shoulder/i.test(s.name ?? '') ? 2 : 1), 0);
  const da = Math.max(0, SIZE[size].da - crits - arm), dc = Math.max(0, SIZE[size].dc - 5 * crits - arm - num(rec?.used));
  return { size, rank: SIZE[size].rank, da, dc, works: da > 0 && dc > 0 };
}
/** A 'Mech's shields: [{ loc, … shieldState }]. */
export function shieldsOf(actor) {
  if (actor?.type !== 'mech') return [];
  return ['la', 'ra'].filter(a => !locationGone(actor, a)).map(loc => ({ loc, ...shieldState(actor.system.critSlots?.[loc], actor.system.shields?.[loc]) })).filter(s => s.size);
}
/** The arm whose shield is raised in this phase, or ''. */
export function raisedShield(actor) {
  const up = actor?.flags?.['mech-foundry']?.shieldUp;
  return up?.loc && (up.key ?? null) === currentPhaseKey() && shieldsOf(actor).some(s => s.loc === up.loc && s.works) ? up.loc : '';
}
/** The locations a shield protects. */
export const shielded = (loc, raised) => raised ? SIDE[loc] : [loc];
/** Does the raised shield keep a weapon (or an anti-missile system) from firing? Those facing the rear may. */
export function behindShield(actor, weapon) {
  const up = raisedShield(actor);
  return !!up && !/\((r|rear)\)\s*$/i.test(weapon?.location ?? '') && SIDE[up].includes(mechWeaponLocation(weapon));
}
/** Raise a shield for this phase, or lower it. `acted`: the unit has already attacked in this phase. */
export async function raiseShield(actor, loc, { acted = false } = {}) {
  const phase = globalThis.game?.combat?.started ? game.combat.phaseName : '';
  if (raisedShield(actor) === loc) { if (!phase) await actor.update({ 'flags.mech-foundry.shieldUp': { key: null, loc: '' } }); else ui.notifications.info('A raised shield comes down at the end of the phase.'); return raisedShield(actor); }
  const why = !shieldsOf(actor).some(s => s.loc === loc && s.works) ? 'That shield is out of action.' : actor.system.conditions?.shutdown ? `${actor.name} is shut down.`
    : phase && !['Weapon Attack', 'Physical Attack'].includes(phase) ? 'A shield is raised at the start of the Weapon Attack or the Physical Attack Phase.'
      : raisedShield(actor) ? 'Only one shield can be raised at a time.' : acted ? `${actor.name} has already attacked in this phase: a shield goes up at its start.` : '';
  if (why) { ui.notifications.warn(why); return ''; }
  await actor.update({ 'flags.mech-foundry.shieldUp': { key: currentPhaseKey(), loc } });
  return loc;
}
/** What the shields take off a 'Mech's movement: { walk, jump (null: it can't) , notes }. */
export function shieldMobility(actor) {
  const heavy = shieldsOf(actor).filter(s => s.works && s.rank > 1);
  return { mp: heavy.length, grounded: heavy.some(s => s.rank === 3), notes: heavy.map(s => `${s.size} shield −1${s.rank === 3 ? ', no jumping' : ''}`) };
}
/** The working shield on an arm: its size as a number (1-3), or 0. What a punch with it adds. */
export const shieldBash = (actor, arm) => shieldsOf(actor).find(s => s.loc === arm && s.works)?.rank ?? 0;

/* ---------------- Spikes ---------------- */

const isSpikes = (s) => !!s && s.type !== 'empty' && /\bspikes\b/i.test(s.name ?? '');
/** The working spikes among a location's critical slots. */
export const spikesIn = (slots) => Object.values(slots ?? {}).filter(s => isSpikes(s) && !s.hit);
/** Clusters of spikes on a 'Mech's torsos, for a charge. */
export const torsoSpikes = (actor) => actor?.type === 'mech' ? ['ct', 'lt', 'rt'].filter(l => !locationGone(actor, l)).reduce((t, l) => t + spikesIn(actor.system.critSlots?.[l]).length, 0) : 0;

/* ---------------- IndustrialMechs ---------------- */

export const isIndustrial = (actor) => actor?.type === 'mech' && structureKind(actor.system) === 'industrial';
/** To-hit modifier of the cockpit's fire control. */
export function cockpitMod(sys) {
  const c = String(sys?.cockpitType ?? ''), primitive = /primitive/i.test(c), afc = /adv/i.test(c);
  if (/industrial/i.test(c)) return afc ? (primitive ? 1 : 0) : primitive ? 2 : 1;
  return primitive && structureKind(sys) === 'industrial' ? 1 : 0;
}
/** Working industrial Triple-Strength Myomer: always on; doubles physical damage, +2 to hit with it, +1 to Piloting rolls. */
export const industrialTSM = (sys) => { const own = Object.values(sys?.critSlots ?? {}).flatMap(l => Object.values(l ?? {})).filter(s => /industrial\s*(triple|tsm)/i.test(s?.name ?? '')); return own.length > 0 && !own.some(s => s.hit); };
/** Can it go under water altogether? An IndustrialMech needs environmental sealing and an engine that burns no air. */
export function canSubmerge(actor) {
  if (!isIndustrial(actor)) return true;
  const sealed = Object.values(actor.system.critSlots ?? {}).flatMap(l => Object.values(l ?? {})).some(s => /environmental\s*sealing/i.test(s?.name ?? ''));
  return sealed && !/\bice\b|internal combustion/i.test(actor.system.engineType ?? '');
}

/** What is special about a 'Mech's build, for its equipment line: [{ label, title }]. */
export function buildNotes(actor) {
  if (actor?.type !== 'mech') return [];
  const kind = structureKind(actor.system), out = [];
  if (kind === 'composite') out.push({ label: 'Composite structure', title: 'each point of damage inside takes 2 off it' });
  if (kind === 'reinforced') out.push({ label: 'Reinforced structure', title: 'takes 2 damage a point; criticals at −1' });
  if (kind === 'industrial') out.push({ label: 'IndustrialMech', title: 'criticals at +2; one sensor hit blinds it; no heat from moving; a critical check in the End Phase after a fall or a physical attack' });
  if (cockpitMod(actor.system)) out.push({ label: 'No advanced fire control', title: `+${cockpitMod(actor.system)} to hit with weapons` });
  if (industrialTSM(actor.system)) out.push({ label: 'Industrial TSM', title: 'double physical damage, +2 to hit with it, +1 to Piloting rolls' });
  const spikes = Object.entries(actor.system.critSlots ?? {}).filter(([l, s]) => spikesIn(s).length && !locationGone(actor, l)).map(([l]) => l.toUpperCase());
  if (spikes.length) out.push({ label: `Spikes (${spikes.join(', ')})`, title: 'physical attacks there do 4 less, and fists, feet and charges are hurt for 2' });
  return out;
}
