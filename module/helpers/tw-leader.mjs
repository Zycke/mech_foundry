/**
 * The character who leads a battle armor unit or a platoon (linked on its sheet; one for each unit). House rules:
 *
 * - They are one of its troopers, and the last to fall: as long as anybody else is up, those take the hits.
 * - Alone, what would take out the last trooper hits them in person, as it does the crew of a vehicle that is killed (A Time of War p. 218): hit location, their armor, damage, fatigue
 *   and, on doubles, a wound, all on their own sheet. Once for each attack. While they stay on their feet the unit still stands, with them alone.
 * - Battle armor: their suit is the first that still works; its armor goes first.
 * - Out (unconscious, dying, dead) they lead nobody: the unit fights on with the skills on its own sheet.
 */
import { CREW_DAMAGE } from "./atow-conversion.mjs";
import { registerRelayHandler, relayAsk } from "./gm-relay.mjs";
import { rolled } from "./dice.mjs";

const num = (v) => Number(v) || 0;
const LED = new Set(["battle_armor", "infantry"]);

/** Can't they go on? */
export const leaderOut = (character) => { const s = character?.system ?? {}; return !!(s.unconscious || s.dead || s.coma || s.dying); };
/** The character at the head of a unit, whatever state they are in, or null. */
export const leaderOf = (actor) => LED.has(actor?.type) && actor.system?.crew?.actorId ? globalThis.game?.actors?.get(actor.system.crew.actorId) ?? null : null;
/** Is somebody leading it who is still up? (`led`: a copy in a battle that is worked out, ground-sheets.mjs.) */
export function isLed(actor) { if (actor?.flags?.["mech-foundry"]?.led) return true; const c = leaderOf(actor); return !!c && !leaderOut(c); }

/** The leader's suit among `troopers` [{ alive }], or -1. */
export const leaderSuit = (actor, troopers) => isLed(actor) ? troopers.findIndex(t => t.alive) : -1;
/** Who takes a hit meant for trooper `i`: somebody else for the leader (`spare`) as long as there is anybody. */
export function takesHit(troopers, i, spare) {
  if (i !== spare || spare < 0) return i;
  const other = troopers.findLastIndex((t, k) => k !== spare && t.alive);
  return other >= 0 ? other : i;
}
/** May trooper `i` be hit at random now? */
export const inLine = (troopers, i, spare) => !!troopers[i]?.alive && takesHit(troopers, i, spare) === i;

/** One blow in person. On the client that may write the character. */
async function blow(character) {
  const { OpposedRollHelper } = await import("./opposed-rolls.mjs"), { bd, ap, type } = CREW_DAMAGE.leaderHit, d = [(await rolled("1d6")).total, (await rolled("1d6")).total];
  const hit = await OpposedRollHelper.resolveHit({ isSubduing: false, standardDamage: bd, fatigueDamage: 1, ap, damageType: type }, character, d), location = hit.hitLocation?.armorLocation ?? null;
  await character.takeDamage({ standard: hit.standard, fatigue: hit.fatigue, raw: hit.raw, location });
  if (hit.woundEffect?.isWound) await character.inflictWound(hit.woundEffect.type, location, "Leading a unit");
}
registerRelayHandler("leaderHit", async (payload) => {
  const actor = await fromUuid(payload?.uuid);
  if (actor?.documentName !== "Actor" || !["character", "npc"].includes(actor.type)) throw new Error("That is not a character.");
  await blow(actor);
});

/**
 * A unit is about to lose its last trooper. With a leader still up, that is who is hit.
 * @returns {Promise<{ up: boolean, line: string }|null>} are they still on their feet, and what to tell; null without one
 */
export async function leaderHit(actor) {
  const c = leaderOf(actor);
  if (!c || leaderOut(c)) return null;
  const was = num(c.system.damage?.value), wounds = (c.system.wounds ?? []).length, mine = c.isOwner || game.user.isGM;
  const r = mine ? { ok: true } : await relayAsk("leaderHit", { uuid: c.uuid });
  if (mine) await blow(c);
  if (!r.ok) { ui.notifications.warn(`${c.name} is hit, but it couldn't be put on their sheet: ${r.error ?? "no GM is online."}`); return { up: false, line: `${c.name}, the last one up, is hit (not on their sheet: the GM has to see to it)` }; }
  const took = num(c.system.damage?.value) - was, hurt = (c.system.wounds ?? []).length - wounds, up = !leaderOut(c);
  return { up, line: `${c.name}, the last one up, is hit: ${took > 0 ? `${took} damage${hurt > 0 ? " and a wound" : ""}` : "their armor holds"}${up ? ", still standing" : ", and goes down"}` };
}

const anybody = (actor, troopers, capacity) => actor.type === "infantry" ? num(troopers?.value) > 0 : (troopers ?? []).some(t => num(t.damage) < capacity);
/**
 * What to write as `system.troopers` when a unit takes losses: `next` as it is, or with the leader left if that is who is hit and still stands.
 * @param {object} o  `capacity`: what a suit takes before its trooper falls; `lines`: where to tell it
 */
export async function afterLosses(actor, next, { capacity = 1, lines = null } = {}) {
  const now = actor.type === "infantry" ? actor.system.troopers : Array.from({ length: next.length }, (_, i) => ({ damage: num(actor.system.troopers?.[i]?.damage) }));
  if (!LED.has(actor.type) || anybody(actor, next, capacity) || !anybody(actor, now, capacity)) return { troopers: next, stood: false };
  const own = actor.type === "infantry" ? 0 : now.findIndex(t => t.damage < capacity), r = await leaderHit(actor);
  if (r) lines?.push(r.line);
  if (!r?.up) return { troopers: next, stood: false };
  return { troopers: actor.type === "infantry" ? { ...next, value: 1, wound: 0 } : next.map((t, i) => i === own ? { ...t, damage: capacity - 1 } : t), stood: true, suit: own };
}
