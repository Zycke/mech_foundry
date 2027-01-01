/**
 * Squadrons of the quick air battle over the battle map (core rulebook, BFS:
 * Aerospace, "AA Fire", pp. 173-175).
 *
 * - One that gets through on an attack run has a token there until the End Phase: an unlinked
 *   one of the fighter it is made of, marked with the actor flag `wing` (its id in the
 *   combat flag `air.wings`). Ground units target it and fire as at any fighter
 *   overhead, against the Thrust value of its card instead of the side it shows.
 * - What a unit hits with all goes to one fighter of the squadron, each unit another one while there
 *   are enough. It is only noted (actor flag `flak`: { list: [{ id, name, damage, groups }] }); when the phase
 *   ends each fighter with the Threshold or more makes one Destroy Check for all of it (in a detailed battle the hits land on its armor and systems: tw-air-detail.mjs).
 */
import { aeroAngleMod, isAero, thrustValue } from "./tw-aero.mjs";
import { facingRotation } from "./tw-facing.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";

const num = (v) => Number(v) || 0;
/** The altitude attack runs are flown at. */
const RUN_ALTITUDE = 3;

/** The squadron this token's unit stands for (its id), or ''. */
export const wingOf = (actor) => actor?.flags?.['mech-foundry']?.wing || '';
/** The way a squadron flies over the battle map (0-5). */
export const wingHead = (w) => Number.isInteger(w?.head) ? w.head : num(w?.side) < 0 ? 4 : 1;

/** What the target's flying adds to a shot from the ground: a squadron's Thrust value, or the side a fighter shows. */
export function skyMod(actor, side) {
  if (!wingOf(actor)) return aeroAngleMod(actor, side);
  const value = thrustValue(actor.system);
  return value ? { label: 'Target\'s Thrust', value } : null;
}

// The unit whose shots are being resolved (this client).
let shooter = null;
export const flakFrom = (actor) => { shooter = actor ? { id: actor.uuid, name: actor.name } : null; };

/** Hits on a squadron: noted until the phase ends. Returns a card fragment. */
export async function wingHit(actor, groups) {
  const total = (groups ?? []).reduce((t, g) => t + Math.max(0, num(g)), 0), by = shooter ?? { id: '', name: '' };
  const list = (actor.flags['mech-foundry'].flak?.list ?? []).map(x => ({ ...x })), mine = list.find(x => x.id === by.id);
  const each = (groups ?? []).map(num).filter(g => g > 0);
  if (mine) { mine.damage += total; mine.groups = [...(mine.groups ?? []), ...each]; } else list.push({ ...by, damage: total, groups: each });
  const applied = total ? await writeDoc(actor, { 'flags.mech-foundry.flak': { list } }) : true;
  return { isMech: false, wing: total, groups: total ? [{ damage: total, facingLabel: 'one fighter' }] : [], applied, hasTarget: true, targetId: actor.uuid, targetName: actor.name };
}

const wingsOf = (combat) => combat?.flags?.['mech-foundry']?.air?.wings ?? {};
const docOf = (uuid) => (uuid && globalThis.fromUuidSync?.(uuid)) || null;

/** The company fighters a squadron is made of, those lost too. */
export const membersOf = (w) => (w?.members ?? []).map(docOf).filter(Boolean);
/** The squadron of this encounter a fighter flies with, or null. */
export const wingWith = (combat, actor) => Object.values(wingsOf(combat)).find(w => w?.uuid && !w.home && w.members?.includes(actor?.uuid)) ?? null;

/** Put a squadron over the battle map (GM), or move it there: along its heading through the middle, or through `at`. */
export async function placeWing(combat, id, at = null, { altitude = null } = {}) {
  const w = wingsOf(combat)[id], type = docOf(w?.uuid);
  if (!game.user.isGM || !type || !isAero(type)) return null;
  const near = [...(combat.combatants ?? [])].map(c => c.token).find(t => t?.parent), scene = near?.parent ?? combat.scene ?? globalThis.canvas?.scene;
  if (!scene?.createEmbeddedDocuments) return null;
  const { runLine, sceneRect } = await import("./tw-air-runs.mjs"), r = sceneRect(scene), head = wingHead(w), side = head * Math.PI / 3, hex = sceneHexPixels(scene);
  // Several fly side by side.
  const i = Object.entries(wingsOf(combat)).filter(([, x]) => x?.uuid && x.through).findIndex(([k]) => k === id), off = Math.ceil(Math.max(0, i) / 2) * (i % 2 ? 1 : -1) * 3 * hex;
  const line = runLine(scene, head, at ?? { x: r.x + r.w / 2 + Math.cos(side) * off, y: r.y + r.h / 2 + Math.sin(side) * off });
  const proto = type.prototypeToken?.toObject?.() ?? {}, size = num(scene.grid?.size) || 100, width = num(proto.width) || 1, height = num(proto.height) || 1, f = 0.12;
  const spot = { x: Math.round(line.a.x + (line.b.x - line.a.x) * f - width * size / 2), y: Math.round(line.a.y + (line.b.y - line.a.y) * f - height * size / 2), rotation: facingRotation(head) };
  const air = { combat: combat.id, q: 0, r: 0, head, done: '', trail: [], run: true, over: true, entering: false, line };
  const there = docOf(w.token);
  if (there) {
    await there.update(spot, { mfSystem: true });
    await there.actor?.update({ 'flags.mech-foundry.air': air, ...(altitude ? { 'system.flight.altitude': altitude } : {}) });
    return there;
  }
  const si = type.system.structuralIntegrity ?? {};
  const [doc] = await scene.createEmbeddedDocuments('Token', [{
    ...proto, ...spot, width, height, name: w.name, actorId: type.id, actorLink: false, hidden: false, disposition: num(w.side) < 0 ? -1 : 1, displayName: 30, // (its name when pointed at)
    ...(near?.level !== undefined ? { level: near.level } : {}), // (the scene level the others are on)
    delta: {
      system: { flight: { altitude: altitude ?? RUN_ALTITUDE, inAtmosphere: true }, structuralIntegrity: { value: num(si.max) || 1 }, conditions: { shutdown: false, outOfControl: false } },
      flags: { 'mech-foundry': { wing: id, air, flak: { list: [] } } }
    }
  }], { mfSystem: true });
  if (doc) await combat.update({ [`flags.mech-foundry.air.wings.${id}.token`]: doc.uuid });
  return doc ?? null;
}

/** Take squadrons' tokens off the map (GM): all of an encounter's, or those listed. `gone`: the encounter is deleted. */
export async function removeWings(combat, ids = null, { gone = false } = {}) {
  if (!game.user.isGM) return;
  for (const [id, w] of Object.entries(wingsOf(combat))) {
    if (!w?.token || (ids && !ids.includes(id))) continue;
    await docOf(w.token)?.delete?.();
    if (!gone) await combat.update({ [`flags.mech-foundry.air.wings.${id}.token`]: '' });
  }
}

/** What fire from the ground does to a squadron: `list` of { name, damage, groups }, one fighter each. Writes it. Returns { left, notes }, or null when there is nobody. */
export async function settleFlak(combat, id, list, rolls = []) {
  const { destroyCheck, firstMark, markFighter, quickEntries, wingRecord } = await import("./tw-air-quick.mjs"), { flakOn, writeBack } = await import("./tw-air-detail.mjs"), air = combat.flags?.['mech-foundry']?.air ?? {}, w = wingsOf(combat)[id];
  const e = quickEntries(combat).find(x => x.id === id), notes = [];
  let marks = null;
  if (air.detail && e?.planes) { const r = await flakOn(e, list, { space: !!air.space && !w.low, firstMark }); notes.push(...r.notes); marks = r.marks; }
  if (!e || !(marks ?? e.list).length) return null;
  if (marks) { if (e.real) for (const x of marks) await writeBack(x); }
  else {
    const damage = e.list.map(() => 0), first = firstMark(damage.length), down = [];
    list.forEach((x, i) => { damage[(first + i) % damage.length] += x.damage; });
    for (const [i, x] of e.list.entries()) {
      const d = damage[i];
      if (!d) continue;
      const c = await destroyCheck(x.card, x.worn, d, rolls);
      notes.push(`${d} damage to ${x.actor ? x.name : 'one fighter'}: ${!c ? `under its Threshold of ${x.card.threshold}, ${x.actor ? 'only its armor suffers' : 'no effect'}` : `Destroy Check ${c.need}+, rolled ${c.total}: ${c.down ? 'shot down' : 'it holds together'}`}.`);
      if (c?.down) down.push(x); else { if (c) x.worn += 1; x.took = d; }
    }
    e.list = e.list.filter(x => !down.includes(x));
    e.planes = e.list.length;
    // (its record is made before its armor changes)
    e.record = wingRecord(e, w);
    for (const [i, x] of [...e.list, ...down].entries()) if (x.actor && (x.took || i >= e.planes)) await markFighter(x.actor, { down: down.includes(x), took: x.took });
  }
  const left = e.planes;
  notes.push(left ? `${left} of ${e.count} left.` : 'None are left.');
  await combat.update({ [`flags.mech-foundry.air.wings.${id}`]: { ...(e.record ?? wingRecord(e, wingsOf(combat)[id])), ...(left ? {} : { through: false }) } });
  return { left, notes };
}

/** The Destroy Checks for the ground fire at squadrons this phase (GM). */
export async function flakChecks(combat) {
  if (!game.user.isGM) return;
  const { postCard } = await import("./tw-falls.mjs");
  for (const [id, w] of Object.entries(wingsOf(combat))) {
    const actor = docOf(w?.token)?.actor, list = (actor?.flags?.['mech-foundry']?.flak?.list ?? []).filter(x => x.damage > 0), rolls = [];
    if (!list.length) continue;
    beginRecording();
    await actor.update({ 'flags.mech-foundry.flak': { list: [] } });
    const r = await settleFlak(combat, id, list, rolls);
    if (!r) continue;
    await postCard(actor, 'Ground Fire', { who: `${list.map(x => x.name).filter(Boolean).join(', ') || 'Ground units'} → ${w.name}`, results: [], notes: r.notes, icon: 'fa-jet-fighter' }, rolls);
    if (!r.left) await removeWings(combat, [id]);
  }
}
