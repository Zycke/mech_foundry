/** The open tab of each sheet, kept through its re-renders. */
const active = new WeakMap();

/** Show a sheet's open tab (the first one to begin with) and make its tab bar work. Call after each render. */
export function applyTabs(sheet) {
  const navs = [...sheet.element.querySelectorAll(".sheet-tabs .item[data-tab]")];
  const bodies = [...sheet.element.querySelectorAll(".sheet-body .tab[data-tab]")];
  if (!navs.length || !bodies.length) return;
  if (!bodies.some(b => b.dataset.tab === active.get(sheet))) active.set(sheet, bodies[0].dataset.tab);
  const show = () => { for (const el of [...navs, ...bodies]) el.classList.toggle("active", el.dataset.tab === active.get(sheet)); };
  for (const n of navs) n.onclick = (ev) => { ev.preventDefault(); active.set(sheet, n.dataset.tab); show(); };
  show();
}

/** Choose the tab a sheet shows at its next render. */
export const openTab = (sheet, tab) => { active.set(sheet, tab); };
