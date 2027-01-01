/**
 * Players and the combat tracker: whoever owns a unit, commands it (command.mjs makes them its owner) or whose character leads it may bring it into the encounter on the
 * scene, take it out again, and roll its initiative. Only GMs may add combatants, so a player's client has the GM's do it.
 */
import { registerRelayHandler, relayAsk } from "./gm-relay.mjs";
import { linkedCrew } from "./tw-movement.mjs";

const PEOPLE = new Set(["character", "npc"]), UNITS = new Set(["mech", "protomech", "ground_vehicle", "aerospace_fighter", "small_craft", "battle_armor", "infantry", "naval_ship"]);
/** May this user speak for an actor in the encounter? */
export function maySpeakFor(actor, user = game.user) {
  if (!actor || !user || !(UNITS.has(actor.type) || PEOPLE.has(actor.type))) return false;
  const owns = (a) => !!a?.testUserPermission?.(user, "OWNER");
  return !!user.isGM || owns(actor) || (UNITS.has(actor.type) && owns(linkedCrew(actor)));
}
const inIt = (combat, tokenId) => [...(combat?.combatants ?? [])].find(c => c.tokenId === tokenId) ?? null;
/** This user's tokens on the scene: { out: those that could join, in: their combatants, wait: those of them without initiative }. */
export function mine(combat = game.combat, scene = globalThis.canvas?.scene, user = game.user) {
  const tokens = [...(scene?.tokens ?? [])].filter(t => t.actor && !t.hidden && maySpeakFor(t.actor, user)), here = [...(combat?.combatants ?? [])].filter(c => c.actor && maySpeakFor(c.actor, user));
  return { out: combat ? tokens.filter(t => !inIt(combat, t.id)) : [], in: here, wait: here.filter(c => !Number.isFinite(c.initiative)) };
}

async function ask(op, payload, what) {
  const r = await relayAsk(op, payload);
  if (!r.ok) ui.notifications.warn(`${what}: ${r.error ?? "the GM's client didn't take it."}`);
  return r.ok;
}
/** Bring tokens into the encounter, or take them out. */
export async function enterCombat(tokens, { leave = false, combat = game.combat } = {}) {
  if (!combat) { ui.notifications.warn("There is no encounter on this scene yet: the GM starts one."); return false; }
  const ids = tokens.map(t => t.id), scene = tokens[0]?.parent?.id;
  if (!ids.length) return false;
  if (game.user.isGM) { await doEnter(combat, tokens, leave); return true; }
  return ask("combatJoin", { combat: combat.id, scene, tokens: ids, leave }, leave ? "It couldn't leave" : "It couldn't join");
}
async function doEnter(combat, tokens, leave) {
  if (leave) { const ids = tokens.map(t => inIt(combat, t.id)?.id).filter(Boolean); if (ids.length) await combat.deleteEmbeddedDocuments("Combatant", ids); return; }
  const fresh = tokens.filter(t => !inIt(combat, t.id)).map(t => ({ tokenId: t.id, sceneId: t.parent.id, actorId: t.actorId ?? t.actor?.id, hidden: !!t.hidden }));
  if (fresh.length) await combat.createEmbeddedDocuments("Combatant", fresh);
}
/** Roll initiative for these combatants. */
export async function rollFor(combatants, combat = game.combat) {
  const list = combatants.filter(c => !Number.isFinite(c.initiative));
  if (!list.length) return false;
  // (A unit that isn't theirs, only its leader is: the GM's client rolls.)
  const own = list.filter(c => game.user.isGM || c.actor?.isOwner), rest = list.filter(c => !own.includes(c));
  if (own.length) await combat.rollInitiative(own.map(c => c.id));
  return !rest.length || ask("combatInitiative", { combat: combat.id, ids: rest.map(c => c.id) }, "Initiative couldn't be rolled");
}
const asker = (userId) => { const user = game.users.get(userId); if (!user) throw new Error("Unknown user."); return user; };
registerRelayHandler("combatJoin", async ({ combat: id, scene: sceneId, tokens = [], leave = false } = {}, userId) => {
  const user = asker(userId), combat = game.combats.get(id), scene = game.scenes.get(sceneId), docs = tokens.map(t => scene?.tokens?.get(t)).filter(Boolean);
  if (!combat || !docs.length) throw new Error("That encounter or token is gone.");
  if (docs.some(t => t.hidden || !maySpeakFor(t.actor, user))) throw new Error("Only your own units.");
  await doEnter(combat, docs, !!leave);
});
registerRelayHandler("combatInitiative", async ({ combat: id, ids = [] } = {}, userId) => {
  const user = asker(userId), combat = game.combats.get(id), list = ids.map(i => combat?.combatants.get(i)).filter(Boolean);
  if (!list.length || list.some(c => !maySpeakFor(c.actor, user))) throw new Error("Only your own units.");
  const open = list.filter(c => !Number.isFinite(c.initiative)).map(c => c.id);
  if (open.length) await combat.rollInitiative(open);
});

const esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
/** The players' strip in the combat tracker: what they can bring in, and initiative to roll. */
export function trackerStrip(combat) {
  if (!combat || game.user.isGM) return "";
  const { out, in: here, wait } = mine(combat);
  if (!out.length && !here.length) return "";
  const b = (what, id, icon, text, tip) => `<button type="button" data-join="${what}" data-id="${esc(id)}" title="${esc(tip)}"><i class="fas ${icon}"></i> ${esc(text)}</button>`;
  return `<div class="tw-my-units"><strong>Your units</strong>${wait.length ? b("roll", "", "fa-dice-d6", wait.length > 1 ? `Roll initiative (${wait.length})` : `Roll initiative: ${wait[0].name}`, "Once for the whole fight") : ""}
    ${out.map(t => b("add", t.id, "fa-plus", t.name, "Bring it into the encounter")).join("")}${here.map(c => b("drop", c.tokenId, "fa-xmark", c.name, "Take it out of the encounter")).join("")}</div>`;
}
/** Asked where the button is: in the tracker's own browser window, a dialog in the game's would go unseen. */
function sure(el, name) {
  const win = el.ownerDocument.defaultView, text = `Take ${name} out of the encounter? Its initiative is lost.`;
  return win && win !== window ? win.confirm(text) : foundry.applications.api.DialogV2.confirm({ window: { title: "Leave the encounter" }, content: `<p>${esc(text)}</p>`, rejectClose: false });
}
/** Its buttons. */
export function wireStrip(el, combat) {
  el?.querySelectorAll("[data-join]").forEach(b => b.addEventListener("click", async (ev) => {
    ev.preventDefault(); b.disabled = true;
    const { join, id } = b.dataset, m = mine(combat), token = (i) => [...canvas.scene.tokens].find(t => t.id === i);
    try {
      if (join === "roll") await rollFor(m.wait, combat);
      else if (join === "add") await enterCombat([token(id)].filter(Boolean), { combat });
      else if (await sure(el, m.in.find(c => c.tokenId === id)?.name ?? "it")) await enterCombat([token(id)].filter(Boolean), { leave: true, combat });
    } finally { b.disabled = false; }
  }));
}
