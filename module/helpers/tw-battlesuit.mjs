/**
 * Battle armor actions: a vibro-claw attack on infantry in the same hex
 * (Physical Attack Phase; MegaMek BAVibroClawAttackAction), micro bombs dropped by
 * suits flying one level up (TW p. 228; MegaMek MicroBombHandler) and dropping
 * detachable weapon packs and body-mounted launchers.
 */
import { actorToken, clusterHits, measureHexes, resolveDamageAgainst } from "./tw-combat.mjs";
import { autoAttackMods, terrainMods } from "./tw-movement.mjs";
import { attachment, burdened, liveTroopers, manipulatorCount, packsOf, resolvePlatoonHit } from "./tw-infantry.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { crewConditionMods, skillMod } from "./tw-skills.mjs";
import { mapAttackTerrain, unitElevation } from "./tw-terrain.mjs";
import { postCard } from "./tw-falls.mjs";
import { blast, scatter } from "./tw-artillery.mjs";
import { collapseBuilding } from "./tw-buildings.mjs";

const diceOf = (r) => r.dice?.[0]?.results?.map(x => x.result) ?? [];

/** Why the unit can't attack this target with its vibro-claws, or null. */
export function vibroBlock(actor, target = null, distance = null) {
  if (!manipulatorCount(actor, 'vibroClaw')) return `${actor?.name ?? 'It'} has no vibro-claws.`;
  if (liveTroopers(actor) <= 0) return `${actor.name} has no troopers left.`;
  if (attachment(actor)) return `${actor.name} is on another unit.`;
  const f = actor.flags?.['mech-foundry'] ?? {}, turn = currentTurnKey();
  if (turn && f.vibro?.key === turn) return `${actor.name} has already used its vibro-claws this turn.`;
  if (turn && f.dismounted?.key === turn) return `${actor.name} came off its carrier this turn and can't attack.`;
  if (turn && f.antiMech?.key === turn) return `${actor.name} made an anti-'Mech attack this turn.`;
  if (!target) return null;
  if (!['infantry', 'battle_armor'].includes(target.type)) return 'Vibro-claws are used against infantry. Against other units they add to leg and swarm attacks.';
  if (attachment(target)) return `${target.name} is on another unit.`;
  return distance > 0 ? 'Vibro-claws reach infantry in the same hex only.' : null;
}

export async function vibroAttack(actor, token = [...(game.user?.targets ?? [])][0] || null) {
  const { token: from, ambiguous } = actorToken(actor), target = token?.actor ?? null;
  if (ambiguous) { ui.notifications.warn(`${actor.name} has several tokens on this scene: select the one that is attacking.`); return null; }
  const why = !target ? 'Target the infantry to attack (same hex).' : vibroBlock(actor, target, from && token ? measureHexes(from, token) : null);
  if (why) { ui.notifications.warn(why); return null; }
  const map = from?.center && token.center ? mapAttackTerrain(actor, target, from.center, token.center, { attackerElevation: unitElevation(actor, from.document), targetElevation: unitElevation(target, token.document) }) : null;
  const mods = [skillMod(actor, 'gunnery'), ...crewConditionMods(actor),
    ...autoAttackMods(actor, null, target).filter(m => ['targetMove', 'immobile'].includes(m.key)),
    ...(map ? terrainMods({ targetWoods: map.targetWoods }) : [])].filter(m => m.value || m.key === 'gunnery');
  const tn = mods.reduce((t, m) => t + m.value, 0);
  beginRecording();
  const rolls = [], notes = [], frags = [], roll = await new Roll("2d6").evaluate();
  rolls.push(roll);
  const success = roll.total >= tn, turn = currentTurnKey();
  if (turn) await writeDoc(actor, { 'flags.mech-foundry.vibro': { key: turn } });
  if (success) {
    const n = liveTroopers(actor), claws = Math.min(2, manipulatorCount(actor, 'vibroClaw')), c = await new Roll("2d6").evaluate();
    rolls.push(c);
    const hits = (n > 1 ? clusterHits(n, c.total) : n) * claws;
    notes.push(`${n} trooper${n === 1 ? '' : 's'} (cluster roll ${c.total}) × ${claws} claw${claws === 1 ? '' : 's'}: ${hits} damage.`);
    if (target.type === 'infantry') {
      const res = await resolvePlatoonHit(target, { infantryDamage: hits, clear: map ? map.inOpen : false }, rolls);
      notes.push(...res.lines);
    } else frags.push(await resolveDamageAgainst(target, 'front', Array(hits).fill(1), rolls, token.name));
  }
  await postCard(actor, `Vibro-claws against ${token.name}`, { results: [{ label: 'To hit', mods, tn, total: roll.total, dice: diceOf(roll), success }], notes, frags, icon: 'fa-hand-fist' }, rolls);
  return { success, tn };
}

/** The micro bomb racks a unit carries. */
const isMicroBomb = (w) => /micro\s*bomb|bomb\s*rack\s*\(?micro/i.test(w?.name ?? '');
export const bombRacks = (actor) => actor?.type === 'battle_armor' ? (actor.system?.weapons ?? []).filter(w => isMicroBomb(w) && !w.destroyed) : [];

/** Why it can't drop its micro bombs now, or null. */
export function bombBlock(actor, doc = actorToken(actor).token?.document) {
  if (!bombRacks(actor).length) return `${actor?.name ?? 'It'} has no micro bombs.`;
  if (liveTroopers(actor) <= 0) return `${actor.name} has no troopers left.`;
  if (bombRacks(actor).every(w => w.spent)) return `${actor.name} has dropped its micro bombs.`;
  if (!(Number(actor.system?.movement?.vtol) > 0)) return 'Micro bombs are dropped in flight: the suits need VTOL movement.';
  if (doc && unitElevation(actor, doc) !== 1) return `${actor.name} has to fly exactly one level (6 m) above the ground: set its token's elevation.`;
  return null;
}

/** Drop them on the hex below: Gunnery, no other modifiers; 2 damage a trooper to everyone in the hex, or in one beside it on a miss. */
export async function dropMicroBombs(actor) {
  const { token, ambiguous } = actorToken(actor), scene = token?.document?.parent ?? canvas.scene;
  if (!token || ambiguous) { ui.notifications.warn(token ? `${actor.name} has several tokens on this scene: select the one that is attacking.` : `${actor.name} has no token on this scene.`); return null; }
  const why = bombBlock(actor, token.document);
  if (why) { ui.notifications.warn(why); return null; }
  beginRecording();
  const rolls = [], notes = [], frags = [], damage = 2 * liveTroopers(actor), gun = skillMod(actor, 'gunnery'), r = await new Roll("2d6").evaluate();
  rolls.push(r);
  const res = { label: 'The hex below', mods: [gun], tn: gun.value, total: r.total, dice: diceOf(r), success: r.total >= gun.value };
  const weapons = foundry.utils.deepClone(actor.system.weapons ?? []);
  for (const w of weapons) if (isMicroBomb(w)) w.spent = true;
  await writeDoc(actor, { 'system.weapons': weapons });
  const at = res.success ? { p: token.center, onMap: true } : await scatter(scene, token.center, 1, rolls);
  if (!res.success) notes.push(at.onMap ? 'The bombs drift one hex.' : 'The bombs drift off the map.');
  let collapses = [];
  if (at.onMap) ({ collapses } = await blast(scene, at.p, { damage, falloff: damage, radius: 0 }, { rolls, notes, frags, skip: actor.uuid }));
  await postCard(actor, 'Micro Bombs', { results: [res], notes, frags, icon: 'fa-bomb' }, rolls);
  for (const c of collapses) await collapseBuilding(c.uuid, { cfBefore: c.cfBefore, scene });
  return { success: res.success, damage };
}

/** Drop the detachable weapon packs and body-mounted launchers still carried. */
export async function jettison(actor) {
  const packs = new Set(packsOf(actor).map(w => w.id)), launchers = burdened(actor);
  if (!packs.size && !launchers) { ui.notifications.info(`${actor.name} has nothing to jettison.`); return null; }
  const gone = [], weapons = foundry.utils.deepClone(actor.system.weapons ?? []);
  for (const w of weapons) {
    if (!packs.has(w.id) && !(launchers && w.location === 'body' && Number(w.clusterSize) > 0 && !w.dwp)) continue;
    w.destroyed = true; w.jettisoned = true;
    gone.push(w.name);
  }
  beginRecording();
  await writeDoc(actor, { 'system.weapons': weapons, ...(launchers ? { 'system.equipment.missilesJettisoned': true } : {}) });
  await postCard(actor, 'Jettison', { results: [], notes: [`${actor.name} drops ${gone.length ? gone.join(', ') : 'its launchers'}.`], icon: 'fa-arrow-down' }, []);
  return gone;
}
