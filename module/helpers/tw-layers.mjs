/**
 * The two maps of an air battle: space (hexes of 18 km) and the air around the battle map (500 m). A battle has the air (`air.space` off), space, or both: space over a planet
 * (`air.planet`), with those down in the air marked `low` (a craft in its flag `air`, a squadron in `air.wings`).
 *
 * In a quick battle the two are fought side by side, each for itself: a round is a turn of 10 seconds in the air (and on the ground), and space, whose turns are a minute, has one
 * in every sixth (`spaceTurn`; `air.clock` counts the rounds). With nobody in the air every round is a turn in space. A craft or squadron that changes maps is on its way for a round (`goes`: 'air' or
 * 'space'): it neither attacks nor is attacked, and is there when the round is over (house rule; hex by hex it is the flight through the atmosphere of tw-planet.mjs).
 */
import { CEILING, airBattle, airState, airUnits, fieldEdge } from "./tw-air.mjs";
import { conventional } from "./tw-aero.mjs";
import { isDropShip, isShip } from "./tw-ship.mjs";
import { writeDoc } from "./gm-relay.mjs";

/** Rounds of 10 seconds in a turn in space. */
export const SPACE_TURN = 6;
/** Is the round after so many a turn in space too? */
export const spaceTurn = (done) => (Number(done) || 0) % SPACE_TURN === 0;
/** Rounds until the next one (0: the round that comes now). */
export const toSpaceTurn = (done) => (SPACE_TURN - (Number(done) || 0) % SPACE_TURN) % SPACE_TURN;

/** How far below the middle of the space map a planet's atmosphere begins, when one is added. */
export const PLANET = 15;
/** Can the battle be seen on both maps? */
export const bothMaps = (combat = globalThis.game?.combat) => { const b = airBattle(combat); return b.space && (b.planet !== null || airUnits(combat).some(u => u.state?.low) || Object.values(combat.flags['mech-foundry'].air.wings ?? {}).some(w => w?.uuid && w.low)); };

/** Why a craft (or a squadron of this type) can't go to that map, or ''. */
export function layerWhy(actor, deep) {
  if (deep && conventional(actor)) return 'A conventional fighter can\'t fly in space.';
  return !deep && isShip(actor) && !isDropShip(actor) ? 'Of ships only DropShips can fly in the air.' : '';
}
/** What moving a craft to the other map writes: its place at its side's edge there. */
export function toLayer(actor, deep, side = 1, index = 0) {
  const s = airState(actor), at = fieldEdge(deep, side, index), alt = Number(actor.system.flight?.altitude) || 0;
  return { 'flags.mech-foundry.air': { ...s, ...at, low: !deep, goes: '', trail: [], run: false, over: false, site: null, line: null, ...(isShip(actor) ? {} : { job: 'intercept' }), target: '' }, 'system.flight.inAtmosphere': !deep, 'system.flight.altitude': deep ? 0 : isShip(actor) ? CEILING : alt || 5 };
}
/** Add the other map to a battle that has one (GM): everybody stays where they are, or goes there (`all`). Returns false if somebody can't. */
export async function addLayer(deep, { all = false, combat = game.combat } = {}) {
  if (!game.user.isGM) return false;
  const air = combat.flags['mech-foundry'].air, up = airUnits(combat).filter(u => u.state && !u.missile), flocks = Object.entries(air.wings ?? {}).filter(([, w]) => w?.uuid), typeOf = (w) => globalThis.fromUuidSync?.(w.uuid);
  if (all) {
    const stuck = [...up.map(u => u.actor), ...flocks.map(([, w]) => typeOf(w)).filter(Boolean)].filter(a => layerWhy(a, deep));
    if (stuck.length) { ui.notifications.warn(`${[...new Set(stuck.map(a => a.name))].join(', ')} can't go there: ${layerWhy(stuck[0], deep)}`); return false; }
  }
  const wings = Object.fromEntries(Object.entries(air.wings ?? {}).map(([id, w]) => [id, w ? { ...w, low: all ? false : deep || !!w.low, goes: '', ...(all ? { job: 'intercept', target: '', through: false } : {}) } : w]));
  // (The craft first: nobody is to be seen on the wrong map for a moment.)
  for (const [i, u] of up.entries()) {
    if (all) await writeDoc(u.actor, toLayer(u.actor, deep, u.side, i));
    else if (deep) await writeDoc(u.actor, { 'flags.mech-foundry.air': { ...airState(u.actor), low: true } });
  }
  await combat.update({ 'flags.mech-foundry.air': { ...air, wings, ...(deep ? { space: true, planet: all ? null : PLANET } : all ? { space: false, planet: null } : { planet: air.planet ?? PLANET }) } });
  return true;
}
