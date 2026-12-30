import { fuelNeed, fuelStores } from "../helpers/locations.mjs";
import { ammoStock } from "../helpers/tw-supplies.mjs";
import { beginRecording, writeDoc } from "../helpers/gm-relay.mjs";
import { fighting, rearmPlan, rearmUnit, refuelUnit, thirsty, unarmed, unitsHere } from "../helpers/refuel.mjs";
import { nextCycle, rearm, refuel, setWorkshop, upkeep, work } from "../helpers/shared-writes.mjs";
import { AVAILABILITY, CYCLE, PLACES, QUALITY, RANKS, STORES, YARDS, beyond, hopeless, hours, jobBlock, jobMinutes, jobMods, jobsOf, partsFor, placeState, recordOf, rushedRolls, teamsFor } from "../helpers/tw-workshop.mjs";
import { careMods, casualties, medTeams, patientsAt, recovery, salvageBlock, salvageMinutes, salvageMods, salvageOf, unitTech, upkeepDue, upkeepEvery, upkeepMinutes, upkeepMods, wrecked } from "../helpers/tw-upkeep.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";
import { postCard } from "../helpers/tw-falls.mjs";
import { askForm } from "../helpers/form-dialog.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const num = (v) => Number(v) || 0, cents = (v) => Math.round(v * 100) / 100;
const TABS = [['repair', 'Repairs', 'fa-screwdriver-wrench'], ['refuel', 'Refuel', 'fa-gas-pump'], ['rearm', 'Rearm', 'fa-box-open'], ['upkeep', 'Maintenance', 'fa-oil-can'], ['salvage', 'Salvage', 'fa-recycle'], ['medical', 'Medical', 'fa-user-doctor']];
const tipOf = (mods) => mods.map(m => m.key === 'skill' ? `${m.label} ${m.value}` : `${m.label} ${sign(m.value)}`).join(', '), sumOf = (mods) => Math.max(2, mods.reduce((t, m) => t + m.value, 0));
const sign = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v)}`;

/** The location a unit would be repaired at by its user, or null (none, or not theirs). */
export const workshopFor = (actor) => fuelStores(actor).places.find(p => p.isOwner) ?? null;

/** Open the workshop of a ship or installation at one of its pages, with one of its units picked; on Refuel and Rearm with `only` these ticked. */
export function openWorkshop(location, actor = null, tab = 'repair', only = null) {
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
  #set = { extra: 0, rush: 0, other: 0, clan: null, quality: '', arm: false, mech: false, base: false };
  #tab = 'repair';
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
    position: { width: 820, height: 680 },
    window: { icon: 'fa-solid fa-screwdriver-wrench', resizable: true },
    actions: {
      // (Not "tab": Foundry keeps that action for itself.)
      showTab: function (_e, el) { this.show(el.dataset.tab); this.render(); },
      supply: function () { return this.#supply(); },
      choose: function (_e, el) { const a = this.#find(el.dataset.id); return a && (el.dataset.what === 'fuel' ? refuelUnit(a) : rearmUnit(a)); },
      unit: function (_e, el) { this.pick(this.#find(el.dataset.id)); this.render(); },
      wreck: function (_e, el) { this.#wreck = this.#find(el.dataset.id); this.#off.clear(); this.render(); },
      all: function (_e, el) { const on = el.dataset.on === '1'; for (const j of this.#list()) this.#job(j).on = on; this.render(); },
      go: function () { return this.#go(); },
      next: function (_e, el) { return this.#next(num(el.dataset.days) || 1); },
      sheet: function () { this.#unit?.sheet?.render(true); },
      atOnce: function () { return this.#unit?.sheet?.repairAtOnce?.(); },
      rushed: function () { return this.#unit && rollRushed(this.#unit); },
      maintain: function () { return this.#do({ do: 'maintain', units: this.#picked(this.#keepers().filter(x => x.pick).map(x => x.a.uuid)), options: this.#options(null) }); },
      strip: function () { const w = this.#wreck; return w && this.#do({ do: 'strip', wreck: w.uuid, keys: this.#picked(this.#parts(w).filter(x => !x.why).map(x => x.it.key)), team: this.#crew(null).id, rank: this.#crew(null).rank, options: this.#options(w) }); },
      recover: async function () { const n = await recoverWrecks(this.#location); if (n) { this.#wreck = null; this.render(); } },
      wreckSheet: function () { this.#wreck?.sheet?.render(true); },
      dropWreck: async function () { await setWorkshop(this.#location, { wreck: { uuid: this.#wreck?.uuid, on: false } }); this.#wreck = null; this.render(); },
      search: function () { return this.#do({ do: 'search', units: this.#here().filter(a => casualties(a)?.open).map(a => a.uuid) }); },
      heal: function () { return this.#do({ do: 'heal', patients: this.#picked(this.#patients().map(p => p.id)), options: this.#options(null) }); },
      none: function (_e, el) { for (const x of this.element.querySelectorAll('[data-off]')) if (el.dataset.on === '1') this.#off.delete(x.dataset.off); else this.#off.add(x.dataset.off); this.render(); }
    }
  };
  static PARTS = { body: { template: 'systems/mech-foundry/templates/apps/workshop.hbs', scrollable: ['.wk-units', '.wk-jobs'] } };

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
  #empty() { const stock = ammoStock(this.#location); return unarmed(this.#location).filter(a => a.isOwner).map(a => ({ a, needs: rearmPlan(this.#location, a, stock).map(n => ({ ...n, id: `${a.id}|${n.key}` })) })); }
  /** Fill up what is ticked. */
  async #supply() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      if (this.#tab === 'refuel') { const list = this.#thirsty().filter(f => !this.#off.has(f.id)).map(f => f.a); if (list.length) await refuel(this.#location, list); }
      else { const list = this.#empty().map(u => ({ uuid: u.a.uuid, lines: u.needs.filter(n => n.line && !this.#off.has(n.id)).map(n => n.line) })).filter(u => u.lines.length); if (list.length) await rearm(this.#location, list); }
    } finally { this.#busy = false; this.render(); }
  }
  /** Everyone at the place whom this user may work on; a ship itself too. */
  #here() { return [...(this.#location.type === 'naval_ship' ? [this.#location] : []), ...unitsHere(this.#location, { all: true })].filter(a => a.isOwner); }
  #wrecks() { const more = placeState(this.#location).wrecks.map(u => globalThis.fromUuidSync?.(u)).filter(a => a?.isOwner); return [...new Set([...this.#here().filter(a => a.type in STORES && a.type !== 'naval_ship' && wrecked(a)), ...more])]; }
  #find(id) { return [...this.#here(), ...this.#wrecks()].find(a => a.id === id) ?? game.actors.get(id); }
  #picked(ids) { return ids.filter(id => !this.#off.has(id)); }
  #keepers() { return this.#here().filter(a => upkeepMinutes(a) && !wrecked(a)).map(a => { const due = upkeepDue(a, this.#location); return { a, due, pick: due <= 0 }; }); }
  #parts(w) { const team = this.#crew(null), record = recordOf(w), o = this.#options(w); return salvageOf(w).map(it => ({ it, why: it.auto ? '' : salvageBlock(it, team, record) || hopeless(sumOf(salvageMods(it, w, team, o))) })); }
  #patients() { const done = placeState(this.#location).treated; return patientsAt(this.#location, this.#here()).filter(p => !p.linked && !done.includes(p.id)); }
  async #do(what) {
    if (this.#busy) return;
    this.#busy = true;
    try { await upkeep(this.#location, what); } finally { this.#busy = false; this.#off.clear(); this.render(); }
  }

  pick(actor) { if (actor !== this.#unit) { this.#unit = actor ?? null; this.#jobs.clear(); this.#set.quality = ''; this.#set.clan = null; } }

  #list() { return this.#unit ? jobsOf(this.#unit) : []; }
  #job(j) {
    if (!this.#jobs.has(j.key)) this.#jobs.set(j.key, { on: true, how: this.#unit && recordOf(this.#unit).diag.get(j.key) === 'replace' || !j.ways.repair ? 'replace' : 'repair', from: 'stock', avail: 'D' });
    const p = this.#jobs.get(j.key);
    if (!j.ways[p.how]) p.how = Object.keys(j.ways)[0];
    return p;
  }
  #teams(u = this.#unit) { return teamsFor(this.#location, u); }
  /** Who works: a team of the place, or somebody else ('' with its experience picked). */
  #crew(u = this.#unit) { const t = this.#teams(u); return t.find(x => x.id === this.#team) ?? (this.#team === 'other' || !t.length ? { id: '', name: 'Others', rank: this.#rank, size: 7, short: 0, left: Infinity, overtime: false, late: false } : t.find(x => x.left > 0) ?? t[0]); }
  #options(u = this.#unit) {
    const st = placeState(this.#location), clan = u ? /clan/i.test(u.system?.techBase ?? '') : true;
    return { extra: this.#set.extra, rush: this.#set.rush, other: this.#set.other, ...(u && u === this.#location ? { yard: st.yard } : { place: st.place }), quality: this.#set.quality || (u ? recordOf(u).quality : 'D'), clan: this.#set.clan ?? clan, arm: this.#set.arm, mech: this.#set.mech, base: this.#set.base };
  }

  /** @override */
  async _prepareContext() {
    const loc = this.#location, state = placeState(loc), tab = this.#tab, gm = game.user.isGM;
    const units = this.#here().filter(a => a.type in STORES).map(a => ({ a, jobs: jobsOf(a), lost: beyond(a), pending: recordOf(a).pending.length })).filter(x => x.jobs.length || x.lost || x.pending || x.a === this.#unit);
    if (this.#unit && !units.some(x => x.a === this.#unit)) units.unshift({ a: this.#unit, jobs: jobsOf(this.#unit), lost: beyond(this.#unit), pending: 0 });
    const wrecks = this.#wrecks();
    if (!wrecks.includes(this.#wreck)) this.#wreck = wrecks[0] ?? null;
    this.#unit ??= units.find(x => x.jobs.length)?.a ?? null;
    const u = tab === 'repair' ? this.#unit : null, teams = this.#teams(u), team = this.#crew(u), own = !!u && u === loc;
    const pickOf = (list, on) => list.map(([value, label]) => ({ value, label, selected: value === on }));
    return {
      tab, tabs: TABS.map(([id, label, icon]) => ({ id, label, icon, on: id === tab, n: id === 'repair' ? units.filter(x => x.jobs.length).length : id === 'refuel' ? this.#thirsty().length : id === 'rearm' ? this.#empty().length : id === 'upkeep' ? this.#keepers().filter(x => x.due <= 0).length : id === 'salvage' ? this.#wrecks().length : patientsAt(loc, this.#here()).length + this.#here().filter(a => casualties(a)?.open).length })),
      is: Object.fromEntries(TABS.map(([id]) => [id, id === tab])), gm, cycle: state.cycle,
      crews: ['medical', 'upkeep', 'refuel', 'rearm'].includes(tab) ? null : {
        teams: [...teams.map(t => ({ id: t.id, name: `${t.name}: ${RANKS[t.rank].label}${t.size < 7 ? `, ${t.size} of 7` : ''}, ${t.left > 0 ? `${hours(t.left)} left${t.late ? ' (overtime)' : ''}` : 'done for today'}`, selected: t.id === team.id })), { id: 'other', name: 'Other technicians', selected: !team.id }], other: !team.id, ranks: RANKS.map((r, i) => ({ value: i, label: `${r.label} (${r.tn}+)`, selected: i === this.#rank })),
        overtime: team.id ? { id: team.id, on: team.overtime } : null
      },
      rank: !['medical', 'refuel', 'rearm'].includes(tab) && (teams.some(t => t.id.startsWith('free')) || (own && !(loc.system.departments ?? []).length)) ? pickOf(RANKS.map((r, i) => [i, r.label]), state.rank) : null, noTeams: tab !== 'medical' && !teams.length,
      places: own || ['refuel', 'rearm'].includes(tab) ? null : pickOf(PLACES.map(p => [p.key, `${p.label} (${p.mod ? sign(p.mod) : '0'})`]), state.place), yards: own ? pickOf(YARDS.map(p => [p.key, `${p.label} (${p.mod ? sign(p.mod) : '0'}${p.half ? ', half the time' : ''})`]), state.yard) : null,
      otherMod: this.#set.other, clan: this.#options(tab === 'salvage' ? this.#wreck : u).clan,
      ...(tab === 'repair' ? this.#repairContext(units, u, team, state) : tab === 'refuel' ? { supply: this.#refuelContext() } : tab === 'rearm' ? { supply: this.#rearmContext() } : tab === 'upkeep' ? { upkeep: this.#upkeepContext(state) } : tab === 'salvage' ? { salvage: this.#salvageContext(state) } : { medical: this.#medicalContext(state) })
    };
  }

  #repairContext(units, u, team, state) {
    const loc = this.#location, o = this.#options(), record = u ? recordOf(u) : null, held = u ? partsFor(loc, u.type).tons : 0, list = this.#list();
    let minutes = 0, tons = 0, picked = 0;
    const jobs = list.map(j => {
      const p = this.#job(j), rank = o.rush && team.rank < o.rush ? `${RANKS[team.rank].label} technicians can't rush that much.` : '', mods = jobMods(j, p.how, team, { ...o, rushed: record.rushed }), why = rank || jobBlock(j, p.how, team, record, state.cycle, list) || (j.auto ? '' : hopeless(sumOf(mods))), time = j.auto ? 0 : jobMinutes(j, p.how, o), w = j.ways[p.how], on = p.on && !why;
      if (on) { picked++; minutes += time; if (p.how === 'replace' && p.from === 'stock') tons += j.tons * j.count; }
      const diagnose = j.diagnose && p.how === 'repair' && !record.diag.has(j.key);
      return {
        key: j.key, name: `${j.name}${j.units > 1 ? ` (${j.units} points)` : ''}${j.count > 1 ? ` ×${j.count}` : ''}`, on, why, time: hours(time), tn: j.auto ? 'no roll' : `${sumOf(mods)}+`, tip: j.auto ? '' : tipOf(mods),
        ways: ['repair', 'replace'].filter(h => j.ways[h]).map(h => ({ value: h, label: h === 'repair' ? 'Repair' : 'Replace', selected: h === p.how })), one: Object.keys(j.ways).length === 1,
        parts: p.how === 'replace' ? { tons: Math.round(j.tons * j.count * 100) / 100, froms: [['stock', 'From the stores'], ['search', 'Look for one'], ['outside', 'From elsewhere']].map(([value, label]) => ({ value, label, selected: value === p.from })), avail: p.from === 'search' ? AVAILABILITY.map(a => ({ value: a.key, selected: a.key === p.avail })) : null } : null,
        note: [diagnose && 'A 10+ first tells if it can be repaired', w.partial && `Missed by ${w.partial === 1 ? '1' : `1–${w.partial}`}: works, but ${w.effect}`].filter(Boolean).join('. ')
      };
    });
    const pace = o.rush ? `r${o.rush}` : `x${o.extra}`;
    return {
      units: units.map(({ a, jobs: n, lost, pending }) => ({ id: a.id, name: a.name, on: a === u, text: lost ? 'lost' : n.length ? `${n.length} job${n.length === 1 ? '' : 's'}` : pending ? 'rushed' : 'sound', lost: !!lost })),
      unit: u ? { name: u.name, lost: beyond(u), faults: record.faults.map(f => `${f.label}: ${f.effect}`), busy: fighting(u), pending: record.pending.length } : null, jobs,
      quality: QUALITY.map(q => ({ value: q.key, label: `${q.label} (${q.mod ? sign(q.mod) : '0'})`, selected: q.key === o.quality })),
      paces: [['x0', 'Usual time'], ['x1', 'Twice the time (−1)'], ['x2', 'Three times (−2)'], ['x3', 'Four times (−3)'], ['r1', 'Rushed: half, one grade less'], ['r2', 'Rushed: a quarter, two less'], ['r3', 'Rushed: an eighth, three less']].map(([value, label]) => ({ value, label, selected: value === pace })), rush: !!o.rush,
      total: { picked, time: hours(minutes), long: Number.isFinite(team.left) && minutes > team.left ? `${1 + Math.ceil((minutes - team.left) / CYCLE)} days` : '', tons: Math.round(tons * 100) / 100, held, short: tons > held + 1e-6 }, ready: picked > 0 && !fighting(u) && !this.#busy && team.left > 0
    };
  }

  #refuelContext() {
    const loc = this.#location, held = { ship: num(loc.system.cargoSupplies?.ship?.fuel), ground: num(loc.system.cargoSupplies?.ground?.fuel) }, picked = { ship: 0, ground: 0 };
    const list = this.#thirsty(), rows = list.map(f => {
      const on = !this.#off.has(f.id);
      if (on) picked[f.kind] += f.tons;
      return { actor: f.a.id, name: f.a.name, what: 'fuel', lines: [{ id: f.id, on, off: held[f.kind] <= 0, name: `${f.kind === 'ship' ? 'Ship' : 'Ground'} fuel`, have: `${num(f.a.system.fuel)} of ${num(f.a.system.fuel) + f.points}`, need: `${f.points} points`, tons: `${f.tons} t`, held: held[f.kind] > 0 ? `${cents(held[f.kind])} t in store` : 'none in store' }] };
    });
    const kinds = [['ship', 'Ship fuel'], ['ground', 'Ground fuel']], short = kinds.filter(([k]) => picked[k] > held[k] + 1e-6 && held[k] > 0);
    return {
      fuel: true, rows, empty: 'Every tank here is full.', stores: kinds.map(([k, label]) => ({ label, tons: cents(held[k]) })), note: '80 points a ton of ship fuel, 160 of ground fuel, which combustion engines burn.',
      n: list.filter(f => !this.#off.has(f.id) && held[f.kind] > 0).length, tons: cents(Math.min(picked.ship, held.ship) + Math.min(picked.ground, held.ground)), what: 'of fuel', short: short.length ? 'not enough for all: the first in the list go first' : '', button: 'Refuel them', ready: list.some(f => !this.#off.has(f.id) && held[f.kind] > 0) && !this.#busy
    };
  }

  #rearmContext() {
    const units = this.#empty(), picked = new Map(), team = [...this.#teams(null)].sort((a, b) => (b.left > 0) - (a.left > 0) || b.rank - a.rank)[0], stock = ammoStock(this.#location).filter(a => a.tons > 0);
    let n = 0, tons = 0;
    const rows = units.map(u => ({
      actor: u.a.id, name: u.a.name, what: 'ammo',
      lines: u.needs.map(x => {
        const on = !!x.line && !this.#off.has(x.id);
        if (on) { n++; tons += x.tons; const k = picked.get(x.stock) ?? { held: x.held, tons: 0 }; k.tons += x.tons; picked.set(x.stock, k); }
        return { id: x.id, on, off: !x.line, name: x.name, have: `${x.have} of ${x.full}`, need: `${x.shots} shot${x.shots === 1 ? '' : 's'}`, tons: x.tons === null ? '' : `${x.tons} t`, held: x.tons === null ? 'shots a ton not on its sheet' : x.held > 0 ? `${cents(x.held)} t in store` : 'none in store' };
      })
    }));
    const short = [...picked.values()].some(k => k.tons > k.held + 1e-6);
    return {
      rows, empty: 'Every ammunition bin here is full.', stores: stock.map(a => ({ label: a.name, tons: cents(a.tons) })), note: team ? `${team.name} (${RANKS[team.rank].label}) does it, at ${RANKS[team.rank].rearm} minutes a ton.` : 'It takes no technician\'s time: there are none here.',
      n, tons: cents(tons), what: 'of ammunition', short: short ? 'not enough of a kind for all: the first in the list go first' : '', button: 'Rearm them', ready: n > 0 && !this.#busy
    };
  }

  #upkeepContext(state) {
    const o = this.#options(null), every = upkeepEvery(this.#location);
    let minutes = 0, n = 0;
    const rows = this.#keepers().map(({ a, due, pick }) => {
      const team = this.#teams(a).filter(t => t.left > 0).sort((x, y) => y.rank - x.rank)[0] ?? null, mods = upkeepMods(a, team, { ...o, ...(a === this.#location ? { place: '', yard: state.yard } : {}), clan: o.clan && /clan/i.test(a.system.techBase ?? ''), extra: 0 }), on = pick && !this.#off.has(a.uuid), r = recordOf(a);
      if (on) { n++; minutes += upkeepMinutes(a); }
      return { uuid: a.uuid, name: a.name, quality: QUALITY.find(q => q.key === r.quality).label, tech: unitTech(a), due: due > 0 ? `in ${due} day${due === 1 ? '' : 's'}` : r.kept === null || due === 0 ? 'now' : `${-due} day${due === -1 ? '' : 's'} late`, late: due <= 0, on, off: !pick, time: hours(upkeepMinutes(a)), tn: `${sumOf(mods)}+`, tip: tipOf(mods), alone: !team, faults: r.faults.map(f => `${f.label}: ${f.effect}`).join('. ') };
    });
    return { rows, n, time: hours(minutes), every: every === 7 ? 'week' : 'four weeks', garrison: state.garrison, ready: n > 0 && !this.#busy };
  }

  #salvageContext(state) {
    const list = this.#wrecks(), team = this.#crew(null), o = this.#options(this.#wreck);
    const w = this.#wreck;
    let minutes = 0, tons = 0, n = 0;
    const parts = w ? this.#parts(w).map(({ it, why }) => {
      const on = !why && !this.#off.has(it.key), mods = it.auto ? [] : salvageMods(it, w, team, o), time = salvageMinutes(it, team);
      if (on) { n++; minutes += time; tons += it.tons * it.count; }
      return { key: it.key, name: `${it.name}${it.units > 1 ? ` (${it.units} points)` : ''}${it.count > 1 ? ` ×${it.count}` : ''}`, on, why, tons: Math.round(it.tons * it.count * 100) / 100, time: hours(time), tn: it.auto ? 'no roll' : `${sumOf(mods)}+`, tip: tipOf(mods) };
    }) : [];
    return {
      wrecks: list.map(a => ({ id: a.id, name: a.name, on: a === w, text: state.wrecks.includes(a.uuid) ? 'recovered' : 'lost here' })), wreck: w ? { name: w.name, mine: state.wrecks.includes(w.uuid), uuid: w.uuid } : null, parts, mend: w && !beyond(w) && jobsOf(w).length > 0, gm: game.user.isGM,
      help: [['arm', 'Salvage arm or lift hoist (−1)'], ['mech', 'A \'Mech helps (−1)'], ['base', 'Mobile field base (−2)']].map(([key, label]) => ({ key, label, on: this.#set[key] })), n, time: hours(minutes), tons: Math.round(tons * 100) / 100, ready: n > 0 && !this.#busy && team.left > 0
    };
  }

  #medicalContext(state) {
    const here = this.#here(), teams = medTeams(this.#location), best = [...teams].filter(t => t.left > 0).sort((a, b) => b.rank - a.rank)[0], mods = best ? careMods(best, { ...this.#options(null), extra: 0 }) : [];
    const lost = here.map(a => ({ a, c: casualties(a) })).filter(x => x.c && (x.c.open || x.c.wounded || x.c.dead)), rows = patientsAt(this.#location, here).map(p => { const done = state.treated.includes(p.id), since = state.sick.get(p.id)?.since; return { id: p.id, name: p.name, of: p.of, hits: `${p.hits} hit${p.hits === 1 ? '' : 's'}`, on: !p.linked && !done && !this.#off.has(p.id), off: p.linked || done, text: p.linked ? 'heals by A Time of War' : done ? 'seen today' : since !== undefined ? `well by day ${since + 15} without care` : '' }; });
    return {
      teams: teams.map(t => `${t.name}: ${RANKS[t.rank].label}, ${t.left} more today`), rows, tn: best ? `${sumOf(mods)}+` : '', tip: tipOf(mods), n: rows.filter(r => r.on).length, ready: !!best && rows.some(r => r.on) && !this.#busy,
      lost: lost.map(({ a, c }) => `${a.name}: ${[c.open && (a.type === 'ground_vehicle' ? 'crew down' : `${c.open} down`), c.wounded && `${c.wounded} wounded`, c.dead && `${c.dead} dead`].filter(Boolean).join(', ')}`), open: lost.some(x => x.c.open), medics: state.medics.n, ranks: RANKS.map((r, i) => ({ value: i, label: r.label, selected: i === state.medics.rank }))
    };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    for (const el of this.element.querySelectorAll('[data-wk]')) el.addEventListener('change', () => this.#field(el));
    for (const el of this.element.querySelectorAll('[data-off]')) el.addEventListener('change', () => { if (el.checked) this.#off.delete(el.dataset.off); else this.#off.add(el.dataset.off); this.render(); });
  }

  async #field(el) {
    const { wk, key } = el.dataset, v = el.type === 'checkbox' ? el.checked : el.value;
    if (key) { const p = this.#jobs.get(key); if (p) p[wk] = v; }
    else if (wk === 'team') this.#team = v;
    else if (wk === 'as') this.#rank = num(v);
    else if (['place', 'yard', 'garrison'].includes(wk)) { await setWorkshop(this.#location, { [wk]: v }); }
    else if (wk === 'overtime') { await setWorkshop(this.#location, { overtime: { team: el.dataset.team, on: v } }); }
    else if (wk === 'medics' || wk === 'medrank') { const m = placeState(this.#location).medics; await setWorkshop(this.#location, { medics: { ...m, [wk === 'medics' ? 'n' : 'rank']: num(v) } }); }
    else if (wk === 'pace') Object.assign(this.#set, { extra: v[0] === 'x' ? num(v[1]) : 0, rush: v[0] === 'r' ? num(v[1]) : 0 });
    else if (wk === 'rank') { await setWorkshop(this.#location, { rank: num(v) }); }
    else this.#set[wk] = wk === 'other' ? num(v) : v;
    this.render();
  }

  async #go() {
    const u = this.#unit, team = this.#crew(), list = this.#list().map(j => ({ j, p: this.#job(j) })).filter(x => x.p.on).map(({ j, p }) => ({ key: j.key, how: p.how, from: p.from, avail: p.avail }));
    if (!u || !list.length || this.#busy) return;
    this.#busy = true;
    try { await work(this.#location, u, { list, team: team.id, rank: team.rank, options: this.#options() }); } finally { this.#busy = false; this.#jobs.clear(); this.render(); }
  }
  async #next(days) {
    const late = this.#keepers().filter(x => x.due - days < 0).length;
    if (await foundry.applications.api.DialogV2.confirm({ window: { title: days === 1 ? 'The next day' : `${days} days later` }, content: `<p>At every base of the company: technical teams have 8 hours again, less what a long job still takes, and the wounded get better.</p>${late ? `<p>${late} unit${late === 1 ? '' : 's'} will be late for maintenance.</p>` : ''}`, rejectClose: false })) { await nextCycle(this.#location, days); this.render(); }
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
  Hooks.on('combatStart', async (combat) => { if (!game.user.isGM) return; for (const a of new Set([...(combat.combatants ?? [])].map(c => c.actor).filter(Boolean))) if (recordOf(a).pending.length) await rollRushed(a); });
  Hooks.on('updateActor', () => { if (!WorkshopApplication.open.size) return; clearTimeout(timer); timer = setTimeout(() => { for (const app of WorkshopApplication.open.values()) app.render(); }, 100); });
}
