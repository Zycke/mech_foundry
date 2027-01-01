/**
 * What is written in the calendar: notes on dates, pay days and journeys.
 *
 * Notes: world setting `calendarNotes`, [{ id, date: "3052-05-12", time: "14:00" or '' (all day), title, text, repeat: '' | 'week' | 'month' | 'year',
 * secret (GM only), kind: 'note' | 'travel', trip (the journey it belongs to), burn { uuid (ship), tons, done } }]. A date stays what it is when only the calendar is changed.
 * Pay days: a company's flag `payday` { on, day }: its salaries are paid on that day of each month as time passes.
 * Journeys: Campaign Operations pp. 100-102, by the class of the star: days between jump point and planet at 1 G, hours to recharge by sail.
 */
import { DAY, clockNow, dateOf, isoOf, timeOfDate } from "./tw-clock.mjs";

const num = (v) => Number(v) || 0;
export const REPEATS = { '': 'Once', week: 'Every week', month: 'Every month', year: 'Every year' };

/** The time of a date, "3052-05-12" and "14:00"; null when it isn't one. */
export function timeOfIso(date, time = '') {
  const m = /^(\d{1,6})-(\d\d)-(\d\d)$/.exec(String(date ?? '')), h = /^(\d\d):(\d\d)/.exec(String(time ?? ''));
  if (!m) return null;
  const d = new Date(0); d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
  if (h) d.setUTCHours(+h[1], +h[2]);
  return timeOfDate(d);
}
/** The same day of the month, so many months on; the last one when that month is shorter. */
function monthOn(t, n) {
  const d = dateOf(t), day = d.getUTCDate(), x = new Date(d.getTime());
  x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n);
  x.setUTCDate(Math.min(day, lastDay(x)));
  return timeOfDate(x);
}
const lastDay = (d) => { const x = new Date(d.getTime()); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.getUTCDate(); };

/** Every note, as saved. */
export const allNotes = () => { try { const l = game.settings.get("mech-foundry", "calendarNotes"); return Array.isArray(l) ? l : []; } catch { return []; } };
export const saveNotes = (list) => game.settings.set("mech-foundry", "calendarNotes", list);
/** When a note comes up, after `from` and up to `to`: [time]. */
export function occurrences(note, from, to) {
  const first = timeOfIso(note.date, note.time), out = [];
  if (first === null) return out;
  if (!note.repeat) return first > from && first <= to ? [first] : [];
  if (note.repeat === 'week') { for (let k = Math.max(0, Math.floor((from - first) / (7 * DAY))); first + k * 7 * DAY <= to; k++) if (first + k * 7 * DAY > from) out.push(first + k * 7 * DAY); return out; }
  const step = note.repeat === 'year' ? 12 : 1, months = Math.max(0, Math.floor((from - first) / (31.1 * DAY * step)));
  for (let k = months, t; (t = monthOn(first, k * step)) <= to; k++) if (t > from) out.push(t);
  return out;
}

/** A company's pay days after `from` and up to `to`. */
export function payDays(company, from, to) {
  const p = company.flags?.["mech-foundry"]?.payday, out = [];
  if (!p?.on) return out;
  const day = Math.min(28, Math.max(1, Math.trunc(num(p.day)) || 1)), d = dateOf(from), x = new Date(d.getTime()); x.setUTCHours(0, 0, 0, 0); x.setUTCDate(1);
  for (let k = 0; k < 1300; k++) { const y = new Date(x.getTime()); y.setUTCMonth(x.getUTCMonth() + k); y.setUTCDate(day); const t = timeOfDate(y); if (t > to) break; if (t > from) out.push(t); }
  return out;
}

/* ---------------- Journeys ---------------- */

/** Days from the standard jump point to the life zone at 1 G, from M9 to A0; the hours to recharge there are 210 less one for each class. */
// (A6 doesn't fit between its neighbors, but that is what the table in Campaign Operations has.)
const TRANSIT = [1.96, 2.09, 2.22, 2.34, 2.45, 2.56, 2.67, 2.86, 2.96, 3.14, 3.31, 3.47, 3.70, 3.91, 4.12, 4.31, 4.62, 4.85, 5.18, 5.48, 5.82, 6.19, 6.57, 7.01, 7.47, 7.96, 8.53, 9.12, 9.75, 10.43, 11.19, 12.01, 12.89, 13.87, 14.94, 16.10, 17.36, 18.75, 20.26, 21.94, 23.75, 25.77, 27.98, 32.76, 33.12, 36.09, 39.38, 43.02, 47.06, 51.54];
/** The classes of stars: [{ key: 'G2', days, hours }]. */
export const STARS = TRANSIT.map((days, i) => ({ key: `${'MKGFA'[Math.floor(i / 10)]}${9 - i % 10}`, days, hours: 210 - i }));
const star = (key) => STARS.find(s => s.key === key) ?? STARS.find(s => s.key === 'G2');
/**
 * (`perDay`: tons of fuel a day at 1 G, taken from `ship` (uuid) as the legs are done: Strategic Operations p. 32.)
 * The legs of a journey: `plan` { from, to (stars' classes), jumps, start (time), hours (to recharge on the way), charged (the drive is, to begin with) }.
 * @returns {{ legs: {t, text}[], end, days }}
 */
export function journey({ from = 'G2', to = 'G2', jumps = 1, start = clockNow(), hours = 183, charged = true, name = '', place = '', perDay = 0 }) {
  const burned = (days) => perDay > 0 && days > 0 ? Math.round(days * perDay * 100) / 100 : 0;
  const n = Math.max(0, Math.trunc(num(jumps))), legs = [{ t: start, text: `Departure${name ? `, ${name}` : ''}` }];
  let t = start + star(from).days * DAY, tons = burned(star(from).days);
  if (n) {
    legs.push({ t, text: 'At the jump point', tons }); tons = burned(star(to).days);
    if (!charged) { t += star(from).hours * 3600; }
    for (let i = 1; i <= n; i++) {
      legs.push({ t, text: n > 1 ? `Jump ${i} of ${n}` : 'Jump' });
      if (i < n) t += num(hours) * 3600;
    }
    t += star(to).days * DAY;
  }
  legs.push({ t, text: `Arrival${place ? ` at ${place}` : ''}${name ? `, ${name}` : ''}`, tons });
  // Whole minutes, and what falls together in one line.
  const out = []; for (const l of legs) { const m = Math.round(l.t / 60) * 60, last = out.at(-1); if (last && last.t === m) last.text += `, ${l.text.charAt(0).toLowerCase()}${l.text.slice(1)}`; else out.push({ t: m, text: l.text, ...(l.tons ? { tons: l.tons } : {}) }); }
  return { legs: out, end: out.at(-1).t, days: (t - start) / DAY };
}
/** A journey's legs as notes of the calendar. */
export function journeyNotes(plan, secret = false) {
  const trip = foundry.utils.randomID(), j = journey(plan);
  return j.legs.map(l => ({ id: foundry.utils.randomID(), ...isoOf(l.t), title: l.text, text: '', repeat: '', secret, kind: 'travel', trip, ...(l.tons && plan.ship ? { burn: { uuid: plan.ship, tons: l.tons } } : {}) }));
}

/** What the calendar says for the time after `from` up to `to`, in order: [{ t, note }]. */
export const notesBetween = (from, to) => allNotes().flatMap(note => occurrences(note, from, to).map(t => ({ t, note }))).sort((a, b) => a.t - b.t);
