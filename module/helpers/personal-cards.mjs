/**
 * Buttons on personal (A Time of War) combat cards: Apply Damage and the
 * defender's Block / Both Deal Damage choice. The card's HTML is the same for
 * everyone; what a viewer may use is decided as it renders on their client, and
 * what has been done is kept in the message's flags (`damageApplied`,
 * `defenderChoice`), so nobody can apply the same hit twice.
 */
import { setCardState } from "./gm-relay.mjs";

/** The actor a button is about: the token's own actor if it has one, else the sidebar actor. */
function buttonActor({ targetId, tokenId, sceneId }) {
  return game.scenes.get(sceneId)?.tokens.get(tokenId)?.actor ?? game.actors.get(targetId) ?? null;
}

/** The hit a button applies, as MechFoundryActor#takeDamage takes it. */
export function buttonHit(d) {
  const n = (v) => parseInt(v) || 0;
  const hit = { standard: n(d.standard), fatigue: n(d.fatigue), raw: n(d.rawDamage) || n(d.standard), location: d.location || null, explosive: d.explosive === "true" };
  // Cards from before 0.10.13 put a subduing hit's damage after armor in data-standard.
  if (d.final !== "true" && d.subduing === "true") Object.assign(hit, { standard: 0, fatigue: n(d.standard) });
  return hit;
}

async function applyDamage(message, button, index) {
  const target = buttonActor(button.dataset);
  if (!target) { ui.notifications.error("Target actor not found!"); return; }
  if (!target.isOwner) { ui.notifications.warn("You do not have permission to apply damage to this actor."); return; }
  if (typeof target.takeDamage !== "function" || !["character", "npc"].includes(target.type)) { ui.notifications.warn(`${target.name} doesn't take personal damage.`); return; }
  if (message.flags?.["mech-foundry"]?.damageApplied?.[index]) return;

  button.disabled = true; // before the first await: a double click applies once
  const hit = buttonHit(button.dataset);
  try {
    await target.takeDamage(hit);
    const wound = button.dataset.woundType;
    if (wound) await target.inflictWound(wound, hit.location, "Critical Hit");
  } catch (err) {
    button.disabled = false;
    throw err;
  }
  markApplied(button);
  const amounts = [hit.standard && `${hit.standard} standard`, hit.fatigue && `${hit.fatigue} fatigue`].filter(Boolean).join(" and ") || "no";
  ui.notifications.info(`Applied ${amounts} damage to ${target.name}`);
  await setCardState(message, "damageApplied", { [index]: true });
}

function markApplied(button) {
  button.disabled = true;
  button.textContent = "Damage Applied";
  button.classList.add("disabled");
}

/** Show a personal combat card's buttons as this viewer may use them now. */
export function activateCard(message, element) {
  const state = message.flags?.["mech-foundry"] ?? {};
  const choice = element.querySelector(".defender-choice-section");
  // Damage of a trade of blows counts once the defender has chosen it.
  const undecided = !!choice && state.defenderChoice !== "mutual";

  element.querySelectorAll(".apply-damage").forEach((button, index) => {
    const target = buttonActor(button.dataset);
    button.style.display = !undecided && target?.isOwner ? "" : "none";
    if (state.damageApplied?.[index]) { button.style.display = undecided ? "none" : ""; markApplied(button); return; }
    button.addEventListener("click", (ev) => { ev.preventDefault(); applyDamage(message, button, index); });
  });

  if (choice) {
    const defender = buttonActor(choice.dataset);
    if (state.defenderChoice) {
      choice.innerHTML = `<div class="choice-made">${state.defenderChoice === "block" ? "Defender chose to block!" : "Both combatants deal damage!"}</div>`;
    } else if (!(defender ? defender.isOwner : game.user.isGM)) {
      choice.innerHTML = '<div class="choice-prompt">Waiting for the defender: block, or trade blows?</div>';
    } else {
      const buttons = choice.querySelectorAll(".defender-choice-btn");
      buttons.forEach(b => b.addEventListener("click", async (ev) => {
        ev.preventDefault();
        buttons.forEach(x => { x.disabled = true; });
        // The message updates and re-renders for everyone.
        if (await setCardState(message, "defenderChoice", b.dataset.choice)) return;
        ui.notifications.warn("Your choice couldn't be recorded: no GM is connected.");
        buttons.forEach(x => { x.disabled = false; });
      }));
    }
  }

  element.querySelectorAll(".remove-blast").forEach(button => {
    const region = game.scenes.get(button.dataset.sceneId)?.regions.get(button.dataset.regionId);
    if (!region?.isOwner) { button.remove(); return; }
    button.addEventListener("click", async (ev) => { ev.preventDefault(); button.disabled = true; await region.delete(); button.remove(); });
  });
}

/** Hook the cards as they render. */
export function registerPersonalCards() {
  Hooks.on("renderChatMessageHTML", (message, element) => { if (element?.querySelectorAll) activateCard(message, element); });
}
