/**
 * The calendar: the date and time of the campaign, what is under way at the bases day by day, and, for the GM, the controls that
 * move the clock on (helpers/tw-clock.mjs). Players see it too, with what goes on at their own places.
 */
import { fuelHeld, fuelType } from "../helpers/tw-aero.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { confirmRemove } from "../helpers/confirm.mjs";
import { payroll } from "../helpers/locations.mjs";
import { REPEATS, STARS, allNotes, journey, journeyNotes, notesBetween, payDays, saveNotes, timeOfIso } from "../helpers/tw-dates.mjs";
import { arrivals, nextMeeting } from "../helpers/star-traffic.mjs";
import { unitsHere } from "../helpers/refuel.mjs";
import { DAY, HOUR, MORNING, advance, clockIdle, clockNow, dateOf, forecast, isoOf, setDate, timeOfDate, whenText, workplaces } from "../helpers/tw-clock.mjs";
import { patientsAt, upkeepDue, upkeepMinutes, wrecked } from "../helpers/tw-upkeep.mjs";
import { placeState } from "../helpers/tw-workshop.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const KINDS = { work: ['fa-screwdriver-wrench', 'Repairs'], maintain: ['fa-oil-can', 'Maintenance'], strip: ['fa-recycle', 'Salvage'], rearm: ['fa-box-open', 'Rearming'], due: ['fa-calendar-check', 'Maintenance due'], well: ['fa-user-doctor', 'Well again'], refit: ['fa-gears', 'Refit'], refurbish: ['fa-gears', 'Refurbishing'], note: ['fa-note-sticky', 'Note'], travel: ['fa-rocket', 'Journey'], pay: ['fa-coins', 'Pay day'] };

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
/** What is written for a stretch of time: notes, journeys, and the pay days of companies somebody has a say in. */
export function written(from, to) {
  const gm = game.user.isGM, out = notesBetween(from, to).filter(({ note }) => gm || !note.secret).map(({ t, note }) => ({ t, kind: note.kind === 'travel' ? 'travel' : 'note', text: note.title, more: note.text, note: note.id, trip: note.trip ?? '', secret: note.secret, day: !note.time, repeat: note.repeat ? REPEATS[note.repeat].toLowerCase() : '' }));
  for (const a of arrivals(from, to)) out.push({ t: a.t, kind: 'travel', text: a.text, secret: a.secret, day: false });
  for (const c of [...game.actors].filter(a => a.type === 'company' && a.isOwner)) for (const t of payDays(c, from, to)) out.push({ t, kind: 'pay', text: `${c.name}: salaries, ${payroll(c).toLocaleString()} C-bills`, day: true });
  return out;
}

/* ---------------- A clock that runs by itself ---------------- */

const SPEEDS = [[1, 'Real time'], [60, '1 minute a second'], [600, '10 minutes a second'], [3600, '1 hour a second']], BEAT = 5;
let running = null;
export const clockRuns = () => !!running;
/** Let time run on this GM's screen; it waits while the game is paused or a battle is on, and stops when the calendar has something to say. */
export function runClockBy(speed, redraw = () => {}) {
  if (running) clearInterval(running.timer);
  running = speed && game.user.isGM ? { speed, timer: setInterval(() => { if (!busy && !game.paused && !game.combat?.started) passTime(BEAT * speed, redraw); }, BEAT * 1000) } : null;
  redraw();
}
/** When the last of what is ordered will be done, or null. */
export const allDone = () => { const l = workplaces().flatMap(p => [...forecast(p).values()]); return l.length ? Math.max(...l) : null; };

let busy = false;
/** Move the clock on and wait for its work; one at a time. */
export async function passTime(seconds, redraw = () => {}) {
  if (busy || !game.user.isGM || !(seconds > 0)) return false;
  // Somebody crosses the way of a ship before then: the clock stops there.
  const meets = nextMeeting(clockNow(), clockNow() + seconds);
  busy = true; redraw();
  try { await advance(meets ? Math.max(1, meets - clockNow()) : seconds); await clockIdle(); } finally { busy = false; redraw(); }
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
  #speed = 60;

  static DEFAULT_OPTIONS = {
    id: 'mf-calendar', classes: ['mech-foundry', 'mf-calendar'], position: { width: 1000, height: 640 }, window: { title: 'Calendar', icon: 'fa-solid fa-calendar-days', resizable: true },
    actions: {
      month: function (_e, el) { const d = dateOf(this.#month ?? this.#first(clockNow())); d.setUTCMonth(d.getUTCMonth() + Number(el.dataset.by)); this.#month = timeOfDate(d); this.render(); },
      today: function () { this.#month = this.#day = null; this.render(); },
      day: function (_e, el) { this.#day = Number(el.dataset.t); this.render(); },
      pass: function (_e, el) { return this.#go(Number(el.dataset.s)); },
      dawn: function () { const now = clockNow(), t = Math.floor(now / DAY) * DAY + MORNING; return this.#go((t > now + 1 ? t : t + DAY) - now); },
      finish: function () { const t = allDone(); return t ? this.#go(t - clockNow()) : ui.notifications.info('Nothing is under way at any base.'); },
      set: function () { return this.#set(); },
      run: function () { runClockBy(clockRuns() ? 0 : this.#speed, () => this.render()); },
      note: function (_e, el) { return this.#note(el.dataset.id); },
      trip: function () { return this.#trip(); },
      dropNote: async function (_e, el) {
        const list = allNotes(), n = list.find(x => x.id === el.dataset.id), whole = n?.trip && list.filter(x => x.trip === n.trip).length > 1;
        if (n && await confirmRemove(whole ? 'this whole journey' : `"${n.title}"`)) { await saveNotes(list.filter(x => whole ? x.trip !== n.trip : x.id !== n.id)); this.render(); }
      },
      place: async function (_e, el) { const { openWorkshop } = await import("./workshop.mjs"), l = game.actors.get(el.dataset.id); if (l) openWorkshop(l, null, 'work'); }
    }
  };
  static PARTS = { body: { template: 'systems/mech-foundry/templates/apps/calendar.hbs', scrollable: ['.mf-cal-list'] } };

  #first(t) { const d = dateOf(t); return timeOfDate(new Date(d.getTime() - (d.getUTCDate() - 1) * DAY * 1000 - (d.getTime() % (DAY * 1000) + DAY * 1000) % (DAY * 1000))); }
  #go(seconds) { this.#month = this.#day = null; return passTime(seconds, () => this.render()); }

  /** Write or change a note on the day that is picked. */
  async #note(id = '') {
    const list = allNotes(), old = list.find(x => x.id === id), on = old ?? { ...isoOf(this.#day ?? Math.floor(clockNow() / DAY) * DAY), time: '', title: '', text: '', repeat: '', secret: false }, esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));
    const pick = await askForm({
      title: old ? 'Change the note' : 'New note', label: 'Save', icon: 'fa-solid fa-note-sticky',
      content: `<div class="tw-attack-dialog mf-setdate"><div class="form-group"><label>What</label><input type="text" name="title" value="${esc(on.title)}" placeholder="Contract ends" required autofocus /></div>
        <div class="form-group"><label>Date</label><input type="date" name="date" value="${on.date}" required /></div><div class="form-group"><label>Time</label><input type="time" name="time" value="${on.time}" title="Leave it empty for the whole day" /></div>
        <div class="form-group"><label>Repeat</label><select name="repeat">${Object.entries(REPEATS).map(([k, l]) => `<option value="${k}" ${k === on.repeat ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="form-group"><label>Details</label><textarea name="text" rows="3">${esc(on.text)}</textarea></div><label class="chk"><input type="checkbox" name="secret" ${on.secret ? 'checked' : ''} /> Only for the GM</label></div>`,
      read: (f) => ({ title: f.title.value.trim(), date: f.date.value, time: f.time.value, repeat: f.repeat.value, text: f.text.value.trim(), secret: f.secret.checked })
    });
    if (!pick) return;
    if (!pick.title || timeOfIso(pick.date, pick.time) === null) return ui.notifications.warn('A note needs a few words and a date.');
    const now = allNotes(), note = { kind: 'note', ...(old ?? { id: foundry.utils.randomID() }), ...pick };
    await saveNotes(old ? now.map(x => x.id === old.id ? note : x) : [...now, note]);
    this.#day = Math.floor(timeOfIso(note.date) / DAY) * DAY;
    this.render();
  }

  /** Plan a journey: its legs become notes. */
  async #trip() {
    const start = Math.max(clockNow(), this.#day ?? 0), at = isoOf(start), stars = (on) => STARS.map(s => `<option value="${s.key}" ${s.key === on ? 'selected' : ''}>${s.key}: ${s.days} days</option>`).join('');
    const ships = [...game.actors].filter(a => a.type === 'naval_ship' && a.isOwner && Number(a.system.movement?.tonsBurnDay) > 0), read = (f) => { const own = ships.find(a => a.uuid === f.own?.value); return { ship: own?.uuid ?? '', perDay: own ? Number(own.system.movement.tonsBurnDay) : 0, name: f.ship.value.trim() || (own?.name ?? ''), place: f.place.value.trim(), from: f.from.value, to: f.to.value, jumps: f.jumps.value, hours: f.hours.value, charged: f.charged.checked, start: timeOfIso(f.date.value, f.time.value) ?? start, secret: f.secret.checked }; };
    const pick = await askForm({
      title: 'Plan a journey', label: 'Put it in the calendar', icon: 'fa-solid fa-rocket',
      content: `<div class="tw-attack-dialog mf-setdate"><div class="form-group"><label>Ship</label><input type="text" name="ship" placeholder="The ship" autofocus /></div>${ships.length ? `<div class="form-group"><label title="Strategic Operations p. 32: its tons a burn day, for the days under way at 1 G">Takes its fuel from</label><select name="own"><option value="">Nobody: not counted</option>${ships.map(a => `<option value="${a.uuid}">${foundry.utils.escapeHTML(a.name)}: ${a.system.movement.tonsBurnDay} t a day</option>`).join('')}</select></div>` : ''}<div class="form-group"><label>To</label><input type="text" name="place" placeholder="Galatea" /></div>
        <div class="form-group"><label>Leaves</label><input type="date" name="date" value="${at.date}" /><input type="time" name="time" value="${at.time}" /></div>
        <div class="form-group"><label title="Days between the planet and the jump point at 1 G">Star it leaves</label><select name="from">${stars('G2')}</select></div><div class="form-group"><label title="Days between the jump point and the planet at 1 G">Star it goes to</label><select name="to">${stars('G2')}</select></div>
        <div class="form-group"><label title="Up to 30 light years each">Jumps</label><input type="number" name="jumps" value="1" min="0" max="99" /></div><div class="form-group"><label title="By sail: 161 (hot stars) to 210 (red dwarfs)">Recharging, hours for each</label><input type="number" name="hours" value="183" min="0" /></div>
        <label class="chk"><input type="checkbox" name="charged" checked /> The jump drive is charged when it leaves</label><label class="chk"><input type="checkbox" name="secret" /> Only for the GM</label><p class="mf-trip" role="status"></p></div>`,
      wire: (root) => { const form = root.querySelector('form') ?? root, tell = () => { const p = read(form.elements ?? form), j = journey(p), own = ships.find(a => a.uuid === p.ship), tons = Math.round(j.legs.reduce((t, l) => t + (l.tons ?? 0), 0) * 100) / 100, has = own ? Math.round(fuelHeld(own.system) / fuelType(own.system).perTon * 100) / 100 : 0; root.querySelector('.mf-trip').textContent = `Arrives ${whenText(j.end)}, after ${Math.round(j.days * 10) / 10} days.${own ? ` ${tons} t of fuel, of ${has} t in the tank${tons > has ? ': NOT ENOUGH' : ''}.` : ''}`; }; form.addEventListener?.('input', tell); try { tell(); } catch { /* shown once something is changed */ } },
      read
    });
    if (!pick) return;
    await saveNotes([...allNotes(), ...journeyNotes(pick, pick.secret)]);
    this.#day = Math.floor(pick.start / DAY) * DAY;
    this.render();
  }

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
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    this.element.querySelector('[name="speed"]')?.addEventListener('change', (ev) => { this.#speed = Number(ev.currentTarget.value); if (clockRuns()) runClockBy(this.#speed, () => this.render()); });
  }

  /** @override */
  async _prepareContext() {
    const now = clockNow(), first = this.#month ?? this.#first(now), d = dateOf(first), lang = game.i18n?.lang || 'en', from = first - ((d.getUTCDay() + 6) % 7) * DAY, list = [...written(from - 1, from + 42 * DAY - 1), ...agenda()].sort((a, b) => a.t - b.t), today = Math.floor(now / DAY) * DAY, picked = this.#day ?? today, months = d.getUTCMonth();
    const by = new Map(); for (const e of list) { const k = Math.floor(e.t / DAY) * DAY; by.set(k, [...(by.get(k) ?? []), e]); }
    const start = from, days = Array.from({ length: 42 }, (_, i) => start + i * DAY).map(t => {
      const x = dateOf(t), its = by.get(t) ?? [], kinds = new Map(); for (const e of its) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
      return { t, n: x.getUTCDate(), out: x.getUTCMonth() !== months, today: t === today, past: t < today, on: t === picked, words: its.filter(e => ['note', 'travel', 'pay'].includes(e.kind)).slice(0, 2).map(e => ({ kind: e.kind, text: e.kind === 'pay' ? 'Pay day' : e.text })), marks: [...kinds].filter(([k]) => !['note', 'travel', 'pay'].includes(k)).map(([k, n]) => ({ icon: KINDS[k][0], n, title: `${KINDS[k][1]}: ${n}`, kind: k })) };
    });
    const last = allDone();
    return {
      gm: game.user.isGM, busy, running: clockRuns(), speeds: SPEEDS.map(([value, label]) => ({ value, label, selected: value === (running?.speed ?? this.#speed) })), time: isoOf(now).time, date: dateOf(now).toLocaleDateString(lang, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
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
  Hooks.on('mechFoundryDates', () => { if (clockRuns()) { runClockBy(0); ui.notifications.info('The clock has stopped: something is in the calendar for now.'); } });
  let timer = 0;
  const redraw = () => { clearTimeout(timer); timer = setTimeout(() => { if (CalendarApplication.instance?.rendered) CalendarApplication.instance.render(); }, 120); };
  for (const h of ['updateWorldTime', 'updateActor', 'updateSetting']) Hooks.on(h, redraw);
  Hooks.on('getSceneControlButtons', (controls) => {
    const tools = controls?.tokens?.tools;
    if (tools) tools.mfCalendar = { name: 'mfCalendar', title: 'Calendar', icon: 'fa-solid fa-calendar-days', order: Object.keys(tools).length, button: true, onChange: () => openCalendar() };
  });
}
