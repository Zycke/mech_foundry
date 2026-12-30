/**
 * The named people of a company's MTOE units: { id, name, status, hits, vehicleId }.
 * They come from the company's reserves and go back there, unless killed.
 *
 * The crew member of a Mech, fighter or vehicle (`vehicleId`) is tied to the
 * pilot or crew on that unit's sheet: their name shows there, and hits they
 * take in combat show in the unit. A sheet linked to a character keeps that
 * link, and the unit shows the character.
 */
import { boxAnchor, blockType, companyLocations, departmentType, living, STAFF_TYPES, TROOP_TYPES } from "./locations.mjs";
import { inTurn } from "./shared-writes.mjs";
import { casualties, reinforced } from "./tw-upkeep.mjs";
import { squadSize } from "./tw-infantry.mjs";
import { randomName } from "../data/names.mjs";

export const MEDICAL = ['Healthy', 'Wounded', 'KIA'];
/** Where a unit's sheet keeps its pilot or crew. */
const CREW_PATH = { mech: 'pilot', protomech: 'pilot', aerospace_fighter: 'crew', small_craft: 'crew', ground_vehicle: 'crew' };
const count = (v) => Math.max(0, Math.trunc(Number(v) || 0));
const clone = (v) => foundry.utils.deepClone(v);

/* -------------------------------------------- */
/*  The pilot or crew on a unit's sheet         */
/* -------------------------------------------- */

/** The pilot or crew on a unit's sheet: { name, linked, status, hits }, or null for a unit without one. */
export function crewState(actor) {
  const crew = actor?.system?.[CREW_PATH[actor?.type]];
  if (!crew) return null;
  const linked = crew.actorId ? game.actors.get(crew.actorId) ?? null : null;
  let status, hits = 0;
  if (actor.type === 'ground_vehicle') {
    status = actor.system.conditions?.crewKilled ? 'KIA' : crew.driverHit || crew.commanderHit || crew.coPilotHit ? 'Wounded' : 'Healthy';
  } else {
    hits = Math.min(6, count(crew.hits));
    status = hits >= 6 ? 'KIA' : hits ? 'Wounded' : 'Healthy';
  }
  return { name: (linked?.name ?? crew.name) || '', linked, status, hits };
}

/** What putting a person (null: nobody) on a unit's sheet would write there. `fallen`: whoever was there is dead, so a character's link goes too. */
function crewWrites(actor, person, fallen = false) {
  const path = `system.${CREW_PATH[actor.type]}`, now = crewState(actor), data = {};
  if (fallen && now.linked) { data[`${path}.actorId`] = ''; data[`${path}.name`] = ''; now.linked = null; now.name = person ? null : ''; }
  if (!now.linked && now.name !== (person?.name ?? '')) data[`${path}.name`] = person?.name ?? '';
  if (!person && now.linked) return {};
  const status = person?.status ?? 'Healthy';
  if (actor.type === 'ground_vehicle') {
    if (status === now.status) return data;
    data['system.conditions.crewKilled'] = status === 'KIA';
    if (status === 'Healthy') for (const k of ['driverHit', 'commanderHit', 'coPilotHit']) data[`${path}.${k}`] = false;
    else if (status === 'Wounded' && now.status === 'Healthy') data[`${path}.commanderHit`] = true;
    return data;
  }
  const hits = status === 'KIA' ? 6 : status === 'Wounded' ? Math.min(5, count(person.hits) || 1) : 0;
  if (hits !== now.hits) data[`${path}.hits`] = hits;
  if (!hits && actor.system[CREW_PATH[actor.type]].unconscious) data[`${path}.unconscious`] = false;
  return data;
}

/** The people crewing each vehicle in a list of blocks: vehicle actor id → person. */
const crews = (boxes) => new Map(boxes.flatMap(b => (b.personnel || []).filter(p => p.vehicleId).map(p => [p.vehicleId, p])));

/** Write what changed about who crews what to the vehicles' sheets. */
async function writeCrews(before, after) {
  const was = crews(before), is = crews(after), refused = [];
  for (const id of new Set([...was.keys(), ...is.keys()])) {
    const person = is.get(id) ?? null, actor = game.actors.get(id);
    if (!crewState(actor) || JSON.stringify(was.get(id) ?? null) === JSON.stringify(person)) continue;
    const data = crewWrites(actor, person, was.get(id)?.status === 'KIA' && was.get(id)?.id !== person?.id);
    if (!Object.keys(data).length) continue;
    if (actor.isOwner) await actor.update(data);
    else refused.push(actor.name);
  }
  if (refused.length) ui.notifications.warn(`You can't change the crew on the sheet of ${refused.join(', ')}.`);
}

/* -------------------------------------------- */
/*  Changing a roster                           */
/* -------------------------------------------- */

/**
 * Put a person in charge of a vehicle, whose sheet then follows them. If it is
 * linked to a character, that is who they are. `adopt`: a new person also takes
 * over a name and wounds already on the sheet (`dead`: even of someone killed).
 */
export function crewVehicle(person, actorId, { adopt = false, dead = false } = {}) {
  person.vehicleId = actorId;
  const now = crewState(game.actors.get(actorId));
  if (!now || !(now.linked || (adopt && (dead || now.status !== 'KIA')))) return;
  if (now.name) person.name = now.name;
  if (now.name || now.status !== 'Healthy') Object.assign(person, { status: now.status, hits: now.hits });
}

/** Give each vehicle of a block without crew the first person without a vehicle. `fresh`: ids of people just generated. */
export function pairUp(box, fresh = new Set()) {
  if (!blockType(box).paired) return;
  const taken = new Set((box.personnel || []).map(p => p.vehicleId).filter(Boolean));
  const free = living(box).filter(p => !p.vehicleId);
  for (const u of box.units || []) {
    if (taken.has(u.actorId) || !free.length) continue;
    const person = free.shift();
    crewVehicle(person, u.actorId, { adopt: fresh.has(person.id) });
  }
}

/** Move a vehicle, with whoever crews it, from one block to another. A block that held nothing else goes. */
export function moveVehicle(boxes, from, to, actorId) {
  const mine = (from.units || []).filter(u => u.actorId === actorId).slice(0, 1), crew = (from.personnel || []).filter(p => p.vehicleId === actorId);
  from.units = (from.units || []).filter(u => u.actorId !== actorId);
  from.personnel = (from.personnel || []).filter(p => p.vehicleId !== actorId);
  (to.units ??= []).push(...mine);
  (to.personnel ??= []).push(...crew);
  dropEmpty(boxes, from);
}

/** Take a block with no vehicles, people or sub-units out of the list. */
function dropEmpty(boxes, box) {
  if ((box.units || []).length || (box.personnel || []).length || boxes.some(b => b.parentId === box.id)) return;
  const i = boxes.indexOf(box);
  if (i >= 0) boxes.splice(i, 1);
}

/** An actor is in one block only: of several that list it, the one that crews it keeps it, else one that is under another unit, else the first. */
function oneEach(boxes) {
  const held = new Map();
  for (const b of boxes) for (const id of new Set((b.units || []).map(u => u.actorId))) held.set(id, [...(held.get(id) ?? []), b]);
  for (const [id, list] of held) {
    if (list.length < 2) continue;
    const keep = list.find(b => (b.personnel || []).some(p => p.vehicleId === id)) ?? list.find(b => b.parentId) ?? list[0];
    for (const b of list) if (b !== keep) { b.units = b.units.filter(u => u.actorId !== id); dropEmpty(boxes, b); }
  }
}

const newPerson = (names) => ({ id: foundry.utils.randomID(), name: randomName(names), status: 'Healthy', hits: 0, vehicleId: '' });

/** Take up to `n` people from the reserves into a block. Returns how many there were. */
export function addPeople({ boxes, reserves }, box, n) {
  const { troop } = blockType(box);
  if (!troop) return 0;
  const take = Math.min(count(n), count(reserves[troop]));
  const names = new Set(boxes.flatMap(b => (b.personnel || []).map(p => p.name))), fresh = new Set();
  box.personnel ??= [];
  for (let i = 0; i < take; i++) { const p = newPerson(names); fresh.add(p.id); box.personnel.push(p); }
  reserves[troop] = count(reserves[troop]) - take;
  pairUp(box, fresh);
  return take;
}

/** What somebody of a unit does, for the memorial: by what they crewed, else by the kind of unit. */
export function fallenJob(box, actor = null) {
  if (actor?.type === 'protomech') return 'ProtoMech Pilot';
  const troop = box ? blockType(box).troop : { mech: 'mechPilots', ground_vehicle: 'vehicleCrew', aerospace_fighter: 'aeroPilots', small_craft: 'aeroPilots' }[actor?.type];
  if (troop === 'infantry') return (box?.units || []).some(u => game.actors.get(u.actorId)?.type === 'battle_armor') ? 'Battle Armor Trooper' : 'Infantry';
  return { mechPilots: 'MechWarrior', aeroPilots: 'Aerospace Pilot', vehicleCrew: 'Vehicle Crew' }[troop] ?? '';
}
/** A line of the memorial (`system.memorial`): { id, name, job, unit, vehicle, date, note }. */
export const memorialEntry = ({ name, job = '', unit = '', vehicle = '' }) => ({ id: foundry.utils.randomID(), name: name || 'Unknown', job, unit, vehicle, date: new Date().toISOString(), note: '' });
const fallen = (p, box) => { const actor = p.vehicleId ? game.actors.get(p.vehicleId) : null; return memorialEntry({ name: p.name, job: fallenJob(box, actor), unit: box.callsign || box.name, vehicle: actor?.name }); };

/** A company's killed who are still on the MTOE: [{ id, name, boxId, unit, job, open }]. `open`: a vehicle's crew nobody has looked for yet, who may still be alive. A character killed in a unit nobody else crews has the id `sheet:<actor id>`. */
export function awaitingMemorial(company) {
  return (company.system.mtoe || []).flatMap(box => {
    const crewed = new Set((box.personnel || []).map(p => p.vehicleId).filter(Boolean)), about = (p) => ({ ...p, boxId: box.id, unit: box.callsign || box.name });
    return [...(box.personnel || []).filter(p => p.status === 'KIA').map(p => about({ id: p.id, name: p.name, job: fallenJob(box, game.actors.get(p.vehicleId)), open: !!casualties(game.actors.get(p.vehicleId))?.open && game.actors.get(p.vehicleId).type === 'ground_vehicle' })),
      ...(blockType(box).paired ? box.units || [] : []).filter(u => !crewed.has(u.actorId)).map(u => game.actors.get(u.actorId)).filter(a => { const c = crewState(a); return c?.linked && c.status === 'KIA'; }).map(a => about({ id: `sheet:${a.id}`, name: crewState(a).name, job: fallenJob(box, a), actor: a }))];
  });
}
/** Move the killed from the MTOE to the memorial: those listed, or all whose fate is known. What they crewed is free for another. Returns how many. */
export async function toMemorial(company, ids = null) {
  const list = awaitingMemorial(company).filter(p => ids ? ids.includes(p.id) : !p.open), sheets = list.filter(p => p.actor);
  if (!list.length) return 0;
  await updateRoster(company, (roster) => {
    for (const box of roster.boxes) dischargePeople(roster, box, list.map(p => p.id));
    for (const p of sheets) roster.memorial.push(memorialEntry({ ...p, vehicle: p.actor.name }));
  });
  for (const { actor } of sheets) if (actor.isOwner) await actor.update(crewWrites(actor, null, true));
  return list.length;
}

/** Take people (default: all) out of a block. The living go back to the reserves, the killed to the memorial. */
export function dischargePeople({ reserves, memorial }, box, ids = null) {
  const { troop } = blockType(box), leaves = (p) => !ids || ids.includes(p.id);
  if (troop) reserves[troop] = count(reserves[troop]) + living(box).filter(leaves).length;
  memorial?.push(...(box.personnel || []).filter(p => leaves(p) && p.status === 'KIA').map(p => fallen(p, box)));
  box.personnel = (box.personnel || []).filter(p => !leaves(p));
}

/** New people of a platoon or squad take the places of its dead: the troopers on its sheet go up. A new trooper of battle armor has a suit without armor left. */
async function fillRanks(before, after) {
  for (const box of after) {
    const old = new Set((before.find(b => b.id === box.id)?.personnel || []).map(p => p.id)), units = (box.units || []).map(u => game.actors.get(u.actorId)).filter(a => ['infantry', 'battle_armor'].includes(a?.type));
    let fresh = living(box).filter(p => !old.has(p.id)).length;
    if (!fresh || !units.length) continue;
    const slots = units.reduce((t, a) => t + (a.type === 'infantry' ? count(a.system.troopers?.max) : squadSize(a)), 0);
    for (const actor of units) {
      const c = casualties(actor), n = Math.min(fresh, c.dead + (living(box).length <= slots ? c.open : 0));
      if (!n) continue;
      fresh -= n;
      if (!actor.isOwner) { ui.notifications.warn(`You can't change the troopers on the sheet of ${actor.name}.`); continue; }
      await actor.update(reinforced(actor, n, box.personnel.filter(p => p.status === 'KIA').map(p => p.id)));
    }
  }
}

/**
 * Change a company's units and reserves together. `mutator` gets copies to
 * change, { boxes, reserves, memorial }; return false to cancel. Changes take turns, so
 * a quick second one starts from the result of the first. Afterwards the
 * sheets of vehicles that have other or changed crew are brought in line.
 */
export function updateRoster(company, mutator) {
  return inTurn(company, async () => {
    const before = company.system.mtoe || [], boxes = clone(before), reserves = { ...company.system.personnel }, memorial = clone(company.system.memorial || []), buried = memorial.length;
    if (mutator({ boxes, reserves, memorial }) === false) return false;
    oneEach(boxes);
    for (const box of boxes) { // nobody crews a vehicle that isn't in their unit
      const own = new Set((box.units || []).map(u => u.actorId));
      for (const p of box.personnel || []) if (p.vehicleId && !own.has(p.vehicleId)) p.vehicleId = '';
    }
    const data = { 'system.mtoe': boxes };
    for (const [k, v] of Object.entries(reserves)) if (v !== company.system.personnel?.[k]) data[`system.personnel.${k}`] = v;
    if (memorial.length !== buried) data['system.memorial'] = memorial;
    await company.update(data);
    await writeCrews(before, boxes);
    await fillRanks(before, boxes);
    return true;
  });
}

/** A unit's sheet changed: carry its pilot's or crew's name and condition over to the MTOE unit they are in. */
async function followSheet(actor) {
  const now = crewState(actor);
  if (!now) return;
  const crewed = (boxes) => boxes.flatMap(b => b.personnel || []).find(p => p.vehicleId === actor.id);
  const differs = (p) => p && ((now.name && p.name !== now.name) || p.status !== now.status || count(p.hits) !== now.hits);
  for (const company of game.actors.filter(c => c.type === 'company' && c.isOwner && differs(crewed(c.system.mtoe || [])))) {
    await inTurn(company, async () => {
      const boxes = clone(company.system.mtoe || []), person = crewed(boxes);
      if (!differs(person)) return;
      Object.assign(person, { name: now.name || person.name, status: now.status, hits: now.hits });
      await company.update({ 'system.mtoe': boxes });
    });
  }
}

/** Is it a unit, ship or installation of some company (rather than a type of unit to place many of)? */
export const ofCompany = (actor) => !!actor?.id && [...game.actors].some(c => c.type === 'company' && ((c.system.mtoe || []).some(b => (b.units || []).some(u => u.actorId === actor.id)) || (c.system.locations || []).some(l => l.actorId === actor.id)));

/** Keep MTOE units in step with their vehicles' sheets. The active GM's client does it, else that of whoever made the change. */
export function registerRosterSync() {
  // A company's unit on a map is that unit, not a copy: what happens to it there is on its sheet, for the MTOE, the stores and the workshop.
  Hooks.on('preCreateToken', (doc) => { if (!doc.actorLink && ofCompany(game.actors.get(doc.actorId))) doc.updateSource({ actorLink: true }); });
  Hooks.on('updateActor', (actor, changes, _options, userId) => {
    const sys = changes?.system ?? {};
    if (!CREW_PATH[actor.type] || !(CREW_PATH[actor.type] in sys || (actor.type === 'ground_vehicle' && 'conditions' in sys))) return;
    const gm = game.users.activeGM;
    if (!(gm ? gm.id === game.user.id : userId === game.user.id)) return;
    followSheet(actor);
    // A vehicle with a crew again: what became of the last one is no longer theirs, and it can move.
    if (sys.conditions?.crewKilled === false && actor.type === 'ground_vehicle') {
      const data = {};
      if (actor.flags?.['mech-foundry']?.workshop?.lost?.dead) data['flags.mech-foundry.workshop.lost'] = { dead: 0 };
      if (actor.system.conditions.immobileCrew) Object.assign(data, { 'system.conditions.immobile': false, 'system.conditions.immobileCrew': false });
      if (Object.keys(data).length) actor.update(data);
    }
  });
}

/* -------------------------------------------- */
/*  Older companies                             */
/* -------------------------------------------- */

const OLD_STATUS = { Active: 'Healthy', Injured: 'Wounded' };

/** Whether a company still has unnamed people, or people and crew assignments stored where they were before. */
export function needsUpgrade(company) {
  const sys = company.system;
  return (sys.mtoe || []).some(b => (b.personnel || []).some(p => !p.name || p.status in OLD_STATUS || (boxAnchor(b) && !blockType(b).troop)))
    || (sys.locations || []).some(l => Object.keys(l.deptAssignments || {}).length)
    || companyLocations(company).some(l => TROOP_TYPES.some(t => count(l.system.personnel?.[t.key])));
}

/**
 * Bring an older company up to date (see needsUpgrade): its people in units get
 * names and no longer count in the reserves, troops counted at locations go to
 * the reserves, and the crew assigned to a ship's departments and their XP are
 * stored on the ship, with crew sent there from the reserves if they are short.
 */
export function upgradeCompany(company) {
  return inTurn(company, async () => {
    const before = clone(company.system.mtoe || []), boxes = clone(before), reserves = { ...company.system.personnel };
    const locations = clone(company.system.locations || []), places = new Map(companyLocations(company).map(a => [a.id, {}]));
    const names = new Set(boxes.flatMap(b => (b.personnel || []).map(p => p.name).filter(Boolean)));

    for (const t of TROOP_TYPES) {
      for (const [id, data] of places) {
        const here = count(game.actors.get(id).system.personnel?.[t.key]);
        if (!here) continue;
        reserves[t.key] = count(reserves[t.key]) + here;
        data[`system.personnel.${t.key}`] = 0;
      }
    }
    for (const box of boxes) {
      const def = blockType(box);
      if (!def.troop) { box.personnel = []; continue; } // an installation's crew are counted on its own sheet
      (box.personnel || []).forEach((p, i) => {
        p.status = OLD_STATUS[p.status] ?? (MEDICAL.includes(p.status) ? p.status : 'Healthy');
        if (p.name) return;
        reserves[def.troop] = Math.max(0, count(reserves[def.troop]) - 1); // was still counted there
        Object.assign(p, newPerson(names), { id: p.id, status: p.status, hits: p.status === 'Wounded' ? 1 : p.status === 'KIA' ? 6 : 0 });
        const vehicle = def.paired && box.units?.[i]?.actorId;
        if (vehicle) crewVehicle(p, vehicle, { adopt: true, dead: true });
      });
    }
    for (const loc of locations) {
      const old = loc.deptAssignments || {}, ship = game.actors.get(loc.actorId), data = places.get(loc.actorId);
      loc.deptAssignments = {};
      if (!data || !Object.keys(old).length) continue;
      const departments = clone(ship.system.departments || []), needed = Object.fromEntries(STAFF_TYPES.map(t => [t.key, 0]));
      for (const d of departments) {
        const a = old[d.id];
        if (a) Object.assign(d, { assignedPrimary: count(a.primary), assignedOfficers: count(a.officers), xp: count(a.xp) });
        needed[departmentType(d.type).primary] += count(d.assignedPrimary);
        needed.officers += count(d.assignedOfficers);
      }
      data['system.departments'] = departments;
      for (const [key, n] of Object.entries(needed)) {
        const here = count(ship.system.personnel?.[key]), send = Math.min(count(reserves[key]), Math.max(0, n - here));
        if (!send) continue;
        reserves[key] -= send;
        data[`system.personnel.${key}`] = here + send;
      }
    }
    const updates = [...places].filter(([, d]) => Object.keys(d).length).map(([_id, d]) => ({ _id, ...d }));
    const own = Object.fromEntries(Object.entries(reserves).map(([k, v]) => [`system.personnel.${k}`, v]));
    await Actor.updateDocuments([{ _id: company.id, 'system.mtoe': boxes, 'system.locations': locations, ...own }, ...updates]);
    await writeCrews(before, boxes);
  });
}

/** On the active GM's client, bring every older company in the world up to date. */
export async function upgradeCompanies() {
  if (game.users.activeGM?.id !== game.user.id) return;
  for (const company of game.actors.filter(c => c.type === 'company')) {
    try {
      if (!needsUpgrade(company)) continue;
      await upgradeCompany(company);
      ui.notifications.info(`${company.name}: people in MTOE units now have names, and crew assignments moved to the ships' own sheets.`);
    } catch (err) { console.error(`mech-foundry | Updating ${company.name} failed`, err); }
  }
}
