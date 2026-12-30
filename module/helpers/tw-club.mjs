/**
 * Clubs (TW, "Club attacks"; MegaMek FindClubAction): a 'Mech has to be holding
 * one. It picks it up where it stands – a tree in woods or jungle, a girder in
 * rubble – with both hands, which takes its whole Weapon Attack Phase. A tree
 * breaks when it hits; a girder or a torn-off limb lasts. The GM can hand one
 * out (a limb lying about, a map without terrain).
 * Kept on the unit as flags.mech-foundry.club = { kind }.
 */
import { armActuators } from "./tw-physical.mjs";
import { firedThisTurn } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { locationGone } from "./tw-mech-locations.mjs";
import { pilotUnconscious } from "./tw-movement.mjs";
import { phaseBlock } from "./tw-phase-lock.mjs";
import { hexAt, terrainRegions, tokenCenter } from "./tw-terrain.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

export const CLUBS = { tree: 'Tree', girder: 'Girder', limb: "'Mech limb" };
const flags = (actor) => actor?.flags?.['mech-foundry'] ?? {};

/** What club it holds: 'tree' | 'girder' | 'limb', or ''. */
export const clubHeld = (actor) => CLUBS[flags(actor).club?.kind] ? flags(actor).club.kind : '';
/** Did it spend this turn's Weapon Attack Phase picking one up? */
export const clubbedUp = (actor) => !!currentTurnKey() && flags(actor).findingClub?.key === currentTurnKey();

/** What lies where it stands: 'tree', 'girder' or '' (null: the map has no terrain to tell). */
export function clubHere(actor) {
  const token = actor.token ?? actor.getActiveTokens?.()[0]?.document, scene = token?.parent ?? globalThis.canvas?.scene, regions = terrainRegions(scene);
  if (!token || !regions.length) return null;
  const hex = hexAt(tokenCenter(token), regions);
  return hex.woods ? 'tree' : hex.rubble ? 'girder' : '';
}

/** Why it can't pick one up, or null. */
export function findClubBlock(actor) {
  const sys = actor.system, name = actor.name;
  if (actor.type !== 'mech') return "Only 'Mechs use clubs.";
  if (clubHeld(actor)) return `${name} already holds a club (${CLUBS[clubHeld(actor)].toLowerCase()}).`;
  if (sys.conditions?.shutdown || sys.conditions?.prone || pilotUnconscious(actor)) return `${name} can't pick anything up now.`;
  for (const a of ['la', 'ra']) {
    if (locationGone(actor, a)) return `${name} needs both arms for a club.`;
    const act = armActuators(actor, a);
    if (act.noHand || act.hand || act.shoulder) return `${name} needs two working shoulders and hands for a club.`;
  }
  if (Object.keys(firedThisTurn(actor)).length) return `${name} has fired this turn: picking up a club takes the whole Weapon Attack Phase.`;
  return null;
}

/** Pick up a club, or put down the one it holds. */
export async function findClub(actor) {
  const { DialogV2 } = foundry.applications.api, held = clubHeld(actor), gm = game.user.isGM, esc = foundry.utils.escapeHTML;
  if (held) {
    const ok = await DialogV2.confirm({ window: { title: `Club — ${actor.name}` }, content: `<p>${esc(actor.name)} holds a club (${CLUBS[held].toLowerCase()}). Drop it?</p>`, rejectClose: false });
    if (ok) await writeDoc(actor, { 'flags.mech-foundry.club': null });
    return;
  }
  const why = findClubBlock(actor) ?? phaseBlock(actor, 'Weapon Attack'), here = clubHere(actor);
  const none = here === '' ? `There is nothing to use as a club where ${actor.name} stands: it takes woods, jungle or rubble.` : here === null ? "This map has no terrain marked here, so only the GM can hand out a club." : '';
  if (!gm && (why || none)) { ui.notifications.warn(why || none); return; }
  const answer = await DialogV2.wait({
    window: { title: `Find a club — ${actor.name}`, icon: 'fa-solid fa-tree' },
    content: `<div class="tw-attack-dialog"><p>Picking up a club takes ${esc(actor.name)}'s whole Weapon Attack Phase: it can't fire this turn.</p>${why || none ? `<p><b>${esc(why || none)}</b> As the GM you can hand it one anyway.</p>` : ''}
      ${gm ? `<div class="form-group"><label>Club</label><select name="kind">${Object.entries(CLUBS).map(([k, l]) => `<option value="${k}"${k === here ? ' selected' : ''}>${l}${k === 'tree' ? ' (breaks when it hits)' : ''}</option>`).join('')}</select></div>` : ''}</div>`,
    buttons: [
      { action: 'take', label: 'Pick it up', icon: 'fa-solid fa-hand', default: true, callback: (_e, b) => b.form.elements.kind?.value || here },
      ...(gm ? [{ action: 'give', label: 'Hand it over (no time spent)', icon: 'fa-solid fa-gift', callback: (_e, b) => `free:${b.form.elements.kind.value}` }] : []),
      { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }
    ],
    rejectClose: false
  });
  const free = String(answer ?? '').startsWith('free:'), kind = String(answer ?? '').replace('free:', '');
  if (!CLUBS[kind]) return;
  const key = currentTurnKey();
  beginRecording();
  await writeDoc(actor, { 'flags.mech-foundry.club': { kind }, ...(key && !free ? { 'flags.mech-foundry.findingClub': { key } } : {}) });
  await postCard(actor, 'Club', { notes: [`${actor.name} now holds a club (${CLUBS[kind].toLowerCase()}).${key && !free ? ' It makes no weapon attacks this turn.' : ''}`] }, []);
}
