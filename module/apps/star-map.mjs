/**
 * The system map: a window with a star system as it is at the campaign's time, its bodies going round, and the ships of the company, its enemies and everyone else at them or
 * on their way (helpers/star-course.mjs, star-traffic.mjs; the picture: star-draw.mjs). Players see what the GM shows them, know of strangers what their ships can find out,
 * and can send ships they own. Dragging moves the map, with the right button (or Shift) it turns about the star.
 */
import { KINDS, MEETINGS, PROFILES, angleOf, blankSystem, bodyOf, cleanSystem, periodOf, priceOf } from "../helpers/star-course.mjs";
import { CRAFT, SIDES, breakAway, burnOf, buyFuel, changeShips, changeSystems, commandsShip, courseFor, craftOf, fuelOffer, keepSystem, knownOf, lookOf, nameOf, nextArrival, placeAt, profilesFor, send, ships, sideOf, startBattle, strainOn, systemOf, systems, thrustOf, together, tonsLeft, transponder } from "../helpers/star-traffic.mjs";
import { LABELS, VIEWS, drawSystem } from "./star-draw.mjs";
import { STARS } from "../helpers/tw-dates.mjs";
import { DAY, HOUR, clockNow, whenText } from "../helpers/tw-clock.mjs";
import { clockBusy, clockRuns, openCalendar, passTime, runClockBy } from "./calendar.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { companyLocations } from "../helpers/locations.mjs";
import { confirmRemove } from "../helpers/confirm.mjs";
import { crewLimit, strainLevel, strainPoints } from "../helpers/tw-strain.mjs";
import { unitDoll, worstOf } from "../helpers/unit-doll.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? "")), r2 = (n) => Math.round(n * 100) / 100;
/** "12 d 4 h", "5 h 20 min". */
export function spanText(s) { const m = Math.max(0, Math.round(s / 60)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return d ? `${d} d${h ? ` ${h} h` : ""}` : h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`; }
const DOING = { burn: "speeding up", coast: "coasting", brake: "braking", match: "matching its speed", there: "arriving" };
const opts = (list, on) => list.map(([v, l]) => `<option value="${esc(v)}" ${v === on ? "selected" : ""}>${esc(l)}</option>`).join("");

export class StarMap extends HandlebarsApplicationMixin(ApplicationV2) {
  static instance = null;
  #system = ""; #pick = ""; #view = { x: 0, y: 0, k: 1, even: false, tilt: 90, turn: 0 }; #hide = new Set(); #menu = false; #tip = null; #saving = 0; #shown = null; #ahead = 0; #frame = 0; #plan = null; #ticked = new Set();

  static DEFAULT_OPTIONS = {
    id: "mf-star-map", classes: ["mech-foundry", "mf-star-window"], position: { width: 1120, height: 700 }, window: { title: "System Map", icon: "fa-solid fa-sun", resizable: true },
    actions: {
      pick: function (_e, el) { this.#choose(el.dataset.id); },
      back: function () { this.#plan = null; this.#pick = ""; this.render(); },
      pass: function (_e, el) { return this.#go(num(el.dataset.s)); },
      next: function () { const t = nextArrival(); return t ? this.#go(t - clockNow()) : ui.notifications.info("Nobody is under way."); },
      run: function () { runClockBy(clockRuns() ? 0 : 3600, () => this.render()); },
      calendar: () => openCalendar(),
      now: function () { this.#ahead = 0; this.#redraw(); this.render(); },
      zoom: function (_e, el) { this.#zoom(num(el.dataset.by)); },
      fit: function () { Object.assign(this.#view, { x: 0, y: 0, k: 1 }); this.#redraw(); },
      even: function () { this.#view.even = !this.#view.even; this.#keep(); this.render(); },
      view: function (_e, el) { this.#swing(VIEWS[el.dataset.view]); },
      labels: function () { this.#menu = !this.#menu; this.render(); },
      label: function (_e, el) { const k = el.dataset.key; if (!this.#hide.delete(k)) this.#hide.add(k); this.#keep(); this.render(); },
      label_all: function (_e, el) { this.#hide = new Set(el.dataset.on === "1" ? [] : Object.keys(LABELS)); this.#keep(); this.render(); },
      iff: function (_e, el) { return changeShips(l => l.map(s => s.id === el.dataset.id ? { ...s, iff: !transponder(s) } : s)); },
      tick: function (_e, el) { const id = el.dataset.id; if (!this.#ticked.delete(id)) this.#ticked.add(id); this.render(); },
      plan: function (_e, el) { this.#startPlan(el.dataset.id ? [el.dataset.id] : [...this.#ticked]); },
      cancel: function () { this.#plan = null; this.render(); },
      hunt: function (_e, el) { return this.#hunt(el.dataset.id); },
      fuel: function (_e, el) { return this.#refuel(el.dataset.id ? [el.dataset.id] : [...this.#ticked]); },
      fills: function (_e, el) { return send({ ids: [el.dataset.id], fill: true }); },
      meetings: function () { return this.#meetings(); },
      depart: function () { return this.#depart(); },
      battle: function (_e, el) { return this.#battle(el.dataset.id); },
      sheet: function (_e, el) { craftOf(ships().find(s => s.id === el.dataset.id))?.sheet?.render(true); },
      add: function () { return this.#add(); },
      fleet: function () { return this.#addCompany(); },
      hide: function (_e, el) { return changeShips(l => l.map(s => s.id === el.dataset.id ? { ...s, hidden: !s.hidden } : s)); },
      edit: function (_e, el) { return this.#edit(el.dataset.id); },
      remove: async function (_e, el) { const s = ships().find(x => x.id === el.dataset.id); if (s && await confirmRemove(`${nameOf(s)} from the map (its sheet stays)`)) { this.#pick = ""; await changeShips(l => l.filter(x => x.id !== s.id)); } },
      body: function (_e, el) { return this.#body(el.dataset.id); },
      show: function (_e, el) { const s = this.system; return changeSystems(l => l.map(x => x.id === s.id ? { ...x, bodies: x.bodies.map(b => b.id === el.dataset.id ? { ...b, hidden: !b.hidden } : b) } : x)); },
      star: function () { return this.#star(); },
      make: function () { return this.#make(); },
      load: function () { return this.#load(); },
      save: function () { return this.#save(); },
      drop: async function () { const s = this.system; if (s && await confirmRemove(`the ${s.name} system, with the ships on its map (their sheets stay)`)) { await changeShips(l => l.filter(x => x.system !== s.id)); await changeSystems(l => l.filter(x => x.id !== s.id)); } }
    }
  };
  static PARTS = { body: { template: "systems/mech-foundry/templates/apps/star-map.hbs", scrollable: [".mf-star-side"] } };

  /** The system shown, without what the GM hasn't shown this user. */
  get system() { const s = systemOf(this.#system) ?? systems()[0] ?? null; return s && !game.user.isGM ? { ...s, bodies: s.bodies.filter(b => !b.hidden) } : s; }
  get title() { return this.system ? `System Map: ${this.system.name}` : "System Map"; }
  /** Those on the map. Looking ahead, a player can't know where strangers will be. */
  #ships(s = this.system) { const l = ships().filter(x => x.system === s?.id); return this.#ahead && !game.user.isGM ? l.filter(x => this.#open(x)) : l; }
  #known(s, t = clockNow()) { return knownOf(systemOf(s.system) ?? this.system, s, t); }
  #open(s) { return ["full", "open"].includes(this.#known(s).level); }
  #time() { return (this.#shown ?? clockNow()) + this.#ahead * DAY; }

  /** Show a system, body or ship: 'body:x', 'ship:x'. */
  show(pick, system = "") { if (system) this.#system = system; this.#pick = pick; this.#plan = null; this.render({ force: true }); }
  #choose(id) {
    const [kind, key] = String(id ?? "").split(":");
    // While a course is being planned, a body is its destination.
    if (this.#plan && kind === "body") { if (bodyOf(this.system, key)?.kind !== "belt") { this.#aimAt(key); this.render(); } return; }
    if (this.#plan && kind === "ship") { const s = ships().find(x => x.id === key); if (s && this.#prey(s)) { this.#plan.to = `ship:${key}`; if (!["full", "forced", "custom"].includes(this.#plan.profile)) this.#plan.profile = "full"; this.render(); } return; }
    if (this.#plan) return;
    if (this.#pick !== id) this.#ticked.clear();
    this.#pick = kind === "star" ? "" : id; this.render();
  }

  /** Can the ships being sent go after this one? It is under way, they aren't it, and its heading is known. */
  #prey(s, ids = this.#plan?.ids ?? []) { const at = placeAt(s); return !!at.trip && !ids.includes(s.id) && s.system === this.system?.id && this.#known(s).level !== "blip" && !ids.includes(s.trip.chase); }
  /** The destination of the plan; a way of travelling that fits it. */
  #aimAt(to) { const ship = to.startsWith("ship:"), p = this.#plan; p.to = to; if (!profilesFor(this.system, game.user, ship).some(w => w.key === p.profile)) p.profile = ship ? "full" : "priority"; }

  /* ---------------- The panel ---------------- */

  #shipRow(s, t) {
    const a = craftOf(s), p = placeAt(s, t), fuel = tonsLeft(s), own = commandsShip(s), k = this.#known(s, t), open = ["full", "open"].includes(k.level), near = open || k.level === "seen";
    return { id: s.id, key: `ship:${s.id}`, name: k.name, open, side: s.side, hidden: s.hidden, img: open ? a?.img ?? "" : "", kind: near ? a ? { naval_ship: "Ship", small_craft: "Small craft", installation: "Base" }[a.type] : "Ship" : "Contact", lost: near && a && unitDestroyed(a), own, moves: own && thrustOf(s) > 0, ticked: this.#ticked.has(s.id),
      fuel: fuel !== null && own ? `${fuel.toLocaleString()} t of fuel` : "", where: p.trip ? !open ? k.level === "blip" ? "under way" : this.#heading(s, t) : `to ${this.#goal(p.trip, t)}, ${spanText(p.trip.arrive - t)}` : bodyOf(this.system, p.body)?.name ?? "" };
  }
  /** Where a trip leads: a body, or the ship it is to meet. */
  #goal(trip, t = clockNow()) { const prey = trip.chase && ships().find(s => s.id === trip.chase); return trip.chase ? `meet ${prey ? this.#known(prey, t).name : "a ship"}` : bodyOf(this.system, trip.to)?.name ?? "?"; }
  /** "heading 120°, 430 km/s": seen from above, 0° up the map as it stands at first. */
  #heading(s, t) { const n = placeAt(s, t).now, a = Math.round((Math.atan2(n.way.x, n.way.y) * 180 / Math.PI + 360) % 360), z = Math.abs(n.way.z) > 0.3 ? n.way.z > 0 ? ", climbing" : ", descending" : ""; return `heading ${a}°${z}, ${Math.round(n.v * 149597870.7 / 86400).toLocaleString()} km/s`; }
  #bodyPanel(system, b, t) {
    const list = this.#ships(system).filter(s => placeAt(s, t).body === b.id).map(s => this.#shipRow(s, t)), coming = this.#ships(system).filter(s => this.#open(s) && placeAt(s, t).trip?.to === b.id).map(s => this.#shipRow(s, t)), au = b.kind === "jump" ? Math.abs(b.z) : b.au;
    return { id: b.id, name: b.name, kind: KINDS[b.kind], color: b.color, note: b.note, hidden: b.hidden, facts: b.facts.map(([k, v]) => ({ k, v })), text: b.text.split(/\n+/).filter(Boolean), ships: list, coming, moons: system.bodies.filter(x => x.parent === b.id).map(x => ({ key: `body:${x.id}`, name: x.name })), parent: bodyOf(system, b.parent)?.name ?? "",
      fuel: priceOf(b) ? `Fuel: ${priceOf(b).toLocaleString()} C-bills a ton` : "", thirsty: list.some(s => s.own && s.side === "company") && priceOf(b) > 0, orbit: b.kind === "jump" ? `${r2(au)} AU ${b.z < 0 ? "below" : "above"} the star` : b.parent ? `Goes round in ${r2(periodOf(system, b))} days` : `${r2(au)} AU out, round in ${Math.round(periodOf(system, b)).toLocaleString()} days`, movers: list.some(s => s.moves), chosen: list.filter(s => s.ticked).length, fight: game.user.isGM && this.#canFight(list.map(s => s.id)) };
  }
  #canFight(ids) { const l = ships().filter(s => ids.includes(s.id) && craftOf(s) && !unitDestroyed(craftOf(s))); return new Set(l.map(s => s.side)).size > 1; }
  #shipPanel(system, s, t) {
    const row = this.#shipRow(s, t), p = placeAt(s, t), day = burnOf(s), trip = row.open ? p.trip : null, near = together(system, s, t), g = thrustOf(s);
    return { ...row, sideName: SIDES[s.side], facts: this.#facts(s, t).filter(f => !["At", "Fuel"].includes(f.k)), iff: game.user.isGM && s.side !== "company", beacon: transponder(s), thrust: row.open && g > 0 ? `${r2(g)} G` : "", still: row.open && !(g > 0), perDay: day && row.own ? `${day} t a burn day` : "", near: near.map(x => this.#shipRow(x, t)), hunt: !this.#ahead && p.trip && this.#prey(s, []) ? ships().filter(x => x.system === s.system && x.id !== s.id && commandsShip(x) && x.side === "company" && thrustOf(x) > 0 && !near.some(n => n.id === x.id)).map(x => ({ id: x.id, name: nameOf(x) })) : [],
      ours: s.side === "company", fuelling: this.#fuelling(s, row.own), strain: this.#strain(s), fills: row.own && !!tonsLeft(s) && s.side === "company" ? { on: !!s.fill } : null, fight: game.user.isGM && this.#canFight([s.id, ...near.map(x => x.id)]), at: p.body ? { key: `body:${p.body}`, name: bodyOf(system, p.body)?.name ?? "?" } : null,
      trip: trip && { from: bodyOf(system, trip.from)?.name ?? "deep space", to: this.#goal(trip, t), arrive: whenText(trip.arrive), left: spanText(trip.arrive - t), done: Math.round(p.now.done * 100), doing: DOING[p.now.doing], speed: `${Math.round(p.now.v * 149597870.7 / 86400).toLocaleString()} km/s`, profile: PROFILES[trip.profile]?.label ?? "", burned: day && row.own ? `${r2(p.now.effort * day)} of ${r2(trip.effort * day)} t burned` : "" } };
  }
  #strain(s) { const a = craftOf(s), p = a ? strainPoints(a) : 0, n = strainLevel(p); return n && commandsShip(s) ? `+${n} on its crew's Piloting and Gunnery, rested in ${spanText((p - 0.25) * DAY)}` : ""; }
  #fuelling(s, own) { const o = own && !this.#ahead ? fuelOffer(s) : null; return o && o.tons && !o.why ? { text: `${o.tons} t for ${o.cost.toLocaleString()} C-bills` } : null; }
  /** What the reader knows of a ship, as lines: [{ k, v, bad }]. To the GM also what the players know. */
  #facts(s, t) {
    const a = craftOf(s), p = placeAt(s, t), k = this.#known(s, t), system = this.system, out = [], add = (key, v, bad = false) => { if (v) out.push({ k: key, v, bad }); }, far = (km) => km === null ? "" : km < 1e6 ? `${Math.max(1, Math.round(km / 1000)).toLocaleString()},000 km` : km < 1e8 ? `${(km / 1e6).toFixed(1)} million km` : `${r2(km / 149597870.7)} AU`;
    const close = ["full", "seen"].includes(k.level), open = ["full", "open"].includes(k.level);
    if (k.level !== "plume" && k.level !== "blip") add("Seen as", lookOf(s));
    if (k.level === "open") add("Known by", "its transponder");
    if (k.level === "seen") add("Known by", "radar and telescopes, close by; its transponder is off");
    if (k.level === "plume") add("Known by", "its drive plume; no transponder");
    if (k.level === "blip") add("Known", "only that something is there: no transponder, no drive plume in reach");
    if (p.trip) { if (open) { add("Course", `${bodyOf(system, p.trip.from)?.name ?? "deep space"} to ${this.#goal(p.trip, t)}, ${DOING[p.now.doing]}`); add("Arrives", `${whenText(p.trip.arrive)}, in ${spanText(p.trip.arrive - t)}`); } if (k.level !== "blip") add("Moves", this.#heading(s, t)); }
    else add("At", bodyOf(system, p.body)?.name);
    if (k.km !== null && !(p.body && k.km < 1)) add("Nearest of ours", far(k.km));
    // Its wounds: in words, as on the command bar, if the GM lets players see them.
    if (close && a && a.type !== "installation") { const doll = unitDoll(a), may = game.user.isGM || a.isOwner || game.settings.get("mech-foundry", "hudCondition") !== false; if (unitDestroyed(a)) add("Condition", "destroyed", true); else if (doll && may) { const w = worstOf(doll, 3, { numbers: false }); add("Condition", w.length ? w.join(", ") : "no damage to be seen", w.length > 0); } }
    if (commandsShip(s) && tonsLeft(s) !== null) add("Fuel", `${tonsLeft(s).toLocaleString()} t`);
    if (game.user.isGM && s.side !== "company") { const q = knownOf(system, s, t, { isGM: false }); add("Players know", s.hidden ? "nothing: it is hidden" : { open: "all of this, by its transponder", seen: "what it looks like, close by", plume: "where it heads, by its drive plume", blip: "that something is there" }[q.level]); }
    return out;
  }
  #startPlan(ids, to = "") {
    const list = ships().filter(s => ids.includes(s.id) && commandsShip(s));
    if (!list.length) return;
    this.#plan = { ids: list.map(s => s.id), to: "", profile: "priority", g: 1, cap: 0.25 }; this.#ahead = 0;
    if (to) this.#aimAt(to);
    this.render();
  }
  #course(profile = this.#plan?.profile) {
    const p = this.#plan, system = this.system, list = ships().filter(s => p?.ids.includes(s.id));
    return p?.to && list.length ? courseFor(system, list, p.to, { profile, g: p.g, cap: p.cap }) : null;
  }
  #planPanel(system) {
    const p = this.#plan, list = ships().filter(s => p.ids.includes(s.id)), at = placeAt(list[0]), places = system.bodies.filter(b => b.kind !== "belt" && b.id !== at.body).map(b => ({ value: b.id, label: b.name, selected: b.id === p.to })), preys = this.#ships(system).filter(s => this.#prey(s)).map(s => ({ value: `ship:${s.id}`, label: this.#known(s).name, selected: p.to === `ship:${s.id}` })), chase = p.to.startsWith("ship:"), course = this.#course(), limit = Math.min(...list.map(s => Math.min(thrustOf(s), craftOf(s) ? crewLimit(craftOf(s)) : Infinity)));
    const cost = course ? list.map(s => { const need = burnOf(s) * course.effort, has = tonsLeft(s); return need ? { name: nameOf(s), need: r2(need), has, short: has + 1e-6 < need } : { name: nameOf(s), free: true }; }) : [];
    return { names: list.map(nameOf).join(", "), from: at.body ? bodyOf(system, at.body)?.name : "where it is now, after braking", places, preys, chase, missed: chase && !course, limit: r2(limit), to: chase ? this.#known(ships().find(s => `ship:${s.id}` === p.to) ?? list[0]).name : bodyOf(system, p.to)?.name ?? "",
      worn: course ? list.map(s => ({ s, ...strainOn(s, course) })).filter(x => strainLevel(x.most)).map(x => { const a = strainLevel(x.most), b = strainLevel(x.end); return { name: nameOf(x.s), text: `+${a} on its rolls at the worst${b ? `, +${b} on arrival` : ", rested on arrival"}` }; }) : [], custom: p.profile === "custom", g: p.g, cap: p.cap,
      ways: profilesFor(system, game.user, chase).filter(w => w.key !== "forced" || limit > 1).map(w => { const c = this.#course(w.key); const real = (x) => w.key === "forced" ? x.replace("2 G", `${r2(Math.min(2, limit))} G`) : x; return { ...w, label: real(w.label), text: real(w.text), on: w.key === p.profile, days: c ? spanText(c.arrive - c.depart) : "", burn: c ? `${r2(c.burn)} days of thrust` : "" }; }),
      course: course && { arrive: whenText(course.arrive), long: spanText(course.arrive - course.depart), au: r2(course.au), peak: Math.round(course.peak * 149597870.7 / 86400).toLocaleString(), g: r2(chase && course.burn ? course.effort / course.burn : course.g) }, cost, short: cost.some(c => c.short), gm: game.user.isGM };
  }

  async _prepareContext() {
    const gm = game.user.isGM, system = this.system, t = clockNow() + this.#ahead * DAY, all = systems(), [kind, id] = this.#pick.split(":");
    const base = { gm, system, systems: all.map(s => ({ value: s.id, label: s.name, selected: s.id === system?.id })), many: all.length > 1, busy: clockBusy(), running: clockRuns(), steps: [["1 h", HOUR], ["8 h", 8 * HOUR], ["1 day", DAY], ["1 week", 7 * DAY]].map(([label, s]) => ({ label, s })) };
    if (!system) return base;
    const list = this.#ships(system), ship = kind === "ship" ? list.find(s => s.id === id) : null, body = kind === "body" ? bodyOf(system, id) : null, rows = list.map(s => this.#shipRow(s, t)).sort((a, b) => a.name.localeCompare(b.name));
    for (const x of [...this.#ticked]) if (!list.some(s => s.id === x)) this.#ticked.delete(x);
    return { ...base, even: this.#view.even, top: this.#view.tilt >= 89, slant: this.#view.tilt < 89, menu: this.#menu, hidden: this.#hide.size, labels: Object.entries(LABELS).map(([key, label]) => ({ key, label, on: !this.#hide.has(key) })), ahead: this.#ahead, plan: this.#plan ? this.#planPanel(system) : null, ship: !this.#plan && ship ? this.#shipPanel(system, ship, t) : null, body: !this.#plan && body ? this.#bodyPanel(system, body, t) : null, home: !this.#plan && !ship && !body,
      star: `${system.star} star, ${system.mass} Sol`, sides: Object.entries(SIDES).map(([key, label]) => ({ key, label, ships: rows.filter(r => r.side === key) })).filter(s => s.ships.length), none: !list.length,
      places: system.bodies.map(b => ({ key: `body:${b.id}`, name: b.name, kind: KINDS[b.kind], color: b.color, moon: !!b.parent, hidden: b.hidden, far: b.parent ? "" : `${r2(b.kind === "jump" ? Math.abs(b.z) : b.au)} AU` })) };
  }

  /* ---------------- The picture ---------------- */

  #sky() { return this.element?.querySelector("svg.mf-star-sky") ?? null; }
  #redraw() {
    const svg = this.#sky(), system = this.system;
    if (!svg || !system) return;
    const box = svg.getBoundingClientRect(), t = this.#time();
    if (!(box.width > 0)) return;
    svg.setAttribute("viewBox", `0 0 ${Math.round(box.width)} ${Math.round(box.height)}`);
    svg.innerHTML = drawSystem({ system, ships: this.#ships(system), t, view: { ...this.#view, w: box.width, h: box.height - this.#foot() }, pick: this.#plan ? `body:${this.#plan.to}` : this.#pick, plan: this.#course(), left: spanText, hide: this.#hide, know: (x) => this.#known(x) });
    const when = this.element.querySelector(".mf-star-when");
    if (when) when.textContent = whenText(t);
    const ahead = this.element.querySelector(".mf-star-ahead output");
    if (ahead) ahead.textContent = this.#ahead ? `+${this.#ahead} day${this.#ahead === 1 ? "" : "s"}` : "now";
  }
  /** What the bar with the clock takes off the bottom. */
  #foot() { return this.element.querySelector(".mf-star-time")?.offsetHeight ?? 0; }
  /** The clock has moved: everything goes to where it is now, for all to see. */
  travel() {
    const from = this.#shown ?? clockNow(), to = clockNow(), still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches, long = clockRuns() ? 4900 : Math.min(2600, 700 + Math.abs(to - from) / DAY * 90);
    let began = null;
    globalThis.cancelAnimationFrame(this.#frame);
    if (still || from === to || !this.rendered) { this.#shown = to; this.#redraw(); return; }
    const step = (at) => { began ??= at; const f = Math.min(1, (at - began) / long), ease = clockRuns() ? f : f < 0.5 ? 2 * f * f : 1 - (2 - 2 * f) ** 2 / 2; this.#shown = from + (to - from) * ease; this.#redraw(); if (f < 1 && this.rendered) this.#frame = requestAnimationFrame(step); };
    this.#frame = requestAnimationFrame(step);
  }
  /** Turn the map over to another view. */
  #swing(to) {
    const v = this.#view, from = { tilt: v.tilt, turn: ((v.turn + 180) % 360 + 360) % 360 - 180 };
    let began = null;
    const step = (at) => { began ??= at; const f = Math.min(1, (at - began) / 450), e = f < 0.5 ? 2 * f * f : 1 - (2 - 2 * f) ** 2 / 2; v.tilt = from.tilt + (to.tilt - from.tilt) * e; v.turn = from.turn + (to.turn - from.turn) * e; this.#redraw(); if (f < 1 && this.rendered) requestAnimationFrame(step); else { this.#keep(); this.render(); } };
    requestAnimationFrame(step);
  }
  /** This user's view is kept for the next time. */
  #keep() { clearTimeout(this.#saving); this.#saving = setTimeout(() => game.settings.set("mech-foundry", "starMapView", { tilt: Math.round(this.#view.tilt), turn: Math.round(this.#view.turn), even: this.#view.even, hide: [...this.#hide] }), 400); }
  #recall() { let v = {}; try { v = game.settings.get("mech-foundry", "starMapView") ?? {}; } catch { /* (the usual one) */ } if (Number.isFinite(v.tilt)) Object.assign(this.#view, { tilt: Math.max(5, Math.min(90, v.tilt)), turn: num(v.turn), even: !!v.even }); if (Array.isArray(v.hide)) this.#hide = new Set(v.hide); }

  /** The card by the mouse: of a ship, of those of one side at a body, or of the body. */
  #card(ev) {
    const mark = ev?.target?.closest?.("[data-mark]")?.dataset.mark, on = ev?.target?.closest?.("[data-pick]"), system = this.system, t = clockNow() + this.#ahead * DAY;
    if (!on || !system || on.dataset.pick === "star") { this.#tip?.remove(); this.#tip = null; return; }
    const [kind, id] = on.dataset.pick.split(":"), list = this.#ships(system), at = list.filter(s => placeAt(s, t).body === id), key = mark ?? on.dataset.pick;
    const ship = (s) => `<h5 class="${s.side}"><i class="sign"></i>${esc(this.#known(s, t).name)}</h5><dl>${this.#facts(s, t).map(f => `<dt>${esc(f.k)}</dt><dd class="${f.bad ? "bad" : ""}">${esc(f.v)}</dd>`).join("")}</dl>`, some = (l) => l.slice(0, 4).map(ship).join("") + (l.length > 4 ? `<p>and ${l.length - 4} more</p>` : "");
    if (this.#tip?.dataset.key !== key) {
      this.#tip?.remove();
      const b = bodyOf(system, id), fleet = on.dataset.fleet?.split(" ") ?? [], count = (side) => at.filter(s => s.side === side).length, here = Object.keys(SIDES).filter(count).map(k => `${count(k)} ${SIDES[k].toLowerCase()}`);
      const html = kind === "ship" ? some(list.filter(s => fleet.includes(s.id))) : mark ? some(at.filter(s => s.side === mark.split(":")[1])) : b ? `<h5>${esc(b.name)}</h5><p>${esc(KINDS[b.kind])}${b.parent ? ` of ${esc(bodyOf(system, b.parent)?.name)}` : ""}${b.note ? `: ${esc(b.note)}` : ""}</p>${here.length ? `<p>Ships here: ${esc(here.join(", "))}</p>` : ""}` : "";
      if (!html) { this.#tip = null; return; }
      this.#tip = Object.assign(document.createElement("div"), { className: "mf-star mf-star-tip", innerHTML: html }); this.#tip.dataset.key = key;
      document.body.append(this.#tip);
    }
    const w = this.#tip.offsetWidth, h = this.#tip.offsetHeight;
    this.#tip.style.transform = `translate(${Math.round(ev.clientX + 18 + w > window.innerWidth ? ev.clientX - w - 14 : ev.clientX + 18)}px, ${Math.round(Math.max(4, Math.min(window.innerHeight - h - 4, ev.clientY + 14)))}px)`;
  }
  #zoom(by, at = null) {
    const v = this.#view, k = Math.max(0.6, Math.min(14, v.k * by)), f = k / v.k, box = this.#sky()?.getBoundingClientRect();
    const x = at && box ? at.x - box.left - box.width / 2 : 0, y = at && box ? at.y - box.top - (box.height - this.#foot()) / 2 : 0;
    Object.assign(v, { k, x: x - (x - v.x) * f, y: y - (y - v.y) * f }); this.#redraw();
  }
  _onRender(context, options) {
    super._onRender?.(context, options);
    if (this.#shown === null) { this.#shown = clockNow(); this.#recall(); }
    const svg = this.#sky(), root = this.element;
    if (this.window?.title) this.window.title.textContent = this.title;
    if (!svg) return;
    svg.addEventListener("wheel", (ev) => { ev.preventDefault(); this.#zoom(ev.deltaY < 0 ? 1.18 : 1 / 1.18, { x: ev.clientX, y: ev.clientY }); }, { passive: false });
    svg.addEventListener("contextmenu", (ev) => ev.preventDefault());
    svg.addEventListener("pointermove", (ev) => { if (!ev.buttons) this.#card(ev); });
    svg.addEventListener("pointerleave", () => this.#card(null));
    svg.addEventListener("pointerdown", (ev) => {
      if (ev.button === 1) return;
      const v = this.#view, spin = ev.button === 2 || ev.shiftKey, start = { x: ev.clientX, y: ev.clientY, moved: false }, from = { vx: v.x, vy: v.y, tilt: v.tilt, turn: v.turn }, hit = ev.target.closest?.("[data-pick]")?.dataset.pick ?? "";
      this.#card(null);
      const move = (e) => {
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!start.moved && Math.hypot(dx, dy) < 5) return;
        start.moved = true;
        // (turning it, the near side follows the hand)
        if (spin) Object.assign(v, { turn: from.turn + dx * 0.4, tilt: Math.max(5, Math.min(90, from.tilt + dy * 0.35)) }); else Object.assign(v, { x: from.vx + dx, y: from.vy + dy });
        this.#redraw();
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); if (start.moved && spin) { this.#keep(); this.render(); } if (spin || start.moved) return; if (hit) this.#choose(hit); else if (!this.#plan && this.#pick) this.#choose(""); };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    });
    root.querySelector("[name=system]")?.addEventListener("change", (ev) => { this.#system = ev.target.value; this.#pick = ""; this.#plan = null; Object.assign(this.#view, { x: 0, y: 0, k: 1 }); this.render(); });
    root.querySelector("[name=ahead]")?.addEventListener("input", (ev) => { this.#ahead = num(ev.target.value); this.#redraw(); });
    root.querySelector("[name=ahead]")?.addEventListener("change", () => this.render());
    root.querySelector("[name=to]")?.addEventListener("change", (ev) => { this.#aimAt(ev.target.value); this.render(); });
    for (const r of root.querySelectorAll("[name=way]")) r.addEventListener("change", (ev) => { this.#plan.profile = ev.target.value; this.render(); });
    for (const k of ["g", "cap"]) root.querySelector(`[name=plan_${k}]`)?.addEventListener("change", (ev) => { this.#plan[k] = Math.max(0, num(ev.target.value)); this.render(); });
    if (game.user.isGM) {
      const stage = root.querySelector(".mf-star-stage");
      stage?.addEventListener("dragover", (ev) => ev.preventDefault());
      stage?.addEventListener("drop", (ev) => this.#dropped(ev));
    }
    this.#watch?.disconnect(); this.#watch = new ResizeObserver(() => this.#redraw()); this.#watch.observe(svg);
    this.#redraw();
  }
  #watch = null;
  _onClose(options) { super._onClose?.(options); this.#card(null); this.#watch?.disconnect(); globalThis.cancelAnimationFrame(this.#frame); this.#shown = null; this.#plan = null; }

  /* ---------------- Doing things ---------------- */

  #go(seconds) { this.#ahead = 0; return passTime(seconds, () => this.render()); }
  async #depart() {
    const p = this.#plan, c = this.#course();
    if (!c) return;
    const short = ships().filter(s => p.ids.includes(s.id) && burnOf(s) && tonsLeft(s) + 1e-6 < burnOf(s) * c.effort);
    if (short.length && game.user.isGM && !await foundry.applications.api.DialogV2.confirm({ window: { title: "Too little fuel" }, content: `<p>${esc(short.map(nameOf).join(", "))} would run dry on the way. Send ${short.length > 1 ? "them" : "it"} anyway?</p>`, rejectClose: false })) return;
    if (await send({ ids: p.ids, to: p.to, profile: p.profile, g: p.g, cap: p.cap, force: short.length > 0 })) { this.#plan = null; this.#ticked.clear(); this.#pick = `ship:${p.ids[0]}`; this.render(); }
  }
  /** Which of ours goes after it? */
  async #hunt(id) {
    const list = ships().filter(x => x.id !== id && x.system === this.system.id && x.side === "company" && commandsShip(x) && thrustOf(x) > 0);
    const pick = list.length < 2 ? [list[0]?.id] : await askForm({ title: "Intercept", label: "Plan the course", icon: "fa-solid fa-crosshairs", content: `<div class="tw-attack-dialog mf-star-form"><p>Who goes? Several have to start from one place.</p>${list.map(s => `<label class="chk"><input type="checkbox" name="s_${s.id}" /> ${esc(nameOf(s))}, ${esc(placeAt(s).trip ? "under way" : bodyOf(this.system, placeAt(s).body)?.name)}</label>`).join("")}</div>`, read: (f) => list.map(s => s.id).filter(x => f[`s_${x}`].checked) });
    if (pick?.filter(Boolean).length) this.#startPlan(pick, `ship:${id}`);
  }
  async #refuel(ids) {
    const list = ships().filter(s => ids.includes(s.id) && commandsShip(s)).map(s => ({ s, o: fuelOffer(s) })).filter(x => x.o?.tons && !x.o.why);
    if (!list.length) { ui.notifications.info("There is nothing to fill up."); return; }
    const { o } = list[0], need = list.reduce((t, x) => t + x.o.tons, 0), funds = o.company ? num(o.company.system.cbills) : null;
    const pick = await askForm({ title: `Fuel at ${o.body.name}`, label: "Take it on", icon: "fa-solid fa-gas-pump", content: `<div class="tw-attack-dialog mf-star-form"><p>${o.price.toLocaleString()} C-bills a ton. ${list.map(x => `${esc(nameOf(x.s))} has room for ${x.o.tons} t`).join(", ")}: ${Math.round(need * o.price).toLocaleString()} C-bills in all.</p>${funds === null ? "<p>No company owns it, so nobody is charged.</p>" : `<p>${esc(o.company.name)} has ${funds.toLocaleString()} C-bills.</p>`}
        <div class="form-group"><label>Tons for each, at most</label><input type="number" name="tons" min="0" step="any" placeholder="full" /></div>${game.user.isGM ? '<label class="chk"><input type="checkbox" name="free" /> Free of charge</label>' : ""}</div>`, read: (f) => ({ tons: num(f.tons.value), free: !!f.free?.checked }) });
    if (pick && await buyFuel({ ids: list.map(x => x.s.id), ...pick })) this.render();
  }
  /** Whom ships may run into, and how often (GM). */
  async #meetings() {
    const s = this.system, m = s.meet ?? { chance: 0, list: MEETINGS };
    const pick = await askForm({ title: "Encounters on the way", label: "Save", icon: "fa-solid fa-satellite-dish", content: `<div class="tw-attack-dialog mf-star-form"><p>Every day one of the company's ships is under way in this system somebody may come up. The clock stops, and a contact appears near it.</p><div class="form-group"><label>Chance for each day (%)</label><input type="number" name="chance" value="${m.chance}" min="0" max="100" step="any" /></div>
        <div class="form-group stacked"><label>Who: how often; name; neutral or enemy; what it looks like; silent (without a transponder)</label><textarea name="list" rows="9">${esc(m.list.map(x => [x.w, x.name, x.side, x.look, ...(x.iff === false ? ["silent"] : [])].join("; ")).join("\n"))}</textarea></div></div>`,
      read: (f) => ({ chance: num(f.chance.value), list: f.list.value.split("\n").map(l => l.split(";").map(x => x.trim())).filter(l => l.length > 1).map(([w, name, side, look, iff]) => ({ w: num(w), name, side, look, ...(/silent/i.test(iff ?? "") ? { iff: false } : {}) })) }) });
    if (pick) { await keepSystem({ ...s, meet: pick }); this.render(); }
  }
  async #battle(id) {
    const system = this.system, [kind, key] = this.#pick.split(":"), t = clockNow(), first = ships().find(s => s.id === (id || key)), list = (kind === "body" ? this.#ships(system).filter(s => placeAt(s, t).body === key) : first ? [first, ...together(system, first, t)] : []).filter(s => craftOf(s) && !unitDestroyed(craftOf(s)) && craftOf(s).type !== "installation");
    if (list.length < 2) { ui.notifications.warn("A battle needs ships with sheets on both sides, in one place."); return; }
    const pick = await askForm({ title: "Battle in space", label: "To the space map", icon: "fa-solid fa-burst", content: `<div class="tw-attack-dialog mf-star-form"><p>Who fights, and on which side? The ships go on the space map, each side at its edge.</p>${list.map(s => `<div class="form-group"><label>${esc(nameOf(s))}</label><select name="s_${s.id}">${opts([["1", "Ours"], ["-1", "Theirs"], ["0", "Stays out of it"]], s.side === "company" ? "1" : s.side === "enemy" ? "-1" : "0")}</select></div>`).join("")}
        ${placeAt(list[0]).trip ? `<div class="form-group"><label title="Strategic Operations p. 66: Control Rolls, with the Safe Thrust of the slowest ship for those who run and half of it for those who hunt">Does anybody run?</label><select name="run">${opts([["", "Both sides want this fight"], ["-1", "Theirs try to get away"], ["1", "Ours try to get away"]], "")}</select></div>` : ""}
        <div class="form-group"><label title="Strategic Operations p. 36">Asteroids</label><select name="rocks">${opts([["", "None"], ["few", "A few"], ["field", "A field"], ["drifting", "A field on the move"]], "")}</select></div>
        <label class="chk" title="Strategic Operations p. 52: a ship goes on the way it was going; it turns freely, and only thrust changes its course"><input type="checkbox" name="vectors" /> Ships keep their momentum (vectors)</label></div>`, read: (f) => ({ run: num(f.run?.value), rocks: f.rocks.value, vectors: f.vectors.checked, list: list.map(s => ({ id: s.id, side: num(f[`s_${s.id}`].value) })) }) });
    if (!pick) return;
    const of = (side) => pick.list.filter(x => x.side === side).map(x => list.find(s => s.id === x.id));
    if (pick.run && of(1).length && of(-1).length && await breakAway(of(pick.run), of(-pick.run))) return;
    await startBattle(pick.list, { vectors: pick.vectors, rocks: pick.rocks || null });
  }

  /** What is on the map already, and what could be. */
  #free() { const on = new Set(ships().map(s => s.uuid)); return [...game.actors].filter(a => CRAFT.includes(a.type) && !on.has(a.uuid)).sort((a, b) => a.name.localeCompare(b.name)); }
  #placeOptions(on) { return opts(this.system.bodies.filter(b => b.kind !== "belt").map(b => [b.id, b.name]), on); }
  #here() { const [kind, key] = this.#pick.split(":"); return kind === "body" && bodyOf(this.system, key)?.kind !== "belt" ? key : this.system.bodies.find(b => b.kind === "station")?.id ?? this.system.bodies.find(b => b.kind !== "belt")?.id ?? ""; }
  async #add(preset = null) {
    const free = this.#free(), at = preset?.at ?? this.#here();
    const pick = await askForm({ title: "Add to the map", label: "Add", icon: "fa-solid fa-plus", content: `<div class="tw-attack-dialog mf-star-form"><div class="form-group"><label>Ship, small craft or base</label><select name="uuid"><option value="">No sheet: only a marker</option>${opts(free.map(a => [a.uuid, a.name]), preset?.uuid ?? free[0]?.uuid)}</select></div>
        <div class="form-group marker"><label>Name</label><input type="text" name="name" placeholder="Unknown contact" /></div><div class="form-group marker"><label>Thrust (G)</label><input type="number" name="g" value="1" min="0" max="10" step="0.5" /></div>
        <div class="form-group"><label>Side</label><select name="side">${opts(Object.entries(SIDES), "neutral")}</select></div><div class="form-group"><label>Where</label><select name="at">${this.#placeOptions(at)}</select></div><div class="form-group"><label title="For players close enough to see it, besides its kind and size">What it looks like</label><input type="text" name="look" placeholder="Old hull, no markings" /></div><label class="chk"><input type="checkbox" name="iff" checked /> Its transponder is on: everybody knows who it is</label><label class="chk"><input type="checkbox" name="hidden" /> Only the GM sees it</label></div>`,
      wire: (root) => { const q = (n) => root.querySelector(`[name=${n}]`), sync = () => { const a = globalThis.fromUuidSync?.(q("uuid").value), side = a ? sideOf(a) : "neutral"; q("side").value = side; q("hidden").checked = side === "enemy"; q("iff").checked = side !== "enemy"; root.querySelectorAll(".marker").forEach(e => { e.style.display = a ? "none" : ""; }); }; q("uuid").addEventListener("change", sync); q("side").addEventListener("change", () => { q("hidden").checked = q("side").value === "enemy"; q("iff").checked = q("side").value !== "enemy"; }); sync(); },
      read: (f) => ({ uuid: f.uuid.value, name: f.name.value.trim(), g: num(f.g.value), side: f.side.value, at: f.at.value, hidden: f.hidden.checked, iff: f.iff.checked, look: f.look.value.trim().slice(0, 120) }) });
    if (!pick) return;
    const id = foundry.utils.randomID(), system = this.system.id;
    await changeShips(l => [...l, { id, system, trip: null, uuid: pick.uuid, name: pick.uuid ? "" : pick.name || "Unknown contact", g: pick.uuid ? 0 : pick.g, side: pick.side, at: pick.at, hidden: pick.hidden, iff: pick.iff, look: pick.look }]);
    this.#pick = `ship:${id}`; this.render();
  }
  /** All of a company's ships and bases that aren't on a map yet. */
  async #addCompany() {
    const on = new Set(ships().map(s => s.uuid)), companies = [...game.actors].filter(a => a.type === "company").map(c => ({ c, list: companyLocations(c).filter(a => !on.has(a.uuid)) })).filter(x => x.list.length);
    if (!companies.length) { ui.notifications.info("Every location of your companies is on a map already."); return; }
    const pick = await askForm({ title: "Add a company's ships and bases", label: "Add them", icon: "fa-solid fa-anchor", content: `<div class="tw-attack-dialog mf-star-form"><div class="form-group"><label>Company</label><select name="company">${opts(companies.map(({ c, list }) => [c.id, `${c.name}: ${list.map(a => a.name).join(", ")}`]))}</select></div><div class="form-group"><label>Where they are</label><select name="at">${this.#placeOptions(this.#here())}</select></div></div>`, read: (f) => ({ id: f.company.value, at: f.at.value }) });
    const list = companies.find(x => x.c.id === pick?.id)?.list, system = this.system.id;
    if (list) await changeShips(l => [...l, ...list.map(a => ({ id: foundry.utils.randomID(), system, trip: null, uuid: a.uuid, name: "", g: 0, side: "company", at: pick.at, hidden: false }))]);
  }
  async #dropped(ev) {
    ev.preventDefault();
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(ev), a = data?.type === "Actor" ? await fromUuid(data.uuid) : null;
    if (!a || !this.system) return;
    if (a.type === "company") return this.#addCompany();
    if (!CRAFT.includes(a.type) || a.pack) { ui.notifications.warn(a.pack ? "Import it into the world first." : "Ships, small craft and installations go on this map."); return; }
    if (ships().some(s => s.uuid === a.uuid)) { ui.notifications.info(`${a.name} is on the map already.`); return; }
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.("[data-pick^='body:']")?.dataset.pick.slice(5);
    await this.#add({ uuid: a.uuid, at: over && bodyOf(this.system, over)?.kind !== "belt" ? over : this.#here() });
  }
  /** Side, name and place of a ship, as the GM wants them. */
  async #edit(id) {
    const s = ships().find(x => x.id === id);
    if (!s || !game.user.isGM) return;
    const now = placeAt(s), all = systems();
    const pick = await askForm({ title: nameOf(s), label: "Save", icon: "fa-solid fa-check", content: `<div class="tw-attack-dialog mf-star-form">${s.uuid ? "" : `<div class="form-group"><label>Name</label><input type="text" name="name" value="${esc(s.name)}" /></div><div class="form-group"><label>Thrust (G)</label><input type="number" name="g" value="${num(s.g)}" min="0" step="0.5" /></div>`}
        <div class="form-group"><label>Side</label><select name="side">${opts(Object.entries(SIDES), s.side)}</select></div><div class="form-group"><label>What it looks like</label><input type="text" name="look" value="${esc(s.look)}" /></div><div class="form-group"><label>Put it at once</label><select name="at"><option value="">${now.trip ? "Leave it under way" : "Leave it where it is"}</option>${all.map(y => `<optgroup label="${esc(y.name)}">${opts(y.bodies.filter(b => b.kind !== "belt").map(b => [`${y.id}:${b.id}`, b.name]))}</optgroup>`).join("")}</select></div></div>`, read: (f) => ({ name: f.name?.value?.trim(), g: f.g ? num(f.g.value) : 0, side: f.side.value, at: f.at.value, look: f.look.value.trim().slice(0, 120) }) });
    if (!pick) return;
    const [sys, at] = pick.at.split(":");
    await changeShips(l => l.map(x => x.id !== id ? x : { ...x, side: pick.side, look: pick.look, ...(x.uuid ? {} : { name: pick.name || x.name, g: pick.g }), ...(at ? { system: sys, at, trip: null } : {}) }));
  }

  /* ---------------- Systems ---------------- */

  async #body(id = "") {
    const system = this.system, old = bodyOf(system, id), b = old ?? { name: "", kind: "planet", au: 1, period: 0, color: "#7fa7c9", parent: "", note: "", text: "", facts: [], z: 0 }, now = old && old.kind !== "jump" ? Math.round(angleOf(system, old, clockNow())) : Math.round(Math.random() * 359);
    const pick = await askForm({ title: old ? `Change ${old.name}` : "New body", label: "Save", icon: "fa-solid fa-globe", content: `<div class="tw-attack-dialog mf-star-form"><div class="form-group"><label>Name</label><input type="text" name="name" value="${esc(b.name)}" required /></div><div class="form-group"><label>Kind</label><select name="kind">${opts(Object.entries(KINDS), b.kind)}</select></div>
        <div class="form-group moon"><label>Goes round</label><select name="parent"><option value="">The star</option>${opts(system.bodies.filter(x => !x.parent && !["jump", "belt"].includes(x.kind) && x.id !== id).map(x => [x.id, x.name]), b.parent)}</select></div>
        <div class="form-group"><label>Distance (AU)</label><input type="number" name="au" value="${b.kind === "jump" ? Math.abs(r2(b.z)) : b.au}" min="0" step="any" /></div><div class="form-group orbit"><label>Days for one round</label><input type="number" name="period" value="${b.period || ""}" min="0" step="any" placeholder="worked out" /></div>
        <div class="form-group orbit"><label>Where it is now (degrees)</label><input type="number" name="phase" value="${now}" min="0" max="360" step="any" /></div><div class="form-group"><label>Color</label><input type="color" name="color" value="${b.color}" /></div><div class="form-group"><label title="C-bills a ton; 0: none to be had. Campaign Operations: 15,000">Fuel for sale (C-bills a ton)</label><input type="number" name="fuel" value="${priceOf(b)}" min="0" step="any" /></div><div class="form-group"><label>In a line</label><input type="text" name="note" value="${esc(b.note)}" /></div>
        <div class="form-group stacked"><label>Facts, one to a line: what: value</label><textarea name="facts" rows="4">${esc(b.facts.map(f => f.join(": ")).join("\n"))}</textarea></div><div class="form-group stacked"><label>Description</label><textarea name="text" rows="4">${esc(b.text)}</textarea></div>${old ? '<label class="chk"><input type="checkbox" name="gone" /> Remove it from the map</label>' : ""}</div>`,
      wire: (root) => { const k = root.querySelector("[name=kind]"), sync = () => root.querySelectorAll(".orbit, .moon").forEach(e => { e.style.display = k.value === "jump" ? "none" : ""; }); k.addEventListener("change", sync); sync(); },
      read: (f) => ({ gone: f.gone?.checked, name: f.name.value.trim(), kind: f.kind.value, parent: f.parent.value, au: num(f.au.value), period: num(f.period.value), now: num(f.phase.value), color: f.color.value, fuel: num(f.fuel.value), note: f.note.value, text: f.text.value, facts: f.facts.value.split("\n").map(l => { const i = l.indexOf(":"); return i > 0 ? [l.slice(0, i), l.slice(i + 1)] : null; }).filter(Boolean) }) });
    if (!pick) return;
    if (!pick.name) { ui.notifications.warn("It needs a name."); return; }
    const { gone, now: angle, ...data } = pick, body = { ...b, ...data, id: old?.id ?? "", ...(data.kind === "jump" ? { z: data.au * (b.z < 0 || /nadir/i.test(data.name) ? -1 : 1) } : {}) };
    // (the angle is asked for today, and kept for the clock's zero)
    if (data.kind !== "jump") body.phase = ((angle - 360 * (clockNow() / DAY) / periodOf(system, body)) % 360 + 360) % 360;
    const rest = system.bodies.filter(x => x.id !== old?.id);
    if (gone && rest.every(x => x.kind === "belt")) { ui.notifications.warn("A system needs at least one place to be."); return; }
    const i = old ? system.bodies.indexOf(old) : system.bodies.length;
    await keepSystem({ ...system, bodies: gone ? rest : [...rest.slice(0, i), body, ...rest.slice(i)] });
    if (gone) this.#pick = "";
    this.render();
  }
  #starForm(s) { return `<div class="tw-attack-dialog mf-star-form"><div class="form-group"><label>Name</label><input type="text" name="name" value="${esc(s.name)}" required /></div><div class="form-group"><label>Class of its star</label><select name="star">${opts(STARS.map(x => [x.key, x.key]), s.star)}</select></div><div class="form-group"><label>Its mass (Sol)</label><input type="number" name="mass" value="${s.mass}" min="0.05" step="any" /></div>
      <label class="chk" title="Off: only the GM can send ships so. At 1 G all the way most systems are crossed in days."><input type="checkbox" name="full" ${s.full ? "checked" : ""} /> Players may burn all the way, or at their own figures</label></div>`; }
  #readStar = (f) => ({ name: f.name.value.trim(), star: f.star.value, mass: num(f.mass.value), full: f.full.checked });
  async #star() {
    const s = this.system, pick = await askForm({ title: `The ${s.name} system`, label: "Save", icon: "fa-solid fa-sun", content: this.#starForm(s), read: this.#readStar });
    if (pick) { await keepSystem({ ...s, ...pick, color: pick.star === s.star ? s.color : "", id: s.id }); this.render(); }
  }
  async #make() {
    const pick = await askForm({ title: "New star system", label: "Make it", icon: "fa-solid fa-sun", content: this.#starForm({ name: "", star: "G2", mass: 1, full: true }), read: this.#readStar });
    if (!pick?.name) return;
    const s = blankSystem(pick.name, pick.star);
    if (systemOf(s.id)) { ui.notifications.warn("There is a system of that name already."); return; }
    this.#system = (await keepSystem({ ...s, mass: pick.mass, full: pick.full })).id; this.#pick = ""; this.render();
  }
  #load() {
    const f = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
    f.addEventListener("change", async () => {
      try {
        const s = cleanSystem(JSON.parse(await f.files[0].text()));
        if (systemOf(s.id) && !await foundry.applications.api.DialogV2.confirm({ window: { title: "Replace the system" }, content: `<p>There is a ${esc(s.name)} system already. Put this one in its place? Ships stay where they are.</p>`, rejectClose: false })) return;
        await keepSystem(s); this.#system = s.id; this.#pick = ""; this.render(); ui.notifications.info(`${s.name}: ${s.bodies.length} bodies.`);
      } catch (e) { ui.notifications.error(`That file couldn't be read: ${e.message}`); }
    });
    f.click();
  }
  #save() { const s = this.system; foundry.utils.saveDataToFile(JSON.stringify(s, null, 2), "application/json", `${s.id}-system.json`); }
}

/** Open the map, on a ship or body if one is given. */
export function openStarMap(pick = "", system = "") { const app = StarMap.instance ??= new StarMap(); if (pick) app.show(pick, system); else app.render({ force: true }); return app; }
/** Open it on an actor's ship. */
export function openShipOnMap(actor) { const s = ships().find(x => x.uuid === actor?.uuid); return s ? openStarMap(`ship:${s.id}`, s.system) : openStarMap(); }

export function registerStarMap() {
  game.settings.register("mech-foundry", "starMapView", { scope: "client", config: false, type: Object, default: {} });
  let timer = 0;
  const redraw = () => { clearTimeout(timer); timer = setTimeout(() => { if (StarMap.instance?.rendered) StarMap.instance.render(); }, 100); };
  for (const h of ["mechFoundryStars", "updateActor", "deleteActor"]) Hooks.on(h, redraw);
  Hooks.on("updateWorldTime", () => { if (StarMap.instance?.rendered) { StarMap.instance.travel(); redraw(); } });
  Hooks.on("getSceneControlButtons", (controls) => {
    const tools = controls?.tokens?.tools;
    if (tools) tools.mfStarMap = { name: "mfStarMap", title: "MECHFOUNDRY.StarMap", icon: "fa-solid fa-sun", order: Object.keys(tools).length, button: true, onChange: () => openStarMap() };
  });
}
