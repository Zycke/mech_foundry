import { fuelHeld } from "../helpers/tw-aero.mjs";
import { SUPPORT, supportAt } from "../helpers/support-gear.mjs";
import { startFaults } from "../helpers/tw-faults.mjs";
import { FITS, binsFor, fitted, freeSlots, noFit, placeName, placesFor, refit } from "../helpers/tw-components.mjs";
import { shipArcs } from "../helpers/ship-arcs.mjs";
import { fuelNeed, fuelStores } from "../helpers/locations.mjs";
import { ammoStock } from "../helpers/tw-supplies.mjs";
import { getReady, unitState } from "../helpers/ready.mjs";
import { cargoCapacity, cargoUsed } from "../helpers/cargo.mjs";
import { DAY, HOUR, busyUntil, clockNow, helpersFor, doneText, forecast, laneOf, nextTeam, promised, isoOf, whenText } from "../helpers/tw-clock.mjs";
import { allDone, clockBusy, openCalendar, passTime } from "./calendar.mjs";
import { beginRecording, writeDoc } from "../helpers/gm-relay.mjs";
import { fighting, rearmPlan, rearmUnit, refuelUnit, thirsty, unarmed, unitsHere } from "../helpers/refuel.mjs";
import { order, refuel, setWorkshop, upkeep, withItems } from "../helpers/shared-writes.mjs";
import { AVAILABILITY, PLACES, QUALITY, RANKS, STORES, YARDS, beyond, hopeless, hours, inStock, jobBlock, jobMinutes, jobMods, jobsOf, partsFor, placeState, recordOf, refitMods, refitPlace, refurbish, rushedRolls, teamsFor, timeOf } from "../helpers/tw-workshop.mjs";
import { careMods, casualties, medTeams, patientsAt, recovery, salvageBlock, salvageMinutes, salvaged, salvageMods, salvageOf, unitTech, upkeepDue, upkeepEvery, upkeepMinutes, upkeepMods, wrecked } from "../helpers/tw-upkeep.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";
import { postCard } from "../helpers/tw-falls.mjs";
import { askForm } from "../helpers/form-dialog.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const num = (v) => Number(v) || 0, cents = (v) => Math.round(v * 100) / 100;
/** The pages: [id, name, icon, what it is for], in groups. */
const PAGES = [
  ['', [['overview', 'Overview', 'fa-clipboard-list', 'What everyone here needs before the next battle. Click a cell to see to it, or let the teams get on with all of it.']]],
  ['Units', [['repair', 'Repairs', 'fa-screwdriver-wrench', 'Put battle damage right. Untick what can wait.'], ['upkeep', 'Maintenance', 'fa-oil-can', 'Regular checks keep a unit\'s quality up; skipping them wears it out.'], ['rearm', 'Rearm', 'fa-box-open', 'Fill ammunition bins from the stores.'], ['refuel', 'Refuel', 'fa-gas-pump', 'Fill tanks from the stores. It takes no time.'], ['refit', 'Refit', 'fa-gears', 'Change what a unit carries. Pick what goes in, then what comes out or moves.']]],
  ['Base', [['salvage', 'Salvage', 'fa-recycle', 'Take wrecks apart for the stores.'], ['medical', 'Medical', 'fa-user-doctor', 'The doctors see everyone who is ticked once a day, at midnight.'], ['work', 'Under way', 'fa-hourglass-half', 'What each team is doing, in order. Dice are rolled when something is finished.']]]
];
const TABS = PAGES.flatMap(([, list]) => list);
/** The chance to roll a number or more on 2D6, in percent. */
const chance = (tn) => { let n = 0; for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b >= tn) n++; return Math.round(n / 0.36); };
/** A number to roll, with its chance; what makes it up is in the tooltip. */
const rollChip = (tn, tip = '') => { const c = chance(tn); return `<strong class="roll ${c >= 72 ? 'good' : c >= 41 ? 'fair' : 'poor'}" title="${foundry.utils.escapeHTML(`${c}% on 2D6. ${tip}`)}">${tn}+<small>${c}%</small></strong>`; };
const tipOf = (mods) => mods.map(m => m.key === 'skill' ? `${m.label} ${m.value}` : `${m.label} ${sign(m.value)}`).join(', '), sumOf = (mods) => Math.max(2, mods.reduce((t, m) => t + m.value, 0));
const sign = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v)}`;

/** The location a unit would be repaired at by its user, or null (none, or not theirs). */
export const workshopFor = (actor) => fuelStores(actor).places.find(p => p.isOwner) ?? null;

/** Open the workshop of a ship or installation at one of its pages, with one of its units picked; on Refuel and Rearm with `only` these ticked. */
export function openWorkshop(location, actor = null, tab = actor ? 'repair' : 'overview', only = null) {
  const app = WorkshopApplication.open.get(location.id) ?? new WorkshopApplication({ location });
  if (actor) app.pick(actor);
  app.show(tab);
  if (only) app.only(only);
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
  // `arm` and `base`: null as long as nobody has said otherwise, then what is based here.
  #set = { extra: 0, rush: 0, other: 0, clan: null, quality: '', arm: null, mech: false, base: null, kit: false, help: 0 };
  /** The refit being put together: what comes off, moves, goes in (ids in the stores), and room for ammunition. */
  #plan = { out: new Set(), move: new Map(), add: [], bins: [] };
  #tab = 'overview';
  /** Are the conditions of the work unfolded? */
  #cond = false;
  #wreck = null;
  /** What is not picked on the other tabs: units, parts, patients. */
  #off = new Set();
  #busy = false;

  constructor({ location, ...options } = {}) {
    super({ ...options, id: `mf-workshop-${location.id}` });
    this.#location = location;
    WorkshopApplication.open.set(location.id, this);
  }

  static DEFAULT_OPTIONS = {
    classes: ['mech-foundry', 'mf-workshop'],
    position: { width: 960, height: 720 },
    window: { icon: 'fa-solid fa-screwdriver-wrench', resizable: true },
    actions: {
      // (Not "tab": Foundry keeps that action for itself.)
      showTab: function (_e, el) { this.show(el.dataset.tab); this.render(); },
      supply: function () { return this.#supply(); },
      goTo: function (_e, el) { const a = this.#find(el.dataset.id), page = el.dataset.page; this.show(page); if (page === 'repair') this.pick(a); if (['rearm', 'refuel'].includes(page) && a) this.only([a]); if (page === 'salvage') this.#wreck = a; this.render(); },
      ready: async function (_e, el) {
        if (this.#busy) return;
        this.#busy = true; this.render();
        try { const list = el.dataset.id === 'all' ? this.#here() : [this.#find(el.dataset.id)], n = await getReady(this.#location, list); ui.notifications.info(n ? `Work ordered for ${n} unit${n === 1 ? '' : 's'}: see Under way.` : 'There is nothing that could be ordered now.'); } finally { this.#busy = false; this.render(); }
      },
      choose: function (_e, el) { const a = this.#find(el.dataset.id); return a && (el.dataset.what === 'fuel' ? refuelUnit(a) : rearmUnit(a)); },
      unit: function (_e, el) { this.pick(this.#find(el.dataset.id)); this.render(); },
      wreck: function (_e, el) { this.#wreck = this.#find(el.dataset.id); this.#off.clear(); this.render(); },
      all: function (_e, el) { const on = el.dataset.on === '1'; for (const j of this.#list()) this.#job(j).on = on; this.render(); },
      go: function () { return this.#go(); },
pass: function (_e, el) { return passTime(num(el.dataset.s), () => this.render()); },
      finish: function () { const t = allDone(); return t && passTime(t - clockNow(), () => this.render()); },
      calendar: function () { openCalendar(); },
      cancel: function (_e, el) { return this.#order({ do: 'cancel', ids: el.dataset.id === 'all' ? placeState(this.#location).queue.map(o => o.id) : [el.dataset.id] }); },
      care: function (_e, el) { return setWorkshop(this.#location, { care: { ids: patientsAt(this.#location, this.#here()).map(p => p.id), on: el.dataset.on === '1' } }); },
      drop: function (_e, el) {
        const list = this.#plan[el.dataset.list], i = num(el.dataset.i);
        list.splice(i, 1);
        // Ammunition for a weapon that isn't going in after all goes with it.
        if (el.dataset.list === 'add') this.#plan.bins = this.#plan.bins.filter(b => b.weapon !== `new:${i}`).map(b => /^new:/.test(b.weapon) && num(b.weapon.slice(4)) > i ? { ...b, weapon: `new:${num(b.weapon.slice(4)) - 1}` } : b);
        this.render();
      },
      addBin: function () { const q = (n) => this.element.querySelector(`[name="${n}"]`)?.value ?? '', [weapon, round] = q('bin').split('|'); if (weapon) { this.#plan.bins.push({ weapon, round, loc: q('binloc') }); this.render(); } },
      clear: function () { this.#clear(); this.render(); },
      refit: async function () {
        const u = this.#unit, team = this.#crew(), plan = this.#planned();
        if (!u || this.#busy) return;
        if (await this.#order({ do: 'refit', unit: u.uuid, plan, team: team.id, rank: team.rank, options: { ...this.#options(), kit: this.#set.kit } })) { this.#clear(); this.render(); }
      },
      sheet: function () { this.#unit?.sheet?.render(true); },
      atOnce: function () { return this.#unit?.sheet?.repairAtOnce?.(); },
      rushed: function () { return this.#unit && rollRushed(this.#unit); },
      maintain: function () { return this.#order({ do: 'maintain', units: this.#picked(this.#keepers().filter(x => x.pick).map(x => x.a.uuid)), options: this.#options(null) }); },
      refurbish: async function (_e, el) {
        const a = this.#find(el.dataset.id), own = a === this.#location, team = this.#crew(a), o = { ...this.#options(a), quality: recordOf(a).quality }, r = refurbish(a, team, o), tn = sumOf(r.mods);
        if (r.why) return ui.notifications.warn(r.why);
        const by = [...this.#teams(a)].map(t => `<option value="${t.id}" ${t.id === team.id ? 'selected' : ''}>${foundry.utils.escapeHTML(t.name)}, ${RANKS[t.rank].label}</option>`).join(''), pick = await askForm({
          title: `Refurbish ${a.name}`, label: 'Order it', icon: 'fa-solid fa-gears',
          content: `<div class="tw-attack-dialog"><p>Old parts renewed and put right: quality <b>${recordOf(a).quality} → ${r.to}</b>.</p><p>${hours(r.minutes)} of work, ${tn}+ (${chance(tn)}%). If it fails it takes twice as long and first costs a level.${r.cost ? ` It costs ${r.cost.toLocaleString()} C-bills, a tenth of the unit's price.` : ' Its sheet has no price, so it costs nothing.'}</p>${by && !own ? `<div class="form-group"><label>Technicians</label><select name="team">${by}</select></div>` : ''}</div>`,
          read: (f) => ({ team: f.team?.value ?? team.id })
        });
        if (pick) await this.#order({ do: 'refurbish', unit: a.uuid, team: pick.team, rank: this.#teams(a).find(t => t.id === pick.team)?.rank ?? team.rank, options: o });
      },
      strip: function () { const w = this.#wreck; return w && this.#order({ do: 'strip', wreck: w.uuid, keys: this.#picked(this.#parts(w).filter(x => !x.why).map(x => x.it.key)), team: this.#crew(null).id, rank: this.#crew(null).rank, options: this.#options(w) }); },
      recover: async function () { const n = await recoverWrecks(this.#location); if (n) { this.#wreck = null; this.render(); } },
      wreckSheet: function () { this.#wreck?.sheet?.render(true); },
      dropWreck: async function () { await setWorkshop(this.#location, { wreck: { uuid: this.#wreck?.uuid, on: false } }); this.#wreck = null; this.render(); },
      search: function () { return this.#do({ do: 'search', units: this.#here().filter(a => casualties(a)?.open).map(a => a.uuid) }); },
      none: function (_e, el) { for (const x of this.element.querySelectorAll('[data-off]')) if (el.dataset.on === '1') this.#off.delete(x.dataset.off); else this.#off.add(x.dataset.off); this.render(); }
    }
  };
  static PARTS = { body: { template: 'systems/mech-foundry/templates/apps/workshop.hbs', scrollable: ['.wk-jobs', '.wk-col.on', '.wk-col.in'] } };

  /** @override */
  get title() { return `Workshop: ${this.#location?.name ?? ''}`; }

  /** @override */
  async close(options) { WorkshopApplication.open.delete(this.#location.id); return super.close(options); }

  show(tab) { if (tab !== this.#tab && TABS.some(t => t[0] === tab)) { this.#tab = tab; this.#off.clear(); } }
  /** On Refuel and Rearm, tick only these units. */
  only(actors) { this.#off = new Set([...this.#thirsty().filter(f => !actors.includes(f.a)).map(f => f.id), ...this.#empty().filter(u => !actors.includes(u.a)).flatMap(u => u.needs.map(n => n.id))]); }
  /** The fighters here who could take fuel: [{ id, a, points, tons, kind }]. */
  #thirsty() { return thirsty(this.#location).filter(a => a.isOwner).map(a => ({ id: `fuel|${a.id}`, a, ...fuelNeed(a) })); }
  /** The units here with room in their bins: [{ a, needs: rearmPlan, each with an id }]. */
  #empty() { const taken = promised(this.#location).ammo, stock = ammoStock(this.#location).map(a => ({ ...a, tons: Math.max(0, a.tons - num(taken.get(`${a.group}|${a.id}`))) })); return unarmed(this.#location).filter(a => a.isOwner).map(a => ({ a, needs: rearmPlan(this.#location, a, stock).map(n => { const under = this.#under(a.uuid, `ammo:${n.key}`); return { ...n, id: `${a.id}|${n.key}`, under, line: under ? null : n.line }; }) })); }
  /** Fill up what is ticked. */
  async #supply() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      if (this.#tab === 'refuel') { const list = this.#thirsty().filter(f => !this.#off.has(f.id)).map(f => f.a); if (list.length) await refuel(this.#location, list); }
      else { const list = this.#empty().map(u => ({ uuid: u.a.uuid, lines: u.needs.filter(n => n.line && !this.#off.has(n.id)).map(n => n.line) })).filter(u => u.lines.length); if (list.length) await order(this.#location, { do: 'rearm', units: list }); }
    } finally { this.#busy = false; this.render(); }
  }
  /** Everyone at the place whom this user may work on; a ship itself too. */
  #here() { return [...(this.#location.type === 'naval_ship' ? [this.#location] : []), ...unitsHere(this.#location, { all: true })].filter(a => a.isOwner); }
  #wrecks() { const more = placeState(this.#location).wrecks.map(u => globalThis.fromUuidSync?.(u)).filter(a => a?.isOwner); return [...new Set([...this.#here().filter(a => a.type in STORES && a.type !== 'naval_ship' && wrecked(a)), ...more])]; }
  #find(id) { return [...this.#here(), ...this.#wrecks()].find(a => a.id === id) ?? game.actors.get(id); }
  #picked(ids) { return ids.filter(id => !this.#off.has(id)); }
  #keepers() { return this.#here().filter(a => upkeepMinutes(a) && !wrecked(a)).map(a => { const due = upkeepDue(a, this.#location), under = this.#under(a.uuid, 'upkeep'); return { a, due, under, pick: due <= 0 && !under }; }); }
  /** Help with salvage: as ticked, else what is here. */
  #aids() { const at = supportAt(this.#location); return { arm: this.#set.arm ?? at.arm > 0, base: this.#set.base ?? at.fieldBase > 0 }; }
  #parts(w) { const team = this.#crew(null), record = recordOf(w), o = this.#options(w); return salvageOf(w).map(it => ({ it, why: this.#under(w.uuid, it.key) || (it.auto ? '' : salvageBlock(it, team, record) || hopeless(sumOf(salvageMods(it, w, team, o)))) })); }
  /** Is this ordered already, and when is it done? '' when it isn't. */
  #under(uuid, key) { const o = placeState(this.#location).queue.find(x => x.unit === uuid && x.payload?.key === key); return o ? `Ordered: done ${doneText(forecast(this.#location).get(o.id))}` : ''; }
  /** When orders not given yet would be done: [{ team, left }]. */
  #preview(list) { const more = list.map((x, i) => ({ id: `new${i}`, ...x })), at = forecast(this.#location, more); return list.length ? doneText(Math.max(...more.map(x => at.get(x.id)))) : ''; }
  #order(what) { return this.#do(what, order); }
  async #do(what, how = upkeep) {
    if (this.#busy) return;
    this.#busy = true;
    try { return await how(this.#location, what); } finally { this.#busy = false; this.#off.clear(); this.render(); }
  }

  pick(actor) { if (actor !== this.#unit) { this.#unit = actor ?? null; this.#clear(); this.#jobs.clear(); this.#set.quality = ''; this.#set.clan = null; } }

  #clear() { this.#plan = { out: new Set(), move: new Map(), add: [], bins: [] }; }
  #list() { return this.#unit ? jobsOf(this.#unit) : []; }
  #stock(j) { return this.#unit ? inStock(this.#location, this.#unit, j, promised(this.#location).items) : null; }
  #job(j) {
    if (!this.#jobs.has(j.key)) this.#jobs.set(j.key, { on: true, how: this.#unit && recordOf(this.#unit).diag.get(j.key) === 'replace' || !j.ways.repair ? 'replace' : 'repair', from: this.#stock(j) ? 'item' : 'stock', avail: 'D' });
    const p = this.#jobs.get(j.key);
    if (!j.ways[p.how]) p.how = Object.keys(j.ways)[0];
    return p;
  }
  #teams(u = this.#unit) { return teamsFor(this.#location, u); }
  /** Who works: a team of the place, or somebody else ('' with its experience picked). */
  #crew(u = this.#unit) { const team = this.#lead(u); return team.id ? { ...team, help: helpersFor(this.#location, team, u).slice(0, this.#set.help).length } : team; }
  #lead(u = this.#unit) { const t = this.#teams(u); return t.find(x => x.id === this.#team) ?? (this.#team === 'other' || !t.length ? { id: '', name: 'Others', rank: this.#rank, size: 7, short: 0, left: Infinity, overtime: false, late: false } : t.find(x => x.id === nextTeam(this.#location, u)?.id) ?? t[0]); }
  /** The teams that help the one that is picked: as many as wanted and as there are. */
  #help(u = this.#unit) { return helpersFor(this.#location, this.#crew(u), u).slice(0, this.#set.help); }
  #options(u = this.#unit) {
    const st = placeState(this.#location), help = this.#help(u).map(t => t.id), clan = u ? /clan/i.test(u.system?.techBase ?? '') : true;
    return { spirit: st.spirit, extra: this.#set.extra, rush: this.#set.rush, other: this.#set.other, ...(u && u === this.#location ? { yard: st.yard } : { place: st.place }), quality: this.#set.quality || (u ? recordOf(u).quality : 'D'), clan: this.#set.clan ?? clan, ...this.#aids(), mech: this.#set.mech, ...(help.length ? { help } : {}) };
  }

  /** @override */
  async _prepareContext() {
    const loc = this.#location, state = placeState(loc), tab = this.#tab, gm = game.user.isGM;
    const units = this.#here().filter(a => a.type in STORES).map(a => ({ a, jobs: jobsOf(a), lost: beyond(a), pending: recordOf(a).pending.length })).filter(x => x.jobs.length || x.lost || x.pending || x.a === this.#unit);
    if (this.#unit && !units.some(x => x.a === this.#unit)) units.unshift({ a: this.#unit, jobs: jobsOf(this.#unit), lost: beyond(this.#unit), pending: 0 });
    const wrecks = this.#wrecks();
    if (!wrecks.includes(this.#wreck)) this.#wreck = wrecks[0] ?? null;
    this.#unit ??= units.find(x => x.jobs.length)?.a ?? null;
    const refits = this.#here().filter(a => a.type in FITS && !wrecked(a));
    if (tab === 'refit' && !refits.includes(this.#unit)) this.pick(refits[0] ?? null);
    const u = ['repair', 'refit'].includes(tab) ? this.#unit : null, page = TABS.find(t => t[0] === tab), teams = this.#teams(u), team = this.#crew(u), own = !!u && u === loc;
    const until = busyUntil(loc), pickOf = (list, on) => list.map(([value, label]) => ({ value, label, selected: value === on }));
    const count = (id) => id === 'repair' ? units.filter(x => x.jobs.length).length : id === 'refit' ? state.queue.filter(o => o.kind === 'refit').length : id === 'refuel' ? this.#thirsty().length : id === 'rearm' ? this.#empty().length : id === 'upkeep' ? this.#keepers().filter(x => x.due <= 0).length : id === 'salvage' ? this.#wrecks().length : id === 'work' ? state.queue.length : patientsAt(loc, this.#here()).length + this.#here().filter(a => casualties(a)?.open).length, o = this.#options(tab === 'salvage' ? this.#wreck : u);
    const listed = { repair: 1, refit: 1, salvage: 1, upkeep: 1, medical: 1 }[tab], where = own ? YARDS.find(y => y.key === state.yard) : PLACES.find(x => x.key === state.place);
    return {
      tab, page: { title: page[1], hint: page[3] }, nav: PAGES.map(([label, list]) => ({ label, tabs: list.map(([id, name, icon]) => ({ id, label: name, icon, on: id === tab, n: id === 'overview' ? 0 : count(id) })) })),
      cond: listed ? { open: this.#cond, text: [where && `${!own && state.mobile ? 'Mobile field base' : where.label}${where.mod ? ` (${sign(where.mod)})` : ''}`, tab === 'repair' && u && `quality ${o.quality}`, tab === 'salvage' && [o.arm && 'salvage arm', o.mech && "a 'Mech", o.base && 'mobile field base'].filter(Boolean).map((x, i, l) => i === l.length - 1 ? `${x} (−${(o.arm ? 1 : 0) + (o.mech ? 1 : 0) + (o.base ? 2 : 0)})` : x).join(' and '), o.clan && !['upkeep', 'medical'].includes(tab) && 'Clan technology (+2)', tab === 'refit' && this.#set.kit && 'refit kit (−2)', tab === 'salvage' && this.#set.arm && 'salvage arm (−1)', tab === 'salvage' && this.#set.mech && '\'Mech helps (−1)', tab === 'salvage' && this.#set.base && 'field base (−2)', state.spirit && `${state.spirit > 0 ? 'good spirits' : 'low spirits'} (${sign(-state.spirit)})`, this.#set.other && `other ${sign(this.#set.other)}`].filter(Boolean).join(' · ') } : null,
      is: Object.fromEntries(TABS.map(([id]) => [id, id === tab])), gm, clock: { now: whenText(clockNow(), { time: false, weekday: true }), time: isoOf(clockNow()).time, busy: clockBusy(), any: state.queue.length > 0, steps: [['1 h', HOUR], ['8 h', 8 * HOUR], ['1 day', DAY], ['1 week', 7 * DAY]].map(([label, s]) => ({ label, s })) },
      crews: ['overview', 'medical', 'upkeep', 'refuel', 'rearm', 'work'].includes(tab) ? null : {
        teams: [...teams.map(t => ({ id: t.id, name: `${t.name}: ${RANKS[t.rank].label}${t.size < 7 ? `, ${t.size} of 7` : ''}, ${until.has(t.id) ? `busy until ${doneText(until.get(t.id))}` : 'free'}`, selected: t.id === team.id })), { id: 'other', name: 'Other technicians', selected: !team.id }], other: !team.id, ranks: RANKS.map((r, i) => ({ value: i, label: `${r.label} (${r.tn}+)`, selected: i === this.#rank })),
        helpers: (() => { const n = helpersFor(loc, team, u).length; return n ? [0, 1, 2].slice(0, n + 1).map(k => ({ value: k, label: k ? `${k} more team${k > 1 ? 's' : ''} (−${k})` : 'Nobody', selected: k === (team.help ?? 0) })) : null; })(),
        overtime: team.id ? { id: team.id, on: team.overtime } : null
      },
      rank: !['overview', 'medical', 'refuel', 'rearm', 'work'].includes(tab) && (teams.some(t => t.id.startsWith('free')) || (own && !(loc.system.departments ?? []).length)) ? pickOf(RANKS.map((r, i) => [i, r.label]), state.rank) : null, noTeams: !['medical', 'refuel'].includes(tab) && !teams.length,
      places: own || ['overview', 'refuel', 'rearm', 'work'].includes(tab) ? null : pickOf(PLACES.map(p => [p.key, `${p.label} (${p.mod ? sign(p.mod) : '0'})`]), state.place), yards: own ? pickOf(YARDS.map(p => [p.key, `${p.label} (${p.mod ? sign(p.mod) : '0'}${p.half ? ', half the time' : ''})`]), state.yard) : null,
      otherMod: this.#set.other, clan: this.#options(tab === 'salvage' ? this.#wreck : u).clan,
      ...(tab === 'overview' ? { overview: this.#overviewContext(state, until) } : tab === 'repair' ? this.#repairContext(units, u, team, state) : tab === 'refit' ? { paces: this.#paces(), refit: this.#refitContext(refits, u, team, state) } : tab === 'refuel' ? { supply: this.#refuelContext() } : tab === 'rearm' ? { supply: this.#rearmContext() } : tab === 'upkeep' ? { upkeep: this.#upkeepContext(state) } : tab === 'work' ? { work: this.#workContext(state) } : tab === 'salvage' ? { salvage: this.#salvageContext(state) } : { medical: this.#medicalContext(state) })
    };
  }

  #overviewContext(state, until) {
    const loc = this.#location, cs = loc.system.cargoSupplies ?? {}, taken = promised(loc), queue = state.queue, here = this.#here(), own = here.includes(loc);
    const rank = { battle: 1, work: 0, ordered: 2, ready: 3, lost: 4 }, names = { ready: 'Ready', work: 'Needs work', ordered: 'Under way', battle: 'In battle', lost: 'Lost' }, icons = { ready: 'fa-circle-check', work: 'fa-triangle-exclamation', ordered: 'fa-hourglass-half', battle: 'fa-crosshairs', lost: 'fa-circle-xmark' };
    const hurt = new Map(); for (const p of patientsAt(loc, here)) hurt.set(p.of, (hurt.get(p.of) ?? 0) + 1);
    const units = here.filter(a => a.type in STORES || upkeepMinutes(a)).map(a => ({ a, s: unitState(loc, a) })).sort((x, y) => rank[x.s.state] - rank[y.s.state]).map(({ a, s }) => {
      const n = hurt.get(a.name) ?? 0, c = (page, cell) => ({ page: s.state === 'lost' ? 'salvage' : page, ...cell });
      return { id: s.id, name: s.name, state: names[s.state], icon: icons[s.state], cls: s.state, todo: s.todo && !this.#busy, cells: [c('repair', s.repair), c('rearm', s.ammo), c('refuel', s.fuel), c('upkeep', s.upkeep), c('medical', n ? { text: `${n} hurt`, tone: 'todo' } : { text: s.state === 'lost' ? '' : 'fit', tone: 'ok' })] };
    });
    const teams = [...this.#teams(null), ...(own ? teamsFor(loc, loc) : [])].map(t => { const mine = queue.filter(o => o.team === t.id || o.help?.includes(t.id)); return { name: t.name, rank: RANKS[t.rank].label, size: t.size < 7 ? `${t.size} of 7` : '', now: mine[0] ? `${mine[0].team === t.id ? '' : 'Helps with '}${mine[0].what}: ${mine[0].label}` : '', pct: mine[0]?.minutes ? Math.round((1 - mine[0].left / mine[0].minutes) * 100) : 0, more: mine.length > 1 ? `+${mine.length - 1} more` : '', until: until.has(t.id) ? doneText(until.get(t.id)) : '' }; });
    const part = (g, k, label) => { const have = cents(num(cs[g]?.[k])), gone = num(taken.parts.get(`system.cargoSupplies.${g}.${k}`)); return have || gone ? { label, text: `${cents(have - gone)} t` } : null; }, cap = cargoCapacity(loc), used = cargoUsed(loc);
    const stores = [part('ground', 'sparePartsMech', "'Mech parts"), part('ground', 'sparePartsVehicle', 'Vehicle parts'), part('ground', 'sparePartsAero', 'Fighter parts'), part('ground', 'sparePartsBA', 'Battle armor parts'), part('ship', 'spareParts', 'Ship parts'), part('ship', 'fuel', 'Ship fuel'), part('ground', 'fuel', 'Ground fuel')].filter(Boolean);
    const ammo = cents(ammoStock(loc).reduce((t, a) => t + a.tons, 0)), items = (cs.items ?? []).filter(e => e.type === 'component').reduce((t, e) => t + e.qty, 0);
    const at = supportAt(loc), support = SUPPORT.filter(x => at[x.key]).map(x => ({ label: at[x.key] > 1 ? x.plural : x.label, n: at[x.key], title: `${x.does}. ${[...new Set(at.from[x.key])].join(', ')}` }));
    if (ammo) stores.push({ label: 'Ammunition', text: `${ammo} t` });
    if (items) stores.push({ label: 'Components', text: items });
    const alerts = [here.some(a => casualties(a)?.open) && { text: 'Some of the fallen haven\'t been looked for yet.', page: 'medical', act: 'Look' }, patientsAt(loc, here).some(p => !p.linked) && !medTeams(loc).length && { text: 'There are wounded, but no doctors.', page: 'medical', act: 'See' }, this.#wrecks().length && { text: `${this.#wrecks().length} wreck${this.#wrecks().length === 1 ? '' : 's'} could be taken apart.`, page: 'salvage', act: 'See' }, cap !== Infinity && used > cap + 1e-6 && { text: `The stores are over their ${cap} t.` }].filter(Boolean);
    const n = (k) => units.filter(x => x.cls === k).length, sum = [['work', 'need work'], ['ordered', 'under way'], ['battle', 'in battle'], ['ready', 'ready'], ['lost', 'lost']].map(([k, label]) => ({ cls: k, n: n(k), label })).filter(x => x.n);
    return { units, teams, stores, support, alerts, sum, cargo: `${cents(used)} of ${cap === Infinity ? 'any number of' : cap} t`, any: units.some(x => x.todo), busy: this.#busy };
  }

  #repairContext(units, u, team, state) {
    const loc = this.#location, o = this.#options(), record = u ? recordOf(u) : null, store = u ? partsFor(loc, u.type) : null, held = store ? Math.max(0, store.tons - num(promised(loc).parts.get(store.path))) : 0, list = this.#list(), plan = [];
    let minutes = 0, tons = 0, picked = 0;
    const jobs = list.map(j => {
      const p = this.#job(j), rank = o.rush && team.rank < o.rush ? `${RANKS[team.rank].label} technicians can't rush that much.` : '', mods = jobMods(j, p.how, team, { ...o, rushed: record.rushed }), why = this.#under(u.uuid, j.key) || rank || jobBlock(j, p.how, team, record, state.cycle, list) || (j.auto ? '' : hopeless(sumOf(mods))), time = j.auto ? 0 : jobMinutes(j, p.how, o), w = j.ways[p.how], on = p.on && !why;
      if (on) { picked++; minutes += time; plan.push({ team: team.id, help: o.help, left: time }); if (p.how === 'replace' && p.from === 'stock') tons += j.tons * j.count; }
      const have = j.ways.replace ? this.#stock(j) : null; if (p.from === 'item' && !have) p.from = 'stock';
      const diagnose = j.diagnose && p.how === 'repair' && !record.diag.has(j.key);
      return {
        key: j.key, name: `${j.name}${j.units > 1 ? ` (${j.units} points)` : ''}${j.count > 1 ? ` ×${j.count}` : ''}`, on, why, time: hours(time), roll: j.auto ? '' : rollChip(sumOf(mods), tipOf(mods)),
        ways: ['repair', 'replace', 'jury'].filter(h => j.ways[h]).map(h => ({ value: h, label: { repair: 'Repair', replace: 'Replace', jury: 'Rig it up' }[h], selected: h === p.how })), one: Object.keys(j.ways).length === 1,
        parts: p.how === 'replace' ? { tons: Math.round(j.tons * j.count * 100) / 100, item: p.from === 'item' ? `${have.name}, quality ${have.quality}` : '', froms: [...(have ? [['item', `The one in store${have.qty > 1 ? ` (${have.qty})` : ''}`]] : []), ['stock', 'Spare parts'], ['search', 'Look for one'], ['outside', 'From elsewhere']].map(([value, label]) => ({ value, label, selected: value === p.from })), avail: p.from === 'search' ? AVAILABILITY.map(a => ({ value: a.key, selected: a.key === p.avail })) : null } : null,
        note: [p.how === 'jury' && 'Works for now, but badly, and may give out in a fall. No parts needed', diagnose && 'A 10+ first tells if it can be repaired', w.partial && `Missed by ${w.partial === 1 ? '1' : `1–${w.partial}`}: works, but ${w.effect}`].filter(Boolean).join('. ')
      };
    });
    return {
      units: units.map(({ a, jobs: n, lost, pending }) => ({ id: a.id, name: a.name, on: a === u, text: lost ? 'lost' : n.length ? `${n.length} job${n.length === 1 ? '' : 's'}` : pending ? 'rushed' : 'sound', lost: !!lost })),
      unit: u ? { name: u.name, lost: beyond(u), faults: record.faults.map(f => `${f.label}: ${f.effect}`), busy: fighting(u), pending: record.pending.length } : null, jobs,
      quality: QUALITY.map(q => ({ value: q.key, label: `${q.label} (${q.mod ? sign(q.mod) : '0'})`, selected: q.key === o.quality })),
      paces: this.#paces(), rush: !!o.rush,
      total: { picked, time: hours(minutes), done: this.#preview(plan), tons: cents(tons), held: cents(held), short: tons > held + 1e-6 }, ready: picked > 0 && !fighting(u) && !this.#busy
    };
  }

  #paces() { const pace = this.#set.rush ? `r${this.#set.rush}` : `x${this.#set.extra}`; return [['x0', 'Usual time'], ['x1', 'Twice the time (−1)'], ['x2', 'Three times (−2)'], ['x3', 'Four times (−3)'], ['r1', 'Rushed: half, one grade less'], ['r2', 'Rushed: a quarter, two less'], ['r3', 'Rushed: an eighth, three less']].map(([value, label]) => ({ value, label, selected: value === pace })); }

  /** The plan as an order takes it. */
  #planned() { const p = this.#plan; return { out: [...p.out], move: [...p.move], add: p.add.map(a => ({ ...a })), bins: p.bins.map(b => ({ ...b })) }; }
  #refitContext(units, u, team, state) {
    const loc = this.#location, items = loc.system.cargoSupplies?.items ?? [], taken = promised(loc).items, list = units.map(a => ({ id: a.id, name: a.name, on: a === u, text: this.#under(a.uuid, 'refit') ? 'being refitted' : '' }));
    if (!u) return { units: list };
    const type = u.type, arcs = type === 'naval_ship' ? shipArcs(u.system.shipType) : [], under = this.#under(u.uuid, 'refit'), P = this.#plan, o = { ...this.#options(), kit: this.#set.kit };
    P.add = P.add.filter(a => items.some(e => e.id === a.stock));
    const r = refit(u, withItems(loc, this.#planned()), { kit: o.kit, arcs }), used = new Map(); for (const a of P.add) used.set(a.stock, num(used.get(a.stock)) + 1);
    // Places as they are once what is picked has come off.
    const then = { type, system: r.system, flags: u.flags }, where = (item) => placesFor(then, item, arcs), full = (p, n) => p.free !== null && p.free < n;
    const rows = fitted(u).map(f => {
      const places = f.fixed || f.down || type === 'battle_armor' ? [] : f.kind === 'bin' ? type === 'mech' && f.loc ? Object.keys(u.system.critSlots).map(l => ({ key: l, label: placeName(type, l), free: freeSlots(r.system, l) })) : [] : f.item ? where(f.item) : [], now = P.out.has(f.key) ? 'out' : P.move.get(f.key) ?? '';
      return { key: f.key, name: f.kind === 'bin' ? `Ammunition bin: ${f.name.replace(/ Ammo$/i, '')}` : f.name, place: placeName(type, f.loc, arcs) || (f.kind === 'bin' ? '' : 'Hull'), tons: f.tons === null ? '?' : `${cents(f.tons)} t`, slots: type === 'mech' && f.slots ? f.slots : '', down: f.down, fixed: f.fixed, changed: !!now,
        opts: [{ value: '', label: 'Stays' }, { value: 'out', label: f.down ? 'Take out (scrap)' : 'Take out' }, ...places.filter(p => p.key !== f.loc).map(p => ({ value: p.key, label: `Move to ${p.label}`, off: full(p, f.slots || 0) && now !== p.key }))].map(x => ({ ...x, selected: x.value === now })) };
    });
    const stock = items.filter(e => e.type === 'component' && e.data?.system?.kind !== 'part' && e.data.system.fits?.[FITS[type]]).map(e => {
      const left = e.qty - num(taken.get(e.id)) - num(used.get(e.id)), c = e.data.system, places = where(e.data).flatMap(p => [{ value: p.key, label: `${p.label}${p.free === null ? '' : ` (${p.free} free)`}`, off: full(p, c.slots) && p.key !== 'engine' }, ...(type === 'mech' && c.kind === 'weapon' && ['ct', 'lt', 'rt', 'head'].includes(p.key) ? [{ value: `${p.key}|rear`, label: `${p.label}, facing the rear`, off: full(p, c.slots) }] : [])]), no = places.length ? noFit(type, r.system, { ...e.data, system: { ...c, slots: 0 } }, places[0].value) : 'no place for it';
      return { id: e.id, name: e.name, tons: `${cents(num(c.tons))} t`, slots: type === 'mech' ? c.slots : '', quality: c.quality, left, places, off: left < 1, why: /made for|heat sinks are|has one/.test(no) ? no : '' };
    });
    const guns = [...(r.system.weapons ?? [])], fresh = guns.length - P.add.filter(a => items.find(e => e.id === a.stock)?.data.system.kind === 'weapon').length, bins = [];
    let k = fresh; const newIds = new Map(); P.add.forEach((a, i) => { if (items.find(e => e.id === a.stock)?.data.system.kind === 'weapon') newIds.set(guns[k++]?.id, `new:${i}`); });
    if (type !== 'naval_ship' && type !== 'battle_armor') { const seen = new Set(); for (const w of guns) for (const b of binsFor(w)) if (!seen.has(b.name)) { seen.add(b.name); bins.push({ value: `${newIds.get(w.id) ?? w.id}|${b.key}`, label: `${b.name} (${b.shots})` }); } }
    const mods = r.steps.length ? refitMods(u, r, team, o) : [], tn = sumOf(mods), minutes = timeOf(r.minutes, o), why = under ? `${under}.` : !r.steps.length ? '' : r.problems.length ? r.problems.join(' ') : refitPlace(r, o) || (o.rush && team.rank < o.rush ? `${RANKS[team.rank].label} technicians can't rush that much.` : '') || hopeless(tn);
    return {
      units: list, unit: { name: u.name, busy: fighting(u), slots: type === 'mech', quality: recordOf(u).quality, omni: !!u.system.omni }, rows, stock, bins, binlocs: type === 'mech' ? where({ system: { kind: 'bin' } }).map(p => ({ value: p.key, label: `${p.label}${p.free === null ? '' : ` (${p.free} free)`}`, off: full(p, 1) })) : null,
      add: P.add.map((a, i) => { const e = items.find(x => x.id === a.stock); return { i, name: e.name, place: `${placeName(type, a.loc, arcs) || 'Hull'}${a.rear ? ', rear' : ''}`, tons: `${cents(num(e.data.system.tons))} t` }; }),
      newBins: P.bins.map((b, i) => ({ i, name: bins.find(x => x.value === `${b.weapon}|${b.round}`)?.label ?? 'Ammunition', place: placeName(type, b.loc, arcs) })),
      spare: num(u.flags?.['mech-foundry']?.spareTons), free: cents(r.free), over: r.free < -1e-6, any: r.steps.length > 0, cls: r.class === 'P' ? 'OmniPods' : `Class ${r.class}`, worse: r.worse, why, roll: r.steps.length ? rollChip(tn, tipOf(mods)) : '', time: hours(minutes), done: r.steps.length && !why ? this.#preview([{ team: team.id, help: o.help, left: minutes }]) : '', kit: this.#set.kit, showKit: type !== 'naval_ship' && !r.pods,
      ready: r.steps.length > 0 && !why && !this.#busy && !fighting(u)
    };
  }

  #refuelContext() {
    const loc = this.#location, held = { ship: num(loc.system.cargoSupplies?.ship?.fuel), ground: num(loc.system.cargoSupplies?.ground?.fuel) }, picked = { ship: 0, ground: 0 };
    const list = this.#thirsty(), rows = list.map(f => {
      const on = !this.#off.has(f.id);
      if (on) picked[f.kind] += f.tons;
      return { actor: f.a.id, name: f.a.name, what: 'fuel', lines: [{ id: f.id, on, off: held[f.kind] <= 0, name: `${f.kind === 'ship' ? 'Ship' : 'Ground'} fuel`, have: `${Math.floor(fuelHeld(f.a.system)).toLocaleString()} of ${Math.floor(fuelHeld(f.a.system) + f.points).toLocaleString()}`, need: `${f.points} points`, tons: `${f.tons} t`, held: held[f.kind] > 0 ? `${cents(held[f.kind])} t in store` : 'none in store' }] };
    });
    const kinds = [['ship', 'Ship fuel'], ['ground', 'Ground fuel']], short = kinds.filter(([k]) => picked[k] > held[k] + 1e-6 && held[k] > 0);
    return {
      fuel: true, rows, empty: 'Every tank here is full.', stores: kinds.map(([k, label]) => ({ label, tons: cents(held[k]) })), note: 'Fighters and small craft get 80 points from a ton of ship fuel, larger ships fewer; combustion engines 160 from a ton of ground fuel.',
      n: list.filter(f => !this.#off.has(f.id) && held[f.kind] > 0).length, tons: cents(Math.min(picked.ship, held.ship) + Math.min(picked.ground, held.ground)), what: 'of fuel', short: short.length ? 'not enough for all: the first in the list go first' : '', button: 'Refuel them', ready: list.some(f => !this.#off.has(f.id) && held[f.kind] > 0) && !this.#busy
    };
  }

  #rearmContext() {
    const units = this.#empty(), picked = new Map(), team = nextTeam(this.#location, null), stock = ammoStock(this.#location).filter(a => a.tons > 0);
    let n = 0, tons = 0;
    const rows = units.map(u => ({
      actor: u.a.id, name: u.a.name, what: 'ammo',
      lines: u.needs.map(x => {
        const on = !!x.line && !this.#off.has(x.id);
        if (on) { n++; tons += x.tons; const k = picked.get(x.stock) ?? { held: x.held, tons: 0 }; k.tons += x.tons; picked.set(x.stock, k); }
        return { id: x.id, on, off: !x.line, name: x.name, have: `${x.have} of ${x.full}`, need: `${x.shots} shot${x.shots === 1 ? '' : 's'}`, tons: x.tons === null ? '' : `${x.tons} t`, held: x.under ? x.under : x.tons === null ? 'shots a ton not on its sheet' : x.held > 0 ? `${cents(x.held)} t in store` : 'none in store' };
      })
    }));
    const short = [...picked.values()].some(k => k.tons > k.held + 1e-6);
    return {
      rows, empty: 'Every ammunition bin here is full.', stores: stock.map(a => ({ label: a.name, tons: cents(a.tons) })), note: team ? `The team that is free first does it: ${team.name} (${RANKS[team.rank].label}), ${RANKS[team.rank].rearm} minutes a ton.` : 'It takes no technician\'s time: there are none here.',
      n, tons: cents(tons), what: 'of ammunition', short: short ? 'not enough of a kind for all: the first in the list go first' : '', button: 'Rearm them', ready: n > 0 && !this.#busy
    };
  }

  #upkeepContext(state) {
    const o = this.#options(null), every = upkeepEvery(this.#location);
    let minutes = 0, n = 0;
    const plan = [], rows = this.#keepers().map(({ a, due, under, pick }) => {
      const team = nextTeam(this.#location, a, plan.map((x, i) => ({ id: `new${i}`, ...x }))), mods = upkeepMods(a, team, { ...o, ...(a === this.#location ? { place: '', yard: state.yard } : {}), clan: o.clan && /clan/i.test(a.system.techBase ?? ''), extra: 0 }), on = pick && !this.#off.has(a.uuid), r = recordOf(a);
      if (on) { n++; minutes += upkeepMinutes(a); if (team) plan.push({ team: team.id, left: upkeepMinutes(a) }); }
      return { id: a.id, uuid: a.uuid, better: r.quality !== 'F' && a.type in STORES ? this.#under(a.uuid, 'refurbish') || 'Refurbish…' : '', name: a.name, quality: QUALITY.find(q => q.key === r.quality).label, tech: unitTech(a), due: under || (due > 0 ? `in ${due} day${due === 1 ? '' : 's'}` : r.kept === null || due === 0 ? 'now' : `${-due} day${due === -1 ? '' : 's'} late`), late: due <= 0 && !under, on, off: !pick, time: hours(upkeepMinutes(a)), roll: rollChip(sumOf(mods), tipOf(mods)), alone: !team, faults: r.faults.map(f => `${f.label}: ${f.effect}`).join('. ') };
    });
    return { rows, n, time: hours(minutes), every: every === 7 ? 'week' : 'four weeks', garrison: state.garrison, auto: state.auto, done: this.#preview(plan), ready: n > 0 && !this.#busy };
  }

  #salvageContext(state) {
    const list = this.#wrecks(), team = this.#crew(null), o = this.#options(this.#wreck);
    const w = this.#wreck;
    let minutes = 0, tons = 0, n = 0;
    const plan = [], parts = w ? this.#parts(w).map(({ it, why }) => {
      const on = !why && !this.#off.has(it.key), mods = it.auto ? [] : salvageMods(it, w, team, o), time = salvageMinutes(it, team);
      if (on) { n++; minutes += time; tons += it.tons * it.count; plan.push({ team: team.id, help: o.help, left: time }); }
      return { key: it.key, name: `${it.name}${it.units > 1 ? ` (${it.units} points)` : ''}${it.count > 1 ? ` ×${it.count}` : ''}`, on, why, tons: Math.round(it.tons * it.count * 100) / 100, whole: !!salvaged(w, it), time: hours(time), roll: it.auto ? '' : rollChip(sumOf(mods), tipOf(mods)) };
    }) : [];
    return {
      wrecks: list.map(a => ({ id: a.id, name: a.name, on: a === w, text: state.wrecks.includes(a.uuid) ? 'recovered' : 'lost here' })), wreck: w ? { name: w.name, mine: state.wrecks.includes(w.uuid), uuid: w.uuid } : null, parts, mend: w && !beyond(w) && jobsOf(w).length > 0, gm: game.user.isGM,
      help: [['arm', 'Salvage arm or lift hoist (−1)'], ['mech', 'A \'Mech helps (−1)'], ['base', 'Mobile field base (−2)']].map(([key, label]) => ({ key, label, on: key === 'mech' ? this.#set.mech : this.#aids()[key] })), n, time: hours(minutes), tons: cents(tons), done: this.#preview(plan), ready: n > 0 && !this.#busy
    };
  }

  #medicalContext(state) {
    const here = this.#here(), teams = medTeams(this.#location), best = [...teams].sort((a, b) => b.rank - a.rank)[0], mods = best ? careMods(best, { ...this.#options(null), extra: 0 }) : [], today = Math.floor(clockNow() / DAY);
    const lost = here.map(a => ({ a, c: casualties(a) })).filter(x => x.c && (x.c.open || x.c.wounded || x.c.dead)), rows = patientsAt(this.#location, here).map(p => { const since = state.sick.get(p.id)?.since, care = !p.linked && !state.skip.includes(p.id); return { id: p.id, name: p.name, of: p.of, hits: `${p.hits} hit${p.hits === 1 ? '' : 's'}`, on: care && !!best, off: p.linked || !best, text: p.linked ? 'heals by A Time of War' : `well by ${whenText((today + (since === undefined ? 15 : Math.max(1, since + 15 - state.cycle))) * DAY, { year: false, time: false })}` }; }), n = rows.filter(r => r.on).length, room = teams.length * 25;
    return {
      teams: [...Map.groupBy(teams, t => t.id.startsWith('mash-') ? t.id.replace(/-\d+$/, '') : t.id).values()].map(l => l.length > 1 ? `${l[0].name.replace(/, theater \d+$/, '')}: ${l.length} teams, ${RANKS[l[0].rank].label}, ${25 * l.length} patients a day` : `${l[0].name}: ${RANKS[l[0].rank].label}, 25 patients a day`), rows, roll: best ? rollChip(sumOf(mods), tipOf(mods)) : '', n, many: rows.length > 1 && !!best, over: n > room ? `Only ${room} can be seen each day.` : '',
      lost: lost.map(({ a, c }) => `${a.name}: ${[c.open && (a.type === 'ground_vehicle' ? 'crew down' : `${c.open} down`), c.wounded && `${c.wounded} wounded`, c.dead && `${c.dead} dead`].filter(Boolean).join(', ')}`), open: lost.some(x => x.c.open), medics: state.medics.n, ranks: RANKS.map((r, i) => ({ value: i, label: r.label, selected: i === state.medics.rank }))
    };
  }

  /** What is ordered here, by team. */
  #workContext(state) {
    const at = forecast(this.#location), names = new Map([...teamsFor(this.#location, this.#location), ...this.#teams(null)].map(t => [t.id, `${t.name}, ${RANKS[t.rank].label}`])), lanes = new Map();
    for (const o of state.queue) { const k = laneOf(o); lanes.set(k, [...(lanes.get(k) ?? []), o]); }
    return { any: state.queue.length > 0, n: `${state.queue.length} order${state.queue.length === 1 ? '' : 's'}`, lanes: [...lanes].map(([k, list]) => ({ name: list[0].team ? names.get(k) ?? 'A team that is short of people: another will take over' : `${RANKS[list[0].rank]?.label ?? ''} technicians from elsewhere`, orders: list.map(o => { const unit = fromUuidSync(o.unit), wait = unit && fighting(unit); return { id: o.id, what: o.what, label: `${o.label}${o.help?.length ? ` (with ${o.help.map(k => (names.get(k) ?? '').split(',')[0]).filter(Boolean).join(' and ')})` : ''}`, pct: o.minutes ? Math.round((1 - o.left / o.minutes) * 100) : 0, left: hours(Math.ceil(o.left)), done: wait ? 'waits: in a battle' : doneText(at.get(o.id)), wait }; }) })) };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    this.element.querySelector('.wk-cond')?.addEventListener('toggle', (ev) => { this.#cond = ev.currentTarget.open; });
    for (const el of this.element.querySelectorAll('[data-wk]')) el.addEventListener('change', () => this.#field(el));
    for (const el of this.element.querySelectorAll('[data-care]')) el.addEventListener('change', () => setWorkshop(this.#location, { care: { ids: [el.dataset.care], on: el.checked } }));
    for (const el of this.element.querySelectorAll('[data-off]')) el.addEventListener('change', () => { if (el.checked) this.#off.delete(el.dataset.off); else this.#off.add(el.dataset.off); this.render(); });
  }

  async #field(el) {
    const { wk, key } = el.dataset, v = el.type === 'checkbox' ? el.checked : el.value;
    if (wk === 'fit') { this.#plan.out.delete(key); this.#plan.move.delete(key); if (v === 'out') this.#plan.out.add(key); else if (v) this.#plan.move.set(key, v); return this.render(); }
    if (wk === 'addTo') { if (v !== '-') { const [at, rear] = v.split('|'); this.#plan.add.push({ stock: key, loc: at, rear: !!rear }); } return this.render(); }
    if (wk === 'spare') { await this.#unit?.update({ 'flags.mech-foundry.spareTons': Math.max(0, num(v)) }); return this.render(); }
    if (key) { const p = this.#jobs.get(key); if (p) p[wk] = v; }
    else if (wk === 'team') this.#team = v;
    else if (wk === 'as') this.#rank = num(v);
    else if (['place', 'yard', 'garrison', 'auto'].includes(wk)) { await setWorkshop(this.#location, { [wk]: v }); }
    else if (wk === 'overtime') { await setWorkshop(this.#location, { overtime: { team: el.dataset.team, on: v } }); }
    else if (wk === 'medics' || wk === 'medrank') { const m = placeState(this.#location).medics; await setWorkshop(this.#location, { medics: { ...m, [wk === 'medics' ? 'n' : 'rank']: num(v) } }); }
    else if (wk === 'pace') Object.assign(this.#set, { extra: v[0] === 'x' ? num(v[1]) : 0, rush: v[0] === 'r' ? num(v[1]) : 0 });
    else if (wk === 'rank') { await setWorkshop(this.#location, { rank: num(v) }); }
    else this.#set[wk] = ['other', 'help'].includes(wk) ? num(v) : v;
    this.render();
  }

  async #go() {
    const u = this.#unit, team = this.#crew(), list = this.#list().map(j => ({ j, p: this.#job(j) })).filter(x => x.p.on).map(({ j, p }) => { const have = p.how === 'replace' && p.from === 'item' ? this.#stock(j) : null; return { key: j.key, how: p.how, from: have ? 'item' : p.from === 'item' ? 'stock' : p.from, avail: p.avail, ...(have ? { item: have.id, worn: have.quality === 'A' } : {}) }; });
    if (!u || !list.length || this.#busy) return;
    this.#busy = true;
    try { await order(this.#location, { do: 'work', unit: u.uuid, list, team: team.id, rank: team.rank, options: this.#options() }); } finally { this.#busy = false; this.#jobs.clear(); this.render(); }
  }
}

const SIDES = { [-1]: 'Enemy', 0: 'Neutral', 1: 'Friendly', [-2]: 'Hidden' };
/**
 * What lies on the battlefield: destroyed units on the scene being viewed, of the battle, and in the Actors list that are
 * nobody's here. [{ uuid, actor, token (its document, or null), side, time, parts (tons that still work) }]
 */
export function battlefield(location) {
  const here = new Set([...unitsHere(location, { all: true }), ...placeState(location).wrecks.map(u => fromUuidSync(u))]), out = new Map();
  const add = (actor, token) => {
    if (!actor || !(actor.type in STORES) || actor.type === 'naval_ship' || here.has(actor) || out.has(actor.uuid) || token?.flags?.['mech-foundry']?.recovered || !(wrecked(actor) || unitDestroyed(actor))) return;
    const parts = salvageOf(actor);
    if (parts.length) out.set(actor.uuid, { uuid: actor.uuid, actor, token, side: token ? SIDES[token.disposition] ?? '' : 'Not on this map', time: recovery(actor), parts: Math.round(parts.reduce((t, x) => t + x.tons * x.count, 0) * 10) / 10 });
  };
  for (const t of [...(canvas.scene?.tokens ?? []), ...[...(game.combat?.combatants ?? [])].map(c => c.token)]) if (t) add(t.actor, t);
  for (const a of game.actors) add(a, null);
  return [...out.values()].sort((a, b) => !a.token - !b.token || (a.token?.disposition ?? 0) - (b.token?.disposition ?? 0));
}

/** The GM picks which wrecks a base gets. One that is only a token on the map gets an actor of its own, so that it outlasts the map. */
export async function recoverWrecks(location) {
  const list = battlefield(location), esc = (t) => foundry.utils.escapeHTML(String(t));
  if (!list.length) return void ui.notifications.info("There are no destroyed units on this map or in the Actors list.");
  const pick = await askForm({
    title: 'Recover wrecks from the battlefield', label: 'Recover', icon: 'fa-solid fa-truck-pickup',
    content: `<div class="mf-recover"><p>For the side that holds the field. They go to ${esc(location.name)}, to be taken apart there.</p>
      <div class="head"><span></span><span>Unit</span><span>Side</span><span>Still works</span><span>To recover</span></div>
      ${list.map((x, i) => `<label class="row"><input type="checkbox" name="w_${i}" ${x.token && x.token.disposition !== 1 ? 'checked' : ''} /><span><b>${esc(x.token?.name ?? x.actor.name)}</b><small>${esc(beyond(x.actor) ? `Lost: ${beyond(x.actor)}` : wrecked(x.actor) ? 'Destroyed, can be repaired' : 'Its crew is dead, the machine isn\'t lost')}</small></span><span>${esc(x.side)}</span><span>${x.parts} t</span><span>${hours(x.time)}</span></label>`).join('')}
      <p class="hint">Each takes a 'Mech, or a vehicle with room for it, that wasn't in the battle; two together take one as heavy as both. All of it by the end of the day.</p></div>`,
    read: (f) => ({ on: list.filter((_x, i) => f[`w_${i}`].checked) })
  });
  if (!pick?.on.length) return 0;
  let n = 0;
  for (const { actor, token } of pick.on) {
    let uuid = actor.uuid;
    if (actor.isToken) {
      const data = actor.toObject();
      for (const k of ['_id', 'folder', 'sort']) delete data[k];
      const own = await Actor.implementation.create({ ...data, name: `${token.name} (wreck)`, ownership: foundry.utils.deepClone(location.ownership ?? {}) });
      uuid = own.uuid;
    } else if (location.ownership) await actor.update({ ownership: { ...actor.ownership, ...location.ownership } });
    if (await setWorkshop(location, { wreck: { uuid, on: true } }) !== true) { if (uuid !== actor.uuid) await fromUuidSync(uuid)?.delete(); continue; }
    if (token) await token.update({ 'flags.mech-foundry.recovered': true });
    n++;
  }
  return n;
}

/** Roll for a unit's rushed repairs: as its next battle begins, or by hand. */
export async function rollRushed(actor) {
  const rolls = [], r = await rushedRolls(actor, rolls);
  if (!r) return;
  beginRecording();
  await writeDoc(actor, r.data);
  await postCard(actor, 'Rushed Repairs', { results: r.results, notes: r.notes.length ? r.notes : ['It all holds.'], icon: 'fa-screwdriver-wrench' }, rolls);
}

/** Keep open workshops up to date. */
export function registerWorkshop() {
  let timer = 0;
  Hooks.on('combatStart', async (combat) => { if (!game.user.isGM) return; for (const a of new Set([...(combat.combatants ?? [])].map(c => c.actor).filter(Boolean))) { if (recordOf(a).pending.length) await rollRushed(a); await startFaults(a); } });
  for (const h of ['updateActor', 'updateWorldTime']) Hooks.on(h, () => { if (!WorkshopApplication.open.size) return; clearTimeout(timer); timer = setTimeout(() => { for (const app of WorkshopApplication.open.values()) app.render(); }, 100); });
}
