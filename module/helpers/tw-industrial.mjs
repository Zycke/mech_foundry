/**
 * IndustrialMechs in the End Phase (Total Warfare; MegaMek checkForIndustrialEndOfTurn):
 * one that fell or was struck by a physical attack this turn rolls for a critical
 * hit in a random place, +1 for each level fallen; and one that is under water
 * without environmental sealing and an engine that needs no air is lost in the
 * End Phase of the turn after it went in. The GM's client does it.
 */
import { postCard } from "./tw-falls.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { beginRecording } from "./gm-relay.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { canSubmerge, isIndustrial } from "./tw-mech-gear.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { wetLocations } from "./tw-water.mjs";
import { writeUnit } from "./tw-shield.mjs";

const num = (v) => Number(v) || 0;

export async function industrialEndPhase(combat) {
  const key = currentTurnKey(), seen = new Set();
  if (!key) return;
  for (const { actor } of combat?.combatants ?? []) {
    if (!isIndustrial(actor) || seen.has(actor.uuid) || unitDestroyed(actor)) continue;
    seen.add(actor.uuid);
    const flags = actor.flags?.['mech-foundry'] ?? {}, rolls = [], frags = [], notes = [];
    const shaken = flags.shaken?.key === key, under = !canSubmerge(actor) && wetLocations(actor).includes('head'), since = flags.drowning?.key;
    if (!shaken && !under) { if (since) await actor.update({ 'flags.mech-foundry.drowning': { key: '' } }); continue; }
    beginRecording();
    if (shaken) {
      notes.push(`${actor.name} was knocked about this turn: an IndustrialMech rolls for a critical hit.`);
      frags.push(await resolveDamageAgainst(actor, 'front', [], rolls, actor.name, { noIntercept: true, shake: { mod: num(flags.shaken.levels) } }));
    }
    const drowns = under && !!since && since !== key;
    if (drowns) notes.push(`${actor.name} has been under water without sealing for a turn: it is destroyed.`);
    else if (under) notes.push(`${actor.name} is under water without environmental sealing and a sealed engine: unless its head is out by the next End Phase, it is lost.`);
    await writeUnit(actor, { 'flags.mech-foundry.shaken': { key: '', levels: 0 }, 'flags.mech-foundry.drowning': { key: under ? since || key : '' },
      ...(drowns ? { 'system.systemHits': { ...actor.system.systemHits, engine: 3 } } : {}) });
    await postCard(actor, 'IndustrialMech', { icon: 'fa-gears', results: [], notes, frags }, rolls);
  }
}
