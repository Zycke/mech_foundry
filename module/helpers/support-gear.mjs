/**
 * Equipment that serves a whole force: field kitchens, MASH operating theaters, mobile field bases, paramedic equipment, salvage arms and
 * lift hoists (Campaign Operations pp. 191, 193, 198, 214, 219).
 *
 * A vehicle's, fighter's, small craft's or ship's is in `system.support`, how many of each (the importer reads it from unit files); a 'Mech's is in
 * its critical slots. It counts while the unit isn't destroyed: a kitchen for the whole company, the rest where the unit is based.
 */
import { SUPPORT, equipmentLines, isSupport, readSupport } from "./support-kinds.mjs";
import { bayList } from "./cargo.mjs";
import { companyLocations, departmentType, living, unitsAt } from "./locations.mjs";
import { unitXP, veterancy } from "./mtoe.mjs";
import { locationGone } from "./tw-mech-locations.mjs";
import { unitDestroyed } from "./tw-status.mjs";

export { SUPPORT, equipmentLines, isSupport, readSupport };
const num = (v) => Math.max(0, Math.trunc(Number(v) || 0)), none = () => Object.fromEntries(SUPPORT.map(s => [s.key, 0]));
/** How many troops a kitchen feeds, and how many people paramedics look after. */
export const FEEDS = 150, TENDS = 10;

/** What a unit carries of it that works: { kitchen, theaters, fieldBase, paramedic, arm }. */
export function supportOf(actor) {
  const out = none();
  if (!actor || (actor.type !== 'naval_ship' && unitDestroyed(actor))) return out;
  if (actor.type === 'mech') {
    // One of a kind in a location; a hit on any of its slots ends it.
    for (const [loc, slots] of Object.entries(actor.system.critSlots ?? {})) for (const s of SUPPORT) { const mine = (slots ?? []).filter(x => x?.type === 'equipment' && s.match.test(x.name ?? '')); if (mine.length && !mine.some(x => x.hit) && !locationGone(actor, loc)) out[s.key]++; }
    return out;
  }
  for (const s of SUPPORT) out[s.key] = num(actor.system?.support?.[s.key]);
  return out;
}
/** For a sheet: [{ key, label, value, does, on }]. */
export function supportRows(actor) { const has = supportOf(actor), rec = actor.system?.support ?? {}; return SUPPORT.map(s => ({ key: s.key, label: s.label, does: s.does, value: num(rec[s.key]), n: has[s.key], name: has[s.key] > 1 ? `${has[s.key]} ${s.plural.toLowerCase()}` : s.label, on: has[s.key] > 0 })); }

const sum = (list) => { const out = { ...none(), from: Object.fromEntries(SUPPORT.map(s => [s.key, []])) }; for (const a of list) { const has = supportOf(a); for (const s of SUPPORT) if (has[s.key]) { out[s.key] += has[s.key]; out.from[s.key].push(a.name); } } return out; };
const actorsIn = (boxes) => boxes.flatMap(b => (b.units ?? []).map(u => game.actors.get(u.actorId))).filter(Boolean);

/** What is at a place: the counts, `from` { key: [names] }, and `mash`: [{ actor, n (theaters), rank }], the grade that of its MTOE unit. */
export function supportAt(location) {
  if (!location?.system) return { ...sum([]), mash: [] };
  const units = unitsAt(location), aboard = (bayList(location) ?? []).flatMap(b => (b.components ?? []).map(c => game.actors.get(c.unitId))).filter(Boolean), all = [...new Set([location, ...actorsIn(units.map(u => u.box)), ...aboard])];
  const rankOf = (a) => {
    if (a === location) { const own = (a.system.departments ?? []).filter(d => departmentType(d.type).key === 'medical' && num(d.assignedPrimary) + num(d.assignedOfficers)); return own.length ? Math.max(...own.map(d => veterancy(d.xp).index)) : 1; }
    const at = units.find(({ box }) => (box.units ?? []).some(u => u.actorId === a.id));
    return at ? veterancy(unitXP(at.company.system.mtoe ?? [], at.box)).index : 1;
  };
  return { ...sum(all), mash: all.map(a => ({ actor: a, n: supportOf(a).theaters })).filter(m => m.n).map(m => ({ ...m, rank: rankOf(m.actor) })) };
}
/** A company's kitchens: { n, feeds, troops (people in its units), enough, from }. They feed everyone, or it doesn't help. */
export function kitchensOf(company) {
  const boxes = company?.system?.mtoe ?? [], has = sum([...new Set([...actorsIn(boxes), ...companyLocations(company)])]), troops = boxes.reduce((t, b) => t + living(b).length, 0);
  return { n: has.kitchen, feeds: has.kitchen * FEEDS, troops, enough: has.kitchen > 0 && has.kitchen * FEEDS >= troops, from: has.from.kitchen };
}
/** Units of a company that are all MASH: their crews are doctors, who learn from every battle. */
export const mashUnit = (box) => { const list = actorsIn([box]); return list.length > 0 && list.every(a => supportOf(a).theaters > 0); };
