/**
 * Total Warfare movement tracking and the Attack Modifiers Table (TW pp. 117–118).
 *
 * Each unit keeps a per-turn movement record in the actor flag
 * `mech-foundry.moved` = { key, hexes, mode, modeSet … }. `hexes` accumulates
 * automatically as the token is moved during a running combat; `mode`
 * (stationary / walked / ran / jumped) is inferred from the hexes against the
 * unit's Walk/Cruise MP until the owner picks it on the sheet (jumping must
 * always be picked — it can't be told apart from walking on the map).
 * A record from another turn reads as stationary / 0 hexes.
 * `log` lists what each token move or turn charged, so undoing it (Ctrl+Z)
 * takes back exactly that. Everything inside the record that isn't a plain
 * value is an array: Foundry merges objects in an update, which would leave
 * last turn's entries behind.
 */
import { armorAt } from "./tw-armor.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { concealmentMods, isInfantry, ridersOf } from "./tw-infantry.mjs";
import { catalogToHit } from "./megamek-import.mjs";
import { crewConditionMods } from "./tw-skills.mjs";
import { GROUND_HEX_M, formatMeters, measureMeters, metersToHexes } from "./tw-scale.mjs";
import { facingRotation, hexsideTurns, pathFacing, tokenFacing, turnsCostMP } from "./tw-facing.mjs";
import { pathTerrain, terrainPartsText, terrainRegions, tokenCenter } from "./tw-terrain.mjs";
import { pendingPSR, standsThisTurn } from "./tw-psr.mjs";
import { locationGone } from "./tw-mech-locations.mjs";
import { isProto, protoAttackMods, protoEffectiveMP } from "./tw-proto.mjs";
import { boostArmed, boostedRun, tsmActive, unitGear } from "./tw-gear.mjs";

const num = (v) => Number(v) || 0;

/** Actor types whose movement is tracked (ground units). */
const TRACKED_TYPES = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry']);

export const MOVE_MODES = [
  { key: 'stationary', label: 'Stationary', vlabel: 'Stationary', mod: 0 },
  { key: 'walked', label: 'Walked', vlabel: 'Cruised', mod: 1 },
  { key: 'ran', label: 'Ran', vlabel: 'Flanked', mod: 2 },
  { key: 'jumped', label: 'Jumped', vlabel: 'Jumped', mod: 3 }
];
const MODE_MOD = Object.fromEntries(MOVE_MODES.map(m => [m.key, m.mod]));

/**
 * A 'Mech's current MP after damage and heat (TW 'Mech Critical Hit Effects):
 * one hip hit halves Walking MP (round up) and two leave 0; each upper / lower
 * leg or foot actuator on a leg without a hip hit is −1; a destroyed leg leaves
 * 1 Walking MP and no running; heat takes −1 per 5 points; each destroyed jump
 * jet slot is −1 Jumping MP; TSM at heat 9+ is +2. Running = Walking × 1.5,
 * rounded up — × 2 with MASC or a supercharger armed, × 2.5 with both; −1 with
 * hardened armor on a leg.
 */
export function mechEffectiveMP(actor) {
  const sys = actor?.system || {};
  const base = num(sys.movement?.walk), jumpBase = num(sys.movement?.jump);
  const notes = [];
  let hips = 0, legActs = 0, legsGone = 0;
  for (const leg of ['ll', 'rl']) {
    if (locationDestroyed(actor, leg)) { legsGone++; continue; }
    const a = actuatorsInSlots(sys.critSlots?.[leg]);
    if (a.hip) hips++;
    else legActs += a.upperLeg + a.lowerLeg + a.foot;
  }
  let walk = base;
  // A destroyed leg leaves 1 MP (both: 0) before the other leg's actuators and the heat (MegaMek BipedMek.getWalkMP).
  if (legsGone) { walk = legsGone >= 2 ? 0 : 1; notes.push(legsGone >= 2 ? 'no legs' : 'leg destroyed: 1 MP, no running'); }
  else if (hips === 1) { walk = Math.ceil(walk / 2); notes.push('hip ½'); }
  else if (hips >= 2) { walk = 0; notes.push('both hips'); }
  if (legActs) { walk = Math.max(0, walk - legActs); notes.push(`leg actuators −${legActs}`); }
  const heatMP = Math.min(5, Math.floor(num(sys.heat?.value) / 5));
  if (heatMP) { walk = Math.max(0, walk - heatMP); notes.push(`heat −${heatMP}`); }
  if (clampedRiders(actor)) { walk = Math.max(0, walk - 1); notes.push('carrying battle armor −1'); }
  // TSM at heat 9+: +2 Walking MP (not with a destroyed leg; tw-gear.mjs).
  if (tsmActive(actor) && !legsGone) { walk += 2; notes.push('TSM +2'); }
  // MASC / supercharger armed this turn: Running = Walking × 2 (× 2.5 with both).
  const gear = unitGear(actor);
  const masc = gear.masc.working && boostArmed(actor, 'masc'), sc = gear.supercharger.working && boostArmed(actor, 'supercharger');
  const heavy = !legsGone && ['ll', 'rl'].some(leg => armorAt('mech', sys, leg) === 'hardened');
  const run = legsGone ? walk : Math.max(0, (boostedRun(walk, masc, sc) ?? Math.ceil(walk * 1.5)) - (heavy ? 1 : 0));
  if (heavy) notes.push('hardened armor: Run −1');
  if (masc || sc) notes.push([masc && 'MASC', sc && 'supercharger'].filter(Boolean).join(' + '));
  const jets = Object.entries(sys.critSlots || {}).flatMap(([loc, slots]) => (slots || []).filter(x => x?.type === 'jumpJet' && (x.hit || locationGone(actor, loc)))).length;
  const jump = Math.max(0, jumpBase - jets);
  if (jets) notes.push(`jump jets −${jets}`);
  return { walk, run, jump, notes, reduced: walk !== base || jump !== jumpBase || heavy };
}

/**
 * A vehicle's Cruising MP after motive damage: −1 per moderate result (and rotor
 * hit), then halved (round up) per heavy result; 0 once engine-hit or immobile.
 */
export function vehicleEffectiveCruise(actor) {
  const sys = actor?.system || {};
  if (sys.crits?.engineHit || sys.conditions?.immobile) return 0;
  let cruise = Math.max(0, num(sys.movement?.cruise) - num(sys.crits?.motiveHits));
  for (let i = 0; i < num(sys.crits?.motiveHalvings); i++) cruise = Math.ceil(cruise / 2);
  if (clampedRiders(actor)) cruise = Math.max(0, cruise - 1);
  return cruise;
}

/** A non-Omni unit carrying battle armor on magnetic clamps loses 1 Walking / Cruising MP. */
function clampedRiders(actor) {
  return !actor?.system?.omni && ridersOf(actor).length > 0;
}

/** Walking/cruising MP for inferring the movement mode from hexes moved. */
function walkMP(actor) {
  const mv = actor?.system?.movement || {};
  if (actor?.type === 'ground_vehicle') return vehicleEffectiveCruise(actor);
  if (actor?.type === 'mech') return mechEffectiveMP(actor).walk;
  if (isProto(actor)) return protoEffectiveMP(actor).walk;
  if (isInfantry(actor)) return num(mv.ground);
  return num(mv.walk);
}

/**
 * Movement-phase Piloting Skill Rolls (rolled at the end of movement): a 'Mech
 * that ran with a damaged hip or gyro, or jumped with a damaged gyro, hip, leg
 * or foot actuators or a destroyed leg. Reasons carry no extra modifier — the
 * damage is already in every PSR's standing modifiers.
 */
export function movementPSRReasons(actor) {
  if (actor?.type !== 'mech' || actor.system?.conditions?.prone) return [];
  const mv = movedThisTurn(actor);
  const sys = actor.system;
  const gyro = num(sys.systemHits?.gyro) === 1;
  let hip = false, legDamage = false;
  for (const leg of ['ll', 'rl']) {
    if (locationDestroyed(actor, leg)) { legDamage = true; continue; }
    const a = actuatorsInSlots(sys.critSlots?.[leg]);
    if (a.hip) hip = true;
    if (a.hip || a.upperLeg || a.lowerLeg || a.foot) legDamage = true;
  }
  if (mv.mode === 'ran' && (gyro || hip)) return [{ key: 'ranDamaged', label: `Ran with a damaged ${gyro ? 'gyro' : 'hip'}`, mod: 0 }];
  if (mv.mode === 'jumped' && (gyro || legDamage)) return [{ key: 'jumpedDamaged', label: `Jumped with a damaged ${gyro ? 'gyro' : 'leg'}`, mod: 0 }];
  return [];
}

/** Infer a movement mode from hexes moved (plus facing changes, terrain MP and MP spent standing up). */
export function inferMode(actor, hexes, turns = 0, terrain = 0, stand = 0) {
  // Facing changes spend MP too ('Mechs and ground vehicles): turning in place is walking.
  const mp = hexes + (turnsCostMP(actor) ? num(turns) : 0) + num(terrain) + num(stand);
  if (mp <= 0) return 'stationary';
  // Infantry don't run: moving past their ground MP means they jumped.
  if (isInfantry(actor)) return hexes > walkMP(actor) && num(actor.system?.movement?.jump) > 0 ? 'jumped' : 'walked';
  return mp <= walkMP(actor) ? 'walked' : 'ran';
}

/** MP spent on attempts to stand this turn: 2 each, or 1 with only 1 Running MP (MegaMek GetUpStep). */
function standMP(actor) {
  const stands = actor?.type === 'mech' ? standsThisTurn(actor) : 0;
  return stands ? stands * (mechEffectiveMP(actor).run === 1 ? 1 : 2) : 0;
}

/** Terrain MP by label: stored as [{ label, mp }], as an object by older versions. */
const partsList = (parts) => Object.entries(parts ?? {}).map(([label, mp]) => ({ label, mp }));
const partsObject = (list) => Array.isArray(list) ? Object.fromEntries(list.map(p => [p.label, p.mp])) : { ...(list ?? {}) };
const round6 = (n) => Math.round(n * 1e6) / 1e6;

/** This turn's stored record with every field present (a blank one when it is from another turn), or null outside combat. */
function moveRecord(actor) {
  const key = currentTurnKey();
  if (!key) return null;
  const prev = actor?.flags?.['mech-foundry']?.moved;
  const rec = prev?.key === key ? prev : {};
  const pos = (v) => Math.max(0, num(v));
  // On metric scenes the metres moved rule; hexes are derived from them (30 m hexes, any part of a hex counts).
  const meters = rec.meters == null ? pos(rec.hexes) * GROUND_HEX_M : pos(rec.meters);
  return {
    key, meters, hexes: rec.meters == null ? pos(rec.hexes) : metersToHexes(meters, GROUND_HEX_M, { sameHex: false }),
    turns: pos(rec.turns), backward: pos(rec.backward), terrain: pos(rec.terrain), terrainParts: partsObject(rec.terrainParts),
    mode: rec.mode, modeSet: !!rec.modeSet && MODE_MOD[rec.mode] !== undefined,
    openParts: partsObject(rec.openParts), openPsr: [...(rec.openPsr ?? [])], // the hex the unit is partway through
    heldPsr: [...(rec.heldPsr ?? [])], log: [...(rec.log ?? [])]
  };
}

/**
 * This turn's movement: { hexes, meters, mode, modeSet, mp … }. Stationary
 * outside combat or before moving.
 */
export function movedThisTurn(actor) {
  const rec = actor ? moveRecord(actor) : null;
  if (!rec) return { hexes: 0, meters: 0, turns: 0, backward: 0, terrain: 0, terrainParts: {}, stand: 0, mp: 0, mode: 'stationary', modeSet: false };
  const { hexes, meters, turns, backward, modeSet } = rec;
  const standing = standMP(actor);
  const mode = modeSet ? rec.mode : inferMode(actor, hexes, turns, rec.terrain, standing);
  // MP spent: hexes plus hexside turns ('Mechs / ground vehicles, not when
  // jumping) plus terrain and level changes from the map and attempts to stand (not when jumping).
  const terrain = mode === 'jumped' ? 0 : rec.terrain, stand = mode === 'jumped' ? 0 : standing;
  const mp = hexes + (turnsCostMP(actor, mode) ? turns : 0) + terrain + stand;
  return { hexes, meters, turns, backward, terrain, terrainParts: terrain ? rec.terrainParts : {}, stand, mp, mode, modeSet };
}

/** Save a movement record (and, with `psr`, the pending Piloting Skill Rolls) in one write. */
async function saveRecord(actor, rec, psr = null) {
  rec.hexes = metersToHexes(rec.meters, GROUND_HEX_M, { sameHex: false });
  if (!rec.modeSet) rec.mode = inferMode(actor, rec.hexes, rec.turns, rec.terrain, standMP(actor));
  const upd = { 'flags.mech-foundry.moved': { ...rec, terrainParts: partsList(rec.terrainParts), openParts: partsList(rec.openParts), log: rec.log.slice(-100) } };
  if (psr) upd['flags.mech-foundry.psr'] = { reasons: psr, plus20: !!pendingPSR(actor)?.plus20 };
  await actor.update(upd);
}

/**
 * Set this turn's movement by hand (the sheet, a sideslip): `hexes` replaces
 * the distance moved, `mode` the movement mode ('auto' to infer it again).
 * Declaring a jump after the token moved drops the Piloting Skill Rolls its
 * path over the ground queued (only the landing hex counts); taking it back
 * restores those not rolled yet.
 */
export async function setMovement(actor, changes = {}) {
  if (actor && currentTurnKey()) await inOrder(actor, () => applyMovement(actor, changes));
}

async function applyMovement(actor, { hexes, mode }) {
  const rec = moveRecord(actor);
  if (!rec) return;
  const before = movedThisTurn(actor).mode;
  if (hexes != null) rec.meters = Math.max(0, num(hexes)) * GROUND_HEX_M;
  if (mode !== undefined) { rec.modeSet = mode !== 'auto'; rec.mode = mode; }
  const jumps = rec.modeSet && rec.mode === 'jumped';
  let psr = null;
  if (actor.type === 'mech' && rec.log.length && jumps !== (before === 'jumped')) {
    const { mine, rest } = splitPSR(actor, rec.log);
    psr = jumps ? [...rest, ...(rec.log.at(-1).landing ?? [])] : [...rest, ...rec.heldPsr];
    rec.heldPsr = jumps ? mine : [];
  }
  await saveRecord(actor, rec, psr);
}

/** Pending Piloting Skill Rolls: those queued by these moves, and the rest. */
function splitPSR(actor, entries) {
  const ids = new Set(entries.map(e => e.id));
  const reasons = pendingPSR(actor)?.reasons ?? [];
  return { mine: reasons.filter(r => ids.has(r.move)), rest: reasons.filter(r => !ids.has(r.move)) };
}

/**
 * MP spent this turn, spelled out: "7 MP: 4 hexes + 1 turn + terrain 2 (light woods +2)",
 * or just "4 hexes" when nothing but hexes was spent.
 */
export function mpBreakdown(mv) {
  const h = `${mv.hexes} hex${mv.hexes === 1 ? '' : 'es'}`;
  const turns = mv.mp - mv.hexes - num(mv.terrain) - num(mv.stand);
  if (mv.mp <= mv.hexes) return h;
  const bits = [h];
  if (turns > 0) bits.push(`${turns} turn${turns === 1 ? '' : 's'}`);
  if (num(mv.terrain) > 0) bits.push(`terrain ${mv.terrain}${Object.keys(mv.terrainParts ?? {}).length ? ` (${terrainPartsText(mv.terrainParts)})` : ''}`);
  if (num(mv.stand) > 0) bits.push(`standing up ${mv.stand}`);
  return `${mv.mp} MP: ${bits.join(' + ')}`;
}

/** "4 hexes (95 m)" */
function hexText(mv) {
  return `${mv.hexes} hex${mv.hexes === 1 ? '' : 'es'}${mv.meters && mv.meters !== mv.hexes * GROUND_HEX_M ? ` (${formatMeters(mv.meters)})` : ''}`;
}

/** Target movement modifier from hexes moved (Attack Modifiers Table). */
export function targetMoveMod(hexes) {
  const h = num(hexes);
  if (h <= 2) return 0;
  if (h <= 4) return 1;
  if (h <= 6) return 2;
  if (h <= 9) return 3;
  if (h <= 17) return 4;
  if (h <= 24) return 5;
  return 6;
}

/* ------------------------------------------------------------------ */
/*  Token movement hooks                                                */
/* ------------------------------------------------------------------ */

/** World setting: are units held to the Movement Phase? (on by default) */
export function phaseRuleOn() {
  try { return game.settings.get("mech-foundry", "enforceMovementPhase") !== false; } catch { return true; }
}

/** A physical attack that displaces units lets them move once this turn. */
export function mayMoveOutOfPhase(actor) {
  const key = currentTurnKey();
  return !!key && actor?.flags?.['mech-foundry']?.mayMove?.key === key;
}

/**
 * Does moving this unit's token now count as the unit's own movement (MP,
 * facing, terrain)? Only in the Movement Phase: later in the turn the token is
 * being displaced or put right. With the phase rule off a table may never step
 * through the phases, so then every move counts except a displacement.
 */
export function moveCounts(actor) {
  if (!currentTurnKey()) return false;
  const phase = game.combat.phaseName;
  return !phase || phase === 'Movement' || (!phaseRuleOn() && !mayMoveOutOfPhase(actor));
}

const place = (p) => ({ x: num(p?.x), y: num(p?.y), rotation: num(p?.rotation) });
const samePoint = (a, b) => Math.hypot(num(a?.x) - num(b?.x), num(a?.y) - num(b?.y)) <= 1;
const samePlace = (a, b) => samePoint(a, b) && (num(a.rotation) - num(b.rotation)) % 360 === 0;

/** The points of a move: from → waypoints → to (top-left positions; repeats dropped). */
function movePath(from, waypoints, to) {
  const path = [{ x: num(from.x), y: num(from.y) }];
  for (const w of [...(waypoints ?? []), to]) {
    const last = path.at(-1), p = { x: num(w.x ?? last.x), y: num(w.y ?? last.y) };
    if (!samePoint(last, p)) path.push(p);
  }
  return path;
}

const undoing = (doc, options, movement = null) => !!options.isUndo || options.method === 'undo'
  || options.movement?.[doc.id]?.method === 'undo' || movement?.method === 'undo';

/**
 * The logged charges an undo takes back: the token was at `at` and returns to
 * `back`. Newest first; empty when its last logged charge didn't end at `at`
 * (what is being undone was never charged).
 */
function undoneCharges(actor, tokenId, at, back) {
  const mine = (moveRecord(actor)?.log ?? []).filter(e => e.token === tokenId).reverse();
  if (!mine.length || !samePlace(mine[0].to, at)) return [];
  const i = mine.findIndex(e => samePoint(e.from, e.to) && !e.meters ? samePlace(e.from, back) : samePoint(e.from, back));
  return i < 0 ? [] : mine.slice(0, i + 1);
}

// One at a time per unit: each charge reads the record the one before it saved.
const queues = new Map();
function inOrder(actor, fn) {
  const next = (queues.get(actor.uuid) ?? Promise.resolve()).then(fn).catch(err => console.error("mech-foundry | movement record", err));
  queues.set(actor.uuid, next);
  return next;
}

// A drag through waypoints may arrive as several moves, one per checkpoint, each
// linked to the last by movement.chain. By token id: the facing the unit had
// reached, the points ahead and whether it keeps its facing, for the move that
// goes on from there.
const legs = new Map();

/**
 * Track token movement while a combat is running (metres → 30 m hexes), on the
 * moving user's client. preUpdateToken turns the token to its direction of
 * travel and notes where it stood (options.mfMove, by token id — one update can
 * move several tokens). moveToken then charges the path actually travelled,
 * which is right whether Foundry performs a waypoint drag as one move or many;
 * updateToken charges turns on the spot. Undoing either refunds its charge.
 */
export function registerMovementTracking() {
  Hooks.on("preUpdateToken", (doc, changes, options, userId) => {
    if (userId !== game.user.id || options.mfSystem) return;
    const actor = doc.actor;
    const waypoints = options.movement?.[doc.id]?.waypoints;
    const moved = 'x' in changes || 'y' in changes || !!waypoints?.length;
    const rotated = 'rotation' in changes;
    if (!FACING_TYPES.has(actor?.type) || (!moved && !rotated)) return;
    const at = place(doc._source);
    const to = { x: changes.x ?? at.x, y: changes.y ?? at.y };
    const start = (options.mfMove ??= {})[doc.id] = { ...at, turnOnly: !moved, turned: rotated };
    if (undoing(doc, options)) {
      const undone = moved && !rotated ? undoneCharges(actor, doc.id, at, to) : [];
      if (undone.length) changes.rotation = undone.at(-1).from.rotation;
      return;
    }
    // Displaced, or moved by the GM later in the turn: the facing stays.
    if (!moved || (currentTurnKey() && !moveCounts(actor))) return;
    // Auto-facing: the unit turns to its direction of travel along the path
    // (a leg straight back is backing up). Alt keeps its facing.
    const path = movePath(at, waypoints, to);
    const leg = legs.get(doc.id);
    const goesOn = leg && samePoint(leg.at, at) && leg.ahead.some(p => samePoint(p, path.at(-1))) ? leg : null;
    start.keep = goesOn?.keep ?? (!autoFacing() || !!game.keyboard?.isModifierActive?.('Alt'));
    if (start.keep || rotated) return;
    const facing = pathFacing(goesOn?.facing ?? tokenFacing(at), path).facing;
    if (facing !== tokenFacing(at)) changes.rotation = facingRotation(facing);
  });

  Hooks.on("moveToken", (doc, movement, options, user) => {
    if ((user?.id ?? user) !== game.user.id || options.mfSystem) return;
    const actor = doc.actor;
    const start = options.mfMove?.[doc.id] ?? { ...place(movement.origin), rotation: num(doc._source.rotation) };
    if (start.turnOnly || !FACING_TYPES.has(actor?.type)) return;
    const end = place(doc._source);
    if (undoing(doc, options, movement)) { legs.delete(doc.id); return tracked(actor) ? inOrder(actor, () => refund(actor, doc.id, start, end)) : undefined; }
    if (!moveCounts(actor)) { legs.delete(doc.id); return; }
    const path = movePath(movement.origin ?? start, movement.passed?.waypoints, end);
    const leg = legs.get(doc.id);
    const goesOn = leg && (movement.chain ?? []).includes(leg.id) ? leg : null;
    const facing = goesOn?.facing ?? tokenFacing(start);
    const pf = pathFacing(facing, path, { hold: start.keep || start.turned });
    const reached = start.turned ? tokenFacing(end) : pf.facing;
    const pending = movement.pending?.waypoints ?? [];
    if (pending.length) legs.set(doc.id, { id: movement.id, facing: reached, keep: !!start.keep, at: end, ahead: movePath(end, pending, end).slice(1) });
    else legs.delete(doc.id);
    if (path.length < 2 || !tracked(actor)) return;
    const turns = start.turned ? hexsideTurns(facing, reached) : pf.turns;
    const move = { token: doc.id, from: { ...path[0], rotation: num(start.rotation) }, to: end, turns, backward: pf.backward, facing: start.keep ? null : facing, key: currentTurnKey(),
      points: path.map(p => tokenCenter(doc, p)), scene: doc.parent ?? globalThis.canvas?.scene };
    return inOrder(actor, () => charge(actor, move)).then(t => t && terrainAftermath(actor, t, { backward: move.backward > 0 }));
  });

  // Turning in place (Q / E, the HUD or the rotation handle).
  Hooks.on("updateToken", (doc, changes, options, userId) => {
    const start = options.mfMove?.[doc.id];
    if (userId !== game.user.id || options.mfSystem || !start?.turnOnly || !('rotation' in changes)) return;
    const actor = doc.actor;
    if (!tracked(actor)) return;
    const end = place(doc._source);
    if (undoing(doc, options)) return inOrder(actor, () => refund(actor, doc.id, start, end));
    const turns = hexsideTurns(tokenFacing(start), tokenFacing(end));
    if (!turns || !moveCounts(actor)) return;
    return inOrder(actor, () => charge(actor, { token: doc.id, from: place(start), to: end, turns, backward: 0, key: currentTurnKey() }));
  });
}

const tracked = (actor) => !!currentTurnKey() && TRACKED_TYPES.has(actor?.type) && (actor.isOwner || game.user.isGM);

/** Add a move (or a turn in place) to this turn's record and log what it cost. Returns the terrain it passed, if any. */
async function charge(actor, { token, from, to, turns, backward, facing = null, key, points = null, scene = null }) {
  const rec = moveRecord(actor);
  if (rec?.key !== key) return; // the round advanced meanwhile
  const jumps = rec.modeSet && rec.mode === 'jumped';
  const d = points ? measureMeters(points) : null;
  const meters = d ? d.meters ?? num(d.hexes) * GROUND_HEX_M : 0;
  // Terrain along the path (the map's terrain regions): extra MP, prohibited
  // terrain, Piloting Skill Rolls, facing changes on pavement.
  const regions = d?.meters > 0 ? terrainRegions(scene) : [];
  const t = regions.length ? pathTerrain(actor, points, { regions, mode: rec.modeSet ? rec.mode : '', startFacing: facing, priorMeters: rec.meters,
    open: { parts: rec.openParts, psr: rec.openPsr } }) : null;
  if (!meters && !turns) return;
  const entry = { id: foundry.utils.randomID(), token, from, to, meters, turns, backward, terrain: t?.mp ?? 0, parts: partsList(t?.parts),
    openParts: partsList(rec.openParts), openPsr: rec.openPsr, landing: [], dropped: [] };
  const falls = actor.type === 'mech' && !actor.system?.conditions?.prone;
  const own = (list) => (falls ? list ?? [] : []).map(r => ({ ...r, move: entry.id }));
  const queued = own(t?.psr);
  entry.landing = own(t?.landing);
  let psr = null;
  if (jumps) {
    // Only where the jump ends counts: this landing replaces the last one's.
    const { mine, rest } = splitPSR(actor, rec.log);
    entry.dropped = mine;
    if (mine.length || queued.length) psr = [...rest, ...queued];
  } else if (queued.length) psr = [...(pendingPSR(actor)?.reasons ?? []), ...queued];
  rec.meters = round6(rec.meters + meters);
  rec.turns += turns;
  rec.backward += backward;
  rec.terrain += entry.terrain;
  for (const { label, mp } of entry.parts) rec.terrainParts[label] = (rec.terrainParts[label] ?? 0) + mp;
  if (t) { rec.openParts = t.open.parts; rec.openPsr = t.open.psr; }
  else if (meters) { rec.openParts = {}; rec.openPsr = []; }
  rec.log.push(entry);
  await saveRecord(actor, rec, psr);
  // The over-MP warning (tw-phase.mjs).
  Hooks.callAll("mechFoundryUnitMoved", actor, t);
  return t && { ...t, psr: queued };
}

/** An undone move or turn: take back what it (and any later move undone with it) charged. */
async function refund(actor, tokenId, at, back) {
  const undone = undoneCharges(actor, tokenId, at, back);
  if (!undone.length) return;
  const rec = moveRecord(actor);
  const ids = new Set(undone.map(e => e.id));
  const { mine, rest } = splitPSR(actor, undone);
  const dropped = undone.flatMap(e => e.dropped ?? []).filter(r => !ids.has(r.move));
  for (const e of undone) {
    rec.meters = Math.max(0, round6(rec.meters - num(e.meters)));
    rec.turns = Math.max(0, rec.turns - num(e.turns));
    rec.backward = Math.max(0, rec.backward - num(e.backward));
    rec.terrain = Math.max(0, rec.terrain - num(e.terrain));
    for (const { label, mp } of e.parts ?? []) {
      rec.terrainParts[label] = num(rec.terrainParts[label]) - mp;
      if (rec.terrainParts[label] <= 0) delete rec.terrainParts[label];
    }
  }
  const first = undone.at(-1);
  rec.openParts = partsObject(first.openParts);
  rec.openPsr = [...(first.openPsr ?? [])];
  rec.heldPsr = rec.heldPsr.filter(r => !ids.has(r.move));
  rec.log = rec.log.filter(e => !ids.has(e.id));
  await saveRecord(actor, rec, mine.length || dropped.length ? [...rest, ...dropped] : null);
}

/**
 * After a move through terrain: roll the building walls it passed and tell the
 * mover (and the GM) which Piloting Skill Rolls are owed.
 */
async function terrainAftermath(actor, t, { backward = false } = {}) {
  // Building walls passed: rolled now (a failure is damage, not a fall).
  if (t.walls?.length) {
    const { resolveBuildingWalls } = await import("./tw-buildings.mjs");
    await resolveBuildingWalls(actor, t.walls, { backward });
  }
  const notes = [];
  if (t.psr.length) notes.push(`${t.psr.length === 1 ? 'a Piloting Skill Roll' : `${t.psr.length} Piloting Skill Rolls`} pending (${t.psr.map(r => `${r.label}${r.mod ? ` ${r.mod > 0 ? '+' : '−'}${Math.abs(r.mod)}` : ''}`).join('; ')}) — roll from the sheet or the GM checklist`);
  if (t.skidTurns && movedThisTurn(actor).mode === 'ran') notes.push(`turned on pavement / ice while ${actor.type === 'mech' ? 'running' : 'flanking'} — make a Skid check from the sheet`);
  for (const n of t.notes ?? []) notes.push(n);
  if (!notes.length) return;
  const text = `${actor.name}: ${notes.join('; ')}.`;
  ui.notifications?.info?.(text);
  const gms = game.users?.filter?.(u => u.isGM).map(u => u.id) ?? [];
  await ChatMessage.create({ whisper: [...new Set([game.user.id, ...gms])], speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-mountain"></i> ${text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</div>` });
}

/** Unit types whose tokens face (and auto-face) on the map. */
const FACING_TYPES = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry', 'aerospace_fighter', 'small_craft']);

/** World setting: turn unit tokens to face their direction of travel. */
function autoFacing() {
  try { return game.settings.get("mech-foundry", "autoFaceUnits") !== false; } catch { return true; }
}

/* ------------------------------------------------------------------ */
/*  Attack Modifiers Table                                              */
/* ------------------------------------------------------------------ */

/** Map a weapon's free-text location to a mech arm key ('la' / 'ra'), if any. */
export function weaponArm(weapon) {
  const loc = String(weapon?.location ?? '').trim().toLowerCase();
  if (['la', 'left arm', 'l arm', 'larm'].includes(loc)) return 'la';
  if (['ra', 'right arm', 'r arm', 'rarm'].includes(loc)) return 'ra';
  return null;
}

const VEHICLE_LOC_WORDS = {
  front: ['front', 'f', 'fr', 'nose'], rear: ['rear', 'rr', 'back', 'aft'],
  left: ['left', 'l', 'ls', 'left side', 'lside'], right: ['right', 'r', 'rs', 'right side', 'rside'],
  turret: ['turret', 't', 'tur'], rotor: ['rotor'], body: ['body', 'hull']
};

/** A vehicle weapon's location key from its free-text Loc. */
export function vehicleWeaponLocation(weapon) {
  const raw = String(weapon?.location ?? '').trim().toLowerCase();
  for (const [key, words] of Object.entries(VEHICLE_LOC_WORDS)) if (words.includes(raw)) return key;
  return null;
}

/**
 * Standing Driving Skill Roll modifiers for a vehicle: motive damage (+1 / +2 /
 * +3, each once), driver or VTOL pilot hit +2, commander hit +1, VTOL flight
 * stabilizer hit +3.
 */
export function vehicleDrivingMods(actor) {
  const sys = actor?.system || {};
  const mods = [];
  const m = num(sys.crits?.motiveDriving);
  if (m) mods.push({ label: 'Motive damage', value: m });
  if (sys.crew?.driverHit) mods.push({ label: sys.movementType === 'vtol' ? 'Pilot hit' : 'Driver hit', value: 2 });
  if (sys.crew?.commanderHit) mods.push({ label: 'Commander hit', value: 1 });
  if (sys.crits?.flightStabilizer) mods.push({ label: 'Flight stabilizer', value: 3 });
  return mods;
}

/** Destroyed actuators in a mech location, by kind. */
export function destroyedActuators(actor, loc) {
  return actuatorsInSlots(actor?.system?.critSlots?.[loc]);
}

/** Count destroyed actuators, by kind, in a location's critical-slot list. */
export function actuatorsInSlots(slots = []) {
  const out = { shoulder: 0, upperArm: 0, lowerArm: 0, hand: 0, hip: 0, upperLeg: 0, lowerLeg: 0, foot: 0 };
  for (const s of slots || []) {
    if (!s?.hit || s.type !== 'actuator') continue;
    const n = String(s.name || '').toLowerCase();
    if (n.includes('shoulder')) out.shoulder++;
    else if (n.includes('upper arm')) out.upperArm++;
    else if (n.includes('lower arm')) out.lowerArm++;
    else if (n.includes('hand')) out.hand++;
    else if (n.includes('hip')) out.hip++;
    else if (n.includes('upper leg')) out.upperLeg++;
    else if (n.includes('lower leg')) out.lowerLeg++;
    else if (n.includes('foot')) out.foot++;
  }
  return out;
}

/** Is a location destroyed (structure reduced to 0 on a configured location)? */
export function locationDestroyed(actor, loc) {
  const st = actor?.system?.structure?.[loc];
  return !!st && num(st.max) > 0 && num(st.value) <= 0;
}

/** Linked pilot/crew character of a unit, if any. */
export function linkedCrew(actor) {
  const crew = actor?.system?.pilot || actor?.system?.crew || {};
  return crew.actorId ? game.actors?.get(crew.actorId) ?? null : null;
}

/** Is the unit's warrior unconscious (sheet pilot, or the linked character)? */
export function pilotUnconscious(actor) {
  const crew = actor?.system?.pilot || actor?.system?.crew || {};
  const linked = linkedCrew(actor);
  if (linked) return !!linked.system?.unconscious;
  return !!crew.unconscious || num(crew.hits) >= 6;
}

/** Immobile target: shut down, unconscious warrior, or a vehicle marked immobile. */
export function isImmobile(actor) {
  if (!actor) return false;
  const c = actor.system?.conditions || {};
  if (c.shutdown || c.immobile) return true;
  if (['mech', 'protomech', 'ground_vehicle'].includes(actor.type) && pilotUnconscious(actor)) return true;
  return false;
}

/**
 * Automatic modifiers for a weapon attack (everything the sheet data can
 * determine). Range-dependent ones (range bracket, minimum range, prone target)
 * are applied after the dialog from the entered range — see rangeDependentMods.
 * @returns {Array<{key, label, value, hint}>}
 */
export function autoAttackMods(attacker, weapon, targetActor) {
  const mods = [];
  const add = (key, label, value, hint = '') => mods.push({ key, label, value, hint });

  // Attacker movement (ground units only; infantry never add it).
  if (TRACKED_TYPES.has(attacker?.type) && !isInfantry(attacker)) {
    const mv = movedThisTurn(attacker);
    const m = MOVE_MODES.find(x => x.key === mv.mode);
    const lbl = attacker.type === 'ground_vehicle' ? m.vlabel : m.label;
    add('attackerMove', `Attacker ${lbl.toLowerCase()}`, MODE_MOD[mv.mode], `${mv.hexes ? `${hexText(mv)}, ` : ''}${lbl}${mv.modeSet ? '' : currentTurnKey() ? ' (auto)' : ''}`);
  }
  // The linked warrior's A Time of War injury / fatigue (see tw-skills.mjs).
  for (const m of crewConditionMods(attacker)) add(m.key, m.label, m.value, m.hint);
  if (attacker?.type === 'mech' && attacker.system?.conditions?.prone) add('attackerProne', 'Attacker prone', 2, '');
  // Skidding (TW p. 63): +1 to a skidding unit's attacks, +2 to attacks against it, that turn.
  const skidded = (a) => !!currentTurnKey() && a?.flags?.['mech-foundry']?.skid?.key === currentTurnKey();
  if (skidded(attacker)) add('attackerSkid', 'Attacker skidded', 1, '');

  // The weapon's own to-hit modifier (pulse lasers −2 …).
  if (weapon) {
    const th = weaponOwnToHit(weapon, attacker);
    if (th) add('weaponMod', /pulse/i.test(weapon.name || '') ? 'Pulse laser' : 'Weapon modifier', th, weapon.name || '');
  }

  // Attacker 'Mech damage (weapon attacks only).
  if (attacker?.type === 'mech') {
    if (num(attacker.system?.systemHits?.sensors) > 0) add('sensors', 'Sensor hit', 2, '');
    const arm = weaponArm(weapon);
    if (arm) {
      const a = destroyedActuators(attacker, arm);
      if (a.shoulder) add('actuators', 'Shoulder hit', 4, `weapon in ${arm.toUpperCase()}`);
      else if (a.upperArm + a.lowerArm) add('actuators', 'Arm actuators', a.upperArm + a.lowerArm, `weapon in ${arm.toUpperCase()}`);
    }
  }
  if (isProto(attacker)) for (const m of protoAttackMods(attacker, weapon)) add(m.key, m.label, m.value, '');
  if (attacker?.type === 'ground_vehicle') {
    const crits = attacker.system?.crits || {};
    if (num(crits.sensorHits) > 0) add('sensors', 'Sensor hits', num(crits.sensorHits), 'vehicle crits');
    if (attacker.system?.crew?.commanderHit) add('commander', 'Commander hit', 1, '');
    if (attacker.system?.crew?.coPilotHit) add('coPilot', 'Co-pilot hit', 1, '');
    if (crits.flightStabilizer) add('flightStab', 'Flight stabilizer hit', 1, '');
    // Stabilizer hit: double the attacker movement modifier for weapons in that location.
    const stab = { front: 'stabFront', rear: 'stabRear', left: 'stabLeft', right: 'stabRight', turret: 'stabTurret' }[vehicleWeaponLocation(weapon)];
    if (weapon && stab && crits[stab]) add('stabilizer', 'Stabilizer hit', MODE_MOD[movedThisTurn(attacker).mode] ?? 0, `weapon in the ${vehicleWeaponLocation(weapon)}`);
  }

  // Target.
  if (targetActor) {
    if (isImmobile(targetActor)) add('immobile', 'Target immobile', -4, '');
    else if (TRACKED_TYPES.has(targetActor.type)) {
      const mv = movedThisTurn(targetActor);
      const v = targetMoveMod(mv.hexes) + (mv.mode === 'jumped' ? 1 : 0);
      add('targetMove', `Target moved ${mv.hexes} hex${mv.hexes === 1 ? '' : 'es'}${mv.mode === 'jumped' ? ', jumped' : ''}`, v, hexText(mv));
    }
    // Battle armor's spread-out formation: +1 for non-infantry attackers.
    if (targetActor.type === 'battle_armor' && !isInfantry(attacker)) add('battleArmor', 'Battle armor target', 1, '');
    for (const m of concealmentMods(targetActor, movedThisTurn(targetActor).hexes)) add(m.key, m.label, m.value, m.hint);
    // Airborne VTOL: an additional +1 target movement modifier (TW p. 197).
    if (targetActor.type === 'ground_vehicle' && targetActor.system?.movementType === 'vtol' && num(targetActor.system?.elevation) >= 1) add('airborneVTOL', 'Airborne VTOL', 1, `elevation ${num(targetActor.system.elevation)}`);
    if (skidded(targetActor)) add('targetSkid', 'Target skidded', 2, '');
  }
  return mods;
}

/**
 * A weapon's own to-hit modifier: the sheet's "To-Hit" value when set (imported
 * weapons carry it), otherwise looked up in the equipment catalog by name.
 */
export function weaponOwnToHit(weapon, attacker = null) {
  if (weapon?.toHit !== undefined && weapon.toHit !== null && weapon.toHit !== '') return num(weapon.toHit);
  const clan = /clan/i.test(attacker?.system?.techBase || '') || /\bclan\b|\(c\)|^cl/i.test(weapon?.name || '');
  return catalogToHit(weapon?.name, { clan, ba: attacker?.type === 'battle_armor' });
}

/** Range-dependent modifiers: minimum range and a prone target (−2 adjacent / +1 otherwise). */
export function rangeDependentMods(weapon, targetActor, range) {
  const mods = [];
  const min = num(weapon?.rangeMin);
  if (range != null && min > 0 && range <= min) {
    mods.push({ label: `Minimum range (${min})`, value: min - range + 1 });
  }
  if (targetActor?.type === 'mech' && targetActor.system?.conditions?.prone && range != null) {
    mods.push({ label: 'Target prone', value: range <= 1 ? -2 : 1 });
  }
  return mods;
}

/** Terrain / cover / secondary-target modifiers from the dialog inputs. */
export function terrainMods({ lightWoods = 0, heavyWoods = 0, targetWoods = 'none', partialCover = false, secondary = 'none' } = {}) {
  const mods = [];
  if (lightWoods > 0) mods.push({ label: `Light woods/smoke between ×${lightWoods}`, value: lightWoods });
  if (heavyWoods > 0) mods.push({ label: `Heavy woods/smoke between ×${heavyWoods}`, value: 2 * heavyWoods });
  if (targetWoods === 'light') mods.push({ label: 'Target in light woods/smoke', value: 1 });
  if (targetWoods === 'heavy') mods.push({ label: 'Target in heavy woods/smoke', value: 2 });
  if (partialCover) mods.push({ label: 'Partial cover', value: 1 });
  if (secondary === 'front') mods.push({ label: 'Secondary target (front arc)', value: 1 });
  if (secondary === 'side') mods.push({ label: 'Secondary target (side/rear)', value: 2 });
  return mods;
}
