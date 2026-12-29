/**
 * Writes that several clients may make at the same moment.
 *
 * An actor's C-bills, a company's ledger and a ship's cargo are read, changed
 * and written back, so two people doing that at once would overwrite each
 * other. These operations run one at a time on the active GM's client (through
 * the GM relay), which reads the current values itself. With no GM online, or
 * the relay turned off, an owner's client applies them directly.
 *
 * Each operation re-checks that the requesting user owns the actors involved.
 */
import { registerRelayHandler, relayRequest } from "./gm-relay.mjs";
import { cargoTransferPlan } from "./cargo.mjs";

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

const OPS = { cbills: applyCBills, ledgerDelete: applyLedgerDelete, cargoTransfer: applyCargoTransfer };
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
    const ok = await relayRequest(op, { ...payload, expires: now() + VALID_MS });
    if (!ok) ui.notifications.warn("The GM's client did not apply this. Check the current values and try again.");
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

/** Move supplies between two locations. `supply` is { group, key } or, for ammo, { group, name }. */
export function transferCargo(company, from, to, supply, amount) {
  return perform('cargoTransfer', { uuid: company.uuid, from: from.uuid, to: to.uuid, supply, amount });
}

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

async function applyCargoTransfer({ uuid, from, to, supply, amount }, user) {
  const company = await ownedActor(uuid, user);
  const source = await ownedActor(from, user);
  const dest = await ownedActor(to, user);
  // After any cargo edit this client still has under way on either ship.
  const plan = await inTurn(source, () => inTurn(dest, async () => {
    const p = cargoTransferPlan(source, dest, supply, amount);
    if (!p.moved) throw new Error("Nothing transferred (source empty or destination full).");
    // One request for both ships, so the cargo can't leave one without reaching the other.
    await Actor.updateDocuments(p.updates);
    return p;
  }));
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: company }),
    content: `<div class="mech-foundry chat-card">
        <h3>Supply Transfer — ${esc(plan.label)}</h3>
        <div class="roll-details">
          <div>Moved <strong>${plan.moved} t</strong> from <strong>${esc(source.name)}</strong> to <strong>${esc(dest.name)}</strong></div>
          <div>${esc(source.name)}: ${plan.fromBefore} → ${plan.fromBefore - plan.moved}</div>
          <div>${esc(dest.name)}: ${plan.toBefore} → ${plan.toBefore + plan.moved}</div>
        </div>
      </div>`
  });
}
