/**
 * The MTOE as a chart: the company's units (`system.mtoe`, a flat list where
 * `parentId` says who a unit reports to) as a tree of boxes. Units of the same
 * name and type under the same parent are one box, a stack; what is under a
 * stack is the units of all of its members, stacked again.
 */
import { unitDamageStatus } from "./cargo.mjs";
import { blockTree, blockType, departmentType, personnelAt } from "./locations.mjs";

/** Unit readiness, worst last. `level` colors the dot. */
export const UNIT_STATUSES = [
  { key: 'Combat Ready', level: 'ok' }, { key: 'Lowered Readiness', level: 'warn' }, { key: 'Combat Ineffective', level: 'bad' }
];
const rank = (box) => Math.max(0, UNIT_STATUSES.findIndex(s => s.key === box.status));
const people = (n) => n === 1 ? '1 person' : `${n} people`;
const some = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Crew of a ship in a company: assigned to its departments and required by them, or just the people aboard. */
export function shipCrew(company, ship) {
  const depts = ship?.system.departments || [];
  const posts = (company.system.locations || []).find(l => l.actorId === ship?.id)?.deptAssignments || {};
  const n = (v) => Math.max(0, Number(v) || 0);
  return {
    departments: depts.map(d => ({ label: departmentType(d.type).label, assigned: n(posts[d.id]?.primary) + n(posts[d.id]?.officers), required: n(d.requiredPrimary) + n(d.requiredOfficers) })),
    assigned: depts.reduce((s, d) => s + n(posts[d.id]?.primary) + n(posts[d.id]?.officers), 0),
    required: depts.reduce((s, d) => s + n(d.requiredPrimary) + n(d.requiredOfficers), 0),
    aboard: Object.values(personnelAt(ship)).reduce((s, v) => s + v, 0)
  };
}

/** A unit's strength in a few words, and what is wrong with it. */
export function blockSummary(company, box) {
  const def = blockType(box), count = (box.personnel || []).length;
  const linked = (box.units || []).map(u => ({ actor: game.actors.get(u.actorId), status: u.status }));
  const actors = linked.map(l => l.actor).filter(Boolean), warnings = [], parts = [];
  const lost = linked.length - actors.length;
  if (lost) warnings.push(`${some(lost, 'linked actor')} no longer exist${lost === 1 ? 's' : ''}`);
  const destroyed = linked.filter(l => (l.actor && unitDamageStatus(l.actor) || l.status) === 'Destroyed').length;
  if (destroyed) warnings.push(`${destroyed} destroyed`);

  if (def.key === 'naval') {
    const crews = actors.map(a => shipCrew(company, a));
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
    if (!parts.length) parts.push(def.key === 'installation' && !actors.length ? 'No installation yet' : 'Empty');
    if (def.paired && count !== linked.length) warnings.push(count > linked.length ? 'More crew than vehicles' : 'More vehicles than crew');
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
    return {
      id: first.id, ids: list.map(b => b.id), idList: list.map(b => b.id).join(' '),
      name: first.name || 'Unit', type: def.key, total: n,
      stack: n > 1, badge: even ? (each > 1 ? `×${each}` : '') : `×${n} in all`,
      call: calls.length > 4 ? `${calls.slice(0, 3).join(' · ')} +${calls.length - 3}` : calls.join(' · '),
      meta: same ? `${sums[0].text}${n > 1 && sums[0].people ? ' each' : ''}` : people(sums.reduce((s, x) => s + x.people, 0)),
      level: status.level, warn: warnings.join('; '),
      title: [def.label, n > 1 ? `${n} units in all` : '', status.key, ...warnings].filter(Boolean).join(' · '),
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
