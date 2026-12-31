/**
 * Aerospace units that come down for good (Total Warfare pp. 81-82, 90).
 *
 * - A crash does 2D6 x 10 x velocity to the craft, in groups of ten. Out of control, a DropShip is simply gone. Over the battle map it tumbles on for 2D6 moves of
 *   8 hexes; off the map it is lost, else whoever is in its way takes half of that unless they get clear (1-2 on 1D6, infantry 1-3).
 * - Units aboard: lost with a ship that is destroyed in the air or in a crash; when it survives a crash, or is destroyed on the ground, each gets out on a 1-2.
 *   The GM is asked before anything is written off. Flag `wreck` { how: 'crash' | '', asked } on the craft.
 */
import { airBattle, airState, fieldHexes } from "./tw-air.mjs";
import { aboard } from "./tw-space.mjs";
import { askForm } from "./form-dialog.mjs";
import { beginRecording, writeDoc, writeToken } from "./gm-relay.mjs";
import { digCrater, loseUnit } from "./tw-ground.mjs";
import { carryOut, displacement, displacementCards, flies, mapOf, onMap, stepPoint } from "./tw-displace.mjs";
import { collapseBuilding, currentCF, damageBuilding } from "./tw-buildings.mjs";
import { attachment, resolvePlatoonHit } from "./tw-infantry.mjs";
import { fiveGroups, postCard } from "./tw-falls.mjs";
import { groundToken } from "./tw-air-runs.mjs";
import { hexAt, inTheOpen, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { landedToken, letOut, ridersAboard, standAt, winged } from "./tw-landed.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { rollPunchLocation } from "./tw-physical.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { isShip, landed } from "./tw-ship.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t), CRAFT = ['naval_ship', 'small_craft'], TROOPS = ['infantry', 'battle_armor'];

/* ---------------- Crashes ---------------- */

/** Where it hits: { p, off (the map), heading }, or null when it isn't over the battle map. */
async function crashSite(actor, scene, rolls) {
  const at = airState(actor), b = airBattle();
  if (!scene || !at || !(b.space ? at.q === 0 : fieldHexes(scene).some(h => h.q === at.q && h.r === at.r))) return null;
  const px = sceneHexPixels(scene), token = groundToken(actor), r = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: num(scene.width), height: num(scene.height) }, n = await new Roll("2d6").evaluate(), way = await new Roll(`${n.total}d6`).evaluate();
  rolls.push(n, way);
  let p = token?.parent === scene ? tokenCenter(token) : { x: r.x + r.width / 2, y: r.y + r.height / 2 }, heading = num(at.head) * 60;
  for (const { result } of way.dice[0]?.results ?? []) { p = stepPoint(p, heading, 8, px); heading = (heading + [-120, -60, 0, 0, 60, 120][result - 1] + 360) % 360; }
  return { p, heading, off: !onMap(p, scene) };
}
/** Everybody where it comes down. `points`: what the craft took. */
async function underneath(actor, scene, { p, heading }, points, out) {
  const { rolls, notes, frags } = out, px = sceneHexPixels(scene), big = isShip(actor), regions = terrainRegions(scene), hexes = [p, ...(big ? [0, 60, 120, 180, 240, 300].map(d => stepPoint(p, d, 1, px)) : [])];
  for (const rec of regions.filter(x => x.terrain === 'building' && currentCF(x) > 0)) if (hexes.some(h => rec.region.polygonTree?.testPoint?.(h) ?? false)) {
    const cf = currentCF(rec), b = await damageBuilding(rec, big ? cf : points);
    notes.push(b.collapsed ? `${rec.region?.name || 'A building'} is brought down.` : `${rec.region?.name || 'A building'} takes ${b.dealt} (CF ${b.before} → ${b.after}).`);
    if (b.collapsed) out.collapses.push({ uuid: rec.behavior?.uuid, cfBefore: cf });
  }
  for (const doc of [...(scene.tokens ?? [])]) {
    const a = doc.actor, c = tokenCenter(doc), d = Math.hypot(c.x - p.x, c.y - p.y) / px;
    if (!a || a.uuid === actor.uuid || d > (big ? 1.5 : 0.7) || ['character', 'npc', 'company', 'installation'].includes(a.type) || attachment(a) || unitDestroyed(a) || (num(a.system.flight?.altitude) > 0) || (flies(a) && unitElevation(a, doc) > 0)) continue;
    const name = doc.name || a.name, r = await new Roll("1d6").evaluate(), troops = TROOPS.includes(a.type), clear = r.total <= (troops ? 3 : 2), half = Math.floor(points / 2), under = d <= 0.7;
    rolls.push(r);
    if (under && big && a.type !== 'mech') { await loseUnit(a); notes.push(`${name} is right underneath, and gone.`); continue; }
    if (clear) notes.push(`${name} gets out of the way (${r.total}).`);
    else if (a.type === 'infantry') frags.push({ title: `${name}: ${half} damage`, ...await resolvePlatoonHit(a, { dv: half, cls: 'ae', clear: inTheOpen(hexAt(c, regions)) }, rolls) });
    else frags.push({ title: `${name}: ${half} damage`, ...await resolveDamageAgainst(a, 'front', fiveGroups(half), rolls, name, { noIntercept: true, ...(a.type === 'mech' ? { locationRoller: rollPunchLocation } : {}) }) });
    if (under && !unitDestroyed(a)) { const m = displacement(a, doc, (heading + 180) % 360, mapOf(doc), { offsets: [0, 60, -60, 120, -120, 180] }); if (m.moves) out.moves.push(await carryOut(m.moves, { notes, rolls })); }
  }
  if (big) { const base = hexAt(p, regions).level; await digCrater(scene, p, { radius: 1, sink: 2, to: base - 2 }); notes.push('It leaves a crater two levels deep.'); }
}
/** It flies into the ground. Returns { points, lost, site }. */
export async function crash(actor, scene = globalThis.canvas?.scene) {
  beginRecording();
  const out = { rolls: [], notes: [], frags: [], collapses: [], moves: [] }, { rolls, notes, frags } = out, big = isShip(actor), v = num(actor.system.flight?.velocity) || 2, loose = !!actor.system.conditions?.outOfControl, token = groundToken(actor);
  const site = await crashSite(actor, scene, rolls), r = await new Roll("2d6").evaluate(), points = r.total * 10 * v;
  rolls.push(r);
  notes.push(`${actor.name} flies into the ground at velocity ${v}: ${points} points.`);
  await writeDoc(actor, { 'flags.mech-foundry.wreck': { how: 'crash', asked: false }, 'system.flight.altitude': 0, 'system.flight.inAtmosphere': false }); // (no Control Rolls for this damage)
  const gone = site?.off || (big && loose);
  if (gone) await loseUnit(actor); else frags.push({ title: `${actor.name}: ${points} damage`, ...await resolveDamageAgainst(actor, winged(actor) ? 'front' : 'rear', Array(points / 10).fill(10), rolls, actor.name, { noPSR: true, noIntercept: true }) });
  if (site?.off) notes.push('It goes down away from the battle map, and is lost.');
  else if (site) {
    await underneath(actor, scene, site, points, out);
    if (token?.parent === scene && unitDestroyed(actor)) { const c = tokenCenter(token); await writeToken(token, { x: Math.round(token.x + site.p.x - c.x), y: Math.round(token.y + site.p.y - c.y) }); }
  }
  const lost = unitDestroyed(actor);
  await writeDoc(actor, { 'system.flight.inAtmosphere': true });
  if (lost) notes.push(`${actor.name} is destroyed.`);
  else {
    await writeDoc(actor, { 'system.crits': { ...actor.system.crits, landingGear: true }, 'system.conditions': { ...actor.system.conditions, outOfControl: false } });
    notes.push(site ? `${actor.name} stays in one piece where it came down.` : `${actor.name} stays in one piece, on the ground somewhere away from the battle map.`);
    if (site) await standAt(actor, scene, site.p, site.heading, { crater: big });
  }
  if (lost || !site) await writeDoc(actor, { 'flags.mech-foundry.air': { ...(airState(actor) ?? {}), combat: '' }, 'system.flight.velocity': 0 });
  await postCard(actor, 'Crash', { results: [], notes, frags, icon: 'fa-plane-slash' }, rolls);
  for (const c of out.collapses) await collapseBuilding(c.uuid, { cfBefore: c.cfBefore, scene });
  for (const m of out.moves) await displacementCards(m);
  return { points, lost, site };
}

/* ---------------- Whoever is aboard ---------------- */

/** Ask the GM what becomes of the units aboard, and do it. `how`: 'air' (all lost), 'crash' (it survived) or 'ground': each gets out on a 1-2. */
export async function askLoss(craft, how, riders = [...ridersAboard(craft, landedToken(craft)?.parent ?? globalThis.canvas?.scene), ...(isShip(craft) ? aboard(craft) : [])]) {
  if (!riders.length) return null;
  const rows = [];
  for (const a of riders) { const r = how === 'air' ? null : (await new Roll("1d6").evaluate()).total; rows.push({ a, r, out: r === null || r > 2 }); }
  const r = await askForm({ title: `${craft.name}: units aboard`, label: 'Write them off', icon: 'fa-solid fa-skull-crossbones', content: `<div class="mf-recover mf-deploy"><p><b>${esc(craft.name)}</b> ${{ air: 'is destroyed. By the rules everybody aboard is lost with it.', crash: 'has survived a crash. By the rules each unit aboard is lost on a 3 or more.', ground: 'is destroyed on the ground. Each unit aboard gets out on a 1 or 2, as from a crash.' }[how]}</p><h4>Lost</h4>
      ${rows.map((x, i) => `<label class="row"><input type="checkbox" name="u_${i}" ${x.out ? 'checked' : ''} /><span><b>${esc(x.a.name)}</b>${x.r === null ? '' : ` <small>rolled ${x.r}${x.out ? '' : ', gets out'}</small>`}</span></label>`).join('')}
      <p class="tw-hint">Untick whoever you want to spare. Cancel leaves everybody as they are; crews and passengers without a unit of their own stay in your hands.</p></div>`,
    read: (f) => rows.map((x, i) => ({ ...x, out: !!f[`u_${i}`]?.checked })) });
  if (!r) return null;
  const lost = r.filter(x => x.out).map(x => x.a), safe = r.filter(x => !x.out).map(x => x.a), token = landedToken(craft);
  for (const a of lost) await loseUnit(a);
  const walk = how === 'ground' && token ? await letOut(token, safe.filter(a => !['aerospace_fighter', 'small_craft'].includes(a.type))) : [];
  await postCard(craft, 'Units aboard', { results: [], notes: [lost.length ? `Lost with ${craft.name}: ${lost.map(a => a.name).join(', ')}.` : '', walk.length ? `Out of the wreck: ${walk.map(a => a.name).join(', ')}.` : safe.length ? `Unharmed: ${safe.map(a => a.name).join(', ')}.` : ''].filter(Boolean), icon: 'fa-skull-crossbones' }, []);
  return { lost, safe };
}
/** Has something happened to a craft that its passengers feel? */
async function check(actor) {
  const w = actor.flags?.['mech-foundry']?.wreck ?? {}, dead = unitDestroyed(actor);
  if (!dead && !w.how) { if (w.asked) await writeDoc(actor, { 'flags.mech-foundry.wreck': { how: '', asked: false } }); return; }
  if (dead && w.asked) return;
  await writeDoc(actor, { 'flags.mech-foundry.wreck': { how: '', asked: dead } });
  await askLoss(actor, dead ? w.how === 'crash' || !landed(actor) ? 'air' : 'ground' : 'crash');
}
export function registerCrashes() {
  const waiting = new Map();
  Hooks.on('updateActor', (actor, changes) => {
    if (!CRAFT.includes(actor.type) || !game.users.activeGM?.isSelf || !(foundry.utils.hasProperty(changes, 'system.structuralIntegrity') || foundry.utils.hasProperty(changes, 'flags.mech-foundry.wreck'))) return;
    // Once the attack that did it is all written down.
    clearTimeout(waiting.get(actor.uuid));
    waiting.set(actor.uuid, setTimeout(() => { waiting.delete(actor.uuid); check(actor).catch(e => console.error('Mech Foundry | units aboard', e)); }, 900));
  });
}
