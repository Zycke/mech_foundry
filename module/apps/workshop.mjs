import { fuelStores } from "../helpers/locations.mjs";
import { fighting, unitsHere } from "../helpers/refuel.mjs";
import { nextCycle, setWorkshop, work } from "../helpers/shared-writes.mjs";
import { AVAILABILITY, CYCLE, PLACES, QUALITY, RANKS, STORES, beyond, hours, jobBlock, jobMinutes, jobMods, jobsOf, placeState, recordOf, teamsAt } from "../helpers/tw-workshop.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const num = (v) => Number(v) || 0;
const sign = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v)}`;

/** The location a unit would be repaired at by its user, or null (none, or not theirs). */
export const workshopFor = (actor) => fuelStores(actor).places.find(p => p.isOwner) ?? null;

/** Open the workshop of a ship or installation, with one of its units picked. */
export function openWorkshop(location, actor = null) {
  const app = WorkshopApplication.open.get(location.id) ?? new WorkshopApplication({ location });
  if (actor) app.pick(actor);
  app.render({ force: true });
  return app;
}

/** Repairs at a location (helpers/tw-workshop.mjs): its damaged units, their jobs, who does them, with what parts. */
export class WorkshopApplication extends HandlebarsApplicationMixin(ApplicationV2) {
  static open = new Map();
  #location;
  #unit = null;
  #team = '';
  #rank = 1;
  /** What is picked: job key → { on, how, from, avail }. */
  #jobs = new Map();
  #set = { extra: 0, other: 0, clan: null, quality: '' };
  #busy = false;

  constructor({ location, ...options } = {}) {
    super({ ...options, id: `mf-workshop-${location.id}` });
    this.#location = location;
    WorkshopApplication.open.set(location.id, this);
  }

  static DEFAULT_OPTIONS = {
    classes: ['mech-foundry', 'mf-workshop'],
    position: { width: 820, height: 680 },
    window: { icon: 'fa-solid fa-screwdriver-wrench', resizable: true },
    actions: {
      unit: function (_e, el) { this.pick(game.actors.get(el.dataset.id)); this.render(); },
      all: function (_e, el) { const on = el.dataset.on === '1'; for (const j of this.#list()) this.#job(j).on = on; this.render(); },
      go: function () { return this.#go(); },
      next: function () { return this.#next(); },
      sheet: function () { this.#unit?.sheet?.render(true); },
      atOnce: function () { return this.#unit?.sheet?.repairAtOnce?.(); }
    }
  };
  static PARTS = { body: { template: 'systems/mech-foundry/templates/apps/workshop.hbs', scrollable: ['.wk-units', '.wk-jobs'] } };

  /** @override */
  get title() { return `Workshop: ${this.#location?.name ?? ''}`; }

  /** @override */
  async close(options) { WorkshopApplication.open.delete(this.#location.id); return super.close(options); }

  pick(actor) { if (actor !== this.#unit) { this.#unit = actor ?? null; this.#jobs.clear(); this.#set.quality = ''; this.#set.clan = null; } }

  #list() { return this.#unit ? jobsOf(this.#unit) : []; }
  #job(j) {
    if (!this.#jobs.has(j.key)) this.#jobs.set(j.key, { on: true, how: this.#unit && recordOf(this.#unit).diag.get(j.key) === 'replace' || !j.ways.repair ? 'replace' : 'repair', from: 'stock', avail: 'D' });
    const p = this.#jobs.get(j.key);
    if (!j.ways[p.how]) p.how = Object.keys(j.ways)[0];
    return p;
  }
  #teams() { return teamsAt(this.#location); }
  /** Who works: a team of the place, or somebody else ('' with its experience picked). */
  #crew() { const t = this.#teams(); return t.find(x => x.id === this.#team) ?? (this.#team === 'other' || !t.length ? { id: '', name: 'Others', rank: this.#rank, size: 7, short: 0, left: Infinity } : t.find(x => x.left > 0) ?? t[0]); }
  #options() {
    const u = this.#unit;
    return { extra: this.#set.extra, other: this.#set.other, place: placeState(this.#location).place, quality: this.#set.quality || (u ? recordOf(u).quality : 'D'), clan: this.#set.clan ?? /clan/i.test(u?.system?.techBase ?? '') };
  }

  /** @override */
  async _prepareContext() {
    const loc = this.#location, state = placeState(loc), units = unitsHere(loc, { all: true }).filter(a => a.isOwner && a.type in STORES).map(a => ({ a, jobs: jobsOf(a), lost: beyond(a) })).filter(x => x.jobs.length || x.lost || x.a === this.#unit);
    if (this.#unit && !units.some(x => x.a === this.#unit)) units.unshift({ a: this.#unit, jobs: jobsOf(this.#unit), lost: beyond(this.#unit) });
    this.#unit ??= units.find(x => x.jobs.length)?.a ?? null;
    const u = this.#unit, teams = this.#teams(), team = this.#crew(), o = this.#options(), record = u ? recordOf(u) : null, held = num(loc.system.cargoSupplies?.ground?.[STORES[u?.type]]), list = this.#list();
    let minutes = 0, tons = 0, picked = 0;
    const jobs = list.map(j => {
      const p = this.#job(j), why = jobBlock(j, p.how, team, record, state.cycle, list), mods = jobMods(j, p.how, team, o), tn = mods.reduce((t, m) => t + m.value, 0), time = jobMinutes(j, p.how, o.extra), w = j.ways[p.how], on = p.on && !why;
      if (on) { picked++; minutes += time; if (p.how === 'replace' && p.from === 'stock') tons += j.tons * j.count; }
      const diagnose = j.diagnose && p.how === 'repair' && !record.diag.has(j.key);
      return {
        key: j.key, name: `${j.name}${j.units > 1 ? ` (${j.units} points)` : ''}${j.count > 1 ? ` ×${j.count}` : ''}`, on, why, time: hours(time), tn: j.auto ? 'no roll' : `${Math.max(2, tn)}+`, tip: j.auto ? '' : mods.map(m => m.key === 'skill' ? `${m.label} ${m.value}` : `${m.label} ${sign(m.value)}`).join(', '),
        ways: ['repair', 'replace'].filter(h => j.ways[h]).map(h => ({ value: h, label: h === 'repair' ? 'Repair' : 'Replace', selected: h === p.how })), one: Object.keys(j.ways).length === 1,
        parts: p.how === 'replace' ? { tons: Math.round(j.tons * j.count * 100) / 100, froms: [['stock', 'Spare parts in store'], ['search', 'Look for one'], ['outside', 'From elsewhere']].map(([value, label]) => ({ value, label, selected: value === p.from })), avail: p.from === 'search' ? AVAILABILITY.map(a => ({ value: a.key, selected: a.key === p.avail })) : null } : null,
        note: [diagnose && 'A 10+ first tells if it can be repaired', w.partial && `Missed by ${w.partial === 1 ? '1' : `1–${w.partial}`}: works, but ${w.effect}`].filter(Boolean).join('. ')
      };
    });
    const gm = game.user.isGM, busy = u ? fighting(u) : false;
    return {
      units: units.map(({ a, jobs: n, lost }) => ({ id: a.id, name: a.name, on: a === u, text: lost ? 'lost' : n.length ? `${n.length} job${n.length === 1 ? '' : 's'}` : 'sound', lost: !!lost })),
      unit: u ? { name: u.name, lost: beyond(u), faults: record.faults.map(f => `${f.label}: ${f.effect}`), busy } : null, jobs, gm,
      teams: [...teams.map(t => ({ id: t.id, name: `${t.name}: ${RANKS[t.rank].label}${t.size < 7 ? `, ${t.size} of 7` : ''}, ${t.left > 0 ? `${hours(t.left)} left` : 'done for today'}`, selected: t.id === team.id })), { id: 'other', name: 'Other technicians', selected: !team.id }], other: !team.id, ranks: RANKS.map((r, i) => ({ value: i, label: `${r.label} (${r.tn}+)`, selected: i === this.#rank })),
      rank: teams.some(t => t.id.startsWith('free')) ? RANKS.map((r, i) => ({ value: i, label: r.label, selected: i === state.rank })) : null, noTeams: !teams.length,
      places: PLACES.map(p => ({ value: p.key, label: `${p.label} (${p.mod ? sign(p.mod) : '0'})`, selected: p.key === state.place })), quality: QUALITY.map(q => ({ value: q.key, label: `${q.label} (${q.mod ? sign(q.mod) : '0'})`, selected: q.key === o.quality })),
      extras: ['Usual time', 'Twice the time (−1)', 'Three times (−2)', 'Four times (−3)'].map((label, value) => ({ value, label, selected: value === o.extra })), otherMod: o.other, clan: o.clan, cycle: state.cycle,
      total: { picked, time: hours(minutes), long: Number.isFinite(team.left) && minutes > team.left ? `${1 + Math.ceil((minutes - team.left) / CYCLE)} days` : '', tons: Math.round(tons * 100) / 100, held, short: tons > held + 1e-6 }, ready: picked > 0 && !busy && !this.#busy && team.left > 0
    };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    for (const el of this.element.querySelectorAll('[data-wk]')) el.addEventListener('change', () => this.#field(el));
  }

  async #field(el) {
    const { wk, key } = el.dataset, v = el.type === 'checkbox' ? el.checked : el.value;
    if (key) { const p = this.#jobs.get(key); if (p) p[wk] = v; }
    else if (wk === 'team') this.#team = v;
    else if (wk === 'as') this.#rank = num(v);
    else if (wk === 'place') { await setWorkshop(this.#location, { place: v }); }
    else if (wk === 'rank') { await setWorkshop(this.#location, { rank: num(v) }); }
    else this.#set[wk] = ['extra', 'other'].includes(wk) ? num(v) : v;
    this.render();
  }

  async #go() {
    const u = this.#unit, team = this.#crew(), list = this.#list().map(j => ({ j, p: this.#job(j) })).filter(x => x.p.on).map(({ j, p }) => ({ key: j.key, how: p.how, from: p.from, avail: p.avail }));
    if (!u || !list.length || this.#busy) return;
    this.#busy = true;
    try { await work(this.#location, u, { list, team: team.id, rank: team.rank, options: this.#options() }); } finally { this.#busy = false; this.#jobs.clear(); this.render(); }
  }
  async #next() {
    if (await foundry.applications.api.DialogV2.confirm({ window: { title: 'The next day' }, content: '<p>Start the next repair cycle here? Every technical team has 8 hours again, less what a long job still takes.</p>', rejectClose: false })) { await nextCycle(this.#location); this.render(); }
  }
}

/** Keep open workshops up to date. */
export function registerWorkshop() {
  let timer = 0;
  Hooks.on('updateActor', () => { if (!WorkshopApplication.open.size) return; clearTimeout(timer); timer = setTimeout(() => { for (const app of WorkshopApplication.open.values()) app.render(); }, 100); });
}
