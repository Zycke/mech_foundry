/**
 * The rules without Foundry: the stand-ins of the tests for its documents, and real dice. Import this before any module under module/.
 * `loadBattle(file)` sets up a battle from a file (module/helpers/battle-file.mjs); `setUp(plan, dir)` one from a plan (tools/fight.mjs).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MockDocument, docs, templateData } from "../tests/support/foundry-mock.mjs";

delete globalThis.Roll; // (rolls come from module/helpers/dice.mjs)
const world = [];
globalThis.fromUuidSync = (uuid) => world.find(a => a.uuid === uuid) ?? null;
globalThis.fromUuid = async (uuid) => fromUuidSync(uuid);
game.actors = { get: (id) => world.find(a => a.id === id) ?? null, filter: (f) => world.filter(f), find: (f) => world.find(f), some: (f) => world.some(f), [Symbol.iterator]: () => world[Symbol.iterator]() };
let settings = {};
game.settings = { get: (_s, key) => settings[key] ?? true };

const H = "../module/helpers/", G = await import(`${H}ground-battle.mjs`), Q = await import(`${H}tw-air-quick.mjs`);
let n = 0;
function actor(data) { const a = new MockDocument({ documentName: "Actor", flags: {}, ownership: {}, items: [], ...data, getActiveTokens: () => [] }); a.testUserPermission = () => true; world.push(a); return a; }
function encounter(flags = {}) {
  const c = new MockDocument({ id: `C${++n}`, documentName: "Combat", started: false, round: 0, combatants: [], flags, getFlag: () => null });
  c.createEmbeddedDocuments = async (_t, l) => { for (const d of l) c.combatants.push({ id: d.actorId, actorId: d.actorId, actor: game.actors.get(d.actorId), name: d.name, flags: d.flags ?? {}, token: null, async update() {} }); };
  game.combat = c; game.combats = [c];
  return c;
}
const clear = () => { world.length = 0; docs.clear(); };

/** A battle out of a file. */
export async function loadBattle(file) {
  if (file.format !== 1) throw new Error(`This file is of format ${file.format}; I can read 1.`);
  clear(); settings = file.settings ?? {};
  const f = structuredClone(file);
  for (const a of f.actors) actor(a);
  const c = encounter({ "mech-foundry": { ground: f.ground, ...(f.air ? { air: f.air } : {}) } });
  await c.createEmbeddedDocuments("Combatant", f.combatants);
  // (craft note the encounter they are in)
  for (const a of world) if (a.flags["mech-foundry"]?.air?.combat) a.flags["mech-foundry"].air.combat = c.id;
  return c;
}

/** A battle from a plan: { terrain: { left, center, right }, gap, detail, retreat, friendly: [unit], hostile: [unit] }, a unit { file (MegaMek's .mtf or .blk), count, quality, name, sector, order, drop, job, attack }. */
export async function setUp(plan, dir = ".") {
  clear(); settings = {};
  const { parseUnitFile } = await import(`${H}megamek-import.mjs`), made = new Map(), typeOf = (file) => {
    if (!made.has(file)) { const path = resolve(dir, file), u = parseUnitFile(readFileSync(path, "utf8"), path); made.set(file, actor({ type: u.type, name: u.name, system: foundry.utils.mergeObject(templateData("Actor", u.type), u.system), prototypeToken: { disposition: 0 } })); }
    return made.get(file);
  };
  const c = encounter();
  await G.startGround({ detail: plan.detail !== false });
  await G.setGround({ gap: plan.gap ?? 20, retreat: plan.retreat ?? "auto", ...(plan.terrain ? { terrain: { left: "open", center: "open", right: "open", ...plan.terrain } } : {}) });
  for (const [list, side] of [[plan.friendly, 1], [plan.hostile, -1]]) for (const u of list ?? []) {
    const type = typeOf(u.file);
    if (type.type !== "aerospace_fighter") { await G.joinNumbers(type, { count: u.count ?? 1, side, quality: u.quality ?? "regular", name: u.name ?? "", sector: u.sector ?? "center", order: u.order ?? "advance", depth: u.drop ?? "" }); continue; }
    if (!c.flags["mech-foundry"].air?.on) await c.update({ "flags.mech-foundry.air": { on: true, mode: "quick", space: false, planet: null, detail: plan.detail !== false, retreat: plan.retreat ?? "auto", wings: {} } });
    const id = await Q.addWing(type, { count: u.count ?? 2, side, name: u.name ?? "" });
    await Q.orderWing(id, { job: u.job ?? "support", mission: { type: u.attack ?? "strike", target: "" } });
  }
  return c;
}
export { G, world };
