/**
 * Who plays a unit on the battle map, and with what orders (helpers/tw-ground-orders.mjs): the line in the command bar, and a window for everybody at once.
 */
import { GROUND_ORDERS, automated, carryOnGround, groundOrderText, orderGround, orderOn, plays } from "../helpers/tw-ground-orders.mjs";
import { AOEHelper } from "../helpers/aoe-helper.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { maySpeakFor } from "../helpers/tw-join.mjs";
import { onHold, holdOrders } from "../helpers/tw-orders.mjs";
import { sceneHexPixels } from "../helpers/tw-scale.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
/** The units of this encounter on the scene in view: their token documents. */
const here = () => [...(game.combat?.combatants ?? [])].map(c => c.token).filter(t => t?.actor && plays(t.actor) && !unitDestroyed(t.actor) && t.parent === globalThis.canvas?.scene);
/** Whom an order can name: friends, or enemies this user sees. */
const others = (doc, need) => here().filter(t => t !== doc && (!t.hidden || game.user.isGM) && (need === "foe") === (num(t.disposition) * num(doc.disposition) < 0));

/** Whom to begin with: the one this user targets, else the nearest. */
function firstOf(doc, need) { const list = others(doc, need), aimed = new Set([...(game.user.targets ?? [])].map(t => t.document?.uuid ?? t.uuid)), d = (t) => Math.hypot(num(t.x) - num(doc.x), num(t.y) - num(doc.y)); return (list.find(t => aimed.has(t.uuid)) ?? list.sort((a, b) => d(a) - d(b))[0])?.uuid ?? ""; }
/** The line in the command bar, or null for a unit that isn't in the encounter. */
export function orderRow(actor, token) {
  const doc = token?.document, o = orderOn(actor);
  if (!plays(actor) || !doc?.parent || !here().includes(doc) || !maySpeakFor(actor)) return null;
  const need = GROUND_ORDERS[o?.kind]?.needs ?? "";
  return { auto: automated(actor), asks: automated(actor) ? o.asks : "", last: o && !o.auto ? groundOrderText(o) : "", hint: onHold() ? "All orders are on hold" : GROUND_ORDERS[o?.kind]?.hint ?? "", kinds: Object.entries(GROUND_ORDERS).map(([value, x]) => ({ value, label: x.label, selected: value === o?.kind })),
    whom: ["foe", "friend"].includes(need) ? [{ value: "", label: "Whom?", selected: !o.to }, ...others(doc, need).map(t => ({ value: t.uuid, label: t.name, selected: t.uuid === o.to }))] : null, point: need === "point" ? o.at ? "Another place…" : "Pick the place…" : "" };
}
/** A place on the map, by a click; null when it is cancelled. */
export async function pickPlace(hint = "Click where it is to go. Right-click or Escape to cancel.") {
  const scene = globalThis.canvas?.scene, p = await AOEHelper._placeRegionInteractive({ name: "Go here", color: "#59e0d0", shape: { type: "circle", x: 0, y: 0, radius: sceneHexPixels(scene) / 2 }, hint });
  return p && Number.isFinite(p.x) ? { x: p.x, y: p.y } : null;
}
/** A click in that line. */
export async function orderAct(token, what, value = "") {
  const actor = token.actor, uuid = actor.uuid, o = orderOn(actor);
  if (what === "manual") return orderGround([{ uuid, auto: false }]);
  if (what === "automated") return automated(actor) ? null : orderGround([{ uuid, auto: true, kind: o?.kind ?? "advance" }]);
  if (what === "carryon") return actor.isOwner ? carryOnGround(actor) : orderGround([{ uuid, auto: true }]);
  if (what === "whom") return orderGround([{ uuid, auto: true, kind: o?.kind, to: value }]);
  if (what === "place") { const at = await pickPlace(); return at ? orderGround([{ uuid, auto: true, kind: "goto", at }]) : null; }
  if (what !== "order") return null;
  const need = GROUND_ORDERS[value]?.needs;
  if (need === "point") { const at = await pickPlace(); return at ? orderGround([{ uuid, auto: true, kind: value, at }]) : null; }
  return orderGround([{ uuid, auto: true, kind: value, to: need ? firstOf(token.document, need) : "" }]);
}

/** The MTOE unit a token's unit belongs to, by name. */
function unitName(actor) {
  for (const c of game.actors ?? []) if (c.type === "company") { const b = (c.system.mtoe ?? []).find(x => (x.units ?? []).some(u => u.actorId === actor.id)); if (b) return b.name || b.callsign || c.name; }
  return "";
}
/** Manual or automated, and the orders, for everybody this user leads. */
export async function askGroundOrders() {
  const list = here().filter(t => maySpeakFor(t.actor)), groups = new Map();
  if (!list.length) { ui.notifications.info("None of your units is in this encounter on this scene."); return; }
  for (const [i, t] of list.entries()) { const side = num(t.disposition) < 0 ? "Hostile" : "Friendly", of = unitName(t.actor), key = of ? `${of}${game.user.isGM && side === "Hostile" ? " (hostile)" : ""}` : side; groups.set(key, [...(groups.get(key) ?? []), { t, i }]); }
  const option = (value, label, on = false, more = "") => `<option value="${esc(value)}" ${on ? "selected" : ""} ${more}>${esc(label)}</option>`, kinds = (o) => `${option("", "Manual", !o?.auto)}<optgroup label="Automated">${Object.entries(GROUND_ORDERS).map(([k, x]) => option(k, x.label, o?.auto && o.kind === k)).join("")}</optgroup>`;
  const row = ({ t, i }) => { const o = orderOn(t.actor); return `<div class="row"><span><b>${esc(t.name)}</b>${o?.auto && o.asks ? `<small class="asks">asks: ${esc(o.asks)}</small>` : ""}</span><select name="k_${i}" aria-label="Order for ${esc(t.name)}">${kinds(o)}</select><select name="t_${i}" aria-label="Whom">${["foe", "friend"].map(w => others(t, w).map(x => option(x.uuid, x.name, o?.to === x.uuid, `data-for="${w}"`)).join("")).join("")}</select></div>`; };
  const r = await askForm({
    title: "Orders", label: "Give these orders", icon: "fa-solid fa-list-check",
    content: `<div class="mf-ground-orders"><p>An automated unit plays its turns by itself. It stops to ask when it is crippled, its target is gone, or it finds no way.</p><div class="list">${[...groups].map(([name, l], g) => `<div class="head"><h4>${esc(name)}</h4>${l.length > 1 ? `<label>All of them <select data-all="${l.map(x => x.i).join(",")}" aria-label="Order for all of ${esc(name)}">${option("-", "…", true)}${option("", "Manual")}${Object.entries(GROUND_ORDERS).filter(([, x]) => x.needs !== "friend").map(([k, x]) => option(k, x.label)).join("")}</select></label>` : ""}</div>${l.map(row).join("")}`).join("")}</div>
      ${game.user.isGM ? `<label class="hold"><input type="checkbox" name="hold" ${onHold() ? "checked" : ""}> Hold all orders: nobody plays by itself for now</label>` : ""}</div>`,
    wire: (root) => {
      const sync = () => list.forEach((_t, i) => { const k = root.querySelector(`[name=k_${i}]`), t = root.querySelector(`[name=t_${i}]`), need = GROUND_ORDERS[k.value]?.needs ?? "", unit = ["foe", "friend"].includes(need); t.style.visibility = unit ? "" : "hidden"; let first = null; for (const x of t.options) { const on = x.dataset.for === need; x.hidden = x.disabled = !on; if (on) first ??= x; } if (unit && t.selectedOptions[0]?.disabled !== false && first) first.selected = true; });
      root.addEventListener("change", (ev) => { const all = ev.target.closest("[data-all]"); if (all && all.value !== "-") for (const i of all.dataset.all.split(",")) root.querySelector(`[name=k_${i}]`).value = all.value; sync(); }); sync();
    },
    read: (f) => ({ hold: f.hold ? !!f.hold.checked : null, list: list.map((t, i) => ({ t, kind: f[`k_${i}`].value, to: ["foe", "friend"].includes(GROUND_ORDERS[f[`k_${i}`].value]?.needs) ? f[`t_${i}`].value : "" })) }) });
  if (!r) return;
  const due = r.list.filter(({ t, kind, to }) => { const o = orderOn(t.actor); return kind ? !o?.auto || o.kind !== kind || (to && o.to !== to) : !!o?.auto; }), sent = due.filter(x => GROUND_ORDERS[x.kind]?.needs === "point");
  const at = sent.length ? await pickPlace(`Click where ${sent.length === 1 ? sent[0].t.name : `these ${sent.length} units`} are to go. Right-click or Escape to cancel.`) : null;
  if (r.hold !== null && r.hold !== onHold()) await holdOrders(r.hold);
  await orderGround(due.filter(x => at || !sent.includes(x)).map(({ t, kind, to }) => ({ uuid: t.actor.uuid, auto: !!kind, ...(kind ? { kind, to } : {}), ...(GROUND_ORDERS[kind]?.needs === "point" ? { at } : {}) })));
}

/** In the combat tracker: a mark at those of the user's units that play themselves. */
export function markAutomated(el, combat) {
  for (const row of el.querySelectorAll("[data-combatant-id]")) {
    const a = combat.combatants.get(row.dataset.combatantId)?.actor, name = row.querySelector(".token-name .name, .token-name strong, .token-name h4");
    if (!a || !name || row.querySelector(".mf-plays") || !automated(a) || !maySpeakFor(a)) continue;
    const o = orderOn(a), i = Object.assign(document.createElement("i"), { className: `fas ${o.asks ? "fa-circle-question" : "fa-robot"} mf-plays`, title: o.asks ? `Asks for orders: ${o.asks}` : `Automated. ${groundOrderText(o)}` });
    name.append(i);
  }
}
/** During init. */
export function registerGroundOrders() {
  Hooks.on("renderCombatTracker", (_app, html) => { const el = html?.nodeType === 1 ? html : html?.[0]; if (el && game.combat) markAutomated(el, game.combat); });
  let timer = 0;
  Hooks.on("updateActor", (actor, changes) => { if (changes?.flags?.["mech-foundry"]?.order !== undefined && plays(actor)) { clearTimeout(timer); timer = setTimeout(() => ui.combat?.render?.(), 150); } });
}
