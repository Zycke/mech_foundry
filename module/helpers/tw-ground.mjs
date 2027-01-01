/**
 * What the ground does to the units on it (Tactical Operations; MegaMek
 * MovePathHandler, ServerHelper, TWGameManager and FireProcessor):
 * - soft ground: a roll to avoid bogging down; a bogged-down unit stays where it
 *   is, is easier to hit (−2) and tries to get free at the start of each Movement
 *   Phase. A 'Mech that jumps into it sinks in for sure; quicksand holds anyone.
 * - ice over water breaks on a 6, a magma crust on a 6 (4+ under a landing jump).
 * - liquid magma does 2D6 to each leg of a 'Mech and swallows anything else;
 *   hazardous liquid's strength is rolled each time.
 * - fire: +2 heat for walking out of it (magma +2 / +5) and +5 for standing in
 *   it in the Heat Phase; a unit without heat needs 8+ on 2D6 to come through.
 * - fires spread downwind in the End Phase when the world setting says so.
 * - a bridge or an upper floor gives way under more tonnage than its CF.
 * What changes on the map is one hex (15 m around a point), drawn as a region
 * of its own, so a GM can move or delete it.
 */
import { afterLosses } from "./tw-leader.mjs";
import { rolled } from "./dice.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc, writeToken } from "./gm-relay.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { movedThisTurn, pilotUnconscious, vehicleDrivingMods } from "./tw-movement.mjs";
import { psrDamageMods } from "./tw-psr.mjs";
import { fiveGroups, postCard, resolveFall } from "./tw-falls.mjs";
import { MECH_LOC_LABEL, resolveDamageAgainst } from "./tw-combat.mjs";
import { rollKickLocation } from "./tw-physical.mjs";
import { pilotingMods } from "./tw-skills.mjs";
import { fireResistant, shedsHeat } from "./tw-armor.mjs";
import { baTroopers } from "./tw-infantry.mjs";
import { EXTERNAL_HEAT_CAP, externalHeat, tracksHeat } from "./tw-weapons.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { collapseBuilding, currentCF, regionCentre } from "./tw-buildings.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { flies, onMap, stepPoint } from "./tw-displace.mjs";
import { burnable } from "./tw-fire.mjs";
import { TERRAIN_BEHAVIOR, TERRAIN_TYPES, bogMod, bogName, groundHazards, groundRollMods, hexAt, motiveOf, regionHas, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";

const num = (v) => Number(v) || 0;
const sum = (mods) => mods.reduce((t, m) => t + num(m.value), 0);
const GROUND_UNITS = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry']);
const foot = (a) => a?.type === 'infantry' || a?.type === 'battle_armor';

/* -------------------------------------------- */
/*  Bogged down                                 */
/* -------------------------------------------- */

/** Is the unit bogged down? { why } or null. */
export const stuckIn = (actor) => actor?.flags?.['mech-foundry']?.stuck?.why ? actor.flags['mech-foundry'].stuck : null;

/** A unit's Piloting / Driving roll on this ground. */
function drivingRoll(actor, hex) {
  const mods = [...pilotingMods(actor)];
  if (actor.type === 'mech') mods.push(...psrDamageMods(actor.system));
  else if (actor.type === 'ground_vehicle') mods.push(...vehicleDrivingMods(actor));
  return [...mods, ...groundRollMods(motiveOf(actor), hex)];
}
async function check(label, mods, rolls, auto = '') {
  const res = { label, mods, tn: sum(mods) };
  if (auto) return { ...res, auto, success: false };
  const roll = await rolled("2d6");
  rolls.push(roll);
  return { ...res, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success: roll.total >= res.tn };
}
const outOf = (actor) => pilotUnconscious(actor) ? 'warrior unconscious — automatic failure' : '';

/** Movement Phase: every bogged-down unit in the combat tries to get free (GM's client). */
export async function tryUnstick(combat) {
  if (!game.user.isGM) return;
  const seen = new Set();
  for (const c of combat?.combatants ?? []) {
    const actor = c.actor;
    if (!actor || seen.has(actor.uuid) || !stuckIn(actor) || unitDestroyed(actor)) continue;
    seen.add(actor.uuid);
    const doc = c.token ?? actor.getActiveTokens?.()[0]?.document;
    const hex = doc ? hexAt(tokenCenter(doc), terrainRegions(doc.parent)) : null, holds = hex ? bogMod(motiveOf(actor), hex) : null;
    beginRecording();
    const rolls = [], notes = [];
    let results = [];
    if (holds === null) notes.push('Out of the soft ground.');
    else {
      const ease = hex.quicksand ? { label: 'Quicksand', value: 3 } : hex.swamp ? null : { label: bogName(hex)[0].toUpperCase() + bogName(hex).slice(1), value: -1 };
      results = [await check('Get free', [...drivingRoll(actor, hex), ...(ease ? [ease] : [])], rolls, outOf(actor))];
      notes.push(results[0].success ? `${actor.name} is free and can move this turn.` : `${actor.name} stays bogged down in ${stuckIn(actor).why} this turn.`);
    }
    if (holds === null || results[0].success) await writeDoc(actor, { 'flags.mech-foundry.stuck': null });
    await postCard(actor, 'Bogged Down', { results, notes, icon: 'fa-water' }, rolls);
  }
}

/* -------------------------------------------- */
/*  Changing the map                            */
/* -------------------------------------------- */

/** Terrain the system may put on the map by itself. */
const PATCHES = new Set(['magma', 'brokenIce', 'fire', 'lightSmoke']);

async function createPatch(scene, { x, y, terrain, round = null, radius = 0 }) {
  const made = await scene.createEmbeddedDocuments("Region", [{
    name: TERRAIN_TYPES[terrain].label, color: TERRAIN_TYPES[terrain].color, visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2, flags: { 'mech-foundry': { patch: terrain, round } },
    shapes: [{ type: "circle", x: Math.round(x), y: Math.round(y), radius: Math.round((radius + 0.5) * sceneHexPixels(scene)), hole: false }],
    behaviors: [{ type: TERRAIN_BEHAVIOR, name: TERRAIN_TYPES[terrain].label, system: { terrain } }]
  }]);
  return !!made?.length;
}

/** Turn one hex around a point (and `radius` hexes around it) into this terrain (the GM's client does it for a player). */
export async function changeGround(scene, p, terrain, radius = 0) {
  const at = { x: p.x, y: p.y, terrain, radius, round: game.combat?.round ?? null };
  if (!scene || !PATCHES.has(terrain)) return false;
  try { return game.user.isGM ? await createPatch(scene, at) : await relayRequest('terrainPatch', { sceneId: scene.id, ...at }); }
  catch (e) { console.warn("mech-foundry | could not change the terrain", e); return false; }
}
const CRATER_RADIUS = 7;
async function createCrater(scene, { x, y, radius, sink = 0, to = null, rough = true }) {
  const made = await scene.createEmbeddedDocuments("Region", [{
    name: sink || to !== null ? "Crater" : "Burnt ground", color: "#4a3a2c", visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2, flags: { 'mech-foundry': { patch: 'crater', crater: { clears: true, sink, ...(to === null ? {} : { to }) } } },
    shapes: [{ type: "circle", x: Math.round(x), y: Math.round(y), radius: Math.round((radius + 0.5) * sceneHexPixels(scene)), hole: false }],
    behaviors: [{ type: TERRAIN_BEHAVIOR, name: rough ? "Rough" : "Clear", system: { terrain: rough ? 'rough' : 'clear' } }]
  }]);
  return !!made?.length;
}
/**
 * Change the map for good: the woods in this circle are gone (rough ground instead), and it lies `sink` levels lower, or no higher than `to`. `rough`: the
 * clear ground there is rough now too.
 */
export async function digCrater(scene, p, { radius = 0, sink = 0, to = null, rough = true } = {}) {
  const at = { x: p.x, y: p.y, radius, sink, to, rough };
  try { return game.user.isGM ? await createCrater(scene, at) : await relayRequest('crater', { sceneId: scene.id, ...at }); }
  catch (e) { console.warn("mech-foundry | could not change the terrain", e); return false; }
}
registerRelayHandler('crater', async ({ sceneId, x, y, radius, sink = 0, to = null, rough = true } = {}) => {
  const scene = game.scenes?.get(sceneId);
  if (!scene || !Number.isFinite(x) || !Number.isFinite(y) || !onMap({ x, y }, scene) || !(Number.isInteger(radius) && radius >= 0 && radius <= CRATER_RADIUS) || !(Number.isInteger(sink) && sink >= 0 && sink <= 20) || (to !== null && !Number.isInteger(to))) throw new Error("Not a crater");
  return createCrater(scene, { x, y, radius, sink, to, rough: !!rough });
});
/** Do woods or fields grow within so many hexes of a point? */
export function grownOver(scene, p, radius, regions = terrainRegions(scene)) {
  const px = sceneHexPixels(scene);
  for (let k = 0; k <= radius; k++) for (let deg = 0; deg < 360; deg += k ? 60 / k : 360) { const h = hexAt(k ? stepPoint(p, deg, k, px) : p, regions); if (h.woods || h.fields) return true; }
  return false;
}
registerRelayHandler('terrainPatch', async ({ sceneId, x, y, terrain, round, radius = 0 } = {}) => {
  const scene = game.scenes?.get(sceneId);
  if (!scene || !PATCHES.has(terrain) || !Number.isFinite(x) || !Number.isFinite(y) || !onMap({ x, y }, scene) || ![0, 1].includes(radius) || (radius && terrain !== 'fire')) throw new Error("Not a terrain change the system makes");
  // Only what lies there already gives way, and only what isn't burning yet is set on fire.
  const hex = hexAt({ x, y }, terrainRegions(scene));
  if ((terrain === 'magma' && !hex.magma) || (terrain === 'brokenIce' && !hex.ice) || (terrain === 'fire' && (hex.fire || !(burnable(hex) || game.combat?.started))) || terrain === 'lightSmoke') throw new Error("The ground there can't change like that");
  return createPatch(scene, { x, y, terrain, radius, round: Number(round) || null });
});

/* -------------------------------------------- */
/*  Damage from the ground                      */
/* -------------------------------------------- */

/** Heat from the ground this turn, within the cap on heat from outside. Returns what to say. */
async function addHeat(actor, heat, why) {
  if (shedsHeat(actor.type, actor.system)) return `${why}: its heat-dissipating armor keeps the heat out.`;
  const key = currentTurnKey(), before = externalHeat(actor, key), after = Math.min(EXTERNAL_HEAT_CAP, before + heat);
  if (!key) return `${why}: +${heat} heat — no combat running: add it by hand.`;
  await writeDoc(actor, { 'flags.mech-foundry.externalHeat': { key, value: after } });
  return `${why}: +${heat} heat in its heat phase${after < before + heat ? ' (capped at 15 from outside)' : ''}.`;
}

/** A unit is lost altogether: with its ship, in a landing, in a crash. */
export async function loseUnit(actor) {
  const sys = actor.system, st = sys.structure;
  if (actor.type === 'mech') await writeDoc(actor, { 'system.structure': { ...st, ct: { ...st.ct, value: 0 } } });
  else if (actor.type === 'protomech') await writeDoc(actor, { 'system.structure': { ...st, torso: { ...st.torso, value: 0 } } });
  else if (sys.structuralIntegrity) await writeDoc(actor, { 'system.structuralIntegrity': { ...sys.structuralIntegrity, value: 0 } });
  else await lose(actor);
}
/** The unit is lost (fire, magma). */
async function lose(actor) {
  const sys = actor.system;
  if (actor.type === 'ground_vehicle') await writeDoc(actor, { 'system.structure': { ...sys.structure, value: 0 } });
  else if (actor.type === 'infantry') await writeDoc(actor, { 'system.troopers': (await afterLosses(actor, { ...sys.troopers, value: 0 })).troopers });
  else if (actor.type === 'battle_armor') { const all = baTroopers(actor); await writeDoc(actor, { 'system.troopers': (await afterLosses(actor, all.map(t => ({ ...(sys.troopers?.[t.n - 1] ?? {}), damage: t.capacity })), { capacity: all[0]?.capacity ?? 1 })).troopers }); }
  else return false;
  return true;
}

/** 2D6 to each leg of a 'Mech (every location when it lies down); anything else is destroyed. */
export async function magmaDamage(actor, { rolls, frags, notes }) {
  if (actor.type !== 'mech') {
    notes.push(`${actor.name} is swallowed by the magma${await lose(actor) ? ' and destroyed' : ': destroyed'}.`);
    return;
  }
  const locs = actor.system.conditions?.prone ? ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'] : ['ll', 'rl'];
  for (const loc of locs) {
    if (num(actor.system.structure?.[loc]?.max) > 0 && num(actor.system.structure[loc].value) <= 0) continue;
    const roll = await rolled("2d6");
    const at = async () => ({ roll, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], loc, label: MECH_LOC_LABEL[loc], crit: false, rear: false });
    frags.push(await resolveDamageAgainst(actor, 'front', [roll.total], rolls, actor.name, { noIntercept: true, kind: 'fall', locationRoller: at }));
  }
  notes.push(`Liquid magma: 2D6 damage to ${actor.system.conditions?.prone ? 'every location' : 'each leg'}.`);
}

/** Hazardous Liquid Pools Table: how strong it is this time, and its damage in 5-point groups. */
export async function liquidDamage(actor, depth, { rolls, frags, notes }) {
  const strength = await rolled("1d6");
  rolls.push(strength);
  const [name, dice, plus, half] = { 3: ['weak', '1d6', 0, 2], 4: ['strong', '1d6', 0, 1], 5: ['very strong', '1d6', 2, 1], 6: ['deadly', '2d6', 0, 1] }[strength.total] ?? ['', '', 0, 1];
  if (!name) { notes.push(`Hazardous liquid (a ${strength.total}): harmless this time.`); return; }
  const roll = await rolled(dice);
  rolls.push(roll);
  const damage = Math.max(1, (Math.floor(roll.total / half) + plus) * (actor.type === 'infantry' ? 2 : 1));
  const standing = actor.type === 'mech' && !actor.system.conditions?.prone && depth <= 1;
  frags.push(await resolveDamageAgainst(actor, 'front', actor.type === 'infantry' ? [damage] : fiveGroups(damage), rolls, actor.name, { noIntercept: true, kind: 'fall', locationRoller: standing ? rollKickLocation : null }));
  notes.push(`Hazardous liquid (a ${strength.total}: ${name}): ${damage} damage.`);
}

/** Fire and a unit that doesn't track heat: 8+ on 2D6, or it burns. Returns the roll for the card. */
async function flames(actor, { rolls, frags, notes }) {
  if (actor.type === 'battle_armor' && fireResistant(actor.system)) { notes.push(`${actor.name} wears fire-resistant armor.`); return null; }
  const res = await check('Come through the fire', [{ label: 'Avoid burning', value: 8 }], rolls);
  if (res.success) return res;
  if (actor.type === 'ground_vehicle') {
    notes.push(`${actor.name} burns: a critical hit roll at −2.`);
    frags.push(await resolveDamageAgainst(actor, 'front', [0], rolls, actor.name, { noIntercept: true, specialCrit: { mod: -2, always: true, label: 'Fire' } }));
  } else if (actor.type === 'protomech') {
    const { resolveProtoDamage } = await import("./tw-proto-damage.mjs");
    notes.push(`${actor.name} burns: one location is lost.`);
    frags.push(await resolveProtoDamage(actor, [], rolls, { burn: 1 }));
  } else {
    await lose(actor);
    notes.push(`${actor.name} is lost in the fire.`);
  }
  return res;
}

/* -------------------------------------------- */
/*  After a move                                */
/* -------------------------------------------- */

/**
 * What the ground did to a unit on its way (tw-terrain pathTerrain `hazards`),
 * in order, on one card. A unit that falls, bogs down or breaks through stops
 * there: `stop` is that point. Without `psr`, Piloting Skill Rolls are left out.
 */
export async function resolveHazards(actor, doc, hazards = [], { scene = doc?.parent ?? globalThis.canvas?.scene, psr = true } = {}) {
  const list = hazards.filter(h => h.type !== 'psr' || (psr && actor.type === 'mech' && !actor.system.conditions?.prone)).filter(h => h.type !== 'heat' || tracksHeat(actor)).filter(h => h.type !== 'fire' || !tracksHeat(actor));
  if (!list.length) return null;
  beginRecording();
  const rolls = [], results = [], notes = [], frags = [], out = { rolls, frags, notes };
  let fall = null, stop = null, collapse = null;
  const d6 = async () => { const r = await rolled("1d6"); rolls.push(r); return r.total; };
  for (const h of list) {
    if (unitDestroyed(actor)) break;
    const hex = hexAt(h.p, terrainRegions(scene));
    if (h.type === 'mine') {
      const { enterField } = await import("./tw-mines.mjs");
      await enterField(actor, scene, h.uuid, h.p, out);
    } else if (h.type === 'psr') {
      const res = await check(h.label, [...drivingRoll(actor, hex), ...(num(h.mod) ? [{ label: h.label, value: h.mod }] : [])], rolls, outOf(actor));
      results.push(res);
      if (res.success) continue;
      fall = await resolveFall(actor, { levels: num(h.levels), rolls });
      notes.push(`${actor.name} falls there. It can stand up with the MP it has left.`);
      stop = h;
    } else if (h.type === 'heat') notes.push(await addHeat(actor, h.heat, `Out of the ${h.why}`));
    else if (h.type === 'fire') { const r = await flames(actor, out); if (r) results.push(r); }
    else if (h.type === 'liquid') await liquidDamage(actor, h.depth, out);
    else if (h.type === 'magma') await magmaDamage(actor, out);
    else if (h.type === 'crust') {
      const n = await d6(), tn = h.landing ? 4 : 6;
      if (n < tn) { notes.push(`The magma crust holds (${n}, breaks on ${tn}${tn < 6 ? '+' : ''}).`); continue; }
      notes.push(`The magma crust breaks (${n}).`);
      await changeGround(scene, h.p, 'magma');
      await magmaDamage(actor, out);
      stop = h;
    } else if (h.type === 'ice') {
      const n = await d6();
      if (n < 6) { notes.push(`The ice holds (${n}, breaks on a 6).`); continue; }
      notes.push(`The ice breaks (6): ${actor.name} goes through into depth ${h.depth} water.`);
      await changeGround(scene, h.p, 'brokenIce');
      if (actor.type === 'mech') fall = await resolveFall(actor, { levels: h.depth, rolls });
      else if (actor.type === 'ground_vehicle') { await lose(actor); notes.push(`${actor.name} sinks and is destroyed.`); }
      stop = h;
    } else if (h.type === 'bog') {
      const jumpedIn = h.landing && actor.type === 'mech', slid = !!h.slid;
      const auto = h.mod === 'auto' ? 'quicksand — automatic failure' : slid ? 'skidded into it — automatic failure' : jumpedIn ? 'jumped into it — automatic failure' : outOf(actor);
      const res = await check(`Avoid bogging down in ${h.why}`, [...drivingRoll(actor, hex), ...(num(h.mod) ? [{ label: h.why[0].toUpperCase() + h.why.slice(1), value: h.mod }] : [])], rolls, auto);
      results.push(res);
      if (res.success) continue;
      await writeDoc(actor, { 'flags.mech-foundry.stuck': { why: h.why } });
      notes.push(`${actor.name} bogs down in the ${h.why}: its movement ends here. It is easier to hit (−2) and tries to get free at the start of each Movement Phase.`);
      stop = h;
    } else if (h.type === 'bridge') collapse = await overload(scene, h.uuid, notes) ?? collapse;
    if (stop) break;
  }
  if (stop && doc) {
    const half = tokenCenter(doc, { x: 0, y: 0 }), to = { x: Math.round(stop.p.x - half.x), y: Math.round(stop.p.y - half.y) };
    if (Math.hypot(to.x - doc.x, to.y - doc.y) > 1) await writeToken(doc, to);
  }
  if (results.length || notes.length) await postCard(actor, 'The Ground', { results, notes, frags, fall, icon: 'fa-mountain' }, rolls);
  if (collapse) await collapseBridge(scene, collapse);
  return { results, notes, frags, fall, stop, collapse };
}

/** A unit that was displaced, or whose skid or jump attack ended here: what the ground does to it. */
export async function arrival(doc, { slid = false, landing = false } = {}) {
  const actor = doc?.actor, elev = unitElevation(actor, doc);
  if (!GROUND_UNITS.has(actor?.type) || (flies(actor) && elev > 0)) return null;
  const p = tokenCenter(doc), hex = hexAt(p, terrainRegions(doc.parent));
  if (elev < 1 || hex.bridge) await resolveHazards(actor, doc, groundHazards(motiveOf(actor), hex, { landing }).map(h => ({ ...h, p, slid })));
  if (elev < 1) {
    const { mineRegions, minesHere } = await import("./tw-mines.mjs");
    if (mineRegions(doc.parent).length) {
      beginRecording();
      const out = { rolls: [], notes: [], frags: [] };
      if (await minesHere(actor, doc, out)) await postCard(actor, 'Minefield', { results: [], notes: out.notes, frags: out.frags, icon: 'fa-land-mine-on' }, out.rolls);
    }
  }
  return checkFloor(doc);
}

/* -------------------------------------------- */
/*  Loads                                       */
/* -------------------------------------------- */

/** Units on a bridge, or on one floor (1+) or the roof of a building, and their tonnage. */
function loadOn(scene, rec, floor = null) {
  const on = [...(scene?.tokens ?? [])].filter(d => GROUND_UNITS.has(d.actor?.type) && !foot(d.actor) && !flies(d.actor) && regionHas(rec.region, tokenCenter(d))
    && (floor === null || unitElevation(d.actor, d) === floor));
  return { on, tons: on.reduce((t, d) => t + num(d.actor.system?.tonnage), 0) };
}

/** Is there more on the bridge than its CF bears? { uuid, tons } or null. */
async function overload(scene, uuid, notes) {
  const rec = terrainRegions(scene).find(r => r.behavior?.uuid === uuid);
  if (!rec) return null;
  const { tons } = loadOn(scene, rec), cf = currentCF(rec);
  if (tons <= cf) return null;
  notes.push(`${rec.region?.name || 'The bridge'} bears ${cf} tons (its CF) and has ${tons} on it: it gives way.`);
  return { uuid, tons };
}

/** A bridge comes down: whoever is on it falls to what lies below. */
async function collapseBridge(scene, { uuid }) {
  const regions = terrainRegions(scene), rec = regions.find(r => r.behavior?.uuid === uuid);
  if (!rec) return;
  beginRecording();
  const rolls = [], notes = [`${rec.region?.name || 'The bridge'} collapses.`], frags = [], falls = [];
  const { on } = loadOn(scene, rec), below = regions.filter(r => r !== rec);
  await writeDoc(rec.behavior, { 'system.damage': num(rec.cf), 'system.terrain': 'rubble', 'system.level': 0 });
  for (const d of on) {
    const hex = hexAt(tokenCenter(d), below), levels = Math.max(0, num(rec.level) - hex.level + (hex.water && !hex.ice ? hex.depth : 0));
    notes.push(`${d.name || d.actor.name} falls ${levels} level${levels === 1 ? '' : 's'}${hex.water && !hex.ice ? ' into the water' : ''}.`);
    if (d.actor.type === 'mech') falls.push([d.actor, await resolveFall(d.actor, { levels, rolls })]);
    else {
      frags.push(await resolveDamageAgainst(d.actor, 'front', fiveGroups(Math.ceil(num(d.actor.system.tonnage) / 10) * (levels + 1)), rolls, d.name || d.actor.name, { noIntercept: true, kind: 'fall' }));
      if (hex.water && hex.depth > 0 && !hex.ice && ['tracked', 'wheeled'].includes(motiveOf(d.actor))) { await lose(d.actor); notes.push(`${d.name || d.actor.name} sinks and is destroyed.`); }
    }
  }
  await postCard(on[0]?.actor, 'Bridge Collapse', { results: [], notes, frags, icon: 'fa-bridge' }, rolls);
  for (const [actor, fall] of falls) await postCard(actor, 'Falls with the Bridge', { results: [], fall }, []);
}

/** After a unit stops on an upper floor or roof: too much weight brings the building down (the CF bears that many tons a floor). */
export async function checkFloor(doc) {
  const actor = doc?.actor, elev = unitElevation(actor, doc), scene = doc?.parent;
  if (!GROUND_UNITS.has(actor?.type) || foot(actor) || flies(actor) || elev < 1) return null;
  const rec = hexAt(tokenCenter(doc), terrainRegions(scene)).buildingRec;
  if (!rec || elev > rec.height) return null;
  const { tons } = loadOn(scene, rec, elev), cf = currentCF(rec);
  if (tons <= cf) return null;
  beginRecording();
  await writeDoc(rec.behavior, { 'system.damage': num(rec.cf), 'system.terrain': 'rubble' });
  await postCard(actor, 'Overloaded Floor', { results: [], notes: [`${rec.region?.name || 'The building'} bears ${cf} tons a floor (its CF) and has ${tons} on ${elev === rec.height ? 'the roof' : `floor ${elev}`}: it comes down.`], icon: 'fa-house-crack' }, []);
  await collapseBuilding(rec.behavior.uuid, { cfBefore: cf, scene });
  return { tons, cf };
}

/* -------------------------------------------- */
/*  Fire through the turn                       */
/* -------------------------------------------- */

/** Heat Phase, before heat is resolved: units standing in fire, liquid magma or hazardous liquid (GM's client). */
export async function groundHeatPhase(combat) {
  if (!game.user.isGM) return;
  const seen = new Set(), key = currentTurnKey();
  for (const c of combat?.combatants ?? []) {
    const actor = c.actor, doc = c.token ?? actor?.getActiveTokens?.()[0]?.document;
    if (!actor || !doc || seen.has(actor.uuid) || unitDestroyed(actor) || !GROUND_UNITS.has(actor.type) || actor.flags?.['mech-foundry']?.burned === key) continue;
    seen.add(actor.uuid);
    const elev = unitElevation(actor, doc), hex = hexAt(tokenCenter(doc), terrainRegions(doc.parent));
    const still = movedThisTurn(actor).hexes === 0, wet = hex.water && hex.depth > 0 && !hex.ice;
    const burns = hex.fire && !wet && elev <= 1, pool = still && elev === 0 && !hex.paved && (hex.hazard || (hex.magma === 'liquid' && motiveOf(actor) !== 'hover'));
    if (!burns && !pool) continue;
    beginRecording();
    const rolls = [], results = [], notes = [], frags = [], out = { rolls, frags, notes };
    await writeDoc(actor, { 'flags.mech-foundry.burned': key });
    if (burns) {
      if (tracksHeat(actor)) notes.push(await addHeat(actor, 5, 'Standing in fire'));
      else { const r = await flames(actor, out); if (r) results.push(r); }
    }
    if (pool && !unitDestroyed(actor)) await (hex.hazard ? liquidDamage(actor, hex.depth, out) : magmaDamage(actor, out));
    await postCard(actor, 'The Ground', { results, notes, frags, icon: 'fa-fire' }, rolls);
  }
}

/** An Inferno IV missile: its hex and the six around it burn, and whoever is there takes 10 heat (or the flames). */
export async function firestorm(scene, p, out) {
  const px = sceneHexPixels(scene), caught = [];
  await changeGround(scene, p, 'fire', 1);
  out.notes.push('The hex and the six around it are on fire.');
  for (const doc of [...(scene.tokens ?? [])]) {
    const actor = doc.actor;
    if (!actor || !GROUND_UNITS.has(actor.type) || unitDestroyed(actor) || caught.includes(actor.uuid) || (flies(actor) && unitElevation(actor, doc) > 0)) continue;
    const c = tokenCenter(doc);
    if (Math.hypot(c.x - p.x, c.y - p.y) > px * 1.5) continue;
    caught.push(actor.uuid);
    if (tracksHeat(actor)) out.notes.push(`${doc.name || actor.name}: ${await addHeat(actor, 10, 'Inferno IV')}`);
    else await flames(actor, out);
  }
}

/** The bearing the wind blows towards when fires spread, or null when they don't (world setting). */
export function fireWind() {
  let v = 'off';
  try { v = game.settings.get("mech-foundry", "fireSpread"); } catch { /* not registered in tests */ }
  return v === 'off' || !Number.isFinite(Number(v)) ? null : Number(v);
}

/**
 * End Phase: each fire that burned at the start of the turn spreads downwind on
 * 9+, 60° to either side on 11+, or over a hex that doesn't catch on 12; woods,
 * fields and buildings burn. Its smoke drifts one hex downwind (GM's client).
 */
export async function spreadFires(combat, scene = combat?.scene ?? globalThis.canvas?.scene) {
  const wind = fireWind();
  if (!game.user.isGM || wind === null || !scene) return null;
  const px = sceneHexPixels(scene), regions = terrainRegions(scene), fires = regions.filter(r => r.terrain === 'fire');
  // Last turn's smoke has blown away.
  const old = [...(scene.regions ?? [])].filter(r => r.flags?.['mech-foundry']?.patch === 'lightSmoke').map(r => r.id).filter(Boolean);
  if (old.length) await scene.deleteEmbeddedDocuments("Region", old);
  if (!fires.length) return null;
  const rolls = [], notes = [], lit = [], near = (p) => lit.some(q => Math.hypot(p.x - q.x, p.y - q.y) < px * 0.9);
  const tryAt = async (p, tn, mod = 0) => {
    if (!onMap(p, scene) || near(p)) return false;
    const hex = hexAt(p, regions);
    if (!burnable(hex) || hex.snow) return false;
    const roll = await rolled("2d6"), need = tn + mod + (hex.jungle ? 1 : 0) - (hex.fields ? 1 : 0);
    rolls.push(roll);
    if (roll.total < need) return false;
    lit.push(p);
    notes.push(`The fire spreads ${need > 11 ? 'by flying sparks ' : ''}(${roll.total} vs ${need}+).`);
    return true;
  };
  const smoke = [];
  for (const f of fires) {
    const c = regionCentre(f.region);
    if (!c || Number(f.region.flags?.['mech-foundry']?.round) === Number(combat?.round)) continue; // lit this turn
    // Hex by hex from the middle to the first one outside it.
    const beyond = (deg) => { let p = c, n = 0; do { p = stepPoint(p, deg, 1, px); n++; } while (regionHas(f.region, p) && n < 60); return p; };
    const down = beyond(wind), burning = hexAt(down, regions).fire;
    if (!await tryAt(down, 9) && !burning) await tryAt(stepPoint(down, wind, 1, px), 9, 3);
    for (const side of [60, -60]) await tryAt(beyond(wind + side), 11);
    if (!smoke.some(q => Math.hypot(q.x - down.x, q.y - down.y) < px * 0.9)) smoke.push(down);
  }
  for (const p of lit) await changeGround(scene, p, 'fire');
  for (const p of smoke) if (onMap(p, scene)) await changeGround(scene, p, 'lightSmoke');
  if (notes.length) await postCard(null, 'Fires', { results: [], notes, icon: 'fa-fire' }, rolls);
  return { lit, smoke };
}
