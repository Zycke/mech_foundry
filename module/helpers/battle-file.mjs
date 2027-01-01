/**
 * A battle that is worked out, as a file: how everything stands, everybody in it with their sheets as they are, and the seed of its dice. With it the fight can be had again, the same
 * way or any other, without Foundry (tools/fight.mjs).
 *
 * { format: 1, system (version), seed, rounds, settings, ground (the flag), air (the flag), combatants: [{ actorId, name, flags }], actors: [{ id, uuid, type, name, flags, ownership,
 * prototypeToken: { disposition }, system (with what is derived), items: [{ … }] }] }
 */
import { boxBase } from "./locations.mjs";

export const FORMAT = 1;
const copy = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const of = (uuid) => uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null;

/** Everybody the battle needs: units, squadrons, ships with whom they carry, the warriors linked to them and their companies. */
function everybody(combat) {
  const g = combat.flags["mech-foundry"].ground, air = combat.flags["mech-foundry"].air ?? {}, out = new Map(), companies = [...(game.actors ?? [])].filter(a => a.type === "company");
  const add = (a) => {
    if (!a || out.has(a.uuid)) return;
    out.set(a.uuid, a);
    for (const id of [a.system?.pilot?.actorId, a.system?.crew?.actorId]) if (id) add(game.actors.get(id));
    for (const c of companies) for (const box of c.system.mtoe ?? []) {
      if ((box.units ?? []).some(u => u.actorId === a.id)) add(c);
      if (a.type === "naval_ship" && boxBase(box) === a.id) for (const u of box.units ?? []) add(game.actors.get(u.actorId));
    }
  };
  for (const u of Object.values(g.units ?? {})) if (u) for (const id of [u.uuid, ...(u.members ?? [])]) add(of(id));
  if (air.on) { for (const w of Object.values(air.wings ?? {})) if (w) for (const id of [w.uuid, ...(w.members ?? [])]) add(of(id)); for (const c of combat.combatants ?? []) add(c.actor); }
  return [...out.values()];
}
/** The system's settings that the rules ask for. */
function settings() {
  const out = {};
  for (const key of ["vehicleCrewsSurvive", "fireSpread", "autoMoveRolls", "turnOrder", "noSidewaysMoves"]) { try { out[key] = copy(game.settings.get("mech-foundry", key)); } catch { /* (not there) */ } }
  return out;
}
/** The battle of an encounter as it stands. */
export function battleFile(combat, { rounds = 1, seed = 0 } = {}) {
  const f = combat.flags["mech-foundry"];
  return {
    format: FORMAT, system: globalThis.game?.system?.version ?? "", seed, rounds, settings: settings(), ground: copy({ ...f.ground, log: [] }), air: copy(f.air ?? null),
    combatants: [...(combat.combatants ?? [])].filter(c => c.actor).map(c => ({ actorId: c.actor.id, name: c.name ?? c.actor.name, flags: copy(c.flags ?? {}) })),
    actors: everybody(combat).map(a => ({ id: a.id, uuid: a.uuid, type: a.type, name: a.name, flags: copy(a.flags ?? {}), ownership: copy(a.ownership ?? {}), prototypeToken: { disposition: a.prototypeToken?.disposition ?? 0 }, system: copy(a.system), items: [...(a.items ?? [])].map(i => copy({ id: i.id, type: i.type, name: i.name, flags: i.flags ?? {}, system: i.system })) }))
  };
}
