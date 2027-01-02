/**
 * A unit that is destroyed blows up, for everybody who sees it: on the battle map, and on the air and space map (the pictures: helpers/tw-animate.mjs planBoom, apps/air-fx.mjs).
 *
 * - Every client watches for itself, and plays it on its own screen: whoever destroyed the unit, and however (shots, a fall, heat, a blast, the sheet).
 * - Damage is written down before the shots are drawn. So it waits for the card of the attack, which comes when they have landed, or a few seconds where there is none; a craft stays on the air map as long.
 * - Destroyed is what breaks the machine, or kills every trooper. A unit whose warrior or crew is dead is out of the fight, but doesn't explode.
 */
import { boomOnScene } from "../helpers/tw-animate.mjs";
import { airState } from "../helpers/tw-air.mjs";
import { UNIT_TYPES, unitDestroyed } from "../helpers/tw-status.mjs";
import { onUnitUpdate } from "../helpers/unit-updates.mjs";
import { boomOnAir, spotOnAir } from "./air-fx.mjs";
import { AirMap } from "./air-map.mjs";

/** How long it waits for a card, in ms. */
export const patience = { wait: 5000, after: 60 };
/** Is the unit itself destroyed, and not only those in it? */
export function blownUp(actor) {
  if (!UNIT_TYPES.has(actor?.type) || !unitDestroyed(actor)) return false;
  const s = actor.system, gone = (x) => Number(x?.max) > 0 && !(Number(x?.value) > 0);
  if (actor.type === "mech") return gone(s.structure?.ct) || gone(s.structure?.head) || Number(s.systemHits?.engine) >= 3;
  return actor.type !== "ground_vehicle" || gone(s.structure);
}

/** What is known of each unit, by uuid, and those about to go: { actor, spot (on the air map), timer }. */
const known = new Map(), going = new Map();
/** Is it destroyed, but still to be seen on the air map? */
export const stillSeen = (uuid) => going.has(uuid);

const note = (actor) => { if (actor && UNIT_TYPES.has(actor.type)) known.set(actor.uuid, blownUp(actor)); };
/** Take note of every unit as it is. */
export function takeStock() { for (const a of [...(game.actors ?? []), ...[...(globalThis.canvas?.tokens?.placeables ?? [])].map(t => t.actor), ...[...(game.combat?.combatants ?? [])].map(c => c.actor)]) if (a && !known.has(a.uuid)) note(a); }

/** After a change to a unit. */
export function watch(old) {
  const actor = (old?.isToken ? old.token?.actor : game.actors?.get?.(old?.id)) ?? old;
  if (!actor || !UNIT_TYPES.has(actor.type)) return;
  const was = known.get(actor.uuid), now = blownUp(actor);
  known.set(actor.uuid, now);
  if (!now) { const g = going.get(actor.uuid); if (g) { clearTimeout(g.timer); going.delete(actor.uuid); } return; }
  if (was !== false || going.has(actor.uuid)) return;
  going.set(actor.uuid, { actor, spot: airState(actor) ? spotOnAir(actor.uuid) : null, timer: setTimeout(() => goUp(actor.uuid), patience.wait) });
}
/** There it goes. */
function goUp(uuid) {
  const g = going.get(uuid);
  if (!g) return;
  clearTimeout(g.timer);
  let cover = 0;
  try {
    for (const t of globalThis.canvas?.tokens?.placeables ?? []) if (t.actor?.uuid === uuid && !t.document?.hidden && t.visible !== false) boomOnScene(t, g.actor);
    if (g.spot) cover = boomOnAir(g.spot, g.actor);
  } catch (e) { console.warn("mech-foundry | explosion failed", e); }
  // The craft goes as the fireball covers it.
  setTimeout(() => { going.delete(uuid); if (g.spot && AirMap.instance?.rendered) AirMap.instance.render(); }, cover);
}
/** The card of an attack is there: its shots have landed. */
export function cardIsIn(message) { if (going.size && message?.flags?.["mech-foundry"]) for (const [uuid, g] of going) { clearTimeout(g.timer); g.timer = setTimeout(() => goUp(uuid), patience.after); } }

/** When the world is ready. */
export function registerWrecks() {
  takeStock();
  for (const name of ["canvasReady", "createActor", "createToken", "createCombatant", "updateCombat"]) Hooks.on(name, takeStock);
  Hooks.on("createChatMessage", cardIsIn);
  onUnitUpdate(watch);
}
