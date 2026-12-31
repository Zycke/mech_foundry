/**
 * Players in command of a company's units. An MTOE block has a `commander` (a user's id): they control everything in it and in the blocks under it, so whoever commands
 * a company also controls its lances, along with those who command these.
 *
 * Control is Foundry's own ownership of the units' actors: the GM's client gives it, and takes it back when the command ends or the unit leaves the block. What a player
 * had before is kept in the actor's flag `command` { user id: ownership level before }.
 */
import { blockTree } from "./locations.mjs";

const OWNER = 3, INHERIT = -1;
/** Who can be put in command: [{ id, name }]. */
export const candidates = () => [...(game.users ?? [])].filter(u => !u.isGM).map(u => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name));
/** The users who command a block: its own commander, and those of the blocks above it. */
export function commandersOf(company, boxId) {
  const all = company?.system?.mtoe ?? [], out = [], seen = new Set();
  for (let b = all.find(x => x.id === boxId); b && !seen.has(b.id); b = all.find(x => x.id === b.parentId)) { seen.add(b.id); if (b.commander && !out.includes(b.commander)) out.push(b.commander); }
  return out;
}
/** May a user lead this block: the GM any, else whoever commands it. */
export const commands = (user, company, boxId) => !!user && (user.isGM || commandersOf(company, boxId).includes(user.id));

/** Who should control which actor by the companies' chains of command: Map of actor id → Set of user ids. */
export function chain() {
  const out = new Map(), known = new Set([...(game.users ?? [])].filter(u => !u.isGM).map(u => u.id));
  for (const company of game.actors ?? []) {
    if (company.type !== 'company') continue;
    const all = company.system.mtoe ?? [];
    for (const box of all) if (box.commander && known.has(box.commander)) for (const b of blockTree(all, box.id)) for (const u of b.units ?? []) { if (!out.has(u.actorId)) out.set(u.actorId, new Set()); out.get(u.actorId).add(box.commander); }
  }
  return out;
}

let busy = Promise.resolve();
/** Give and take control as the companies' commands have it (the active GM's client). Returns how many actors changed. */
export function syncCommand() { busy = busy.then(sync).catch(e => { console.error('Mech Foundry | command of units', e); return 0; }); return busy; }
async function sync() {
  if (!game.users?.activeGM?.isSelf) return 0;
  const want = chain(), updates = [];
  for (const actor of game.actors ?? []) {
    const given = actor.flags?.['mech-foundry']?.command ?? {}, now = want.get(actor.id) ?? new Set(), own = actor.ownership ?? {}, level = {}, kept = {};
    for (const id of now) { if (id in given && given[id] !== null) { if (own[id] !== OWNER) level[id] = OWNER; } else { kept[id] = Number.isInteger(own[id]) ? own[id] : INHERIT; if (own[id] !== OWNER) level[id] = OWNER; } }
    for (const [id, before] of Object.entries(given)) if (before !== null && !now.has(id)) { level[id] = before; kept[id] = null; }
    if (Object.keys(level).length || Object.keys(kept).length) updates.push({ _id: actor.id, ...(Object.keys(level).length ? { ownership: { ...own, ...level } } : {}), ...(Object.keys(kept).length ? { 'flags.mech-foundry.command': { ...given, ...kept } } : {}) });
  }
  if (updates.length) await Actor.updateDocuments(updates);
  return updates.length;
}

export function registerCommand() {
  let timer = 0;
  const later = () => { if (!game.users?.activeGM?.isSelf) return; clearTimeout(timer); timer = setTimeout(syncCommand, 300); };
  Hooks.on('updateActor', (actor, changes) => { if (actor.type === 'company' && changes?.system?.mtoe) later(); });
  for (const h of ['createActor', 'deleteActor', 'deleteUser']) Hooks.on(h, later);
  Hooks.once('ready', later);
}
