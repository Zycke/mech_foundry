/**
 * A word at the top of the screen when it is the turn of one of this user's units, and when such a unit has nothing left to do in the phase, with a button to end its turn.
 * Both can be switched off (client settings); by default players get them, and the GM doesn't.
 */
import { automated, orderOn, plays } from "../helpers/tw-ground-orders.mjs";
import { onHold, orderOf } from "../helpers/tw-orders.mjs";
import { endTurn, isUp, oneAtATime } from "../helpers/tw-phase-lock.mjs";
import { nothingLeft } from "../helpers/tw-left.mjs";
import { maySpeakFor } from "../helpers/tw-join.mjs";
import { movementLimit } from "../helpers/tw-phase.mjs";
import { unitWeapons, weaponBlock } from "../helpers/tw-combat.mjs";
import { onUnitUpdate } from "../helpers/unit-updates.mjs";

const TURNS = ["Movement", "Weapon Attack", "Physical Attack"];
const get = (key, or) => { try { return game.settings.get("mech-foundry", key); } catch { return or; } };
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
/** Is this user told of turns at all? */
export const prompted = () => { const how = get("turnPrompt", "players"); return how === "all" || (how === "players" && !game.user.isGM); };
/** The unit whose turn it is, if it is this user's. */
function current() {
  const combat = game.combat, actor = combat?.started ? combat.combatant?.actor : null;
  const order = actor ? plays(actor) ? automated(actor) ? orderOn(actor) : null : orderOf(actor) : null;
  if (order && !order.asks && !onHold(combat)) return null; // (it plays its turn by itself)
  return actor && combat.hasUnits && TURNS.includes(combat.phaseName) && oneAtATime() && maySpeakFor(actor) ? { combat, actor, name: combat.combatant.name ?? actor.name, key: `${combat.id}|${combat.round}|${combat.phaseName}|${combat.combatant.id}` } : null;
}
/** What it has to work with in this phase. */
function outlook(actor, phase) {
  if (phase === "Movement") { const l = movementLimit(actor, ""); return l ? [`${l.walkLabel ?? "Walk"} ${l.walk}`, l.run > l.walk && `${l.limitLabel ?? "Run"} ${l.run}`, l.jump > 0 && `Jumping ${l.jump}`].filter(Boolean).join(" · ") + " MP" : ""; }
  if (phase === "Weapon Attack") { const n = unitWeapons(actor).filter(w => !weaponBlock(actor, w)).length; return n ? `${n} weapon${n === 1 ? "" : "s"} ready` : ""; }
  return "";
}

class TurnPrompt {
  #el = null; #told = ""; #asked = ""; #timer = 0; #hide = 0;
  check() { clearTimeout(this.#timer); this.#timer = setTimeout(() => this.#look(), 200); }
  #look() {
    const now = prompted() ? current() : null;
    if (!now) { this.close(); return; }
    const left = nothingLeft(now.actor, now.combat.phaseName), fresh = this.#told !== now.key, why = get("endPrompt", true) ? left : "";
    if (fresh) { this.#told = now.key; this.#asked = ""; this.#sound(); }
    if (why && this.#asked !== now.key) { this.#asked = now.key; this.#show(now, { title: fresh ? `${now.name}'s turn` : `${now.name} is done`, text: `${now.combat.phaseName} Phase: ${why}.`, end: true }); }
    else if (fresh) this.#show(now, { title: `Your turn: ${now.name}`, text: `${now.combat.phaseName} Phase. ${outlook(now.actor, now.combat.phaseName)}`, end: false });
    else if (!left && this.#el?.dataset.end) this.close(); // (there is something to do again: undone, or one more weapon)
  }
  #show(now, { title, text, end }) {
    this.close();
    const el = this.#el = Object.assign(document.createElement("section"), { id: "mf-turn", className: `mf-turn${end ? " end" : ""}` });
    el.setAttribute("role", "status");
    if (end) el.dataset.end = "1";
    el.innerHTML = `<i class="fas ${end ? "fa-flag-checkered" : "fa-bell"}"></i><div><strong>${esc(title)}</strong><span>${esc(text)}</span></div>
      <button type="button" data-do="show"><i class="fas fa-location-crosshairs"></i> Show</button>${end ? '<button type="button" data-do="end" class="main">End turn</button><button type="button" data-do="no">Not yet</button>' : '<button type="button" data-do="no" aria-label="Close" title="Close"><i class="fas fa-xmark"></i></button>'}`;
    el.addEventListener("click", async (ev) => {
      const what = ev.target.closest("[data-do]")?.dataset.do, token = now.combat.combatant?.token?.object;
      if (what === "show") { token?.control?.({ releaseOthers: true }); if (token?.center) canvas.animatePan?.({ x: token.center.x, y: token.center.y, duration: 250 }); }
      if (what === "no") this.close();
      if (what === "end") { this.close(); if (isUp(now.actor)) await (now.actor.isOwner || game.user.isGM ? endTurn(now.actor) : ui.notifications.warn("Ask the GM to end its turn: you lead it, but the unit isn't yours.")); }
    });
    document.body.append(el);
    clearTimeout(this.#hide);
    if (!end) this.#hide = setTimeout(() => { if (this.#el === el) this.close(); }, 12000);
  }
  #sound() { const src = globalThis.CONFIG?.sounds?.notification, play = foundry.audio?.AudioHelper?.play; if (src && play && get("turnSound", true)) try { foundry.audio.AudioHelper.play({ src, volume: 0.6, autoplay: true, loop: false }, false); } catch { /* (no sound) */ } }
  close() { this.#el?.remove(); this.#el = null; }
}
export const turnPrompt = new TurnPrompt();

/** During init. */
export function registerTurnPrompt() {
  const reg = (key, o) => game.settings.register("mech-foundry", key, { scope: "client", config: true, onChange: () => turnPrompt.check(), name: `MECHFOUNDRY.Setting${key[0].toUpperCase()}${key.slice(1)}`, hint: `MECHFOUNDRY.Setting${key[0].toUpperCase()}${key.slice(1)}Hint`, ...o });
  reg("turnPrompt", { type: String, default: "players", choices: { players: "MECHFOUNDRY.SettingTurnPromptPlayers", all: "MECHFOUNDRY.SettingTurnPromptAll", off: "MECHFOUNDRY.SettingTurnPromptOff" } });
  reg("endPrompt", { type: Boolean, default: true });
  reg("turnSound", { type: Boolean, default: true });
  for (const name of ["updateCombat", "createCombat", "deleteCombat", "createCombatant", "deleteCombatant", "updateCombatant", "canvasReady"]) Hooks.on(name, () => turnPrompt.check());
  onUnitUpdate(() => turnPrompt.check());
}
