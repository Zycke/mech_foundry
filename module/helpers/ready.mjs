/**
 * A base at a glance: what each unit there lacks before it can fight again, and ordering all of it in one go
 * with the usual choices (repair before replacing, parts from the stores, whichever team is free first).
 */
import { fuelNeed } from "./locations.mjs";
import { fighting, rearmPlan } from "./refuel.mjs";
import { order, refuel } from "./shared-writes.mjs";
import { nextTeam, promised } from "./tw-clock.mjs";
import { ARMED, ammoNeeds, ammoStock } from "./tw-supplies.mjs";
import { fuelHeld, isAero, tracksFuel } from "./tw-aero.mjs";
import { STORES, beyond, hopeless, inStock, jobBlock, jobMinutes, jobNumber, jobsOf, placeState, recordOf } from "./tw-workshop.mjs";
import { upkeepDue, upkeepMinutes, wrecked } from "./tw-upkeep.mjs";

const num = (v) => Number(v) || 0;
/** How work is done when nobody says otherwise. */
export const usual = (location, actor) => { const st = placeState(location); return { spirit: st.spirit, extra: 0, rush: 0, other: 0, ...(actor === location ? { yard: st.yard } : { place: st.place }), quality: recordOf(actor).quality, clan: /clan/i.test(actor.system?.techBase ?? '') }; };

/** What a unit needs that can be done here now: { jobs (as an order takes them), minutes, team, blocked: [why] }. `taken`: components promised already. */
export function repairPlan(location, actor, taken = promised(location).items) {
  if (!(actor.type in STORES) || beyond(actor)) return { jobs: [], minutes: 0, team: null, blocked: [] };
  const state = placeState(location), record = recordOf(actor), jobs = jobsOf(actor), o = usual(location, actor), team = nextTeam(location, actor), out = [], blocked = [];
  let minutes = 0;
  for (const j of jobs) {
    if (state.queue.some(q => q.unit === actor.uuid && q.payload?.key === j.key)) continue;
    const how = !j.ways.repair || (record.diag.get(j.key) === 'replace' && j.ways.replace) ? 'replace' : 'repair', have = how === 'replace' ? inStock(location, actor, j, taken) : null;
    const why = team ? jobBlock(j, how, team, record, state.cycle, jobs) || (j.auto ? '' : hopeless(jobNumber(j, how, team, { ...o, rushed: record.rushed }))) : 'There are no technicians here.';
    if (why) { blocked.push(`${j.name}: ${why}`); continue; }
    minutes += j.auto ? 0 : jobMinutes(j, how, o);
    out.push({ key: j.key, how, from: have ? 'item' : 'stock', avail: 'D', ...(have ? { item: have.id, worn: have.quality === 'A' } : {}) });
  }
  return { jobs: out, minutes, team, blocked, all: jobs.length, ordered: jobs.length - out.length - blocked.length };
}
const supplies = (location) => { const taken = promised(location).ammo; return ammoStock(location).map(a => ({ ...a, tons: Math.max(0, a.tons - num(taken.get(`${a.group}|${a.id}`))) })); };
/** The rounds a unit lacks: { lines (from the stores), short: how many kinds there are none of, ordered, all }. */
export function ammoPlan(location, actor, stock = supplies(location)) {
  if (!ARMED.has(actor.type) || !ammoNeeds(actor).length) return { lines: [], short: 0, ordered: 0, all: 0 };
  const queue = placeState(location).queue, needs = rearmPlan(location, actor, stock), under = needs.filter(n => queue.some(q => q.unit === actor.uuid && q.payload?.key === `ammo:${n.key}`)), open = needs.filter(n => !under.includes(n)), lines = open.map(n => n.line).filter(Boolean);
  return { lines, short: open.length - lines.length, ordered: under.length, all: needs.length };
}

/**
 * A unit's row: { id, name, state: 'ready' | 'work' | 'ordered' | 'battle' | 'lost', repair, ammo, fuel, upkeep: each { text, tone ('ok', 'todo', 'bad', 'busy', ''), title }, todo (is there anything to order) }.
 */
export function unitState(location, actor, stock) {
  const cell = (text, tone = '', title = '') => ({ text, tone, title }), lost = wrecked(actor) || !!beyond(actor), battle = fighting(actor);
  if (lost) return { id: actor.id, name: actor.name, state: 'lost', repair: cell('lost', 'bad', beyond(actor) ? `Lost: ${beyond(actor)}` : ''), ammo: cell(''), fuel: cell(''), upkeep: cell(''), todo: false };
  const r = repairPlan(location, actor), a = ammoPlan(location, actor, stock), aero = ((isAero(actor) && actor !== location) || actor.type === 'naval_ship') && tracksFuel(actor.system), f = aero ? fuelNeed(actor) : { points: 0 }, fits = actor.type in STORES;
  const pending = fits ? recordOf(actor).pending.length : 0, minutes = upkeepMinutes(actor), due = minutes ? upkeepDue(actor, location) : null, kept = placeState(location).queue.some(q => q.unit === actor.uuid && q.kind === 'maintain');
  const jobs = (n) => `${n} job${n === 1 ? '' : 's'}`;
  const repair = !fits ? cell('') : r.jobs.length ? cell(jobs(r.jobs.length), 'todo', r.blocked.join('\n')) : r.blocked.length ? cell(`${r.blocked.length} blocked`, 'bad', r.blocked.join('\n')) : r.ordered ? cell('under way', 'busy') : pending ? cell('rushed', 'todo', 'To be rolled when its next battle begins') : cell('sound', 'ok');
  const ammo = !ARMED.has(actor.type) ? cell('') : !a.all ? cell('full', 'ok') : a.lines.length ? cell('low', 'todo', a.short ? 'Not everything is in store' : '') : a.ordered && !a.short ? cell('under way', 'busy') : a.ordered ? cell('part missing', 'bad', 'The rest is being loaded, but some of what it fires isn\'t in the stores') : cell('none in store', 'bad', 'What it fires isn\'t in the stores');
  const held = num(location.system.cargoSupplies?.[f.kind]?.fuel), pct = aero ? Math.floor(fuelHeld(actor.system) / Math.max(1, fuelHeld(actor.system) + f.points) * 100) : 0;
  const fuel = !aero ? cell('') : !f.points ? cell('full', 'ok') : cell(`${pct}%`, held > 0 ? 'todo' : 'bad', held > 0 ? '' : `No ${f.kind} fuel in store`);
  const upkeep = due === null ? cell('') : kept ? cell('under way', 'busy') : due <= 0 ? cell(due < 0 ? `${-due} d late` : 'due', 'todo') : cell(`in ${due} d`, 'ok');
  const todo = !battle && (r.jobs.length > 0 || a.lines.length > 0 || (aero && f.points > 0 && held > 0) || (due !== null && due <= 0 && !kept)), cells = [repair, ammo, fuel, upkeep];
  return { id: actor.id, name: actor.name, state: battle ? 'battle' : todo || cells.some(c => c.tone === 'bad') ? 'work' : cells.some(c => c.tone === 'busy') ? 'ordered' : 'ready', repair, ammo, fuel, upkeep, todo };
}

/** Order what these units need: repairs, ammunition, fuel and maintenance that is due. Returns how many units got something. */
export async function getReady(location, actors) {
  let n = 0;
  for (const actor of actors) {
    if (!actor.isOwner || fighting(actor) || wrecked(actor) || beyond(actor)) continue;
    let any = false;
    const r = repairPlan(location, actor);
    if (r.jobs.length) any = !!await order(location, { do: 'work', unit: actor.uuid, list: r.jobs, team: r.team.id, rank: r.team.rank, options: usual(location, actor), quiet: true }) || any;
    const a = ammoPlan(location, actor);
    if (a.lines.length) any = !!await order(location, { do: 'rearm', units: [{ uuid: actor.uuid, lines: a.lines }], quiet: true }) || any;
    if (((actor !== location && isAero(actor)) || actor.type === 'naval_ship') && tracksFuel(actor.system)) { const f = fuelNeed(actor); if (f.points && num(location.system.cargoSupplies?.[f.kind]?.fuel) > 0) any = !!await refuel(location, [actor]) || any; }
    if (upkeepMinutes(actor) && upkeepDue(actor, location) <= 0 && !placeState(location).queue.some(q => q.unit === actor.uuid && q.kind === 'maintain')) any = !!await order(location, { do: 'maintain', units: [actor.uuid], options: usual(location, actor), quiet: true }) || any;
    if (any) n++;
  }
  return n;
}
