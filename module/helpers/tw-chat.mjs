/**
 * Action buttons on combat chat cards, from what the card's flow recorded
 * (see beginRecording in gm-relay.mjs):
 *  - Roll PSR — for owners of units the card left with a Piloting Skill Roll pending:
 *    what it is for and its target number; greyed out once it has been rolled;
 *  - Apply (GM) — writes that couldn't be applied (no permission, no GM online);
 *  - Undo (GM) — restores every field the card changed to its prior value and
 *    removes the card;
 *  - Remove blast area (GM) — deletes the Scene Region an area attack drew.
 * A Time of War damage to linked characters isn't part of Undo.
 */
import { cardFields, cardWriteBlock, DISPLACED } from "./gm-relay.mjs";
import { pendingPSR, psrLine, psrRound } from "./tw-psr.mjs";
import { pendingRolls, rollPendingPSR } from "./tw-falls.mjs";
import { onUnitUpdate } from "./unit-updates.mjs";
import { rollPendingControl } from "./tw-aero-flight.mjs";
import { isAero } from "./tw-aero.mjs";

const { DialogV2 } = foundry.applications.api;

function button(action, label, icon, extra = '') {
  return `<button type="button" data-mf-action="${action}" ${extra}><i class="fas ${icon}"></i> ${label}</button>`;
}

/** Build the action bar for a message (or '' if it needs none). Exposed for tests. */
export function cardActionsHTML(message) {
  const f = message?.flags?.['mech-foundry'];
  if (!f || !(f.undo || f.failed || f.psr || f.blast)) return '';
  const esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
  const parts = [];
  (f.psr || []).forEach((uuid, i) => {
    const a = fromUuidSync(uuid);
    if (!a?.isOwner) return;
    const aero = isAero(a), what = aero ? 'Control Roll' : 'PSR', icon = aero ? 'fa-plane' : 'fa-person-falling';
    const rolled = f.psrRound && psrRound(a) > (f.psrRound[i] ?? 0);
    if (rolled || !pendingPSR(a)) { parts.push(button('psr', `${what} ${rolled ? 'rolled' : 'no longer needed'} — ${esc(a.name)}`, 'fa-check', 'disabled class="done"')); return; }
    const tn = aero ? null : pendingRolls(a).find(r => !r.auto)?.tn;
    parts.push(button('psr', `Roll ${what}${tn ? ` (${tn}+)` : ''} to ${aero ? 'keep control' : 'avoid falling'} — ${esc(a.name)}`, icon, `data-uuid="${uuid}" title="${esc(psrLine(a)).replace(/"/g, '&quot;')}"`));
  });
  if (game.user.isGM && f.failed?.length) {
    parts.push(f.applied ? '<span class="tw-card-done">Applied</span>'
      : button('apply', 'Apply damage', 'fa-check', 'title="These changes could not be written when the card was made (no permission / no GM online). Apply them now."'));
  }
  if (game.user.isGM && f.undo?.length) {
    parts.push(f.undone ? '<span class="tw-card-done">Undone</span>'
      : button('undo', 'Undo', 'fa-rotate-left', 'title="Restore every unit this card changed to how it was before (A Time of War damage to linked characters is not undone)"'));
  }
  if (game.user.isGM && f.blast && blastRegion(fromUuidSync(f.blast))) parts.push(button('blast', 'Remove blast area', 'fa-eraser'));
  return parts.length ? `<div class="mech-foundry tw-card-actions">${parts.join('')}</div>` : '';
}

/**
 * Write a card's recorded changes ([{ uuid, data }]). They come from message
 * flags, which any player can fill in, so all of them are checked first and
 * nothing is written if any is more than a combat change (gm-relay.mjs).
 */
async function writeCardChanges(entries, { exact = false } = {}) {
  const writes = [];
  for (const entry of entries) {
    const { uuid } = entry, data = cardFields(entry);
    const doc = await fromUuid(uuid);
    if (!doc) continue; // deleted since
    const why = cardWriteBlock(doc, data);
    if (why) {
      console.warn(`mech-foundry | Refused a chat card's change to ${uuid}: ${why}`);
      ui.notifications.error("This card holds changes that aren't combat damage, so nothing was applied. See the console for details.");
      return false;
    }
    writes.push([doc, data]);
  }
  for (const [doc, data] of writes) await doc.update(exact ? Object.fromEntries(Object.entries(data).map(([k, v]) => [k, putBack(foundry.utils.getProperty(doc, k), v)])) : foundry.utils.deepClone(data), doc.documentName === 'Token' ? { ...DISPLACED } : {});
  return true;
}

/** A value to update with so that `prior` is all that is left: Foundry merges objects, so what came in since is set to null. */
function putBack(now, prior) {
  const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
  if (!plain(prior) || !plain(now)) return foundry.utils.deepClone(prior);
  return { ...Object.fromEntries(Object.keys(now).filter(k => !(k in prior)).map(k => [k, null])), ...Object.fromEntries(Object.entries(prior).map(([k, v]) => [k, putBack(now[k], v)])) };
}

/** The document if it is a region an area attack drew (a card's flags could name any document), else null. */
const blastRegion = (doc) => doc?.documentName === 'Region' && doc.flags?.['mech-foundry']?.blast ? doc : null;

/** Delete the region an area attack drew. */
export async function removeBlast(message) {
  const uuid = message.flags?.['mech-foundry']?.blast;
  if (!game.user.isGM || !uuid) return false;
  await blastRegion(await fromUuid(uuid))?.delete();
  await message.update({ 'flags.mech-foundry.blast': '' });
  return true;
}

/** Undo a card: restore the recorded prior values, then take the card out of the chat. */
export async function undoCard(message) {
  const f = message.flags?.['mech-foundry'];
  if (!game.user.isGM || !f?.undo?.length || f.undone) return false;
  if (!await writeCardChanges(f.undo, { exact: true })) return false;
  await removeBlast(message);
  await message.delete();
  ui.notifications.info("Undone: every unit that card changed is as it was before.");
  return true;
}

/** Apply the writes a card couldn't make at the time. */
export async function applyCard(message) {
  const f = message.flags?.['mech-foundry'];
  if (!game.user.isGM || !f?.failed?.length || f.applied) return false;
  if (!await writeCardChanges(f.failed)) return false;
  await message.update({ 'flags.mech-foundry.applied': true });
  return true;
}

async function onAction(message, btn) {
  const action = btn.dataset.mfAction;
  if (action === 'psr') {
    const a = await fromUuid(btn.dataset.uuid);
    if (a) await (isAero(a) ? rollPendingControl(a) : rollPendingPSR(a));
  } else if (action === 'apply') {
    await applyCard(message);
  } else if (action === 'blast') {
    await removeBlast(message);
  } else if (action === 'undo') {
    const ok = await DialogV2.confirm({
      window: { title: 'Undo this card?' },
      content: '<p>Restore every unit this card changed to how it was before it (ammunition, weapons fired, damage, heat), and remove the card. Changes made to those units since (later attacks, heat) are lost for the same fields. A Time of War damage to linked characters is not undone.</p>'
    });
    if (ok) await undoCard(message);
  }
}

/** A unit's pending rolls changed: redraw the buttons on the cards on screen that ask for them. */
function refreshRollButtons(actor) {
  for (const bar of globalThis.document?.querySelectorAll('.tw-card-actions') ?? []) {
    const message = game.messages?.get(bar.closest('[data-message-id]')?.dataset.messageId);
    if (!message?.flags?.['mech-foundry']?.psr?.includes(actor.uuid)) continue;
    const fresh = document.createElement('div');
    fresh.innerHTML = cardActionsHTML(message);
    bar.innerHTML = fresh.firstElementChild?.innerHTML ?? '';
  }
}

/** Add the action bar to combat cards as they render. */
export function registerCombatChat() {
  Hooks.on('renderChatMessageHTML', (message, element) => {
    const html = cardActionsHTML(message);
    if (!html || !element?.querySelector) return;
    const host = element.querySelector('.message-content') ?? element;
    host.insertAdjacentHTML('beforeend', html);
    host.querySelector('.tw-card-actions')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest?.('button[data-mf-action]');
      if (!btn) return;
      ev.preventDefault();
      btn.disabled = true;
      const uuid = btn.dataset.uuid;
      onAction(message, btn).finally(() => { btn.disabled = false; if (uuid) refreshRollButtons({ uuid }); });
    });
  });
  onUnitUpdate((actor, changes) => { if (foundry.utils.hasProperty(changes, 'flags.mech-foundry.psr')) refreshRollButtons(actor); });
}
