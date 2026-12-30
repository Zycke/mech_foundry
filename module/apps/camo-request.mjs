/**
 * Players ask for camouflage, the GM decides. A player's Apply sends the
 * request to the active GM's client (gm-relay.mjs), which checks it, shows it
 * with a preview, and on a yes does the painting itself. The answer comes back
 * as a whisper. Requests are shown one after another.
 */
import { registerRelayHandler, relayAsk } from "../helpers/gm-relay.mjs";
import { camoList, cleanCamo } from "../helpers/unit-camo.mjs";
import { loadPatterns, loadPixels, paintUnits, paintable, paintedPixels, plainUrl, setBoxCamo } from "../helpers/camo-paint.mjs";
import { blockTree } from "../helpers/locations.mjs";

const t = (key, data) => data ? game.i18n.format(`MECHFOUNDRY.Camo.${key}`, data) : game.i18n.localize(`MECHFOUNDRY.Camo.${key}`);
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ''));

/** Ask the GM to paint units. `box`: { company, id } when it is a company unit's. Resolves to whether the request was sent. */
export async function requestCamo(actors, camo, box = null) {
  const { ok, error } = await relayAsk('camoRequest', { actors: actors.map(a => a.uuid), camo: cleanCamo(camo), box: box ? { company: box.company.uuid, id: box.id } : null });
  if (ok) ui.notifications.info(t('Sent')); else ui.notifications.warn(error || t('NotSent'));
  return ok;
}

/** Check a request on the GM's client: { actors, camo, box }, or throw. */
export async function readRequest({ actors, camo, box } = {}, user) {
  const list = [];
  for (const uuid of Array.isArray(actors) ? actors.slice(0, 200) : []) {
    const a = typeof uuid === 'string' ? await fromUuid(uuid) : null;
    if (a?.documentName === 'Actor' && a.testUserPermission?.(user, 'OWNER') && paintable(a)) list.push(a);
  }
  if (!user || !list.length) throw new Error("There is nothing of yours in that request that can be painted.");
  const c = camo ? cleanCamo(camo) : null;
  if (camo && !c) throw new Error('Not a camouflage');
  if (c?.path && !camoList((await loadPatterns()).lines).some(x => x.path === c.path)) throw new Error('No such pattern');
  let unit = null;
  if (box) {
    const company = await fromUuid(box.company), found = blockTree(company?.system?.mtoe ?? [], box.id)[0];
    if (company?.type !== 'company' || !company.testUserPermission?.(user, 'OWNER') || !found) throw new Error('No such company unit');
    unit = { company, id: box.id, name: found.name };
  }
  return { actors: list, camo: c, box: unit };
}

/** A small picture of a unit in a camouflage, as a data URL; '' when it can't be drawn. */
async function preview(actor, camo) {
  try {
    const pixels = await paintedPixels(await loadPixels(await plainUrl(actor)), camo);
    const canvas = Object.assign(document.createElement('canvas'), { width: pixels.width, height: pixels.height });
    canvas.getContext('2d').putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/png');
  } catch { return ''; }
}

const whisper = (user, text) => ChatMessage.create({ whisper: [user.id], content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-palette"></i> ${esc(text)}</div>` });

/** Show one request to the GM and carry out the answer. */
export async function decide({ actors, camo, box }, user) {
  const name = camo?.name ?? t('Plain'), shown = await Promise.all(actors.slice(0, 6).map(async a => ({ name: a.name, src: await preview(a, camo) })));
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: t('RequestTitle'), icon: 'fa-solid fa-palette' }, classes: ['mech-foundry', 'mf-camo-ask'], position: { width: 460 },
    content: `<p><strong>${esc(user.name)}</strong> ${esc(t('RequestText', { count: actors.length, name }))}${box ? ` (${esc(box.name)})` : ''}</p>
      <div class="mf-camo-ask-units">${shown.map(s => `<figure>${s.src ? `<img src="${s.src}" alt="" />` : ''}<figcaption>${esc(s.name)}</figcaption></figure>`).join('')}</div>
      ${actors.length > shown.length ? `<p>${esc(t('RequestMore', { count: actors.length - shown.length }))}</p>` : ''}${camo?.path ? `<p><small>${esc(camo.path.replace(/\.\w+$/, '').replaceAll('/', ' / '))}</small></p>` : ''}`,
    buttons: [
      { action: 'accept', label: t('Accept'), icon: 'fa-solid fa-check', default: true },
      { action: 'deny', label: t('Deny'), icon: 'fa-solid fa-xmark' }
    ],
    rejectClose: false
  });
  if (answer !== 'accept') { await whisper(user, t('Denied', { name })); return null; }
  const result = await paintUnits(actors, camo);
  if (box && result.done) await setBoxCamo(box.company, box.id, camo);
  if (result.failed) ui.notifications.warn(t('Failed', { count: result.failed, reason: game.i18n.localize(`MECHFOUNDRY.Sprites.Reason.${result.reason}`) }));
  await whisper(user, result.done ? t('Approved', { name, count: result.done }) : t('ApprovedFailed', { name }));
  return result;
}

let last = Promise.resolve();
export function registerCamoRequests() {
  // Answers "received" at once: the GM may take a while to decide.
  registerRelayHandler('camoRequest', async (payload, userId) => {
    const user = game.users.get(userId), request = await readRequest(payload, user);
    last = last.then(() => decide(request, user)).catch(err => console.error("mech-foundry | camouflage request", err));
    return true;
  });
}
