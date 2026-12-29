/**
 * Hear every change to a combat unit: `fn(actor, changes, options, userId)`.
 * An unlinked token keeps its changes in its own ActorDelta, so both kinds of
 * update are listened to; `fn` may be called twice for one change.
 */
export function onUnitUpdate(fn) {
  Hooks.on("updateActor", fn);
  Hooks.on("updateActorDelta", (delta, changes, options, userId) => {
    const actor = delta?.syntheticActor ?? delta?.parent?.actor;
    return actor ? fn(actor, changes, options, userId) : undefined;
  });
}
