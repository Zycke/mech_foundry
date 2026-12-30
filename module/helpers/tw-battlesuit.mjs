/**
 * Battle armor actions: a vibro-claw attack on infantry in the same hex
 * (Physical Attack Phase; MegaMek BAVibroClawAttackAction) and dropping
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
