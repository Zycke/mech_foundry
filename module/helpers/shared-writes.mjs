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
import { registerRelayHandler, relayAsk } from "./gm-relay.mjs";
import { companiesOf, companyLocations, fuelNeed, fuelStores, fuelTons, isLocation, transferPlan } from "./locations.mjs";
import { fuelTank } from "./tw-aero.mjs";
import { CYCLE, OVERTIME, PLACES, RANKS, STORES, YARDS, hours, partsFor, placeState, sites, teamsAt, teamsFor, workOn } from "./tw-workshop.mjs";
import { NATURAL, careMods, dicer, healing, maintain, medTeams, patientsAt, searchField, strip } from "./tw-upkeep.mjs";
import { cargoLimit } from "./cargo.mjs";
import { randomName } from "../data/names.mjs";
import { ammoNeeds, ammoTons, keepLoad } from "./tw-supplies.mjs";

/** A relayed request older than this is refused: the player was told it failed (relay timeout: 10 s). */
const VALID_MS = 8000;

const now = () => game.time?.serverTime ?? Date.now();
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

const OPS = { cbills: applyCBills, ledgerDelete: applyLedgerDelete, transfer: applyTransfer, refuel: applyRefuel, rearm: applyRearm, work: applyWork, workshop: applyWorkshop, upkeep: applyUpkeep };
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
      const tons = Math.min(held[kind], fuelTons(got, perTon)), fuel = (Number(a.system.fuel) || 0) + got;
      held[kind] = Math.round((held[kind] - tons) * 100) / 100;
      spent.add(kind);
      writes.push({ a, data: { 'system.fuel': fuel, 'system.fuelMax': fuelTank(a.system) } });
      out.push(`${a.name}: ${got} points (${tons} t)${got < points ? `, ${points - got} short of full` : ''}`);
    }
    if (!writes.length) throw new Error(out.length ? `${store.name} has no fuel for them.` : "Their tanks are full.");
    // One request, so no fuel is lost or made; the unit of an unlinked token is written by itself.
    await Actor.updateDocuments([{ _id: store.id, ...Object.fromEntries([...spent].map(k => [`system.cargoSupplies.${k}.fuel`, held[k]])) }, ...writes.filter(w => !w.a.isToken).map(w => ({ _id: w.a.id, ...w.data }))]);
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
const stored = (st) => ({ ...st, used: [...st.used], seen: [...st.seen], sick: [...st.sick] });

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
    if (has('wreck')) toggle(st.wrecks, String(set.wreck?.uuid ?? ''), !!set.wreck?.on);
    return location.update({ 'flags.mech-foundry.workshop': stored(st) });
  });
}

/** Days go by: a job longer than a day goes on the next; whoever has been hurt for 15 days without getting worse is well again. */
async function dayPasses(from, days) {
  const { unitsHere } = await import("./refuel.mjs"), healed = new Map(), day = placeState(from).cycle + days;
  // The same day everywhere in a company: a unit may be based elsewhere tomorrow.
  for (const location of sites(from)) await inTurn(location, () => {
    const st = placeState(location), now = patientsAt(location, unitsHere(location, { all: true })).filter(p => !p.linked), sick = new Map();
    for (const [id, m] of st.used) { const left = m - (CYCLE + (st.overtime.includes(id) ? OVERTIME : 0)) - CYCLE * (days - 1); if (left > 0) st.used.set(id, left); else st.used.delete(id); }
    st.cycle = day;
    for (const p of now) {
      const was = st.sick.get(p.id), since = was && p.hits <= was.hits ? was.since : st.cycle - days;
      if (st.cycle - since >= NATURAL) healed.set(p.id, p.hits); else sick.set(p.id, { since, hits: p.hits });
    }
    Object.assign(st, { overtime: [], seen: new Map(), treated: [], sick });
    return location.update({ 'flags.mech-foundry.workshop': stored(st) });
  });
  if (healed.size) await writeHealing(healed);
}
/** Mark the wounded and the dead of a platoon or squad on the MTOE. */
const nameThem = ({ company, box, wounded, dead }) => inTurn(company, () => {
  const boxes = foundry.utils.deepClone(company.system.mtoe || []);
  for (const p of boxes.find(b => b.id === box)?.personnel ?? []) if (wounded.includes(p.id)) Object.assign(p, { status: 'Wounded', hits: 1 }); else if (dead.includes(p.id)) Object.assign(p, { status: 'KIA', hits: 6 });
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
const settings = (o, state, own = false) => ({ ...(own ? { yard: state.yard } : { place: state.place }), quality: o.quality, extra: Math.min(3, Math.max(0, Math.trunc(Number(o.extra) || 0))), rush: Math.min(3, Math.max(0, Math.trunc(Number(o.rush) || 0))), other: Math.trunc(Number(o.other) || 0), clan: !!o.clan, arm: !!o.arm, mech: !!o.mech, base: !!o.base });
/** The team asked for: one of the place's own, or others of that experience. */
function crewOf(location, actor, team, rank) {
  const crew = team ? teamsFor(location, actor).find(t => t.id === team) : RANKS[rank] ? { id: '', name: 'Others', rank, size: 7, short: 0, left: Infinity } : null;
  if (!crew) throw new Error("That technical team isn't there any more.");
  if (crew.left <= 0) throw new Error("That team has no time left today.");
  return crew;
}
const byline = (crew, minutes) => `${crew.id ? `${crew.name} (${RANKS[crew.rank].label})` : `${RANKS[crew.rank].label} technicians`}: ${hours(minutes)} of work`;

async function applyUpkeep({ uuid, do: what, units = [], wreck = '', keys = [], patients = [], team = '', rank = 1, options = {} }, user) {
  const location = await ownedActor(uuid, user), { unitsHere } = await import("./refuel.mjs"), { postCard } = await import("./tw-falls.mjs");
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
        const crew = teamsFor(location, a).map(t => ({ ...t, left: t.left - ((book.get(t.id) ?? 0) - (state.used.get(t.id) ?? 0)) })).filter(t => t.left > 0).sort((x, y) => (x.late ? 1 : 0) - (y.late ? 1 : 0) || y.rank - x.rank || x.short - y.short)[0] ?? null;
        const r = await maintain(a, crew, settings({ ...options, clan: options.clan && /clan/i.test(a.system.techBase ?? ''), extra: 0, rush: 0 }, state, a === location), state.cycle, rolls);
        if (crew) book.set(crew.id, (book.get(crew.id) ?? 0) + r.minutes);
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
    const w = await ownedActor(wreck, user), crew = crewOf(location, null, team, rank), o = settings({ ...options, extra: 0, rush: 0 }, state);
    if (!here().includes(w) && !state.wrecks.includes(w.uuid)) throw new Error("That wreck isn't here.");
    await afterEdits([location, w], async () => {
      const r = await strip(w, keys, crew, o, rolls), store = partsFor(location, w.type), supplies = foundry.utils.deepClone(location.system.cargoSupplies ?? {}), data = {}, got = [];
      // As much as there is room for.
      let room = Math.max(0, cargoLimit(location, 0));
      const fit = (t) => { const n = Math.round(Math.min(t, room) * 100) / 100; room -= n; return n; };
      const parts = fit(r.parts);
      if (parts) { data[store.path] = Math.round((store.tons + parts) * 100) / 100; got.push(`${parts} t of spare parts`); }
      for (const a of r.ammo) { const n = fit(a.tons); if (!n) continue; const list = supplies.groundAmmo ??= [], same = list.find(x => x.name === a.name); if (same) same.value = Math.round((Number(same.value) + n) * 100) / 100; else list.push({ id: foundry.utils.randomID(), name: a.name, usedBy: '', value: n }); data['system.cargoSupplies.groundAmmo'] = list; got.push(`${n} t of ${a.name}`); }
      for (const f of r.fuel) { const n = fit(f.tons); if (n) { data[`system.cargoSupplies.${f.kind}.fuel`] = Math.round(((Number(supplies[f.kind]?.fuel) || 0) + n) * 100) / 100; got.push(`${n} t of ${f.kind} fuel`); } }
      const names = new Set(), lost = crew.id ? Array.from({ length: r.dead }, () => randomName(names)) : [], hurt = crew.id ? Array.from({ length: r.hurt }, () => ({ id: foundry.utils.randomID(), name: randomName(names), dept: crew.id.replace(/-\d+$/, '') })) : [];
      if (lost.length) { Object.assign(data, loseTechs(location, crew.id, lost.length)); await remember(location, lost); notes.push(`Killed: ${lost.join(', ')}.`); }
      if (hurt.length) notes.push(`Out of action until they are well: ${hurt.map(t => t.name).join(', ')}.`);
      results.push(...r.results); notes.push(...r.notes, got.length ? `Into the stores of ${location.name}: ${got.join(', ')}.` : 'Nothing for the stores.', `${byline(crew, r.minutes)}.`);
      await Actor.updateDocuments([{ _id: location.id, ...data, 'flags.mech-foundry.workshop': { ...bookTime(location, crew.id, r.minutes), hurt: [...state.hurt, ...hurt] } }, ...(w.isToken ? [] : [{ _id: w.id, ...r.data }])]);
      if (w.isToken) await w.update(r.data);
    });
    return postCard(w, 'Salvage', { results, notes, icon: 'fa-recycle' }, rolls);
  }
  if (what === 'search') {
    for (const a of here().filter(x => units.includes(x.uuid))) {
      if (!a.testUserPermission(user, "OWNER")) continue;
      await inTurn(a, async () => { const r = await searchField(a, rolls); if (r.found + r.dead) { await a.update(r.data); if (r.names) await nameThem(r.names); notes.push(r.told ? `${a.name}: ${r.told}` : `${a.name}: ${r.found} found wounded, ${r.dead} dead (${r.tn}+ each).`); } });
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

async function applyWork({ uuid, unit, list, team = '', rank = 1, options = {} }, user) {
  const location = await ownedActor(uuid, user), actor = await ownedActor(unit, user), own = actor === location && actor.type === 'naval_ship';
  if (!isLocation(location) || !STORES[actor.type] || !(own || fuelStores(actor).places.includes(location))) throw new Error("It can only be repaired where it is based.");
  if (!Array.isArray(list) || !list.length) throw new Error("Pick what to repair.");
  await afterEdits([location, actor], async () => {
    const crew = crewOf(location, actor, team, rank), { path, tons: held } = partsFor(location, actor.type), state = placeState(location), rolls = [];
    const r = await workOn(actor, list, crew, settings(options, state, own), { cycle: state.cycle, held }, rolls), book = bookTime(location, crew.id, r.minutes);
    const store = r.parts ? { [path]: Math.round((held - r.parts) * 100) / 100 } : {};
    if (own) await actor.update({ ...r.data, ...store, 'flags.mech-foundry.workshop': { ...r.data['flags.mech-foundry.workshop'], ...book } });
    else {
      await Actor.updateDocuments([{ _id: location.id, ...store, 'flags.mech-foundry.workshop': book }, ...(actor.isToken ? [] : [{ _id: actor.id, ...r.data }])]);
      if (actor.isToken) await actor.update(r.data);
    }
    const { postCard } = await import("./tw-falls.mjs");
    await postCard(actor, 'Repairs', { results: r.results, notes: [...r.notes, `${byline(crew, r.minutes)}${r.parts ? `, ${r.parts} t of spare parts from ${location.name}` : ''}.`], icon: 'fa-screwdriver-wrench' }, rolls);
  });
}

async function applyRearm({ uuid, units }, user) {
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
        if (need.weaponId) { const w = keepLoad(weapons.find(x => x.id === need.weaponId)); w.load[need.field] = Math.max(Number(w.load[need.field]) || 0, need.full); w[need.field] = (Number(w[need.field]) || 0) + shots; data['system.weapons'] = weapons; }
        else data['system.bombs'] = (Number(actor.system.bombs) || 0) + shots;
        got.push(`${need.name} ×${shots} (${tons} t)`);
      }
      if (got.length) out.push(`${actor.name}: ${got.join(', ')}`);
      if (Object.keys(data).length) writes.push({ actor, data });
    }
    if (!writes.length) throw new Error(`${store.name} has nothing for them.`);
    const crew = teamsAt(store).sort((a, b) => (b.left > 0) - (a.left > 0) || b.rank - a.rank)[0], minutes = Math.ceil(loads * RANKS[crew?.rank ?? 1].rearm);
    out.push(`Time: ${hours(minutes)}${crew ? ` (${crew.name}, ${RANKS[crew.rank].label})` : ''}`);
    await Actor.updateDocuments([{ _id: store.id, ...(crew ? { 'flags.mech-foundry.workshop': bookTime(store, crew.id, minutes) } : {}), ...Object.fromEntries(Object.entries(lists).map(([g, l]) => [`system.cargoSupplies.${g}`, l])) }, ...writes.filter(w => !w.actor.isToken).map(w => ({ _id: w.actor.id, ...w.data }))]);
    for (const w of writes) if (w.actor.isToken) await w.actor.update(w.data);
    return out;
  });
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: store }),
    content: `<div class="mech-foundry chat-card">
        <h3>Re-arming at ${esc(store.name)}</h3>
        <div class="roll-details">${told.map(l => `<div>${esc(l)}</div>`).join('')}</div>
      </div>`
  });
}
