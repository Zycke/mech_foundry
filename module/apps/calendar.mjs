/**
 * The calendar: the date and time of the campaign, what is under way at the bases day by day, and, for the GM, the controls that
 * move the clock on (helpers/tw-clock.mjs). Players see it too, with what goes on at their own places.
 */
import { askForm } from "../helpers/form-dialog.mjs";
import { unitsHere } from "../helpers/refuel.mjs";
import { DAY, HOUR, MORNING, advance, clockIdle, clockNow, dateOf, forecast, isoOf, setDate, timeOfDate, whenText, workplaces } from "../helpers/tw-clock.mjs";
import { patientsAt, upkeepDue, upkeepMinutes, wrecked } from "../helpers/tw-upkeep.mjs";
import { placeState } from "../helpers/tw-workshop.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const KINDS = { work: ['fa-screwdriver-wrench', 'Repairs'], maintain: ['fa-oil-can', 'Maintenance'], strip: ['fa-recycle', 'Salvage'], rearm: ['fa-box-open', 'Rearming'], due: ['fa-calendar-check', 'Maintenance due'], well: ['fa-user-doctor', 'Well again'] };

/** What will happen at the places somebody has a say in: [{ t, kind, text, place, id }], in order. */
export function agenda(places = workplaces().filter(l => l.isOwner)) {
  const out = [], today = Math.floor(clockNow() / DAY);
  for (const l of places) {
    const st = placeState(l), at = forecast(l), here = [...unitsHere(l, { all: true }), ...(l.type === 'naval_ship' ? [l] : [])];
    for (const o of st.queue) out.push({ t: at.get(o.id), kind: o.kind, text: `${o.what}. ${o.label}`, place: l.name, id: l.id });
    for (const a of here) if (upkeepMinutes(a) && !wrecked(a) && !st.queue.some(o => o.unit === a.uuid && o.kind === 'maintain')) out.push({ t: (today + Math.max(0, upkeepDue(a, l))) * DAY, kind: 'due', text: a.name, place: l.name, id: l.id, day: true });
    for (const p of patientsAt(l, here)) { const s = st.sick.get(p.id); if (!p.linked) out.push({ t: (today + (s ? Math.max(1, s.since + 15 - st.cycle) : 15)) * DAY, kind: 'well', text: `${p.name}, ${p.of}, at the latest`, place: l.name, id: l.id, day: true }); }
  }
  return out.sort((a, b) => a.t - b.t);
}
/** When the last of what is ordered will be done, or null. */
export const allDone = () => { const l = workplaces().flatMap(p => [...forecast(p).values()]); return l.length ? Math.max(...l) : null; };

let busy = false;
/** Move the clock on and wait for its work; one at a time. */
export async function passTime(seconds, redraw = () => {}) {
  if (busy || !game.user.isGM || !(seconds > 0)) return false;
  busy = true; redraw();
  try { await advance(seconds); await clockIdle(); } finally { busy = false; redraw(); }
  return true;
}
export const clockBusy = () => busy;
/** Ask how long, for bigger steps. */
export const passUntil = (t, redraw) => passTime(t - clockNow(), redraw);

export class CalendarApplication extends HandlebarsApplicationMixin(ApplicationV2) {
  static instance = null;
  /** The month shown (its first day, a time), and the day picked. */
  #month = null;
  #day = null;

  static DEFAULT_OPTIONS = {
    id: 'mf-calendar', classes: ['mech-foundry', 'mf-calendar'], position: { width: 780, height: 720 }, window: { title: 'Calendar', icon: 'fa-solid fa-calendar-days', resizable: true },
    actions: {
      month: function (_e, el) { const d = dateOf(this.#month ?? this.#first(clockNow())); d.setUTCMonth(d.getUTCMonth() + Number(el.dataset.by)); this.#month = timeOfDate(d); this.render(); },
      today: function () { this.#month = this.#day = null; this.render(); },
      day: function (_e, el) { this.#day = Number(el.dataset.t); this.render(); },
      pass: function (_e, el) { return this.#go(Number(el.dataset.s)); },
      dawn: function () { const now = clockNow(), t = Math.floor(now / DAY) * DAY + MORNING; return this.#go((t > now + 1 ? t : t + DAY) - now); },
      finish: function () { const t = allDone(); return t ? this.#go(t - clockNow()) : ui.notifications.info('Nothing is under way at any base.'); },
      set: function () { return this.#set(); },
      place: async function (_e, el) { const { openWorkshop } = await import("./workshop.mjs"), l = game.actors.get(el.dataset.id); if (l) openWorkshop(l, null, 'work'); }
    }
  };
  static PARTS = { body: { template: 'systems/mech-foundry/templates/apps/calendar.hbs', scrollable: ['.mf-cal-list'] } };

  #first(t) { const d = dateOf(t); return timeOfDate(new Date(d.getTime() - (d.getUTCDate() - 1) * DAY * 1000 - (d.getTime() % (DAY * 1000) + DAY * 1000) % (DAY * 1000))); }
  #go(seconds) { this.#month = this.#day = null; return passTime(seconds, () => this.render()); }

  /** Another date: time passes until then, or only the date is changed. */
  async #set() {
    const now = isoOf(clockNow());
    const pick = await askForm({
      title: 'Date and time', label: 'Set', icon: 'fa-solid fa-calendar-check',
      content: `<div class="tw-attack-dialog mf-setdate"><div class="form-group"><label>Date</label><input type="date" name="date" value="${now.date}" required /></div><div class="form-group"><label>Time</label><input type="time" name="time" value="${now.time}" required /></div>
        <div class="form-group"><label>How</label><select name="how"><option value="pass">Time passes until then: work goes on, the wounded heal</option><option value="set">Only the date changes: nothing happens meanwhile</option></select></div></div>`,
      read: (f) => ({ date: f.date.value, time: f.time.value, how: f.how.value })
    });
    const m = /^(\d{1,6})-(\d\d)-(\d\d)$/.exec(pick?.date ?? ''), h = /^(\d\d):(\d\d)/.exec(pick?.time ?? '');
    if (!m || !h) return pick ? ui.notifications.warn('Enter a date and a time.') : null;
    const d = new Date(0); d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]); d.setUTCHours(+h[1], +h[2]);
    const t = timeOfDate(d);
    if (pick.how === 'set') { await setDate(t); this.#month = this.#day = null; return this.render(); }
    if (t <= clockNow()) return ui.notifications.warn('That is in the past: time can only pass forward. "Only the date changes" sets it back.');
    if (t - clockNow() > 731 * DAY) return ui.notifications.warn('That is more than two years ahead: let them pass a year at a time, or change only the date.');
    return this.#go(t - clockNow());
  }

  /** @override */
  async _prepareContext() {
    const now = clockNow(), first = this.#month ?? this.#first(now), d = dateOf(first), lang = game.i18n?.lang || 'en', list = agenda(), today = Math.floor(now / DAY) * DAY, picked = this.#day ?? today, months = d.getUTCMonth();
    const by = new Map(); for (const e of list) { const k = Math.floor(e.t / DAY) * DAY; by.set(k, [...(by.get(k) ?? []), e]); }
    const start = first - ((d.getUTCDay() + 6) % 7) * DAY, days = Array.from({ length: 42 }, (_, i) => start + i * DAY).map(t => {
      const x = dateOf(t), its = by.get(t) ?? [], kinds = new Map(); for (const e of its) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
      return { t, n: x.getUTCDate(), out: x.getUTCMonth() !== months, today: t === today, past: t < today, on: t === picked, marks: [...kinds].map(([k, n]) => ({ icon: KINDS[k][0], n, title: `${KINDS[k][1]}: ${n}`, kind: k })) };
    });
    const last = allDone();
    return {
      gm: game.user.isGM, busy, time: isoOf(now).time, date: dateOf(now).toLocaleDateString(lang, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      title: d.toLocaleDateString(lang, { timeZone: 'UTC', month: 'long', year: 'numeric' }), names: Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(lang, { timeZone: 'UTC', weekday: 'short' })),
      weeks: Array.from({ length: days[35].out ? 5 : 6 }, (_, i) => days.slice(i * 7, i * 7 + 7)), away: this.#month !== null && first !== this.#first(now),
      day: whenText(picked, { time: false, weekday: true }), events: (by.get(picked) ?? []).map(e => ({ ...e, icon: KINDS[e.kind][0], at: e.day ? '' : isoOf(e.t).time, what: KINDS[e.kind][1] })), last: last ? whenText(last, { year: false }) : '',
      steps: [['10 min', 600], ['1 hour', HOUR], ['8 hours', 8 * HOUR], ['1 day', DAY], ['1 week', 7 * DAY], ['30 days', 30 * DAY]].map(([label, s]) => ({ label, s }))
    };
  }
}

/** Open the calendar. */
export function openCalendar() {
  const app = CalendarApplication.instance ??= new CalendarApplication();
  app.render({ force: true });
  return app;
}

export function registerCalendar() {
  let timer = 0;
  const redraw = () => { clearTimeout(timer); timer = setTimeout(() => { if (CalendarApplication.instance?.rendered) CalendarApplication.instance.render(); }, 120); };
  for (const h of ['updateWorldTime', 'updateActor', 'updateSetting']) Hooks.on(h, redraw);
  Hooks.on('getSceneControlButtons', (controls) => {
    const tools = controls?.tokens?.tools;
    if (tools) tools.mfCalendar = { name: 'mfCalendar', title: 'Calendar', icon: 'fa-solid fa-calendar-days', order: Object.keys(tools).length, button: true, onChange: () => openCalendar() };
  });
}
