/**
 * Units on their way down from a carrier in the air, while they can still be shot at (Strategic Operations p. 20).
 *
 * - They fall three altitudes a turn (tw-turn.mjs fallingOf). Each has a see-through token over the place it is headed for (token flag `falling`: the drop's id; that
 *   the enemy sees the place is a house rule), made and removed on the GM's client. It can't be moved.
 * - Fire at them, and theirs: 2 hexes more for every altitude, no terrain and no arcs (tw-air-runs.mjs skyShot). Falling is a jump: 1 harder to hit, and their own shots
 *   3 harder, and 2 more. Hits come in groups of five on any side (tw-combat.mjs).
 */
import { fallingOf } from "./tw-turn.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";

const num = (v) => Number(v) || 0;
const ghosts = (scene) => [...(scene?.tokens ?? [])].filter(t => t.flags?.['mech-foundry']?.falling);
export const fallingToken = (scene, id) => ghosts(scene).find(t => t.flags['mech-foundry'].falling === id) ?? null;
/** Take a falling unit's token off (it lands, or is lost). */
export async function dropGhost(scene, id) { const t = fallingToken(scene, id); if (t) await t.delete?.(); }

let busy = Promise.resolve();
/** Tokens for those who are falling, and for nobody else (GM). One change after the other. */
export function syncFalling(combat = globalThis.game?.combat) {
  busy = busy.then(() => sync(combat)).catch(e => console.warn("mech-foundry | the tokens of falling units", e));
  return busy;
}
async function sync(combat) {
  const list = Array.isArray(combat?.flags?.['mech-foundry']?.drops) ? combat.flags['mech-foundry'].drops : [], live = new Map(list.map(d => [d.id, d]));
  for (const scene of globalThis.game.scenes ?? []) {
    const old = ghosts(scene).filter(t => !live.has(t.flags['mech-foundry'].falling)).map(t => t.id);
    if (old.length) await scene.deleteEmbeddedDocuments('Token', old);
  }
  for (const d of list) {
    const scene = globalThis.game.scenes?.get(d.scene), actor = globalThis.fromUuidSync?.(d.uuid);
    if (!scene || !actor || !fallingOf(actor, combat) || fallingToken(scene, d.id)) continue;
    const size = num(scene.grid?.size) || 100, proto = actor.prototypeToken?.toObject?.() ?? {}, width = num(proto.width) || 1, height = num(proto.height) || 1, near = [...(combat.combatants ?? [])].map(c => c.token).find(t => t?.parent === scene);
    await scene.createEmbeddedDocuments('Token', [{
      ...proto, x: Math.round(d.x - width * size / 2), y: Math.round(d.y - height * size / 2), width, height, name: d.name, actorId: actor.id, actorLink: true, hidden: false, alpha: 0.55, locked: true, disposition: num(d.side) < 0 ? -1 : 1, displayName: 30,
      ...(near?.level !== undefined ? { level: near.level } : {}), flags: { ...proto.flags, 'mech-foundry': { ...proto.flags?.['mech-foundry'], falling: d.id } }
    }], { mfSystem: true });
  }
}

/** What is written over them: [{ x, y, text, foe }]. */
export function fallingSigns(scene = globalThis.canvas?.scene) {
  const size = num(scene?.grid?.size) || 100, px = sceneHexPixels(scene);
  return ghosts(scene).filter(t => !t.hidden || globalThis.game.user.isGM).map(t => ({ t, f: fallingOf(t.actor) })).filter(x => x.f)
    .map(({ t, f }) => ({ x: t.x + num(t.width || 1) * size / 2, y: t.y - px * 0.15, foe: num(t.disposition) < 0, text: `${t.name}: falling, altitude ${f.altitude} (+${2 * f.altitude} hexes)` }));
}

export function registerFalling() {
  const mine = () => !!globalThis.game.users?.activeGM?.isSelf;
  Hooks.on("updateCombat", (combat, changed) => { if (mine() && foundry.utils.hasProperty(changed, 'flags.mech-foundry.drops')) syncFalling(combat); });
  Hooks.on("deleteCombat", () => { if (mine()) syncFalling(null); });
}
