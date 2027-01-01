/**
 * Two overlays on the battle map, for whoever switched them on only:
 *
 * - Ranges: as far as the weapons of the unit in the command bar reach, each in its own firing arc: short, medium and long range, and what lies within minimum range. Of all its
 *   weapons, of those ticked in the bar, or of the one the mouse is over there.
 * - Terrain: what the terrain regions are, as outlines with a tint and a name, and the hex under the mouse in words (players don't see the regions themselves).
 */
import { inArc, tokenFacing, twistOf, weaponArc } from "../helpers/tw-facing.mjs";
import { unitWeapons } from "../helpers/tw-combat.mjs";
import { isArtillery } from "../helpers/tw-weapons.mjs";
import { sceneHexPixels } from "../helpers/tw-scale.mjs";
import { TERRAIN_TYPES, describeHex, hexAt, terrainRegions } from "../helpers/tw-terrain.mjs";
import { ciRangeBracket } from "../helpers/tw-infantry.mjs";
import { flies } from "../helpers/tw-aero.mjs";
import { landed } from "../helpers/tw-ship.mjs";

const num = (v) => Number(v) || 0, rad = (deg) => (deg - 90) * Math.PI / 180, DARK = 0x11151a;
const host = () => globalThis.PIXI && (globalThis.canvas?.interface ?? globalThis.canvas?.stage);
const fresh = (z) => { const root = new PIXI.Container(); root.eventMode = "none"; root.interactiveChildren = false; root.zIndex = z; host().addChild(root); return root; };

/* ---------------- Ranges ---------------- */

/** Where an arc begins and ends, clockwise from straight ahead: [{ from, to }] in degrees; the whole circle for weapons that fire all round. */
export function arcSpans(arc) {
  const step = 5, on = Array.from({ length: 360 / step }, (_, i) => inArc(arc, i * step + step / 2));
  if (on.every(Boolean)) return [{ from: 0, to: 360 }];
  const out = [];
  for (let i = 0; i < on.length; i++) if (on[i] && !on[(i + on.length - 1) % on.length]) { let n = 0; while (on[(i + n) % on.length]) n++; out.push({ from: i * step, to: (i + n) * step }); }
  return out;
}
/** What to draw for some weapons: [{ min, s, m, l (hexes), arc, turn (the facing it is measured from, degrees), name }], the same reach in the same arc once. */
export function rangeShapes(actor, doc, ids = null) {
  const legs = tokenFacing(doc) * 60, torso = legs + twistOf(doc) * 60, seen = new Map();
  for (const w of unitWeapons(actor)) {
    if (w.destroyed || isArtillery(w) || (ids && !ids.has(w.id))) continue;
    const rows = w.ciType ? Array.from({ length: 24 }, (_, d) => ciRangeBracket(w.ciType, d)).filter(r => r.inRange).map(r => r.mod) : null, [s, m, l] = rows ? [rows.findLastIndex(r => r <= 0), rows.findLastIndex(r => r <= 2), rows.length - 1] : [w.rangeS ?? w.short, w.rangeM ?? w.medium, w.rangeL ?? w.long].map(num);
    if (!(l > 0)) continue;
    const { arc, twists } = weaponArc(actor, w), turn = twists ? torso : legs, key = [s, m, l, num(w.rangeMin), arc, turn].join("|"), had = seen.get(key);
    if (had) had.names.push(w.name); else seen.set(key, { min: num(w.rangeMin), s, m, l, arc, turn, names: [w.name || "Weapon"] });
  }
  return [...seen.values()].sort((a, b) => b.l - a.l);
}
const BANDS = [["l", 0xff7a5c, 0.07], ["m", 0xf4d35e, 0.09], ["s", 0x5fc46a, 0.13]];

class Ranges {
  #root = null; #on = false; #drawn = "";
  get on() { return this.#on; }
  toggle() { this.#on = !this.#on; if (!this.#on) this.clear(); return this.#on; }
  clear() { if (this.#root && !this.#root.destroyed) this.#root.destroy({ children: true }); this.#root = null; this.#drawn = ""; }
  /** Draw for a token; `ids`: only these weapons. */
  draw(token, ids = null) {
    const actor = token?.actor;
    if (!this.#on || !host() || !token?.center || !actor || (flies(actor) && !landed(actor))) { this.clear(); return; }
    const doc = token.document, shapes = rangeShapes(actor, doc._source ?? doc, ids?.size ? ids : null), at = { x: num(doc._source?.x ?? doc.x) + token.w / 2, y: num(doc._source?.y ?? doc.y) + token.h / 2 }, px = sceneHexPixels(doc.parent ?? canvas.scene);
    const drawn = JSON.stringify([at, px, shapes]);
    if (drawn === this.#drawn && this.#root && !this.#root.destroyed) return;
    this.clear();
    if (!shapes.length || !(px > 0)) return;
    const root = this.#root = fresh(5200), g = root.addChild(new PIXI.Graphics()), thin = Math.max(1.5, px / 30), few = shapes.length <= 3;
    const label = (text, deg, r, color) => { const t = root.addChild(new PIXI.Text(text, { fontFamily: "Signika, Roboto, sans-serif", fontSize: px * 0.42, fontWeight: "700", fill: color, stroke: DARK, strokeThickness: px * 0.08 })); t.anchor.set(0.5); t.position.set(at.x + Math.cos(rad(deg)) * r, at.y + Math.sin(rad(deg)) * r); };
    for (const q of shapes) for (const span of arcSpans(q.arc)) {
      const a = rad(q.turn + span.from), b = rad(q.turn + span.to), round = span.to - span.from >= 360, sector = (r) => { if (round) g.drawCircle(at.x, at.y, r); else g.moveTo(at.x, at.y).arc(at.x, at.y, r, a, b).lineTo(at.x, at.y); }, edge = (n) => (n + 0.5) * px, mid = q.turn + (span.from + span.to) / 2;
      for (const [k, color, alpha] of BANDS) { if (!(q[k] > 0)) continue; g.lineStyle(thin, color, 0.85).beginFill(color, few ? alpha : alpha / 2); sector(edge(q[k])); g.endFill(); if (few) label(String(q[k]), mid, edge(q[k]) - px * 0.45, color); }
      // Too close for it: harder to hit by 1 and more.
      if (q.min > 0) { g.lineStyle(thin * 1.4, 0xff4b3e, 1).beginFill(0xff4b3e, 0.16); sector(edge(q.min)); g.endFill(); if (few) label(`min ${q.min}`, mid + (round ? 180 : 0), edge(q.min) - px * 0.45, 0xffb0a6); }
    }
    this.#drawn = drawn;
  }
}
export const ranges = new Ranges();

/* ---------------- Terrain ---------------- */

/** What a region is called on the map, or '' for what isn't worth a word. */
export const terrainName = (r) => r.terrain === "clear" ? r.level ? `Level ${r.level}` : "" : [r.terrain === "building" ? `${r.buildingClass[0].toUpperCase()}${r.buildingClass.slice(1)} building, CF ${Math.max(0, r.cf - r.damage)}, ${r.height} up` : r.terrain === "water" ? `Water ${r.depth}` : TERRAIN_TYPES[r.terrain].label, r.level ? `level ${r.level}` : ""].filter(Boolean).join(", ");
/** Its outlines: [[x, y, x, y, …]], with `hole` on those that are cut out. */
function outlines(region) {
  const list = region.polygons ?? region.object?.polygons ?? [];
  return [...list].map(p => ({ points: [...(p.points ?? p)], hole: p.isHole === true || p.isPositive === false })).filter(p => p.points.length >= 6);
}
/** Strong enough to matter for cover or sight: drawn with a bolder edge. */
const COVER = new Set(["lightWoods", "heavyWoods", "ultraWoods", "lightJungle", "heavyJungle", "ultraJungle", "building", "industrial", "fortified", "lightSmoke", "heavySmoke"]);

class TerrainView {
  #root = null; #on = false; #tip = null; #frame = 0;
  get on() { return this.#on; }
  toggle(on = !this.#on) { this.#on = on; this.draw(); return this.#on; }
  clear() { if (this.#root && !this.#root.destroyed) this.#root.destroy({ children: true }); this.#root = null; this.#tip?.remove(); this.#tip = null; }
  draw() {
    this.clear();
    if (!this.#on || !host() || !canvas.scene) return;
    const all = terrainRegions(canvas.scene), px = sceneHexPixels(canvas.scene);
    const root = this.#root = fresh(5100), g = root.addChild(new PIXI.Graphics());
    for (const r of all) {
      const name = terrainName(r), hills = r.terrain === "clear", color = Number.parseInt((hills ? "#c9a46a" : TERRAIN_TYPES[r.terrain].color).slice(1), 16), polys = outlines(r.region), bold = COVER.has(r.terrain) || r.level > 0;
      if (!name || !polys.length) continue;
      g.lineStyle(bold ? 3 : 1.5, color, 0.95).beginFill(color, hills ? 0.12 : 0.28);
      for (const p of polys.filter(x => !x.hole)) { g.drawPolygon(p.points); }
      g.endFill();
      for (const p of polys.filter(x => x.hole)) g.lineStyle(1.5, DARK, 0.9).drawPolygon(p.points);
      // A name on each piece that is large enough for it.
      for (const p of polys.filter(x => !x.hole)) {
        const xs = p.points.filter((_, i) => i % 2 === 0), ys = p.points.filter((_, i) => i % 2), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
        if (Math.max(w, h) < px * 1.5) continue;
        const t = root.addChild(new PIXI.Text(name, { fontFamily: "Signika, Roboto, sans-serif", fontSize: Math.max(12, Math.min(px * 0.4, w / name.length * 1.7)), fontWeight: "700", fill: 0xffffff, stroke: DARK, strokeThickness: 4, align: "center" }));
        t.anchor.set(0.5); t.position.set((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2);
      }
    }
    this.#tip = Object.assign(document.createElement("div"), { className: "mf-terrain-tip" });
    document.body.append(this.#tip);
    if (!all.length) this.#tip.textContent = "No terrain is drawn on this scene";
  }
  /** The hex under the mouse, in words. */
  point(ev) {
    if (!this.#on || !this.#tip || this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      if (!this.#tip || !canvas?.ready) return;
      const all = terrainRegions(canvas.scene), over = ev.target?.closest?.("#mf-hud, #sidebar, .application, #ui-left, #ui-top"), at = canvas.canvasCoordinatesFromClient?.({ x: ev.clientX, y: ev.clientY });
      if (all.length) this.#tip.textContent = at ? describeHex(hexAt(at, all)) : "";
      this.#tip.style.display = over || !this.#tip.textContent ? "none" : "";
      this.#tip.style.transform = `translate(${Math.min(window.innerWidth - 260, ev.clientX + 16)}px, ${ev.clientY + 18}px)`;
    });
  }
}
export const terrainView = new TerrainView();

/** During init. */
export function registerOverlayKeys(refresh) {
  game.keybindings.register("mech-foundry", "terrainView", { name: "MECHFOUNDRY.KeyTerrain", hint: "MECHFOUNDRY.KeyTerrainHint", editable: [{ key: "KeyT", modifiers: ["Shift"] }], onDown: () => { terrainView.toggle(); refresh(); return true; }, precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY });
  game.keybindings.register("mech-foundry", "weaponRanges", { name: "MECHFOUNDRY.KeyRanges", hint: "MECHFOUNDRY.KeyRangesHint", editable: [{ key: "KeyR", modifiers: ["Shift"] }], onDown: () => { ranges.toggle(); refresh(); return true; }, precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL });
}
export function registerOverlays(refresh) {
  Hooks.on("canvasTearDown", () => { ranges.clear(); terrainView.clear(); });
  Hooks.on("canvasReady", () => { terrainView.draw(); refresh(); });
  for (const name of ["createRegion", "updateRegion", "deleteRegion", "createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) Hooks.on(name, () => { if (terrainView.on) setTimeout(() => terrainView.draw(), 50); });
  Hooks.once("ready", () => window.addEventListener("pointermove", (ev) => terrainView.point(ev)));
  Hooks.on("getSceneControlButtons", (controls) => {
    const tools = controls?.tokens?.tools;
    if (tools) tools.mfTerrain = { name: "mfTerrain", title: "MECHFOUNDRY.KeyTerrain", icon: "fa-solid fa-mountain-sun", order: Object.keys(tools).length, button: true, onChange: () => { terrainView.toggle(); refresh(); } };
  });
}
