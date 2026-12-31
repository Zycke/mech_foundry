/**
 * Infantry on another unit (riding battle armor, swarmers): their tokens go
 * wherever the carrier's token goes, keeping their place on it, and what
 * happens to them when it is destroyed somewhere they can't survive.
 */
import { attachedInfantry } from "./tw-infantry.mjs";
import { writeToken } from "./gm-relay.mjs";
import { hexAt, hexCost, infantryRide, motiveOf, terrainRegions, tokenCenter } from "./tw-terrain.mjs";

const num = (v) => Number(v) || 0;

/** The tokens of the infantry on a unit, on this scene. */
export function passengerTokens(carrier, scene) {
  const on = [...attachedInfantry(carrier, 'ride'), ...attachedInfantry(carrier, 'swarm'), ...attachedInfantry(carrier, 'inside')].map(a => a.uuid);
  return [...(scene?.tokens ?? [])].filter(d => d.actor && on.includes(d.actor.uuid));
}

/** One client does it: the GM's, or the mover's when no GM is on. */
function mine(user) {
  const gm = game.users?.activeGM;
  return gm ? gm.id === game.user.id : (user?.id ?? user) === game.user.id;
}

/** Move everyone on the carrier by the same distance. */
export async function carryAlong(doc, from, to = { x: doc._source?.x ?? doc.x, y: doc._source?.y ?? doc.y }) {
  const dx = num(to.x) - num(from?.x), dy = num(to.y) - num(from?.y);
  if (!from || (!dx && !dy)) return 0;
  const list = passengerTokens(doc.actor, doc.parent);
  for (const p of list) await writeToken(p, { x: p.x + dx, y: p.y + dy });
  return list.length;
}

export function registerCarriedTokens() {
  Hooks.on("moveToken", (doc, movement, _options, user) => {
    if (!mine(user) || !['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech'].includes(doc.actor?.type)) return;
    return carryAlong(doc, movement?.origin);
  });
}

/** Why this unit can't survive where its carrier was destroyed, or ''. */
export function strandedIn(carrier, unit) {
  const doc = carrier?.getActiveTokens?.()[0]?.document;
  if (!doc) return '';
  const hex = hexAt(tokenCenter(doc), terrainRegions(doc.parent)), motive = num(unit.system?.movement?.umu) > 0 ? 'umu' : motiveOf(unit);
  return hexCost(motive, hex, infantryRide(unit)).prohibited;
}
