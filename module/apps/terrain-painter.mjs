/**
 * The Terrain Painter (GM): a section of its own at the bottom of the scene
 * controls. While it is open a grid of 30 m hexes lies over the map, on this
 * screen only, and a window says what to paint. A stroke is saved when the
 * mouse button is let go, as terrain regions (helpers/tw-hexpaint.mjs).
 *
 * The mouse is caught before the canvas sees it (left button on the map only),
 * so tokens and the selection box stay out of the way; the right button and the
 * wheel still pan and zoom.
 */
import { HexPaint, LAYERS, LAYER_KEYS, SETTINGS, handDrawn, hexGrid, isSingle, planRegions, readPaint, takeOver, thing, thingName } from "../helpers/tw-hexpaint.mjs";
import { TERRAIN_BEHAVIOR, TERRAIN_TYPES } from "../helpers/tw-terrain.mjs";
import { sceneHexPixels, sceneUnitMeters } from "../helpers/tw-scale.mjs";
import { MINE_KINDS, mineRegions, setField } from "../helpers/tw-mines.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export const CONTROL = "mfTerrain";
const TOOLS = {
  paint: { title: "Paint terrain", icon: "fa-solid fa-paintbrush" },
  erase: { title: "Erase the ticked layers (or hold Shift)", icon: "fa-solid fa-eraser" },
  fill: { title: "Fill an area that has the same terrain", icon: "fa-solid fa-fill-drip" },
  pick: { title: "Copy a hex's terrain (or hold Alt)", icon: "fa-solid fa-eye-dropper" },
  mines: { title: "Lay mines, seen by the GM only (hold Shift to take them away)", icon: "fa-solid fa-land-mine-on" }
};
const MOST_HEXES = 40000, SMALLEST = 8, STEPS = 50;
const hexColor = (c) => Number.parseInt(String(c).replace("#", ""), 16) || 0;

export class TerrainPainter extends HandlebarsApplicationMixin(ApplicationV2) {
  static #instance = null;
  static get instance() { return (this.#instance ??= new this()); }
  static get isOpen() { return !!this.#instance?.grid; }

  /** @override */
  static DEFAULT_OPTIONS = {
    id: "mf-terrain-painter", classes: ["mech-foundry", "mf-painter"], tag: "div",
    window: { title: "Terrain Painter", icon: "fa-solid fa-paintbrush", resizable: false },
    position: { width: 384, top: 80, left: 130 },
    actions: {
      tool: function (_e, el) { ui.controls?.activate?.({ control: CONTROL, tool: el.dataset.tool }); this.useTool(el.dataset.tool); },
      size: function (_e, el) { this.brush.size = Number(el.dataset.size) || 1; this.render(); },
      undo: function () { return this.undo(); },
      takeOver: function () { return this.takeOver(); },
      clearAll: function () { return this.clearAll(); }
    }
  };
  /** @override */
  static PARTS = { form: { template: "systems/mech-foundry/templates/apps/terrain-painter.hbs" } };

  grid = null;
  paint = new HexPaint();
  scene = null;
  tool = "paint";
  brush = { size: 1, on: { ground: true, elevation: false, structure: false, condition: false }, type: { ground: "lightWoods", elevation: "clear", structure: "paved", condition: "fire" }, values: {} };
  mines = { kind: "conventional", density: 10, setting: 50 };
  #mining = null;
  #steps = [];
  #stroke = null;
  #hover = null;
  #overlay = null;
  #queue = Promise.resolve();
  #saving = 0;
  #frame = 0;
  #reload = 0;
  /** Changed by something else since the paint was read? */
  #stale = false;
  /** Changes not on the scene yet, oldest first: [hex → { layer: thing or null }]. */
  #pending = [];

  /* ---- Opening and closing ---- */

  /** Bring the painter in line with the scene controls: open while its section is active, on the scene in view. */
  static sync() {
    const active = !!game.user?.isGM && ui.controls?.control?.name === CONTROL && !!canvas?.ready;
    const p = this.#instance;
    if (active) { this.instance.useTool(ui.controls.tool?.name); if (!this.isOpen || p.scene !== canvas.scene) this.instance.start(); }
    else if (this.isOpen) p.stop();
  }

  /** Lay the grid over the scene in view. */
  start() {
    this.stop(false);
    const scene = canvas.scene, px = sceneHexPixels(scene), rect = scene?.dimensions?.sceneRect ?? canvas.dimensions?.sceneRect;
    const problem = !rect ? "There is no scene to paint." : sceneUnitMeters(scene.grid?.units) === null ? `This scene is measured in "${scene.grid?.units || "nothing"}": set its grid to metres first (for example 120 px = 30 m), so that a hex can be 30 m.`
      : !(px >= SMALLEST) ? "A 30 m hex would be too small to paint at this scene's scale. Check the grid distance and units." : "";
    if (problem) { ui.notifications.warn(problem); return false; }
    const grid = hexGrid({ px, x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    if (grid.cols * grid.rows > MOST_HEXES) { ui.notifications.warn(`This map is ${Math.round(rect.width / px * 30)} m wide: too many hexes to paint. Check the grid distance and units.`); return false; }
    Object.assign(this, { grid, scene, paint: readPaint(scene, grid) });
    this.#steps = []; this.#pending = []; this.#stale = false;
    this.#overlay = this.#build();
    for (const [type, fn] of Object.entries(this.#listeners)) window.addEventListener(type, fn, true);
    this.#draw();
    this.render({ force: true });
    return true;
  }

  /** Take the grid away. Strokes already made are saved. */
  stop(close = true) {
    for (const [type, fn] of Object.entries(this.#listeners)) window.removeEventListener(type, fn, true);
    if (this.#stroke) this.#finish();
    this.#frame = 0;
    if (this.#overlay && !this.#overlay.root.destroyed) this.#overlay.root.destroy({ children: true });
    this.#overlay = null;
    this.grid = null; this.scene = null; this.#hover = null;
    if (close && this.rendered) super.close({ animate: false });
  }

  /** @override The window's close button leaves the painter altogether. */
  async close(options = {}) {
    if (this.grid) {
      this.stop(false);
      if (ui.controls?.control?.name === CONTROL) await ui.controls.activate?.({ control: "tokens" });
    }
    return super.close(options);
  }

  useTool(tool) {
    if (!TOOLS[tool] || tool === this.tool) return;
    this.tool = tool;
    if (this.rendered) this.render();
    this.#draw();
  }

  /** Something else changed the scene's regions: read them again. */
  static changed(scene, userId) {
    const p = this.#instance;
    if (!p?.grid || p.scene !== scene || (p.#saving && userId === game.user.id)) return;
    p.#stale = true;
    p.#refreshSoon();
  }
  #refreshSoon() {
    clearTimeout(this.#reload);
    this.#reload = setTimeout(() => {
      if (!this.grid || !this.#stale) return;
      if (this.#stroke || this.#saving) return this.#refreshSoon();
      this.#reread();
      this.#steps = [];
      this.render();
    }, 150);
  }
  /** What is on the scene, with the changes still on their way there on top. */
  #reread() {
    const paint = readPaint(this.scene, this.grid);
    for (const change of [...this.#pending, ...(this.#stroke ? [this.#changes(this.#stroke.before)] : [])])
      for (const [k, layers] of change) for (const [l, t] of Object.entries(layers)) paint.set(k, l, t);
    this.paint = paint;
    this.#stale = false;
    this.#draw();
  }
  /** What a stroke changed: hex → { layer: thing or null }. */
  #changes(before) {
    return new Map([...before].map(([k, was]) => { const now = this.paint.get(k); return [k, Object.fromEntries(LAYER_KEYS.filter(l => was[l] !== now[l]).map(l => [l, now[l] ?? null]))]; }));
  }

  /* ---- The window ---- */

  /** What each ticked layer gets: { layer: thing | null }. */
  things() {
    return Object.fromEntries(LAYER_KEYS.filter(l => this.brush.on[l]).map(l => [l, this.brush.type[l] ? thing(this.brush.type[l], this.brush.values[this.brush.type[l]]) : null]));
  }

  /** @override */
  async _prepareContext() {
    const b = this.brush, terrain = (t) => ({ value: t, label: TERRAIN_TYPES[t]?.label ?? t });
    return {
      tools: Object.entries(TOOLS).map(([id, t]) => ({ id, ...t, active: this.tool === id })),
      sizes: [1, 2, 3].map(n => ({ n, active: b.size === n, title: n === 1 ? "One hex" : `${n === 2 ? 7 : 19} hexes` })),
      layers: LAYER_KEYS.map(id => {
        const type = b.type[id], settings = Object.entries(SETTINGS[type] ?? {}).map(([field, s]) => {
          const value = b.values[type]?.[field] ?? s.initial;
          return { field, type, label: s.label, value, min: s.min, max: s.max, choices: s.choices ? Object.entries(s.choices).map(([v, label]) => ({ value: v, label, selected: v === value })) : null };
        });
        return { id, label: LAYERS[id].label, on: b.on[id], settings, color: id === "elevation" ? "#ffd27a" : TERRAIN_TYPES[type]?.color ?? "transparent",
          options: id === "elevation" ? null : [{ value: "", label: "— nothing (clears this layer) —", selected: !type }, ...LAYERS[id].types.map(t => ({ ...terrain(t), selected: t === type }))] };
      }),
      mines: this.tool !== "mines" ? null : { ...this.mines, vibra: this.mines.kind === "vibrabomb", kinds: Object.entries(MINE_KINDS).map(([value, label]) => ({ value, label, selected: value === this.mines.kind })),
        densities: [5, 10, 15, 20, 25, 30].map(n => ({ n, selected: n === this.mines.density })) },
      single: this.tool !== "mines" && b.on.structure && isSingle(b.type.structure),
      canUndo: this.tool !== "mines" && this.#steps.length > 0,
      painted: this.paint.hexes.size,
      byHand: this.grid ? handDrawn(this.scene, this.grid).length : 0
    };
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    if (this.element.dataset.wired) return;
    this.element.dataset.wired = "1";
    this.element.addEventListener("change", (ev) => {
      const { layer, field, terrain, mine } = ev.target.dataset, b = this.brush;
      if (mine) { this.mines[mine] = mine === "kind" ? ev.target.value : Math.max(5, Math.min(mine === "setting" ? 100 : 30, Number(ev.target.value) || 10)); return this.render(); }
      if (!layer) return;
      if (ev.target.type === "checkbox" && !field) b.on[layer] = ev.target.checked;
      else {
        if (field) (b.values[terrain] ??= {})[field] = ev.target.value;
        else b.type[layer] = ev.target.value;
        b.on[layer] = true; // setting it means wanting it
      }
      this.render();
    });
  }

  #say(text) {
    const el = this.element?.querySelector?.(".mf-painter-hover");
    if (el) el.textContent = text;
  }

  /* ---- The mouse ---- */

  #listeners = {
    pointerdown: (ev) => this.#down(ev),
    pointermove: (ev) => this.#move(ev),
    pointerup: (ev) => { if (this.#mining && ev.button === 0) { this.#eat(ev); this.#mining = null; } if (this.#stroke && ev.button === 0) { this.#eat(ev); this.#finish(); } },
    pointercancel: () => { this.#mining = null; if (this.#stroke) this.#finish(); },
    keydown: (ev) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.key?.toLowerCase() !== "z" || ev.shiftKey || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target?.tagName ?? "") || ev.target?.isContentEditable) return;
      this.#eat(ev);
      this.undo();
    }
  };
  #eat(ev) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  #onMap(ev) { return !!ev.target && (ev.target === canvas.app?.view || ev.target.id === "board"); }
  #point(ev) { return canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY }); }

  #down(ev) {
    if (ev.button !== 0 || !this.#onMap(ev)) return;
    this.#eat(ev);
    const p = this.#point(ev), k = this.grid.at(p), tool = ev.altKey ? "pick" : ev.shiftKey ? "erase" : this.tool;
    if (!k) return;
    if (this.tool === "mines") { this.#mining = { away: ev.shiftKey, last: p, done: new Set() }; return this.#mine(this.grid.brush(k, this.brush.size)); }
    if (tool === "pick") return this.pick(k);
    if (!LAYER_KEYS.some(l => this.brush.on[l])) { ui.notifications.warn("Tick a layer to paint first."); return; }
    const things = tool === "erase" ? Object.fromEntries(LAYER_KEYS.filter(l => this.brush.on[l]).map(l => [l, null])) : this.things();
    this.#stroke = { tool, things, last: p, before: new Map() };
    // A building or bridge is one region: begun on one, the stroke extends it and gives it these settings; begun elsewhere, it is a new one.
    const one = things.structure;
    if (one && isSingle(one.terrain)) {
      const here = this.paint.get(k).structure;
      one.id = here?.terrain === one.terrain ? here.id : foundry.utils.randomID();
      if (here?.id === one.id) this.#lay([...this.paint.hexes].filter(([, h]) => h.structure?.id === one.id).map(([h]) => h), { structure: one });
    }
    if (tool === "fill") {
      this.#lay(this.paint.area(k, LAYER_KEYS.find(l => l in things), this.grid));
      return this.#finish();
    }
    this.#lay(this.grid.brush(k, this.brush.size));
  }

  #move(ev) {
    if (!this.#stroke && !this.#mining && !this.#onMap(ev)) { if (this.#hover) { this.#hover = null; this.#draw(); } return; }
    const p = this.#point(ev), k = this.grid.at(p);
    if (k !== this.#hover) {
      this.#hover = k;
      const h = k ? this.paint.get(k) : {}, here = LAYER_KEYS.map(l => thingName(h[l])).filter(Boolean);
      this.#say(k ? here.join(" · ") || "Nothing painted here" : "");
      this.#draw();
    }
    if (this.#mining) {
      this.#eat(ev);
      for (const h of this.grid.between(this.#mining.last, p)) this.#mine(this.grid.brush(h, this.brush.size));
      this.#mining.last = p;
      return;
    }
    if (!this.#stroke) return;
    this.#eat(ev);
    for (const h of this.grid.between(this.#stroke.last, p)) this.#lay(this.grid.brush(h, this.brush.size));
    this.#stroke.last = p;
  }

  /** Lay mines on these hexes, or take them away; each hex once a stroke. */
  #mine(keys) {
    const { away, done } = this.#mining, { scene, grid } = this, field = away ? null : { ...this.mines };
    const fresh = keys.filter(k => !done.has(k));
    if (!fresh.length) return;
    for (const k of fresh) done.add(k);
    this.#saving++;
    this.#queue = this.#queue.then(async () => { for (const k of fresh) await setField(scene, grid.centre(k), field); })
      .catch(err => { console.error("mech-foundry | terrain painter", err); ui.notifications.error("The mines could not be laid."); })
      .finally(() => { this.#saving--; if (this.grid === grid) this.#draw(); });
  }

  /** Put the stroke's things on these hexes. */
  #lay(keys, things = this.#stroke.things) {
    const { before } = this.#stroke;
    let any = false;
    for (const k of keys) {
      const was = this.paint.get(k);
      for (const [layer, t] of Object.entries(things)) if (this.paint.set(k, layer, t)) { any = true; if (!before.has(k)) before.set(k, was); }
    }
    if (any) this.#draw();
  }

  #finish() {
    const { before } = this.#stroke;
    this.#stroke = null;
    if (!before.size) return;
    this.#steps = [...this.#steps, before].slice(-STEPS);
    this.save(before);
  }

  /** Take a hex's terrain into the window. */
  pick(k) {
    const h = this.paint.get(k), b = this.brush;
    if (!Object.keys(h).length) { ui.notifications.info("Nothing is painted on that hex."); return; }
    for (const l of LAYER_KEYS) {
      b.on[l] = !!h[l];
      if (!h[l]) continue;
      const { terrain, ...values } = h[l];
      delete values.id;
      if (!LAYERS[l].types.includes(terrain)) { b.on[l] = false; continue; }
      b.type[l] = terrain; b.values[terrain] = values;
    }
    if (this.tool === "pick") { this.useTool("paint"); ui.controls?.activate?.({ control: CONTROL, tool: "paint" }); }
    this.render();
  }

  /* ---- Saving ---- */

  /**
   * Bring the scene's regions in line with the paint, one stroke after another.
   * @param {Map} before      the hexes changed, as they were
   * @param {string[]} remove regions to delete besides
   */
  save(before = new Map(), remove = []) {
    const { scene, grid } = this, change = this.#changes(before), here = () => this.grid === grid;
    this.#pending.push(change);
    this.#saving++;
    const job = this.#queue.then(async () => {
      let paint = this.paint;
      if (here()) { if (this.#stale) this.#reread(); paint = this.paint; }
      else { // closed meanwhile: the scene as it is, and this stroke
        paint = readPaint(scene, grid);
        for (const [k, layers] of change) for (const [l, t] of Object.entries(layers)) paint.set(k, l, t);
      }
      const plan = planRegions(paint, scene, grid), gone = [...new Set([...plan.remove, ...remove])];
      if (gone.length) await scene.deleteEmbeddedDocuments("Region", gone);
      if (plan.update.length) await scene.updateEmbeddedDocuments("Region", plan.update);
      if (plan.create.length) await scene.createEmbeddedDocuments("Region", plan.create);
    }).catch(err => {
      console.error("mech-foundry | terrain painter", err);
      ui.notifications.error("The painted terrain could not be saved. The hexes show what is on the scene.");
      if (here()) { this.#pending = []; this.#steps = []; this.#reread(); }
    }).finally(() => {
      this.#saving--;
      if (here()) { this.#pending = this.#pending.filter(c => c !== change); this.#draw(); this.render(); }
    });
    this.#queue = job;
    return job;
  }

  /** Take back the last stroke. */
  undo() {
    const step = this.#steps.at(-1);
    if (!step || this.#stroke) return;
    this.#steps = this.#steps.slice(0, -1);
    const before = new Map([...step.keys()].map(k => [k, this.paint.get(k)]));
    for (const [k, h] of step) for (const l of LAYER_KEYS) this.paint.set(k, l, h[l] ?? null);
    this.#draw();
    return this.save(before);
  }

  async takeOver() {
    const n = handDrawn(this.scene, this.grid).length;
    if (!n || !await DialogV2.confirm({ window: { title: "Convert to hexes" }, rejectClose: false,
      content: `<p>Put ${n} hand-drawn terrain region${n === 1 ? "" : "s"} onto the hexes? Each hex takes what lies at its middle, and the regions drawn by hand are deleted. This can't be undone.</p>` })) return;
    const was = new Map(this.paint.hexes), used = takeOver(this.paint, this.scene, this.grid);
    this.#steps = [];
    return this.save(new Map([...this.paint.hexes.keys()].map(k => [k, was.get(k) ?? {}])), used);
  }

  async clearAll() {
    if (!this.paint.hexes.size || !await DialogV2.confirm({ window: { title: "Clear all paint" }, rejectClose: false, content: "<p>Remove everything painted on this scene? Regions drawn by hand stay.</p>" })) return;
    this.#stroke = { things: Object.fromEntries(LAYER_KEYS.map(l => [l, null])), before: new Map() };
    this.#lay([...this.paint.hexes.keys()]);
    this.#finish();
  }

  /** Every stroke so far is on the scene. */
  settled() { return this.#queue; }

  /* ---- The grid on the canvas ---- */

  #build() {
    const root = new PIXI.Container(), g = this.grid, lines = new PIXI.Graphics(), fills = new PIXI.Graphics(), marks = new PIXI.Container(), cursor = new PIXI.Graphics();
    root.eventMode = "none"; root.interactiveChildren = false; root.zIndex = 5000;
    lines.lineStyle(Math.max(1, g.px / 55), 0xffffff, 0.45);
    // Half of every hex's sides: its neighbours draw the others.
    for (const k of g.all()) { const c = g.corners(k); lines.moveTo(c[2].x, c[2].y); for (const i of [3, 4, 5, 0]) lines.lineTo(c[i].x, c[i].y); }
    root.addChild(fills, lines, marks, cursor);
    (canvas.interface ?? canvas.stage).addChild(root);
    return { root, fills, marks, cursor };
  }

  /** Redraw with the next frame, once however much changed. */
  #draw() {
    if (this.#frame || !this.#overlay) return;
    const id = this.#frame = requestAnimationFrame(() => { if (this.#frame !== id) return; this.#frame = 0; this.#redraw(); });
  }

  #redraw() {
    if (!this.#overlay || this.#overlay.root.destroyed || !this.grid) return;
    const { fills, marks, cursor } = this.#overlay, g = this.grid, flat = (c) => c.flatMap(p => [p.x, p.y]);
    const shrink = (k, f) => { const m = g.centre(k); return flat(g.corners(k).map(p => ({ x: m.x + (p.x - m.x) * f, y: m.y + (p.y - m.y) * f }))); };
    fills.clear();
    for (const c of marks.removeChildren()) c.destroy();
    for (const [k, h] of this.paint.hexes) {
      if (h.ground) fills.beginFill(hexColor(TERRAIN_TYPES[h.ground.terrain]?.color), 0.5).drawPolygon(flat(g.corners(k))).endFill();
      if (h.elevation) fills.lineStyle(g.px / 18, h.elevation.level > 0 ? 0xffd27a : 0x6fa8ff, 0.8).drawPolygon(shrink(k, 0.92)).lineStyle(0);
      if (h.structure) fills.beginFill(hexColor(TERRAIN_TYPES[h.structure.terrain]?.color), 0.85).drawPolygon(shrink(k, 0.62)).endFill();
      if (h.condition) { const m = g.centre(k); fills.lineStyle(g.px / 40, 0x000000, 0.6).beginFill(hexColor(TERRAIN_TYPES[h.condition.terrain]?.color), 0.9).drawCircle(m.x, m.y - g.px * 0.27, g.px * 0.17).endFill().lineStyle(0); }
      const label = [h.elevation && `${h.elevation.level > 0 ? "+" : "−"}${Math.abs(h.elevation.level)}`, h.ground?.terrain === "water" && `≈${h.ground.depth}`, h.structure?.cf && `CF ${h.structure.cf}`].filter(Boolean).join("\n");
      if (!label) continue;
      const t = new PIXI.Text(label, { fontFamily: "Signika, Roboto, sans-serif", fontSize: g.px * (h.structure?.cf ? 0.26 : 0.36), fontWeight: "700", fill: 0xffffff, stroke: 0x111111, strokeThickness: g.px * 0.05, align: "center" }), m = g.centre(k);
      t.anchor.set(0.5); t.position.set(m.x, m.y);
      marks.addChild(t);
    }
    for (const f of mineRegions(this.scene)) {
      const m = f.patch;
      if (!m) continue;
      fills.lineStyle(g.px / 30, 0x000000, 0.7).beginFill(f.revealed ? 0xe67e22 : 0xc0392b, 0.95).drawCircle(m.x, m.y + g.px * 0.26, g.px * 0.17).endFill().lineStyle(0);
      const t = new PIXI.Text(`${{ conventional: "", inferno: "I", active: "A", vibrabomb: "V" }[f.kind]}${f.density}`, { fontFamily: "Signika, Roboto, sans-serif", fontSize: g.px * 0.19, fontWeight: "700", fill: 0xffffff });
      t.anchor.set(0.5); t.position.set(m.x, m.y + g.px * 0.26);
      marks.addChild(t);
    }
    cursor.clear();
    if (this.#hover) {
      cursor.lineStyle(Math.max(2, g.px / 30), this.tool === "erase" ? 0xff6b5a : 0xffa62b, 1);
      for (const k of ["fill", "pick"].includes(this.tool) ? [this.#hover] : g.brush(this.#hover, this.brush.size)) cursor.drawPolygon(flat(g.corners(k)));
    }
  }
}

/** The section in the scene controls, and what keeps the painter current. */
export function registerTerrainPainter() {
  Hooks.on("getSceneControlButtons", (controls) => {
    if (!controls || Array.isArray(controls)) return;
    controls[CONTROL] = {
      name: CONTROL, title: "Terrain Painter", icon: "fa-solid fa-paintbrush", visible: !!game.user?.isGM,
      order: Math.max(0, ...Object.values(controls).map(c => Number(c?.order) || 0)) + 1, activeTool: "paint",
      onChange: () => TerrainPainter.sync(), onToolChange: () => TerrainPainter.sync(),
      tools: Object.fromEntries(Object.entries(TOOLS).map(([name, t], order) => [name, { name, order, ...t }]))
    };
  });
  // The controls say which section is open; the canvas may be another scene's by now.
  Hooks.on("renderSceneControls", () => TerrainPainter.sync());
  Hooks.on("canvasReady", () => TerrainPainter.sync());
  Hooks.on("canvasTearDown", () => { if (TerrainPainter.isOpen) TerrainPainter.instance.stop(false); });
  for (const op of ["create", "update", "delete"]) {
    Hooks.on(`${op}Region`, (region, ...rest) => TerrainPainter.changed(region.parent, rest.at(-1)));
    Hooks.on(`${op}RegionBehavior`, (b, ...rest) => { if (b.type === TERRAIN_BEHAVIOR) TerrainPainter.changed(b.parent?.parent, rest.at(-1)); });
  }
}
