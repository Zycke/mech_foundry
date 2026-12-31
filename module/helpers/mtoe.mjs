/**
 * The MTOE as a chart: the company's units (`system.mtoe`, a flat list where
 * `parentId` says who a unit reports to) as a tree of boxes. Units of the same
 * name and type under the same parent are one box, a stack; what is under a
 * stack is the units of all of its members, stacked again.
 */
import { spaceLacking, unitDamageStatus } from "./cargo.mjs";
import { crewState } from "./roster.mjs";
import { blockTree, blockType, boxAnchor, boxBase, departmentType, lackingText, living, personnelAt } from "./locations.mjs";

/** Unit readiness, worst last. `level` colors the dot. */
export const UNIT_STATUSES = [
  { key: 'Combat Ready', level: 'ok' }, { key: 'Lowered Readiness', level: 'warn' }, { key: 'Combat Ineffective', level: 'bad' }
];
const set = (box) => Math.max(0, UNIT_STATUSES.findIndex(s => s.key === box.status));
/** How much of a unit could fight now, 0 to 1; null for one with nobody in it. A machine needs a crew, and counts half with its structure hurt. */
export function fitness(box) {
  const def = blockType(box), people = box.personnel || [];
  if (def.command || def.anchored) return null;
  if (def.paired) {
    const list = box.units || [];
    if (!list.length) return null;
    return list.reduce((t, u) => { const a = game.actors.get(u.actorId), crew = crewState(a), state = a ? unitDamageStatus(a) : u.status; return t + (!a || state === 'Destroyed' || crew?.status === 'KIA' || (!crew?.linked && !living(box).some(p => p.vehicleId === u.actorId)) ? 0 : state === 'Damaged' && hurtInside(a) ? 0.5 : 1); }, 0) / list.length;
  }
  return people.length ? people.filter(p => (p.status || 'Healthy') === 'Healthy').length / people.length : null;
}
const hurtInside = (a) => { const st = a.system?.derived?.structureTotal; return !!st && (st.value || 0) < (st.max || 0); };
/** A unit's readiness (index of UNIT_STATUSES): by its losses, or lower if it was set lower. Below 80% it is lowered, below half it can't fight. */
export function readiness(box) { const f = fitness(box); return Math.max(set(box), f === null ? 0 : f < 0.5 ? 2 : f < 0.8 ? 1 : 0); }
const rank = readiness;
const people = (n) => n === 1 ? '1 person' : `${n} people`;
const some = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Veterancy tiers with their roll modifiers, 100 XP each. */
const VETERANCY = [{ label: 'Green', mod: -1 }, { label: 'Regular', mod: 0 }, { label: 'Veteran', mod: 1 }, { label: 'Elite', mod: 2 }];
const XP_PER_LEVEL = 100;

/** XP → its veterancy tier, and the way to the next one. */
export function veterancy(xp) {
  const total = Math.max(0, Math.trunc(Number(xp) || 0)), index = Math.min(VETERANCY.length - 1, Math.floor(total / XP_PER_LEVEL));
  const into = index === VETERANCY.length - 1 ? XP_PER_LEVEL : total - index * XP_PER_LEVEL;
  return { xp: total, index, ...VETERANCY[index], into, pct: Math.round(into / XP_PER_LEVEL * 100) };
}

/**
 * How good the crew of a ship or installation is as a whole: the average XP of its departments, by how many work in each. Like
 * veterancy(), with `people` and `title` (how it comes about); null when nobody works in a department.
 */
export function crewRating(actor) {
  const n = (v) => Math.max(0, Math.trunc(Number(v) || 0)), list = (Array.isArray(actor?.system?.departments) ? actor.system.departments : []).map(d => ({ label: departmentType(d.type).label, xp: n(d.xp), people: n(d.assignedPrimary) + n(d.assignedOfficers) })).filter(d => d.people);
  const people = list.reduce((t, d) => t + d.people, 0);
  if (!people) return null;
  return { ...veterancy(Math.floor(list.reduce((t, d) => t + d.xp * d.people, 0) / people)), people, title: `The average of its departments, by the people in each: ${list.map(d => `${d.label} ${veterancy(d.xp).label} (${d.people})`).join(', ')}` };
}
/** The ships and installations whose departments give an MTOE unit its XP: all it has, or none. */
export function crewsOf(box) {
  const list = blockType(box).anchored ? (box.units || []).map(u => game.actors.get(u.actorId)) : [];
  return list.length && list.every(a => crewRating(a)) ? list : [];
}
const ownXP = (box) => { const crews = crewsOf(box).map(crewRating), people = crews.reduce((t, c) => t + c.people, 0); return people ? Math.floor(crews.reduce((t, c) => t + c.xp * c.people, 0) / people) : Math.max(0, Number(box.xp) || 0); };

/** A unit's XP; of a ship's or installation's, that of its crew. A command unit's is the average of all the units under it that aren't command units themselves. */
export function unitXP(boxes, box) {
  if (!blockType(box).command) return ownXP(box);
  const under = blockTree(boxes, box.id).filter(b => !blockType(b).command);
  return under.length ? Math.floor(under.reduce((t, b) => t + ownXP(b), 0) / under.length) : 0;
}

/** Crew of a ship: working in its departments and required by them, or just the people aboard. */
export function shipCrew(ship) {
  const depts = ship?.system.departments || [], n = (v) => Math.max(0, Number(v) || 0);
  const departments = depts.map(d => ({ label: departmentType(d.type).label, assigned: n(d.assignedPrimary) + n(d.assignedOfficers), required: n(d.requiredPrimary) + n(d.requiredOfficers) }));
  return {
    departments, assigned: departments.reduce((s, d) => s + d.assigned, 0), required: departments.reduce((s, d) => s + d.required, 0),
    aboard: Object.values(personnelAt(ship)).reduce((s, v) => s + v, 0)
  };
}

/** What a unit's base lacks to hold it: "No space at Dark Star: it lacks …", or ''. */
export function spaceProblem(box) {
  if (boxAnchor(box)) return '';
  const base = game.actors.get(boxBase(box)), lacking = spaceLacking(base, [box]);
  return lacking.length ? `No space at ${base.name}: it ${lackingText(lacking)}` : '';
}

/** A unit's strength in a few words, and what is wrong with it. */
export function blockSummary(company, box) {
  const def = blockType(box), alive = living(box), count = alive.length;
  const linked = (box.units || []).map(u => ({ actor: game.actors.get(u.actorId), status: u.status }));
  const actors = linked.map(l => l.actor).filter(Boolean), warnings = [], parts = [];
  const lost = linked.length - actors.length;
  if (lost) warnings.push(`${some(lost, 'linked actor')} no longer exist${lost === 1 ? 's' : ''}`);
  const destroyed = linked.filter(l => (l.actor && unitDamageStatus(l.actor) || l.status) === 'Destroyed').length;
  if (destroyed) warnings.push(`${destroyed} destroyed`);

  const problem = spaceProblem(box);
  if (problem) warnings.push(problem);

  if (def.command) {
    const under = blockTree(company.system.mtoe || [], box.id).slice(1).filter(b => !blockType(b).command);
    parts.push(under.length ? some(under.length, 'unit') : 'No sub-units yet');
  } else if (def.key === 'naval') {
    const crews = actors.map(a => shipCrew(a));
    const sum = (k) => crews.reduce((s, c) => s + c[k], 0);
    if (!actors.length) parts.push('No ship yet');
    else if (sum('required')) {
      parts.push(`Crew ${sum('assigned')} / ${sum('required')}`);
      if (sum('assigned') < sum('required')) warnings.push('Short of crew');
    } else parts.push(`${sum('aboard')} aboard`);
    if (actors.length > 1) parts.unshift(some(actors.length, 'ship'));
  } else {
    if (count) parts.push(people(count));
    if (actors.length && def.noun) parts.push(some(actors.length, def.noun));
    if (def.key === 'installation') parts.push(actors.length ? `${shipCrew(actors[0]).aboard} there` : 'No installation yet');
    const wounded = alive.filter(p => p.status === 'Wounded').length;
    if (wounded) parts.push(`${wounded} wounded`);
    if (!parts.length) parts.push('Empty');
    if (def.paired && linked.some(l => !alive.some(p => p.vehicleId === l.actor?.id) && !crewState(l.actor)?.linked)) warnings.push('A vehicle has no crew');
  }
  return { people: count, text: parts.join(' · '), warnings };
}

/** A unit's second line: its callsign, else the ship or installation it stands for when that has another name. */
function secondName(box) {
  if (box.callsign) return box.callsign;
  if (!blockType(box).anchored) return '';
  return (box.units || []).map(u => game.actors.get(u.actorId)?.name).filter(n => n && n !== box.name).join(' · ');
}

/**
 * The chart. With one unit at the top, that is the headquarters and the units
 * under it are the columns; otherwise the units at the top are.
 * @param {string|null} selected   id of the unit whose details are open
 * @param {Set<string>} collapsed  ids of units whose sub-units are hidden
 */
export function mtoeChart(company, { selected = null, collapsed = new Set() } = {}) {
  const all = company.system.mtoe || [], ids = new Set(all.map(b => b.id)), placed = new Set();

  const nodes = (parents) => {
    const under = all.filter(b => !placed.has(b.id) && (parents ? parents.some(p => p.id === b.parentId) : !b.parentId || !ids.has(b.parentId)));
    const groups = new Map();
    for (const b of under) {
      placed.add(b.id);
      const key = JSON.stringify([b.name || 'Unit', blockType(b).key]);
      groups.set(key, [...(groups.get(key) ?? []), b]);
    }
    return [...groups.values()].map(list => node(list, parents));
  };

  const node = (list, parents) => {
    const [first] = list, def = blockType(first), n = list.length;
    // The number on a stack is how many each unit above has, when they all have as many.
    const each = parents ? n / parents.length : n;
    const even = Number.isInteger(each) && (!parents || parents.every(p => list.filter(b => b.parentId === p.id).length === each));
    const sums = list.map(b => blockSummary(company, b)), same = sums.every(s => s.text === sums[0].text);
    const worst = list.reduce((a, b) => rank(b) > rank(a) ? b : a);
    const calls = [...new Set(list.map(secondName).filter(Boolean))], warnings = [...new Set(sums.flatMap(s => s.warnings))];
    const hidden = list.some(b => collapsed.has(b.id));
    const inside = new Set(list.flatMap(b => blockTree(all, b.id)).map(b => b.id)).size - n;
    const children = nodes(list);
    const status = UNIT_STATUSES[rank(worst)];
    const vets = [...new Set(list.map(b => veterancy(unitXP(all, b)).index))].sort().map(i => VETERANCY[i].label);
    return {
      id: first.id, ids: list.map(b => b.id), idList: list.map(b => b.id).join(' '),
      name: first.name || 'Unit', type: def.key, total: n,
      stack: n > 1, badge: even ? (each > 1 ? `×${each}` : '') : `×${n} in all`,
      call: calls.length > 4 ? `${calls.slice(0, 3).join(' · ')} +${calls.length - 3}` : calls.join(' · '),
      meta: same ? `${sums[0].text}${n > 1 && sums[0].people ? ' each' : ''}` : people(sums.reduce((s, x) => s + x.people, 0)),
      commander: [...new Set(list.map(b => globalThis.game?.users?.get?.(b.commander)?.name).filter(Boolean))].join(', '),
      veterancy: vets.length > 1 ? `${vets[0]}–${vets.at(-1)}` : vets[0],
      level: status.level, warn: warnings.join('; '),
      title: [def.label, n > 1 ? `${n} units in all` : '', status.key, vets.join('–'), ...warnings].filter(Boolean).join(' · '),
      selected: list.some(b => b.id === selected),
      hasChildren: inside > 0, collapsed: hidden, inside, children: hidden ? [] : children
    };
  };

  let columns = nodes(null);
  const hq = columns.length === 1 && columns[0].total === 1 ? columns[0] : null;
  if (hq) columns = hq.children;
  return { hq, columns };
}

/** The node of the chart a unit is in. */
export function findNode({ hq, columns }, id) {
  const queue = [hq, ...columns].filter(Boolean);
  while (queue.length) {
    const n = queue.shift();
    if (n.ids.includes(id)) return n;
    queue.push(...n.children);
  }
  return null;
}
