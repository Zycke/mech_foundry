/**
 * Has a unit anything left to do in this phase? For the prompt to end its turn and the command bar's End turn button.
 */
import { attachment, isInfantry, manipulatorCount } from "./tw-infantry.mjs";
import { unitWeapons, weaponBlock, firedThisTurn, measureHexes, actorToken } from "./tw-combat.mjs";
import { movedThisTurn } from "./tw-movement.mjs";
import { movementLimit } from "./tw-phase.mjs";
import { physicalThisTurn } from "./tw-physical.mjs";
import { isArtillery } from "./tw-weapons.mjs";
import { isShip, bayBlock, landed } from "./tw-ship.mjs";
import { antiMechThisTurn, swarmDamageBlock } from "./tw-antimech.mjs";
import { opposed } from "./tw-ecm.mjs";
import { flies } from "./tw-aero.mjs";

const num = (v) => Number(v) || 0;

/** Hexes to the nearest enemy on the map, or Infinity. */
function nearest(actor) {
  const { token } = actorToken(actor), all = globalThis.canvas?.tokens?.placeables ?? [];
  if (!token?.center) return 0; // (not known: it may have somebody in reach)
  return all.filter(t => t !== token && t.actor && t.center && !t.document?.hidden && opposed(t, token)).reduce((m, t) => Math.min(m, num(measureHexes(token, t))), Infinity);
}

/** Why there is nothing left for it in this phase, or '' while there is something. Null in phases, or for units, this can't be said of. */
export function nothingLeft(actor, phase = game.combat?.phaseName) {
  if (!actor) return null;
  const up = flies(actor) && !landed(actor), at = attachment(actor)?.mode;
  if (phase === 'Movement') {
    if (up) return null; // (its flying passes the turn on by itself)
    if (at) return `it moves with ${at === 'swarm' ? 'the unit it is swarming' : 'its carrier'}`;
    const mv = movedThisTurn(actor), lim = movementLimit(actor, mv.mode === 'jumped' ? 'jumped' : '');
    if (!lim) return null;
    const most = mv.modeSet && mv.mode === 'walked' ? num(lim.walk) : num(lim.limit);
    if (!most && !num(lim.jump)) return 'it can\'t move';
    return num(mv.mp) > 0 && num(mv.mp) >= most ? 'no MP left' : '';
  }
  if (phase === 'Weapon Attack') {
    if (isShip(actor)) { const bays = actor.system.weapons ?? []; return bays.some(b => !bayBlock(actor, b)) ? '' : 'no weapon bay left to fire'; }
    if (at === 'swarm') return swarmDamageBlock(actor) ? 'it has made its attack' : '';
    if (antiMechThisTurn(actor)) return 'it has made its attack';
    const ready = unitWeapons(actor).filter(w => !weaponBlock(actor, w) || (isArtillery(w) && !w.destroyed && firedThisTurn(actor)[w.id] === undefined));
    return ready.length ? '' : Object.keys(firedThisTurn(actor)).length ? 'every weapon has fired' : 'no weapon it can fire';
  }
  if (phase === 'Physical Attack') {
    const claws = actor.type === 'battle_armor' && manipulatorCount(actor, 'vibroClaw') > 0;
    if (up || (!claws && !['mech', 'protomech', 'ground_vehicle'].includes(actor.type))) return 'it makes no physical attacks';
    const made = physicalThisTurn(actor);
    // (one punch leaves the other arm)
    if (made.length && !(made.length === 1 && /^punch/.test(made[0]))) return 'it has made its attack';
    return made.length || nearest(actor) <= 2 || isInfantry(actor) ? '' : 'nobody is within reach';
  }
  return null;
}
