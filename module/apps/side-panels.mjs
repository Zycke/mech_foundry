/**
 * Where the combat tracker and the chat are: in the sidebar (as ever), in a column of their own beside it, or in a browser window of their own, for a second screen. A switch at
 * the top of either moves it. Both the column and the window are Foundry's own pop-out of that tab, so whatever tab the sidebar shows, it stays open.
 *
 * Columns are remembered for each user. Windows aren't: a browser opens one only when the user asks for it, so after a reload the tab is back in the sidebar.
 */
const TABS = { combat: { hook: "CombatTracker", label: "combat tracker", other: "chat" }, chat: { hook: "ChatLog", label: "chat", other: "combat" } };
const PLACES = [["sidebar", "fa-bars", "Sidebar", "In the sidebar, as usual"], ["beside", "fa-table-columns", "Beside", "In a column of its own, next to the sidebar"], ["window", "fa-up-right-from-square", "Window", "In a browser window of its own, for instance on a second screen"]];
const WIDE = 300, GAP = 6;
const open = new Map(); // tab → { app, at: where its column was put, shown: the place its switch shows }
let timer = 0, leaving = false;
const chosen = () => { try { return game.settings.get("mech-foundry", "sidePanels") ?? []; } catch { return []; } };
const remember = (tab, on) => { const now = chosen().filter(t => t !== tab); return game.settings.set("mech-foundry", "sidePanels", on ? [...now, tab] : now); };
// (an element in another window isn't an HTMLElement of this one)
const elementOf = (app) => app?.element?.nodeType === 1 ? app.element : app?.element?.[0] ?? null;
const near = (a, b) => Math.abs(a - b) < 6;
/** Is it in a browser window of its own? */
const isOut = (app) => { const el = elementOf(app); return !!el && el.ownerDocument !== document; };
const isGone = (app) => isOut(app) && (elementOf(app).ownerDocument.defaultView?.closed ?? true);
const columned = (p) => { const box = !p?.at || isOut(p.app) ? null : elementOf(p.app)?.getBoundingClientRect(); return box?.width && near(box.left, p.at.left) && near(box.top, p.at.top) ? box : null; };
/** Where a tab is: sidebar, beside, window; or float, a pop-out the user has put somewhere else. */
export function placeOf(tab) { const p = open.get(tab); return !p ? "sidebar" : isOut(p.app) ? "window" : chosen().includes(tab) && (!p.at || columned(p)) ? "beside" : "float"; }

/** Put the columns next to the sidebar, the first chosen nearest to it. One the user has dragged off stays where it is. */
export function layPanels() {
  for (const [tab, p] of [...open]) if (isGone(p.app)) { open.delete(tab); ui[tab]?.render?.(); } // (its window was closed)
  let edge = document.getElementById("sidebar")?.getBoundingClientRect().left || window.innerWidth;
  for (const tab of chosen()) {
    const p = open.get(tab), el = elementOf(p?.app);
    if (!el?.isConnected || isOut(p.app)) continue;
    const box = el.getBoundingClientRect();
    if (p.at && !columned(p)) continue;
    const width = Math.round(Math.max(240, Math.min(!p.at ? WIDE : near(box.width, p.at.width) ? p.at.width : box.width, 460))), at = { left: Math.round(edge - width - GAP), top: GAP, width, height: window.innerHeight - 2 * GAP };
    if (at.left < 120) continue; // (no room left on a narrow screen)
    p.app.setPosition?.(at);
    p.at = at; edge = at.left;
  }
  // The switches say where things are now, whatever moved them.
  for (const [tab, p] of open) if (p.shown !== placeOf(tab)) { paint(tab, p.app); paint(tab, ui[tab]); p.shown = placeOf(tab); }
  Hooks.callAll("mechFoundryPanels");
}
/** Where the columns begin, for what has to stay clear of them; null without any. */
export function panelsLeft() {
  const lefts = [...open.values()].map(columned).filter(Boolean).map(b => b.left);
  return lefts.length ? Math.min(...lefts) : null;
}
const later = (ms = 60) => { clearTimeout(timer); timer = setTimeout(layPanels, ms); };
/** The sidebar shows the other one of the two, if that is there. */
function showOther(tab) { const other = TABS[tab].other; if (!open.has(other)) { try { ui.sidebar?.changeTab?.(other, "primary"); } catch { /* (its own choice then) */ } } }

/** Move a tab: to the sidebar, beside it, or into a window. */
export async function place(tab, where) {
  const now = placeOf(tab);
  if (where === now) return;
  if (where === "sidebar") {
    const p = open.get(tab);
    if (isGone(p?.app)) open.delete(tab); else await p?.app.close?.();
    await remember(tab, false);
    try { ui.sidebar?.changeTab?.(tab, "primary"); } catch { /* (never mind) */ }
    return later();
  }
  await remember(tab, where === "beside");
  if (!open.has(tab)) { if (typeof ui[tab]?.renderPopout !== "function") return; await ui[tab].renderPopout(); }
  const p = open.get(tab);
  if (!p) return;
  p.at = null;
  if (where === "beside") { if (isOut(p.app)) await p.app.attachWindow?.(); }
  else {
    try { await p.app.detachWindow?.(); } catch (e) { console.warn("mech-foundry | a window for the", TABS[tab].label, e); }
    if (!isOut(p.app)) ui.notifications.warn(`The browser didn't open a window for the ${TABS[tab].label}: allow pop-up windows for this page and try again. Until then it floats over the map.`);
  }
  showOther(tab);
  later();
}

/** The switch at the top of a tab, in the sidebar or popped out. */
function paint(tab, app) {
  const el = elementOf(app);
  if (!el) return;
  const now = placeOf(tab), doc = el.ownerDocument, to = el.querySelector(":scope > .window-content") ?? el;
  to.querySelector(":scope > .mf-places")?.remove();
  const row = Object.assign(doc.createElement("div"), { className: "mf-places" });
  row.setAttribute("role", "group"); row.setAttribute("aria-label", `Where the ${TABS[tab].label} is`);
  for (const [where, icon, text, tip] of PLACES) {
    const b = Object.assign(doc.createElement("button"), { type: "button", title: tip, innerHTML: `<i class="fas ${icon}"></i> ${text}` });
    b.dataset.place = where;
    b.setAttribute("aria-pressed", String(where === now));
    b.addEventListener("click", (ev) => { ev.preventDefault(); place(tab, where); });
    row.append(b);
  }
  to.prepend(row);
}
function rendered(tab, app) {
  if (app.isPopout && open.get(tab)?.app !== app) { open.set(tab, { app, at: null, shown: "" }); later(); }
  paint(tab, app);
}
function closed(tab, app) {
  if (!app.isPopout || open.get(tab)?.app !== app) return;
  open.delete(tab);
  if (!leaving) remember(tab, false);
  paint(tab, ui[tab]);
  later();
}

/** During init. */
export function registerSidePanels() {
  game.settings.register("mech-foundry", "sidePanels", { scope: "client", config: false, type: Array, default: [] });
  for (const [tab, { hook }] of Object.entries(TABS)) {
    Hooks.on(`render${hook}`, (app) => rendered(tab, app));
    Hooks.on(`close${hook}`, (app) => closed(tab, app));
  }
  Hooks.on("collapseSidebar", () => { later(); setTimeout(layPanels, 400); });
  Hooks.once("ready", async () => {
    window.addEventListener("resize", () => later());
    window.addEventListener("focus", () => later(200)); // (back from a window of its own, perhaps closed)
    window.addEventListener("pointerup", () => { if (open.size) later(200); }); // (or a column was dragged off)
    window.addEventListener("beforeunload", () => { leaving = true; });
    for (const tab of chosen()) { try { await ui[tab]?.renderPopout?.(); } catch (e) { console.warn("mech-foundry | the column of", tab, e); } }
  });
}
