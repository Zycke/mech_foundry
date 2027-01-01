/**
 * The ships of a star system (star-course.mjs): who is where, who is under way, and what the clock does to them.
 *
 * World settings: `starSystems` [system], and `starShips`, [{ id, uuid (its actor, or '' for a mere marker), name, side: 'company' | 'neutral' | 'enemy', system, at (a body's id,
 * or '' under way), trip (a course of star-course.mjs, with `burned`: how much of its effort is paid in fuel), hidden (only the GM sees it), g (a marker's thrust), iff (its
 * transponder: on or off; left out, only an enemy's is off), look (what it looks like close by, in a few words) }].
 * A trip may have `chase` (the id of a ship it goes for: on meeting it flies alongside, on that ship's trip, `beside`) and `meets` (when it will run into somebody). `fill`: it
 * fills up by itself where it arrives. `passing`: traffic that leaves the map when it arrives.
 * Only GMs write them. A player sends the ships they own through the GM's client. As time passes the active GM's client takes the fuel from the tanks, brings ships in that
 * have arrived, and says so in the chat.
 */
import { bodyAt, bodyOf, catchUp, cleanSystem, divert, drifting, gap, MEETINGS, PROFILES, plot, priceOf, tripAt } from "./star-course.mjs";
import { registerRelayHandler, relayAsk } from "./gm-relay.mjs";
import { fuelData, fuelHeld, fuelTank, fuelType, safeThrust, tracksFuel } from "./tw-aero.mjs";
import { clockNow, whenText } from "./tw-clock.mjs";
import { companiesOf } from "./locations.mjs";
import { drifter } from "./tw-air.mjs";
import { chance, anyOf } from "./dice.mjs";
import { controlRoll } from "./tw-aero-flight.mjs";
import { crewLimit, protectedCrew, strainAfter, strainPoints } from "./tw-strain.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
const read = (k) => { try { const l = game.settings.get("mech-foundry", k); return Array.isArray(l) ? l : []; } catch { return []; } };
export const SIDES = { company: "Company", neutral: "Neutral", enemy: "Enemy" };
export const CRAFT = ["naval_ship", "small_craft", "installation"];

export const systems = () => read("starSystems");
export const systemOf = (id) => systems().find(s => s.id === id) ?? null;
/** The ships a user may see. */
export const ships = (user = game.user) => read("starShips").filter(s => user?.isGM || !s.hidden);
export const craftOf = (ship) => ship?.uuid ? globalThis.fromUuidSync?.(ship.uuid) ?? null : null;
export const nameOf = (ship) => craftOf(ship)?.name ?? ship.name ?? "Ship";
/** May a user send it somewhere: the GM any, others what they own, if it is the company's. */
export const commandsShip = (ship, user = game.user) => !!user?.isGM || (ship.side === "company" && !ship.hidden && !!craftOf(ship)?.testUserPermission?.(user, "OWNER"));

let writing = Promise.resolve();
/** Change one of the two lists (GM), one after another: `fn` gets a copy and returns the new one. */
function change(key, fn) { return writing = writing.catch(() => {}).then(async () => { const next = await fn(foundry.utils.deepClone(read(key))); if (next) await game.settings.set("mech-foundry", key, next); }); }
export const changeShips = (fn) => change("starShips", fn);
export const changeSystems = (fn) => change("starSystems", fn);
/** Add a system, or put it in the place of the one with the same id. Ships at bodies it no longer has are left at its first one. */
export async function keepSystem(raw) {
  const s = cleanSystem(raw);
  await changeSystems(l => l.some(x => x.id === s.id) ? l.map(x => x.id === s.id ? s : x) : [...l, s]);
  const first = s.bodies.find(b => b.kind !== "belt")?.id ?? "";
  await changeShips(l => { let any = false; for (const x of l) { if (x.system === s.id && x.at && !bodyOf(s, x.at)) { x.at = first; any = true; } if (x.system === s.id && x.trip && !bodyOf(s, x.trip.to)) { x.at = first; x.trip = null; any = true; } } return any ? l : null; });
  return s;
}

/* ---------------- What they can do ---------------- */

/** Its greatest thrust in G (2 points of thrust are 1 G): none for stations, bases and JumpShips, which only keep their station. */
export function thrustOf(ship) {
  const a = craftOf(ship);
  if (!a) return Math.max(0, ship.uuid ? 0 : num(ship.g));
  return a.type === "installation" || drifter(a) || unitDestroyed(a) ? 0 : safeThrust(a.system) / 2;
}
/** Tons of fuel a burn day (Strategic Operations p. 32; 1.84 for a small craft), or 0 when it isn't counted. */
export const burnOf = (ship) => { const a = craftOf(ship); return !a || !tracksFuel(a.system) ? 0 : a.type === "small_craft" ? 1.84 : Math.max(0, num(a.system.movement?.tonsBurnDay)); };
/** Tons left in its tank, or null. */
export const tonsLeft = (ship) => { const a = craftOf(ship); return a && tracksFuel(a.system) ? Math.floor(fuelHeld(a.system) / fuelType(a.system).perTon * 100) / 100 : null; };
/** Where a ship is at a time: { body } or { pos, trip, now }. `body`: a body's id. */
export function placeAt(ship, t = clockNow(), deep = 0) {
  if (!ship.trip) return { body: ship.at, trip: null, now: null };
  if (t < ship.trip.arrive) return { body: "", trip: ship.trip, now: tripAt(ship.trip, t) };
  // One that has caught another by then goes where that one goes.
  const prey = ship.trip.chase && deep < 4 ? read("starShips").find(s => s.id === ship.trip.chase) : null;
  return prey ? placeAt(prey, t, deep + 1) : { body: ship.trip.to, trip: null, now: null };
}
export const posAt = (system, ship, t = clockNow()) => { const p = placeAt(ship, t); return p.now?.pos ?? bodyAt(system, p.body, t); };
/** Those close enough to fight: at the same body, or within a few thousand seconds' flight in the dark between them. */
export function together(system, ship, t = clockNow(), list = ships()) {
  const here = placeAt(ship, t), at = posAt(system, ship, t);
  return list.filter(s => s.system === ship.system && s.id !== ship.id && (here.body ? placeAt(s, t).body === here.body : !placeAt(s, t).body && gap(posAt(system, s, t), at) < 0.004));
}

/** What a profile means for some ships going together: the slowest sets the thrust. { g, cap } or null when one of them can't move. */
export function pace(list, profile = "priority", own = {}) {
  const most = Math.min(...list.map(s => Math.min(thrustOf(s), craftOf(s) ? crewLimit(craftOf(s)) : Infinity))), p = PROFILES[profile] ?? PROFILES.priority;
  if (!(most > 0)) return null;
  return profile === "custom" ? { g: Math.max(0.05, Math.min(most, num(own.g) || 1)), cap: Math.max(0, num(own.cap)) } : { g: Math.min(most, p.g), cap: p.cap };
}
/** The course for some ships from where the first of them is: a course of star-course.mjs. */
export function courseFor(system, list, to, { profile = "priority", g, cap, t = clockNow() } = {}) {
  const how = pace(list, profile, { g, cap }), at = placeAt(list[0], t);
  if (!how) return null;
  // To a ship under way: to where it will be, at its speed.
  if (String(to).startsWith("ship:")) {
    const prey = ships({ isGM: true }).find(s => `ship:${s.id}` === to), trip = prey && placeAt(prey, t).trip, now = at.now, still = { x: 0, y: 0, z: 0 };
    const c = trip ? catchUp(at.trip ? now.pos : bodyAt(system, at.body, t), at.trip ? { x: now.way.x * now.v, y: now.way.y * now.v, z: now.way.z * now.v } : still, trip, t, how) : null;
    return c && { ...c, chase: prey.id };
  }
  if (!bodyOf(system, to)) return null;
  return at.trip ? divert(system, at.trip, to, t, how) : plot(system, at.body, to, t, how);
}
/** The profiles a user can pick in this system. After a ship (`chase`) there is no coasting: thrust all the way, at 1 G, 2 G or as they like. */
export const profilesFor = (system, user = game.user, chase = false) => Object.entries(PROFILES).filter(([k]) => chase ? ["full", "forced", "custom"].includes(k) : user?.isGM || system.full || !["full", "custom"].includes(k))
  .map(([k, p]) => ({ key: k, ...p, ...(chase ? { label: { full: "At 1 G", forced: "At 2 G" }[k] ?? p.label, text: { full: "The crew at ease", forced: "Sooner there, and hard on the crew" }[k] ?? "Any thrust" } : {}) }));
/** What a course does to a crew: { most (points at its worst), end (points on arrival) }. */
export function strainOn(ship, course, t = clockNow()) {
  const a = craftOf(ship), g = course.g; let p = a ? strainPoints(a, t) : 0, most = p;
  if (!a) return { most: 0, end: 0 };
  const rest = Math.max(0, course.days - course.burn), safe = protectedCrew(a), push = course.chase && course.burn ? course.effort / course.burn : g;
  for (const o of [{ burn: course.burn / 2 }, { rest }, { burn: course.burn / 2 }]) { p = strainAfter(p, { ...o, g: push, safe }); most = Math.max(most, p); }
  return { most, end: p };
}

/* ---------------- What is known of a contact ---------------- */

const AU = 149597870.7;
/** Strategic Operations pp. 105-107: a drive plume is found on 5+, 1 harder for every 5 million km, so up to 35; radar reaches 100,000 km. */
export const PLUME_KM = 35e6, RADAR_KM = 1e5;
export const transponder = (ship) => ship.iff ?? ship.side !== "enemy";
/** The company's nearest eyes on it: { km, here (at the same body) }. Ships with working sensors, and at a body its people there. */
function watchers(system, ship, t) {
  const at = posAt(system, ship, t), body = placeAt(ship, t).body, own = read("starShips").filter(s => s.side === "company" && s.system === ship.system && s.id !== ship.id && !(craftOf(s) && unitDestroyed(craftOf(s))));
  const ships = own.filter(s => craftOf(s)?.type !== "installation" && num(craftOf(s)?.system.crits?.sensors) < 3);
  return { km: Math.min(Infinity, ...ships.map(s => gap(posAt(system, s, t), at) * AU)), here: !!body && own.some(s => placeAt(s, t).body === body) };
}
/**
 * What a user knows of a ship: { level, name, km }. 'full': it is theirs, or they are the GM. 'open': its transponder tells who it is and where it goes. 'seen': close enough
 * for radar and telescopes, its kind, size and damage. 'plume': it is under thrust, within reach of a ship's plume detectors: heading, speed, distance. 'blip': no more than
 * where it is. (The hourly Detection Checks aren't rolled: over hours and days a ship finds what it can find.)
 */
export function knownOf(system, ship, t = clockNow(), user = game.user) {
  if (user?.isGM || ship.side === "company") return { level: "full", name: nameOf(ship), km: null };
  const { km, here } = watchers(system, ship, t), now = placeAt(ship, t).now, far = Number.isFinite(km) ? km : null;
  if (transponder(ship)) return { level: "open", name: nameOf(ship), km: far };
  const level = here || km <= RADAR_KM ? "seen" : now && now.doing !== "coast" && km <= PLUME_KM ? "plume" : "blip";
  return { level, name: "Unknown contact", km: far };
}
const KIND = { dropship_spheroid: "Spheroid DropShip", dropship_aerodyne: "Aerodyne DropShip", jumpship: "JumpShip", warship: "WarShip", station: "Space station" };
/** Its kind and size, as they can be seen: "Aerodyne DropShip, 1,900 t". */
export function lookOf(ship) { const a = craftOf(ship), kind = !a ? "" : a.type === "small_craft" ? "Small craft" : a.type === "installation" ? "Base" : KIND[a.system.shipType] ?? "Ship"; return [kind, num(a?.system.tonnage) ? `${num(a.system.tonnage).toLocaleString()} t` : "", ship.look ?? ""].filter(Boolean).join(", "); }

/* ---------------- Orders ---------------- */

/** Send ships off: { ids, to, profile, g, cap, force (GM: with too little fuel) }. True when they are under way. */
export async function send(order) {
  if (game.user.isGM) { try { await depart(order, game.user); return true; } catch (e) { ui.notifications.warn(e.message); return false; } }
  const r = await relayAsk("starOrder", order);
  if (!r.ok) ui.notifications.warn(r.error ?? "The GM's client didn't take the order.");
  return r.ok;
}
async function depart({ ids = [], to = "", fill: toggle = false, profile = "priority", g, cap, force = false }, user) {
  const now = clockNow(), list = ships({ isGM: true }).filter(s => ids.includes(s.id)), system = systemOf(list[0]?.system), prey = to.startsWith("ship:") ? ships({ isGM: true }).find(s => `ship:${s.id}` === to) : null, goal = prey ? { name: knownOf(system, prey, now, user).name, kind: "ship" } : bodyOf(system, to);
  if (toggle) { if (!list.length || list.some(s => !commandsShip(s, user))) throw new Error("Only ships of your own."); await changeShips(l => l.map(s => ids.includes(s.id) ? { ...s, fill: !s.fill } : s)); return; }
  if (prey && (ids.includes(prey.id) || prey.system !== system.id || (prey.hidden && !user.isGM) || knownOf(system, prey, now, user).level === "blip")) throw new Error("Nobody knows where that one is going.");
  if (prey && !placeAt(prey, now).trip) throw new Error(`${goal.name} isn't under way: send them to where it is.`);
  if (!list.length || !goal || goal.kind === "belt" || (goal.hidden && !user.isGM)) throw new Error("That ship or destination is gone.");
  if (list.some(s => !commandsShip(s, user))) throw new Error("Only ships of your own.");
  if (!profilesFor(system, user, !!prey).some(p => p.key === profile)) throw new Error("The GM hasn't opened that way of travelling in this system.");
  const at = placeAt(list[0], now), one = (s) => { const p = placeAt(s, now); return p.body ? p.body === at.body : !at.body && p.trip.to === at.trip.to && p.trip.depart === at.trip.depart; };
  if (!list.every(one)) throw new Error("They aren't in one place.");
  if (at.body === to || (!at.body && !prey && !at.trip.chase && at.trip.to === to && at.trip.cap === pace(list, profile, { g, cap })?.cap)) throw new Error(at.body ? "They are there already." : "They are on their way there already.");
  const still = list.find(s => !(thrustOf(s) > 0));
  if (still) throw new Error(`${nameOf(still)} can't cross the system under its own thrust.`);
  const course = courseFor(system, list, to, { profile, g, cap, t: now });
  if (!course) throw new Error(prey ? `They can't catch ${goal.name} before it arrives.` : "There is no way there.");
  const dry = list.filter(s => burnOf(s) && tonsLeft(s) + 1e-6 < burnOf(s) * course.effort);
  if (dry.length && !(force && user.isGM)) throw new Error(`Not enough fuel: ${dry.map(s => `${nameOf(s)} has ${tonsLeft(s)} t and needs ${tons(burnOf(s) * course.effort)} t`).join("; ")}.`);
  await settle(now); // (what has been burned on the old course is paid)

  const meets = list.some(s => s.side === "company") ? meeting(system, course) : 0;
  await changeShips(l => rechase(system, l.map(s => ids.includes(s.id) ? { ...s, at: "", trip: { ...course, from: at.body || course.from, profile, burned: 0, ...(meets ? { meets } : {}) } } : s), ids, now));
  await tell(list, `${names(list)} ${list.length > 1 ? "leave" : "leaves"} ${at.body ? bodyOf(system, at.body)?.name ?? "" : "the old course"} ${prey ? `to meet ${goal.name}, and will be there` : `for ${goal.name}: ${PROFILES[profile].label.toLowerCase()}, arriving`} ${whenText(course.arrive)}.`);
}
const tons = (n) => Math.round(n * 100) / 100, names = (l) => l.length > 3 ? `${l.length} ships` : l.map(nameOf).join(", ");
/** A line in the chat; only to the GMs while one of them is hidden, or nobody can tell who it is. */
async function tell(list, line) {
  const secret = list.some(s => s.hidden || (s.side !== "company" && !transponder(s)));
  await ChatMessage.create({ content: `<div class="mech-foundry chat-card"><h3><i class="fas fa-satellite"></i> System map</h3><div class="roll-details"><div>${esc(line)}</div></div></div>`, ...(secret ? { whisper: [...game.users].filter(u => u.isGM).map(u => u.id) } : {}) });
}

/** Those who are after ships that have just changed their course (`ids`) change theirs; who can't catch them any more goes where they go. */
function rechase(system, list, ids, now, depth = 0) {
  if (depth > 4) return list;
  const after = list.filter(s => s.trip && (ids.includes(s.trip.chase) || ids.includes(s.trip.beside)) && !ids.includes(s.id));
  if (!after.length) return list;
  const next = list.map(s => {
    if (!after.includes(s)) return s;
    const prey = list.find(x => x.id === (s.trip.chase ?? s.trip.beside)), n = tripAt(s.trip, now), to = placeAt(prey, now), g = s.trip.chase ? Math.max(0.05, s.trip.g) : Math.min(1, thrustOf(s) || 1);
    const c = to.trip ? catchUp(n.pos, { x: n.way.x * n.v, y: n.way.y * n.v, z: n.way.z * n.v }, to.trip, now, { g }) : null, trip = c ? { ...c, chase: prey.id } : divert(system, { ...s.trip, g, cap: 0.25 }, to.trip?.to ?? to.body, now, { g: Math.min(1, g), cap: 0.25 });
    return { ...s, trip: { ...trip, from: s.trip.from, profile: s.trip.profile, burned: 0 } };
  });
  return rechase(system, next, after.map(s => s.id), now, depth + 1);
}

/* ---------------- Fuel ---------------- */

/** What it would take to fill up where a ship is: { tons, price (a ton), cost, body, company (who pays), why }, or null for what has no tank. */
export function fuelOffer(ship, t = clockNow()) {
  const a = craftOf(ship), body = bodyOf(systemOf(ship.system), placeAt(ship, t).body);
  if (!a || !tracksFuel(a.system)) return null;
  const tons = Math.ceil(Math.max(0, fuelTank(a.system) - fuelHeld(a.system)) / fuelType(a.system).perTon * 100 - 1e-6) / 100, price = priceOf(body), company = companiesOf(a)[0] ?? null;
  return { tons, price, cost: Math.round(tons * price), body, company, why: !body ? "It is under way." : !price ? `There is no fuel to be had at ${body.name}.` : !tons ? "Its tank is full." : "" };
}
/** Buy fuel: { ids, tons (each, at most; 0: full), free (GM) }. */
export async function buyFuel(order) {
  if (game.user.isGM) { try { await fill(order, game.user); return true; } catch (e) { ui.notifications.warn(e.message); return false; } }
  const r = await relayAsk("starFuel", order);
  if (!r.ok) ui.notifications.warn(r.error ?? "The GM's client didn't take the order.");
  return r.ok;
}
async function fill({ ids = [], tons: most = 0, free = false }, user) {
  const list = ships({ isGM: true }).filter(s => ids.includes(s.id));
  if (!list.length || list.some(s => !commandsShip(s, user))) throw new Error("Only ships of your own.");
  const { changeCBills } = await import("./shared-writes.mjs"), lines = [], no = [];
  for (const s of list) {
    const o = fuelOffer(s), a = craftOf(s), gift = free && user.isGM;
    if (!o || (o.why && !(gift && o.tons))) { no.push(`${nameOf(s)}: ${o?.why ?? "it has no tank."}`); continue; }
    const funds = o.company && !gift ? num(o.company.system.cbills) : Infinity, want = most > 0 ? Math.min(most, o.tons) : o.tons, got = Math.floor(Math.min(want, gift ? want : funds / o.price) * 100 + 1e-6) / 100;
    if (!(got > 0)) { no.push(`${o.company.name} can't pay for fuel.`); continue; }
    const cost = gift || !o.company ? 0 : Math.round(got * o.price);
    if (cost && !await changeCBills(o.company, -cost, `Fuel for ${nameOf(s)}, ${got} t${o.body ? ` at ${o.body.name}` : ""}`)) continue;
    await a.update(fuelData(a.system, Math.min(fuelTank(a.system), fuelHeld(a.system) + got * fuelType(a.system).perTon)));
    lines.push(`${nameOf(s)} takes on ${got} t of fuel${cost ? ` for ${cost.toLocaleString()} C-bills` : ""}${got < want ? `: no more money for the other ${tons(want - got)} t` : ""}.`);
  }
  if (lines.length) await tell(list, lines.join(" "));
  if (!lines.length) throw new Error(no.join(" "));
}

/* ---------------- Whom they meet ---------------- */

/** When somebody crosses a course (a time), by the system's chance for each day, or 0. Not in the first and last hours: there they are in port. */
function meeting(system, course) {
  const p = num(system.meet?.chance) / 100;
  if (!(p > 0)) return 0;
  for (let t = course.depart + 21600; t < course.arrive - 21600; t += 86400) if (chance() < p) return Math.round(Math.min(course.arrive - 21600, t + chance() * 86400));
  return 0;
}
/** The next time something happens to the company's ships that the clock should stop for, after `from` and up to `to`, or null. */
export function nextMeeting(from, to) { const l = read("starShips").map(s => num(s.trip?.meets)).filter(t => t > from && t <= to); return l.length ? Math.min(...l) : null; }
/** Somebody is there: a contact some millions of km off, on its own way. */
async function meet(lead, t) {
  const system = systemOf(lead.system), list = system.meet?.list?.length ? system.meet.list : MEETINGS, all = list.reduce((n, m) => n + m.w, 0);
  let k = chance() * all; const who = list.find(m => (k -= m.w) < 0) ?? list[0], at = tripAt(lead.trip, t).pos, a = chance() * 2 * Math.PI, far = 0.02 + chance() * 0.08, pos = { x: at.x + Math.cos(a) * far, y: at.y + Math.sin(a) * far, z: num(at.z) };
  const goal = anyOf(system.bodies.filter(b => b.kind !== "belt" && b.id !== lead.trip.to && !b.hidden)) ?? bodyOf(system, lead.trip.to), id = foundry.utils.randomID();
  await changeShips(l => [...l, { id, uuid: "", name: who.name, side: who.side, system: system.id, at: "", trip: { ...drifting(system, pos, goal.id, t), profile: "commercial", burned: 0 }, hidden: false, g: 1, look: who.look, passing: true, ...(who.iff === false ? { iff: false } : {}) }]);
  const line = (gm) => `On the way to ${bodyOf(system, lead.trip.to)?.name ?? "their destination"}, ${whenText(t)}: ${gm || who.iff !== false ? `${who.name} (${who.look || SIDES[who.side].toLowerCase()})` : "an unknown contact without a transponder"} comes up ${Math.round(far * AU / 1e5) / 10} million km from ${nameOf(lead)}.`;
  const card = (x) => `<div class="mech-foundry chat-card"><h3><i class="fas fa-satellite-dish"></i> System map</h3><div class="roll-details"><div>${esc(x)}</div></div></div>`;
  await ChatMessage.create({ content: card(line(false)) });
  if (who.iff === false) await ChatMessage.create({ content: card(line(true)), whisper: [...game.users].filter(u => u.isGM).map(u => u.id) });
  return id;
}

/* ---------------- As time passes ---------------- */

/** The fuel burned so far, what it does to the crews, and those who have arrived by `t` (the active GM's client). Returns { came, met (ships that have caught another) }. */
async function settle(t) {
  const list = read("starShips"), due = list.filter(s => s.trip && (t >= s.trip.arrive || tripAt(s.trip, t).effort - num(s.trip.burned) > 0.02));
  if (!due.length) return { came: [], met: [] };
  const paid = new Map();
  for (const s of due) {
    const effort = tripAt(s.trip, t).effort, more = Math.max(0, effort - num(s.trip.burned)), a = craftOf(s), day = burnOf(s), end = Math.min(t, s.trip.arrive), push = s.trip.chase && s.trip.burn ? s.trip.effort / s.trip.burn : s.trip.g;
    paid.set(s.id, Math.max(effort, num(s.trip.burned)));
    if (!a || !more) continue;
    // Days of thrust since the last time, and what was left of the time for rest.
    const burn = more / Math.max(0.01, push), since = num(s.trip.seen) || s.trip.depart, was = strainPoints(a, since), now = strainAfter(was, { burn, rest: Math.max(0, (end - since) / 86400 - burn), g: push, safe: protectedCrew(a) });
    await a.update({ ...(day ? fuelData(a.system, fuelHeld(a.system) - more * day * fuelType(a.system).perTon) : {}), ...(push > 1 || a.flags?.["mech-foundry"]?.strain ? { "flags.mech-foundry.strain": { p: Math.round(now * 1000) / 1000, t: end } } : {}) });
  }
  const over = due.filter(s => t >= s.trip.arrive), met = [], came = over.filter(s => !s.trip.chase);
  await changeShips(l => {
    const next = l.map(s => !paid.has(s.id) || !s.trip ? s : t < s.trip.arrive ? { ...s, trip: { ...s.trip, burned: paid.get(s.id), seen: t } } : s.trip.chase ? s : s.passing ? null : { ...s, at: s.trip.to, trip: null }).filter(Boolean);
    // Who has caught up flies along with the other from here.
    return next.map(s => {
      if (!s.trip?.chase || t < s.trip.arrive) return s;
      const prey = l.find(x => x.id === s.trip.chase), at = s.trip.arrive, with_ = prey?.trip && at < prey.trip.arrive ? prey.trip : null;
      if (!with_) return { ...s, at: prey?.trip?.to ?? prey?.at ?? s.trip.to, trip: null };
      met.push({ ship: s, prey, t: at });
      if (t >= with_.arrive) return { ...s, at: with_.to, trip: null };
      const { chase, beside, meets, ...rest } = with_; void chase; void beside; void meets;
      return { ...s, trip: { ...rest, beside: prey.id, burned: tripAt(with_, at).effort, seen: at } };
    });
  });
  return { came, met };
}
let running = Promise.resolve();
export function tickShips() {
  if (!game.users?.activeGM?.isSelf) return running;
  return running = running.then(async () => {
    let told = false;
    const now = clockNow();
    // Whom they have met on the way, before anything else happens to them.
    for (const s of read("starShips").filter(x => num(x.trip?.meets) && x.trip.meets <= now)) { const t = s.trip.meets; if (!read("starShips").find(x => x.id === s.id)?.trip?.meets) continue; await changeShips(l => l.map(x => x.trip?.meets === t && x.system === s.system ? { ...x, trip: { ...x.trip, meets: 0 } } : x)); if (t < s.trip.arrive) { await meet(s, t); told = true; } }
    const { came, met } = await settle(now);
    for (const { ship, prey, t } of met) { await tell([ship], `${nameOf(ship)} has caught up with ${ship.side === "company" ? knownOf(systemOf(ship.system), prey, t, { isGM: false }).name : nameOf(prey)}, ${whenText(t)}, and flies alongside.`); told = true; }
    // Those who came in together are told of together.
    const groups = new Map(); for (const s of came) { if (s.passing) continue; const k = `${s.system}|${s.trip.to}|${s.trip.arrive}|${s.hidden}`; groups.set(k, [...(groups.get(k) ?? []), s]); }
    for (const l of groups.values()) { const s = l[0]; await tell(l, `${names(l)} ${l.length > 1 ? "have" : "has"} arrived at ${bodyOf(systemOf(s.system), s.trip.to)?.name ?? "the destination"}, ${whenText(s.trip.arrive)}.`); }
    for (const s of came.filter(x => x.fill && !x.passing && fuelOffer({ ...x, at: x.trip.to, trip: null })?.tons && !fuelOffer({ ...x, at: x.trip.to, trip: null }).why)) await fill({ ids: [s.id] }, game.user).catch(e => tell([s], e.message));
    if (came.length || told) Hooks.callAll("mechFoundryDates", came); // (a clock that runs by itself stops)
  }).catch(e => { console.error("Mech Foundry | system map", e); });
}
/** Arrivals the user may know of, after `from` and up to `to`: [{ t, text }], for the calendar. */
export const arrivals = (from, to) => ships().filter(s => s.trip && (game.user?.isGM || s.side === "company" || transponder(s)) && s.trip.arrive > from && s.trip.arrive <= to).map(s => ({ t: s.trip.arrive, text: `${nameOf(s)} arrives at ${bodyOf(systemOf(s.system), s.trip.to)?.name ?? "its destination"}`, secret: !!s.hidden || (s.side !== "company" && !transponder(s)) }));
export const nextArrival = () => { const l = ships().filter(s => s.trip && s.trip.arrive > clockNow()).map(s => s.trip.arrive); return l.length ? Math.min(...l) : null; };
/** Where an actor is, in a few words, or ''. */
export function whereabouts(actor) {
  const s = ships().find(x => x.uuid === actor?.uuid), system = systemOf(s?.system);
  if (!s || !system) return "";
  const p = placeAt(s);
  return p.trip ? `on its way to ${bodyOf(system, p.trip.to)?.name ?? "?"}, there ${whenText(p.trip.arrive)}` : `at ${bodyOf(system, p.body)?.name ?? "?"}, ${system.name}`;
}
/** The side an actor is on, to begin with. */
export const sideOf = (actor) => companiesOf(actor).length ? "company" : num(actor?.prototypeToken?.disposition) < 0 ? "enemy" : "neutral";

/* ---------------- Battles ---------------- */

/**
 * One side tries to get away before it comes to a fight (Strategic Operations p. 66): Control Rolls, with the Safe Thrust of the slowest ship for those who run and half of it
 * for those who hunt. The better margin has its way, the hunters' if they are alike. True when they are gone.
 */
export async function breakAway(runners, hunters) {
  const side = async (list, run, rolls) => { const crew = list.map(craftOf).filter(Boolean).sort((a, b) => safeThrust(a.system) - safeThrust(b.system))[0], bonus = Math.floor(safeThrust(crew.system) / (run ? 1 : 2)), r = await controlRoll(crew, run ? "Break contact" : "Intercept", [{ label: `Safe Thrust of the slowest${run ? "" : ", halved"}`, value: -bonus }], rolls); return { crew, r, margin: -num(r.mof) }; };
  const rolls = [], a = await side(runners, true, rolls), b = await side(hunters, false, rolls), gone = a.margin > b.margin, { postCard } = await import("./tw-falls.mjs");
  await postCard(a.crew, "Breaking contact", { results: [a.r, b.r], notes: [`Margins ${a.margin} and ${b.margin}: ${gone ? `${names(runners)} ${runners.length > 1 ? "get" : "gets"} away` : `${names(hunters)} ${hunters.length > 1 ? "hold" : "holds"} them: it comes to a fight`}.`], icon: "fa-shuttle-space" }, rolls);
  return gone;
}

/** A battle on the space map (GM): [{ id, side: 1 | -1 }]. Returns whether it has begun. */
export async function startBattle(list, { vectors = false, rocks = null } = {}) {
  const crews = list.map(x => ({ ...x, actor: craftOf(ships().find(s => s.id === x.id)) })).filter(x => x.actor && x.side && !unitDestroyed(x.actor));
  if (!game.user.isGM || !crews.some(x => x.side > 0) || !crews.some(x => x.side < 0)) { ui.notifications.warn("A battle needs at least one ship with a sheet on each side."); return false; }
  if (game.combat?.started) { ui.notifications.warn("An encounter is being fought already: end it first."); return false; }
  const combat = game.combat ?? await Combat.implementation.create({ scene: null, active: true });
  await combat.update({ "flags.mech-foundry.air": { on: true, mode: "fly", space: true, screens: [], missiles: [], upshots: [], planet: null, vectors, rocks: [] } });
  if (rocks) await (await import("./tw-rocks.mjs")).scatter(rocks, combat);
  const { flyAll } = await import("./tw-air-quick.mjs"), { openAirMap } = await import("../apps/air-map.mjs");
  for (const side of [1, -1]) await flyAll(crews.filter(x => x.side === side).map(x => x.actor), side);
  openAirMap(crews.find(x => x.side > 0)?.actor);
  return true;
}

registerRelayHandler("starOrder", async (order, userId) => { const user = game.users.get(userId); if (!user) throw new Error("Unknown user."); await depart({ ids: (order?.ids ?? []).map(String), to: String(order?.to ?? ""), fill: order?.fill === true, profile: String(order?.profile ?? ""), g: num(order?.g), cap: num(order?.cap) }, user); });

registerRelayHandler("starFuel", async (order, userId) => { const user = game.users.get(userId); if (!user) throw new Error("Unknown user."); await fill({ ids: (order?.ids ?? []).map(String), tons: num(order?.tons) }, user); });

/** During init. */
export function registerStarTraffic() {
  const redraw = () => Hooks.callAll("mechFoundryStars");
  for (const key of ["starSystems", "starShips"]) game.settings.register("mech-foundry", key, { scope: "world", config: false, type: Array, default: [], onChange: redraw });
  Hooks.on("updateWorldTime", () => { tickShips(); });
  Hooks.once("ready", () => { tickShips(); });
  // A ship whose actor is deleted goes with it.
  Hooks.on("deleteActor", (actor) => { if (game.users?.activeGM?.isSelf && read("starShips").some(s => s.uuid === actor.uuid)) changeShips(l => l.filter(s => s.uuid !== actor.uuid)); });
}
