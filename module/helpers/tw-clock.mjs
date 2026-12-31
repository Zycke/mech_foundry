/**
 * The campaign's clock and calendar, and what happens as it goes on.
 *
 * The time is Foundry's world time (`game.time.worldTime`, seconds), whoever moves it on; the world setting `calendarStart` is the
 * date it counts from (Gregorian, as in BattleTech), `clockDone` how far the work below has been carried on. Midnight is every
 * 86400 seconds.
 *
 * Work at a ship or installation is ordered, not done at once: `flags.mech-foundry.workshop.queue`, a list of
 * { id, kind: 'work' | 'maintain' | 'strip' | 'rearm' | 'refit', team ('' others), rank, unit (uuid), what (its name), label, minutes, left,
 * payload, tons / ammo / items (what it will take from the stores) }. Each technical team works on the first of its orders: 8 hours a day,
 * from 8 in the morning, and with overtime 8 more that count for 4 (Campaign Operations p. 191). The dice fall when it is finished. A unit in a battle waits.
 * At midnight the doctors have seen their patients, a day of healing has gone by, and maintenance that is due is ordered if the
 * place does that by itself. The active GM's client does it all, at one go for each move of the clock.
 */
import { companyLocations, isLocation } from "./locations.mjs";
import { CYCLE, OVERTIME, placeState, sites, teamsFor } from "./tw-workshop.mjs";

const num = (v) => Number(v) || 0;
export const HOUR = 3600, DAY = 86400;
/** Teams begin at 8 in the morning; overtime then lasts until midnight. Work ordered later in the day has what is left of it. */
export const MORNING = 8 * HOUR;
const dayOf = (t) => Math.floor(t / DAY + 1e-9) * DAY;
const FIRST = '3025-01-01';

/* ---------------- The calendar ---------------- */

const setting = (key) => { try { return game.settings.get("mech-foundry", key); } catch { return null; } };
const startMs = () => { const [, y, m, d] = /^(\d{1,6})-(\d\d)-(\d\d)$/.exec(String(setting('calendarStart') ?? '')) ?? /^(\d+)-(\d+)-(\d+)$/.exec(FIRST), t = new Date(0); t.setUTCFullYear(+y, +m - 1, +d); return t.getTime(); };
/** The time now, in seconds. */
export const clockNow = () => num(game.time?.worldTime);
/** A Date (read it as UTC) of a time, and the time of one. */
export const dateOf = (t) => new Date(startMs() + t * 1000);
export const timeOfDate = (date) => (date.getTime() - startMs()) / 1000;
/** "2026-05-03" and "14:30" of a time, as date and time fields want them. */
export const isoOf = (t) => { const d = dateOf(t); return { date: `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`, time: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` }; };
const lang = () => game.i18n?.lang || 'en';
/** "3 May 3052, 14:30"; without the year or the time if wanted. */
export function whenText(t, { year = true, time = true, weekday = false } = {}) {
  const d = dateOf(t), day = d.toLocaleDateString(lang(), { timeZone: 'UTC', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), ...(weekday ? { weekday: 'short' } : {}) });
  return time ? `${day}, ${isoOf(t).time}` : day;
}
/** When something will be done, seen from now: "15:20", "tomorrow, 09:10", "8 May, 14:20". */
export function doneText(t) {
  const days = Math.floor(t / DAY) - Math.floor(clockNow() / DAY);
  return days === 0 ? isoOf(t).time : days === 1 ? `tomorrow, ${isoOf(t).time}` : whenText(t, { year: dateOf(t).getUTCFullYear() !== dateOf(clockNow()).getUTCFullYear() });
}

/* ---------------- Who works when ---------------- */

export const laneOf = (order) => order.team || `o:${order.id}`;
/** A team's present stretch: productive minutes until it changes, and how many of them a minute on the clock is worth. */
const stretch = (used, overtime) => used < CYCLE - 1e-6 ? { avail: CYCLE - used, rate: 1 } : overtime && used < CYCLE + OVERTIME - 1e-6 ? { avail: CYCLE + OVERTIME - used, rate: OVERTIME / CYCLE } : { avail: 0, rate: 0 };

/** When each order of a location will be done: Map(order id → time). `more`: orders to add, for a preview. Units in a battle are taken to be back at once. */
export function forecast(location, more = [], from = clockNow()) {
  const st = placeState(location), out = new Map(), lanes = new Map();
  for (const o of [...st.queue, ...more]) { const k = laneOf(o); lanes.set(k, [...(lanes.get(k) ?? []), o]); }
  for (const [lane, orders] of lanes) {
    const overtime = st.overtime.includes(lane);
    let t = from, used = num(st.used.get(lane)), guard = 0;
    for (const o of orders) {
      let left = o.left;
      while (left > 1e-6 && guard++ < 5000) {
        const midnight = dayOf(t) + DAY, { avail, rate } = stretch(used, overtime);
        if (t < dayOf(t) + MORNING - 1e-6) t = dayOf(t) + MORNING;
        if (!avail) { t = midnight; used = 0; continue; }
        const clock = Math.min(Math.min(left, avail) / rate, (midnight - t) / 60);
        left -= clock * rate; used += clock * rate; t += clock * 60;
        if (t >= midnight - 1e-6) { t = midnight; used = 0; }
      }
      out.set(o.id, t);
    }
  }
  return out;
}
/** When each team of a location is through with its orders: Map(lane → time). */
export function busyUntil(location) { const at = forecast(location), out = new Map(); for (const o of placeState(location).queue) out.set(laneOf(o), Math.max(out.get(laneOf(o)) ?? 0, at.get(o.id))); return out; }
/** The team that would be through with something first, the better one if they are alike; null without any. */
export function nextTeam(location, actor, more = []) {
  const at = forecast(location, more), end = new Map();
  for (const o of [...placeState(location).queue, ...more]) end.set(laneOf(o), Math.max(end.get(laneOf(o)) ?? 0, at.get(o.id) ?? 0));
  const free = (t) => end.get(t.id) ?? (t.left > 0 ? Math.max(clockNow(), dayOf(clockNow()) + MORNING) : dayOf(clockNow()) + DAY + MORNING);
  return teamsFor(location, actor).sort((a, b) => free(a) - free(b) || b.rank - a.rank || a.short - b.short)[0] ?? null;
}
/** What a location's orders will take from its stores: { parts: Map(path → tons), ammo: Map('group|id' → tons), items: Map(id → how many) }. */
export function promised(location) {
  const parts = new Map(), ammo = new Map(), items = new Map(), add = (m, k, n) => m.set(k, num(m.get(k)) + n);
  for (const o of placeState(location).queue) { if (o.tons) add(parts, o.path, o.tons); for (const [k, n] of o.ammo ?? []) add(ammo, k, n); for (const [k, n] of o.items ?? []) add(items, k, n); }
  return { parts, ammo, items };
}

/* ---------------- The clock goes on ---------------- */

/** Every place with a workshop: those of companies, and others with orders. */
export const workplaces = () => [...new Set([...game.actors].flatMap(a => a.type === 'company' ? companyLocations(a) : isLocation(a) && placeState(a).queue.length ? [a] : []))];
/** Those places by the calendar they share. */
function groups() { const out = [], seen = new Set(); for (const l of workplaces()) { if (seen.has(l)) continue; const g = sites(l); g.forEach(x => seen.add(x)); out.push(g); } return out; }

/**
 * Carry on all work from one time to another. `act`: { finish(location, order, { late, at }), night(group, days, at), busy(group): is there
 * something to do each night, fighting(actor) }; `mark(t)`: that far it is done.
 */
export async function runClock(from, to, act, mark = async () => {}) {
  const held = new Map(), idle = new Map();
  const load = (l) => { if (!held.has(l)) { const st = placeState(l); held.set(l, { queue: foundry.utils.deepClone(st.queue), used: st.used, overtime: st.overtime, dirty: false }); } return held.get(l); };
  const save = async (l) => { const h = held.get(l); if (h?.dirty) { h.dirty = false; await l.update({ 'flags.mech-foundry.workshop.queue': h.queue, 'flags.mech-foundry.workshop.used': [...h.used] }); } };
  const saveAll = async () => { for (const l of held.keys()) await save(l); };
  let t = from;
  for (let guard = 0; t < to - 1e-6 && guard < 200000; guard++) {
    const midnight = dayOf(t) + DAY, morning = dayOf(t) + MORNING, night = t < morning - 1e-6, end = Math.min(to, night ? morning : midnight), lanes = [];
    if (!night) for (const l of workplaces()) {
      const h = load(l), seen = new Set();
      for (const o of h.queue) {
        // A team that isn't there any more: another takes over.
        if (o.team) { const own = globalThis.fromUuidSync?.(o.unit) === l ? l : null, all = teamsFor(l, own); if (!all.some(x => x.id === o.team)) { const best = [...all].sort((a, b) => b.rank - a.rank)[0]; if (!best) continue; o.team = best.id; h.dirty = true; } }
        const k = laneOf(o);
        if (seen.has(k)) continue;
        const unit = globalThis.fromUuidSync?.(o.unit);
        if (unit && act.fighting(unit)) continue; // its team goes on with the next
        const { avail, rate } = stretch(num(h.used.get(k)), h.overtime.includes(k));
        seen.add(k);
        if (avail) lanes.push({ l, h, o, k, avail, rate });
      }
    }
    const step = Math.min((end - t) / 60, ...lanes.map(x => Math.min(x.o.left, x.avail) / x.rate));
    for (const { h, o, k, rate } of lanes) {
      if (!o.begun) { o.begun = true; o.late = num(h.used.get(k)) >= CYCLE - 1e-6; }
      o.left = Math.max(0, o.left - step * rate); h.used.set(k, num(h.used.get(k)) + step * rate); h.dirty = true;
    }
    t = step * 60 >= end - t - 1e-6 ? end : t + step * 60;
    const ready = lanes.filter(x => x.o.left <= 1e-6);
    if (ready.length) await saveAll();
    for (const { l, o } of ready) {
      const h = load(l), i = h.queue.findIndex(x => x.id === o.id); // (what was done before may have changed them)
      if (i < 0) continue;
      h.queue.splice(i, 1); h.dirty = true;
      await saveAll();
      const again = await act.finish(l, o, { late: !!o.late, at: t });
      held.clear();
      // Not done yet after all: the same team goes on with it.
      if (again) { const x = load(l); x.queue.unshift({ ...o, late: false, begun: false, ...again }); x.dirty = true; }
    }
    if (t !== midnight) continue;
    await saveAll(); held.clear();
    for (const g of groups()) {
      const key = g[0].id, wait = num(idle.get(key));
      if (!act.busy(g)) { idle.set(key, wait + 1); continue; }
      if (wait) { idle.delete(key); await act.night(g, wait, t - DAY); }
      await act.night(g, 1, t);
    }
    await mark(t);
  }
  await saveAll();
  for (const g of groups()) if (idle.get(g[0].id)) await act.night(g, idle.get(g[0].id), to);
  await mark(to);
}

let running = Promise.resolve();
/** Until the clock's work so far is done. */
export const clockIdle = () => running;
/** Carry on the work up to now, on the active GM's client. */
export function tick() {
  if (!game.users?.activeGM?.isSelf) return running;
  return running = running.then(async () => {
    const done = game.settings.get("mech-foundry", "clockDone"), to = clockNow(), set = (t) => game.settings.set("mech-foundry", "clockDone", t);
    if (!(done >= 0)) return set(to); // the first time
    if (to < done) return set(to); // set back: what was done stays done
    if (to - done < 60) return; // (rounds of a battle)
    const { carryOn } = await import("./shared-writes.mjs");
    await carryOn(done, to, set);
  }).catch(e => { console.error("Mech Foundry | clock", e); ui.notifications.error("The clock's work stopped at an error: see the console (F12)."); });
}
/** Move the clock on (GM), and wait until the work of that time is done. */
export async function advance(seconds) {
  await game.time.advance(Math.round(seconds));
  await new Promise(r => setTimeout(r, 0));
  await tick();
}
/** Another date and time without anything happening. */
export async function setDate(target) {
  const now = clockNow(), days = Math.floor(target / DAY) - Math.floor(now / DAY), rest = target - now - days * DAY;
  if (days) { const s = new Date(startMs() + days * DAY * 1000); await game.settings.set("mech-foundry", "calendarStart", `${String(s.getUTCFullYear()).padStart(4, '0')}-${String(s.getUTCMonth() + 1).padStart(2, '0')}-${String(s.getUTCDate()).padStart(2, '0')}`); }
  await running;
  await game.settings.set("mech-foundry", "clockDone", now + rest);
  if (rest) await game.time.advance(rest);
}

export function registerClock() {
  Hooks.on('updateWorldTime', () => { tick(); });
  Hooks.once('ready', () => { tick(); });
}
