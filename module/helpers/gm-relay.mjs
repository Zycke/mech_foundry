/**
 * GM relay for combat writes.
 *
 * In Foundry a player can only update documents they own, but in combat a
 * player's attack has to damage the GM's units. This relay lets a player's
 * client ask the active GM's client to apply a specific, whitelisted write
 * (the same executeAsGM pattern many systems use), over the system socket.
 *
 * Scope is deliberately narrow — the GM client re-validates every request:
 *  - `update`: only combat-unit damage fields, or `system.unconscious: true`
 *    on a character / NPC.
 *  - `displace`: a unit's token, moved a few hexes by a physical attack.
 *  - `medical`: healing a character / NPC (First Aid, Stabilize, Surgery).
 *  - `cardState`: which buttons of a personal combat card were used.
 *  - `cbills`, `ledgerDelete`, `transfer`: money, cargo and people, one at a time
 *    (shared-writes.mjs, which checks the sender owns the actors).
 *  - `camoRequest`: a player asks for camouflage; the GM decides (apps/camo-request.mjs).
 *  - other ops (e.g. `crewDamage`) are registered by the modules that own them
 *    and must validate their own payloads.
 * A world setting ("gmDamageRelay") lets the GM disable the relay entirely.
 */

const SOCKET = "system.mech-foundry";
const REQUEST = "gmRelayRequest";
const RESULT = "gmRelayResult";
const TIMEOUT_MS = 10000;

/** Per-turn "already the target of a leg / swarm attack" markers written by infantry attackers. */
const ANTI_MECH_FLAGS = ['flags.mech-foundry.legAttacked', 'flags.mech-foundry.swarmAttacked'];

/** Fields a relayed `update` may write, per actor type. */
// Weapon effects written onto the target: Narc pods, TAG, flamer heat, its AMS firing.
const WEAPON_EFFECT_FLAGS = ['flags.mech-foundry.narc', 'flags.mech-foundry.taser', 'flags.mech-foundry.tagged', 'flags.mech-foundry.externalHeat',
  'flags.mech-foundry.amsUsed', 'flags.mech-foundry.fired', 'flags.mech-foundry.shots', 'flags.mech-foundry.workshop', 'flags.mech-foundry.mayMove', 'flags.mech-foundry.fallDrop', 'flags.mech-foundry.stuck', 'flags.mech-foundry.burned', 'flags.mech-foundry.dismounted', 'flags.mech-foundry.spotting'];

const UPDATE_WHITELIST = {
  mech: ['system.armor', 'system.structure', 'system.shields', 'flags.mech-foundry.shaken', 'system.critSlots', 'system.systemHits', 'system.heatSinks', 'system.weapons', 'system.pilot',
    'system.conditions', 'flags.mech-foundry.psr', 'flags.mech-foundry.breached', 'flags.mech-foundry.phaseDamage', ...ANTI_MECH_FLAGS, ...WEAPON_EFFECT_FLAGS],
  ground_vehicle: ['flags.mech-foundry.moved', 'system.armor', 'system.structure', 'system.crits', 'system.conditions', 'system.crew', 'system.weapons', 'system.elevation',
    ...ANTI_MECH_FLAGS, ...WEAPON_EFFECT_FLAGS],
  aerospace_fighter: ['flags.mech-foundry.landed', 'flags.mech-foundry.pump', 'flags.mech-foundry.wreck', 'system.flight.altitude', 'system.flight.velocity', 'system.flight.inAtmosphere', 'system.bombs', 'system.bombLoad', 'system.clusterBombs', 'system.clusterLoad', 'system.laserBombs', 'system.laserLoad', 'system.tanks', 'system.tankFuel', 'system.tankLoad', 'system.giveFuel', 'flags.mech-foundry.dump', 'system.fuel', 'system.fuelMax', 'flags.mech-foundry.air', 'flags.mech-foundry.flak', 'system.armor', 'system.structuralIntegrity', 'system.crits', 'system.conditions', 'system.crew', 'flags.mech-foundry.psr',
    'system.weapons', ...ANTI_MECH_FLAGS, ...WEAPON_EFFECT_FLAGS],
  small_craft: ['flags.mech-foundry.landed', 'flags.mech-foundry.pump', 'flags.mech-foundry.wreck', 'flags.mech-foundry.doorsUsed', 'system.flight.altitude', 'system.flight.velocity', 'system.flight.inAtmosphere', 'system.bombs', 'system.bombLoad', 'system.clusterBombs', 'system.clusterLoad', 'system.laserBombs', 'system.laserLoad', 'system.tanks', 'system.tankFuel', 'system.tankLoad', 'system.giveFuel', 'flags.mech-foundry.dump', 'system.fuel', 'system.fuelMax', 'flags.mech-foundry.air', 'flags.mech-foundry.flak', 'system.armor', 'system.structuralIntegrity', 'system.crits', 'system.conditions', 'system.crew', 'flags.mech-foundry.psr',
    'system.weapons', ...ANTI_MECH_FLAGS, ...WEAPON_EFFECT_FLAGS],
  naval_ship: ['system.movement.currentFuel', 'system.movement.initialFuel', 'flags.mech-foundry.landed', 'flags.mech-foundry.wreck', 'flags.mech-foundry.doorsUsed', 'system.bays', 'system.crits.landingGear', 'flags.mech-foundry.fireMissions', 'flags.mech-foundry.orbitalLog', 'flags.mech-foundry.orbital', 'flags.mech-foundry.boarding', 'flags.mech-foundry.ram', 'flags.mech-foundry.tumble', 'system.complement', 'flags.mech-foundry.air', 'flags.mech-foundry.hangar', 'flags.mech-foundry.shipTurn', 'flags.mech-foundry.capitalScale', 'system.flight.velocity', 'system.flight.altitude', 'system.flight.inAtmosphere', 'system.armor', 'system.structuralIntegrity', 'system.kfDrive', 'system.crits', 'system.crits.doors', 'system.conditions', 'system.crew',
    'system.weapons', 'flags.mech-foundry.psr', ...ANTI_MECH_FLAGS, ...WEAPON_EFFECT_FLAGS],
  protomech: ['system.armor', 'system.structure', 'system.crits', 'system.pilotDamage', 'system.pilot', 'system.weapons', 'system.wingHits', 'system.gear', ...WEAPON_EFFECT_FLAGS],
  battle_armor: ['system.troopers', 'system.attached', 'system.weapons', 'system.equipment.missilesJettisoned', ...WEAPON_EFFECT_FLAGS],
  infantry: ['system.troopers', 'system.attached', ...WEAPON_EFFECT_FLAGS],
  character: ['system.unconscious'],
  npc: ['system.unconscious']
};

const handlers = { update: handleUpdate, medical: handleMedical, cardState: handleCardState, displace: handleDisplace };
const pending = new Map();

/** Register a GM-side handler for a relay op. The handler must validate its payload. */
export function registerRelayHandler(op, fn) {
  handlers[op] = fn;
}

function relayEnabled() {
  try { return game.settings.get("mech-foundry", "gmDamageRelay") !== false; }
  catch { return true; }
}

function activeGM() {
  return game.users?.activeGM ?? game.users?.find(u => u.isGM && u.active) ?? null;
}

/**
 * Ask the active GM to perform an op. Resolves to { ok, error }: `error` says
 * why not (the GM's client refused it, didn't answer, or there is none).
 */
export async function relayAsk(op, payload) {
  if (!relayEnabled()) return { ok: false, error: "The GM relay is turned off in the system settings." };
  const gm = activeGM();
  if (!gm) return { ok: false, error: "No GM is online." };
  const requestId = foundry.utils.randomID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete(requestId); resolve({ ok: false, error: `${gm.name || 'The GM'}'s client did not answer.` }); }, TIMEOUT_MS);
    pending.set(requestId, (result) => { clearTimeout(timer); resolve(result); });
    game.socket.emit(SOCKET, { eventType: REQUEST, requestId, gmId: gm.id, userId: game.user.id, op, payload });
  });
}

/** The same, for callers that only need to know whether it was done. */
export const relayRequest = async (op, payload) => (await relayAsk(op, payload)).ok;

/* ------------------------------------------------------------------ */
/*  Write recording (chat-card Undo / Apply / Roll PSR)                 */
/* ------------------------------------------------------------------ */

let recorder = null;

/**
 * Start recording combat writes for one chat card: the prior value of every
 * field written (for Undo), writes that couldn't be applied (for a GM's Apply)
 * and units that now have a Piloting Skill Roll pending (for Roll PSR).
 */
export function beginRecording() {
  recorder = { undo: new Map(), failed: [], psr: new Map() };
  return recorder;
}

/**
 * A card's recorded change as it is stored: the fields as [path, value] pairs.
 * As keys ("system.armor": …) Foundry would expand them into nested objects
 * when it creates the message, and they'd no longer name the fields to write.
 */
const stored = ({ uuid, data }) => ({ uuid, fields: Object.entries(data) });

/** The fields a card's stored change writes, { path: value }. Cards from before 0.10.48 have them expanded. */
export function cardFields(entry) {
  if (Array.isArray(entry?.fields)) return Object.fromEntries(entry.fields.filter(f => Array.isArray(f) && typeof f[0] === "string"));
  const out = {};
  for (const [k, v] of Object.entries(entry?.data ?? {})) {
    if (k === "system" && v && typeof v === "object") for (const [f, x] of Object.entries(v)) out[`system.${f}`] = x;
    else if (k === "flags" && v && typeof v === "object") for (const [f, x] of Object.entries(v["mech-foundry"] ?? {})) out[`flags.mech-foundry.${f}`] = x;
    else out[k] = v;
  }
  return out;
}

/** Stop recording and return the chat-message flags to store (or {} if nothing). */
export function endRecording() {
  const r = recorder;
  recorder = null;
  if (!r) return {};
  const undo = [...r.undo].map(([uuid, data]) => stored({ uuid, data }));
  const flags = {};
  if (undo.length) flags.undo = undo;
  if (r.failed.length) flags.failed = r.failed.map(stored);
  // psrRound: how often each had rolled by then, so its button knows when it is spent (tw-chat.mjs).
  if (r.psr.size) Object.assign(flags, { psr: [...r.psr.keys()], psrRound: [...r.psr.values()] });
  return flags;
}

/**
 * Update a document, directly when this user may, otherwise via the GM relay.
 * @returns {Promise<boolean>} true if the write was applied.
 */
export async function writeDoc(doc, data) {
  if (!doc) return false;
  const snapshot = recorder ? { doc, data, prior: null } : null;
  // Take the "before" values now, before the update lands.
  if (snapshot) snapshot.prior = Object.fromEntries(Object.keys(data).map(k => {
    const v = foundry.utils.getProperty(doc, k);
    return [k, v === undefined ? null : foundry.utils.deepClone(v)];
  }));
  let applied;
  if (doc.isOwner || game.user.isGM) { await doc.update(data); applied = true; }
  else applied = await relayRequest('update', { uuid: doc.uuid, data });
  if (snapshot) recordPrior(doc, data, snapshot.prior, applied);
  return applied;
}

/** How far a relayed displacement may take a token, in hexes. */
const DISPLACE_HEXES = 3;
/** Options of a token update that isn't the unit's own movement (no MP, no phase lock, facing kept). */
export const DISPLACED = Object.freeze({ mfSystem: true, mfDisplaced: true });

/** Move a displaced unit's token (`at`: its new x and y), directly or through the GM. Undo puts it back. */
export async function writeToken(doc, at) {
  if (!doc) return false;
  const prior = { x: doc.x, y: doc.y };
  let applied = true;
  if (doc.isOwner || game.user.isGM) await doc.update(at, { ...DISPLACED });
  else applied = await relayRequest('displace', { uuid: doc.uuid, ...at });
  recordPrior(doc, at, prior, applied);
  return applied;
}

async function handleDisplace({ uuid, x, y } = {}) {
  const doc = await fromUuid(uuid);
  const why = tokenMoveBlock(doc, { x, y });
  if (why) throw new Error(why);
  const { sceneHexPixels } = await import("./tw-scale.mjs");
  if (Math.hypot(x - doc.x, y - doc.y) > DISPLACE_HEXES * sceneHexPixels(doc.parent)) throw new Error("Too far for a displacement");
  await doc.update({ x, y }, { ...DISPLACED });
  return true;
}

/** Why this isn't a combat unit's token being put somewhere, or ''. */
function tokenMoveBlock(doc, data) {
  if (doc?.documentName !== "Token" || !UPDATE_WHITELIST[doc.actor?.type] || ["character", "npc"].includes(doc.actor.type)) return "not a combat unit's token";
  return Object.keys(data).length === 2 && Number.isFinite(data.x) && Number.isFinite(data.y) ? '' : "not a position";
}

function recordPrior(doc, data, priorValues, applied) {
  if (!recorder || !doc?.uuid) return;
  if (!applied) { recorder.failed.push({ uuid: doc.uuid, data: foundry.utils.deepClone(data) }); return; }
  const prior = recorder.undo.get(doc.uuid) ?? {};
  for (const [k, v] of Object.entries(priorValues)) if (!(k in prior)) prior[k] = v; // keep the earliest
  recorder.undo.set(doc.uuid, prior);
  if (data['flags.mech-foundry.psr']?.reasons?.length) recorder.psr.set(doc.uuid, Number(foundry.utils.getProperty(doc, 'flags.mech-foundry.psr.round')) || 0);
}

/** Socket listener — call once from the ready hook. */
export function initGMRelay() {
  game.socket.on(SOCKET, onMessage);
}

/**
 * The socket listener (exported for tests). `senderId` is who really sent the
 * message, where Foundry says so: a request claiming to be from someone else is dropped.
 */
export async function onMessage(data, senderId) {
  if (typeof senderId === "string" && data?.eventType === REQUEST && data.userId !== senderId) return;
  if (data?.eventType === RESULT) {
    if (data.userId !== game.user.id) return;
    const done = pending.get(data.requestId);
    if (done) { pending.delete(data.requestId); done({ ok: !!data.ok, error: String(data.error ?? '') }); }
    return;
  }
  if (data?.eventType !== REQUEST) return;
  // Exactly one GM (the one the requester addressed) handles each request.
  if (!game.user.isGM || data.gmId !== game.user.id) return;

  let ok = false, error = '';
  try {
    if (!relayEnabled()) throw new Error("GM relay is disabled in system settings");
    const fn = handlers[data.op];
    if (!fn) throw new Error(`Unknown relay op "${data.op}"`);
    ok = (await fn(data.payload, data.userId)) !== false;
  } catch (e) {
    error = e?.message || String(e);
    console.warn(`mech-foundry | GM relay rejected "${data.op}" from user ${data.userId}: ${error}`);
  }
  game.socket.emit(SOCKET, { eventType: RESULT, requestId: data.requestId, userId: data.userId, ok, error });
}

/** What medical care may do to a patient: { field: (value, current) => allowed }. Healing only. */
const MEDICAL_FIELDS = {
  'system.damage.value': (v, now) => Number.isInteger(v) && v >= 0 && v <= now,
  'system.fatigue.value': (v, now) => Number.isInteger(v) && v >= 0 && v <= now,
  'system.firstAidUsedThisCombat': (v) => v === true,
  'system.bleeding': (v) => v === false,
  'system.dying': (v) => v === false,
  'system.unconscious': (v) => v === false,
  'system.criticallyInjured': (v) => v === false,
  'system.stabilized': (v) => typeof v === "boolean",
  // The patient's own wounds, less one or less severe.
  'system.wounds': (v, now) => {
    const left = [...(now || [])];
    return Array.isArray(v) && v.every(w => {
      const i = left.findIndex(x => x.type === w?.type && Object.keys(w).every(k => k === "severity" || k in x) && Number(w.severity ?? 5) <= Number(x.severity ?? 5));
      return i >= 0 && left.splice(i, 1).length > 0;
    });
  }
};

/** Update a patient with the result of medical care: directly when this user may, otherwise through the GM. */
export async function writePatient(patient, data) {
  if (!patient) return false;
  if (patient.isOwner || game.user.isGM) { await patient.update(data); return true; }
  return relayRequest('medical', { uuid: patient.uuid, data });
}

async function handleMedical(payload) {
  const doc = await fromUuid(payload?.uuid);
  if (doc?.documentName !== "Actor" || !["character", "npc"].includes(doc.type)) throw new Error("Patient is not a character");
  const entries = Object.entries(payload?.data ?? {});
  if (!entries.length) throw new Error("Empty update");
  const bad = entries.filter(([k, v]) => !(Object.hasOwn(MEDICAL_FIELDS, k) && MEDICAL_FIELDS[k](v, foundry.utils.getProperty(doc, k)))).map(([k]) => k);
  if (bad.length) throw new Error(`Not a healing change: ${bad.join(", ")}`);
  await doc.update(payload.data);
  return true;
}

/** What a personal combat card may remember: which Apply Damage buttons were used, and the defender's choice. */
const CARD_STATE = {
  damageApplied: (v) => !!v && typeof v === "object" && Object.entries(v).every(([k, x]) => /^\d+$/.test(k) && x === true),
  defenderChoice: (v) => v === "block" || v === "mutual"
};

/** Record state on a personal combat card for everyone to see. Only its author and GMs may write it, so others ask the GM. */
export async function setCardState(message, key, value) {
  if (message.isOwner || game.user.isGM) { await message.update({ [`flags.mech-foundry.${key}`]: value }); return true; }
  return relayRequest('cardState', { id: message.id, key, value });
}

async function handleCardState({ id, key, value } = {}) {
  const message = game.messages.get(id);
  if (!message) throw new Error("No such message");
  if (!Object.hasOwn(CARD_STATE, key) || !CARD_STATE[key](value)) throw new Error(`Not a card state: ${key}`);
  await message.update({ [`flags.mech-foundry.${key}`]: value });
  return true;
}

/** Map terrain: damage to a building region (its CF lost) and its collapse into rubble. */
const BUILDING_FIELDS = ['system.damage', 'system.terrain', 'system.level'];

async function handleUpdate(payload) {
  const doc = await fromUuid(payload?.uuid);
  if (doc?.documentName === "RegionBehavior") return handleBuildingUpdate(doc, payload?.data);
  if (!doc || doc.documentName !== "Actor") throw new Error("Target is not an actor");
  const allowed = UPDATE_WHITELIST[doc.type];
  if (!allowed) throw new Error(`Actor type "${doc.type}" is not relay-writable`);
  const data = payload?.data;
  const keys = data && typeof data === "object" ? Object.keys(data) : [];
  if (!keys.length) throw new Error("Empty update");
  const bad = keys.filter(k => !allowed.includes(k));
  if (bad.length) throw new Error(`Field(s) not allowed: ${bad.join(", ")}`);
  if (["character", "npc"].includes(doc.type) && data["system.unconscious"] !== true) {
    throw new Error("Only marking a character unconscious is allowed");
  }
  await doc.update(data);
  return true;
}

/** Unit data a combat card's Undo / Apply may write (everything the combat flows record with writeDoc). */
const CARD_FIELDS = new Set(['armor', 'bays', 'kfDrive', 'complement', 'bombs', 'bombLoad', 'clusterBombs', 'clusterLoad', 'laserBombs', 'laserLoad', 'tanks', 'tankFuel', 'tankLoad', 'giveFuel', 'fuel', 'fuelMax', 'structure', 'shields', 'structuralIntegrity', 'critSlots', 'systemHits', 'heatSinks', 'weapons', 'pilot', 'crew',
  'crits', 'conditions', 'troopers', 'attached', 'heat', 'flight', 'elevation', 'pilotDamage', 'wingHits', 'gear']);

/**
 * May a GM's click on a chat card write this? The changes come from the
 * message's flags, and any player can create a message with any flags, so they
 * get checked like a relayed request: combat fields of a unit, `unconscious` on
 * a character / NPC, or a terrain building's damage. Returns why not, or ''.
 */
export function cardWriteBlock(doc, data) {
  const keys = data && typeof data === "object" ? Object.keys(data) : [];
  if (!keys.length) return "empty update";
  if (doc?.documentName === "RegionBehavior") {
    try { checkBuildingUpdate(doc, data); return ''; } catch (e) { return e.message; }
  }
  if (doc?.documentName === "Token") return tokenMoveBlock(doc, data);
  if (doc?.documentName !== "Actor") return "not a combat unit";
  if (["character", "npc"].includes(doc.type)) {
    return keys.length === 1 && typeof data["system.unconscious"] === "boolean" ? '' : `field(s) not allowed on a character: ${keys.join(", ")}`;
  }
  if (!UPDATE_WHITELIST[doc.type]) return `actor type "${doc.type}" is not a combat unit`;
  const bad = keys.filter(k => {
    const m = /^(?:system\.(\w+)|flags\.mech-foundry\.\w+)(?:\.\w+)*$/.exec(k);
    return !m || (m[1] !== undefined && !CARD_FIELDS.has(m[1]) && !/^system\.(movement\.(current|initial)Fuel|cargoSupplies\.ship\.fuel)$/.test(k));
  });
  return bad.length ? `field(s) not allowed: ${bad.join(", ")}` : '';
}

/** A relayed write to a building: only its damage (0 … CF) and collapsing it to rubble / restoring it. */
async function handleBuildingUpdate(doc, data) {
  checkBuildingUpdate(doc, data);
  await doc.update(data);
  return true;
}

/** Throws unless `data` is a legal building write (see handleBuildingUpdate). */
function checkBuildingUpdate(doc, data) {
  if (doc.type !== "mech-foundry.terrain") throw new Error("Only Mech Foundry terrain behaviours are relay-writable");
  const keys = data && typeof data === "object" ? Object.keys(data) : [];
  if (!keys.length) throw new Error("Empty update");
  const bad = keys.filter(k => !BUILDING_FIELDS.includes(k));
  if (bad.length) throw new Error(`Field(s) not allowed: ${bad.join(", ")}`);
  const isBuilding = ["building", "bridge"].includes(doc.system?.terrain) || (doc.system?.terrain === "rubble" && Number(doc.system?.damage) > 0);
  if (!isBuilding) throw new Error("Not a building");
  if ("system.damage" in data) {
    const d = data["system.damage"];
    if (!Number.isInteger(d) || d < 0 || d > Number(doc.system?.cf ?? 0)) throw new Error("Building damage out of range");
  }
  if ("system.terrain" in data && !["rubble", "building", "bridge"].includes(data["system.terrain"])) throw new Error("A building can only collapse to rubble");
  // A bridge's deck comes down with it (and back up with Undo).
  if ("system.level" in data && !(Number.isInteger(data["system.level"]) && Math.abs(data["system.level"]) <= 50 && "system.terrain" in data)) throw new Error("Not a bridge coming down");
}
