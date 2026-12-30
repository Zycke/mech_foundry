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
import { companyLocations, fuelNeed, fuelStores, fuelTons, isLocation, transferPlan } from "./locations.mjs";
import { fuelTank } from "./tw-aero.mjs";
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

const OPS = { cbills: applyCBills, ledgerDelete: applyLedgerDelete, transfer: applyTransfer, refuel: applyRefuel, rearm: applyRearm };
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

async function applyRearm({ uuid, units }, user) {
  const store = await ownedActor(uuid, user), jobs = [];
  for (const u of Array.isArray(units) ? units : []) if (!jobs.some(j => j.actor.uuid === u?.uuid)) jobs.push({ actor: await ownedActor(u?.uuid, user), lines: Array.isArray(u?.lines) ? u.lines : [] });
  if (!isLocation(store) || !jobs.length || jobs.some(j => !fuelStores(j.actor).places.includes(store))) throw new Error("They can only take ammunition where they are based.");
  const told = await afterEdits([store, ...jobs.map(j => j.actor)], async () => {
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
        if (need.weaponId) { const w = keepLoad(weapons.find(x => x.id === need.weaponId)); w.load[need.field] = Math.max(Number(w.load[need.field]) || 0, need.full); w[need.field] = (Number(w[need.field]) || 0) + shots; data['system.weapons'] = weapons; }
        else data['system.bombs'] = (Number(actor.system.bombs) || 0) + shots;
        got.push(`${need.name} ×${shots} (${tons} t)`);
      }
      if (got.length) out.push(`${actor.name}: ${got.join(', ')}`);
      if (Object.keys(data).length) writes.push({ actor, data });
    }
    if (!writes.length) throw new Error(`${store.name} has nothing for them.`);
    await Actor.updateDocuments([{ _id: store.id, ...Object.fromEntries(Object.entries(lists).map(([g, l]) => [`system.cargoSupplies.${g}`, l])) }, ...writes.filter(w => !w.actor.isToken).map(w => ({ _id: w.actor.id, ...w.data }))]);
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
