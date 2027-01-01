/**
 * Writes that several clients may make at the same moment.
 *
 * An actor's C-bills, a company's ledger, cargo and personnel are read, changed
 * and written back, so two people doing that at once would overwrite each
 * other. These operations run one at a time on the active GM's client (through
 * the GM relay), which reads the current values itself. With no GM online, or
 * the relay turned off, an owner's client applies them directly.
 *
 * Each operation re-checks that the requesting user owns the actors involved.
 */
import { rolled } from "./dice.mjs";
import { TENDS, supportAt } from "./support-gear.mjs";
import { FITS, refit, refitData } from "./tw-components.mjs";
import { shipArcs } from "./ship-arcs.mjs";
import { putIn, takeOut } from "./stores.mjs";
import { registerRelayHandler, relayAsk } from "./gm-relay.mjs";
import { companiesOf, companyLocations, fuelNeed, fuelStores, fuelTons, isLocation, payroll, transferPlan } from "./locations.mjs";
import { fuelData, fuelHeld, fuelType, hang } from "./tw-aero.mjs";
import { CYCLE, OVERTIME, PLACES, RANKS, STORES, YARDS, hours, partsFor, placeState, sites, hopeless, jobMinutes, prepareWork, refurbish, recordOf, refitMods, refitPlace, timeOf, worseQuality, teamsAt, teamsFor, workOn } from "./tw-workshop.mjs";
import { NATURAL, careMods, dicer, healing, maintain, medTeams, patientsAt, salvageMinutes, salvageOf, searchField, strip, upkeepDue, upkeepMinutes, wrecked } from "./tw-upkeep.mjs";
import { cargoCapacity, cargoLimit, cargoUsed } from "./cargo.mjs";
import { randomName } from "../data/names.mjs";
import { ammoNeeds, ammoTons, loadRound, sameRound } from "./tw-supplies.mjs";

/** A relayed request older than this is refused: the player was told it failed (relay timeout: 10 s). */
const VALID_MS = 8000;

const now = () => game.time?.serverTime ?? Date.now();
const num = (v) => Number(v) || 0;
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Promise of the last queued write, per key. */
const tails = new WeakMap();

/** Run `fn` after every earlier write queued under `key` (a document) has finished. */
export function inTurn(key, fn) {
  const run = (tails.get(key) ?? Promise.resolve()).then(fn);
  tails.set(key, run.catch(() => {}));
  return run;
}

/** All shared operations on this client take turns under one key. */
const SHARED = {};

const OPS = { cbills: applyCBills, ledgerDelete: applyLedgerDelete, transfer: applyTransfer, refuel: applyRefuel, rearm: applyRearm, work: applyWork, workshop: applyWorkshop, upkeep: applyUpkeep, order: applyOrder, stow: applyStow };
for (const [op, apply] of Object.entries(OPS)) {
  registerRelayHandler(op, (payload, userId) => inTurn(SHARED, () => {
    if (!(now() <= payload?.expires)) throw new Error("The request expired");
    return apply(payload, game.users.get(userId));
  }));
}

/** Perform a shared operation on the active GM's client, or here. Warns and returns false if it wasn't applied. */
async function perform(op, payload) {
  const gm = game.users?.activeGM;
  if (gm && gm.id !== game.user.id && game.settings.get("mech-foundry", "gmDamageRelay") !== false) {
    const { ok, error } = await relayAsk(op, { ...payload, expires: now() + VALID_MS });
    if (!ok) ui.notifications.warn(error || "The GM's client did not apply this. Check the current values and try again.");
    return ok;
  }
  try {
    await inTurn(SHARED, () => OPS[op](payload, game.user));
    return true;
  } catch (e) {
    ui.notifications.warn(e.message);
    return false;
  }
}

/** Add to (or, negative, take from) an actor's C-bills. A company also gets a ledger entry. */
export function changeCBills(actor, amount, reason = "") {
  return perform('cbills', { uuid: actor.uuid, amount, reason });
}

/** Delete an entry from a company's ledger (GM only; the balance is not changed). */
export function deleteLedgerEntry(company, id) {
  return perform('ledgerDelete', { uuid: company.uuid, id });
}

/**
 * Move supplies, staff and MTOE units between two places of a company: its
 * locations, or the company itself (its reserves). `what`: see transferPlan.
 */
export function transfer(company, from, to, what) {
  return perform('transfer', { uuid: company.uuid, from: from.uuid, to: to.uuid, what });
}

/** Fill fighters' tanks from the stores of a location, one after the other as far as its fuel goes. */
export function refuel(location, actors) {
  return perform('refuel', { uuid: location.uuid, units: actors.map(a => a.uuid) });
}

/**
 * The items in a place's stores (stores.mjs): `what` { do: 'add', item (its data), from (its uuid), kg (of one, if its sheet doesn't say),
 * group ('shipAmmo' | 'groundAmmo'), asset (a company's item that moves in) } | { do: 'set', id, qty, kg } | { do: 'take', id, qty }
 * | { do: 'move', id, to (another place) } | { do: 'break', id, into: 'ground.sparePartsMech' … } | { do: 'unfit', unit, key } (off a unit, at once).
 */
export const stowItem = (location, what) => perform('stow', { uuid: location.uuid, ...what });

/** Fill units' bins from the stores of a location: `units` of { uuid, lines: [{ weaponId, field, shots, group, id (the entry in the stores), perTon (when the sheet has none) }] }. */
export function rearm(location, units) {
  return perform('rearm', { uuid: location.uuid, units });
}

/** Repairs on a unit at a location (tw-workshop.mjs): `what` { list of jobs, team (its id, '' for others of `rank`), rank, options }. */
export function work(location, actor, what) {
  return perform('work', { uuid: location.uuid, unit: actor.uuid, ...what });
}
/** The rest of a base's work (tw-upkeep.mjs): `what` { do: 'maintain' | 'strip' | 'heal' | 'search', … }. */
export const upkeep = (location, what) => perform('upkeep', { uuid: location.uuid, ...what });
/** What a location's workshop is like: { place, yard, rank, garrison, medics, overtime (a team, on or off), wreck (one more, or off) }. */
export const setWorkshop = (location, set) => perform('workshop', { uuid: location.uuid, set });
/**
 * Order work at a location, to be done as the clock goes on (tw-clock.mjs): `what` { do: 'work', unit, list, team, rank, options } |
 * { do: 'maintain', units, options } | { do: 'strip', wreck, keys, team, rank, options } | { do: 'rearm', units: [{ uuid, lines }] } |
 * { do: 'refit', unit, plan (tw-components.mjs refit, `add` of { stock, loc, rear }), team, rank, options } | { do: 'refurbish', unit, team, rank, options } | { do: 'cancel', ids }.
 */
export const order = (location, what) => perform('order', { uuid: location.uuid, ...what });
/** Days go by at a location: its teams have a day's work in them again, and the wounded heal. */
export const nextCycle = (location, days = 1) => perform('workshop', { uuid: location.uuid, next: days });

/** Run `fn` after the edits this client still has under way on any of the actors. */
const afterEdits = (actors, fn) => [...new Set(actors)].reduceRight((next, actor) => () => inTurn(actor, next), fn)();

async function ownedActor(uuid, user) {
  const actor = await fromUuid(uuid);
  if (actor?.documentName !== "Actor") throw new Error("That actor no longer exists.");
  if (!user || !actor.testUserPermission(user, "OWNER")) throw new Error(`You do not have permission to change ${actor.name}.`);
  return actor;
}

async function applyCBills({ uuid, amount, reason }, user) {
  const actor = await ownedActor(uuid, user);
  if (typeof amount !== "number" || !Number.isFinite(amount) || !amount) throw new Error("Invalid amount.");
  const balance = money((Number(actor.system.cbills) || 0) + amount);
  if (amount < 0 && balance < 0) throw new Error("Insufficient funds for this transaction.");
  const data = { 'system.cbills': balance };
  if (actor.type === "company") {
    data['system.financialLedger'] = [{
      id: foundry.utils.randomID(), date: new Date().toISOString(), submittedBy: user.name,
      amount: Math.abs(amount), type: amount > 0 ? "add" : "remove", reason: String(reason ?? ""), balance
    }, ...foundry.utils.deepClone(actor.system.financialLedger || [])];
  }
  await actor.update(data);
}

async function applyLedgerDelete({ uuid, id }, user) {
  const company = await ownedActor(uuid, user);
  if (!user.isGM) throw new Error("Only a GM can delete ledger entries.");
  const ledger = company.system.financialLedger || [];
  if (ledger.some(e => e.id === id)) await company.update({ 'system.financialLedger': ledger.filter(e => e.id !== id) });
}

async function applyStow({ uuid, do: what, item, from = '', kg = null, group = null, asset = '', id = '', qty, to = '', into = '', unit = '', key = '' }, user) {
  const location = await ownedActor(uuid, user), { fitting, moveEntry, roomAt, setEntry, stow } = await import("./stores.mjs");
  if (!isLocation(location)) throw new Error(`${location.name} has no stores.`);
  if (what === 'add') {
    const own = asset ? await fromUuid(asset) : null;
    if (asset && !own?.parent?.testUserPermission(user, "OWNER")) throw new Error("That item isn't there any more.");
    const r = await inTurn(location, async () => { const got = stow(location, own ? own.toObject() : item, { uuid: own ? '' : from, kg, group }); await location.update(got.data); return got; });
    if (own) await own.delete();
    return ui.notifications?.info(`Stowed at ${location.name}. ${r.text}.`);
  }
  const held = () => { const e = location.system.cargoSupplies?.items?.find(x => x.id === id); if (!e) throw new Error("That isn't in the stores any more."); return e; };
  if (what === 'set') return inTurn(location, () => location.update(setEntry(location, id, { qty, kg: kg ?? undefined })));
  if (what === 'take') return inTurn(location, () => { const e = held(), n = Math.max(1, Math.trunc(Number(qty) || 1)); if (n > e.qty) throw new Error(`There are only ${e.qty} of ${e.name}.`); return location.update(setEntry(location, id, { qty: e.qty - n })); });
  if (what === 'break') return inTurn(location, () => {
    const e = held(), [group, field] = String(into).split('.'), list = foundry.utils.deepClone(location.system.cargoSupplies.items);
    if (!Object.values(STORES).includes(field) || !['ship', 'ground'].includes(group)) throw new Error("Pick what it is spare parts for.");
    takeOut(list, id, 1);
    return location.update({ 'system.cargoSupplies.items': list, [`system.cargoSupplies.${group}.${field}`]: Math.round((num(location.system.cargoSupplies?.[group]?.[field]) + num(e.kg) / 1000) * 100) / 100 });
  });
  if (what === 'unfit') {
    const actor = await ownedActor(unit, user), r = refit(actor, { out: [key] });
    if (!r.steps.length) throw new Error("That isn't on it any more.");
    const tons = r.items.reduce((t, x) => t + num(x.system.tons), 0) + r.ammo.reduce((t, a) => t + a.tons, 0);
    if (tons > roomAt(location) + 1e-6) throw new Error(`No space at ${location.name} for that.`);
    return afterEdits([location, actor], async () => {
      const list = foundry.utils.deepClone(location.system.cargoSupplies?.items ?? []), rounds = foundry.utils.deepClone(location.system.cargoSupplies?.groundAmmo ?? []);
      for (const x of r.items) { x.system.quality = recordOf(actor).quality; putIn(list, x); }
      for (const a of r.ammo) { const e = rounds.find(x => sameRound(x.name, a.name)); if (e) e.value = Math.round((num(e.value) + a.tons) * 100) / 100; else rounds.push({ id: foundry.utils.randomID(), name: a.name, usedBy: '', value: a.tons }); }
      await location.update({ 'system.cargoSupplies.items': list, 'system.cargoSupplies.groundAmmo': rounds });
      await actor.update(refitData(actor, r));
      ui.notifications?.info(`${r.steps.map(x => x.text).join('; ')}. Stowed at ${location.name}.`);
    });
  }
  if (what !== 'move') throw new Error("There is nothing to do.");
  const dest = await ownedActor(to, user);
  if (!isLocation(dest) || dest === location) throw new Error("Pick another ship or installation.");
  await afterEdits([location, dest], async () => {
    const e = held(), n = Math.min(e.qty, fitting(e.kg, roomAt(dest)));
    if (!n) throw new Error(`No space for ${e.name} at ${dest.name}.`);
    const left = foundry.utils.deepClone(location.system.cargoSupplies.items), got = foundry.utils.deepClone(dest.system.cargoSupplies?.items ?? []);
    moveEntry(left, got, id, n);
    await Actor.updateDocuments([{ _id: location.id, 'system.cargoSupplies.items': left.filter(x => x.qty > 0) }, { _id: dest.id, 'system.cargoSupplies.items': got }]);
    ui.notifications?.info(`${n} × ${e.name} moved to ${dest.name}${n < e.qty ? `; no space for the other ${e.qty - n}` : ''}.`);
  });
}

async function applyTransfer({ uuid, from, to, what }, user) {
  const company = await ownedActor(uuid, user);
  const source = await ownedActor(from, user);
  const dest = await ownedActor(to, user);
  const places = [company, ...companyLocations(company)];
  if (company.type !== "company" || !places.includes(source) || !places.includes(dest)) throw new Error("Both places must belong to the company.");
  const { moved } = await afterEdits([source, dest, company], async () => {
    const plan = transferPlan(company, source, dest, what);
    if (plan.error) throw new Error(plan.error);
    // One request for all of them, so nothing can leave one place without reaching the other.
    await Actor.updateDocuments(plan.updates);
    return plan;
  });
  const esc = foundry.utils.escapeHTML, name = (a) => esc(a === company ? `${a.name} (reserves)` : a.name);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: company }),
    content: `<div class="mech-foundry chat-card">
        <h3>Transfer</h3>
        <div class="roll-details">
          <div><strong>${name(source)}</strong> → <strong>${name(dest)}</strong></div>
          ${moved.map(m => `<div>${esc(m)}</div>`).join('')}
        </div>
      </div>`
  });
}

/** The fuel a leg of a journey takes from a ship's tank: a line for the calendar. */
async function burnJourney({ uuid, tons }) {
  const ship = await fromUuid(uuid), sys = ship?.system;
  if (!sys || !(tons > 0)) return '';
  const { perTon } = fuelType(sys), had = fuelHeld(sys), need = tons * perTon, left = Math.max(0, had - need);
  await ship.update(fuelData(sys, left));
  return `${ship.name} has burned ${Math.round(Math.min(had, need) / perTon * 100) / 100} t of fuel, ${Math.floor(left).toLocaleString()} points left.${need > had + 0.5 ? ` It took ${tons} t: she ran dry on the way.` : ''}`;
}
/** One update for each actor: a ship fills her tank from her own holds. */
const byActor = (list) => { const m = new Map(); for (const u of list) m.set(u._id, { ...m.get(u._id), ...u }); return [...m.values()]; };
async function applyRefuel({ uuid, units }, user) {
  const store = await ownedActor(uuid, user), actors = [];
  for (const u of [...new Set(Array.isArray(units) ? units : [])]) actors.push(await ownedActor(u, user));
  if (!isLocation(store) || !actors.length || actors.some(a => !fuelStores(a).places.includes(store))) throw new Error("They can only take fuel where they are based.");
  const lines = await afterEdits([store, ...actors], async () => {
    const held = { ship: 0, ground: 0 }, spent = new Set(), out = [], writes = [];
    for (const k of Object.keys(held)) held[k] = Math.max(0, Number(store.system.cargoSupplies?.[k]?.fuel) || 0);
    for (const a of actors) {
      const { points, kind, perTon } = fuelNeed(a), got = Math.min(points, Math.floor(held[kind] * perTon + 1e-6));
      if (!points) continue;
      if (!got) { out.push(`${a.name}: no ${kind} fuel left`); continue; }
      const tons = Math.min(held[kind], fuelTons(got, perTon)), fuel = fuelHeld(a.system) + got;
      held[kind] = Math.round((held[kind] - tons) * 100) / 100;
      spent.add(kind);
      writes.push({ a, data: fuelData(a.system, fuel) });
      out.push(`${a.name}: ${got} points (${tons} t)${got < points ? `, ${points - got} short of full` : ''}`);
    }
    if (!writes.length) throw new Error(out.length ? `${store.name} has no fuel for them.` : "Their tanks are full.");
    // One request, so no fuel is lost or made; the unit of an unlinked token is written by itself.
    await Actor.updateDocuments(byActor([{ _id: store.id, ...Object.fromEntries([...spent].map(k => [`system.cargoSupplies.${k}.fuel`, held[k]])) }, ...writes.filter(w => !w.a.isToken).map(w => ({ _id: w.a.id, ...w.data }))]));
    for (const w of writes) if (w.a.isToken) await w.a.update(w.data);
    return [...out, `Left: ${[...spent].map(k => `${held[k]} t of ${k} fuel`).join(', ')}`];
  });
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: store }),
    content: `<div class="mech-foundry chat-card">
        <h3>Refueling at ${esc(store.name)}</h3>
        <div class="roll-details">${lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>
      </div>`
  });
}

/** A location's workshop flag, with minutes added to a team's day. */
function bookTime(location, team = '', minutes = 0) {
  const st = placeState(location);
  if (team) st.used.set(team, (st.used.get(team) ?? 0) + minutes);
  return stored(st);
}
const stored = ({ spirit: _spirit, mobile, ...st }) => ({ ...st, ...(mobile && st.place === 'workshop' ? { place: 'field' } : {}), used: [...st.used], seen: [...st.seen], sick: [...st.sick] });

async function applyWorkshop({ uuid, set = null, next = 0 }, user) {
  const location = await ownedActor(uuid, user);
  if (!isLocation(location)) throw new Error("There is no workshop there.");
  const days = Math.min(365, Math.max(0, Math.trunc(Number(next) || 0)));
  if (days) return dayPasses(location, days);
  await inTurn(location, () => {
    const st = placeState(location), has = (k) => Object.hasOwn(set ?? {}, k), toggle = (list, x, on) => { const i = list.indexOf(x); if (on && i < 0) list.push(x); if (!on && i >= 0) list.splice(i, 1); };
    if (PLACES.some(p => p.key === set?.place)) st.place = set.place;
    if (YARDS.some(y => y.key === set?.yard)) st.yard = set.yard;
    if (Number.isInteger(set?.rank) && RANKS[set.rank]) st.rank = set.rank;
    if (has('garrison')) st.garrison = !!set.garrison;
    if (has('medics')) st.medics = { n: Math.min(99, Math.max(0, Math.trunc(Number(set.medics?.n) || 0))), rank: RANKS[set.medics?.rank] ? set.medics.rank : 1 };
    if (has('overtime')) toggle(st.overtime, String(set.overtime?.team ?? ''), !!set.overtime?.on);
    if (has('auto')) st.auto = !!set.auto;
    if (has('care')) for (const id of [set.care?.ids].flat()) toggle(st.skip, String(id), !set.care.on);
    if (has('wreck')) toggle(st.wrecks, String(set.wreck?.uuid ?? ''), !!set.wreck?.on);
    return location.update({ 'flags.mech-foundry.workshop': stored(st) });
  });
}

/** Days go by: a job longer than a day goes on the next; whoever has been hurt for 15 days without getting worse is well again. */
async function dayPasses(from, days) {
  const { unitsHere } = await import("./refuel.mjs"), healed = new Map(), well = [], day = placeState(from).cycle + days;
  // The same day everywhere in a company: a unit may be based elsewhere tomorrow.
  for (const location of sites(from)) await inTurn(location, () => {
    const st = placeState(location), now = patientsAt(location, unitsHere(location, { all: true })).filter(p => !p.linked), sick = new Map();
    for (const [id, m] of st.used) { const left = m - (CYCLE + (st.overtime.includes(id) ? OVERTIME : 0)) - CYCLE * (days - 1); if (left > 0) st.used.set(id, left); else st.used.delete(id); }
    st.cycle = day;
    for (const p of now) {
      const was = st.sick.get(p.id), since = was && p.hits <= was.hits ? was.since : st.cycle - days;
      if (st.cycle - since >= NATURAL) { healed.set(p.id, p.hits); well.push({ location, name: p.name, of: p.of }); } else sick.set(p.id, { since, hits: p.hits });
    }
    Object.assign(st, { seen: new Map(), treated: [], sick, skip: st.skip.filter(id => now.some(p => p.id === id)) });
    return location.update({ 'flags.mech-foundry.workshop': stored(st) });
  });
  if (healed.size) await writeHealing(healed);
  return well;
}
/** Mark the wounded and the dead of a platoon or squad on the MTOE. */
const nameThem = ({ company, wounded, dead }) => inTurn(company, () => {
  const boxes = foundry.utils.deepClone(company.system.mtoe || []);
  for (const p of boxes.flatMap(b => b.personnel ?? [])) if (wounded.includes(p.id)) Object.assign(p, { status: 'Wounded', hits: 1 }); else if (dead.includes(p.id)) Object.assign(p, { status: 'KIA', hits: 6 });
  return company.update({ 'system.mtoe': boxes });
});
async function writeHealing(healed) {
  const { updates, roster, techs } = healing(healed);
  for (const [location, ids] of techs) await inTurn(location, () => location.update({ 'flags.mech-foundry.workshop.hurt': placeState(location).hurt.filter(t => !ids.includes(t.id)) }));
  for (const [actor, data] of updates) await inTurn(actor, () => actor.update(data));
  for (const [id, list] of roster) {
    const company = game.actors.get(id);
    await inTurn(company, () => {
      const boxes = foundry.utils.deepClone(company.system.mtoe || []);
      for (const { box, person, n } of list) { const p = boxes.find(b => b.id === box)?.personnel?.find(x => x.id === person); if (p) { p.hits = Math.max(0, (Number(p.hits) || 1) - n); if (!p.hits) p.status = 'Healthy'; } }
      return company.update({ 'system.mtoe': boxes });
    });
  }
}

/** What the user set, made safe. */
const settings = (o, state, own = false) => ({ spirit: state.spirit, ...(own ? { yard: state.yard } : { place: state.place }), quality: o.quality, extra: Math.min(3, Math.max(0, Math.trunc(Number(o.extra) || 0))), rush: Math.min(3, Math.max(0, Math.trunc(Number(o.rush) || 0))), other: Math.trunc(Number(o.other) || 0), clan: !!o.clan, arm: !!o.arm, mech: !!o.mech, base: !!o.base });
/** The team asked for: one of the place's own, or others of that experience. */
function crewOf(location, actor, team, rank, clock = null) {
  const crew = team ? teamsFor(location, actor).find(t => t.id === team) : RANKS[rank] ? { id: '', name: 'Others', rank, size: 7, short: 0, left: Infinity } : null;
  if (!crew) throw new Error("That technical team isn't there any more.");
  if (clock) return { ...crew, left: Infinity, late: clock.late, help: clock.help ?? 0 };
  if (crew.left <= 0) throw new Error("That team has no time left today.");
  return crew;
}
const byline = (crew, minutes) => `${crew.id ? `${crew.name} (${RANKS[crew.rank].label})` : `${RANKS[crew.rank].label} technicians`}: ${hours(minutes)} of work`;

/** Tell something in the chat, or leave it to the clock, which gathers what happened. */
async function tell(clock, actor, title, ctx, rolls) {
  if (clock) return clock.tell(actor, title, ctx, rolls);
  const { postCard } = await import("./tw-falls.mjs");
  return postCard(actor, title, ctx, rolls);
}

async function applyUpkeep({ uuid, do: what, units = [], wreck = '', keys = [], patients = [], team = '', rank = 1, options = {} }, user, clock = null) {
  const location = await ownedActor(uuid, user), { unitsHere } = await import("./refuel.mjs"), postCard = (...a) => tell(clock, ...a);
  if (!isLocation(location)) throw new Error("There is no workshop there.");
  const here = () => [...unitsHere(location, { all: true }), ...(location.type === 'naval_ship' ? [location] : [])], state = placeState(location), rolls = [], results = [], notes = [];
  if (what === 'maintain') {
    const list = here().filter(a => units.includes(a.uuid));
    for (const a of list) if (!a.testUserPermission(user, "OWNER")) throw new Error(`You do not have permission to change ${a.name}.`);
    if (!list.length) throw new Error("Pick what to maintain.");
    await afterEdits([location, ...list], async () => {
      const book = new Map(placeState(location).used), writes = [];
      for (const a of list) {
        // Each by the best team that still has time; without one the unit goes unattended.
        const crew = clock ? crewOf(location, a, team, rank, clock) : teamsFor(location, a).map(t => ({ ...t, left: t.left - ((book.get(t.id) ?? 0) - (state.used.get(t.id) ?? 0)) })).filter(t => t.left > 0).sort((x, y) => (x.late ? 1 : 0) - (y.late ? 1 : 0) || y.rank - x.rank || x.short - y.short)[0] ?? null;
        const r = await maintain(a, crew, settings({ ...options, clan: options.clan && /clan/i.test(a.system.techBase ?? ''), extra: 0, rush: 0 }, state, a === location), state.cycle, rolls);
        if (crew && !clock) book.set(crew.id, (book.get(crew.id) ?? 0) + r.minutes);
        results.push(r.result); notes.push(...r.notes); writes.push({ _id: a.id, ...r.data });
        if (!crew) notes.push(`${a.name}: no team had time for it.`);
      }
      const own = writes.find(w => w._id === location.id), st = placeState(location);
      st.used = book;
      // (The ship's own record and its workshop's are the same flag.)
      await Actor.updateDocuments([{ ...(own ?? { _id: location.id }), 'flags.mech-foundry.workshop': { ...(own?.['flags.mech-foundry.workshop'] ?? {}), ...stored(st) } }, ...writes.filter(w => w !== own)]);
    });
    if (!notes.length) notes.push('Nothing changes: all as it was.');
    return postCard(location, 'Maintenance', { results, notes, icon: 'fa-oil-can' }, rolls);
  }
  if (what === 'strip') {
    const w = await ownedActor(wreck, user), crew = crewOf(location, null, team, rank, clock), o = settings({ ...options, extra: 0, rush: 0 }, state);
    if (!here().includes(w) && !state.wrecks.includes(w.uuid)) throw new Error("That wreck isn't here.");
    await afterEdits([location, w], async () => {
      const r = await strip(w, keys, crew, o, rolls), store = partsFor(location, w.type), supplies = foundry.utils.deepClone(location.system.cargoSupplies ?? {}), data = {}, got = [];
      // As much as there is room for.
      let room = Math.max(0, cargoLimit(location, 0));
      const fit = (t) => { const n = Math.round(Math.min(t, room) * 100) / 100; room -= n; return n; };
      const parts = fit(r.parts);
      if (parts) { data[store.path] = Math.round((store.tons + parts) * 100) / 100; got.push(`${parts} t of spare parts`); }
      for (const a of r.ammo) { const n = fit(a.tons); if (!n) continue; const list = supplies.groundAmmo ??= [], same = list.find(x => x.name === a.name); if (same) same.value = Math.round((Number(same.value) + n) * 100) / 100; else list.push({ id: foundry.utils.randomID(), name: a.name, usedBy: '', value: n }); data['system.cargoSupplies.groundAmmo'] = list; got.push(`${n} t of ${a.name}`); }
      let kept = 0;
      if (r.items.length) { const list = supplies.items ??= []; for (const item of r.items) { if (num(item.system.tons) > room + 1e-6) { notes.push(`No space for ${item.name}: it is left behind.`); continue; } room -= num(item.system.tons); putIn(list, item); kept++; got.push(`${item.name} (quality ${item.system.quality})`); } if (kept) data['system.cargoSupplies.items'] = list; }
      for (const f of r.fuel) { const n = fit(f.tons); if (n) { data[`system.cargoSupplies.${f.kind}.fuel`] = Math.round(((Number(supplies[f.kind]?.fuel) || 0) + n) * 100) / 100; got.push(`${n} t of ${f.kind} fuel`); } }
      const names = new Set(), lost = crew.id ? Array.from({ length: r.dead }, () => randomName(names)) : [], hurt = crew.id ? Array.from({ length: r.hurt }, () => ({ id: foundry.utils.randomID(), name: randomName(names), dept: crew.id.replace(/-\d+$/, '') })) : [];
      if (lost.length) { Object.assign(data, loseTechs(location, crew.id, lost.length)); await remember(location, lost); notes.push(`Killed: ${lost.join(', ')}.`); }
      if (hurt.length) notes.push(`Out of action until they are well: ${hurt.map(t => t.name).join(', ')}.`);
      results.push(...r.results); notes.push(...r.notes, got.length ? `Into the stores of ${location.name}: ${got.join(', ')}.` : 'Nothing for the stores.', ...(clock ? [] : [`${byline(crew, r.minutes)}.`]));
      await Actor.updateDocuments([{ _id: location.id, ...data, 'flags.mech-foundry.workshop': { ...bookTime(location, clock ? '' : crew.id, r.minutes), hurt: [...state.hurt, ...hurt] } }, ...(w.isToken ? [] : [{ _id: w.id, ...r.data }])]);
      if (w.isToken) await w.update(r.data);
    });
    return postCard(w, 'Salvage', { results, notes, icon: 'fa-recycle' }, rolls);
  }
  if (what === 'search') {
    const aid = { left: supportAt(location).paramedic * TENDS };
    for (const a of here().filter(x => units.includes(x.uuid))) {
      if (!a.testUserPermission(user, "OWNER")) continue;
      await inTurn(a, async () => { const r = await searchField(a, rolls, aid); if (r.found + r.dead) { await a.update(r.data); if (r.names) await nameThem(r.names); notes.push(r.told ? `${a.name}: ${r.told}` : `${a.name}: ${r.found} found wounded, ${r.dead} dead (${r.tn}+ each${r.aided ? `, 1 easier for ${r.aided} with paramedics` : ''}).`); } });
    }
    return notes.length ? postCard(location, 'Looking for the Wounded', { results, notes, icon: 'fa-user-doctor' }, rolls) : undefined;
  }
  if (what === 'heal') {
    const healed = new Map();
    await inTurn(location, async () => {
      const st = placeState(location), teams = medTeams(location), roll = dicer(rolls);
      for (const p of patientsAt(location, here()).filter(x => !x.linked && patients.includes(x.id) && !st.treated.includes(x.id))) {
        const t = teams.filter(x => x.left > 0).sort((a, b) => b.rank - a.rank)[0];
        if (!t) { notes.push('No medical team has time for the rest today.'); break; }
        const mods = careMods(t, { ...settings({ ...options, extra: 0 }, state) }), tn = mods.reduce((n, m) => n + m.value, 0), r = await roll.d2();
        t.left--; st.seen.set(t.id, (st.seen.get(t.id) ?? 0) + 1); st.treated.push(p.id);
        results.push({ label: `${p.name}, ${p.of}`, mods, tn, total: r.total, dice: r.dice, success: r.total >= tn });
        if (r.total >= tn) healed.set(p.id, 1);
      }
      if (!results.length) throw new Error(notes[0] ?? "Nobody here needs care today.");
      await location.update({ 'flags.mech-foundry.workshop': stored(st) });
    });
    await writeHealing(healed);
    notes.push(`${healed.size} of ${results.length} better by a hit.`);
    return postCard(location, 'Medical Care', { results, notes, icon: 'fa-user-doctor' }, rolls);
  }
  throw new Error("There is nothing to do.");
}

/** Bay Techs who were killed go to the memorial of their company. */
async function remember(location, names) {
  const [company] = companiesOf(location), { memorialEntry } = await import("./roster.mjs");
  if (company) await inTurn(company, () => company.update({ 'system.memorial': [...foundry.utils.deepClone(company.system.memorial || []), ...names.map(name => memorialEntry({ name, job: 'Bay Tech', unit: location.name }))] }));
}
/** Bay Techs lost from a team: off its department and the people at the location. */
function loseTechs(location, team, n) {
  const id = team.replace(/-\d+$/, ''), departments = foundry.utils.deepClone(location.system.departments ?? []), d = departments.find(x => x.id === id), here = Number(location.system.personnel?.bayTechs) || 0;
  if (!team) return {};
  if (d) d.assignedPrimary = Math.max(0, (Number(d.assignedPrimary) || 0) - n);
  return { 'system.personnel.bayTechs': Math.max(0, here - n), ...(d ? { 'system.departments': departments } : {}) };
}

async function applyWork({ uuid, unit, list, team = '', rank = 1, options = {} }, user, clock = null) {
  const location = await ownedActor(uuid, user), actor = await ownedActor(unit, user), own = actor === location && actor.type === 'naval_ship';
  if (!isLocation(location) || !STORES[actor.type] || !(own || fuelStores(actor).places.includes(location))) throw new Error("It can only be repaired where it is based.");
  if (!Array.isArray(list) || !list.length) throw new Error("Pick what to repair.");
  await afterEdits([location, actor], async () => {
    const crew = crewOf(location, actor, team, rank, clock), { path, tons: held } = partsFor(location, actor.type), state = placeState(location), rolls = [];
    const r = await workOn(actor, list, crew, settings(options, state, own), { cycle: state.cycle, held, items: new Map((location.system.cargoSupplies?.items ?? []).map(e => [e.id, e.qty])) }, rolls), book = bookTime(location, clock ? '' : crew.id, r.minutes);
    const store = r.parts ? { [path]: Math.round((held - r.parts) * 100) / 100 } : {};
    if (r.used.size) { const list = foundry.utils.deepClone(location.system.cargoSupplies?.items ?? []); for (const [id, n] of r.used) takeOut(list, id, n); store['system.cargoSupplies.items'] = list; }
    if (own) await actor.update({ ...r.data, ...store, 'flags.mech-foundry.workshop': { ...r.data['flags.mech-foundry.workshop'], ...book } });
    else {
      await Actor.updateDocuments([{ _id: location.id, ...store, 'flags.mech-foundry.workshop': book }, ...(actor.isToken ? [] : [{ _id: actor.id, ...r.data }])]);
      if (actor.isToken) await actor.update(r.data);
    }
    await tell(clock, actor, 'Repairs', { results: r.results, notes: [...r.notes, ...(clock ? r.parts ? [`${r.parts} t of spare parts from ${location.name}.`] : [] : [`${byline(crew, r.minutes)}${r.parts ? `, ${r.parts} t of spare parts from ${location.name}` : ''}.`])], icon: 'fa-screwdriver-wrench' }, rolls);
  });
}

async function applyRearm({ uuid, units }, user, clock = null) {
  const store = await ownedActor(uuid, user), jobs = [];
  for (const u of Array.isArray(units) ? units : []) if (!jobs.some(j => j.actor.uuid === u?.uuid)) jobs.push({ actor: await ownedActor(u?.uuid, user), lines: Array.isArray(u?.lines) ? u.lines : [] });
  if (!isLocation(store) || !jobs.length || jobs.some(j => !fuelStores(j.actor).places.includes(store))) throw new Error("They can only take ammunition where they are based.");
  const told = await afterEdits([store, ...jobs.map(j => j.actor)], async () => {
    let loads = 0;
    const lists = {}, out = [], writes = [], listOf = (g) => lists[g] ??= foundry.utils.deepClone(store.system.cargoSupplies?.[g] || []);
    for (const { actor, lines } of jobs) {
      const needs = ammoNeeds(actor), weapons = foundry.utils.deepClone(actor.system.weapons || []), data = {}, got = [];
      for (const line of lines) {
        const need = needs.find(n => n.weaponId === line.weaponId && n.field === line.field), from = ['groundAmmo', 'shipAmmo'].includes(line.group) && listOf(line.group).find(a => a.id === line.id);
        const ton = need?.perTon || Math.max(0, Math.trunc(Number(line.perTon) || 0));
        if (!need || !from || !ton) continue;
        const held = Math.max(0, Number(from.value) || 0), shots = Math.min(need.missing, Math.max(0, Math.trunc(Number(line.shots) || 0)), Math.floor(held * ton + 1e-6));
        if (!shots) { got.push(`no ${need.name} left`); continue; }
        const tons = Math.min(held, ammoTons(shots, ton));
        from.value = Math.round((held - tons) * 100) / 100;
        need.missing -= shots;
        // A ton or part of one at a time; a bomb takes a quarter (Campaign Operations p. 209).
        loads += need.weaponId ? Math.ceil(shots / ton - 1e-9) : shots / 4;
        if (need.weaponId) { loadRound(weapons.find(x => x.id === need.weaponId), need, shots); data['system.weapons'] = weapons; }
        else Object.assign(data, hang(actor.system, need.field, shots));
        got.push(`${need.name} ×${shots} (${tons} t)`);
      }
      if (got.length) out.push(`${actor.name}: ${got.join(', ')}`);
      if (Object.keys(data).length) writes.push({ actor, data });
    }
    if (!writes.length) throw new Error(`${store.name} has nothing for them.`);
    const crew = teamsAt(store).sort((a, b) => (b.left > 0) - (a.left > 0) || b.rank - a.rank)[0], minutes = Math.ceil(loads * RANKS[crew?.rank ?? 1].rearm);
    if (!clock) out.push(`Time: ${hours(minutes)}${crew ? ` (${crew.name}, ${RANKS[crew.rank].label})` : ''}`);
    await Actor.updateDocuments(byActor([{ _id: store.id, ...(crew && !clock ? { 'flags.mech-foundry.workshop': bookTime(store, crew.id, minutes) } : {}), ...Object.fromEntries(Object.entries(lists).map(([g, l]) => [`system.cargoSupplies.${g}`, l])) }, ...writes.filter(w => !w.actor.isToken).map(w => ({ _id: w.actor.id, ...w.data }))]));
    for (const w of writes) if (w.actor.isToken) await w.actor.update(w.data);
    return out;
  });
  if (clock) return clock.tell(store, 'Rearming', { notes: told.map(t => `${t}.`), icon: 'fa-box-open' }, []);
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: store }),
    content: `<div class="mech-foundry chat-card">
        <h3>Re-arming at ${esc(store.name)}</h3>
        <div class="roll-details">${told.map(l => `<div>${esc(l)}</div>`).join('')}</div>
      </div>`
  });
}

/* -------------------------------------------- */
/*  Orders, done as the clock goes on           */
/* -------------------------------------------- */

const MAX_ORDERS = 500;

/** A plan for a refit with the items it takes from a place's stores: `add` of { stock (their id there), loc, rear }. */
export function withItems(location, plan) {
  const items = location.system.cargoSupplies?.items ?? [], add = (plan?.add ?? []).map(a => ({ stock: a.stock, loc: a.loc, rear: !!a.rear, item: a.item ?? foundry.utils.deepClone(items.find(e => e.id === a.stock)?.data) }));
  if (add.some(a => !a.item)) throw new Error("Some of what goes in isn't in the stores any more.");
  return { out: [...(plan?.out ?? [])], move: [...(plan?.move ?? [])], bins: foundry.utils.deepClone(plan?.bins ?? []), add };
}

/** Refurbishing is through: failed, it takes as long again and costs a level; then the unit is a level better. */
async function applyRefurbish({ uuid, unit, order: o0, team, rank }, user, clock) {
  const location = await ownedActor(uuid, user), actor = await ownedActor(unit, user), { options, failed } = o0.payload;
  return afterEdits([actor], async () => {
    const r = refurbish(actor, crewOf(location, actor, team, rank, clock), options), rolls = [], results = [], was = recordOf(actor).quality;
    if (!failed) {
      const tn = r.mods.reduce((t, m) => t + m.value, 0), roll = await rolled("2d6"), ok = roll.total >= tn && !(num(options.extra) && roll.total === 2);
      rolls.push(roll); results.push({ label: 'Refurbishing, class E', mods: r.mods, tn, total: roll.total, dice: roll.dice?.[0]?.results?.map(x => x.result) ?? [], success: ok });
      if (!ok) {
        const q = worseQuality(was);
        await actor.update({ 'flags.mech-foundry.workshop.quality': q });
        clock.tell(actor, 'Refurbishing', { results, notes: [`Quality ${was} → ${q}. It takes as long again.`], icon: 'fa-gears' }, rolls);
        return { left: o0.minutes, payload: { ...o0.payload, failed: true } };
      }
    }
    const q = refurbish(actor, { rank: 1 }, options).to;
    await actor.update({ 'flags.mech-foundry.workshop.quality': q });
    clock.tell(actor, 'Refurbishing', { results, notes: [`Quality ${was} → ${q}.`], icon: 'fa-gears' }, rolls);
    return null;
  });
}

/** A refit is through: its one roll. Failed, it takes as long again and costs a level of quality; then, or if it succeeds, the unit is changed. Returns what is left to do, or nothing. */
async function applyRefit({ uuid, unit, order: o0, team, rank }, user, clock) {
  const location = await ownedActor(uuid, user), actor = await ownedActor(unit, user), own = actor === location, { plan, options, failed } = o0.payload;
  if (!own && !fuelStores(actor).places.includes(location)) throw new Error("It isn't based there any more.");
  return afterEdits([location, actor], async () => {
    const r = refit(actor, plan, { kit: options.kit, arcs: own ? shipArcs(actor.system.shipType) : [] }), rolls = [], results = [], record = recordOf(actor), notes = [];
    if (r.problems.length) throw new Error(r.problems.join(' '));
    const list = foundry.utils.deepClone(location.system.cargoSupplies?.items ?? []);
    for (const [id, n] of o0.items ?? []) if (!takeOut(list, id, n)) throw new Error("Some of what should go in isn't in the stores any more.");
    if (!failed) {
      const mods = refitMods(actor, r, crewOf(location, actor, team, rank, clock), options), tn = mods.reduce((t, m) => t + m.value, 0), roll = await rolled("2d6"), ok = roll.total >= tn && !(num(options.extra) && roll.total === 2);
      rolls.push(roll);
      results.push({ label: `Refit${r.class === 'P' ? '' : `, class ${r.class}`}`, mods, tn, total: roll.total, dice: roll.dice?.[0]?.results?.map(x => x.result) ?? [], success: ok });
      if (!ok) {
        if (!r.pods) { const q = worseQuality(record.quality); if (q !== record.quality) notes.push(`Quality ${record.quality} → ${q}.`); record.quality = q; await actor.update({ 'flags.mech-foundry.workshop.quality': q }); }
        clock.tell(actor, 'Refit', { results, notes: [...notes, `It takes as long again: ${hours(o0.minutes)} more.`], icon: 'fa-gears' }, rolls);
        return { left: o0.minutes, payload: { ...o0.payload, failed: true } };
      }
    }
    if (r.worse) { const q = worseQuality(record.quality); if (q !== record.quality) notes.push(`Quality ${record.quality} → ${q}: a class ${r.class} refit without a refit kit.`); record.quality = q; }
    const supplies = {}, over = [];
    for (const item of r.items) { item.system.quality = recordOf(actor).quality; putIn(list, item); over.push(item.name); }
    if (r.ammo.length) { const store = supplies['system.cargoSupplies.groundAmmo'] = foundry.utils.deepClone(location.system.cargoSupplies?.groundAmmo ?? []); for (const a of r.ammo) { const e = store.find(x => sameRound(x.name, a.name)); if (e) e.value = Math.round((num(e.value) + a.tons) * 100) / 100; else store.push({ id: foundry.utils.randomID(), name: a.name, usedBy: '', value: a.tons }); over.push(`${a.tons} t of ${a.name}`); } }
    const data = { ...refitData(actor, r), 'flags.mech-foundry.workshop.quality': record.quality }, stock = { 'system.cargoSupplies.items': list, ...supplies };
    if (own) await actor.update({ ...data, ...stock });
    else { await Actor.updateDocuments([{ _id: location.id, ...stock }, ...(actor.isToken ? [] : [{ _id: actor.id, ...data }])]); if (actor.isToken) await actor.update(data); }
    clock.tell(actor, 'Refit', { results, notes: [...r.steps.map(x => `${x.text}.`), ...notes, ...(over.length ? [`Into the stores of ${location.name}: ${over.join(', ')}.${cargoUsed(location) > cargoCapacity(location) ? ' They are over their cargo space.' : ''}`] : [])], icon: 'fa-gears' }, rolls);
    return null;
  });
}

async function applyOrder({ uuid, do: what, ids = [], unit = '', units = [], list = [], wreck = '', keys = [], plan = null, team = '', rank = 1, options = {}, quiet = false }, user) {
  const location = await ownedActor(uuid, user), { forecast, nextTeam, promised } = await import("./tw-clock.mjs");
  if (!isLocation(location)) throw new Error("There is no workshop there.");
  const state = placeState(location), id = () => foundry.utils.randomID(), add = [], busy = (u, k) => state.queue.some(o => o.unit === u && (k === undefined || o.payload?.key === k));
  const save = (queue) => inTurn(location, () => location.update({ 'flags.mech-foundry.workshop.queue': queue }));
  if (what === 'cancel') return save(state.queue.filter(o => !ids.includes(o.id)));
  // Whoever is picked, or for upkeep and rearming the team that has time first.
  const make = (o) => add.push({ id: id(), left: o.minutes, begun: false, late: false, ...(o.team && help.length ? { help } : {}), ...o }), short = [];
  let help = [];
  if (what === 'work') {
    const actor = await ownedActor(unit, user), own = actor === location && actor.type === 'naval_ship';
    if (!STORES[actor.type] || !(own || fuelStores(actor).places.includes(location))) throw new Error("It can only be repaired where it is based.");
    const crew = crewOf(location, actor, team, rank, { late: false }), o = settings(options, state, own), rolls = [], fresh = (Array.isArray(list) ? list : []).filter(x => !busy(actor.uuid, x.key));
    if (!fresh.length) throw new Error("Pick what to repair.");
    help = helping(location, crew, options.help, actor); crew.help = help.length;
    const { path, tons } = partsFor(location, actor.type), r = await inTurn(actor, async () => { const got = await prepareWork(actor, fresh, crew, o, { cycle: state.cycle }, rolls); if (got.results.length) await actor.update(got.data); return got; });
    let held = tons - (promised(location).parts.get(path) ?? 0);
    const taken = promised(location).items;
    r.list.forEach((item, i) => {
      const job = r.jobs[i], need = item.how === 'replace' && item.from === 'stock' ? Math.round(job.tons * job.count * 100) / 100 : 0;
      if (need > held + 1e-6) { short.push(`${job.name}: ${need} t of spare parts needed, ${Math.max(0, Math.round(held * 100) / 100)} t not promised to other work.`); return; }
      held -= need;
      if (item.how === 'replace' && item.from === 'item') { const e = location.system.cargoSupplies?.items?.find(x => x.id === item.item), left = num(e?.qty) - num(taken.get(item.item)); if (left < job.count) { short.push(`${job.name}: ${job.count} needed, ${Math.max(0, left)} in store not promised to other work.`); return; } taken.set(item.item, num(taken.get(item.item)) + job.count); }
      make({ kind: 'work', team: crew.id, rank: crew.rank, unit: actor.uuid, what: actor.name, label: `${item.how === 'replace' ? 'Replace' : 'Repair'}: ${job.name.replace(/, to (replace|repair)$/, '')}`, minutes: job.auto ? 0 : jobMinutes(job, item.how, o), ...(need ? { tons: need, path } : {}), ...(item.how === 'replace' && item.from === 'item' ? { items: [[item.item, job.count]] } : {}), payload: { key: item.key, item, options: o } });
    });
    if (r.results.length || r.notes.length || short.length) await tell(null, actor, 'Before the Work', { results: r.results, notes: [...r.notes, ...short], icon: 'fa-magnifying-glass' }, rolls);
  } else if (what === 'refit') {
    const actor = await ownedActor(unit, user), own = actor === location && actor.type === 'naval_ship';
    if (!FITS[actor.type] || !(own || fuelStores(actor).places.includes(location))) throw new Error("It can only be refitted where it is based.");
    if (busy(actor.uuid, 'refit')) throw new Error(`A refit of ${actor.name} is ordered already.`);
    const crew = crewOf(location, actor, team, rank, { late: false }), o = { ...settings(options, state, own), kit: !!options.kit }, full = withItems(location, plan), r = refit(actor, full, { kit: o.kit, arcs: own ? shipArcs(actor.system.shipType) : [] });
    if (!r.steps.length) throw new Error("Pick what to change.");
    help = helping(location, crew, options.help, actor); crew.help = help.length;
    const why = r.problems[0] || refitPlace(r, o) || (o.rush && team && crew.rank < o.rush ? `${RANKS[crew.rank].label} technicians can't rush that much.` : '') || hopeless(refitMods(actor, r, crew, o).reduce((t, m) => t + m.value, 0));
    if (why) throw new Error(why);
    const items = new Map(); for (const a of full.add) items.set(a.stock, num(items.get(a.stock)) + 1);
    for (const [k, n] of items) if (num(location.system.cargoSupplies?.items?.find(e => e.id === k)?.qty) - num(promised(location).items.get(k)) < n) throw new Error("Some of it is promised to other work.");
    make({ kind: 'refit', team: crew.id, rank: crew.rank, unit: actor.uuid, what: actor.name, label: `Refit, ${r.class === 'P' ? 'OmniPods' : `class ${r.class}`}: ${r.steps.map(x => x.text).join('; ')}`, minutes: timeOf(r.minutes, o), items: [...items], payload: { key: 'refit', plan: full, options: o } });
  } else if (what === 'refurbish') {
    const actor = await ownedActor(unit, user), own = actor === location && actor.type === 'naval_ship';
    if (!STORES[actor.type] || !(own || fuelStores(actor).places.includes(location))) throw new Error("It can only be refurbished where it is based.");
    if (busy(actor.uuid, 'refurbish')) throw new Error(`${actor.name} is being refurbished already.`);
    const crew = crewOf(location, actor, team, rank, { late: false }), o = settings(options, state, own);
    help = helping(location, crew, options.help, actor); crew.help = help.length;
    const r = refurbish(actor, crew, o), why = r.why || hopeless(r.mods.reduce((t, m) => t + m.value, 0)), payer = companiesOf(location)[0];
    if (why) throw new Error(why);
    if (r.cost && payer) await applyCBills({ uuid: payer.uuid, amount: -r.cost, reason: `Refurbishing ${actor.name}` }, user);
    make({ kind: 'refurbish', team: crew.id, rank: crew.rank, unit: actor.uuid, what: actor.name, label: 'Refurbishing', minutes: r.minutes, payload: { key: 'refurbish', options: o } });
  } else if (what === 'maintain') {
    const { unitsHere } = await import("./refuel.mjs"), here = [...unitsHere(location, { all: true }), ...(location.type === 'naval_ship' ? [location] : [])], alone = [];
    for (const a of here.filter(x => units.includes(x.uuid))) {
      if (!a.testUserPermission(user, "OWNER")) throw new Error(`You do not have permission to change ${a.name}.`);
      if (busy(a.uuid, 'upkeep')) continue;
      const crew = nextTeam(location, a, add);
      if (!crew) { alone.push(a.uuid); continue; }
      make({ kind: 'maintain', team: crew.id, rank: crew.rank, unit: a.uuid, what: a.name, label: 'Maintenance', minutes: upkeepMinutes(a), payload: { key: 'upkeep', options } });
    }
    // Nobody to do it: that needs no time.
    if (alone.length) await applyUpkeep({ uuid, do: 'maintain', units: alone, options }, user);
    if (!add.length) { if (!alone.length) throw new Error("Pick what to maintain."); return; }
  } else if (what === 'strip') {
    const w = await ownedActor(wreck, user), crew = crewOf(location, null, team, rank, { late: false }), items = salvageOf(w), o = settings({ ...options, extra: 0, rush: 0 }, state);
    help = helping(location, crew, options.help, null);
    for (const key of keys) { const it = items.find(x => x.key === key); if (it && !busy(w.uuid, key)) make({ kind: 'strip', team: crew.id, rank: crew.rank, unit: w.uuid, what: w.name, label: `Take out: ${it.name}`, minutes: salvageMinutes(it, crew), payload: { key, options: o } }); }
    if (!add.length) throw new Error("Pick what to take out.");
  } else if (what === 'rearm') {
    const now = [];
    for (const u of Array.isArray(units) ? units : []) {
      const actor = await ownedActor(u?.uuid, user), needs = ammoNeeds(actor);
      if (!fuelStores(actor).places.includes(location)) throw new Error("They can only take ammunition where they are based.");
      const lines = (u.lines ?? []).filter(l => !busy(actor.uuid, `ammo:${l.weaponId}|${l.field}`)).map(l => ({ l, n: needs.find(n => n.weaponId === l.weaponId && n.field === l.field) })).filter(x => x.n);
      const crew = nextTeam(location, actor, add);
      if (!crew) { now.push({ uuid: actor.uuid, lines: lines.map(x => x.l) }); continue; }
      for (const { l, n } of lines) {
        const ton = n.perTon || Number(l.perTon) || 0, shots = Math.min(n.missing, Math.max(0, Math.trunc(Number(l.shots) || 0)));
        if (!ton || !shots) continue;
        make({ kind: 'rearm', team: crew.id, rank: crew.rank, unit: actor.uuid, what: actor.name, label: `Load: ${n.name} ×${shots}`, minutes: Math.ceil((n.weaponId ? Math.ceil(shots / ton - 1e-9) : shots / 4) * RANKS[crew.rank].rearm), ammo: [[`${l.group}|${l.id}`, ammoTons(shots, ton)]], payload: { key: `ammo:${l.weaponId}|${l.field}`, line: { ...l, shots } } });
      }
    }
    if (now.length) await applyRearm({ uuid, units: now }, user);
    if (!add.length) { if (!now.length) throw new Error("Pick what to load."); return; }
  } else throw new Error("There is nothing to do.");
  if (!add.length) return;
  if (state.queue.length + add.length > MAX_ORDERS) throw new Error("That is more than the teams can keep in mind: let some time pass first.");
  await save([...placeState(location).queue, ...add]);
  const at = forecast(location), last = Math.max(...add.map(o => at.get(o.id)));
  const { doneText } = await import("./tw-clock.mjs");
  if (!quiet) ui.notifications?.info(`${location.name}: ${add.length} order${add.length === 1 ? '' : 's'} given, done ${doneText(last)}.`);
}

/** How many of the teams meant to help with something still can. */
const helping = (location, crew, ids, actor) => { const may = teamsFor(location, actor).filter(t => t.id !== crew.id && !t.short && t.rank <= crew.rank && t.rank >= crew.rank - 1).map(t => t.id); return !crew.id || crew.id === 'crew' ? [] : [...new Set(ids ?? [])].filter(id => may.includes(id)).slice(0, 2); };

/** The clock went from one time to another (tw-clock.mjs): do what was finished meanwhile, and tell it in one go. In turn with everybody's changes. */
export const carryOn = (from, to, mark) => inTurn(SHARED, async () => {
  const { DAY, runClock, whenText } = await import("./tw-clock.mjs"), { fighting, unitsHere } = await import("./refuel.mjs"), { postCard } = await import("./tw-falls.mjs"), gm = game.user, cards = new Map();
  const told = (at) => ({ tell: (actor, title, ctx, rolls) => { const k = `${title}|${actor.uuid}`, c = cards.get(k) ?? { actor, title, icon: ctx.icon, results: [], notes: [], rolls: [] }; c.results.push(...(ctx.results ?? [])); c.notes.push(...(ctx.notes ?? [])); c.rolls.push(...rolls); c.at = at; cards.set(k, c); } });
  const everyone = (l) => [...unitsHere(l, { all: true }), ...(l.type === 'naval_ship' ? [l] : [])], due = (l) => everyone(l).filter(a => upkeepMinutes(a) && !wrecked(a) && upkeepDue(a, l) <= 0 && !placeState(l).queue.some(o => o.unit === a.uuid && o.kind === 'maintain'));
  await runClock(from, to, {
    fighting,
    busy: (group) => group.some(l => { const st = placeState(l); return st.queue.length || st.auto || (medTeams(l).length && patientsAt(l, everyone(l)).some(p => !p.linked && !st.skip.includes(p.id))); }),
    finish: async (location, o, { late, at }) => {
      const clock = { late, help: (o.help ?? []).length, ...told(at) }, base = { uuid: location.uuid, team: o.team, rank: o.rank, options: o.payload.options ?? {} };
      try {
        if (o.kind === 'refurbish') return await applyRefurbish({ uuid: location.uuid, unit: o.unit, order: o, team: o.team, rank: o.rank }, gm, clock);
        if (o.kind === 'work') await applyWork({ ...base, unit: o.unit, list: [o.payload.item] }, gm, clock);
        else if (o.kind === 'maintain') await applyUpkeep({ ...base, do: 'maintain', units: [o.unit] }, gm, clock);
        else if (o.kind === 'strip') await applyUpkeep({ ...base, do: 'strip', wreck: o.unit, keys: [o.payload.key] }, gm, clock);
        else if (o.kind === 'refit') return await applyRefit({ uuid: location.uuid, unit: o.unit, order: o, team: o.team, rank: o.rank }, gm, clock);
        else if (o.kind === 'rearm') await applyRearm({ uuid: location.uuid, units: [{ uuid: o.unit, lines: [o.payload.line] }] }, gm, clock);
      } catch (e) { clock.tell(location, 'Work Left Undone', { notes: [`${o.what}, ${o.label}: ${e.message}`], icon: 'fa-triangle-exclamation' }, []); }
      return null;
    },
    night: async (group, days, at) => {
      const clock = { late: false, ...told(at) };
      for (const l of group) {
        const st = placeState(l), ill = patientsAt(l, everyone(l)).filter(p => !p.linked && !st.skip.includes(p.id));
        // The doctors have seen their patients today.
        if (days === 1 && ill.length && medTeams(l).length) try { await applyUpkeep({ uuid: l.uuid, do: 'heal', patients: ill.map(p => p.id) }, gm, clock); } catch (e) { console.warn("Mech Foundry | medical care", e); }
      }
      const well = await dayPasses(group[0], days);
      for (const l of new Set(well.map(w => w.location))) clock.tell(l, 'Medical Care', { notes: well.filter(w => w.location === l).map(w => `${w.name}, ${w.of}: well again after 15 days.`), icon: 'fa-user-doctor' }, []);
      for (const l of group) if (placeState(l).auto) { const list = due(l); if (list.length) await applyOrder({ uuid: l.uuid, do: 'maintain', units: list.map(a => a.uuid), options: { clan: true } }, gm); }
    }
  }, mark);
  for (const c of cards.values()) await postCard(c.actor, c.title, { results: c.results, notes: [...c.notes, to - from >= DAY || c.at !== to ? `${whenText(c.at)}.` : ''].filter(Boolean), icon: c.icon }, c.rolls);
  // Pay days, and what the calendar says.
  const { allNotes, notesBetween, payDays, saveNotes } = await import("./tw-dates.mjs"), esc = foundry.utils.escapeHTML;
  for (const company of [...game.actors].filter(a => a.type === 'company')) for (const t of payDays(company, from, to)) {
    const due = payroll(company);
    if (!due) continue;
    let text = `Salaries paid: ${due.toLocaleString()} C-bills.`;
    try { await applyCBills({ uuid: company.uuid, amount: -due, reason: `Salaries, ${whenText(t, { time: false })}` }, gm); } catch { text = `Salaries of ${due.toLocaleString()} C-bills are due, but there are only ${(Number(company.system.cbills) || 0).toLocaleString()}. Nobody has been paid.`; }
    await postCard(company, 'Pay Day', { results: [], notes: [text, `${whenText(t, { time: false })}.`], icon: 'fa-coins' }, []);
  }
  // Once a week: rest, and who loses heart.
  const { weekly, weeksDue } = await import("./spirit.mjs");
  for (const company of [...game.actors].filter(a => a.type === 'company')) {
    const { list, next } = weeksDue(company, from, to);
    for (const t of list) {
      const dice = [], r = await weekly(company, t, dice);
      await company.update({ 'flags.mech-foundry.spirit': { ...r.spirit, next } });
      if (r.told) await postCard(company, 'Morale and Fatigue', { results: r.results, notes: [...r.notes, `${whenText(t, { time: false })}.`], icon: 'fa-people-group' }, dice);
    }
    if (!list.length && next !== null && company.flags?.['mech-foundry']?.spirit?.next !== next) await company.update({ 'flags.mech-foundry.spirit.next': next });
  }
  const notes = notesBetween(from, to), burns = notes.filter(({ note }) => note.burn?.uuid && !note.burn.done);
  for (const { note } of burns) { const line = await burnJourney(note.burn); if (line) note.text = [note.text, line].filter(Boolean).join(' '); }
  if (burns.length) { const done = new Set(burns.map(b => b.note.id)); await saveNotes(allNotes().map(n => done.has(n.id) ? { ...n, burn: { ...n.burn, done: true } } : n)); }
  const card = (list) => `<div class="mech-foundry chat-card"><h3><i class="fas fa-calendar-days"></i> Calendar</h3><div class="roll-details">${list.map(({ t, note }) => `<div><strong>${esc(whenText(t, { time: !!note.time }))}</strong> ${esc(note.title)}${note.text ? `<br><em>${esc(note.text)}</em>` : ''}</div>`).join('')}</div></div>`;
  const open = notes.filter(n => !n.note.secret), secret = notes.filter(n => n.note.secret);
  if (open.length) await ChatMessage.create({ content: card(open) });
  if (secret.length) await ChatMessage.create({ content: card(secret), whisper: [...game.users].filter(u => u.isGM).map(u => u.id) });
  if (notes.length) Hooks.callAll('mechFoundryDates', notes);
});
