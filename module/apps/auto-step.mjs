/**
 * Units that play themselves, one at a time (world setting `orderPace`): after each the GM says when the next one goes, so that everybody sees what happened (helpers/tw-orders.mjs).
 * Here: a word at the top of the GM's screen with Next, and a switch in the combat tracker.
 */
import { automated, plays } from "../helpers/tw-ground-orders.mjs";
import { nextOrder, nudge, orderOf, stepping, waitingOn } from "../helpers/tw-orders.mjs";
import { oneAtATime } from "../helpers/tw-phase-lock.mjs";

const esc = (t) => foundry.utils.escapeHTML(String(t ?? "")), DID = { Movement: "has moved", "Weapon Attack": "has fired", "Physical Attack": "has attacked" };
const byItself = (actor) => !!actor && (plays(actor) ? automated(actor) : !!orderOf(actor));
/** What comes after it, in words. */
function upNext(combat) {
  if (!oneAtATime()) return "";
  const i = combat._nextIndex?.() ?? -1, c = i >= 0 ? combat.turns[i] : null, phases = combat.constructor.TW_PHASES ?? [];
  return c ? `Up next: ${c.name ?? c.actor?.name}${byItself(c.actor) ? ", automated" : ", played by hand"}.` : phases[combat.phaseIndex + 1] ? `Up next: the ${phases[combat.phaseIndex + 1]} Phase.` : "";
}
export const setPace = (step) => game.user.isGM ? game.settings.set("mech-foundry", "orderPace", step ? "step" : "auto") : null;

let bar = null, shown = "";
/** Show or clear the word to the GM. */
export function checkStep() {
  const combat = game.combat, w = game.user.isGM && stepping() ? waitingOn(combat) : null, text = w ? upNext(combat) : "", now = w ? `${w.key}|${w.uuid}|${text}` : "";
  if (now === shown && (!now || bar?.isConnected)) return;
  bar?.remove(); bar = null; shown = now;
  if (!w) return;
  bar = Object.assign(document.createElement("section"), { id: "mf-step", className: "mf-turn end" });
  bar.setAttribute("role", "status");
  bar.innerHTML = `<i class="fas fa-robot"></i><div><strong>${esc(w.name)} ${DID[combat.phaseName] ?? "is done"}</strong><span>${esc(text)}</span></div>
    <button type="button" data-do="show"><i class="fas fa-location-crosshairs"></i> Show</button><button type="button" data-do="run" title="No more waiting: automated units go one after another">Let them run</button><button type="button" data-do="next" class="main">Next <i class="fas fa-forward-step"></i></button>`;
  bar.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-do]"), what = b?.dataset.do;
    if (what === "show") { const t = [...(globalThis.canvas?.tokens?.placeables ?? [])].find(x => x.actor?.uuid === w.uuid); if (t?.center) canvas.animatePan?.({ x: t.center.x, y: t.center.y, duration: 250 }); else ui.notifications.info(`${w.name} isn't on the map in view.`); }
    if (what === "run") { b.disabled = true; await setPace(false); }
    if (what === "next") { b.disabled = true; try { await nextOrder(); } finally { b.disabled = false; } }
  });
  document.body.append(bar);
}
/** In the combat tracker, for the GM of an encounter with units that play themselves: the switch. */
export function paceSwitch(el, combat) {
  el.querySelectorAll(".tw-auto-pace").forEach(n => n.remove());
  if (!game.user.isGM || !combat?.started || ![...combat.combatants].some(c => byItself(c.actor))) return;
  const on = stepping(), row = Object.assign(document.createElement("div"), { className: "tw-auto-pace" }), one = (step, label, title) => `<button type="button" data-step="${step ? 1 : 0}" class="${on === step ? "on" : ""}" aria-pressed="${on === step}" title="${title}">${label}</button>`;
  row.innerHTML = `<span><i class="fas fa-robot"></i> Automated units</span><div role="group" aria-label="Automated units">${one(false, "One after another", "They play their turns without a pause")}${one(true, "Wait for Next", "After each of them the turn waits until you press Next")}</div>`;
  row.addEventListener("click", (ev) => { const b = ev.target.closest("[data-step]"); if (b && (b.dataset.step === "1") !== stepping()) setPace(b.dataset.step === "1"); });
  const phase = el.querySelector(".tw-phase-bar");
  if (phase) phase.after(row); else (el.querySelector(":scope > .window-content") ?? el).prepend(row);
}

/** During init. */
export function registerAutoStep() {
  let timer = 0;
  const check = () => { clearTimeout(timer); timer = setTimeout(checkStep, 60); };
  game.settings.register("mech-foundry", "orderPace", { name: "MECHFOUNDRY.SettingOrderPace", hint: "MECHFOUNDRY.SettingOrderPaceHint", scope: "world", config: true, type: String, default: "auto",
    choices: { auto: "MECHFOUNDRY.SettingOrderPaceAuto", step: "MECHFOUNDRY.SettingOrderPaceStep" }, onChange: () => { nudge(); check(); ui.combat?.render?.(); } });
  for (const name of ["updateCombat", "createCombat", "deleteCombat", "createCombatant", "deleteCombatant", "updateCombatant", "canvasReady"]) Hooks.on(name, check);
  Hooks.on("renderCombatTracker", (_app, html) => { const el = html?.nodeType === 1 ? html : html?.[0]; if (el && game.combat) paceSwitch(el, game.combat); });
}
