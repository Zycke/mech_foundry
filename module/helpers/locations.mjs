/**
 * The places a company operates from (ships, installations, small craft) and
 * what is at them. Supplies (`cargoSupplies`) and people (`personnel`) are
 * stored on the location's own actor and edited on its sheet; the company sheet
 * reads them. People at no location are the company's reserve, stored in the
 * company's own `personnel`. MTOE units and department crews are company data
 * that say where they are based; the people in them count at that place.
 */
import { boxVehicleNeeds, cargoTransferPlan, freeCubicles } from "./cargo.mjs";

/** Actor types that can be a company location. */
export const LOCATION_ACTOR_TYPES = { naval_ship: 'Naval Ship', installation: 'Installation', small_craft: 'Small Craft' };

/** Ship's Company (permanent crew; staff departments, affect ship rolls). `salary`: C-Bills a month. */
export const CREW_TYPES = [
  { key: 'gunners', label: 'Gunners', salary: 1000 },     // trained gunnery crew
  { key: 'enlisted', label: 'Enlisted', salary: 1000 },   // DropShip Crewman
  { key: 'officers', label: 'Officers', salary: 1500 },   // senior / commissioned
  { key: 'bayTechs', label: 'Bay Techs', salary: 800 }    // 'Mech/Fighter Technician
];

/** Embarked personnel (in MTOE units; do NOT affect ship rolls). */
export const TROOP_TYPES = [
  { key: 'infantry', label: 'Infantry', salary: 750 },            // Regular Infantry
  { key: 'aeroPilots', label: 'Aerospace Pilots', short: 'Aero Pilots', salary: 1500 }, // Aerospace Pilot
  { key: 'mechPilots', label: 'Mech Pilots', salary: 1500 },      // MechWarrior
  { key: 'vehicleCrew', label: 'Vehicle Crew', salary: 900 },     // Vehicle/Artillery Crewman
  { key: 'installationCrew', label: 'Installation Crew', short: 'Install. Crew', salary: 750 } // generic garrison crew
];

/**
 * Salaries are adapted from the A Time of War Base Salary Table (p.335): each
 * pool uses the closest table role. Quality/Expertise multipliers are not
 * applied (veterancy is tracked per department/unit).
 */
export const PERSONNEL_TYPES = [...CREW_TYPES, ...TROOP_TYPES];

/** Department types and the crew type each draws. */
export const DEPARTMENT_TYPES = [
  { key: 'gunnery', label: 'Gunnery', primary: 'gunners' },
  { key: 'engineering', label: 'Engineering', primary: 'enlisted' },
  { key: 'medical', label: 'Medical', primary: 'enlisted' },
  { key: 'boatswain', label: 'Boatswain', primary: 'enlisted' },
  { key: 'bayMaintenance', label: 'Bay Maintenance', primary: 'bayTechs' }
];

/**
 * MTOE unit types. A unit has ONE type, which fixes its crew type (`troop`)
 * and the actors it takes. `noun`: what those are called in a count; `paired`:
 * one crew member per vehicle; `loadout`: it carries weapons of its own;
 * `anchored`: it stands for a ship or installation, and is wherever that is (a
 * ship's crew are in its departments).
 */
export const BLOCK_TYPES = [
  { key: 'mech', label: 'Mech', troop: 'mechPilots', vehicles: ['mech', 'protomech'], vehicleLabel: 'Mechs / ProtoMechs', noun: 'Mech', paired: true },
  { key: 'aerospace', label: 'Aerospace', troop: 'aeroPilots', vehicles: ['aerospace_fighter'], vehicleLabel: 'Fighters', noun: 'fighter', paired: true },
  { key: 'vehicle', label: 'Vehicle', troop: 'vehicleCrew', vehicles: ['ground_vehicle'], vehicleLabel: 'Vehicles', noun: 'vehicle', paired: true },
  { key: 'infantry', label: 'Infantry', troop: 'infantry', vehicles: ['battle_armor', 'infantry'], vehicleLabel: 'Battle Armor / Infantry', noun: 'token', loadout: true },
  { key: 'naval', label: 'Naval Ship', vehicles: ['naval_ship', 'small_craft'], vehicleLabel: 'Ships / Small Craft', anchored: true },
  { key: 'installation', label: 'Installation', troop: 'installationCrew', vehicles: ['installation'], vehicleLabel: 'Installation', anchored: true }
];

const count = (v) => Math.max(0, Math.trunc(Number(v) || 0));
export const departmentType = (key) => DEPARTMENT_TYPES.find(d => d.key === key) || DEPARTMENT_TYPES[0];
export const isLocation = (actor) => !!actor && Object.hasOwn(LOCATION_ACTOR_TYPES, actor.type);

/** The type of an MTOE block; older mixed blocks have none stored, so it follows from their contents. */
export function blockType(box) {
  const byKey = BLOCK_TYPES.find(t => t.key === box.type);
  if (byKey) return byKey;
  const troop = box.personnel?.[0]?.type;
  const vehicle = game.actors.get(box.units?.[0]?.actorId)?.type;
  return (troop && BLOCK_TYPES.find(t => t.troop === troop)) || BLOCK_TYPES.find(t => t.vehicles.includes(vehicle)) || BLOCK_TYPES.find(t => t.key === 'infantry');
}

/** A company's locations whose actor still exists. */
export function companyLocations(company) {
  return (company?.system.locations || []).map(l => game.actors.get(l.actorId)).filter(isLocation);
}

/** The companies an actor is a location of. */
export function companiesOf(actor) {
  return game.actors.filter(c => c.type === 'company' && (c.system.locations || []).some(l => l.actorId === actor.id));
}

/** { type: people } stored on a location, or on a company (its reserve). */
export function personnelAt(actor) {
  return Object.fromEntries(PERSONNEL_TYPES.map(t => [t.key, count(actor?.system?.personnel?.[t.key])]));
}

/** The ship or installation an MTOE block stands for, if it is linked to one. */
export const boxAnchor = (box) => (blockType(box).anchored && (box.units || []).map(u => game.actors.get(u.actorId)).find(Boolean)) || null;

/** Where an MTOE block is based: a location's actor id, or '' (none, or an actor that no longer exists). */
export const boxBase = (box) => (boxAnchor(box) ?? game.actors.get(box.locationId))?.id ?? '';

/** { type: people } of a company in departments and MTOE units at a location ('' = units based nowhere). */
function assignedOf(company, locationId) {
  const n = Object.fromEntries(PERSONNEL_TYPES.map(t => [t.key, 0]));
  const loc = locationId && (company.system.locations || []).find(l => l.actorId === locationId);
  for (const d of (loc && game.actors.get(locationId)?.system.departments) || []) {
    const a = loc.deptAssignments?.[d.id] || {};
    n[departmentType(d.type).primary] += count(a.primary);
    n.officers += count(a.officers);
  }
  for (const box of company.system.mtoe || []) {
    const { troop } = blockType(box);
    if (troop && boxBase(box) === locationId) n[troop] += (box.personnel || []).length;
  }
  return n;
}

/** { type: people } with a post at a location (in any company), or in a company's units that are based nowhere. */
export function personnelAssigned(actor) {
  if (actor.type === 'company') return assignedOf(actor, '');
  const all = game.actors.filter(c => c.type === 'company').map(c => assignedOf(c, actor.id));
  return Object.fromEntries(PERSONNEL_TYPES.map(t => [t.key, all.reduce((s, n) => s + n[t.key], 0)]));
}

/** An MTOE block and the blocks under it. */
export function blockTree(boxes, id) {
  const out = [], queue = [id], seen = new Set();
  while (queue.length) {
    const next = queue.shift();
    if (seen.has(next)) continue; // a loop in old data
    seen.add(next);
    const box = boxes.find(b => b.id === next);
    if (box) out.push(box);
    queue.push(...boxes.filter(b => b.parentId === next).map(b => b.id));
  }
  return out;
}

/**
 * What moving things between two places of a company would write. A place is a
 * location's actor, or the company itself: its reserve (people and units only).
 * @param {object} what
 * @param {object[]} [what.cargo]     supply lines (see cargoTransferPlan)
 * @param {object}   [what.personnel] { type: people }; people with a post stay
 * @param {string[]} [what.units]     MTOE block ids; their people go along
 * @returns {{moved: string[], updates: object[], error: string}} updates: for Actor.updateDocuments
 */
export function transferPlan(company, from, to, { cargo = [], personnel = {}, units = [] } = {}) {
  const none = (error) => ({ moved: [], updates: [], error });
  if (from === to) return none('Pick two different places.');
  const moved = [], updates = new Map();
  const write = (actor, data) => updates.set(actor.id, { ...(updates.get(actor.id) ?? { _id: actor.id }), ...data });

  if (cargo.length) {
    if (!isLocation(from) || !isLocation(to)) return none('Supplies can only be stored at a location.');
    const plan = cargoTransferPlan(from, to, cargo);
    moved.push(...plan.items.map(i => `${i.moved} t ${i.label}`));
    for (const { _id, ...data } of plan.updates) write(_id === from.id ? from : to, data);
  }

  const left = personnelAt(from), got = personnelAt(to), posted = personnelAssigned(from), people = new Set();
  const take = (key, n) => {
    n = Math.min(n, left[key]);
    if (n <= 0) return 0;
    left[key] -= n; got[key] += n; people.add(key);
    return n;
  };
  for (const t of PERSONNEL_TYPES) {
    const n = take(t.key, Math.min(count(personnel[t.key]), left[t.key] - posted[t.key]));
    if (n) moved.push(`${n} ${t.label}`);
  }

  const mtoe = foundry.utils.deepClone(company.system.mtoe || []);
  const fromId = from === company ? '' : from.id;
  const going = mtoe.filter(b => units.includes(b.id) && !boxAnchor(b) && boxBase(b) === fromId);
  if (going.length && to !== company) {
    const need = {};
    for (const b of going) for (const [type, n] of Object.entries(boxVehicleNeeds(b))) need[type] = (need[type] || 0) + n;
    for (const [type, n] of Object.entries(need)) {
      const free = Math.max(0, freeCubicles(to, type));
      if (n > free) return none(`${to.name} lacks free ${unitTypeLabel(type)} cubicles (needs ${n}, ${free} free).`);
    }
  }
  for (const b of going) {
    b.locationId = to === company ? '' : to.id;
    const { troop } = blockType(b), crew = troop ? take(troop, (b.personnel || []).length) : 0;
    moved.push(`${b.name || 'Unit'}${crew ? ` (with ${crew} crew)` : ''}`);
  }
  if (going.length) write(company, { 'system.mtoe': mtoe });
  for (const key of people) {
    write(from, { [`system.personnel.${key}`]: left[key] });
    write(to, { [`system.personnel.${key}`]: got[key] });
  }
  return { moved, updates: [...updates.values()], error: moved.length ? '' : 'Nothing transferred (nothing available to move, or the destination is full).' };
}

/**
 * Send reserve people to the locations where a post of theirs is waiting. A
 * company from before people were kept per location has everyone in reserve.
 */
export function postingPlan(company, places = companyLocations(company).filter(l => l.isOwner)) {
  const waiting = personnelAssigned(company), reserve = personnelAt(company);
  const posts = places.map(actor => ({ actor, here: personnelAt(actor), posts: personnelAssigned(actor), data: {} }));
  let moved = 0;
  const own = {};
  for (const { key } of PERSONNEL_TYPES) {
    let free = Math.max(0, reserve[key] - waiting[key]);
    for (const p of posts) {
      const n = Math.min(free, Math.max(0, p.posts[key] - p.here[key]));
      if (!n) continue;
      free -= n; reserve[key] -= n; moved += n;
      p.data[`system.personnel.${key}`] = p.here[key] + n;
      own[`system.personnel.${key}`] = reserve[key];
    }
  }
  const updates = posts.filter(p => Object.keys(p.data).length).map(p => ({ _id: p.actor.id, ...p.data }));
  return { moved, updates: moved ? [{ _id: company.id, ...own }, ...updates] : [] };
}

const UNIT_LABELS = { mech: 'Mech', protomech: 'ProtoMech', ground_vehicle: 'Ground Vehicle', aerospace_fighter: 'Aerospace Fighter', battle_armor: 'Battle Armor', infantry: 'Infantry' };
export const unitTypeLabel = (type) => UNIT_LABELS[type] || 'unit';
