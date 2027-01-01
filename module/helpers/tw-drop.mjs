/**
 * Dropping troops from ships and small craft that are in the air or in space (Strategic Operations pp. 20-22).
 *
 * - 'Mechs, ProtoMechs, battle armor and platoons with jump jets, and WiGEs, drop as they are; the others need drop packs, chutes or paratrooper training.
 *   VTOLs can't. One unit a door each turn (which jams on a 2); infantry needs no door.
 * - From the space map they fall a hex a turn (from space in a cocoon, which burns off in the atmosphere: a roll, or damage), on the air map or without either
 *   three altitudes a turn. Where each is to come down is chosen when it drops.
 * - At the end of the Movement Phase in which one gets there: a Piloting roll (5+ for those without). Failed, it is off by 1D6 hexes a point and takes the
 *   damage of a fall of as many levels; by more than 7 it is lost. It can't move or attack that turn, and is 3 harder to hit.
 *
 * On their way: combat flag `drops` [{ id, uuid, name, from, scene, x, y, side, lands, enters (round, 0: not from space), harm, alt (the altitude it left at, 0: from
 * further up), since (the round) }]; tw-falling.mjs has their tokens. Flag `dropped` { key } on the unit.
 */
import { afterLosses } from "./tw-leader.mjs";
import { rolled } from "./dice.mjs";
import { AOEHelper } from "./aoe-helper.mjs";
import { placeTokens } from "../apps/deploy.mjs";
import { airBattle, airState, altitudeOf, inSpace, rowOf, zoneOf } from "./tw-air.mjs";
import { FACING_AFTER_FALL, fiveGroups, postCard, resolveFall } from "./tw-falls.mjs";
import { withClearView } from "./clear-view.mjs";
import { askForm } from "./form-dialog.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { hitChance, resolveDamageAgainst } from "./tw-combat.mjs";
import { arrival, loseUnit } from "./tw-ground.mjs";
import { attachment } from "./tw-infantry.mjs";
import { compass, flies, onMap, stepPoint } from "./tw-displace.mjs";
import { doorsFree, footprint, ridersAboard, throughDoor } from "./tw-landed.mjs";
import { hexAt, hexCost, infantryRide, motiveOf, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { movementLimit } from "./tw-phase.mjs";
import { movedThisTurn, targetMoveMod } from "./tw-movement.mjs";
import { psrDamageMods } from "./tw-psr.mjs";
import { rollPunchLocation } from "./tw-physical.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { isShip, landed } from "./tw-ship.mjs";
import { pilotingMods } from "./tw-skills.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { dropGhost } from "./tw-falling.mjs";

const num = (v) => Number(v) || 0, sum = (l) => l.reduce((t, m) => t + num(m.value), 0), esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const TROOPS = ['infantry', 'battle_armor'], FALL = 3, PILOTED = ['mech', 'ground_vehicle'];
export const dropsOf = (combat = game.combat) => { const l = combat?.flags?.['mech-foundry']?.drops; return Array.isArray(l) ? l : []; };

/* ---------------- Who, and from where ---------------- */

/** Turns down from an altitude: the first at the end of the turn after the drop. */
export const turnsDown = (altitude) => Math.max(1, Math.ceil((num(altitude) - 1) / FALL));
/** Where a carrier drops from: { turns, enters (turns until the atmosphere; 0: in it), space (no platoons), text, why, ask (its altitude has to be asked) }. */
export function dropPlace(carrier, combat = game.combat) {
  if (landed(carrier)) return { why: `${carrier.name} has landed: units come out through its doors.` };
  const at = airState(carrier, combat), b = airBattle(combat);
  if (!at || !b.on) return { ask: true, turns: 1, enters: 0, space: false, text: '' };
  if (!inSpace(carrier, combat)) return { alt: altitudeOf(carrier), turns: turnsDown(altitudeOf(carrier)), enters: 0, space: false, text: `From altitude ${altitudeOf(carrier)}` };
  if (b.planet === null) return { why: 'There is no planet on the space map to drop them on.' };
  const zone = zoneOf(at), away = b.planet - rowOf(at), turns = Math.max(1, b.planet + 5 - rowOf(at));
  if (zone === 'space' && away > 10) return { why: `${carrier.name} is ${away} hexes from the atmosphere: units fall from 10 or less.` };
  return { turns, enters: zone === 'space' ? away : 0, space: zone !== 'air', text: zone === 'space' ? `From space, ${many(away, 'hex').replace('hexs', 'hexes')} above the atmosphere, in cocoons` : zone === 'interface' ? 'From the edge of the atmosphere' : `From the air, ${turns} hexes up` };
}
/** How a unit drops: { why (it can't), pack (it needs a drop pack, a chute or training) }. */
export function dropWay(actor, place = {}) {
  const jump = num(movementLimit(actor, 'jumped')?.jump) || num(actor.system.movement?.jump);
  if (actor.type === 'infantry' && place.space) return { why: 'platoons can\'t drop from space', pack: false };
  if (actor.type === 'ground_vehicle') return actor.system.movementType === 'vtol' ? { why: 'VTOLs can\'t be dropped', pack: false } : { why: '', pack: actor.system.movementType !== 'wige' && !jump };
  return { why: '', pack: !jump && !(TROOPS.includes(actor.type) && num(actor.system.movement?.vtol) > 0) };
}
export const droppable = (carrier, combat = game.combat) => { const falling = new Set(dropsOf(combat).map(d => d.uuid)); return ridersAboard(carrier).filter(a => !falling.has(a.uuid) && !attachment(a)); };
/** The ground unit standing at a point, except these. */
const standing = (scene, p, except = [], reach = 0.7) => [...(scene.tokens ?? [])].find(t => t.actor && !except.includes(t.actor) && !t.flags?.['mech-foundry']?.falling && !['character', 'npc', 'company', 'installation'].includes(t.actor.type) && !unitDestroyed(t.actor) && !(num(t.actor.system.flight?.altitude) > 0) && !(flies(t.actor) && unitElevation(t.actor, t) > 0) && !attachment(t.actor)
  && (isShip(t.actor) ? landed(t.actor) && footprint(tokenCenter(t), sceneHexPixels(scene)) : [tokenCenter(t)] || []).some?.(c => Math.hypot(c.x - p.x, c.y - p.y) < reach * sceneHexPixels(scene)));
/** Why a unit can't come down at a point, or ''. */
export function spotBlock(scene, actor, p, taken = []) {
  if (!onMap(p, scene)) return 'that is off the map';
  const hex = hexAt(p, terrainRegions(scene)), other = standing(scene, p, [actor]);
  if (other) return `${other.name || other.actor.name} stands there`;
  if (taken.some(t => Math.hypot(t.x - p.x, t.y - p.y) < 0.9 * sceneHexPixels(scene))) return 'another one comes down there';
  return hex.building ? 'a building stands there' : hexCost(motiveOf(actor), hex, infantryRide(actor)).prohibited || '';
}
/** The nearest free spots around a point. */
export function spotsAround(scene, p, actors, taken = []) {
  const px = sceneHexPixels(scene), out = [];
  for (const a of actors) {
    let at = null;
    for (let ring = 0; ring <= 6 && !at; ring++) for (let i = 0; i < Math.max(1, 6 * ring) && !at; i++) { const q = ring ? stepPoint(p, i * 60 / ring, ring, px) : p; if (!spotBlock(scene, a, q, [...taken, ...out.filter(Boolean)])) at = { x: q.x, y: q.y }; }
    out.push(at);
  }
  return out;
}

/* ---------------- Out they go ---------------- */

/** Drop units: `picks` [{ actor, x, y }]. Returns the drops. */
export async function drop(carrier, picks, { place = dropPlace(carrier), scene = canvas.scene, side = 1 } = {}) {
  const combat = game.combat?.started ? game.combat : null, now = num(combat?.round), rolls = [], notes = [], list = [];
  beginRecording();
  for (const { actor, x, y } of picks) {
    if (!TROOPS.includes(actor.type)) await throughDoor(carrier, actor, rolls, notes);
    list.push({ id: foundry.utils.randomID(), uuid: actor.uuid, name: actor.name, from: carrier.name, scene: scene.id, x: Math.round(x), y: Math.round(y), side, lands: now + place.turns, enters: place.enters ? now + place.enters : 0, harm: 0, alt: combat ? num(place.alt) : 0, since: now });
  }
  if (combat) { if (game.user.isGM) await combat.update({ 'flags.mech-foundry.drops': [...dropsOf(combat), ...list] }); else await relayRequest('drops', { combat: combat.id, uuid: carrier.uuid, drops: list }); }
  await postCard(carrier, 'Combat drop', { results: [], notes: [`${carrier.name} drops ${picks.map(p => p.actor.name).join(', ')}.${combat ? ` They come down at the end of the Movement Phase of round ${now + place.turns}.` : ''}`, ...notes], icon: 'fa-parachute-box' }, rolls);
  if (!combat) for (const d of list) { if (place.enters) await throughAir(d); await comeDown(d); }
  return list;
}
registerRelayHandler('drops', async ({ combat: id, uuid, drops } = {}, userId) => {
  const combat = game.combat, carrier = uuid ? await fromUuid(uuid) : null, user = game.users.get(userId);
  if (!combat || combat.id !== id || !carrier || (user && !carrier.testUserPermission(user, 'OWNER')) || !Array.isArray(drops) || !drops.length || drops.length > 60) throw new Error('Not a drop');
  const aboard = new Set(droppable(carrier, combat).map(a => a.uuid));
  if (drops.some(d => !d?.id || !aboard.has(d.uuid) || !game.scenes.get(d.scene) || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !(num(d.lands) > combat.round && num(d.lands) <= combat.round + 20))) throw new Error('Not a drop');
  await combat.update({ 'flags.mech-foundry.drops': [...dropsOf(combat), ...drops.map(d => ({ ...d, harm: 0, alt: Math.max(0, Math.min(10, num(d.alt))), since: num(combat.round), side: Math.sign(num(d.side)) }))] });
  return true;
});

/** The end of the Movement Phase (GM): cocoons that get to the atmosphere, units that get to the ground. */
export async function landDrops(combat) {
  if (!game.user.isGM || !dropsOf(combat).length) return;
  const now = num(combat.round), order = (d) => num([...(combat.combatants ?? [])].find(c => c.actor?.uuid === d.uuid)?.initiative), left = [], down = [];
  for (const d of dropsOf(combat)) {
    if (d.enters && now >= d.enters) { if (!await throughAir(d)) continue; d.enters = 0; }
    (now >= d.lands ? down : left).push(d);
  }
  await combat.update({ 'flags.mech-foundry.drops': left });
  for (const d of down.sort((a, b) => order(a) - order(b))) await comeDown(d);
}
/** What a unit rolls against to come down in one piece. */
export const landingRoll = (actor, harm = 0) => [...(PILOTED.includes(actor.type) ? [...pilotingMods(actor), ...(actor.type === 'mech' ? psrDamageMods(actor.system) : [])] : [{ label: 'Landing', value: 5 }]), { label: 'Hurt on the way in', value: Math.floor(num(harm) / 20) }].filter((m, i) => !i || m.value);
const rollFor = async (label, mods, rolls) => { const r = await rolled("2d6"), tn = sum(mods); rolls.push(r); return { label, mods, tn, total: r.total, dice: r.dice[0]?.results?.map(x => x.result) ?? [], success: r.total >= tn, mof: Math.max(0, tn - r.total) }; };
/** A cocoon meets the atmosphere: it burns (120 points and 10 more a point; it holds 100) or it doesn't. False: nobody is left. */
async function throughAir(d) {
  const actor = await fromUuid(d.uuid);
  if (!actor || unitDestroyed(actor)) return false;
  beginRecording();
  const rolls = [], frags = [], notes = [], base = landingRoll(actor), mods = [...(PILOTED.includes(actor.type) ? base : [{ label: 'Cocoon', value: 4 }]), { label: 'It hardly steers', value: 1 }], r = await rollFor('Into the atmosphere', mods, rolls), hurt = r.success ? 0 : 20 + 10 * r.mof;
  if (hurt) { d.harm = hurt; notes.push(`The cocoon burns through: ${hurt} points reach ${actor.name}.`); frags.push({ title: `${actor.name}: ${hurt} damage`, ...await resolveDamageAgainst(actor, 'front', fiveGroups(hurt), rolls, actor.name, { noPSR: true }) }); } else notes.push(`${actor.name}'s cocoon holds.`);
  await postCard(actor, 'Into the atmosphere', { results: [r], notes, frags, icon: 'fa-meteor' }, rolls);
  return !unitDestroyed(actor);
}
/** Damage to one who isn't a 'Mech from a fall of so many levels. */
async function hardLanding(actor, levels, rolls, notes) {
  if (actor.type === 'infantry') {
    const n = Math.ceil(levels / 2) * ({ foot: 3, motorized: 2 }[actor.system.platoonType] ?? 1), r = await rolled(`${n}d6`), t = actor.system.troopers ?? {};
    rolls.push(r); const told = [], end = await afterLosses(actor, { ...t, value: Math.max(0, num(t.value) - r.total) }, { lines: told }); await writeDoc(actor, { 'system.troopers': end.troopers }); notes.push(`The platoon loses ${num(t.value) - num(end.troopers.value)} troopers.`, ...told.map(x => `${x}.`));
    return null;
  }
  if (actor.type === 'battle_armor') return { title: `${actor.name}: ${Math.ceil(levels / 2)} to every trooper`, ...await resolveDamageAgainst(actor, 'front', [Math.ceil(levels / 2)], rolls, actor.name, { areaEffect: true }) };
  const r = await rolled("1d6"), n = Math.ceil(num(actor.system.tonnage) / 10) * (levels + 1);
  rolls.push(r);
  return { title: `${actor.name}: ${n} damage`, ...await resolveDamageAgainst(actor, FACING_AFTER_FALL[r.total]?.dir ?? 'front', fiveGroups(n), rolls, actor.name, { noIntercept: true, kind: 'fall' }) };
}
/** A unit reaches the ground. Returns { ok, lost, token }. */
export async function comeDown(d) {
  const actor = await fromUuid(d.uuid), scene = game.scenes.get(d.scene);
  if (scene && d.id) await dropGhost(scene, d.id);
  if (!actor || !scene || unitDestroyed(actor)) return null;
  beginRecording();
  const px = sceneHexPixels(scene), rolls = [], notes = [], frags = [], r = await rollFor('Landing', landingRoll(actor, d.harm), rolls), done = async (o) => { await postCard(actor, 'Combat drop', { results: [r], notes, frags, fall: o.fall ?? null, icon: 'fa-parachute-box' }, rolls); return o; };
  let p = { x: d.x, y: d.y }, hit = false;
  if (r.mof > 7) { await loseUnit(actor); notes.push(`${actor.name} smashes into the ground and is lost.`); return done({ ok: false, lost: true }); }
  if (r.mof) {
    const far = await rolled(`${r.mof}d6`), way = await rolled("1d6"), deg = (way.total - 1) * 60;
    rolls.push(far, way); p = stepPoint(p, deg, far.total, px);
    notes.push(`${actor.name} comes down hard, ${many(far.total, 'hex').replace('hexs', 'hexes')} ${compass(deg)} of where it was headed.`);
    if (!onMap(p, scene)) { notes.push(`That is off the map: it is out of this battle.`); frags.push(await hardLanding(actor, r.mof, rolls, notes)); if (!frags[0]) frags.length = 0; return done({ ok: false, off: true }); }
    // On top of somebody? (Infantry is never struck, and strikes nobody.)
    const under = standing(scene, p, [actor]), target = under?.actor;
    if (target && !TROOPS.includes(target.type) && !TROOPS.includes(actor.type)) {
      const s = await rollFor(`On top of ${under.name || target.name}`, [{ label: 'Falling on somebody', value: 7 }, { label: 'Target moved', value: targetMoveMod(movedThisTurn(target).hexes) }, { label: 'As big as a DropShip', value: isShip(target) ? -3 : 0 }].filter(m => m.value), rolls);
      hit = s.success;
      const n = Math.ceil(num(actor.system.tonnage) / 10) * r.mof;
      if (hit) frags.push({ title: `${under.name || target.name}: ${n} damage from above`, ...await resolveDamageAgainst(target, 'front', fiveGroups(n), rolls, target.name, { kind: 'physical', noIntercept: true, ...(target.type === 'mech' ? { locationRoller: rollPunchLocation } : {}) }) });
      notes.push(hit ? `It crashes onto ${under.name || target.name}.` : `It just misses ${under.name || target.name}.`);
    }
  }
  if (spotBlock(scene, actor, p)) {
    const near = spotsAround(scene, p, [actor])[0];
    if (!near || Math.hypot(near.x - p.x, near.y - p.y) > 2.5 * px) { await loseUnit(actor); notes.push(`There is nowhere for ${actor.name} to stand: it is lost.`); return done({ ok: false, lost: true }); }
    p = near;
  }
  const size = num(scene.grid?.size) || 100, w = (num(actor.prototypeToken?.width) || 1) * size, h = (num(actor.prototypeToken?.height) || 1) * size, [token] = await placeTokens(scene, [{ actor, unit: '' }], { side: num(d.side), fight: !!game.combat, spots: [{ x: Math.round(p.x - w / 2), y: Math.round(p.y - h / 2) }], quiet: true });
  if (currentTurnKey()) await writeDoc(actor, { 'flags.mech-foundry.dropped': { key: currentTurnKey() } });
  let fall = null;
  if (r.mof) { if (actor.type === 'mech') fall = await resolveFall(actor, { levels: r.mof, rearOnly: hit, rolls }); else { const f = await hardLanding(actor, r.mof, rolls, notes); if (f) frags.push(f); } } else notes.push(`${actor.name} is down.`);
  const out = await done({ ok: r.success, token, fall });
  if (token) await arrival(token, { landing: true });
  return out;
}

/* ---------------- The window ---------------- */

/** Whom to drop, and where. */
export async function askDrop(carrier) {
  const place = dropPlace(carrier), scene = canvas.scene, combat = game.combat?.started ? game.combat : null, stop = (t) => void ui.notifications.warn(t);
  if (place.why) return stop(place.why);
  if (!scene || !canvas.ready) return stop('Open the battle map they are to come down on first.');
  if (unitDestroyed(carrier)) return stop(`${carrier.name} is destroyed.`);
  if (combat && !game.user.isGM && combat.phaseName !== 'Movement') return stop('Troops drop in the Movement Phase.');
  if (!combat && !(game.user.isGM || game.user.can?.('TOKEN_CREATE'))) return stop('Outside an encounter they land at once, and that puts tokens on the map: ask the GM.');
  const riders = droppable(carrier).map(a => ({ a, ...dropWay(a, place) })).sort((x, y) => !!x.why - !!y.why || !TROOPS.includes(y.a.type) - !TROOPS.includes(x.a.type)), doors = currentTurnKey() ? doorsFree(carrier) : Infinity, falling = dropsOf(combat).filter(d => d.from === carrier.name);
  if (!riders.length) return stop(falling.length ? `Everybody ${carrier.name} carried is on the way down.` : `No units are based aboard ${carrier.name}. (Its Bays tab, or the company's MTOE.)`);
  const down = (n) => combat ? `Down at the end of the Movement Phase of <b>round ${num(combat.round) + n}</b>.` : 'Without an encounter they land at once.';
  const r = await askForm({ title: `${carrier.name}: drop troops`, label: 'Choose where', icon: 'fa-solid fa-parachute-box', content: `<div class="mf-recover mf-deploy mf-drop">
      <p>${place.text ? `${place.text}. ` : ''}<span class="when">${down(place.turns)}</span>${Number.isFinite(doors) ? ` ${many(doors, 'door')} free this turn, one unit each; infantry needs none.` : ''}</p>
      ${falling.length ? `<p class="tw-hint">On the way down: ${falling.map(d => `${esc(d.name)} (round ${d.lands})`).join(', ')}.</p>` : ''}
      ${place.ask ? '<div class="form-group"><label>Altitude</label><input type="number" name="altitude" min="1" max="10" value="4" /></div>' : ''}
      <h4>Who</h4>${riders.map((x, i) => { const tn = sum(landingRoll(x.a)); return `<label class="row"><input type="checkbox" name="u_${i}" ${x.why ? 'disabled' : ''} /><span><b>${esc(x.a.name)}</b> <small>${x.why ? esc(x.why) : `lands on ${Math.max(2, tn)}+ (${hitChance(tn)}%)${x.pack ? `, needs ${x.a.type === 'mech' || x.a.type === 'protomech' ? 'a drop pack' : x.a.type === 'infantry' ? 'paratrooper training' : 'a chute'}` : ''}`}</small></span></label>`; }).join('')}
      ${riders.some(x => x.pack && !x.why) ? '<label class="row"><input type="checkbox" name="packs" checked /><span>They have the packs, chutes and training they need</span></label>' : ''}
      <h4>Where</h4><div class="form-group"><label>Landing spots</label><select name="how"><option value="one">Close together, around one hex</option><option value="each">A hex for each</option></select></div>
      <p class="tw-hint">On their way down everybody sees where they are headed, and can shoot at them. They can't move or attack in the turn they land. A bad landing puts them off course and hurts.</p></div>`,
    wire: (root) => { const form = root.querySelector('form') ?? root, el = root.querySelector('.when'); if (place.ask) form.addEventListener('input', () => { if (el) el.innerHTML = down(turnsDown(form.elements.altitude.value)); }); },
    read: (f) => ({ who: riders.filter((_x, i) => f[`u_${i}`]?.checked), packs: f.packs ? f.packs.checked : true, each: f.how.value === 'each', altitude: num(f.altitude?.value) }) });
  if (!r?.who.length) return null;
  if (!r.packs && r.who.some(x => x.pack)) return stop(`Without packs or chutes they can't drop: ${r.who.filter(x => x.pack).map(x => x.a.name).join(', ')}.`);
  const big = r.who.filter(x => !TROOPS.includes(x.a.type)).length;
  if (big > doors) return stop(`${big} units, and ${many(doors, 'door')} free this turn.`);
  const px = sceneHexPixels(scene), point = async (name, hint) => { const p = await withClearView(() => AOEHelper._placeRegionInteractive({ name, color: '#59e0d0', shape: { type: 'circle', x: 0, y: 0, radius: 0.5 * px }, hint: `${hint}: click, or right-click to call the drop off.` })); return p && { x: p.x, y: p.y }; };
  const picks = [];
  if (r.each) for (const { a } of r.who) {
    for (let ok = false; !ok;) { const p = await point(a.name, `Where ${a.name} comes down (${picks.length + 1} of ${r.who.length})`); if (!p) return null; const why = spotBlock(scene, a, p, picks); if (why) ui.notifications.warn(`${a.name}: ${why}.`); else { picks.push({ actor: a, ...p }); ok = true; } }
  } else {
    const p = await point('Drop zone', 'The middle of the drop zone');
    if (!p) return null;
    const spots = spotsAround(scene, p, r.who.map(x => x.a));
    if (spots.some(s => !s)) return stop('There isn\'t room for all of them there.');
    r.who.forEach((x, i) => picks.push({ actor: x.a, ...spots[i] }));
  }
  const token = [...(combat?.combatants ?? [])].find(c => c.actor?.uuid === carrier.uuid);
  return drop(carrier, picks, { scene, place: place.ask ? { ...place, alt: r.altitude, turns: turnsDown(r.altitude) } : place, side: num(token?.token?.disposition ?? token?.flags?.['mech-foundry']?.side ?? carrier.prototypeToken?.disposition ?? 1) });
}
