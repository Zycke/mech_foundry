/**
 * Token status icons for combat units, mirrored from their data so the map
 * shows what the sheets know: prone, shut down, warrior unconscious, immobile,
 * out of control, stealth armor on, and a pending Piloting Skill Roll. Uses Foundry's status
 * effects (actor.toggleStatusEffect); the client that made the change syncs.
 *
 * "Inside a Building" follows the token instead: on whenever a ground unit's
 * token stands inside a building terrain region below its roof (the rule the
 * combat code uses — tw-buildings buildingAround). It is re-checked when the
 * token moves or changes elevation, and for every token on the scene when a
 * terrain region is drawn, moved, changed (e.g. collapsed to rubble) or deleted.
 */
import { onUnitUpdate } from "./unit-updates.mjs";
import { pilotUnconscious } from "./tw-movement.mjs";
import { pendingPSR } from "./tw-psr.mjs";
import { crewStunnedNow } from "./tw-combat.mjs";
import { liveTroopers } from "./tw-infantry.mjs";
import { isProto, protoDestroyed } from "./tw-proto.mjs";
import { buildingAround } from "./tw-buildings.mjs";
import { TERRAIN_BEHAVIOR } from "./tw-terrain.mjs";
import { stealthActive } from "./tw-armor.mjs";

export const UNIT_TYPES = new Set(['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech', 'battle_armor', 'infantry', 'naval_ship']);

/** Status effects added to CONFIG.statusEffects. */
export const UNIT_STATUSES = [
  { id: 'mfProne', name: 'Prone', img: 'icons/svg/falling.svg' },
  { id: 'mfShutdown', name: 'Shut Down', img: 'icons/svg/downgrade.svg' },
  { id: 'mfPilotOut', name: 'Warrior Unconscious', img: 'icons/svg/unconscious.svg' },
  { id: 'mfImmobile', name: 'Immobile', img: 'icons/svg/net.svg' },
  { id: 'mfOutOfControl', name: 'Out of Control', img: 'icons/svg/daze.svg' },
  { id: 'mfPSR', name: 'Piloting / Control Roll Pending', img: 'icons/svg/hazard.svg' },
  { id: 'mfStunned', name: 'Crew Stunned', img: 'icons/svg/paralysis.svg' },
  { id: 'mfStealth', name: 'Stealth Armor On', img: 'icons/svg/invisible.svg' },
  { id: 'mfStuck', name: 'Bogged Down', img: 'icons/svg/trap.svg' },
  { id: 'mfHullDown', name: 'Hull Down', img: 'icons/svg/shield.svg' },
  { id: 'mfInBuilding', name: 'Inside a Building', img: 'icons/svg/house.svg' }
];

/** Units that can be inside a building (ground units; aerospace units can't). */
const BUILDING_UNITS = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry']);

const n = (v) => Number(v) || 0;
const gone = (loc) => !!loc && n(loc.max) > 0 && n(loc.value) <= 0;

/**
 * Is the unit destroyed (TW "Destroying a Unit")? 'Mech: head or center torso
 * destroyed, three engine hits, cockpit destroyed, or its (sheet-only) warrior
 * killed. ProtoMech: see protoDestroyed. Vehicle: internal structure gone. Aerospace: Structural Integrity 0.
 * Battle armor / conventional infantry: every trooper gone.
 */
export function unitDestroyed(actor) {
  const sys = actor?.system || {};
  if (actor?.type === 'mech') {
    const st = sys.structure || {};
    if (gone(st.ct) || gone(st.head)) return true;
    if (n(sys.systemHits?.engine) >= 3) return true;
    if ((sys.critSlots?.head || []).some(x => x?.type === 'cockpit' && x.hit)) return true;
    return !sys.pilot?.actorId && n(sys.pilot?.hits) >= 6;
  }
  if (isProto(actor)) return protoDestroyed(sys);
  if (actor?.type === 'ground_vehicle') return gone(sys.structure) || !!sys.conditions?.crewKilled;
  if (['aerospace_fighter', 'small_craft', 'naval_ship'].includes(actor?.type)) return gone(sys.structuralIntegrity);
  if (actor?.type === 'battle_armor' || actor?.type === 'infantry') return liveTroopers(actor) <= 0;
  return false;
}

/** Which unit statuses should be on for an actor right now. */
export function desiredStatuses(actor) {
  const c = actor?.system?.conditions || {};
  return {
    mfProne: actor.type === 'mech' && !!c.prone,
    mfShutdown: !!c.shutdown,
    mfPilotOut: ['mech', 'protomech', 'aerospace_fighter', 'small_craft'].includes(actor.type) && pilotUnconscious(actor),
    mfImmobile: actor.type === 'ground_vehicle' && !!c.immobile,
    mfOutOfControl: !!c.outOfControl,
    mfPSR: !!pendingPSR(actor),
    mfStunned: actor.type === 'ground_vehicle' && !!c.stunned && crewStunnedNow(actor),
    mfStealth: stealthActive(actor),
    mfStuck: !!actor.flags?.['mech-foundry']?.stuck?.why,
    mfHullDown: ['mech', 'ground_vehicle'].includes(actor.type) && !!c.hullDown,
    dead: unitDestroyed(actor) // Foundry's core defeated status (skull overlay)
  };
}

// One sync at a time per unit: two overlapping ones would both find a status missing and add it twice.
const syncs = new Map();
function inTurn(actor, fn) {
  const next = (syncs.get(actor.uuid) ?? Promise.resolve()).catch(() => {}).then(fn);
  syncs.set(actor.uuid, next);
  return next;
}

/** Toggle the unit's status effects to match its data. */
export async function syncUnitStatuses(actor) {
  if (actor) await inTurn(actor, () => syncStatuses(actor));
}

/** The unit as it is now: a hook can hand over a token's actor from before the change it reports. */
const latest = (actor) => (actor.isToken ? actor.token?.actor : game.actors?.get?.(actor.id)) ?? actor;

async function syncStatuses(old) {
  const actor = latest(old);
  if (!UNIT_TYPES.has(actor.type) || !(actor.isOwner || game.user.isGM)) return;
  if (typeof actor.toggleStatusEffect !== 'function') return;
  for (const [id, want] of Object.entries(desiredStatuses(actor))) await setStatus(actor, id, want);
}

/**
 * Turn one status on or off. What counts is the icons there are, not the set of
 * statuses Foundry works out from them: one left over is removed by itself, and
 * one there twice is cut to one.
 */
async function setStatus(actor, id, want) {
  const icons = [...(actor.effects ?? [])].filter(e => e.statuses?.has?.(id)), has = icons.length > 0 || !!actor.statuses?.has(id);
  if (want && !has) {
    if (id === 'dead' && !(CONFIG.statusEffects || []).some(e => e.id === 'dead')) return;
    await actor.toggleStatusEffect(id, id === 'dead' ? { active: true, overlay: true } : { active: true });
  } else if (!want && has && !icons.length) await actor.toggleStatusEffect(id, { active: false });
  else if (icons.length > (want ? 1 : 0)) await actor.deleteEmbeddedDocuments("ActiveEffect", icons.slice(want ? 1 : 0).map(e => e.id));
}

const SETTLE = 60; // ms
const due = new Map();
/** Sync a unit once the change just reported, and any others with it, have settled. */
function syncSoon(actor, wait = SETTLE) {
  clearTimeout(due.get(actor.uuid));
  due.set(actor.uuid, setTimeout(() => { due.delete(actor.uuid); syncUnitStatuses(actor).catch(err => console.warn("mech-foundry | status icons", err)); }, wait));
}

/**
 * Set a token's "Inside a Building" status from where it stands.
 * @param {TokenDocument} doc
 * @returns {Promise<boolean|null>} whether it's inside (null when not checked)
 */
export async function syncBuildingStatus(doc) {
  const actor = doc?.actor;
  if (!actor || !BUILDING_UNITS.has(actor.type) || !(actor.isOwner || game.user.isGM)) return null;
  if (typeof actor.toggleStatusEffect !== 'function') return null;
  return inTurn(actor, async () => {
    const want = !!buildingAround(actor, doc);
    await setStatus(actor, 'mfInBuilding', want);
    return want;
  });
}

/** Re-check every unit token on a scene (the active GM, after a terrain region changes). */
export async function syncSceneBuildingStatuses(scene) {
  if (!scene || !isActiveGM()) return;
  for (const doc of scene.tokens ?? []) await syncBuildingStatus(doc);
}

function isActiveGM() {
  const gm = game.users?.activeGM;
  return !!game.user?.isGM && (!gm || gm.id === game.user.id);
}

/** A vehicle crew's stun starts and ends with the rounds and with its combat, not with a change to the unit: re-check (the active GM). */
async function syncStuns(combat) {
  if (!isActiveGM()) return;
  const units = new Set([...(combat?.combatants ?? [])].map(c => c.actor).concat([...(game.actors ?? [])]));
  for (const a of units) if (a?.type === 'ground_vehicle' && (a.system?.conditions?.stunned || a.statuses?.has('mfStunned'))) await syncUnitStatuses(a);
}

const regionScene = (region) => region?.parent ?? null;
const hasTerrain = (region) => (region?.behaviors ?? []).some(b => b.type === TERRAIN_BEHAVIOR);

/** Register the statuses (init) and the sync hooks. */
export function registerUnitStatuses() {
  Hooks.once("init", () => {
    const have = new Set((CONFIG.statusEffects || []).map(s => s.id));
    for (const s of UNIT_STATUSES) if (!have.has(s.id)) CONFIG.statusEffects.push({ ...s });
  });
  // Inside a building: follow the token …
  Hooks.on("updateToken", (doc, changes, options, userId) => {
    if (userId !== game.user.id || !('x' in changes || 'y' in changes || 'elevation' in changes)) return;
    return syncBuildingStatus(doc);
  });
  Hooks.on("createToken", (doc, options, userId) => userId === game.user.id ? syncBuildingStatus(doc) : undefined);
  // … and the terrain: re-check the scene when a building region changes.
  const behaviorChanged = (behavior) => behavior?.type === TERRAIN_BEHAVIOR ? syncSceneBuildingStatuses(regionScene(behavior.parent)) : undefined;
  Hooks.on("createRegionBehavior", behaviorChanged);
  Hooks.on("updateRegionBehavior", behaviorChanged);
  Hooks.on("deleteRegionBehavior", behaviorChanged);
  Hooks.on("updateRegion", (region, changes) => hasTerrain(region) && ('shapes' in changes || 'elevation' in changes) ? syncSceneBuildingStatuses(regionScene(region)) : undefined);
  Hooks.on("deleteRegion", (region) => hasTerrain(region) ? syncSceneBuildingStatuses(regionScene(region)) : undefined);
  Hooks.on("canvasReady", (canvas) => syncSceneBuildingStatuses(canvas?.scene));
  Hooks.on("updateCombat", (combat, changes) => 'round' in changes || 'active' in changes ? syncStuns(combat) : undefined);
  Hooks.on("deleteCombat", (combat) => syncStuns(combat));
  // Every phase, the active GM puts right whatever icon was missed.
  Hooks.on("updateCombat", (combat, changes) => {
    if (!isActiveGM() || !('round' in changes || foundry.utils.hasProperty(changes, 'flags.mech-foundry.phase'))) return;
    for (const c of combat.combatants ?? []) if (UNIT_TYPES.has(c.actor?.type)) syncSoon(c.actor, 400);
  });
  // The encounter tracker shows these icons too.
  let redraw = null;
  const tracker = (effect) => {
    if (!game.combat || !UNIT_TYPES.has(effect?.parent?.type) || !UNIT_STATUSES.some(x => effect.statuses?.has?.(x.id))) return;
    clearTimeout(redraw);
    redraw = setTimeout(() => ui.combat?.render?.(), 100);
  };
  Hooks.on("createActiveEffect", tracker);
  Hooks.on("deleteActiveEffect", tracker);
  onUnitUpdate((actor, changes, options, userId) => {
    if (userId !== game.user.id) return;
    if (UNIT_TYPES.has(actor.type)) { syncSoon(actor); return; }
    // A linked pilot / crew character changed (e.g. knocked unconscious).
    if (!foundry.utils.hasProperty(changes, 'system.unconscious')) return;
    for (const unit of game.actors ?? []) {
      const crew = unit.system?.pilot || unit.system?.crew;
      if (UNIT_TYPES.has(unit.type) && crew?.actorId === actor.id) syncUnitStatuses(unit);
    }
  });
}
