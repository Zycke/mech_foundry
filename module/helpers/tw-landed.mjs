/**
 * DropShips, small craft and fighters on the battle map (Total Warfare pp. 57, 78, 86-91, 110, 249-250).
 *
 * - Fighters and small craft cover one hex, need a strip of 8 hexes or come straight down (2 harder), have no exhaust to speak of, and fire 2 worse from
 *   the ground. They land from altitude 1 over the battle map, and lift off onto the air map.
 * - A DropShip comes down the air map to altitude 1 (tw-air.mjs). There she shows where she means to land (state `site`; that everybody sees the very spot is a
 *   house rule), and in her next turn she lands there in place of her flight.
 * - A landed DropShip covers a hex and the six around it. Flag `landed` { scene, round, crater, mounted (the round a unit last came aboard) }.
 * - Landing: a Control Roll by the ground, her speed and her damage; failed, 10 points for each point. Round ships come straight down, those with wings need a
 *   strip 15 hexes long and 3 wide. Lifting off straight up takes a roll too. Her exhaust burns everybody around, friend or foe.
 * - She is an immobile target (-4), and fires 2 better; every weapon by itself, with its ranges on the ground. A round ship stands on her tail: the weapons of
 *   a side cover half the map, those in her nose only reach what flies, those aft only who is right under her. She can't be seen through.
 * - 'Mechs, vehicles and ProtoMechs come and go through her doors, one a door each turn, for half their Walking MP; a door breaks on a 2.
 */
import { rolled } from "./dice.mjs";
import { airBattle, airState, altitudeOf, fieldHexes, hasFlown, hovers, inSpace, zoneOf } from "./tw-air.mjs";
import { controlRoll, controlRollMods } from "./tw-aero-flight.mjs";
import { aeroAngleMod, aeroAttackMods, isAero, safeThrust, conventional, hangs, vstol } from "./tw-aero.mjs";
import { blast } from "./tw-artillery.mjs";
import { collapseBuilding, currentCF, damageBuilding } from "./tw-buildings.mjs";
import { bayList, VEHICLE_CUBICLE_TYPES } from "./cargo.mjs";
import { withClearView } from "./clear-view.mjs";
import { askForm } from "./form-dialog.mjs";
import { digCrater } from "./tw-ground.mjs";
import { landingMarks } from "./tw-landing-marks.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { groundNumber, groundShot, hitChance, resolveDamageAgainst } from "./tw-combat.mjs";
import { attackSide, facingRotation, inArc, relativeAngle, tokenFacing, weaponArc } from "./tw-facing.mjs";
import { postCard } from "./tw-falls.mjs";
import { liveTroopers } from "./tw-infantry.mjs";
import { findWeapon, weaponEntry } from "./megamek-import.mjs";
import { autoAttackMods, movedThisTurn, terrainMods } from "./tw-movement.mjs";
import { movementLimit } from "./tw-phase.mjs";
import { measureHexes, sceneHexPixels } from "./tw-scale.mjs";
import { arcLabel, attackValue, bayBlock, isDefensive, isDropShip, isShip, landed, rounded, volleyOf, weaponsOf } from "./tw-ship.mjs";
import { skillMod } from "./tw-skills.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { hexAt, mapAttackTerrain, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { endTurn } from "./tw-phase-lock.mjs";
import { energyGun, runLine, runNumber, settleToken, skyShot } from "./tw-air-runs.mjs";
import { onMap, stepPoint } from "./tw-displace.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, m) => t + num(m.value), 0), esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const winged = (ship) => !isShip(ship) || ship.system?.shipType === 'dropship_aerodyne';
/** Hexes of strip it needs to come down. */
const rollOut = (ship) => isShip(ship) ? 15 : vstol(ship) ? 5 : 8, takeOffRun = (ship) => vstol(ship) ? 10 : 20;
/** Her token on the map she stands on. */
export const landedToken = (ship, scene = globalThis.canvas?.scene) => { const l = landed(ship); return l && scene?.id === l.scene ? [...(scene.tokens ?? [])].find(t => t.actor === ship || t.actor?.uuid === ship.uuid) ?? null : null; };

/* ---------------- The ground ---------------- */

/** The seven hexes she covers, about a point. */
export const footprint = (p, px, ship = null) => ship && !isShip(ship) ? [p] : [p, ...[0, 60, 120, 180, 240, 300].map(d => stepPoint(p, d, 1, px))];
/** What a landing on these hexes adds: only the worst of it counts (Landing Modifiers Table). */
export function groundUnder(points, regions, { vertical = true, field = '' } = {}) {
  if (field) return { ...{ manned: { label: 'A friendly airfield, manned', value: -2 }, friendly: { label: 'A friendly airfield', value: -1 }, hostile: { label: 'An unfriendly airfield', value: 1 } }[field], gear: false };
  let worst = { label: 'Pavement', value: 0, gear: false };
  const levels = points.map(p => hexAt(p, regions)), base = levels[0]?.level ?? 0;
  for (const h of levels) {
    const list = [h.woods === 'heavy' || h.woods === 'ultra' ? ['Heavy woods', 5] : h.woods ? ['Light woods', 4] : null, h.rough || h.rubble ? ['Rough ground', 3, true] : null, h.water ? ['Water', 3] : null, !vertical && h.building ? ['Buildings', 3] : null, !vertical && h.level !== base ? ['Uneven ground', 3] : null, h.paved ? ['Pavement', 0] : ['Clear ground', 2]].filter(Boolean);
    for (const [label, value, gear] of list) if (value > worst.value) worst = { label, value, gear: !!gear };
  }
  return vertical ? { ...worst, value: Math.floor(worst.value / 2) } : worst;
}
/** What a landing takes. `o`: { velocity, vertical, short (a runway too short) }. */
export function landingMods(ship, ground, { velocity = 1, vertical = true, short = false } = {}) {
  const c = ship.system.crits ?? {}, full = num(ship.system.movement?.safeThrust ?? ship.system.thrust?.safe), safe = safeThrust(ship.system);
  return [{ label: ground.label, value: ground.value }, { label: `Velocity ${velocity}`, value: Math.max(0, velocity - (vertical ? 1 : 2)) }, { label: 'Landing gear damaged', value: c.landingGear ? 5 : 0 }, { label: 'Thrusters damaged', value: num(c.thrusterLeft) + num(c.thrusterRight) ? 4 : 0 }, { label: 'Nose armor gone', value: winged(ship) && num(ship.system.armor?.nose?.value) <= 0 ? 2 : 0 },
    { label: 'No thrust', value: safe <= 0 ? winged(ship) ? 4 : 8 : 0 }, { label: 'Half her thrust gone', value: safe > 0 && safe * 2 <= full ? 2 : 0 }, { label: 'The strip is too short', value: short ? 2 : 0 }, { label: 'Straight down, with wings', value: vertical && !isShip(ship) && !conventional(ship) ? 2 : 0 }].filter(m => m.value);
}
/** What lifting off straight up takes. */
export function liftMods(ship, { pad = false } = {}) {
  const c = ship.system.crits ?? {};
  return [{ label: 'Landing gear damaged', value: c.landingGear ? 1 : 0 }, { label: 'Thrusters damaged', value: num(c.thrusterLeft) + num(c.thrusterRight) ? 3 : 0 }, { label: 'Out of a crater', value: landed(ship)?.crater ? 3 : 0 }, { label: 'From a landing pad', value: pad ? -1 : 0 }, { label: 'With wings', value: winged(ship) ? 2 : 0 }].filter(m => m.value);
}
/** Clear hexes in a row from a point, up to `most`: no buildings, no change of level, no units (a DropShip's strip is three hexes wide). `why`: what ends it. */
function clearWay(scene, p, heading, most, craft = null) {
  const px = sceneHexPixels(scene), regions = terrainRegions(scene), base = hexAt(p, regions).level, points = [], wide = craft && !isShip(craft) ? 0.75 : 1;
  for (let i = 1; i <= most; i++) {
    const at = stepPoint(p, heading, i, px), h = hexAt(at, regions), unit = [...(scene.tokens ?? [])].find(t => t.actor && t.actor !== craft && !t.hidden && Math.hypot(tokenCenter(t).x - at.x, tokenCenter(t).y - at.y) <= wide * px);
    const why = h.building ? 'a building' : h.level !== base ? `${h.level > base ? 'higher' : 'lower'} ground` : unit ? unit.name || unit.actor.name : '';
    if (why) return { points, why };
    points.push(at);
  }
  return { points, why: '' };
}
export const strip = (scene, p, heading, most, skip = null) => clearWay(scene, p, heading, most, skip).points;

/* ---------------- Exhaust ---------------- */

const EXHAUST = [12, 10, 8, 6, 4, 2];
/** Its dice, from the hexes next to her outwards (two hexes from her middle on). */
const flames = (ship) => !isShip(ship) ? [] : winged(ship) ? EXHAUST.slice(1) : EXHAUST;
/** Is a point behind her (her facing, in hexsides)? */
const astern = (p, facing, c) => Math.abs(((relativeAngle(p, facing, c) + 360) % 360) - 180) <= 60;
/** Her exhaust: 12D6 in the hexes next to a round ship, 2D6 less for each further out; one with wings a hex less far. `rear`: only behind her (her facing, in hexsides). */
async function exhaust(ship, scene, p, { rolls, notes, frags, rear = null }) {
  if (!isShip(ship)) return [];
  const table = [0, 0];
  for (const n of flames(ship)) { const r = await rolled(`${n}d6`); rolls.push(r); table.push(r.total); }
  const only = rear === null ? null : (c) => astern(p, rear, c);
  const out = await blast(scene, p, { damage: table[2], falloff: 0, radius: table.length - 1, table, only }, { rolls, notes, frags, skip: ship.uuid });
  return out.collapses ?? [];
}
/** Who her exhaust would reach: [{ t (token), name, hexes (from her middle), dice }]. `rear`: only behind her (her facing, in hexsides). */
export function inTheExhaust(ship, scene, p, rear = null) {
  const px = sceneHexPixels(scene), table = flames(ship), far = isShip(ship) ? table.length + 1 : 0;
  return [...(scene.tokens ?? [])].filter(t => t.actor && !t.flags?.['mech-foundry']?.falling && t.actor !== ship && t.actor.uuid !== ship.uuid && !['character', 'npc', 'company', 'installation'].includes(t.actor.type) && !(num(t.actor.system.flight?.altitude) > 0) && !unitDestroyed(t.actor) && (rear === null || astern(p, rear, tokenCenter(t))))
    .map(t => { const c = tokenCenter(t), hexes = Math.max(0, Math.ceil(Math.max(0, Math.hypot(c.x - p.x, c.y - p.y) - (isShip(t.actor) && landed(t.actor) ? px : 0)) / px - 0.5)); return { t, name: t.name || t.actor.name, hexes, dice: table[hexes - 2] ? `${table[hexes - 2]}D6` : '' }; }).filter(x => x.hexes <= far).sort((a, b) => a.hexes - b.hexes);
}
/** What tw-landing-marks.mjs draws. `heading` in degrees; `lane` { heading, need, clear, why }: the hexes beyond the one it stands on; `rear` in hexsides. */
export function landingPicture(ship, scene, p, { heading = 0, lane = null, rear = null, odds = null } = {}) {
  const px = sceneHexPixels(scene), big = isShip(ship), size = num(scene.grid?.size) || 100;
  return { p, px, odds, hull: (big ? 1.5 : 0.5) * px, heading, rear: rear === null ? null : (rear * 60 + 180) % 360, rings: flames(ship).map((n, i) => ({ dice: `${n}D6`, outer: (i + 2.5) * px })),
    lane: lane ? { ...lane, width: (big ? 3 : 1) * px, text: laneText(lane) } : null,
    units: inTheExhaust(ship, scene, p, rear).filter(x => x.dice).map(x => ({ ...tokenCenter(x.t), r: Math.max(num(x.t.width) || 1, num(x.t.height) || 1) * size / 2 + px * 0.12, name: x.name, dice: x.dice })) };
}
/** "8 of 8 hexes clear" / "4 of 8 hexes clear, Atlas in the way". */
const laneText = (l) => { const own = l.own ?? 1; return `${l.clear + own} of ${l.need + own} hexes clear${l.clear < l.need ? `, ${l.why} in the way` : ''}`; };

/* ---------------- Landing ---------------- */

/** Take a token off the map. `keep`: its place in the encounter stays. */
async function takeOff(doc, { keep = false } = {}) {
  const actor = doc.actor, combat = game.combat, side = num(doc.disposition), was = [...(combat?.combatants ?? [])].find(c => c.tokenId === doc.id || c.token === doc);
  await doc.delete();
  if (keep && was && combat && ![...combat.combatants].some(c => c.actor?.uuid === actor.uuid)) await combat.createEmbeddedDocuments('Combatant', [{ actorId: actor.id, name: actor.name, img: actor.img, ...(Number.isFinite(was.initiative) ? { initiative: was.initiative } : {}), flags: { 'mech-foundry': { side } } }]);
}
const mayPlace = () => game.user.isGM || !!game.user.can?.('TOKEN_CREATE');
/** Put her token there, three hexes across. */
export async function standAt(ship, scene, p, heading, { crater = false, side = null } = {}) {
  const px = sceneHexPixels(scene), size = num(scene.grid?.size) || 100, across = 3 * px / size, big = isShip(ship), old = [...(scene.tokens ?? [])].find(t => t.actor === ship || t.actor?.uuid === ship.uuid), wide = num(old?.width) || num(ship.prototypeToken?.width) || 1, tall = num(old?.height) || num(ship.prototypeToken?.height) || 1, data = { ...(big ? { x: Math.round(p.x - 1.5 * px), y: Math.round(p.y - 1.5 * px), width: across, height: across } : { x: Math.round(p.x - wide * size / 2), y: Math.round(p.y - tall * size / 2) }), rotation: facingRotation(heading / 60), elevation: 0 };
  await writeDoc(ship, { 'flags.mech-foundry.landed': { scene: scene.id, round: num(game.combat?.round), crater, mounted: 0 }, 'flags.mech-foundry.air': { combat: '', site: null, line: null, over: false }, 'system.flight.velocity': 0, 'system.flight.altitude': 0, 'system.flight.inAtmosphere': true, 'system.conditions': { ...ship.system.conditions, outOfControl: false } });
  if (old) { await old.update(data, { mfSystem: true }); return old; }
  const more = { ...data, actorLink: true, disposition: side ?? num(ship.prototypeToken?.disposition), hidden: false, lockRotation: false }, token = (await ship.getTokenDocument(more, { parent: scene })).toObject();
  delete token._id;
  const [made] = await scene.createEmbeddedDocuments('Token', [{ ...token, ...more, actorId: ship.id }]);
  if (made && game.combat && ![...game.combat.combatants].some(c => c.actor?.uuid === ship.uuid)) await game.combat.createEmbeddedDocuments('Combatant', [{ tokenId: made.id, sceneId: scene.id, actorId: ship.id, name: ship.name, img: ship.img }]);
  return made;
}
/** Do a part of a landing. Whatever goes wrong with one part is said on the card and doesn't stop the others. */
async function part(what, notes, fn) {
  try { return await fn(); }
  catch (e) { console.error(`Mech Foundry | landing: ${what}`, e); notes.push(`Something went wrong with ${what} (${esc(e?.message ?? e)}): see to it by hand.`); return null; }
}
/**
 * Nose up, on her drive: a winged DropShip that needs less of a strip (Total Warfare p. 87). A Control Roll, 4 harder; made, a hex less for each point, half at the
 * least. Failed by up to 4 she needs all of it, or breaks off; by 5 it is 1 harder; by more she needs 20 hexes, takes 20 damage and breaks her gear, and it is 2 harder.
 * Returns { need, plus, off (she breaks off) }.
 */
async function noseUp(ship, clear, { rolls, notes, frags, results }) {
  const r = await controlRoll(ship, 'Nose up', [{ label: 'Nose up', value: 4 }], rolls), full = rollOut(ship), mof = num(r.mof);
  results.push(r);
  if (r.success) { const need = Math.max(Math.ceil(full / 2), full - (r.total - r.tn)); notes.push(`Nose up: she needs ${need} hexes.`); return { need, plus: 0 }; }
  if (mof >= 6) {
    await writeDoc(ship, { 'system.crits': { ...ship.system.crits, landingGear: true } });
    frags.push({ title: `${ship.name}: 20 damage`, ...await resolveDamageAgainst(ship, 'front', [20], rolls, ship.name, {}) });
    notes.push('The nose comes down hard: she has to land, needs 20 hexes, and her landing gear is damaged.');
    return { need: 20, plus: 2 };
  }
  if (mof === 5) { notes.push('She has to land, and is hard to hold.'); return { need: full, plus: 1 }; }
  const off = clear < full && !await foundry.applications.api.DialogV2.confirm({ window: { title: `Land ${ship.name}` }, content: `<p>She didn't slow down enough: she needs all ${full} hexes, and ${clear} are clear.</p><p>Land all the same (2 harder)? If not, she breaks off and can try again next turn.</p>`, rejectClose: false });
  notes.push(off ? 'She didn\'t slow down enough, and breaks off.' : `She didn't slow down enough: she needs all ${full} hexes.`);
  return { need: full, plus: 0, off };
}
/** Land at a point. `o`: { heading (degrees), velocity, field, short, there (no roll), nose (a winged DropShip's shorter landing) }. */
export async function touchDown(ship, scene, p, { heading = 0, velocity = 1, field = '', short = false, there = false, side = null, nose = false, vertical = !winged(ship) } = {}) {
  const px = sceneHexPixels(scene), regions = terrainRegions(scene), big = isShip(ship), hexes = footprint(p, px, ship), under = inTheExhaust(ship, scene, p).filter(x => x.hexes <= (big ? 1 : 0));
  if (under.length) { ui.notifications.warn(big ? `${under.map(x => x.name).join(', ')}: right under her, and nothing would be left of them. Move them, or land somewhere else.` : `${under.map(x => x.name).join(', ')} stands there.`); return null; }
  const paved = !!field || hexAt(p, regions).paved, crater = big && vertical && !paved && !hexAt(p, regions).water;
  if (there) { await standAt(ship, scene, p, heading, { crater: false, side }); await postCard(ship, 'Landed', { results: [], notes: [`${ship.name} stands on ${scene.name || 'the map'}.`], icon: 'fa-shuttle-space' }, []); return { success: true, placed: true }; }
  const points = vertical ? hexes : [...hexes, ...strip(scene, p, (heading + 180) % 360, rollOut(ship) - 1, ship)], ground = groundUnder(points, regions, { vertical, field });
  beginRecording();
  await writeDoc(ship, { 'system.flight.inAtmosphere': true });
  const rolls = [], notes = [], frags = [], before = [], loose = !!ship.system.conditions?.outOfControl;
  let plus = 0;
  if (nose && big && !vertical && !loose) {
    const clear = strip(scene, p, (heading + 180) % 360, 19, ship).length + 1, n = await noseUp(ship, clear, { rolls, notes, frags, results: before });
    if (n.off) {
      if (airState(ship)) await writeDoc(ship, { 'flags.mech-foundry.air': { ...airState(ship), done: currentTurnKey() ?? '' } });
      await postCard(ship, 'Landing', { results: before, notes, frags, icon: 'fa-plane-arrival' }, rolls);
      return { success: false, off: true };
    }
    short = clear < n.need; plus = n.plus;
  }
  const r = loose ? { label: 'Landing', mods: [], tn: 0, auto: 'out of control: automatic failure (margin 10)', success: false, mof: 10 } : await controlRoll(ship, 'Landing', [...landingMods(ship, ground, { velocity, vertical, short }), ...(plus ? [{ label: 'After raising her nose', value: plus }] : [])], rolls);
  if (!r.success) await part('her damage', notes, async () => { notes.push(`${big ? 'She' : 'It'} comes down hard.`); frags.push({ title: `${ship.name}: ${10 * r.mof} damage`, ...await resolveDamageAgainst(ship, vertical && big ? 'rear' : 'front', [10 * r.mof], rolls, ship.name, {}) }); });
  if (ground.gear) await part('the landing gear', notes, async () => { await writeDoc(ship, { 'system.crits': { ...ship.system.crits, landingGear: true } }); notes.push(`The rough ground damages ${big ? 'her' : 'its'} landing gear.`); });
  const fall = [];
  await part('the buildings under her', notes, async () => { for (const rec of regions.filter(x => x.terrain === 'building' && currentCF(x) > 0)) if (hexes.some(h => rec.region.polygonTree?.testPoint?.(h) ?? false)) { const cf = currentCF(rec); await damageBuilding(rec, cf); fall.push({ uuid: rec.behavior?.uuid, cfBefore: cf }); notes.push(`${rec.region?.name || 'A building'} is crushed under her.`); } });
  // Under a ship that comes straight down the ground sinks a level, and is no higher than its middle; nothing grows there any more.
  const base = hexAt(p, regions).level, woods = big && hexes.some(h => hexAt(h, regions).woods);
  if (crater || woods) await part('the ground', notes, async () => { await digCrater(scene, p, { radius: 1, ...(crater ? { to: base - 1 } : {}), rough: crater }); notes.push(`${woods ? 'Nothing is left of the woods under her. ' : ''}${crater ? 'She stands in a crater a level deep.' : ''}`.trim()); });
  if (big && !unitDestroyed(ship)) await part('her exhaust', notes, async () => { const near = inTheExhaust(ship, scene, p).filter(x => x.dice); notes.push(near.length ? `In her exhaust: ${near.map(x => `${x.name} (${x.dice})`).join(', ')}.` : 'Nobody was in her exhaust.'); fall.push(...await exhaust(ship, scene, p, { rolls, notes, frags })); });
  await part('her token', notes, () => standAt(ship, scene, p, heading, { crater, side }));
  const end = r.success ? `${ship.name} is down.` : unitDestroyed(ship) ? `${ship.name} breaks up on the ground.` : `${ship.name} is down, damaged.`;
  notes.push(end);
  try { await postCard(ship, 'Landing', { results: [...before, r], notes, frags, icon: 'fa-plane-arrival' }, rolls); }
  catch (e) {
    console.error('Mech Foundry | landing: the card', e);
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: ship }), rolls, content: `<p><b>Landing</b>: ${r.auto ? esc(r.auto) : `${r.total} against ${r.tn}+`}.</p>${notes.map(n => `<p>${esc(n)}</p>`).join('')}` });
  }
  ui.notifications[r.success ? 'info' : 'warn'](`${r.auto ? 'The landing fails by itself' : `Control Roll ${r.total} against ${r.tn}+`}. ${end}`);
  for (const c of fall) await part('a building', [], () => collapseBuilding(c.uuid, { cfBefore: c.cfBefore, scene }));
  return r;
}
/** What her pilot rolls against before anything about the ground: [{ label, value }]. */
const rollBasis = (ship) => [{ key: 'piloting', label: 'Piloting', value: num(skillMod(ship, 'piloting').value) }, ...controlRollMods(Object.create(ship, { system: { value: { ...ship.system, flight: { ...ship.system.flight, inAtmosphere: true } } } }))];
/** "Control Roll 8+ (42%)", and under it what makes it so. */
const oddsLine = (mods) => { const tn = sum(mods); return `<p class="roll">Control Roll <b>${tn > 12 ? 'more than 12' : `${Math.max(2, tn)}+`}</b> (${hitChance(tn)}%)</p><ul>${mods.map(m => `<li><span>${esc(m.label)}</span><b>${m.key === 'piloting' ? m.value : m.value > 0 ? `+${m.value}` : `−${Math.abs(m.value)}`}</b></li>`).join('')}</ul>`; };
/** Who is in the exhaust, and how hard it hits them. */
const caught = (near) => near.length ? `<p class="burn"><i class="fas fa-fire"></i> In her exhaust: ${near.slice(0, 8).map(x => `${esc(x.name)} (${x.dice || 'under her'})`).join(', ')}${near.length > 8 ? ` and ${near.length - 8} more` : ''}.</p>` : '';
/** Where a window leaves the map around a point free: on the other half of the screen. */
function beside(p) {
  const at = globalThis.canvas?.clientCoordinatesFromCanvas?.({ x: p.x, y: p.y }), wide = num(globalThis.innerWidth);
  return at && wide >= 1100 ? { left: at.x > wide / 2 ? 120 : wide - 740, top: 100 } : null;
}
const overField = (at) => fieldHexes().some(h => h.q === at.q && h.r === at.r);
/** Why a DropShip can't show now where she will come down, or ''. */
export function siteBlock(ship) {
  const at = airState(ship);
  return !at || inSpace(ship) || at.entering ? 'Not before she is on the air map.' : altitudeOf(ship) > 1 ? `At altitude 1 (she is at ${altitudeOf(ship)}).` : !overField(at) ? 'She isn\'t over the battle map.' : ship.system.conditions?.outOfControl ? 'She is out of control.' : '';
}
/** Choose the place, for everybody to see. She lands there in her next turn. */
export async function chooseSite(ship) {
  const why = siteBlock(ship), scene = canvas.scene, marks = landingMarks();
  if (why || !scene || !canvas.ready) return void ui.notifications.warn(why || 'Open the battle map first.');
  let at;
  try { at = await withClearView(() => pickSpot(ship, scene, marks, { regions: terrainRegions(scene), base: rollBasis(ship) }, 'where she will come down in her next turn. Everybody will see it')); } finally { marks.clear(); }
  if (!at) return null;
  const best = bestLanding(ship, scene, at), site = { x: Math.round(at.x), y: Math.round(at.y), scene: scene.id, heading: best.heading, key: currentTurnKey() ?? '' };
  await writeDoc(ship, { 'flags.mech-foundry.air': { ...airState(ship), site } });
  await settleToken(ship, hovers(ship) ? null : runLine(scene, airState(ship).head, site));
  const near = inTheExhaust(ship, scene, at).filter(x => x.dice);
  await postCard(ship, 'Coming down', { results: [], notes: [`${ship.name} is at altitude 1 and means to land where the rings are, in her next turn.`, near.length ? `In her exhaust as they stand: ${near.map(x => `${x.name} (${x.dice})`).join(', ')}.` : ''].filter(Boolean), icon: 'fa-plane-arrival' }, []);
  return site;
}
/** What everybody sees of it. */
export function sitePicture(ship, scene, site) {
  const o = landingOdds(ship, scene, site, { heading: num(site.heading) });
  return landingPicture(ship, scene, site, { ...o, odds: { tone: 'fair', lines: [`${ship.name} lands here`, site.key && site.key === currentTurnKey() ? 'Next turn' : 'This turn', `Now at altitude ${altitudeOf(ship)}: +${2 * altitudeOf(ship)} hexes to shoot at her`] } });
}
/** Why it can't land just now by the rules, or ''. */
export function landingBlock(craft) {
  if (!isAero(craft) && !isDropShip(craft)) return '';
  const at = airState(craft);
  if (!currentTurnKey()) return '';
  if (!at) return isDropShip(craft) && airBattle().on && airBattle().mode === 'fly' ? `${craft.name} isn't on the ${airBattle().space ? 'space' : 'air'} map: she flies down from there.` : '';
  if (inSpace(craft)) return airBattle().planet === null ? `${craft.name} is in space.` : `${craft.name} is still up in ${zoneOf(at) === 'space' ? 'orbit' : 'the atmosphere'}: first fly down off the bottom of the space map, then down to altitude 1 on the air map.`;
  if (at.entering) return `${craft.name} has to pick its place on the air map first.`;
  if (hasFlown(craft)) return 'It has flown this turn: landing takes the place of its flight.';
  if (altitudeOf(craft) > 1) return `It lands from altitude 1, and is at ${altitudeOf(craft)}.`;
  if (!overField(at)) return 'It isn\'t over the battle map.';
  if (!isDropShip(craft)) return '';
  return !at.site ? 'First show where she comes down. She lands there in her next turn.' : at.site.key === currentTurnKey() ? 'She has only just shown where she comes down: she lands there next turn.' : '';
}
const HEADINGS = [[0, 'the top'], [60, 'the upper right'], [120, 'the lower right'], [180, 'the bottom'], [240, 'the lower left'], [300, 'the upper left']];
/** What landing at a point takes: { vertical, heading, field, velocity, short, lane, mods, tn, all (the whole roll), block (why she can't at all) }. */
export function landingOdds(ship, scene, at, { vertical = !winged(ship), heading = 0, field = '', velocity = winged(ship) ? 2 : 1 } = {}, { regions = terrainRegions(scene), base = rollBasis(ship) } = {}) {
  const need = rollOut(ship), back = (heading + 180) % 360, way = vertical ? null : clearWay(scene, at, back, need - 1, ship);
  const ground = groundUnder([...footprint(at, sceneHexPixels(scene), ship), ...(way?.points ?? [])], regions, { vertical, field }), lane = way && { heading: back, need: need - 1, clear: way.points.length, why: way.why }, short = !!lane && lane.clear < lane.need, mods = landingMods(ship, ground, { velocity, vertical, short });
  return { vertical, heading, field, velocity, short, lane, mods, all: [...base, ...mods], tn: sum(base) + sum(mods) };
}
/** The heading with the best odds, then the longest strip: what landing there takes as the pilot would do it. */
export function bestLanding(ship, scene, at, known) {
  const one = (heading) => landingOdds(ship, scene, at, { heading }, known);
  return winged(ship) ? HEADINGS.map(([h]) => one(h)).reduce((a, b) => b.tn < a.tn || (b.tn === a.tn && b.lane.clear > a.lane.clear) ? b : a) : one(0);
}
/** Why it can't come down on that very spot, or ''. */
export function spotTaken(ship, scene, at) {
  if (!onMap(at, scene)) return 'That is off the map.';
  const under = inTheExhaust(ship, scene, at).filter(x => x.hexes <= (isShip(ship) ? 1 : 0));
  return under.length ? `${under.map(x => x.name).join(', ')} ${under.length === 1 ? 'is' : 'are'} right there.` : '';
}
/** The label at the pointer while the place is chosen: { tone, lines }. */
function spotLabel(ship, scene, at, o) {
  const why = spotTaken(ship, scene, at);
  if (why) return { tone: 'no', lines: [`Can't land: ${why}`] };
  const chance = hitChance(o.tn), hot = inTheExhaust(ship, scene, at).filter(x => x.dice).length;
  return { tone: chance >= 65 ? 'good' : chance >= 35 ? 'fair' : 'bad', lines: [`${o.tn > 12 ? 'More than 12' : `${Math.max(2, o.tn)}+`} · ${chance}%`, ...o.all.map(m => `${m.label} ${m.key === 'piloting' ? m.value : m.value > 0 ? `+${m.value}` : `−${Math.abs(m.value)}`}`), ...(o.lane ? [`Strip: ${laneText(o.lane)}`] : []), ...(hot ? [`${hot} in her exhaust`] : [])] };
}
/** Pick the place, and land. `turn`: its turn in the tracker is over with that. */
export async function landShip(ship, { turn = false } = {}) {
  const marks = landingMarks();
  try {
    const r = await withClearView(() => askLanding(ship, marks));
    if (turn && r && landed(ship) && !r.placed) await endTurn(ship);
    return r;
  } catch (e) {
    console.error('Mech Foundry | landing', e);
    ui.notifications.error(`${ship.name} couldn't land: ${e?.message ?? e}. Nothing was rolled unless a card says so. (F12 shows the details.)`);
    return null;
  } finally { marks.clear(); }
}
/** The user picks a place, the odds of the spot under the pointer in view. Null when they call it off. */
async function pickSpot(ship, scene, marks, known, what) {
  const { AOEHelper } = await import("./aoe-helper.mjs"), px = sceneHexPixels(scene), big = isShip(ship);
  let last = null;
  const track = (q) => { if (last && Math.hypot(q.x - last.x, q.y - last.y) < px / 8) return; last = q; const o = bestLanding(ship, scene, q, known); marks.draw(landingPicture(ship, scene, q, { ...o, odds: spotLabel(ship, scene, q, o) })); };
  for (;;) {
    const p = await AOEHelper._placeRegionInteractive({ name: ship.name, color: '#59e0d0', shape: { type: 'circle', x: 0, y: 0, radius: (big ? 1.5 : 0.5) * px }, track, hint: `Choose ${what[0].toLowerCase()}${what.slice(1)}. ${big ? 'The rings are her exhaust; the' : 'The'} label says what it takes. Nothing is rolled yet. Right-click or Escape to cancel.` });
    if (!p) return null;
    const why = spotTaken(ship, scene, p);
    if (!why) return { x: p.x, y: p.y };
    ui.notifications.warn(`${ship.name} can't land there. ${why}`); last = null;
  }
}
async function askLanding(ship, marks) {
  const scene = canvas.scene;
  if (!isDropShip(ship) && !isAero(ship)) return void ui.notifications.warn('Only DropShips, small craft and fighters can land.');
  if (landed(ship)) return void ui.notifications.warn(`${ship.name} has landed already.`);
  if (unitDestroyed(ship)) return void ui.notifications.warn(`${ship.name} is destroyed.`);
  if (!scene || !canvas.ready) return void ui.notifications.warn('Open the map she lands on first.');
  if (!mayPlace()) return void ui.notifications.warn('Landing puts her token on the map: ask the GM to do it, or for the right to create tokens.');
  const early = landingBlock(ship);
  if (early && !game.user.isGM) return void ui.notifications.warn(early);
  if (early && !await foundry.applications.api.DialogV2.confirm({ window: { title: `Land ${ship.name}` }, content: `<p>By the rules not yet. ${esc(early)}</p><p>Land all the same?</p>`, rejectClose: false })) return null;
  const big = isShip(ship), known = { regions: terrainRegions(scene), base: rollBasis(ship) };
  const site = airState(ship)?.site, taken = site?.scene === scene.id ? spotTaken(ship, scene, site) : '';
  if (taken) ui.notifications.warn(`${ship.name} can't come down where she meant to. ${taken} Choose another place.`);
  const at = site?.scene === scene.id && !taken ? { x: site.x, y: site.y } : await pickSpot(ship, scene, marks, known, `Where ${big ? 'she' : 'it'} comes to stand`);
  if (!at) { ui.notifications.info('Landing called off.'); return null; }
  const near = inTheExhaust(ship, scene, at), best = site && !taken ? num(site.heading) : bestLanding(ship, scene, at, known).heading;
  const work = (f) => landingOdds(ship, scene, at, { vertical: big ? !winged(ship) : f.way?.value === 'down', heading: num(f.heading?.value), field: f.field?.value ?? '', velocity: Math.max(0, num(f.velocity?.value)) }, known);
  const r = await askForm({ title: `Land ${ship.name}`, label: 'Land', icon: 'fa-solid fa-plane-arrival', position: beside(at), content: `<div class="tw-attack-dialog mf-landing">${big ? '' : `<div class="form-group"><label>How</label><select name="way"><option value="roll">Down a strip</option>${hangs(ship) ? `<option value="down">Straight down${conventional(ship) ? '' : ' (2 harder)'}</option>` : ''}</select></div>`}<div class="form-group"><label>${!winged(ship) ? 'Her "front" points to' : big ? 'She rolls towards' : 'It rolls towards'}</label><select name="heading">${HEADINGS.map(([v, l]) => `<option value="${v}"${v === best ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="form-group"><label>Velocity</label><input type="number" name="velocity" min="0" max="12" value="${winged(ship) ? 2 : 1}" /></div>
      ${big && winged(ship) ? '<div class="form-group"><label>Nose up <span class="tw-hint">a Control Roll 4 harder first: made, a shorter strip by its margin, down to 8 hexes; failed by 5 or more, trouble</span></label><input type="checkbox" name="nose" /></div>' : ''}
      <div class="form-group"><label>Airfield</label><select name="field"><option value="">None: by the ground there</option><option value="manned">Friendly, manned</option><option value="friendly">Friendly, nobody there</option><option value="hostile">Unfriendly</option></select></div>
      ${game.user.isGM ? `<div class="form-group"><label>${big ? 'She' : 'It'} stands there already <span class="tw-hint">GM: no roll${big ? ', no exhaust' : ''}</span></label><input type="checkbox" name="there" /></div>` : ''}
      ${early ? `<p class="tw-hint"><i class="fas fa-triangle-exclamation"></i> By the rules not yet: ${esc(early)}</p>` : ''}<div class="odds"></div>${caught(near)}</div>`,
    wire: (root) => { const form = root.querySelector('form') ?? root, el = root.querySelector('.odds'), draw = () => { const w = work(form.elements ?? {}); if (el) el.innerHTML = `${w.lane ? `<p class="lane ${w.short ? 'no' : ''}"><i class="fas fa-road"></i> Strip: ${esc(laneText(w.lane))}</p>` : ''}${oddsLine(w.all)}`; marks.draw(landingPicture(ship, scene, at, w)); }; form.addEventListener('input', draw); draw(); },
    read: (f) => ({ ...work(f), nose: !!f.nose?.checked, there: !!f.there?.checked }) });
  marks.clear();
  if (!r) { ui.notifications.info('Landing called off.'); return null; }
  return touchDown(ship, scene, at, r);
}

/* ---------------- Lifting off ---------------- */

/** Why she can't lift off now, or ''. */
export function liftBlock(ship) {
  const l = landed(ship);
  if (safeThrust(ship.system) < 2 || ship.system.conditions?.shutdown) return `${ship.name} hasn't the thrust to lift off.`;
  return game.combat?.started && l?.mounted && l.mounted === game.combat.round ? 'A unit came aboard this turn and isn\'t secured yet: next turn.' : '';
}
/** Why nobody can come or go now, or ''. */
export function doorsBlock(ship) {
  const l = landed(ship);
  return currentTurnKey() && l?.round && l.round === game.combat.round ? `${ship.name} has only just landed: the doors open next turn.` : '';
}
/** Off she goes. `o`: { pad, roll (down a strip instead of straight up) }. */
export async function liftOff(ship, { pad = false, along = false } = {}) {
  const token = landedToken(ship), scene = token?.parent ?? canvas.scene, l = landed(ship);
  if (!token) { ui.notifications.warn('Open the map she stands on first.'); return null; }
  const no = liftBlock(ship);
  if (no) { ui.notifications.warn(no); return null; }
  const p = tokenCenter(token), heading = tokenFacing(token), rolls = [], notes = [], frags = [], results = [];
  let up = true;
  beginRecording();
  if (!along) {
    const r = await controlRoll(ship, 'Lift-off', liftMods(ship, { pad }), rolls), miss = r.success ? 0 : r.mof, crash = async (n) => { up = false; frags.push({ title: `${ship.name}: ${n} damage`, ...await resolveDamageAgainst(ship, 'rear', [n], rolls, ship.name, {}) }); notes.push(`${isShip(ship) ? 'She' : 'It'} falls back to the ground.`); };
    results.push(r);
    if (miss) { await writeDoc(ship, { 'system.crits': { ...ship.system.crits, landingGear: true } }); notes.push('The landing gear is damaged.'); }
    if (miss >= 6) await crash(100); else if (miss === 5) await crash(50); else if (miss >= 3) { const again = await controlRoll(ship, 'Another', [], rolls); results.push(again); if (!again.success) await crash(20); }
  }
  const fall = await exhaust(ship, scene, p, { rolls, notes, frags, rear: winged(ship) ? heading : null });
  if (up) {
    // On the air map, over the place she stood, at altitude 1 (Total Warfare p. 88).
    const { on, space, planet, mode } = airBattle(), low = on && mode === 'fly' && (!space || planet !== null), home = fieldHexes()[0], hover = rounded(ship), here = { x: Math.round(p.x), y: Math.round(p.y) };
    await writeDoc(ship, { 'flags.mech-foundry.landed': { scene: '' }, 'system.flight.velocity': hover ? 0 : 1, 'system.flight.altitude': 1, 'system.flight.inAtmosphere': true, ...(low ? { 'flags.mech-foundry.air': { combat: game.combat.id, q: home.q, r: home.r, head: heading, done: currentTurnKey() ?? '', trail: [], entering: false, run: false, over: isShip(ship), low: space, site: null, line: isShip(ship) ? hover ? { a: here, b: { ...here } } : runLine(scene, heading, here) : null } } : {}) });
    notes.push(`${ship.name} lifts off${low ? ' and is on the air map, at altitude 1' : ''}.`);
    if (isShip(ship)) await takeOff(token, { keep: low });
  }
  await postCard(ship, 'Lift-off', { results, notes, frags, icon: 'fa-plane-departure' }, rolls);
  for (const c of fall) await collapseBuilding(c.uuid, { cfBefore: c.cfBefore, scene });
  return up;
}
export async function askLiftOff(ship) {
  const token = landedToken(ship);
  if (!token) return void ui.notifications.warn('Open the map she stands on first.');
  if (!(game.user.isGM || token.isOwner)) return void ui.notifications.warn('It isn\'t yours.');
  const scene = token.parent, p = tokenCenter(token), facing = tokenFacing(token), run = takeOffRun(ship), way = winged(ship) ? clearWay(scene, p, 60 * facing, run, ship) : null, along = !!way && way.points.length >= run, lane = way && { heading: 60 * facing, need: run, clear: way.points.length, why: way.why, own: 0 }, rear = winged(ship) ? facing : null, marks = landingMarks(), base = rollBasis(ship);
  // Winged DropShips and conventional fighters without VSTOL gear need the strip.
  if (!along && !hangs(ship)) {
    const why = `${ship.name} needs ${run} level hexes ahead to take off, and ${way?.points.length ?? 0} are clear${way?.why ? `: ${way.why} in the way` : ''}.`;
    if (!game.user.isGM) return void ui.notifications.warn(why);
    if (!await foundry.applications.api.DialogV2.confirm({ window: { title: `Lift off: ${ship.name}` }, content: `<p>${esc(why)}</p><p>Straight up all the same?</p>`, rejectClose: false })) return null;
  }
  const r = await askForm({ title: `Lift off: ${ship.name}`, label: 'Lift off', icon: 'fa-solid fa-plane-departure', position: beside(p), content: `<div class="tw-attack-dialog mf-landing">${lane ? `<p class="lane ${along ? '' : 'no'}"><i class="fas fa-road"></i> Ahead: ${esc(laneText(lane))}</p>` : ''}<p>${along ? 'Down the strip: no roll needed.' : lane ? `It takes ${run} level hexes, so it goes straight up.` : 'Straight up.'}</p>
      ${along ? '' : '<div class="form-group"><label>From a landing pad</label><input type="checkbox" name="pad" /></div><div class="odds"></div>'}${caught(inTheExhaust(ship, scene, p, rear))}</div>`,
    wire: (root) => { const form = root.querySelector('form') ?? root, el = root.querySelector('.odds'), draw = () => { if (el && !along) el.innerHTML = oddsLine([...base, ...liftMods(ship, { pad: !!form.elements?.pad?.checked })]); }; form.addEventListener('input', draw); draw(); marks.draw(landingPicture(ship, scene, p, { heading: 60 * facing, lane, rear })); },
    read: (f) => ({ pad: !!f.pad?.checked }) }).finally(marks.clear);
  return r ? liftOff(ship, { ...r, along }) : null;
}

/* ---------------- Her guns ---------------- */

/** Which part of the map a bay covers from the ground: 'up' (only what flies), 'under' (only who is under her), or an arc. */
export const landedArc = (ship, bay) => winged(ship) ? weaponArc(ship, bay).arc : bay.arc === 'nose' ? 'up' : bay.arc === 'aft' ? 'under' : /^(left|lw)/.test(bay.arc ?? '') ? 'leftHalf' : 'rightHalf';
const AERO_REACH = { short: [6, 12, 18], medium: [6, 12, 18], long: [7, 14, 21], extreme: [8, 16, 24] };
/** The weapons of a bay as they are on the ground: [{ weapon, count }]. */
export function groundWeapons(ship, bay) {
  const clan = /clan/i.test(ship.system.techBase ?? ''), list = weaponsOf(bay), all = list.reduce((t, w) => t + w.count, 0) || 1;
  return list.map((w, i) => {
    const plain = w.name.replace(/\s*\(artemis[^)]*\)/i, ''), known = findWeapon(w.name, { clan }) ?? findWeapon(plain, { clan }), reach = ['extreme', 'long', 'medium', 'short'].find(b => attackValue(bay, b) > 0) ?? 'short', [rangeS, rangeM, rangeL] = AERO_REACH[reach];
    const made = known ? weaponEntry(known, bay.arc) : { name: w.name, damage: Math.round(attackValue(bay, 'short') / all), heat: 0, clusterSize: 0, rangeMin: 0, rangeS, rangeM, rangeL };
    if (/artemis v\b/i.test(w.name)) made.guidance = 'artemisV'; else if (/artemis/i.test(w.name)) made.guidance = 'artemisIV';
    return { count: w.count, weapon: { ...made, id: `${bay.id}:${i}`, location: '', ammoType: '', heat: 0 } };
  });
}
/** What she sees of a target: { range, angle, side, sky, map, why }. */
export function groundView(ship, target) {
  const token = landedToken(ship), t = target?.document ? target : target?.token ?? null;
  if (!token || !t?.center) return null;
  const from = tokenCenter(token), mine = { center: from, actor: ship, document: token, name: ship.name }, sky = skyShot(mine, t);
  if (sky) return { sky, range: sky.range, angle: relativeAngle(from, tokenFacing(token), sky.at ?? t.center), side: sky.side, map: null, why: sky.why || '' };
  const map = mapAttackTerrain(ship, t.actor, from, t.center, { attackerElevation: 0, targetElevation: unitElevation(t.actor, t.document) });
  return { sky: null, range: measureHexes(mine, t), under: Math.hypot(t.center.x - from.x, t.center.y - from.y) <= 1.5 * sceneHexPixels(token.parent), angle: relativeAngle(from, tokenFacing(token), t.center), side: attackSide(t.actor, tokenFacing(t.document ?? t), t.center, from), map, why: map?.line?.blocked ? map.line.heightBlocked ? `A ${map.line.blockedBy} is in the way.` : `Out of sight: ${map.line.thickWhy}.` : '' };
}
/**
 * A DropShip in the air attacks a unit on the ground (Total Warfare pp. 242-246): every weapon by itself, whatever the range. Round ones strike with their aft and
 * aft side bays, those with wings strike and strafe with nose and forward wings; strafing takes energy weapons.
 */
const BELOW = { round: ['aft', 'leftRear', 'rightRear'], winged: ['nose', 'lwFront', 'rwFront'] };
export function strikeRows(ship, target, { other = 0, type = 'strike' } = {}) {
  const at = airState(ship), doc = target?.document ?? target?.token?.document, scene = doc?.parent;
  if (!at?.over || !scene) return { view: null, shared: [], own: [], rows: [] };
  const c = tokenCenter(doc), from = at.line?.a ?? c, far = Math.hypot(c.x - from.x, c.y - from.y), side = attackSide(target.actor, tokenFacing(doc), c, far > 1 ? from : { x: c.x, y: c.y + 1 }), arcs = BELOW[rounded(ship) ? 'round' : 'winged'];
  const { mods, woods } = runNumber(ship, doc, type), shared = [...mods.filter(m => m.key !== 'gunnery'), { label: 'Other', value: num(other) }].filter(m => m.value), own = [...autoAttackMods(ship, null, target.actor), ...aeroAttackMods(ship, target.actor)].filter(m => m?.value);
  const view = { sky: null, strike: type, range: null, side, map: { targetWoods: woods, lightWoods: 0, heavyWoods: 0, partialCover: false, extras: [], inOpen: woods === 'none' }, why: '' };
  return { view, shared, own, rows: (ship.system.weapons ?? []).filter(b => !isDefensive(b)).map(bay => {
    const v = volleyOf(bay), guns = groundWeapons(ship, bay).filter(g => type !== 'strafe' || energyGun(g.weapon)).map(g => ({ ...g, count: Math.round(g.count * v.share), ...groundNumber(ship, g.weapon, target.actor, { range: null, extra: shared.reduce((t, m) => t + m.value, 0), strike: true }) })).filter(g => g.count > 0);
    const tn = guns.length ? Math.min(...guns.map(g => g.tn)) : null;
    const why = bayBlock(ship, bay) || (bay.capital ? 'only from orbit' : !arcs.includes(bay.arc) ? 'doesn\'t bear on the ground' : !guns.length ? type === 'strafe' ? 'only energy weapons strafe' : 'has nothing to fire' : tn > 12 ? 'can\'t hit' : '');
    return { id: bay.id, bay, name: bay.name, arc: bay.arc, guns, tn, worst: guns.length ? Math.max(...guns.map(g => g.tn)) : null, chance: tn === null ? 0 : hitChance(tn), damage: guns.reduce((t, g) => t + g.count * num(g.weapon.damage) * (num(g.weapon.clusterSize) > 1 ? num(g.weapon.clusterSize) * 0.6 : 1), 0), heat: num(bay.heat), short: v.share < 1, volleys: v.volleys, why };
  }) };
}
/** Everything her bays need against it: { view, shared, rows: [{ id, bay, name, arc, guns: [{ weapon, count, tn }], tn, best, damage, heat, why }] }. */
export function groundRows(ship, target, { other = 0, type = 'strike' } = {}) {
  if (!landed(ship)) return strikeRows(ship, target, { other, type });
  const view = groundView(ship, target), actor = target?.actor;
  if (!view) return { view, shared: [], own: [], rows: [] };
  // `own`: what a shot is told; it works out the terrain itself.
  const own = [...autoAttackMods(ship, null, actor), ...aeroAttackMods(ship, actor), ...(view.sky ? [aeroAngleMod(actor, view.side)] : [{ key: 'landed', label: 'From a landed DropShip', value: -2 }])].filter(m => m?.value), shared = [...own, ...(view.map ? terrainMods(view.map) : []), { label: 'Other', value: num(other) }].filter(m => m?.value);
  return { view, shared, own, rows: (ship.system.weapons ?? []).filter(b => !isDefensive(b)).map(bay => {
    const arc = landedArc(ship, bay), v = volleyOf(bay), guns = groundWeapons(ship, bay).map(g => ({ ...g, count: Math.round(g.count * v.share), ...groundNumber(ship, g.weapon, actor, { range: view.range, extra: sum(shared) }) })).filter(g => g.count > 0), reach = guns.filter(g => !g.oor);
    const bears = view.sky ? arc === 'up' : arc === 'up' ? false : arc === 'under' ? view.under : !view.under && inArc(arc, view.angle);
    const why = bayBlock(ship, bay) || (bay.capital ? 'only from orbit' : !bears ? view.sky ? 'doesn\'t point up' : arc === 'up' ? 'only at what flies' : arc === 'under' ? 'only right under her' : 'doesn\'t bear' : view.why || (!reach.length ? 'out of range' : Math.min(...reach.map(g => g.tn)) > 12 ? 'can\'t hit' : ''));
    return { id: bay.id, bay, name: bay.name, arc: bay.arc, guns, tn: reach.length ? Math.min(...reach.map(g => g.tn)) : null, worst: reach.length ? Math.max(...reach.map(g => g.tn)) : null, chance: reach.length ? hitChance(Math.min(...reach.map(g => g.tn))) : 0, damage: reach.reduce((t, g) => t + g.count * num(g.weapon.damage) * (num(g.weapon.clusterSize) > 1 ? num(g.weapon.clusterSize) * 0.6 : 1), 0), heat: num(bay.heat), short: v.share < 1, volleys: v.volleys, why };
  }) };
}
/** Fire: every weapon rolls by itself. Returns the shots. (The bays' rounds and heat are spent by apps/ship-fire.mjs.) */
export async function shootGround(ship, target, rows, { view, shared, own }, rolls) {
  const shots = [];
  for (const r of rows) for (const g of r.guns) for (let i = 0; i < g.count; i++) {
    if (g.oor || unitDestroyed(target.actor)) continue;
    const s = await groundShot(ship, g.weapon, target, { range: view.range, side: view.side, map: view.map, strike: view.strike ?? false, auto: own.map(({ key, label, value }) => ({ key, label, value })), other: num(shared.find(m => m.label === 'Other')?.value) }, rolls);
    shots.push({ ...s, location: arcLabel(ship, r.arc), heat: 0 });
  }
  return shots;
}
/** Whom she could fire at from there: those targeted, then the enemy on the map, the nearest first. */
export function groundTargets(ship) {
  const token = landedToken(ship), from = token && tokenCenter(token), seen = new Set([ship.uuid]), out = [];
  if (!token) return out;
  const add = (t) => { const a = t?.actor; if (!a || seen.has(a.uuid) || t.document?.hidden || unitDestroyed(a) || ['character', 'npc', 'company', 'installation', 'location'].includes(a.type)) return; seen.add(a.uuid); out.push({ actor: a, token: t, name: t.name ?? a.name, document: t.document, center: t.center }); };
  for (const t of game.user?.targets ?? []) add(t);
  for (const t of [...(canvas.tokens?.placeables ?? [])].filter(t => t.document && Math.sign(num(t.document.disposition)) !== Math.sign(num(token.disposition))).sort((a, b) => Math.hypot(a.center.x - from.x, a.center.y - from.y) - Math.hypot(b.center.x - from.x, b.center.y - from.y))) add(t);
  return out;
}

/* ---------------- Coming and going ---------------- */

const RIDERS = ['mech', 'ground_vehicle', 'protomech', 'battle_armor', 'infantry'], TROOPS = ['battle_armor', 'infantry'], DOORS = ['mechCubicle', 'protoCubicle', 'superVeeCubicle', 'heavyVeeCubicle', 'lightVeeCubicle'];
/** Doors for 'Mechs, vehicles and ProtoMechs that still open. */
export function unitDoors(ship) {
  if (!isShip(ship)) return ship.type === 'small_craft' ? Math.max(0, 1 - num(ship.system.crits?.doors)) : 0; // (a small craft has one)
  const list = bayList(ship).filter(b => (b.components ?? []).some(c => DOORS.includes(c.type))), n = list.reduce((t, b) => t + (num(b.doors) || num(/\((\d+) doors?\)/.exec(b.name ?? '')?.[1]) || 1), 0);
  return Math.max(0, n - num(ship.system.crits?.doors));
}
/** Doors free this turn. */
export function doorsFree(ship) { const d = ship.flags?.['mech-foundry']?.doorsUsed, key = currentTurnKey(); return Math.max(0, unitDoors(ship) - (key && d?.key === key ? num(d.n) : 0)); }
const basedHere = (ship) => { const ids = new Set(bayList(ship).flatMap(b => b.components ?? []).map(c => c.unitId).filter(Boolean)); for (const co of game.actors.filter(a => a.type === 'company')) for (const box of co.system?.mtoe ?? []) if (box.locationId === ship.id) for (const u of box.units ?? []) ids.add(u.actorId); return ids; };
/** Units aboard: based there, and not on the map. */
export function ridersAboard(ship, scene = canvas.scene) {
  const out = new Set([...(scene?.tokens ?? [])].map(t => t.actor?.id));
  return [...basedHere(ship)].map(id => game.actors.get(id)).filter(a => a && RIDERS.includes(a.type) && !out.has(a.id) && !unitDestroyed(a));
}
/** Friendly units next to her that could come aboard: [{ doc, actor, name, cost, why }]. */
export function ridersOutside(ship) {
  const token = landedToken(ship), px = token && sceneHexPixels(token.parent), c = token && tokenCenter(token), based = basedHere(ship);
  if (!token) return [];
  const free = (type) => bayList(ship).flatMap(b => b.components ?? []).some(x => (VEHICLE_CUBICLE_TYPES[type] ?? []).includes(x.type) && !x.unitId);
  return [...(token.parent.tokens ?? [])].filter(t => t.actor && t !== token && RIDERS.includes(t.actor.type) && Math.sign(num(t.disposition)) === Math.sign(num(token.disposition)) && !unitDestroyed(t.actor) && Math.hypot(tokenCenter(t).x - c.x, tokenCenter(t).y - c.y) <= 2.6 * px).map(t => {
    const a = t.actor, cost = half(a), mv = movedThisTurn(a), limit = num(movementLimit(a)?.walk);
    return { doc: t, actor: a, name: t.name || a.name, cost, based: based.has(a.id), why: !based.has(a.id) && a.type !== 'infantry' && !free(a.type) ? 'no free place for it' : ['ran', 'jumped'].includes(mv.mode) && currentTurnKey() ? 'it ran or jumped this turn' : currentTurnKey() && limit && mv.mp && mv.mp + cost > limit ? 'not enough MP left' : '' };
  });
}
const half = (actor) => TROOPS.includes(actor.type) ? 1 : Math.ceil(num(movementLimit(actor)?.walk) / 2);
/** Pass one through a door: null, or what broke. */
export async function throughDoor(ship, actor, rolls, notes) {
  if (TROOPS.includes(actor.type)) return;
  const key = currentTurnKey(), used = ship.flags?.['mech-foundry']?.doorsUsed;
  if (key) await writeDoc(ship, { 'flags.mech-foundry.doorsUsed': { key, n: (used?.key === key ? num(used.n) : 0) + 1 } });
  if (!key) return;
  const r = await rolled("2d6");
  rolls.push(r);
  if (r.total === 2) { await writeDoc(ship, { 'system.crits': { ...ship.system.crits, doors: num(ship.system.crits?.doors) + 1 } }); notes.push(`The door jams behind ${actor.name} (rolled 2): it is out of use for the rest of the battle.`); }
}
/** Put units on the map around her token, those astern first. Returns those there was room for. */
export async function letOut(token, actors) {
  const scene = token.parent, px = sceneHexPixels(scene), c = tokenCenter(token), size = num(scene.grid?.size) || 100, heading = 60 * tokenFacing(token), taken = [...scene.tokens].filter(t => t !== token).map(t => tokenCenter(t)), spots = [];
  for (const ring of isShip(token.actor) ? [2, 3] : [1, 2]) for (let i = 0; i < 6 * ring; i++) { const p = stepPoint(c, heading + 180 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 60 / ring, ring, px); if (!taken.some(t => Math.hypot(t.x - p.x, t.y - p.y) < px * 0.7) && !hexAt(p, terrainRegions(scene)).building) spots.push(p); }
  const go = actors.slice(0, spots.length);
  if (!go.length) return go;
  const { placeTokens } = await import("../apps/deploy.mjs");
  await placeTokens(scene, go.map(actor => ({ actor, unit: '' })), { side: num(token.disposition), fight: !!game.combat, spots: go.map((a, i) => { const w = (num(a.prototypeToken?.width) || 1) * size, h = (num(a.prototypeToken?.height) || 1) * size; return { x: Math.round(spots[i].x - w / 2), y: Math.round(spots[i].y - h / 2) }; }), quiet: true });
  return go;
}
/** Let units out next to her. */
export async function unload(ship, actors) {
  const token = landedToken(ship), rolls = [], notes = [], key = currentTurnKey();
  if (!token) return null;
  const go = await letOut(token, actors);
  for (const a of go) {
    await throughDoor(ship, a, rolls, notes);
    if (key && !TROOPS.includes(a.type)) await writeDoc(a, { 'flags.mech-foundry.moved': { ...(a.flags?.['mech-foundry']?.moved?.key === key ? a.flags['mech-foundry'].moved : {}), key, mode: 'walked', modeSet: true, terrain: half(a), terrainParts: { 'Leaving the DropShip': half(a) } } });
  }
  await postCard(ship, 'Unloading', { results: [], notes: [`Out of ${ship.name}: ${go.map(a => a.name).join(', ')}.${key ? ' Each has spent half its Walking MP.' : ''}`, ...notes], icon: 'fa-dolly' }, rolls);
  return go;
}
/** Take units aboard. */
export async function takeAboard(ship, riders) {
  const rolls = [], notes = [], based = basedHere(ship), bays = foundry.utils.deepClone(ship.system.bays ?? []);
  let placed = false;
  for (const { doc, actor } of riders) {
    if (!based.has(actor.id)) { const spot = bays.flatMap(b => b.components ?? []).find(x => (VEHICLE_CUBICLE_TYPES[actor.type] ?? []).includes(x.type) && !x.unitId); if (spot) { spot.unitId = actor.id; placed = true; } }
    await throughDoor(ship, actor, rolls, notes);
    await takeOff(doc);
  }
  await writeDoc(ship, { ...(placed ? { 'system.bays': bays } : {}), 'flags.mech-foundry.landed': { ...landed(ship), mounted: riders.some(r => !TROOPS.includes(r.actor.type)) ? num(game.combat?.round) : num(landed(ship).mounted) } });
  await postCard(ship, 'Loading', { results: [], notes: [`Aboard ${ship.name}: ${riders.map(r => r.name).join(', ')}.`, ...notes], icon: 'fa-dolly' }, rolls);
}
/** Ask who comes and goes. */
export async function askDoors(ship) {
  const token = landedToken(ship);
  if (!token) return void ui.notifications.warn('Open the map she stands on first.');
  if (!mayPlace()) return void ui.notifications.warn('Unloading puts tokens on the map: ask the GM to do it, or for the right to create tokens.');
  const inside = ridersAboard(ship, token.parent), outside = ridersOutside(ship), key = currentTurnKey(), doors = key ? doorsFree(ship) : Infinity, early = doorsBlock(ship);
  if (early) return void ui.notifications.warn(early);
  if (!inside.length && !outside.length) return void ui.notifications.warn('Nobody is based aboard her, and nobody of her side stands next to her.');
  const line = (name, label, note, off) => `<label class="row"><input type="checkbox" name="${name}" ${off ? 'disabled' : ''} /><span><b>${esc(label)}</b>${note ? ` <small>${esc(note)}</small>` : ''}</span></label>`;
  const r = await askForm({ title: `${ship.name}: in and out`, label: 'Do it', icon: 'fa-solid fa-dolly', content: `<div class="mf-recover mf-deploy">${key ? `<p>${many(doors, 'door')} free this turn, one unit each. Coming or going takes half the Walking MP; infantry needs no door.</p>` : ''}
      ${inside.length ? `<h4>Aboard: let out</h4>${inside.map((a, i) => line(`o_${i}`, a.name, TROOPS.includes(a.type) ? `${liveTroopers(a)} troopers` : `${half(a)} MP`)).join('')}` : ''}
      ${outside.length ? `<h4>Next to her: take aboard</h4>${outside.map((x, i) => line(`i_${i}`, x.name, x.why || `${x.cost} MP`, !!x.why)).join('')}` : ''}</div>`,
    read: (f) => ({ out: inside.filter((_a, i) => f[`o_${i}`]?.checked), in: outside.filter((_x, i) => f[`i_${i}`]?.checked) }) });
  if (!r || !(r.out.length + r.in.length)) return null;
  const need = [...r.out, ...r.in.map(x => x.actor)].filter(a => !TROOPS.includes(a.type)).length;
  if (need > doors) return void ui.notifications.warn(`${need} units, and ${many(doors, 'door')} free this turn.`);
  if (r.in.length) await takeAboard(ship, r.in);
  if (r.out.length) await unload(ship, r.out);
  return r;
}
