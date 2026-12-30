/**
 * Going hull down (Tactical Operations; MegaMek HullDownStep): a 'Mech crouches
 * behind cover for 2 MP (from prone, 1 plus its leg damage), a vehicle needs a
 * fortified position. tw-movement.mjs ends it when the unit moves on.
 */
import { actuatorsInSlots, movedThisTurn, spendMP } from "./tw-movement.mjs";
import { moveBlockReason, movementLimit } from "./tw-phase.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { postCard } from "./tw-falls.mjs";
import { gyroState } from "./tw-psr.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { hexAt, terrainRegions, tokenCenter } from "./tw-terrain.mjs";

const num = (v) => Number(v) || 0;

/** MP to go hull down from where it is; Infinity when its legs won't let it. */
export function hullDownCost(actor) {
  const sys = actor.system;
  if (actor.type !== 'mech' || !sys.conditions?.prone) return 2;
  let mp = 1;
  for (const leg of ['ll', 'rl']) {
    if (num(sys.structure?.[leg]?.max) > 0 && num(sys.structure[leg].value) <= 0) return Infinity;
    const a = actuatorsInSlots(sys.critSlots?.[leg]);
    mp += a.upperLeg + a.lowerLeg + a.foot + (a.hip ? 1 : 0);
  }
  return mp;
}

/** Why the unit can't go hull down now, or null. */
export function hullDownBlock(actor) {
  const c = actor.system?.conditions ?? {}, name = actor.name;
  if (!['mech', 'ground_vehicle'].includes(actor.type)) return "Only 'Mechs and vehicles go hull down.";
  if (c.hullDown) return `${name} is already hull down.`;
  if (c.shutdown || c.immobile) return `${name} can't move.`;
  const stuck = actor.flags?.['mech-foundry']?.stuck?.why;
  if (stuck) return `${name} is bogged down in the ${stuck}.`;
  const why = moveBlockReason({ actor });
  if (why) return why;
  if (actor.type === 'mech') {
    if (gyroState(actor.system).destroyed) return `${name}'s gyro is destroyed: it can't go hull down.`;
    if (hullDownCost(actor) === Infinity) return `${name} can't get up from prone into it with a destroyed leg.`;
  } else {
    if (num(actor.system.tonnage) > 100 || ['vtol', 'naval', 'hydrofoil', 'submarine'].includes(actor.system.movementType)) return `${name} can't use a fortified position.`;
    const doc = actor.getActiveTokens?.()[0]?.document;
    if (doc && !hexAt(tokenCenter(doc), terrainRegions(doc.parent)).fortified) return `A vehicle goes hull down only in a fortified position (a terrain region of that type).`;
  }
  if (!currentTurnKey()) return null;
  const mv = movedThisTurn(actor), cost = hullDownCost(actor), lim = movementLimit(actor, mv.mode);
  if (mv.mode === 'jumped') return `${name} jumped this turn.`;
  if (lim && mv.mp + cost > lim.limit) return `Going hull down costs ${cost} MP: ${name} has ${Math.max(0, lim.limit - mv.mp)} left.`;
  return null;
}

/** Go hull down, or give it up. */
export async function toggleHullDown(actor) {
  const conditions = actor.system?.conditions ?? {}, down = !conditions.hullDown;
  const why = down ? hullDownBlock(actor) : moveBlockReason({ actor });
  if (why) { ui.notifications.warn(why); return false; }
  const cost = down ? hullDownCost(actor) : actor.type === 'mech' ? 2 : 0;
  beginRecording();
  await writeDoc(actor, { 'system.conditions': { ...conditions, hullDown: down, ...(down && actor.type === 'mech' ? { prone: false } : {}) } });
  await spendMP(actor, down ? 'going hull down' : 'getting up', cost);
  const what = !down ? `${actor.name} gives up its hull-down position${cost ? ` (${cost} MP)` : ''}.`
    : actor.type === 'mech' ? `${actor.name} goes hull down (${cost} MP): +2 to hit it while it is behind partial cover; no kicks and no leg weapons. Getting up takes 2 MP.`
      : `${actor.name} goes hull down (${cost} MP): +2 to hit it from the front and sides, where hits strike the turret; its front weapons can't fire.`;
  await postCard(actor, down ? 'Hull Down' : 'Up from Hull Down', { results: [], notes: [what], icon: 'fa-shield-halved' }, []);
  return true;
}
