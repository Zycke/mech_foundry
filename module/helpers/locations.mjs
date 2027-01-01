/**
 * The places a company operates from (ships, installations, small craft) and
 * who and what is there. Supplies (`cargoSupplies`) and staff (`personnel`:
 * ship's crew, installation crew) are stored on the location's own actor and
 * edited on its sheet; a ship's `departments` say how its crew are used.
 * Troops (infantry, vehicle crews, pilots) are named people in the company's
 * MTOE units and are wherever their unit is. Everyone else is in the company's
 * reserves, the numbers in the company's own `personnel`.
 */
import { bayList, cargoTransferPlan, spaceLacking } from "./cargo.mjs";
import { fuelHeld, fuelTank, fuelType } from "./tw-aero.mjs";

/** Actor types that can be a company location. */
export const LOCATION_ACTOR_TYPES = { naval_ship: 'Naval Ship', installation: 'Installation', small_craft: 'Small Craft' };

/** Ship's Company (permanent crew; staff departments, affect ship rolls). `salary`: C-Bills a month. */
export const CREW_TYPES = [
  { key: 'gunners', label: 'Gunners', salary: 1000 },     // trained gunnery crew
  { key: 'enlisted', label: 'Enlisted', salary: 1000 },   // DropShip Crewman
  { key: 'officers', label: 'Officers', salary: 1500 },   // senior / commissioned
  { key: 'bayTechs', label: 'Bay Techs', salary: 800 }    // 'Mech/Fighter Technician
];

const INSTALLATION_CREW = { key: 'installationCrew', label: 'Installation Crew', short: 'Install. Crew', salary: 750 }; // generic garrison crew

/** Everyone who is assigned to a location directly. */
export const STAFF_TYPES = [...CREW_TYPES, INSTALLATION_CREW];

/** Troops: assigned to MTOE units, which are based at locations. They don't affect ship rolls. */
export const TROOP_TYPES = [
  { key: 'infantry', label: 'Infantry', salary: 750 },            // Regular Infantry
  { key: 'aeroPilots', label: 'Aerospace Pilots', short: 'Aero Pilots', salary: 1500 }, // Aerospace Pilot
  { key: 'mechPilots', label: 'Mech Pilots', salary: 1500 },      // MechWarrior
  { key: 'vehicleCrew', label: 'Vehicle Crew', salary: 900 }      // Vehicle/Artillery Crewman
];

/**
 * Salaries are adapted from the A Time of War Base Salary Table (p.335): each
 * pool uses the closest table role. Quality/Expertise multipliers are not
 * applied (veterancy is tracked per department/unit).
 */
export const PERSONNEL_TYPES = [...STAFF_TYPES, ...TROOP_TYPES];

/** Department types and the crew type each draws. `only`: the kind of location that has it. */
export const DEPARTMENT_TYPES = [
  { key: 'bridge', label: 'Bridge', primary: 'enlisted', only: 'naval_ship' },
  { key: 'gunnery', label: 'Gunnery', primary: 'gunners' },
  { key: 'engineering', label: 'Engineering', primary: 'enlisted' },
  { key: 'medical', label: 'Medical', primary: 'enlisted' },
  { key: 'boatswain', label: 'Boatswain', primary: 'enlisted', only: 'naval_ship' },
  { key: 'bayMaintenance', label: 'Bay Maintenance', primary: 'bayTechs' },
  { key: 'operations', label: 'Base Operations', primary: 'installationCrew', only: 'installation' }
];

/**
 * MTOE unit types. A unit has ONE type, which fixes its crew type (`troop`)
 * and the actors it takes. `noun`: what those are called in a count; `paired`:
 * its people crew its vehicles; `loadout`: it carries weapons of its own;
 * `anchored`: it stands for a ship or installation, and is wherever that is,
 * with the staff there; `command`: it only holds sub-units.
 */
export const BLOCK_TYPES = [
  { key: 'mech', label: 'Mech', troop: 'mechPilots', vehicles: ['mech', 'protomech'], vehicleLabel: 'Mechs / ProtoMechs', noun: 'Mech', paired: true },
  { key: 'aerospace', label: 'Aerospace', troop: 'aeroPilots', vehicles: ['aerospace_fighter'], vehicleLabel: 'Fighters', noun: 'fighter', paired: true },
  { key: 'vehicle', label: 'Vehicle', troop: 'vehicleCrew', vehicles: ['ground_vehicle'], vehicleLabel: 'Vehicles', noun: 'vehicle', paired: true },
  { key: 'infantry', label: 'Infantry', troop: 'infantry', vehicles: ['battle_armor', 'infantry'], vehicleLabel: 'Battle Armor / Infantry', noun: 'token', loadout: true },
  { key: 'naval', label: 'Naval Ship', vehicles: ['naval_ship', 'small_craft'], vehicleLabel: 'Ships / Small Craft', anchored: true },
  { key: 'installation', label: 'Installation', vehicles: ['installation'], vehicleLabel: 'Installation', anchored: true },
  { key: 'command', label: 'Command', vehicles: [], command: true }
];

const count = (v) => Math.max(0, Math.trunc(Number(v) || 0));
export const departmentType = (key) => DEPARTMENT_TYPES.find(d => d.key === key) || DEPARTMENT_TYPES.find(d => d.key === 'gunnery');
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

/** The ship or installation an MTOE block stands for, if it is linked to one. */
export const boxAnchor = (box) => (blockType(box).anchored && (box.units || []).map(u => game.actors.get(u.actorId)).find(Boolean)) || null;

/** Where an MTOE block is based: a location's actor id, or '' (none, or an actor that no longer exists). */
export const boxBase = (box) => (boxAnchor(box) ?? game.actors.get(box.locationId))?.id ?? '';

/** The people of an MTOE block who are alive. */
export const living = (box) => (box.personnel || []).filter(p => p.status !== 'KIA');

const none = (types = PERSONNEL_TYPES) => Object.fromEntries(types.map(t => [t.key, 0]));

/** { type: people } in a company's reserves. */
export const reserves = (company) => Object.fromEntries(PERSONNEL_TYPES.map(t => [t.key, count(company.system.personnel?.[t.key])]));

/** { type: people } in units: a company's (all, or those that pass `at`). */
export function troopsIn(company, at = () => true) {
  const n = none(TROOP_TYPES);
  for (const box of company.system.mtoe || []) {
    const { troop } = blockType(box);
    if (troop && at(box)) n[troop] += living(box).length;
  }
  return n;
}

/** Every company's MTOE blocks based at a location: [{ company, box }]. A block that stands for the location itself isn't. */
export function unitsAt(actor) {
  return game.actors.filter(c => c.type === 'company').flatMap(company => (company.system.mtoe || [])
    .filter(box => !boxAnchor(box) && boxBase(box) === actor.id).map(box => ({ company, box })));
}

/** What fills a fighter's tank: { points, tons (to a hundredth), kind: 'ship' | 'ground' (which supply), perTon }. */
export function fuelNeed(actor) {
  const { kind, perTon } = fuelType(actor.system), points = Math.max(0, fuelTank(actor.system) - fuelHeld(actor.system));
  return { points, tons: fuelTons(points, perTon), kind, perTon };
}
export const fuelTons = (points, perTon) => Math.ceil(points / perTon * 100 - 1e-6) / 100;

/**
 * Where a fighter or small craft gets its fuel: { base: the location it is at (its unit's, or
 * the ship whose cubicle it was put in), or null; places: that one, else all of its company's }.
 */
export function fuelStores(actor) {
  const companies = game.actors.filter(c => c.type === 'company' && ((c.system.mtoe || []).some(b => (b.units || []).some(u => u.actorId === actor.id)) || (c.system.locations || []).some(l => l.actorId === actor.id)));
  const boxes = companies.flatMap(c => c.system.mtoe || []).filter(b => !boxAnchor(b) && (b.units || []).some(u => u.actorId === actor.id));
  const berth = game.actors.filter(a => a !== actor && isLocation(a) && bayList(a).some(b => (b.components || []).some(c => c.unitId === actor.id)))[0];
  const base = (berth?.type === 'naval_ship' ? berth : null) ?? boxes.map(b => game.actors.get(boxBase(b))).find(isLocation) ?? berth ?? null; // (a cubicle on a ship goes before where its unit is based)
  // A ship fills up from her own holds, or at another place of her company.
  if (actor.type === 'naval_ship') return { base: null, places: [...new Set([actor, ...companies.flatMap(companyLocations)])] };
  return { base, places: base ? [base] : [...new Set(companies.flatMap(companyLocations))] };
}

/** { type: people } at a location: its staff, and the troops of the units based there. */
export function personnelAt(actor) {
  const n = none();
  for (const t of STAFF_TYPES) n[t.key] = count(actor?.system?.personnel?.[t.key]);
  for (const { box } of unitsAt(actor)) { const { troop } = blockType(box); if (troop) n[troop] += living(box).length; }
  return n;
}

/** { type: people } of a location's staff who work in its departments. */
export function staffPosted(actor) {
  const n = none(STAFF_TYPES);
  for (const d of actor?.system?.departments || []) {
    n[departmentType(d.type).primary] += count(d.assignedPrimary);
    n.officers += count(d.assignedOfficers);
  }
  return n;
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

/** "lacks 2 Mech cubicles (needs 4, has 2)" for what spaceLacking found. */
export const lackingText = (lacking) => `lacks ${lacking.map(l => `${l.short} ${l.short === 1 ? l.label : l.plural} (needs ${l.need}, has ${l.have})`).join(', ')}`;

/**
 * What moving things between two places of a company would write. A place is a
 * location's actor, or the company itself: its reserves, and units based nowhere.
 * @param {object} what
 * @param {object[]} [what.cargo]     supply lines (see cargoTransferPlan)
 * @param {object}   [what.personnel] { staff type: people }; those in a department stay
 * @param {string[]} [what.units]     MTOE block ids; their people are wherever they are
 * @returns {{moved: string[], updates: object[], error: string}} updates: for Actor.updateDocuments
 */
export function transferPlan(company, from, to, { cargo = [], personnel = {}, units = [] } = {}) {
  const refuse = (error) => ({ moved: [], updates: [], error });
  if (from === to) return refuse('Pick two different places.');
  const moved = [], updates = new Map();
  const write = (actor, data) => updates.set(actor.id, { ...(updates.get(actor.id) ?? { _id: actor.id }), ...data });

  if (cargo.length) {
    if (!isLocation(from) || !isLocation(to)) return refuse('Supplies can only be stored at a location.');
    const plan = cargoTransferPlan(from, to, cargo);
    moved.push(...plan.items.map(i => i.pieces ? `${i.moved} × ${i.label}` : `${i.moved} t ${i.label}`));
    for (const { _id, ...data } of plan.updates) write(_id === from.id ? from : to, data);
  }

  const posted = staffPosted(from);
  for (const t of STAFF_TYPES) {
    const here = count(from.system.personnel?.[t.key]), n = Math.min(count(personnel[t.key]), here - posted[t.key]);
    if (n <= 0) continue;
    moved.push(`${n} ${t.label}`);
    write(from, { [`system.personnel.${t.key}`]: here - n });
    write(to, { [`system.personnel.${t.key}`]: count(to.system.personnel?.[t.key]) + n });
  }

  const mtoe = foundry.utils.deepClone(company.system.mtoe || []);
  const fromId = from === company ? '' : from.id;
  const going = mtoe.filter(b => units.includes(b.id) && !boxAnchor(b) && boxBase(b) === fromId);
  if (going.length) {
    const lacking = to === company ? [] : spaceLacking(to, going);
    if (lacking.length) return refuse(`No space at ${to.name}: it ${lackingText(lacking)}.`);
    for (const b of going) {
      b.locationId = to === company ? '' : to.id;
      moved.push(b.name || 'Unit');
    }
    write(company, { 'system.mtoe': mtoe });
  }
  return { moved, updates: [...updates.values()], error: moved.length ? '' : 'Nothing transferred (nothing available to move, or the destination is full).' };
}

const UNIT_LABELS = { mech: 'Mech', protomech: 'ProtoMech', ground_vehicle: 'Ground Vehicle', aerospace_fighter: 'Aerospace Fighter', battle_armor: 'Battle Armor', infantry: 'Infantry' };
export const unitTypeLabel = (type) => UNIT_LABELS[type] || 'unit';

/** A company's salaries for a month, in C-bills: everyone at its locations, in its units and in the reserves. */
export function payroll(company) {
  const spare = reserves(company), inUnits = troopsIn(company), places = companyLocations(company);
  return PERSONNEL_TYPES.reduce((t, p) => t + p.salary * ((spare[p.key] || 0) + (STAFF_TYPES.includes(p) ? places.reduce((n, a) => n + Math.max(0, Number(a.system.personnel?.[p.key]) || 0), 0) : inUnits[p.key] || 0)), 0);
}
