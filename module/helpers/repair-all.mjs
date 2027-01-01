/**
 * "Repair all" for the GM: units as good as new at once, without rolls, time, parts or stores. For trying things out (the workshop is the way by the rules).
 * Everything combat marks is undone: armor, structure, critical hits, weapons, heat, conditions, faults of earlier repairs, troopers. If wanted also the bins and tanks, and the crews.
 */
import { repairOptions, repairUpdate } from "./tw-repair.mjs";
import { ammoNeeds, loadRound } from "./tw-supplies.mjs";
import { fuelData, fuelHeld, fuelTank, hang, tracksFuel } from "./tw-aero.mjs";
import { squadSize } from "./tw-infantry.mjs";
import { linkedCrew } from "./tw-movement.mjs";
import { updateRoster } from "./roster.mjs";
import { blockTree } from "./locations.mjs";
import { askForm } from "./form-dialog.mjs";

const num = (v) => Number(v) || 0;
const esc = (t) => foundry.utils.escapeHTML(String(t));
const clone = (o) => foundry.utils.deepClone(o);
/** The units it is for. */
export const REPAIRABLE = new Set(["mech", "protomech", "ground_vehicle", "aerospace_fighter", "small_craft", "naval_ship", "battle_armor", "infantry"]);
/** What a fight leaves on a unit besides its sheet. */
const MARKS = ["breached", "burned", "crashed", "drowning", "externalHeat", "flak", "narc", "phaseDamage", "psr", "shaken", "stuck", "tagged", "taser", "tumble", "wreck"];
const blank = (v) => typeof v === "boolean" ? false : typeof v === "number" ? 0 : "";

/** What to write to make a unit whole: `supplies` fills its bins and tanks too, `crew` puts the people on its own sheet right. */
export function wholeUpdate(actor, { supplies = true, crew = true } = {}) {
  const flags = actor.flags?.["mech-foundry"] ?? {}, now = { type: actor.type, name: actor.name, system: clone(actor.system), flags: clone(actor.flags ?? {}) }, out = {}, sys = now.system;
  // (Each step works on what the one before it left.)
  const put = (data) => { for (const [k, v] of Object.entries(data)) { out[k] = v; if (k.startsWith("system.")) foundry.utils.setProperty(now, k, clone(v)); } };
  const full = (x) => ({ ...x, value: num(x.max), ...(x.half ? { half: false } : {}) });
  if (actor.type === "battle_armor" && (sys.troopers ?? []).some(t => num(t.damage))) put({ "system.troopers": Array.from({ length: squadSize(actor) }, () => ({ damage: 0 })) });
  else if (actor.type === "infantry" && (num(sys.troopers?.value) < num(sys.troopers?.max) || num(sys.troopers?.wound))) put({ "system.troopers.value": num(sys.troopers?.max), "system.troopers.wound": 0 });
  const broken = repairOptions(now).map(o => o.key).filter(k => crew || k !== "crew");
  if (broken.length) put(repairUpdate(now, broken));
  if (sys.crits?.cargoHit || sys.crits?.cargoHit === 0) put({ "system.crits.cargoHit": "" });
  for (const k of ["kfDrive", "sail"]) if (sys[k] && num(sys[k].value) < num(sys[k].max)) put({ [`system.${k}`]: full(sys[k]) });
  for (const k of ["value", "overflow"]) if (num(sys.heat?.[k])) put({ [`system.heat.${k}`]: 0 });
  for (const [k, v] of Object.entries(sys.conditions ?? {})) if (v && (crew || k !== "crewKilled")) put({ [`system.conditions.${k}`]: blank(v) });
  // Sinks that wear took out came off the count; the fault says how many.
  const record = flags.workshop, sinks = (record?.faults ?? []).reduce((t, f) => t + num(f.sinks), 0);
  if (sinks) put({ "system.heatSinks.count": num(sys.heatSinks?.count) + sinks });
  if (record) { for (const k of ["faults", "diag", "tried", "sought", "rushed", "pending"]) if (record[k]?.length) out[`flags.mech-foundry.workshop.${k}`] = []; now.flags["mech-foundry"].workshop.faults = []; }
  for (const k of MARKS) if (flags[k]) out[`flags.mech-foundry.${k}`] = null;
  if (crew) {
    const path = sys.pilot ? "pilot" : sys.crew ? "crew" : "", people = sys[path] ?? {};
    for (const k of ["hits", "unconscious", "unconsciousKey", "checkDue"]) if (people[k]) put({ [`system.${path}.${k}`]: blank(people[k]) });
  }
  if (supplies) {
    const weapons = clone(sys.weapons ?? []), needs = ammoNeeds(now);
    for (const n of needs) if (n.weaponId) loadRound(weapons.find(w => w.id === n.weaponId), n, n.missing); else put(hang(sys, n.field, n.missing));
    if (needs.some(n => n.weaponId)) put({ "system.weapons": weapons });
    if (tracksFuel(sys) && fuelHeld(sys) < fuelTank(sys)) put(fuelData(sys, fuelTank(sys)));
    if (sys.equipment?.missilesJettisoned) put({ "system.equipment.missilesJettisoned": false });
  }
  return out;
}

/** A character without a scratch. */
export const healedUpdate = () => ({ "system.damage.value": 0, "system.fatigue.value": 0, "system.wounds": [], ...Object.fromEntries(["stun", "unconscious", "bleeding", "criticallyInjured", "stabilized", "dying"].map(k => [`system.${k}`, false])) });

/** The units of an MTOE unit and of those under it. */
export function unitsUnder(company, boxId) {
  const ids = blockTree(company.system.mtoe ?? [], boxId).flatMap(b => (b.units ?? []).map(u => u.actorId));
  return [...new Set(ids)].map(id => game.actors.get(id)).filter(a => a && REPAIRABLE.has(a.type));
}

/** Make these units whole. With `company` and `box` also the people of that MTOE unit and those under it. Returns how many units were written. */
export async function repairAll(actors, { supplies = true, crew = true, company = null, box = "" } = {}) {
  if (!game.user.isGM) return 0;
  let n = 0;
  for (const actor of actors) {
    const data = wholeUpdate(actor, { supplies, crew }), warrior = crew ? linkedCrew(actor) : null;
    // The warrior first: a unit with somebody out cold at the controls counts as immobile.
    if (warrior?.system?.damage) await warrior.update(healedUpdate());
    if (Object.keys(data).length) { await actor.update(data); n++; }
  }
  if (crew && company && box) {
    const ids = new Set(blockTree(company.system.mtoe ?? [], box).map(b => b.id)), hurt = (p) => (p.status && p.status !== "Healthy") || num(p.hits);
    await updateRoster(company, ({ boxes }) => {
      const people = boxes.filter(b => ids.has(b.id)).flatMap(b => b.personnel ?? []).filter(hurt);
      for (const p of people) Object.assign(p, { status: "Healthy", hits: 0 });
      return people.length > 0;
    });
  }
  return n;
}

/** Ask what to put right, and do it. */
export async function askRepairAll(actors, { company = null, box = "", title = actors[0]?.name ?? "" } = {}) {
  if (!game.user.isGM) return;
  if (!actors.length) return void ui.notifications.info(`${title} has no units to repair.`);
  const warriors = [...new Set(actors.map(linkedCrew).filter(Boolean))].map(a => a.name);
  const answer = await askForm({
    title: `Repair All: ${title}`, label: "Repair all", icon: "fa-solid fa-wand-magic-sparkles",
    content: `<div class="tw-attack-dialog"><p>${actors.length === 1 ? "As good as new" : `${actors.length} units as good as new`}, at once: armor, structure, critical hits, weapons, heat and troopers. It takes no time, parts or stores, and can't be undone.</p>
      <div class="form-group"><label>Fill ammunition and fuel</label><input type="checkbox" name="supplies" checked /></div>
      <div class="form-group"><label>Heal the crews${box ? ", the killed too" : ""}</label><input type="checkbox" name="crew" checked /></div>
      ${warriors.length ? `<p class="tw-hint">With the crews, these characters lose all damage, fatigue and wounds: ${esc(warriors.join(", "))}.</p>` : ""}</div>`,
    read: (f) => ({ supplies: f.supplies.checked, crew: f.crew.checked })
  });
  if (!answer) return;
  await repairAll(actors, { ...answer, company, box });
  ui.notifications.info(`${title}: ${actors.length === 1 ? "repaired" : `${actors.length} units repaired`}.`);
}
