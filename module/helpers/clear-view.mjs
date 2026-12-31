/**
 * A clear view of the map while something is placed on it: every open window is minimized, and those that were open come back afterwards.
 */

/** Windows that lie over the map now (ApplicationV2, and what is left of the old kind). */
const inTheWay = () => [
  ...[...(globalThis.foundry?.applications?.instances?.values?.() ?? [])].filter(a => a.rendered && a.hasFrame && !a.minimized && a.options?.window?.minimizable !== false),
  ...Object.values(globalThis.ui?.windows ?? {}).filter(a => a.rendered && !a._minimized && a.options?.minimizable)
];
/** Run `fn` with the windows out of the way. Returns what it returns. */
export async function withClearView(fn) {
  const away = inTheWay();
  for (const a of away) Promise.resolve(a.minimize?.()).catch(() => {});
  try { return await fn(); }
  finally { for (const a of away) if (a.rendered !== false) Promise.resolve(a.maximize?.()).catch(() => {}); }
}
