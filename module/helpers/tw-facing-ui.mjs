/**
 * Facing controls and display for unit tokens:
 * - A / D (and the arrow keys) turn a 'Mech's legs, a vehicle or a craft one hexside (rebindable;
 *   counted as MP and held to the Movement Phase like any move). Infantry and battle armor step sideways with them;
 * - Q / E twist a 'Mech's torso one hexside from its legs, free, in the Movement Phase: the token
 *   turns, its legs stay. Infantry turns with them. For vehicles and craft they stay Foundry's (elevation);
 * - W / S (and the arrow keys) step the selected units one hex forward or back
 *   by their own facing, not up and down the map; Shift+A / D step sideways where
 *   a unit can (one that is jumping);
 * - the same controls on the token HUD;
 * - the token art always points where the unit faces, a 'Mech's where its torso does;
 * - an arrow for the way forward (a 'Mech's legs) on 'Mech, vehicle and aerospace tokens, and (client setting)
 *   the firing arcs of the selected unit — a short fan around the token (its
 *   length a client setting, in token widths), toggled with Shift+F or the
 *   token HUD button.
 */
import { arcSectors, facingRotation, straightenTorsos, tokenFacing, torsoFacing, turnsCostMP, twistChange, twistOf } from "./tw-facing.mjs";
import { headingRuleOn } from "./tw-heading.mjs";
import { moveRecord, undoTurns } from "./tw-movement.mjs";
import { moveBlockReason } from "./tw-phase.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { onUnitUpdate } from "./unit-updates.mjs";

const TURNING = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry', 'aerospace_fighter', 'small_craft']);
/** Units with a torso to twist. */
const twists = (actor) => ['mech', 'protomech'].includes(actor?.type);
const MARKED = new Set(['mech', 'protomech', 'ground_vehicle', 'aerospace_fighter', 'small_craft']);

const setting = (key, fallback) => { try { return game.settings.get("mech-foundry", key); } catch { return fallback; } };

/** Turn the selected unit tokens one hexside (−1 left, +1 right), torso and all. */
export async function turnSelected(dir, tokens = canvas?.tokens?.controlled ?? []) {
  const units = tokens.filter(t => TURNING.has(t.actor?.type) && t.document?.isOwner);
  for (const t of units) {
    const f = (torsoFacing(t.document) + dir + 6) % 6;
    await t.document.update({ rotation: facingRotation(f) });
  }
  return units.length > 0;
}

/** Twist the selected 'Mechs' torsos one hexside (−1 left, +1 right). */
export async function twistSelected(dir, tokens = canvas?.tokens?.controlled ?? []) {
  const mechs = tokens.filter(t => twists(t.actor) && t.document?.isOwner);
  for (const t of mechs) await setTorsoTwist(t.document, twistOf(t.document) + dir);
  return mechs.length > 0;
}

/**
 * Twist a 'Mech's torso: −1 left, 0 straight, +1 right of its legs. Who may, and
 * when, is up to the phase lock (tw-phase.mjs). True when it was asked for.
 */
export async function setTorsoTwist(doc, dir) {
  const actor = doc?.actor;
  if (!twists(actor)) return false;
  const next = Math.max(-1, Math.min(1, Math.trunc(Number(dir) || 0))), c = actor.system?.conditions ?? {};
  if (next && (c.prone || c.shutdown)) { ui.notifications.warn(`${actor.name} is ${c.prone ? 'prone' : 'shut down'} and can't twist its torso.`); return false; }
  if (next === twistOf(doc)) {
    if (Math.abs(Number(dir)) > 1) ui.notifications.info(`${actor.name}'s torso is twisted as far as it goes: 60° from its legs.`);
    return false;
  }
  await doc.update(twistChange(doc, next));
  return true;
}

/** The token a unit sheet speaks for: its own, the selected one, or the first on the scene. */
export function unitToken(actor) {
  if (actor?.token) return actor.token;
  const on = actor?.getActiveTokens?.() ?? [];
  return (on.find(t => t.controlled) ?? on[0])?.document ?? null;
}

/** "twisted right" / "twisted left" / "". */
export const twistText = (twist) => twist ? `twisted ${twist > 0 ? 'right' : 'left'}` : '';

const stepping = new Set(); // tokens still on their way from the last step
let hinted = 0;
/** A word to a held key, not one for every repeat. */
function hint(text) {
  if (Date.now() - hinted < 3000) return;
  hinted = Date.now();
  ui.notifications.warn(text);
}

/** Can this unit step sideways: infantry and battle armor, or one that is jumping? */
function sidesteps(actor) {
  if (!headingRuleOn()) return true;
  if (['aerospace_fighter', 'small_craft'].includes(actor.type)) return false;
  const rec = moveRecord(actor);
  return !turnsCostMP(actor) || (!!rec?.modeSet && rec.mode === 'jumped');
}

/**
 * Step the selected unit tokens one 30 m hex by their own facing: `turn` in
 * hexsides ×60° from straight ahead (0 forward, 180 back, 270 left, 90 right).
 */
export async function stepSelected(turn, tokens = canvas?.tokens?.controlled ?? []) {
  const units = tokens.filter(t => TURNING.has(t.actor?.type) && t.document?.isOwner);
  await Promise.all(units.map(async (t) => {
    const doc = t.document, id = doc.uuid ?? doc.id;
    if (stepping.has(id)) return;
    const why = moveBlockReason(doc);
    if (why) return hint(why);
    if (turn % 180 && !sidesteps(t.actor)) return hint(`${doc.name || t.actor.name} can't step sideways. Turn with A / D, then move with W / S.`);
    const at = doc._source ?? doc, a = (tokenFacing(at) * 60 + turn) * Math.PI / 180, px = sceneHexPixels(doc.parent ?? canvas.scene);
    const to = { x: Math.round(at.x + Math.sin(a) * px), y: Math.round(at.y - Math.cos(a) * px) };
    stepping.add(id);
    try { await doc.move(to, { method: 'keyboard', autoRotate: false, showRuler: false, constrainOptions: t._getDragConstrainOptions?.() ?? {} }); }
    finally { stepping.delete(id); }
  }));
  return units.length > 0;
}

/** Firing arcs on / off for this user (client setting); redraws the markers. */
export async function toggleFiringArcs(on = !setting('showFiringArcs', true)) {
  await game.settings.set("mech-foundry", "showFiringArcs", !!on);
  ui.notifications.info(`Firing arcs ${on ? 'shown' : 'hidden'}.`);
  return !!on;
}

/** Redraw every token's facing marker (after a display setting changes). */
export function redrawAllFacing() {
  for (const t of canvas?.tokens?.placeables ?? []) drawFacing(t);
}

/** How far the arcs reach from the token's centre, in pixels: the token radius plus `length` token widths. */
export function arcRadius(tokenWidth, tokenHeight, length = 1) {
  const size = Math.max(Number(tokenWidth) || 0, Number(tokenHeight) || 0);
  const n = Number(length);
  return size / 2 + size * (Number.isFinite(n) && n > 0 ? n : 1);
}

/**
 * Do the facing keys apply? With one of this user's unit tokens selected, and
 * not while dragging it: Q / E then set the elevation of the next waypoint.
 */
function facingKeysApply() {
  const selected = canvas?.tokens?.controlled ?? [];
  return selected.some(t => TURNING.has(t.actor?.type) && t.document?.isOwner) && !selected.some(t => t.isDragged);
}

const TROOPS = new Set(['infantry', 'battle_armor']), ours = () => (canvas?.tokens?.controlled ?? []).filter(t => TURNING.has(t.actor?.type) && t.document?.isOwner);
/** A / D: what has legs, wheels or wings turns (once for each press), troops step sideways. */
export async function sideSelected(dir, held = false) {
  const units = ours(), troops = units.filter(t => TROOPS.has(t.actor.type)), rest = units.filter(t => !troops.includes(t));
  await Promise.all([troops.length ? stepSelected(dir < 0 ? 270 : 90, troops) : null, rest.length && !held ? turnSelected(dir, rest) : null]);
}
/** Q / E: a 'Mech's torso, or which way troops look. */
export async function headSelected(dir) {
  const units = ours(), troops = units.filter(t => TROOPS.has(t.actor.type));
  await Promise.all([twistSelected(dir, units), troops.length ? turnSelected(dir, troops) : null]);
}
/** Are Q / E of any use to what is selected? */
const headKeysApply = () => facingKeysApply() && ours().some(t => twists(t.actor) || TROOPS.has(t.actor.type));

/** Keybindings (call during init). */
export function registerFacingKeys() {
  // Ahead of Foundry's own Q / E (elevation down / up): a press does one or the other, never both.
  const kb = (name, label, key, fn, modifiers = []) => game.keybindings.register("mech-foundry", name, {
    name: label, editable: [{ key, modifiers }],
    onDown: () => { if (!headKeysApply()) return false; fn(); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY
  });
  // 'Mechs twist with Q / E and other units with a facing leave those keys to Foundry (a VTOL climbs with them); troops turn with them.
  kb("twistLeft", "'Mechs: twist the torso left. Infantry: turn left", "KeyQ", () => headSelected(-1));
  kb("twistRight", "'Mechs: twist the torso right. Infantry: turn right", "KeyE", () => headSelected(1));
  // Ahead of Foundry's own W A S D and arrows, which go up, down and across the map.
  const step = (name, label, keys, fn, modifiers = []) => game.keybindings.register("mech-foundry", name, {
    name: label, editable: keys.map(key => ({ key, modifiers })), repeat: true,
    onDown: (context) => { if (!facingKeysApply()) return false; fn(!!context?.repeat); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY
  });
  step("stepForward", "Move unit forward one hex", ["KeyW", "ArrowUp", "Numpad8"], () => stepSelected(0));
  step("stepBack", "Move unit back one hex", ["KeyS", "ArrowDown", "Numpad2"], () => stepSelected(180));
  step("goLeft", "'Mechs, vehicles, craft: turn left. Infantry: step left", ["KeyA", "ArrowLeft", "Numpad4"], (held) => sideSelected(-1, held));
  step("goRight", "'Mechs, vehicles, craft: turn right. Infantry: step right", ["KeyD", "ArrowRight", "Numpad6"], (held) => sideSelected(1, held));
  step("stepLeft", "Step left one hex (a jumping unit)", ["KeyA"], () => stepSelected(270), ["Shift"]);
  step("stepRight", "Step right one hex (a jumping unit)", ["KeyD"], () => stepSelected(90), ["Shift"]);
  game.keybindings.register("mech-foundry", "toggleFiringArcs", {
    name: "Show / hide firing arcs", editable: [{ key: "KeyF", modifiers: ["Shift"] }],
    onDown: () => { toggleFiringArcs(); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
}

/** Token HUD buttons (turn left / right, a 'Mech's torso twist, firing arcs). */
function addHudButtons(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const token = hud.object;
  if (!root || !TURNING.has(token?.actor?.type) || root.querySelector('.mf-facing-hud')) return;
  const col = root.querySelector('.col.right') ?? root;
  const wrap = document.createElement('div');
  wrap.className = 'mf-facing-hud';
  const btn = (cls, icon, title) => `<button type="button" class="control-icon ${cls}" title="${title}" aria-label="${title}"><i class="fas ${icon}"></i></button>`;
  const now = twists(token.actor) ? `. Torso now ${twistText(twistOf(token.document)) || 'straight'}` : '';
  wrap.innerHTML = btn('mf-turn-l', 'fa-rotate-left', `Turn left one hexside (${TROOPS.has(token.actor.type) ? 'Q' : 'A'})`) + btn('mf-turn-r', 'fa-rotate-right', `Turn right one hexside (${TROOPS.has(token.actor.type) ? 'E' : 'D'})`)
    + btn('mf-turn-undo', 'fa-arrow-rotate-left mf-undo', 'Undo turning: back to how it faced, with the MP')
    + (twists(token.actor) ? btn('mf-twist-l', 'fa-angles-left', `Twist torso left (Q), no MP${now}`) + btn('mf-twist-r', 'fa-angles-right', `Twist torso right (E), no MP${now}`) : '')
    + (MARKED.has(token.actor.type) ? btn(`mf-arcs${setting('showFiringArcs', true) !== false ? ' active' : ''}`, 'fa-chart-pie', `${setting('showFiringArcs', true) !== false ? 'Hide' : 'Show'} firing arcs (Shift+F)`) : '');
  col.append(wrap);
  const on = (sel, fn) => wrap.querySelector(sel)?.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); fn(); });
  on('.mf-turn-l', () => turnSelected(-1, [token]));
  on('.mf-turn-r', () => turnSelected(1, [token]));
  on('.mf-twist-l', () => twistSelected(-1, [token]));
  on('.mf-twist-r', () => twistSelected(1, [token]));
  on('.mf-turn-undo', () => undoTurns(token.actor));
  on('.mf-arcs', async () => {
    const shown = await toggleFiringArcs();
    const b = wrap.querySelector('.mf-arcs');
    b?.classList.toggle('active', shown);
    b?.setAttribute('title', `${shown ? 'Hide' : 'Show'} firing arcs (Shift+F)`);
  });
}

/* ------------------------------------------------------------------ */
/*  Drawing                                                             */
/* ------------------------------------------------------------------ */

const rad = (bearingDeg) => (bearingDeg - 90) * Math.PI / 180; // bearing (clockwise from up) → PIXI angle
// Arc fills: forward amber, sides (a 'Mech's arms) blue-grey, rear red.
const SECTOR_STYLE = { forward: [0xf2a53a, 0.22], side: [0x6f9fd8, 0.16], rear: [0xe0443a, 0.2] };
const SECTOR_LABEL = { forward: 'F', side: 'S', rear: 'R' };
const SECTOR_ORDER = { side: 0, rear: 1, forward: 2 }; // forward drawn last so its edges stay crisp
const FACING = 0xf2a53a;
const OUTLINE = 0x14181c;

/** The marker container on a token: { root, g (graphics), arcLabels }. */
function markerParts(token) {
  let m = token.mfFacing;
  if (!m || m.root?.destroyed) {
    const root = new PIXI.Container();
    root.eventMode = 'none';
    const g = root.addChild(new PIXI.Graphics());
    // One letter per arc (F / S / S / R) at its outer edge.
    const arcLabels = [0, 1, 2, 3].map(() => root.addChild(new PIXI.Text('', { fontFamily: 'Roboto Condensed, Signika, sans-serif', fontSize: 15, fontWeight: '700', fill: 0xffffff, stroke: OUTLINE, strokeThickness: 3 })));
    token.addChild(root);
    m = token.mfFacing = { root, g, arcLabels };
  }
  return m;
}

/**
 * Draw (or clear) a unit token's markers. The solid amber wedge is the way
 * forward: a 'Mech's legs, which also set the hit table. The token itself points
 * where the torso does, and when the unit is selected its firing arcs are shaded
 * from there.
 */
export function drawFacing(token) {
  try {
    const actor = token?.actor;
    const show = MARKED.has(actor?.type) && setting('showFacing', true) !== false;
    if (!show) { const m = token?.mfFacing; if (m && !m.root?.destroyed) { m.g.clear(); m.drawn = ''; for (const t of m.arcLabels) t.text = ''; } return; }
    const marker = markerParts(token);
    const { root, g, arcLabels } = marker;
    const w = token.w, h = token.h, r = Math.max(w, h) / 2;
    // From the saved document: while the token turns on screen its rotation is still on the way.
    const doc = token.document._source ?? token.document, legs = tokenFacing(doc) * 60, torso = torsoFacing(doc) * 60;
    const arcs = token.controlled && setting('showFiringArcs', true) !== false ? arcRadius(w, h, setting('firingArcLength', 1)) : 0;
    // Tokens refresh on every animation frame: only redraw when something here changed.
    const drawn = [w, h, legs, torso, arcs, actor.type].join('|');
    if (marker.drawn === drawn) return;
    marker.drawn = '';
    g.clear();
    for (const t of arcLabels) t.text = '';
    root.position.set(w / 2, h / 2);
    // Firing arcs of the selected unit, a short fan around the token (client setting: length in token widths), all from the torso.
    if (arcs) {
      const R = arcs;
      const sectors = [...arcSectors(actor)].sort((a, b) => SECTOR_ORDER[a.kind] - SECTOR_ORDER[b.kind]);
      sectors.forEach((sct, i) => {
        const [color, alpha] = SECTOR_STYLE[sct.kind];
        g.beginFill(color, alpha).lineStyle(2, color, 0.9);
        g.moveTo(0, 0).arc(0, 0, R, rad(torso + sct.from), rad(torso + sct.to)).lineTo(0, 0);
        g.endFill();
        // Its letter just inside the outer edge, on the arc's centre line.
        const t = arcLabels[i];
        if (!t) return;
        const mid = rad(torso + (sct.from + sct.to) / 2);
        t.text = SECTOR_LABEL[sct.kind];
        t.style.fill = color;
        t.position.set(Math.cos(mid) * R * 0.86 - t.width / 2, Math.sin(mid) * R * 0.86 - t.height / 2);
      });
      g.lineStyle(0);
    }
    // A notched arrowhead on the token's edge, pointing along a bearing (narrow and
    // notched so it reads the right way at any of the six facings).
    const wedge = (deg, color) => {
      const a = rad(deg), px = Math.cos(a), py = Math.sin(a), qx = -py, qy = px;
      const tip = r + Math.max(10, r * 0.36), back = r - 4, notch = back + Math.max(4, r * 0.12), half = Math.max(6, r * 0.2);
      g.beginFill(color, 0.95).lineStyle(1, OUTLINE, 0.9);
      g.drawPolygon([px * tip, py * tip, px * back + qx * half, py * back + qy * half, px * notch, py * notch, px * back - qx * half, py * back - qy * half]);
      g.endFill();
    };
    wedge(legs, FACING);
    marker.drawn = drawn;
  } catch (err) {
    console.warn("mech-foundry | facing marker", err);
  }
}

/** Hooks for the HUD and the markers. */
export function registerFacingDisplay() {
  Hooks.on("renderTokenHUD", addHudButtons);
  Hooks.on("refreshToken", (token) => drawFacing(token));
  Hooks.on("controlToken", (token) => drawFacing(token));
  // The art always points where the unit faces: never locked, never between two facings.
  Hooks.on("preCreateToken", (doc) => {
    if (TURNING.has(doc.actor?.type)) doc.updateSource(alignedArt(doc) ?? {});
  });
  Hooks.on("canvasReady", (canvas) => alignScene(canvas?.scene));
  // A 'Mech that goes down lies with its torso in line with its legs; so does everyone once the fight is over.
  const mine = () => game.user?.isGM && (!game.users?.activeGM || game.users.activeGM === game.user);
  onUnitUpdate((actor, changes) => {
    if (mine() && twists(actor) && changes.system?.conditions?.prone) return straightenTorsos((actor.token ? [actor.token] : (actor.getActiveTokens?.() ?? []).map(t => t.document)));
  });
  Hooks.on("deleteCombat", (combat) => mine() ? straightenTorsos([...(combat.combatants ?? [])].map(c => c.token)) : undefined);
}

/** The change that points a unit token's art along its facing, or null when it does already. */
export function alignedArt(doc) {
  const rotation = facingRotation(torsoFacing(doc));
  const upd = {};
  if (doc.lockRotation) upd.lockRotation = false;
  if (Math.abs((Number(doc.rotation) || 0) - rotation) > 0.01) upd.rotation = rotation;
  return Object.keys(upd).length ? upd : null;
}

/** Point every unit's art on a scene along its facing (the active GM's client). */
async function alignScene(scene) {
  if (!scene || !game.user?.isGM || (game.users?.activeGM && game.users.activeGM !== game.user)) return;
  const updates = [...(scene.tokens ?? [])].filter(d => TURNING.has(d.actor?.type)).map(d => ({ _id: d.id, ...alignedArt(d) })).filter(u => Object.keys(u).length > 1);
  if (updates.length) await scene.updateEmbeddedDocuments("Token", updates, { mfSystem: true, animate: false });
}
