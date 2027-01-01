/**
 * The ships of a star system (star-course.mjs): who is where, who is under way, and what the clock does to them.
 *
 * World settings: `starSystems` [system], and `starShips`, [{ id, uuid (its actor, or '' for a mere marker), name, side: 'company' | 'neutral' | 'enemy', system, at (a body's id,
 * or '' under way), trip (a course of star-course.mjs, with `burned`: how much of its effort is paid in fuel), hidden (only the GM sees it), g (a marker's thrust), iff (its
 * transponder: on or off; left out, only an enemy's is off), look (what it looks like close by, in a few words) }].
 * Only GMs write them. A player sends the ships they own through the GM's client. As time passes the active GM's client takes the fuel from the tanks, brings ships in that
 * have arrived, and says so in the chat.
 */
import { bodyAt, bodyOf, cleanSystem, divert, gap, PROFILES, plot, tripAt } from "./star-course.mjs";
import { registerRelayHandler, relayAsk } from "./gm-relay.mjs";
import { fuelData, fuelHeld, fuelType, safeThrust, tracksFuel } from "./tw-aero.mjs";
import { clockNow, whenText } from "./tw-clock.mjs";
import { companiesOf } from "./locations.mjs";
import { drifter } from "./tw-air.mjs";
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
export function placeAt(ship, t = clockNow()) { return ship.trip && t < ship.trip.arrive ? { body: "", trip: ship.trip, now: tripAt(ship.trip, t) } : { body: ship.trip?.to ?? ship.at, trip: null, now: null }; }
export const posAt = (system, ship, t = clockNow()) => { const p = placeAt(ship, t); return p.now?.pos ?? bodyAt(system, p.body, t); };
/** Those close enough to fight: at the same body, or within a few thousand seconds' flight in the dark between them. */
export function together(system, ship, t = clockNow(), list = ships()) {
  const here = placeAt(ship, t), at = posAt(system, ship, t);
  return list.filter(s => s.system === ship.system && s.id !== ship.id && (here.body ? placeAt(s, t).body === here.body : !placeAt(s, t).body && gap(posAt(system, s, t), at) < 0.004));
}

/** What a profile means for some ships going together: the slowest sets the thrust. { g, cap } or null when one of them can't move. */
export function pace(list, profile = "priority", own = {}) {
  const most = Math.min(...list.map(thrustOf)), p = PROFILES[profile] ?? PROFILES.priority;
  if (!(most > 0)) return null;
  return profile === "custom" ? { g: Math.max(0.05, Math.min(most, num(own.g) || 1)), cap: Math.max(0, num(own.cap)) } : { g: Math.min(most, p.g), cap: p.cap };
}
/** The course for some ships from where the first of them is: a course of star-course.mjs. */
export function courseFor(system, list, to, { profile = "priority", g, cap, t = clockNow() } = {}) {
  const how = pace(list, profile, { g, cap }), at = placeAt(list[0], t);
  if (!how || !bodyOf(system, to)) return null;
  return at.trip ? divert(system, at.trip, to, t, how) : plot(system, at.body, to, t, how);
}
/** The profiles a user can pick in this system. */
export const profilesFor = (system, user = game.user) => Object.entries(PROFILES).filter(([k]) => user?.isGM || system.full || !["full", "custom"].includes(k)).map(([k, p]) => ({ key: k, ...p }));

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
async function depart({ ids = [], to = "", profile = "priority", g, cap, force = false }, user) {
  const now = clockNow(), list = ships({ isGM: true }).filter(s => ids.includes(s.id)), system = systemOf(list[0]?.system), goal = bodyOf(system, to);
  if (!list.length || !goal || goal.kind === "belt" || (goal.hidden && !user.isGM)) throw new Error("That ship or destination is gone.");
  if (list.some(s => !commandsShip(s, user))) throw new Error("Only ships of your own.");
  if (!profilesFor(system, user).some(p => p.key === profile)) throw new Error("The GM hasn't opened that way of travelling in this system.");
  const at = placeAt(list[0], now), one = (s) => { const p = placeAt(s, now); return p.body ? p.body === at.body : !at.body && p.trip.to === at.trip.to && p.trip.depart === at.trip.depart; };
  if (!list.every(one)) throw new Error("They aren't in one place.");
  if (at.body === to || (!at.body && at.trip.to === to && at.trip.cap === pace(list, profile, { g, cap })?.cap)) throw new Error(at.body ? "They are there already." : "They are on their way there already.");
  const still = list.find(s => !(thrustOf(s) > 0));
  if (still) throw new Error(`${nameOf(still)} can't cross the system under its own thrust.`);
  const course = courseFor(system, list, to, { profile, g, cap, t: now }), dry = list.filter(s => burnOf(s) && tonsLeft(s) + 1e-6 < burnOf(s) * course.effort);
  if (dry.length && !(force && user.isGM)) throw new Error(`Not enough fuel: ${dry.map(s => `${nameOf(s)} has ${tonsLeft(s)} t and needs ${tons(burnOf(s) * course.effort)} t`).join("; ")}.`);
  await settle(now); // (what has been burned on the old course is paid)
  await changeShips(l => l.map(s => ids.includes(s.id) ? { ...s, at: "", trip: { ...course, from: at.body || course.from, profile, burned: 0 } } : s));
  await tell(list, `${names(list)} ${list.length > 1 ? "leave" : "leaves"} ${at.body ? bodyOf(system, at.body)?.name ?? "" : "the old course"} for ${goal.name}: ${PROFILES[profile].label.toLowerCase()}, arriving ${whenText(course.arrive)}.`);
}
const tons = (n) => Math.round(n * 100) / 100, names = (l) => l.length > 3 ? `${l.length} ships` : l.map(nameOf).join(", ");
/** A line in the chat; only to the GMs while one of them is hidden, or nobody can tell who it is. */
async function tell(list, line) {
  const secret = list.some(s => s.hidden || (s.side !== "company" && !transponder(s)));
  await ChatMessage.create({ content: `<div class="mech-foundry chat-card"><h3><i class="fas fa-satellite"></i> System map</h3><div class="roll-details"><div>${esc(line)}</div></div></div>`, ...(secret ? { whisper: [...game.users].filter(u => u.isGM).map(u => u.id) } : {}) });
}

/* ---------------- As time passes ---------------- */

/** The fuel burned so far, and those who have arrived by `t` (the active GM's client). */
async function settle(t) {
  const list = read("starShips"), due = list.filter(s => s.trip && (t >= s.trip.arrive || tripAt(s.trip, t).effort - num(s.trip.burned) > 0.02));
  if (!due.length) return [];
  const paid = new Map();
  for (const s of due) {
    const effort = tripAt(s.trip, t).effort, more = Math.max(0, effort - num(s.trip.burned)), a = craftOf(s), day = burnOf(s);
    paid.set(s.id, Math.max(effort, num(s.trip.burned)));
    if (a && day && more) await a.update(fuelData(a.system, fuelHeld(a.system) - more * day * fuelType(a.system).perTon));
  }
  const came = due.filter(s => t >= s.trip.arrive);
  await changeShips(l => l.map(s => !paid.has(s.id) || !s.trip ? s : t >= s.trip.arrive ? { ...s, at: s.trip.to, trip: null } : { ...s, trip: { ...s.trip, burned: paid.get(s.id) } }));
  return came;
}
let running = Promise.resolve();
export function tickShips() {
  if (!game.users?.activeGM?.isSelf) return running;
  return running = running.then(async () => {
    const came = await settle(clockNow());
    // Those who came in together are told of together.
    const groups = new Map(); for (const s of came) { const k = `${s.system}|${s.trip.to}|${s.trip.arrive}|${s.hidden}`; groups.set(k, [...(groups.get(k) ?? []), s]); }
    for (const l of groups.values()) { const s = l[0]; await tell(l, `${names(l)} ${l.length > 1 ? "have" : "has"} arrived at ${bodyOf(systemOf(s.system), s.trip.to)?.name ?? "the destination"}, ${whenText(s.trip.arrive)}.`); }
    if (came.length) Hooks.callAll("mechFoundryDates", came); // (a clock that runs by itself stops)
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

/** A battle on the space map (GM): [{ id, side: 1 | -1 }]. Returns whether it has begun. */
export async function startBattle(list) {
  const crews = list.map(x => ({ ...x, actor: craftOf(ships().find(s => s.id === x.id)) })).filter(x => x.actor && x.side && !unitDestroyed(x.actor));
  if (!game.user.isGM || !crews.some(x => x.side > 0) || !crews.some(x => x.side < 0)) { ui.notifications.warn("A battle needs at least one ship with a sheet on each side."); return false; }
  if (game.combat?.started) { ui.notifications.warn("An encounter is being fought already: end it first."); return false; }
  const combat = game.combat ?? await Combat.implementation.create({ scene: null, active: true });
  await combat.update({ "flags.mech-foundry.air": { on: true, mode: "fly", space: true, screens: [], missiles: [], upshots: [], planet: null } });
  const { flyAll } = await import("./tw-air-quick.mjs"), { openAirMap } = await import("../apps/air-map.mjs");
  for (const side of [1, -1]) await flyAll(crews.filter(x => x.side === side).map(x => x.actor), side);
  openAirMap(crews.find(x => x.side > 0)?.actor);
  return true;
}

registerRelayHandler("starOrder", async (order, userId) => { const user = game.users.get(userId); if (!user) throw new Error("Unknown user."); await depart({ ids: (order?.ids ?? []).map(String), to: String(order?.to ?? ""), profile: String(order?.profile ?? ""), g: num(order?.g), cap: num(order?.cap) }, user); });

/** During init. */
export function registerStarTraffic() {
  const redraw = () => Hooks.callAll("mechFoundryStars");
  for (const key of ["starSystems", "starShips"]) game.settings.register("mech-foundry", key, { scope: "world", config: false, type: Array, default: [], onChange: redraw });
  Hooks.on("updateWorldTime", () => { tickShips(); });
  Hooks.once("ready", () => { tickShips(); });
  // A ship whose actor is deleted goes with it.
  Hooks.on("deleteActor", (actor) => { if (game.users?.activeGM?.isSelf && read("starShips").some(s => s.uuid === actor.uuid)) changeShips(l => l.filter(s => s.uuid !== actor.uuid)); });
}
