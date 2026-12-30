/**
 * Smoke laid on purpose (BattleTech core rulebook pp. 124, 156, 190; missile
 * smoke as MegaMek SRM/LRMSmokeWarheadHandler): regions of heavy or light smoke
 * that thin out by themselves. Heavy smoke turns light in the End Phase of the
 * turn after it was laid and is gone in the one after that.
 * - A missile launcher's smoke fills the hex it hits: heavy from a launcher
 *   that would do more than 5 damage, else light. A miss lands a hex away.
 * - Artillery smoke is heavy and covers the hexes its blast would.
 * - Mines in a hex can be swept by missiles worth 15 damage or more (5+).
 */
import { TERRAIN_BEHAVIOR, TERRAIN_TYPES } from "./tw-terrain.mjs";
import { actorToken, fireWeapons, unitWeapons } from "./tw-combat.mjs";
import { isMissileAttack, munitionKeys, munitionShots } from "./tw-weapons.mjs";
import { groundTarget } from "./tw-fire.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { onMap } from "./tw-displace.mjs";
import { registerRelayHandler, relayRequest } from "./gm-relay.mjs";

const num = (v) => Number(v) || 0;
const kindOf = (heavy) => heavy ? 'heavySmoke' : 'lightSmoke';
const dress = (heavy) => ({ name: TERRAIN_TYPES[kindOf(heavy)].label, color: TERRAIN_TYPES[kindOf(heavy)].color });

async function createSmoke(scene, { x, y, heavy, radius, round }) {
  await scene.createEmbeddedDocuments("Region", [{ ...dress(heavy), visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2, flags: { 'mech-foundry': { smoke: { heavy, round } } },
    shapes: [{ type: "circle", x: Math.round(x), y: Math.round(y), radius: Math.round((radius + 0.5) * sceneHexPixels(scene)), hole: false }],
    behaviors: [{ type: TERRAIN_BEHAVIOR, name: dress(heavy).name, system: { terrain: kindOf(heavy) } }] }]);
  return true;
}

/** Lay smoke around a point (`radius`: hexes around the one hit). Returns whether it is on the map. */
export async function laySmoke(scene, p, { heavy = true, radius = 0 } = {}) {
  if (!scene || !onMap(p, scene)) return false;
  const data = { x: p.x, y: p.y, heavy, radius, round: game.combat?.round ?? null };
  try { return game.user.isGM ? await createSmoke(scene, data) : await relayRequest('smoke', { sceneId: scene.id, ...data }); }
  catch (e) { console.warn("mech-foundry | could not lay smoke", e); return false; }
}
registerRelayHandler('smoke', async ({ sceneId, x, y, heavy, radius, round } = {}) => {
  const scene = game.scenes?.get(sceneId);
  if (!scene || !Number.isFinite(x) || !Number.isFinite(y) || !onMap({ x, y }, scene) || !(Number.isInteger(radius) && radius >= 0 && radius <= 3)) throw new Error("Not a place for smoke");
  return createSmoke(scene, { x, y, heavy: !!heavy, radius, round: Number(round) || null });
});

/** End Phase: smoke laid before this turn gets thinner or blows away (GM's client). Light smoke goes first. */
export async function thinSmoke(combat, scene = combat?.scene ?? globalThis.canvas?.scene) {
  if (!game.user.isGM || !scene || !combat) return;
  const gone = [], thin = [];
  for (const r of scene.regions ?? []) {
    const s = r.flags?.['mech-foundry']?.smoke;
    if (!s || num(s.round) === num(combat.round)) continue; // laid this turn
    const age = num(combat.round) - num(s.round);
    if (!s.heavy || age >= 2 || age < 0) gone.push(r.id);
    else thin.push(r);
  }
  if (gone.length) await scene.deleteEmbeddedDocuments("Region", gone);
  for (const r of thin) {
    await r.update({ ...dress(false), 'flags.mech-foundry.smoke': { heavy: false, round: combat.round } });
    for (const b of r.behaviors ?? []) if (b.type === TERRAIN_BEHAVIOR) await b.update({ 'system.terrain': 'lightSmoke' });
  }
  return { gone: gone.length, thin: thin.length };
}

/** Smoke missiles fired at a hex (tw-combat.mjs). Returns the line for the card. */
export async function missileSmoke(target, worth, { hit }, rolls) {
  const { scene, p } = target.ground, heavy = worth > 5;
  let at = p, off = '';
  if (!hit) {
    const { scatter } = await import("./tw-artillery.mjs"), s = await scatter(scene, p, 1, rolls);
    if (!s.onMap) return 'The smoke drifts off the map.';
    at = s.p; off = ' one hex off';
  }
  const laid = await laySmoke(scene, at, { heavy });
  return `${heavy ? 'Heavy' : 'Light'} smoke fills the hex${off ? ` —${off}` : ''}${laid ? '' : ' (draw a smoke region there: no GM online)'}.`;
}

/** What a launcher's full salvo is worth. */
export const salvo = (w) => num(w?.clusterSize) * num(w?.damage);
const smokers = (actor) => unitWeapons(actor).filter(w => munitionKeys(w).includes('smoke') && num(munitionShots(w, 'smoke')) > 0 && isMissileAttack(w));
const sweepers = (actor) => unitWeapons(actor).filter(w => isMissileAttack(w) && salvo(w) >= 15);
/** What this unit's launchers can do to a hex: { smoke, sweep }. */
export const hexShots = (actor) => ({ smoke: smokers(actor).length > 0, sweep: sweepers(actor).length > 0 });

/** Pick a hex and fire missiles at it: `what` is 'smoke' (fill it) or 'sweep' (clear its mines). */
export async function fireAtHex(actor, what) {
  const { token, ambiguous } = actorToken(actor), smoke = what === 'smoke';
  if (ambiguous || !token) { ui.notifications.warn(ambiguous ? `${actor.name} has several tokens on this scene: select the one that is firing.` : `${actor.name} needs a token on this scene.`); return null; }
  const list = smoke ? smokers(actor) : sweepers(actor);
  if (!list.length) { ui.notifications.warn(smoke ? `${actor.name} has no smoke missiles left.` : `${actor.name} has no launcher worth 15 damage or more.`); return null; }
  const { AOEHelper } = await import("./aoe-helper.mjs"), scene = token.document?.parent ?? canvas.scene;
  const at = await AOEHelper._placeRegionInteractive({ name: smoke ? 'Smoke' : 'Clear mines', color: smoke ? '#9e9e9e' : '#c0392b', shape: { type: 'circle', x: 0, y: 0, radius: sceneHexPixels(scene) / 2 },
    hint: `Place the hex to ${smoke ? 'fill with smoke' : 'clear of mines'}: click to confirm, right-click or Escape to cancel.` });
  return at ? fireWeapons(actor, list.length === 1 ? [list[0].id] : [], { target: groundTarget(scene, { x: at.x, y: at.y }, smoke ? 'the ground (smoke)' : 'the ground (clear mines)', { [what]: true }) }) : null;
}
