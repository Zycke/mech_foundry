/**
 * The camouflage picker: MegaMek's patterns by faction, or a plain colour, each
 * shown on the unit itself, and what to paint with it: the unit, the selected
 * tokens, a folder or a company unit. Opened from a unit's sheet, the Actors
 * tab (a unit or a folder), a token's HUD, the importer and the MTOE chart.
 */
import { COLORS, camoFactions, camoFind, camoList, cleanCamo, sameCamo } from "../helpers/unit-camo.mjs";
import { boxActors, camoDue, camoOf, loadPatterns, loadPixels, paintUnits, paintable, paintedPixels, plainUrl, setBoxCamo } from "../helpers/camo-paint.mjs";
import { registerCamoRequests, requestCamo } from "./camo-request.mjs";
import { SPRITE_TYPES, pooled } from "../helpers/megamek-sprites.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const T = "systems/mech-foundry/templates/apps/camo";
const MOST = 400; // tiles shown at once
const t = (key, data) => data ? game.i18n.format(`MECHFOUNDRY.Camo.${key}`, data) : game.i18n.localize(`MECHFOUNDRY.Camo.${key}`);

const uniq = (list) => [...new Set(list.filter(Boolean))];
/** Actors in a folder and the folders in it. */
const folderActors = (folder) => [folder, ...(folder.getSubfolders?.(true) ?? [])].flatMap(f => [...(f.contents ?? [])]);

/** Say how a painting went. */
function report({ done, skipped, failed, reason }) {
  if (done) ui.notifications.info(t("Done", { count: done }) + (skipped ? ` ${t("Skipped", { count: skipped })}` : ""));
  else if (skipped && !failed) ui.notifications.warn(t("Skipped", { count: skipped }));
  if (failed) ui.notifications.warn(t("Failed", { count: failed, reason: game.i18n.localize(`MECHFOUNDRY.Sprites.Reason.${reason}`) }));
}

/**
 * Open the picker.
 * @param {object} o
 * @param {Actor[]} [o.actors]  the unit (or units) it is for
 * @param {string} [o.label]    what to call them, when there are several
 * @param {Folder} [o.folder]   offer this folder
 * @param {Actor} [o.company]   with `box`: offer this company unit first
 * @param {string} [o.box]
 * @param {string} [o.scope]    the choice to begin with: 'units', 'tokens', 'folder' or 'box'
 */
export function openCamoPicker(o = {}) {
  const app = new CamoPicker(o);
  if (!app.scopes().length) { ui.notifications.warn(t("Nothing")); return null; }
  app.render({ force: true });
  return app;
}

/** Paint the units of a company unit that don't wear its camouflage yet. */
export async function matchCompanyUnit(company, box) {
  if (!game.user.isGM) {
    for (const { camo, actors } of camoDue(company, box)) await requestCamo(actors, camo);
    return;
  }
  const total = { done: 0, skipped: 0, failed: 0, reason: null };
  for (const { camo, actors } of camoDue(company, box)) {
    const r = await paintUnits(actors, camo);
    for (const k of ["done", "skipped", "failed"]) total[k] += r[k];
    total.reason ??= r.reason;
  }
  report(total);
  company.sheet?.rendered && company.sheet.render(false);
}

export class CamoPicker extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "mf-camo-{id}", classes: ["mech-foundry", "mf-camo"], tag: "form", // (each window's radio buttons to themselves)
    position: { width: 960, height: 640 },
    window: { icon: "fa-solid fa-palette", resizable: true },
    actions: {
      // (Not "tab": Foundry keeps that action for itself.)
      showTab: function (_e, el) { this.#tab = el.dataset.tab; this.render({ parts: ["nav", "tiles", "side"] }); },
      faction: function (_e, el) { this.#show(el.dataset.faction, el.dataset.group ?? ""); },
      pick: function (_e, el) { this.#choose(el.dataset.path ? { path: el.dataset.path } : { color: el.dataset.color }); },
      apply: function () { return this.#apply(); },
      cancel: function () { return this.close(); }
    }
  };
  static PARTS = {
    nav: { template: `${T}/nav.hbs`, scrollable: [".mf-camo-factions"] },
    tiles: { template: `${T}/tiles.hbs`, scrollable: [""] },
    side: { template: `${T}/side.hbs` }
  };

  #o; #tab = "camo"; #list = []; #faction = ""; #group = ""; #search = ""; #pick = null; #color = COLORS[0];
  #scope = null; #box = null; #busy = false;
  #sprite = null; #subject = null; #observer = null; #painting = 0;

  constructor({ actors = [], label = "", folder = null, company = null, box = null, scope = null, ...options } = {}) {
    super(options);
    this.#o = { actors: uniq(actors), label, folder, company, box };
    const now = actors.length ? camoOf(actors[0]) : cleanCamo((company?.system.mtoe ?? []).find(b => b.id === box)?.camo);
    this.#pick = now;
    if (now?.color) { this.#tab = "color"; this.#color = now.color; }
    this.#scope = scope ?? this.scopes()[0]?.id ?? null;
  }

  get title() {
    const { actors, label, folder, company, box } = this.#o;
    const name = actors.length === 1 ? actors[0].name : label || folder?.name || (company?.system.mtoe ?? []).find(b => b.id === box)?.name;
    return name ? `${t("Title")}: ${name}` : t("Title");
  }

  /** The camouflage the open tab stands for (null: plain, or none picked). */
  #current() {
    return this.#tab === "camo" ? (this.#pick?.path ? this.#pick : null) : this.#tab === "color" ? (this.#pick?.color ? this.#pick : cleanCamo({ color: this.#color })) : null;
  }

  /* ---- What to paint ---- */

  /** The company units the first unit belongs to, from its own upwards: [{ value, company, box, label }]. */
  #boxes() {
    const { actors, company, box } = this.#o, out = [];
    const up = (c, id) => { const all = c.system.mtoe ?? []; for (let b = all.find(x => x.id === id); b && !out.some(o => o.company === c && o.box === b.id); b = all.find(x => x.id === b.parentId)) out.push({ value: `${c.id}|${b.id}`, company: c, box: b.id, label: b.callsign ? `${b.name} (${b.callsign})` : b.name || "Unit" }); };
    if (company) up(company, box);
    else if (actors.length === 1 && !actors[0].isToken) for (const c of game.actors.filter(a => a.type === "company" && a.isOwner)) {
      const own = (c.system.mtoe ?? []).find(b => (b.units ?? []).some(u => u.actorId === actors[0].id));
      if (own) up(c, own.id);
    }
    return out;
  }

  /** The choices under "Apply to" that have something to paint: [{ id, label, actors }]. */
  scopes() {
    const { actors, label, folder, company } = this.#o, out = [];
    const add = (id, name, list) => { const units = uniq(list).filter(a => SPRITE_TYPES.has(a.type)); if (units.length) out.push({ id, label: name, actors: units, count: units.filter(paintable).length }); };
    if (actors.length) add("units", actors.length === 1 ? t("ThisUnit") : label || t("TheseUnits"), actors);
    const boxes = this.#boxes(), at = boxes.find(b => b.value === this.#box) ?? boxes[0];
    if (company && at) add("box", t("CompanyUnit"), boxActors(at.company, at.box));
    const tokens = uniq((canvas?.tokens?.controlled ?? []).map(x => x.actor));
    if (tokens.length > 1 || (tokens.length && tokens[0] !== actors[0])) add("tokens", t("Selected"), tokens);
    const dir = folder ?? (actors.length === 1 && !actors[0].isToken ? actors[0].folder : null);
    if (dir) add("folder", t("Folder", { name: dir.name }), folderActors(dir));
    if (!company && at) add("box", t("CompanyUnit"), boxActors(at.company, at.box));
    return out;
  }

  /* ---- Drawing the window ---- */

  async _prepareContext() {
    try { this.#list = this.#list.length ? this.#list : camoList((await loadPatterns()).lines); } catch (err) { console.error("mech-foundry | camouflage patterns", err); }
    if (!this.#faction) {
      const now = this.#list.find(c => c.path === this.#pick?.path);
      this.#faction = now?.faction ?? this.#list[0]?.faction ?? ""; this.#group = now?.group ?? "";
    }
    const scopes = this.scopes(), scope = scopes.find(s => s.id === this.#scope) ?? scopes[0], boxes = this.#boxes(), current = this.#current();
    this.#scope = scope?.id ?? null;
    this.#subject = scope?.actors.find(paintable) ?? scope?.actors[0] ?? null;
    const picked = this.#list.find(c => c.path === current?.path);
    return {
      camo: this.#tab === "camo", color: this.#tab === "color", none: this.#tab === "none", search: this.#search,
      tabs: [["camo", "Patterns"], ["color", "Color"], ["none", "None"]].map(([id, key]) => ({ id, label: t(key), active: this.#tab === id })),
      factions: camoFactions(this.#list).map(f => ({ ...f, open: f.name === this.#faction, active: !this.#search && f.name === this.#faction && !this.#group,
        groups: f.name === this.#faction ? f.groups.map(g => ({ ...g, active: !this.#search && g.name === this.#group })) : [] })),
      ...this.#tiles(),
      colors: COLORS.map(c => ({ color: c, active: this.#color === c })), ownColor: this.#color,
      pickName: current?.name ?? t(this.#tab === "none" ? "Plain" : "Choose"), pickFrom: picked ? [picked.faction, picked.group, picked.sub].filter(Boolean).join(" / ") : "",
      scopes: scopes.map(s => ({ ...s, active: s.id === this.#scope })),
      boxes: boxes.length && scope?.id === "box" ? boxes.map(b => ({ ...b, selected: b.value === (this.#box ?? boxes[0].value) })) : null,
      skipped: scope ? scope.actors.length - scope.count : 0,
      ready: !!scope?.count && !this.#busy && (this.#tab === "none" || !!current), busy: this.#busy, asks: !game.user.isGM
    };
  }

  #tiles() {
    const found = this.#tab === "camo" ? camoFind(this.#list, { search: this.#search, faction: this.#faction, group: this.#group }) : [];
    return { tiles: found.slice(0, MOST).map(c => ({ ...c, title: [c.faction, c.group, c.sub, c.name].filter(Boolean).join(" / "), active: c.path === this.#pick?.path })), more: Math.max(0, found.length - MOST), empty: this.#tab === "camo" && !found.length };
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.element.addEventListener("input", (ev) => {
      const el = ev.target;
      if (el.matches(".mf-camo-search")) { this.#search = el.value; clearTimeout(this.#wait); this.#wait = setTimeout(() => this.render({ parts: ["tiles"] }), 200); }
    });
    this.element.addEventListener("change", (ev) => {
      const el = ev.target;
      if (el.matches("[name=ownColor]")) this.#choose({ color: el.value });
      else if (el.matches("[name=scope]")) { this.#scope = el.value; this.render({ parts: ["tiles", "side"] }); }
      else if (el.matches("[name=box]")) { this.#box = el.value; this.render({ parts: ["tiles", "side"] }); }
    });
  }
  #wait = 0;

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#paintTiles();
  }

  _onClose(options) { super._onClose?.(options); this.#observer?.disconnect(); this.#painting++; clearTimeout(this.#wait); }

  #show(faction, group) {
    this.#faction = faction; this.#group = group; this.#search = "";
    this.render({ parts: ["nav", "tiles"] });
  }

  #choose(camo) {
    this.#pick = cleanCamo(camo);
    if (this.#pick?.color) this.#color = this.#pick.color;
    const own = this.element.querySelector("[name=ownColor]");
    if (own) own.value = this.#color;
    // The tiles keep their pictures: only the mark moves.
    for (const el of this.element.querySelectorAll(".mf-camo-tile")) {
      const on = sameCamo(el.dataset.path ? { path: el.dataset.path } : { color: el.dataset.color }, this.#pick);
      el.classList.toggle("active", on); el.setAttribute("aria-pressed", on);
    }
    this.render({ parts: ["side"] });
  }

  /** The unit's own picture, for the previews. */
  async #plain() {
    const actor = this.#subject;
    if (!actor) return null;
    if (this.#sprite?.actor !== actor) this.#sprite = { actor, pixels: plainUrl(actor).then(loadPixels) };
    return this.#sprite.pixels;
  }

  /** Draw the previews: the large one now, each tile when it comes into view. */
  async #paintTiles() {
    const run = ++this.#painting, root = this.element;
    this.#observer?.disconnect();
    let plain = null;
    try { plain = await this.#plain(); } catch (err) { this.#sprite = null; console.warn("mech-foundry | camouflage preview", err); }
    if (run !== this.#painting || !root?.isConnected) return;
    const draw = async (canvas, camo) => {
      try {
        const pixels = await paintedPixels(plain, camo);
        if (!canvas.isConnected) return;
        canvas.width = pixels.width; canvas.height = pixels.height;
        canvas.getContext("2d").putImageData(pixels, 0, 0);
        canvas.dataset.drawn = "1";
      } catch { canvas.closest(".mf-camo-tile, .mf-camo-preview")?.classList.add("failed"); }
    };
    const large = root.querySelector(".mf-camo-preview canvas");
    root.querySelector(".mf-camo-offline")?.toggleAttribute("hidden", !!plain);
    if (!plain) return;
    if (large) draw(large, this.#current());
    const waiting = [];
    let busy = false;
    const work = async () => { // a few downloads at a time, the last seen first
      if (busy) return;
      busy = true;
      while (waiting.length && run === this.#painting) await pooled(waiting.splice(-12), (el) => el.isConnected ? draw(el.querySelector("canvas"), el.dataset.path ? { path: el.dataset.path } : { color: el.dataset.color }) : null);
      busy = false;
    };
    this.#observer = new globalThis.IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { this.#observer.unobserve(e.target); waiting.push(e.target); }
      work();
    }, { root: root.querySelector(".mf-camo-tiles"), rootMargin: "120px" });
    for (const el of root.querySelectorAll(".mf-camo-tile")) if (!el.querySelector("canvas").dataset.drawn) this.#observer.observe(el);
  }

  /* ---- Painting ---- */

  async #apply() {
    const scope = this.scopes().find(s => s.id === this.#scope), camo = this.#current();
    if (this.#busy || !scope?.count || (this.#tab !== "none" && !camo)) return;
    const boxes = this.#boxes(), at = boxes.find(b => b.value === this.#box) ?? boxes[0];
    this.#busy = true;
    await this.render({ parts: ["side"] });
    // A player's wish goes to the GM.
    if (!game.user.isGM) {
      const sent = await requestCamo(scope.actors.filter(paintable), camo, scope.id === "box" ? { company: at.company, id: at.box } : null);
      this.#busy = false;
      return sent ? this.close() : this.render({ parts: ["side"] });
    }
    const result = await paintUnits(scope.actors, camo);
    if (scope.id === "box" && result.done) await setBoxCamo(at.company, at.box, camo);
    this.#busy = false;
    report(result);
    if (result.done) return this.close();
    return this.render({ parts: ["side"] });
  }
}

/* ------------------------------------------------------------------ */
/*  Where it opens from                                                 */
/* ------------------------------------------------------------------ */

/** A palette button on the unit's picture in its sheet. */
function sheetButton(app, element) {
  const actor = app.document, root = element instanceof HTMLElement ? element : element?.[0], img = root?.querySelector?.(".profile-img");
  if (!img || img.parentElement?.classList.contains("mf-portrait") || !paintable(actor) || !app.isEditable) return;
  const wrap = document.createElement("div"), button = document.createElement("button");
  wrap.className = "mf-portrait";
  Object.assign(button, { type: "button", className: "mf-camo-open", title: t("Open"), innerHTML: '<i class="fas fa-palette"></i>' });
  button.setAttribute("aria-label", t("Open"));
  button.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); openCamoPicker({ actors: [actor] }); });
  img.replaceWith(wrap);
  wrap.append(img, button);
}

/** A palette button in the token HUD: for the token, or all those selected. */
function hudButton(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0], actor = hud.object?.actor;
  if (!root || !paintable(actor) || root.querySelector(".mf-camo-hud")) return;
  const button = document.createElement("button");
  const several = (canvas.tokens?.controlled ?? []).length > 1;
  Object.assign(button, { type: "button", className: "control-icon mf-camo-hud", title: t("Open"), innerHTML: '<i class="fas fa-palette"></i>' });
  button.setAttribute("aria-label", t("Open"));
  button.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); openCamoPicker({ actors: [actor], ...(several ? { scope: "tokens" } : {}) }); });
  (root.querySelector(".col.left") ?? root).append(button);
}

export function registerCamouflage() {
  registerCamoRequests();
  Hooks.on("renderActorSheetV2", sheetButton);
  Hooks.on("renderTokenHUD", hudButton);
  Hooks.on("getActorContextOptions", (app, options) => {
    if (app instanceof foundry.applications.sidebar.apps.Compendium) return;
    options.push({ label: "MECHFOUNDRY.Camo.Open", icon: "fa-solid fa-palette", group: "system",
      visible: (li) => paintable(game.actors.get(li.dataset.entryId)),
      onClick: (_event, li) => { openCamoPicker({ actors: [game.actors.get(li.dataset.entryId)] }); } });
  });
  const folderOf = (el) => game.folders.get(el.closest("[data-folder-id]")?.dataset.folderId);
  Hooks.on("getFolderContextOptions", (_app, options) => {
    options.push({ label: "MECHFOUNDRY.Camo.Open", icon: "fa-solid fa-palette", group: "system",
      visible: (el) => { const f = folderOf(el); return f?.type === "Actor" && folderActors(f).some(paintable); },
      onClick: (_event, el) => { openCamoPicker({ folder: folderOf(el) }); } });
  });
}
