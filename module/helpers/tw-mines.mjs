/**
 * Minefields (Tactical Operations; MegaMek Minefield, enterMinefield,
 * checkVibraBombs, LRMScatterableHandler): regions with the "Mech Foundry
 * Minefield" behaviour, seen by the GM only until they go off.
 * - A unit entering a mined hex on the ground rolls 2D6: 9+ sets it off (8+ from
 *   density 15, 7+ from 25), one more for infantry; hover and WiGE vehicles only
 *   on a 12. The density is the damage, in 5-point groups to the legs or front.
 * - Active mines go for units jumping over them (9+); inferno mines burn (half
 *   their density in missiles); a vibrabomb goes off for any 'Mech heavy enough,
 *   from a hex away for every 10 tons over its setting.
 * - An explosion thins the field by 5 on the same roll (other kinds always).
 * - Laid by dispensers (density 10 where the unit stands), Thunder LRMs (the
 *   rack size; a miss scatters and lays 5 less) and FASCAM artillery rounds.
 * - Infantry clears a field on 10+ and sets it off on 5 or less (mine engineers 9+
 *   and 3 or less, battle armor with mine clearance equipment 6+ and 2); an artillery
 *   shell that lands where it was aimed, or missiles worth 15 damage, clear it on 5+.
 * - A vehicle's minesweeper clears a field it drives into on 6+, before it can go
 *   off; each one costs it 6 of its 30 points of armor (not vibrabombs).
 */
import { regionHas, hexAt, inTheOpen, motiveOf, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { actorToken, firedThisTurn, infernoHit, resolveDamageAgainst, unitWeapons, weaponBlock } from "./tw-combat.mjs";
import { isDispenser, munitionKeys, munitionShots } from "./tw-weapons.mjs";
import { attachment, liveTroopers, resolvePlatoonHit } from "./tw-infantry.mjs";
import { rollKickLocation } from "./tw-physical.mjs";
import { movedThisTurn } from "./tw-movement.mjs";
import { fiveGroups, postCard } from "./tw-falls.mjs";
import { flies, onMap, stepPoint } from "./tw-displace.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { unitGear } from "./tw-gear.mjs";
import { askForm } from "./form-dialog.mjs";

const num = (v) => Number(v) || 0;
export const MINE_BEHAVIOR = "mech-foundry.minefield";
export const MAX_DENSITY = 30;
export const MINE_KINDS = { conventional: "Conventional", inferno: "Inferno", active: "Active", vibrabomb: "Vibrabomb" };
const COLOR = "#c0392b";

/* -------------------------------------------- */
/*  The region behaviour                        */
/* -------------------------------------------- */

export function registerMinefieldBehavior() {
  const Base = globalThis.foundry?.data?.regionBehaviors?.RegionBehaviorType, fields = globalThis.foundry?.data?.fields;
  if (!Base || !fields || !globalThis.CONFIG?.RegionBehavior) return;
  const { StringField, NumberField, BooleanField } = fields;
  CONFIG.RegionBehavior.dataModels[MINE_BEHAVIOR] = class MinefieldRegionBehaviorType extends Base {
    static LOCALIZATION_PREFIXES = ["MFMINES"];
    static defineSchema() {
      return {
        kind: new StringField({ required: true, initial: "conventional", choices: MINE_KINDS }),
        density: new NumberField({ required: true, nullable: false, initial: 10, integer: true, min: 5, max: MAX_DENSITY, step: 5 }),
        setting: new NumberField({ required: true, nullable: false, initial: 50, integer: true, min: 10, max: 100, step: 5 }),
        revealed: new BooleanField({ initial: false })
      };
    }
  };
  if (CONFIG.RegionBehavior.typeIcons) CONFIG.RegionBehavior.typeIcons[MINE_BEHAVIOR] = "fa-solid fa-land-mine-on";
}

const hiddenFrom = (revealed) => revealed ? CONST.REGION_VISIBILITY?.ALWAYS ?? 2 : CONST.REGION_VISIBILITY?.GAMEMASTER ?? 1;
/** A region given the behaviour turns red and hides from the players; revealed, it shows. */
export function registerMinefieldDisplay() {
  const style = (b, userId) => { if (b.type === MINE_BEHAVIOR && userId === game.user.id && b.parent) return b.parent.update({ color: COLOR, visibility: hiddenFrom(b.system?.revealed) }); };
  Hooks.on("createRegionBehavior", (b, _o, userId) => style(b, userId));
  Hooks.on("updateRegionBehavior", (b, changes, _o, userId) => foundry.utils.hasProperty(changes, "system.revealed") ? style(b, userId) : undefined);
}

/** The scene's minefields: [{ region, behavior, uuid, kind, density, setting, revealed, patch }]. */
export function mineRegions(scene = globalThis.canvas?.scene) {
  const out = [];
  for (const region of scene?.regions ?? []) for (const b of region.behaviors ?? []) {
    if (b.type !== MINE_BEHAVIOR || b.disabled) continue;
    const s = b.system ?? {};
    out.push({ region, behavior: b, uuid: b.uuid, kind: MINE_KINDS[s.kind] ? s.kind : "conventional", density: num(s.density) || 5, setting: num(s.setting) || 50, revealed: !!s.revealed, patch: region.flags?.['mech-foundry']?.mines ?? null });
  }
  return out;
}
const fieldsAt = (scene, p) => mineRegions(scene).filter(f => regionHas(f.region, p));

/* -------------------------------------------- */
/*  Changing fields (the GM's client does it)   */
/* -------------------------------------------- */

async function applyField(scene, { uuid = '', x, y, kind, density, setting, revealed, delivered = false }) {
  if (uuid) {
    const f = mineRegions(scene).find(m => m.uuid === uuid);
    if (!f) return false;
    if (density !== undefined && density < 5) await scene.deleteEmbeddedDocuments("Region", [f.region.id]);
    else await f.behavior.update({ ...(density !== undefined ? { 'system.density': Math.min(MAX_DENSITY, density) } : {}), ...(revealed ? { 'system.revealed': true } : {}) });
    return true;
  }
  await scene.createEmbeddedDocuments("Region", [{ name: `${MINE_KINDS[kind]} mines`, color: COLOR, visibility: hiddenFrom(false), flags: { 'mech-foundry': { mines: { x, y, ...(delivered ? { delivered: true } : {}) } } },
    shapes: [{ type: "circle", x: Math.round(x), y: Math.round(y), radius: Math.round(sceneHexPixels(scene) / 2), hole: false }],
    behaviors: [{ type: MINE_BEHAVIOR, name: "Minefield", system: { kind, density, setting, revealed: false } }] }]);
  return true;
}
async function change(scene, data) {
  try { return game.user.isGM ? await applyField(scene, data) : await relayRequest('minefield', { sceneId: scene.id, ...data }); }
  catch (e) { console.warn("mech-foundry | could not change the minefield", e); return false; }
}
registerRelayHandler('minefield', async ({ sceneId, uuid = '', x, y, kind = 'conventional', density, setting = 50, revealed = false, delivered = false } = {}) => {
  const scene = game.scenes?.get(sceneId), whole = density === undefined || (Number.isInteger(density) && density <= MAX_DENSITY);
  if (!scene || !whole || !MINE_KINDS[kind]) throw new Error("Not a minefield");
  if (!uuid && !(Number.isFinite(x) && Number.isFinite(y) && onMap({ x, y }, scene) && density >= 1 && setting >= 10 && setting <= 100)) throw new Error("Not a place for a minefield");
  return applyField(scene, { uuid, x, y, kind, density, setting, revealed: !!revealed, delivered: !!delivered });
});

/** Show a field to everyone. */
export const revealField = (scene, uuid) => change(scene, { uuid, revealed: true });

/** Lay mines in the hex at `p`: added to a field of the same kind laid there before, up to density 30. */
export async function layField(scene, p, { kind = 'conventional', density = 10, setting = 50, delivered = false } = {}) {
  if (!onMap(p, scene) || density <= 0) return false;
  const old = mineRegions(scene).find(f => f.kind === kind && f.patch && Math.hypot(f.patch.x - p.x, f.patch.y - p.y) <= sceneHexPixels(scene) / 2 && (kind !== 'vibrabomb' || f.setting === setting));
  return old ? change(scene, { uuid: old.uuid, kind, density: Math.min(MAX_DENSITY, old.density + density) }) : change(scene, { x: p.x, y: p.y, kind, density: Math.min(MAX_DENSITY, density), setting, delivered });
}

/** The painter's brush (GM): this field and no other of its own in the hex at `p`; null takes them away. */
export async function setField(scene, p, field) {
  const here = mineRegions(scene).filter(f => f.patch && Math.hypot(f.patch.x - p.x, f.patch.y - p.y) <= sceneHexPixels(scene) / 2);
  if (field && here.length === 1 && ['kind', 'density', 'setting'].every(k => here[0][k] === field[k])) return false;
  if (here.length) await scene.deleteEmbeddedDocuments("Region", here.map(f => f.region.id));
  if (field) await applyField(scene, { x: p.x, y: p.y, ...field });
  return here.length > 0 || !!field;
}

/** An explosion there may clear it: 2D6 against `tn` for each field. Returns lines for the card. */
export async function sweepFields(scene, p, tn, rolls) {
  const out = [];
  for (const f of fieldsAt(scene, p)) {
    const r = await new Roll("2d6").evaluate();
    rolls.push(r);
    if (r.total < tn) continue;
    await change(scene, { uuid: f.uuid, density: 0 });
    out.push(`The blast clears a minefield (${r.total}).`);
  }
  return out;
}

/* -------------------------------------------- */
/*  Going off                                   */
/* -------------------------------------------- */

/** The roll that sets a field off. */
export function triggerNumber(f, actor) {
  if (['hover', 'wige'].includes(motiveOf(actor))) return 12;
  const base = f.kind === 'active' ? 9 : f.density < 15 ? 9 : f.density < 25 ? 8 : 7;
  return base + (['infantry', 'battle_armor'].includes(actor.type) ? 1 : 0);
}

/**
 * The mines a path runs into, hex by hex (tw-terrain pathTerrain): [uuid]. A hex is mined when
 * the field reaches its middle, or lies between it and the hex before.
 * `points`: samples of this hex's stretch; `landing`: it comes down here from a jump.
 */
export function minesAlong(actor, mines, points, { jumped = false, landing = false, hex = null } = {}) {
  if (!mines.length || (hex?.water && hex.depth > 0 && !hex.ice) || hex?.bridge) return [];
  const heavy = actor.type === 'mech' ? num(actor.system?.tonnage) : 0, out = [];
  for (const f of mines) {
    const ends = regionHas(f.region, points.at(-1)), over = ends || (!regionHas(f.region, points[0]) && points.some(p => regionHas(f.region, p))), inside = landing ? ends : over;
    if (f.kind === 'active') { if (jumped && !landing && over) out.push(f.uuid); }
    else if (f.kind === 'vibrabomb') {
      if (!heavy || (jumped && !landing) || heavy <= f.setting - 10) continue;
      const reach = Math.max(0, Math.floor((heavy - f.setting) / 10)), px = sceneHexPixels(f.region.parent);
      if (inside || (f.patch && reach && points.slice(-1).some(p => Math.hypot(p.x - f.patch.x, p.y - f.patch.y) <= (reach + 0.5) * px))) out.push(f.uuid);
    } else if (inside && (!jumped || landing)) out.push(f.uuid);
  }
  return out;
}

/** Damage of a field to one unit; adds to the card's lists. */
async function explode(f, actor, name, hex, { rolls, notes, frags }) {
  if (f.kind === 'inferno') {
    const n = Math.floor(f.density / 2);
    const r = await infernoHit(actor, { name: 'Inferno mines', clusterSize: n }, { actor, name }, { direction: 'front', terrain: {}, building: { autoHit: true }, mines: true }, rolls, notes);
    if (r.note) notes.push(r.note);
    if (r.groups?.length || r.lines) frags.push({ ...r, title: name });
  } else if (actor.type === 'infantry') {
    frags.push({ ...await resolvePlatoonHit(actor, { infantryDamage: f.density, clear: inTheOpen(hex) }, rolls), title: name });
  } else frags.push({ ...await resolveDamageAgainst(actor, 'front', fiveGroups(f.density), rolls, name, { kind: 'fall', forceMotive: actor.type === 'ground_vehicle', noShield: true, locationRoller: actor.type === 'mech' ? rollKickLocation : null }), title: name });
}

/** A unit ran into a field on its way. Returns whether it went off. The GM alone hears of a near miss. */
export async function enterField(actor, scene, uuid, p, out) {
  const f = mineRegions(scene).find(m => m.uuid === uuid), regions = terrainRegions(scene);
  if (!f) return false;
  const tn = triggerNumber(f, actor);
  let total = null;
  const sweeper = unitGear(actor).sweeper;
  if (sweeper.working && f.kind !== 'vibrabomb' && !flies(actor)) {
    const r = await new Roll("2d6").evaluate(), gear = actor.system.gear ?? {};
    if (r.total >= 6) {
      const left = Math.max(0, sweeper.armor - 6);
      await change(scene, { uuid: f.uuid, density: 0 });
      await writeDoc(actor, { 'system.gear': { ...gear, sweeperArmor: left, destroyed: { ...(gear.destroyed ?? {}), ...(left ? {} : { sweeper: true }) } } });
      await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), rolls: [r], content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-broom"></i> ${foundry.utils.escapeHTML?.(actor.name) ?? actor.name}'s minesweeper clears ${MINE_KINDS[f.kind].toLowerCase()} mines (${r.total}, 6+). Sweeper armor: ${left} of 30${left ? '' : ' — it is worn out'}.</div>` });
      return false;
    }
    out.rolls.push(r);
    out.notes.push(`${actor.name}'s minesweeper misses mines (${r.total}, 6+ clears them).`);
  }
  if (f.kind !== 'vibrabomb') {
    const roll = await new Roll("2d6").evaluate();
    total = roll.total;
    if (total < tn) {
      const gms = game.users?.filter?.(u => u.isGM).map(u => u.id) ?? [];
      await ChatMessage.create({ whisper: gms, speaker: ChatMessage.getSpeaker({ actor }), rolls: [roll], content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-land-mine-on"></i> ${foundry.utils.escapeHTML?.(actor.name) ?? actor.name} is in a minefield and doesn't set it off (${total}, ${tn}+ would have).</div>` });
      return false;
    }
    out.rolls.push(roll);
  }
  out.notes.push(`${actor.name} sets off ${f.kind === 'vibrabomb' ? `a vibrabomb (set to ${f.setting} tons)` : `${MINE_KINDS[f.kind].toLowerCase()} mines (${total}, ${tn}+)`}: density ${f.density}.`);
  const inside = regionHas(f.region, p);
  // A vibrabomb catches whoever is in its hex; the 'Mech that set it off only when it is there too.
  if (f.kind === 'vibrabomb') {
    for (const doc of [...(scene.tokens ?? [])]) {
      const a = doc.actor;
      if (!a || a.uuid === actor.uuid || attachment(a) || !['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry'].includes(a.type) || (flies(a) && unitElevation(a, doc) > 0) || !regionHas(f.region, tokenCenter(doc))) continue;
      await explode(f, a, doc.name || a.name, hexAt(tokenCenter(doc), regions), out);
    }
  }
  if (f.kind !== 'vibrabomb' || inside) await explode(f, actor, actor.name, hexAt(p, regions), out);
  await thin(scene, f, out.rolls);
  return true;
}

/** After an explosion a field gets thinner, and everyone knows where it is. */
async function thin(scene, f, rolls) {
  let less = !['conventional', 'inferno'].includes(f.kind);
  if (!less && !(f.kind === 'conventional' && f.density < 10)) {
    const r = await new Roll("2d6").evaluate();
    rolls.push(r);
    less = r.total >= (f.density < 15 ? 9 : f.density < 25 ? 8 : 7);
  }
  await change(scene, { uuid: f.uuid, density: f.density - (less ? 5 : 0), revealed: true });
}

/** A unit that ends up somewhere other than by moving (pushed, skidding): the fields it is in now. */
export async function minesHere(actor, doc, out) {
  const scene = doc.parent, p = tokenCenter(doc), hex = hexAt(p, terrainRegions(scene));
  let any = false;
  for (const uuid of minesAlong(actor, mineRegions(scene), [p], { hex })) any = await enterField(actor, scene, uuid, p, out) || any;
  return any;
}

/* -------------------------------------------- */
/*  Laying and clearing                         */
/* -------------------------------------------- */

const whisperGM = (actor, text) => ChatMessage.create({ whisper: [...new Set([game.user.id, ...(game.users?.filter?.(u => u.isGM).map(u => u.id) ?? [])])], speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-land-mine-on"></i> ${foundry.utils.escapeHTML?.(text) ?? text}</div>` });

const dispensers = (actor) => (actor.system?.weapons ?? []).filter(w => isDispenser(w) && !w.destroyed && !w.jettisoned && num(w.ammo) > 0);
const thunderers = (actor) => unitWeapons(actor).filter(w => munitionKeys(w).includes('thunder') && num(munitionShots(w, 'thunder')) > 0);
export const laysMines = (actor) => (actor.system?.weapons ?? []).some(w => isDispenser(w) || (munitionKeys(w).includes('thunder') && munitionShots(w, 'thunder') !== null));

/** Why a unit can't use its mine dispenser now, or null. */
export function dispenserBlock(actor) {
  if (!dispensers(actor).length) return `${actor.name} has no mines left in a working dispenser.`;
  if (attachment(actor)) return `${actor.name} is on another unit.`;
  const key = currentTurnKey();
  if (!key) return null;
  if (actor.flags?.['mech-foundry']?.laidMines?.key === key) return `${actor.name} has already laid mines this turn.`;
  if (game.combat?.phaseName && game.combat.phaseName !== 'Movement') return 'Mine dispensers are used in the Movement Phase, before or after the unit moves.';
  const mv = movedThisTurn(actor);
  if (actor.type === 'battle_armor' && mv.hexes && mv.mode !== 'jumped' && !(num(actor.system.movement?.vtol) > 0)) return 'Battle armor lays mines before it moves, or after jumping.';
  return null;
}

/** The "Lay mines…" window: a dispenser where the unit stands, or Thunder LRMs at a hex. */
export async function layMines(actor) {
  const { token, ambiguous } = actorToken(actor);
  if (ambiguous || !token) { ui.notifications.warn(ambiguous ? `${actor.name} has several tokens on this scene: select one.` : `${actor.name} needs a token on this scene.`); return null; }
  const no = dispenserBlock(actor), lrms = thunderers(actor).filter(w => !weaponBlock(actor, w));
  const how = [...(no ? [] : [['dispenser', `Dispenser: density 10 where it stands (${dispensers(actor).reduce((t, w) => t + num(w.ammo), 0)} left)`]]), ...(lrms.length ? [['thunder', `Thunder LRMs at a hex (${lrms.map(w => w.name).join(', ')})`]] : [])];
  if (!how.length) { ui.notifications.warn(dispensers(actor).length || !thunderers(actor).length ? no : weaponBlock(actor, thunderers(actor)[0])); return null; }
  const opts = (list) => list.map(([v, l]) => `<option value="${v}">${foundry.utils.escapeHTML?.(l) ?? l}</option>`).join('');
  const r = await askForm({ title: `Lay Mines — ${actor.name}`, label: 'Lay', icon: 'fa-solid fa-land-mine-on', content: `<div class="tw-attack-dialog">
      <div class="form-group"><label>How</label><select name="how">${opts(how)}</select></div>
      <div class="form-group"><label>Mines <span class="tw-hint">the kind loaded</span></label><select name="kind">${opts([...Object.entries(MINE_KINDS), ...(lrms.length ? [['augmented', 'Augmented (Thunder LRMs only): half density, seven hexes']] : [])])}</select></div>
      <div class="form-group"><label>Vibrabomb setting <span class="tw-hint">goes off for 'Mechs of about this tonnage and heavier</span></label><input type="number" name="setting" value="50" min="10" max="100" step="5" /></div></div>`,
    read: (f) => ({ how: f.how.value, kind: f.kind.value, setting: Math.max(10, Math.min(100, num(f.setting.value) || 50)) }) });
  if (!r) return null;
  const scene = token.document?.parent ?? canvas.scene;
  if (r.how === 'dispenser') return dispense(actor, scene, token.center, { ...r, kind: MINE_KINDS[r.kind] ? r.kind : 'conventional' });
  const { AOEHelper } = await import("./aoe-helper.mjs");
  const at = await AOEHelper._placeRegionInteractive({ name: 'Minefield', color: COLOR, shape: { type: 'circle', x: 0, y: 0, radius: sceneHexPixels(scene) * (r.kind === 'augmented' ? 1.5 : 0.5) }, hint: 'Place the hex to mine: click to confirm, right-click or Escape to cancel.' });
  if (!at) return null;
  const { groundTarget } = await import("./tw-fire.mjs"), { fireWeapons } = await import("./tw-combat.mjs");
  return fireWeapons(actor, lrms.map(w => w.id), { target: groundTarget(scene, { x: at.x, y: at.y }, 'the ground (lay mines)', { mines: { kind: r.kind, setting: r.setting } }) });
}

/** One of the dispenser's loads, laid where the unit stands. */
export async function dispense(actor, scene, p, { kind = 'conventional', setting = 50 } = {}) {
  const why = dispenserBlock(actor);
  if (why) { ui.notifications.warn(why); return null; }
  const weapons = foundry.utils.deepClone(actor.system.weapons), w = weapons.find(x => x.id === dispensers(actor)[0].id);
  w.ammo = num(w.ammo) - 1;
  await writeDoc(actor, { 'system.weapons': weapons, ...(currentTurnKey() ? { 'flags.mech-foundry.laidMines': { key: currentTurnKey() } } : {}) });
  const ok = await layField(scene, p, { kind, density: 10, setting });
  await whisperGM(actor, `${actor.name} lays ${MINE_KINDS[kind].toLowerCase()} mines where it stands (density 10${kind === 'vibrabomb' ? `, set to ${setting} tons` : ''}); ${w.ammo} left.${ok ? '' : ' Draw the region by hand (no GM online).'}`);
  return ok;
}

/** Thunder LRMs fired at a hex (tw-combat.mjs): a hit lays the rack's density, a miss scatters and lays 5 less. Returns the line for the card. */
export async function thunder(target, rack, { hit, margin }, rolls) {
  const { scene, p, mines } = target.ground, augmented = mines.kind === 'augmented';
  let density = augmented ? Math.ceil(rack / 2) : rack, at = p, off = '';
  if (!hit) {
    density -= 5;
    const { scatter } = await import("./tw-artillery.mjs");
    const s = await scatter(scene, p, Math.abs(margin), rolls);
    if (density <= 0 || !s.onMap) return 'The mines scatter too thinly to matter.';
    at = s.p; off = `, ${s.n} hex${s.n === 1 ? '' : 'es'} off`;
  }
  const spots = augmented ? [at, ...[0, 60, 120, 180, 240, 300].map(d => stepPoint(at, d, 1, sceneHexPixels(scene)))] : [at];
  for (const q of spots) await layField(scene, q, { kind: augmented ? 'conventional' : mines.kind, density, setting: mines.setting, delivered: true });
  return `It lays ${augmented ? 'seven minefields' : 'a minefield'} (density ${density}${off}).`;
}

/** Infantry clears the field it stands in, instead of moving and attacking. */
export async function clearMines(actor) {
  const { token } = actorToken(actor), key = currentTurnKey(), scene = token?.document?.parent ?? canvas.scene;
  const why = !['infantry', 'battle_armor'].includes(actor.type) ? 'Only infantry clears mines by hand.' : !token ? `${actor.name} needs a token on this scene.` : liveTroopers(actor) <= 0 ? `${actor.name} has no troopers left.`
    : key && actor.flags?.['mech-foundry']?.clearedMines?.key === key ? `${actor.name} has already tried this turn.` : key && (movedThisTurn(actor).hexes || Object.keys(firedThisTurn(actor)).length) ? 'Clearing mines takes the whole turn: the unit can\'t have moved or fired.' : '';
  if (why) { ui.notifications.warn(why); return null; }
  const found = fieldsAt(scene, token.center);
  if (key) await writeDoc(actor, { 'flags.mech-foundry.clearedMines': { key } });
  if (!found.length) { await whisperGM(actor, `${actor.name} looks for mines and finds none here.`); return []; }
  beginRecording();
  const rolls = [], notes = [], frags = [], results = [], [clear, boom] = !actor.system.mineClearing ? [10, 5] : actor.type === 'battle_armor' ? [6, 2] : [9, 3];
  for (const f of found) {
    const r = await new Roll("2d6").evaluate();
    rolls.push(r);
    results.push({ label: `Clear ${MINE_KINDS[f.kind].toLowerCase()} mines (density ${f.density})`, mods: [], tn: clear, total: r.total, dice: r.dice[0]?.results?.map(x => x.result) ?? [], success: r.total >= clear });
    if (r.total >= clear) { await change(scene, { uuid: f.uuid, density: 0 }); notes.push('The field is cleared.'); continue; }
    if (r.total > boom) { notes.push('The mines stay where they are.'); await change(scene, { uuid: f.uuid, revealed: true }); continue; }
    notes.push(`It goes off in their hands (${r.total}, ${boom} or less).`);
    await explode(f, actor, actor.name, hexAt(token.center, terrainRegions(scene)), { rolls, notes, frags });
    await change(scene, { uuid: f.uuid, density: f.kind === 'conventional' ? Math.max(5, f.density - 5) : 0, revealed: true });
  }
  await postCard(actor, 'Clear Mines', { results, notes, frags, icon: 'fa-land-mine-on' }, rolls);
  return results;
}
