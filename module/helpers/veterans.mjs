/**
 * The skills of pilots, crews and troops without a character of their own: those of their MTOE unit's veterancy (Total Warfare's
 * Green 5/6, Regular 4/5, Veteran 3/4, Elite 2/3).
 *
 * `flags.mech-foundry.veterancy` holds the numbers that came from the unit ({ gunnery, piloting | driving | antiMech }). A skill
 * follows the unit as long as it still is that number, or, before any came, the 4 or 5 a new sheet has. What somebody typed in
 * stays, and so do the skills of a linked character.
 */
import { unitXP, veterancy } from "./mtoe.mjs";

const num = (v) => Number(v) || 0;
/** By veterancy: Gunnery, and the other skill (Piloting, Driving, Anti-'Mech). */
export const SKILLS = { gunnery: [5, 4, 3, 2], other: [6, 5, 4, 3] };
const NEW = 1; // (a new sheet has a Regular's)
/** Where a sheet keeps them: [path in system, second skill]. */
const WHERE = { mech: ['pilot', 'piloting'], protomech: ['pilot', 'piloting'], aerospace_fighter: ['crew', 'piloting'], small_craft: ['crew', 'piloting'], ground_vehicle: ['crew', 'driving'], infantry: ['crew', 'antiMech'], battle_armor: ['crew', 'antiMech'] };
const table = (field) => field === 'gunnery' ? SKILLS.gunnery : SKILLS.other;

/** Does this skill of a unit follow its MTOE unit? */
function follows(actor, field) {
  const [path] = WHERE[actor.type], crew = actor.system[path] ?? {}, given = actor.flags?.['mech-foundry']?.veterancy?.[field];
  return num(crew[field]) === (given ?? table(field)[NEW]);
}
const linked = (actor) => { const id = actor.system[WHERE[actor.type]?.[0]]?.actorId; return !!id && !!game.actors.get(id); };
/** The index of a unit's veterancy: 0 Green to 3 Elite. */
export const levelOf = (boxes, box) => veterancy(unitXP(boxes, box)).index;

/** What gives a sheet the skills of a level ({} when nothing changes). */
export function veteranWrites(actor, level) {
  if (!WHERE[actor?.type] || linked(actor)) return {};
  const [path, second] = WHERE[actor.type], crew = actor.system[path] ?? {}, given = { ...(actor.flags?.['mech-foundry']?.veterancy ?? {}) }, was = JSON.stringify(given), data = {};
  for (const field of ['gunnery', second]) {
    if (!follows(actor, field)) continue;
    const now = given[field] = table(field)[level];
    if (num(crew[field]) !== now) data[`system.${path}.${field}`] = now;
  }
  if (JSON.stringify(given) !== was) data['flags.mech-foundry.veterancy'] = given;
  return data;
}
/** Give a unit's machines and troops its level. Returns the names of those the user may not change. */
export async function applyVeterancy(boxes, box, actors) {
  const refused = [], level = levelOf(boxes, box);
  for (const actor of actors) {
    const data = veteranWrites(actor, level);
    if (!Object.keys(data).length) continue;
    if (actor.isOwner) await actor.update(data, { mfRoster: true }); else refused.push(actor.name);
  }
  return refused;
}

/** After a change of a roster: units whose veterancy is another, and machines and troops with new people or in another unit. */
export async function syncVeterans(before, after) {
  const refused = [];
  for (const box of after) {
    if (!(box.units || []).length) continue;
    const old = before.find(b => b.id === box.id), all = !old || levelOf(before, old) !== levelOf(after, box), had = new Set((old?.units || []).map(u => u.actorId));
    const crewed = (b, id) => (b?.personnel || []).find(p => p.vehicleId === id && p.status !== 'KIA')?.id;
    const due = box.units.map(u => game.actors.get(u.actorId)).filter(a => WHERE[a?.type] && (all || !had.has(a.id) || (crewed(box, a.id) && crewed(box, a.id) !== crewed(old, a.id))))
      .filter(a => ['infantry', 'battle_armor'].includes(a.type) || crewed(box, a.id));
    refused.push(...await applyVeterancy(after, box, due));
  }
  if (refused.length) ui.notifications.warn(`You can't change the skills on the sheet of ${refused.join(', ')}.`);
}

/** For a sheet: "Veteran, from Talon" when its skills are its unit's; '' when they aren't. */
export function veteranText(actor, at) {
  if (!at || !WHERE[actor.type] || linked(actor) || !actor.flags?.['mech-foundry']?.veterancy) return '';
  const mine = ['gunnery', WHERE[actor.type][1]].filter(f => follows(actor, f)).length;
  return mine ? `${mine === 1 ? 'one skill ' : ''}${veterancy(unitXP(at.company.system.mtoe, at.box)).label}, from ${at.box.callsign || at.box.name || 'its unit'}` : '';
}
/** The skills somebody fights with after deploying at a level: "Veteran 3/4", or what else decides. */
export function skillText(actor, level) {
  if (!WHERE[actor.type]) return '';
  if (linked(actor)) return `skills of ${game.actors.get(actor.system[WHERE[actor.type][0]].actorId).name}`;
  const [path, second] = WHERE[actor.type], after = veteranWrites(actor, level), get = (f) => after[`system.${path}.${f}`] ?? num(actor.system[path]?.[f]);
  return `${follows(actor, 'gunnery') || follows(actor, second) ? ['Green', 'Regular', 'Veteran', 'Elite'][level] : 'skills'} ${get('gunnery')}/${get(second)}`;
}
