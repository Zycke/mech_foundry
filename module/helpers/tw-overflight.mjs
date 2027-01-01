/**
 * Fighters over the battle map, as the ground sees them (Total Warfare pp. 106, 242-246: ground units can fire at them, tw-air-runs.mjs skyShot).
 *
 * - One that is only on the air map gets a token for as long as it is over the battle map, however high: a see-through "ghost"
 *   (token flag `overflight`: its actor's uuid), to be targeted like any unit. What hits it is on its sheet. Made and removed on the GM's client.
 * - If it comes down there in one piece the ghost becomes its token; shot down, it lies there until the encounter is over.
 * - Its way over the map is drawn, for everybody: fire from the ground is reckoned to the nearest point of that line, not to the token.
 */
import { flies } from "./tw-aero.mjs";
import { airState, airUnits, altitudeOf, inSpace } from "./tw-air.mjs";
import { battleScene, ghostOf, overSpot } from "./tw-air-runs.mjs";
import { facingRotation } from "./tw-facing.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { isShip, landed } from "./tw-ship.mjs";
import { fallingSigns, registerFalling } from "./tw-falling.mjs";
import { landingMarks } from "./tw-landing-marks.mjs";
import { sitePicture } from "./tw-landed.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { onUnitUpdate } from "./unit-updates.mjs";
import { follows } from "./tw-squad.mjs";
import { wingOf } from "./tw-wings.mjs";

const num = (v) => Number(v) || 0;
/** Is it over the battle map this turn, and on which line? */
const lineOf = (actor) => { const s = airState(actor); return s?.over && s.line && !inSpace(actor) && altitudeOf(actor) > 0 ? s.line : null; };

/* ---------------- The ghost ---------------- */

const busy = new Map();
/** Give a fighter its ghost, or take it away, as its flight has it (GM). One change after the other for each. */
export function syncGhost(actor) {
  const next = (busy.get(actor.uuid) ?? Promise.resolve()).then(() => sync(actor)).catch(e => console.warn("mech-foundry | the fighter's token over the battle map", e));
  busy.set(actor.uuid, next);
  next.finally(() => { if (busy.get(actor.uuid) === next) busy.delete(actor.uuid); });
  return next;
}
async function sync(actor) {
  const combat = globalThis.game.combat, scene = battleScene(combat), ghost = ghostOf(actor, combat);
  if (ghost) {
    if (landed(actor)) return void await ghost.update({ alpha: 1, 'flags.mech-foundry.overflight': '' }, { mfSystem: true });
    if (unitDestroyed(actor)) return;
  }
  const unit = combat && airUnits(combat).find(u => u.actor.uuid === actor.uuid), line = unit?.state && !unit.lost && !wingOf(actor) && !follows(actor) ? lineOf(actor) : null;
  if (!line) return void await ghost?.delete?.();
  if (ghost || !scene?.createEmbeddedDocuments || actor.isToken || [...(scene.tokens ?? [])].some(t => t.actor?.uuid === actor.uuid)) return;
  const proto = actor.prototypeToken?.toObject?.() ?? {}, across = isShip(actor) ? 3 * sceneHexPixels(scene) / (num(scene.grid?.size) || 100) : 0, width = across || num(proto.width) || 1, height = across || num(proto.height) || 1, near = [...(combat.combatants ?? [])].map(c => c.token).find(t => t?.parent === scene);
  await scene.createEmbeddedDocuments('Token', [{
    ...proto, ...overSpot(scene, line, { width, height }), rotation: facingRotation(unit.state.head), width, height, alpha: 0.6, name: unit.name, actorId: actor.id, actorLink: true, hidden: false,
    disposition: unit.side < 0 ? -1 : unit.side > 0 ? 1 : num(proto.disposition), displayName: 30, // (its name when pointed at)
    ...(near?.level !== undefined ? { level: near.level } : {}), // (the scene level the others are on)
    flags: { ...proto.flags, 'mech-foundry': { ...proto.flags?.['mech-foundry'], overflight: actor.uuid } }
  }], { mfSystem: true });
}
/** The air battle is over: no ghosts (GM). */
export async function clearGhosts() {
  for (const scene of globalThis.game.scenes ?? []) {
    const ids = [...(scene.tokens ?? [])].filter(t => t.flags?.['mech-foundry']?.overflight).map(t => t.id);
    if (ids.length) await scene.deleteEmbeddedDocuments('Token', ids);
  }
}

/* ---------------- The way it flies ---------------- */

const FOE = 0xff8d7c, FRIEND = 0x7db8ff, DARK = 0x11151a;
/** What is drawn: [{ line, color, text }] for every fighter over this scene that the user may see. */
export function overflights(scene = globalThis.canvas?.scene) {
  return [...(scene?.tokens ?? [])].filter(t => t.actor && flies(t.actor) && (!t.hidden || game.user.isGM) && !unitDestroyed(t.actor) && lineOf(t.actor))
    .map(t => ({ site: !!airState(t.actor)?.site, line: lineOf(t.actor), color: num(t.disposition) < 0 ? FOE : FRIEND, text: `${t.name}: altitude ${altitudeOf(t.actor)} (+${2 * altitudeOf(t.actor)} hexes), ${lineOf(t.actor).a.x === lineOf(t.actor).b.x && lineOf(t.actor).a.y === lineOf(t.actor).b.y ? 'hanging on its drive' : `velocity ${num(t.actor.system.flight?.velocity)}`}` }));
}
/** Where DropShips have shown they will come down: their exhaust and who is in it, for everybody. */
const sites = new Map();
function drawSites(on) {
  const now = new Set();
  if (on && globalThis.game.combat) for (const u of airUnits()) {
    const site = u.state?.site;
    if (!site || u.lost || site.scene !== canvas.scene?.id) continue;
    now.add(u.actor.uuid);
    if (!sites.has(u.actor.uuid)) sites.set(u.actor.uuid, landingMarks());
    sites.get(u.actor.uuid).draw(sitePicture(u.actor, canvas.scene, site));
  }
  for (const [id, m] of sites) if (!now.has(id)) { m.clear(); sites.delete(id); }
}
let root = null;
export function drawOverflights() {
  if (root && !root.destroyed) root.destroy({ children: true });
  root = null;
  const layer = globalThis.canvas?.ready ? canvas.interface ?? canvas.stage : null, list = layer && globalThis.PIXI?.Container ? overflights() : [];
  drawSites(layer);
  const signs = layer && globalThis.PIXI?.Container ? fallingSigns() : [];
  if (!list.length && !signs.length) return;
  const px = sceneHexPixels(canvas.scene), thin = px / 26;
  root = new PIXI.Container();
  root.eventMode = "none"; root.interactiveChildren = false; root.zIndex = 5000;
  for (const s of signs) { const t = root.addChild(new PIXI.Text(s.text, { fontFamily: "Signika, Roboto, sans-serif", fontSize: px * 0.32, fontWeight: "700", fill: s.foe ? FOE : FRIEND, stroke: DARK, strokeThickness: px * 0.08, lineJoin: "round" })); t.anchor.set(0.5, 1); t.position.set(s.x, s.y); }
  for (const { line: { a, b }, color, text, site } of list) {
    const g = root.addChild(new PIXI.Graphics()), L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1 && site) continue; // (the sign at the place she lands says it)
    if (L < 1) { // (one that hangs in the air: its name above it)
      const t = root.addChild(new PIXI.Text(text, { fontFamily: "Signika, Roboto, sans-serif", fontSize: px * 0.36, fontWeight: "700", fill: color, stroke: DARK, strokeThickness: px * 0.08, lineJoin: "round" }));
      g.lineStyle(thin * 1.5, color, 0.85).drawCircle(a.x, a.y, px * 1.62); t.anchor.set(0.5, 1); t.position.set(a.x, a.y - px * 1.8); continue;
    }
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, at = (d, off = 0) => [a.x + u.x * d - u.y * off, a.y + u.y * d + u.x * off];
    // Dashes with a dark edge, and an arrowhead every few hexes.
    for (const [w, c, alpha] of [[thin * 3, DARK, 0.45], [thin * 1.5, color, 0.85]]) { g.lineStyle(w, c, alpha); for (let d = 0; d < L; d += px * 0.6) g.moveTo(...at(d)).lineTo(...at(Math.min(L, d + px * 0.36))); }
    g.lineStyle(thin * 0.6, DARK, 0.7);
    for (let d = px * 2.5; d < L; d += px * 3) g.beginFill(color, 0.95).drawPolygon([...at(d + px * 0.42), ...at(d - px * 0.12, px * 0.16), ...at(d, 0), ...at(d - px * 0.12, -px * 0.16)]).endFill();
    const t = root.addChild(new PIXI.Text(text, { fontFamily: "Signika, Roboto, sans-serif", fontSize: px * 0.32, fontWeight: "700", fill: color, stroke: DARK, strokeThickness: px * 0.08, lineJoin: "round" }));
    // Along the line and never upside down.
    let turn = Math.atan2(u.y, u.x);
    if (Math.abs(turn) > Math.PI / 2 + 0.01) turn -= Math.sign(turn) * Math.PI;
    t.anchor.set(0.5, 1); t.rotation = turn;
    const m = at(L * 0.5), up = { x: Math.sin(turn), y: -Math.cos(turn) };
    t.position.set(m[0] + up.x * px * 0.24, m[1] + up.y * px * 0.24);
  }
  layer.addChild(root);
}

export function registerOverflights() {
  registerFalling();
  let timer = 0;
  const redraw = () => { clearTimeout(timer); timer = setTimeout(() => { try { drawOverflights(); } catch (e) { console.warn("mech-foundry | could not draw the flights over the map", e); } }, 80); };
  const mine = () => !!globalThis.game.users?.activeGM?.isSelf;
  onUnitUpdate((actor, changes) => {
    if (!flies(actor) && !landed(actor)) return;
    redraw();
    if (mine() && !actor.isToken && (changes?.flags?.['mech-foundry'] || changes?.system)) syncGhost(actor);
  });
  Hooks.on("deleteCombatant", (c) => { if (mine() && c.actor && flies(c.actor)) syncGhost(c.actor); });
  Hooks.on("deleteCombat", () => { if (mine()) clearGhosts(); });
  Hooks.on("updateCombat", (combat, changed) => { if (mine() && foundry.utils.getProperty(changed, 'flags.mech-foundry.air.on') === false) clearGhosts(); });
  for (const name of ["canvasReady", "createToken", "updateToken", "deleteToken", "updateCombat", "deleteCombat"]) Hooks.on(name, redraw);
}
