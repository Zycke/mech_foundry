/**
 * The chat and the combat tracker side by side: a button at the top of either keeps it open in a column of its own next to the sidebar, whatever tab the sidebar shows.
 * The column is Foundry's own pop-out of that tab, put there and kept there; dragged away it is an ordinary window again. Each user's choice is remembered.
 */
const TABS = { combat: { hook: "CombatTracker", label: "combat tracker", other: "chat" }, chat: { hook: "ChatLog", label: "chat", other: "combat" } };
const WIDE = 300, GAP = 6;
const open = new Map(); // tab → { app, at: where it was put }
let timer = 0, leaving = false;
const chosen = () => { try { return game.settings.get("mech-foundry", "sidePanels") ?? []; } catch { return []; } };
const remember = (tab, on) => { const now = chosen().filter(t => t !== tab); return game.settings.set("mech-foundry", "sidePanels", on ? [...now, tab] : now); };
const elementOf = (app) => app?.element instanceof HTMLElement ? app.element : app?.element?.[0] ?? null;
const near = (a, b) => Math.abs(a - b) < 6;

/** Put the columns next to the sidebar, the first chosen nearest to it. One the user has dragged off stays where it is. */
export function layPanels() {
  let edge = document.getElementById("sidebar")?.getBoundingClientRect().left || window.innerWidth;
  for (const tab of chosen()) {
    const p = open.get(tab), el = elementOf(p?.app);
    if (!el?.isConnected) continue;
    const box = el.getBoundingClientRect();
    if (p.at && !(near(box.left, p.at.left) && near(box.top, p.at.top))) continue;
    const width = Math.round(Math.max(240, Math.min(!p.at ? WIDE : near(box.width, p.at.width) ? p.at.width : box.width, 460))), at = { left: Math.round(edge - width - GAP), top: GAP, width, height: window.innerHeight - 2 * GAP };
    if (at.left < 120) continue; // (no room left on a narrow screen)
    p.app.setPosition?.(at);
    p.at = at; edge = at.left;
  }
  Hooks.callAll("mechFoundryPanels");
}
/** Where the columns begin, for what has to stay clear of them; null without any. */
export function panelsLeft() {
  const lefts = [...open.values()].map(p => ({ p, box: elementOf(p.app)?.getBoundingClientRect() })).filter(({ p, box }) => box?.width && p.at && near(box.left, p.at.left) && near(box.top, p.at.top)).map(x => x.box.left);
  return lefts.length ? Math.min(...lefts) : null;
}
const later = (ms = 60) => { clearTimeout(timer); timer = setTimeout(layPanels, ms); };

/** Keep a tab open beside the sidebar, or not any more. */
export async function keepBeside(tab, on = !open.has(tab)) {
  const app = ui[tab];
  if (!on) { await open.get(tab)?.app.close?.(); return; }
  if (typeof app?.renderPopout !== "function") return;
  await remember(tab, true);
  await app.renderPopout();
  // The sidebar itself shows the other one of the two.
  const other = TABS[tab].other;
  if (!open.has(other)) { try { ui.sidebar?.changeTab?.(other, "primary"); } catch { /* (its own choice then) */ } }
  later();
}

function rendered(tab, app, html) {
  const el = html instanceof HTMLElement ? html : html?.[0];
  if (!el) return;
  if (app.isPopout) {
    if (chosen().includes(tab) && open.get(tab)?.app !== app) { open.set(tab, { app, at: null }); later(); ui[tab]?.render?.(); }
    return;
  }
  el.querySelector(":scope > .mf-beside")?.remove();
  const b = Object.assign(document.createElement("button"), { type: "button", className: "mf-beside", title: open.has(tab) ? `Close the ${TABS[tab].label}'s own column` : `Keep the ${TABS[tab].label} open in a column of its own, next to the sidebar` });
  b.innerHTML = `<i class="fas ${open.has(tab) ? "fa-xmark" : "fa-table-columns"}"></i> ${open.has(tab) ? "Close its column" : "Keep open beside"}`;
  b.addEventListener("click", (ev) => { ev.preventDefault(); keepBeside(tab); });
  el.prepend(b);
}
function closed(tab, app) {
  if (!app.isPopout || open.get(tab)?.app !== app) return;
  open.delete(tab);
  if (!leaving) remember(tab, false);
  ui[tab]?.render?.();
  later();
}

/** During init. */
export function registerSidePanels() {
  game.settings.register("mech-foundry", "sidePanels", { scope: "client", config: false, type: Array, default: [] });
  for (const [tab, { hook }] of Object.entries(TABS)) {
    Hooks.on(`render${hook}`, (app, html) => rendered(tab, app, html));
    Hooks.on(`close${hook}`, (app) => closed(tab, app));
  }
  Hooks.on("collapseSidebar", () => { later(); setTimeout(layPanels, 400); });
  Hooks.once("ready", async () => {
    window.addEventListener("resize", () => later());
    window.addEventListener("beforeunload", () => { leaving = true; });
    for (const tab of chosen()) { try { await ui[tab]?.renderPopout?.(); } catch (e) { console.warn("mech-foundry | the column of", tab, e); } }
  });
}
