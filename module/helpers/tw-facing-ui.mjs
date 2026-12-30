/**
 * Facing controls and display for unit tokens:
 * - Q / E turn the selected units one hexside (rebindable; counted as MP and
 *   held to the Movement Phase like any move). Foundry uses the same keys to
 *   change elevation: ours win while a unit token is selected;
 * - W / S (and the arrow keys) step the selected units one hex forward or back
 *   by their own facing, not up and down the map; A / D step sideways only where
 *   the unit can (infantry, or jumping);
 * - the same two turning controls on the token HUD;
 * - the token art always points where the unit faces;
 * - a facing marker on 'Mech, vehicle and aerospace tokens, and (client setting)
 *   the firing arcs of the selected unit — a short fan around the token (its
 *   length a client setting, in token widths), toggled with Shift+F or the
 *   token HUD button.
 */
import { arcSectors, facingRotation, tokenFacing, turnsCostMP } from "./tw-facing.mjs";
import { headingRuleOn } from "./tw-heading.mjs";
import { moveRecord, undoTurns } from "./tw-movement.mjs";
import { moveBlockReason } from "./tw-phase.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";

const TURNING = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry', 'aerospace_fighter', 'small_craft']);
const MARKED = new Set(['mech', 'protomech', 'ground_vehicle', 'aerospace_fighter', 'small_craft']);

const setting = (key, fallback) => { try { return game.settings.get("mech-foundry", key); } catch { return fallback; } };

/** Turn the selected unit tokens one hexside (−1 left, +1 right). */
export async function turnSelected(dir, tokens = canvas?.tokens?.controlled ?? []) {
  const units = tokens.filter(t => TURNING.has(t.actor?.type) && t.document?.isOwner);
  for (const t of units) {
    const f = (tokenFacing(t.document) + dir + 6) % 6;
    await t.document.update({ rotation: facingRotation(f) });
  }
  return units.length > 0;
}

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
    if (turn % 180 && !sidesteps(t.actor)) return hint(`${doc.name || t.actor.name} can't step sideways. Turn with Q / E, then move with W / S.`);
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

/** Keybindings (call during init). */
export function registerFacingKeys() {
  // Ahead of Foundry's own Q / E (elevation down / up): a press does one or the other, never both.
  const kb = (name, label, key, fn) => game.keybindings.register("mech-foundry", name, {
    name: label, editable: [{ key, modifiers: [] }],
    onDown: () => { if (!facingKeysApply()) return false; fn(); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY
  });
  kb("turnLeft", "Turn unit left one hexside", "KeyQ", () => turnSelected(-1));
  kb("turnRight", "Turn unit right one hexside", "KeyE", () => turnSelected(1));
  // Ahead of Foundry's own W A S D and arrows, which go up, down and across the map.
  const step = (name, label, keys, turn) => game.keybindings.register("mech-foundry", name, {
    name: label, editable: keys.map(key => ({ key, modifiers: [] })), repeat: true,
    onDown: () => { if (!facingKeysApply()) return false; stepSelected(turn); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY
  });
  step("stepForward", "Move unit forward one hex", ["KeyW", "ArrowUp", "Numpad8"], 0);
  step("stepBack", "Move unit back one hex", ["KeyS", "ArrowDown", "Numpad2"], 180);
  step("stepLeft", "Move unit left one hex (infantry, jumping units)", ["KeyA", "ArrowLeft", "Numpad4"], 270);
  step("stepRight", "Move unit right one hex (infantry, jumping units)", ["KeyD", "ArrowRight", "Numpad6"], 90);
  game.keybindings.register("mech-foundry", "toggleFiringArcs", {
    name: "Show / hide firing arcs", editable: [{ key: "KeyF", modifiers: ["Shift"] }],
    onDown: () => { toggleFiringArcs(); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
}

/** Token HUD buttons (turn left / right, firing arcs). */
function addHudButtons(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const token = hud.object;
  if (!root || !TURNING.has(token?.actor?.type) || root.querySelector('.mf-facing-hud')) return;
  const col = root.querySelector('.col.right') ?? root;
  const wrap = document.createElement('div');
  wrap.className = 'mf-facing-hud';
  const btn = (cls, icon, title) => `<button type="button" class="control-icon ${cls}" title="${title}" aria-label="${title}"><i class="fas ${icon}"></i></button>`;
  wrap.innerHTML = btn('mf-turn-l', 'fa-rotate-left', 'Turn left one hexside (Q)') + btn('mf-turn-r', 'fa-rotate-right', 'Turn right one hexside (E)')
    + btn('mf-turn-undo', 'fa-arrow-rotate-left mf-undo', 'Undo turning: back to how it faced, with the MP')
    + (MARKED.has(token.actor.type) ? btn(`mf-arcs${setting('showFiringArcs', true) !== false ? ' active' : ''}`, 'fa-chart-pie', `${setting('showFiringArcs', true) !== false ? 'Hide' : 'Show'} firing arcs (Shift+F)`) : '');
  col.append(wrap);
  const on = (sel, fn) => wrap.querySelector(sel)?.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); fn(); });
  on('.mf-turn-l', () => turnSelected(-1, [token]));
  on('.mf-turn-r', () => turnSelected(1, [token]));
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
// Arc fills: forward amber, sides blue-grey, rear red; the arms' arcs are blue lines outside the fan.
const SECTOR_STYLE = { forward: [0xf2a53a, 0.22], side: [0x6f9fd8, 0.16], rear: [0xe0443a, 0.2] };
const ARM = 0x8fc3ff;
const SECTOR_LABEL = { forward: 'F', side: 'S', rear: 'R', leftArm: 'LA', rightArm: 'RA' };
const SECTOR_ORDER = { side: 0, rear: 1, forward: 2, leftArm: 3, rightArm: 4 }; // forward drawn last so its edges stay crisp
const FACING = 0xf2a53a;
const OUTLINE = 0x14181c;

/** The marker container on a token: { root, g (graphics), arcLabels }. */
function markerParts(token) {
  let m = token.mfFacing;
  if (!m || m.root?.destroyed) {
    const root = new PIXI.Container();
    root.eventMode = 'none';
    const g = root.addChild(new PIXI.Graphics());
    // One label per arc.
    const arcLabels = [0, 1, 2, 3].map(() => root.addChild(new PIXI.Text('', { fontFamily: 'Roboto Condensed, Signika, sans-serif', fontSize: 15, fontWeight: '700', fill: 0xffffff, stroke: OUTLINE, strokeThickness: 3 })));
    token.addChild(root);
    m = token.mfFacing = { root, g, arcLabels };
  }
  return m;
}

/**
 * Draw (or clear) a unit token's markers. The solid amber wedge is where the
 * unit faces — the token's rotation, which sets the hit table. When the unit is
 * selected its firing arcs are drawn: the front and rear shaded, each arm's arc
 * a line around the edge.
 */
export function drawFacing(token) {
  try {
    const actor = token?.actor;
    const show = MARKED.has(actor?.type) && setting('showFacing', true) !== false;
    if (!show) { const m = token?.mfFacing; if (m && !m.root?.destroyed) { m.g.clear(); m.drawn = ''; for (const t of m.arcLabels) t.text = ''; } return; }
    const marker = markerParts(token);
    const { root, g, arcLabels } = marker;
    const w = token.w, h = token.h, r = Math.max(w, h) / 2;
    const deg = tokenFacing(token.document) * 60;
    const arcs = token.controlled && setting('showFiringArcs', true) !== false ? arcRadius(w, h, setting('firingArcLength', 1)) : 0;
    // Tokens refresh on every animation frame: only redraw when something here changed.
    const drawn = [w, h, deg, arcs, actor.type].join('|');
    if (marker.drawn === drawn) return;
    marker.drawn = '';
    g.clear();
    for (const t of arcLabels) t.text = '';
    root.position.set(w / 2, h / 2);
    // Firing arcs of the selected unit, a short fan around the token (client setting: length in token widths).
    if (arcs) {
      const R = arcs;
      const sectors = [...arcSectors(actor)].sort((a, b) => SECTOR_ORDER[a.kind] - SECTOR_ORDER[b.kind]);
      sectors.forEach((sct, i) => {
        const from = rad(deg + sct.from), to = rad(deg + sct.to), left = sct.kind === 'leftArm', arm = left || sct.kind === 'rightArm';
        const color = arm ? ARM : SECTOR_STYLE[sct.kind][0];
        // An arm's arc runs just outside the fan (the right arm's outside the left's), ticked at both ends.
        const at = arm ? R + (left ? 5 : 11) : R;
        if (arm) {
          g.lineStyle(3, color, 0.9);
          g.moveTo(Math.cos(from) * (at - 5), Math.sin(from) * (at - 5)).lineTo(Math.cos(from) * at, Math.sin(from) * at).arc(0, 0, at, from, to)
            .lineTo(Math.cos(to) * (at - 5), Math.sin(to) * (at - 5));
        } else {
          g.beginFill(color, SECTOR_STYLE[sct.kind][1]).lineStyle(2, color, 0.9);
          g.moveTo(0, 0).arc(0, 0, R, from, to).lineTo(0, 0);
          g.endFill();
        }
        // Its letter: inside the outer edge on the arc's centre line; an arm's where only that arm reaches.
        const t = arcLabels[i];
        if (!t) return;
        const mid = arm ? rad(deg + (left ? 255 : 105)) : rad(deg + (sct.from + sct.to) / 2), out = arm ? R + (left ? 24 : 30) : R * 0.86;
        t.text = SECTOR_LABEL[sct.kind];
        t.style.fill = color;
        t.position.set(Math.cos(mid) * out - t.width / 2, Math.sin(mid) * out - t.height / 2);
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
    wedge(deg, FACING);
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
}

/** The change that points a unit token's art along its facing, or null when it does already. */
export function alignedArt(doc) {
  const rotation = facingRotation(tokenFacing(doc));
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
