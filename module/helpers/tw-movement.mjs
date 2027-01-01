/**
 * Movement tracking and the Attack Modifiers Table. 'Mechs follow the BattleTech
 * core rulebook (2026); other units move as in Total Warfare.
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
import { taxiMP } from "./tw-aero.mjs";
import { isShip, landed } from "./tw-ship.mjs";
import { spiritRolls } from "./spirit.mjs";
import { faultEffects, stabilizerFault } from "./tw-faults.mjs";
import { faultMods } from "./tw-workshop.mjs";
import { armorAt } from "./tw-armor.mjs";
import { ambushTarget, phaseRuleOn } from "./tw-phase-lock.mjs";
import { currentPhaseKey, currentTurnKey, fallingOf, justDropped } from "./tw-turn.mjs";
import { narcPods } from "./tw-weapons.mjs";
import { taserDown, taserState } from "./tw-taser.mjs";
import { beastOf, concealmentMods, infantryMP, isInfantry, ridersOf } from "./tw-infantry.mjs";
import { catalogToHit } from "./megamek-import.mjs";
import { crewConditionMods } from "./tw-skills.mjs";
import { GROUND_HEX_M, formatMeters, measureMeters, metersToHexes } from "./tw-scale.mjs";
import { bearing, backwardLegs, facingRotation, HEXSIDE, hexsideTurns, tokenFacing, torsoFacing, turnsCostMP, twistOf } from "./tw-facing.mjs";
import { hexAt, pathTerrain, terrainPartsText, terrainRegions, tokenCenter } from "./tw-terrain.mjs";
import { gyroState, pendingPSR, standsThisTurn } from "./tw-psr.mjs";
import { locationGone } from "./tw-mech-locations.mjs";
import { isProto, protoAttackMods, protoEffectiveMP } from "./tw-proto.mjs";
import { cockpitMod, shieldMobility } from "./tw-mech-gear.mjs";
import { boostArmed, boostedRun, hasAES, tsmActive, unitGear } from "./tw-gear.mjs";

const num = (v) => Number(v) || 0;

/** Actor types whose movement is tracked (ground units). */
const TRACKED_TYPES = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry']);
/** Is what this unit moves on the map counted? Ground units, and aerospace units that have landed. */
export const tracks = (actor) => TRACKED_TYPES.has(actor?.type) || !!landed(actor);

export const MOVE_MODES = [
  { key: 'stationary', label: 'Stationary', vlabel: 'Stationary', mod: 0 },
  { key: 'walked', label: 'Walked', vlabel: 'Cruised', mod: 1 },
  { key: 'ran', label: 'Ran', vlabel: 'Flanked', mod: 2 },
  { key: 'jumped', label: 'Jumped', vlabel: 'Jumped', mod: 3 }
];
const MODE_MOD = Object.fromEntries(MOVE_MODES.map(m => [m.key, m.mod]));
export { MODE_MOD as MODE_MODS };

/**
 * What a 'Mech's legs are down to (core rulebook pp. 93, 98): { gone: legs
 * destroyed, hips, acts: other leg actuators hit, on legs still there }.
 */
export function legDamage(actor) {
  const out = { gone: 0, hips: 0, acts: 0 };
  if (actor?.type !== 'mech') return out;
  for (const leg of ['ll', 'rl']) {
    if (locationDestroyed(actor, leg)) { out.gone++; continue; }
    const a = actuatorsInSlots(actor.system?.critSlots?.[leg]);
    if (a.hip) out.hips++;
    out.acts += a.upperLeg + a.lowerLeg + a.foot;
  }
  return out;
}
/** A hip hit or a lost leg: only one level up or down at a time, and none backward (core rulebook pp. 47, 90). */
export const lameLegs = (actor) => { const d = legDamage(actor); return d.gone > 0 || d.hips > 0; };

/**
 * A 'Mech's current MP after damage and heat (core rulebook pp. 44–45, 93):
 * every leg actuator hit, hip included, is −1 Walking MP, but leg damage never
 * takes it below 1; with a leg destroyed it is 1, with both 0. Then heat: −1
 * per 5 points. TSM at heat 9+ is +2. Each destroyed jump jet slot is −1
 * Jumping MP. Running = Walking × 1.5, rounded up — × 2 with MASC or a
 * supercharger armed, × 2.5 with both; −1 with hardened armor.
 */
export function mechEffectiveMP(actor) {
  const sys = actor?.system || {};
  const base = num(sys.movement?.walk), jumpBase = num(sys.movement?.jump);
  const notes = [];
  const { gone: legsGone, hips, acts: legActs } = legDamage(actor);
  let walk = base;
  if (legsGone) { walk = legsGone >= 2 ? 0 : Math.min(1, base); notes.push(legsGone >= 2 ? 'no legs' : 'leg destroyed: 1 Walking MP'); }
  else if (hips + legActs) { walk = Math.max(Math.min(1, base), base - hips - legActs); notes.push(`leg damage −${base - walk}`); }
  const faults = faultEffects(actor);
  if (faults.mp) { walk = Math.max(Math.min(1, walk), walk - faults.mp); notes.push(`faulty repairs −${faults.mp}`); }
  const heatMP = Math.min(5, Math.floor(num(sys.heat?.value) / 5));
  if (heatMP) { walk = Math.max(0, walk - heatMP); notes.push(`heat −${heatMP}`); }
  if (clampedRiders(actor)) { walk = Math.max(0, walk - 1); notes.push('carrying battle armor −1'); }
  const shield = shieldMobility(actor);
  if (shield.mp) { walk = Math.max(0, walk - shield.mp); notes.push(...shield.notes); }
  // TSM at heat 9+: +2 Walking MP (tw-gear.mjs).
  if (tsmActive(actor) && legsGone < 2) { walk += 2; notes.push('TSM +2'); }
  // MASC / supercharger armed this turn: Running = Walking × 2 (× 2.5 with both).
  const gear = unitGear(actor);
  const masc = gear.masc.working && boostArmed(actor, 'masc'), sc = gear.supercharger.working && boostArmed(actor, 'supercharger');
  const heavy = legsGone < 2 && ['ll', 'rl'].some(leg => armorAt('mech', sys, leg) === 'hardened');
  const run = Math.max(0, (boostedRun(walk, masc, sc) ?? Math.ceil(walk * 1.5)) - (heavy ? 1 : 0));
  if (heavy) notes.push('hardened armor: Run −1');
  if (masc || sc) notes.push([masc && 'MASC', sc && 'supercharger'].filter(Boolean).join(' + '));
  const jets = Object.entries(sys.critSlots || {}).flatMap(([loc, slots]) => (slots || []).filter(x => x?.type === 'jumpJet' && (x.hit || locationGone(actor, loc)))).length;
  const jump = shield.grounded ? 0 : Math.max(0, jumpBase - jets - shield.mp - faults.jump);
  if (faults.jump) notes.push(`jump jets not right −${faults.jump}`);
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
  let cruise = Math.max(0, num(sys.movement?.cruise) - num(sys.crits?.motiveHits) - faultEffects(actor).mp);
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
  if (isInfantry(actor)) return infantryMP(actor).ground;
  if (landed(actor)) return taxiMP(actor);
  return num(mv.walk);
}

/**
 * Movement-phase Piloting Skill Rolls, rolled at the end of movement (core
 * rulebook pp. 111, 113): one for each damaged part – gyro, and each leg – that
 * a run of at least one hex (hip hit, leg destroyed) or a jump (any leg
 * actuator, leg destroyed) puts strain on; and one for each stretch of ground
 * that only trips a running 'Mech, crossed before it was clear that it ran
 * (`slips` in the movement log). Reasons for damage carry no extra modifier —
 * it is already in every roll's standing modifiers.
 */
export function movementPSRReasons(actor) {
  if (actor?.type !== 'mech' || actor.system?.conditions?.prone) return [];
  const mv = movedThisTurn(actor), sys = actor.system, out = [];
  const ran = mv.mode === 'ran' && mv.hexes > 0, jumped = mv.mode === 'jumped';
  if (!ran && !jumped) return out;
  const how = ran ? 'Ran' : 'Jumped', g = gyroState(sys);
  // A heavy-duty gyro only minds a jump, at +2 however often it was hit.
  if (g.hits && !g.destroyed && (jumped || !g.heavy)) out.push({ key: `${how}Gyro`, label: `${how} with a damaged gyro`, mod: g.heavy ? 2 - g.hits : 0, own: true });
  for (const [leg, side] of [['ll', 'left'], ['rl', 'right']]) {
    if (locationDestroyed(actor, leg)) { out.push({ key: `${how}_${leg}`, label: `${how} without its ${side} leg`, mod: 0 }); continue; }
    const a = actuatorsInSlots(sys.critSlots?.[leg]);
    if (a.hip || (jumped && (a.upperLeg || a.lowerLeg || a.foot))) out.push({ key: `${how}_${leg}`, label: `${how} on a damaged ${side} leg`, mod: 0 });
  }
  if (ran) for (const e of moveRecord(actor)?.log ?? []) out.push(...(e.slips ?? []).map(r => ({ ...r, own: true })));
  return out;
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
export function standMP(actor) {
  const stands = actor?.type === 'mech' ? standsThisTurn(actor) : 0;
  return stands ? stands * (mechEffectiveMP(actor).run === 1 ? 1 : 2) : 0;
}

/** Terrain MP by label: stored as [{ label, mp }], as an object by older versions. */
const partsList = (parts) => Object.entries(parts ?? {}).map(([label, mp]) => ({ label, mp }));
const partsObject = (list) => Array.isArray(list) ? Object.fromEntries(list.map(p => [p.label, p.mp])) : { ...(list ?? {}) };
const round6 = (n) => Math.round(n * 1e6) / 1e6;

/** This turn's stored record with every field present (a blank one when it is from another turn), or null outside combat. */
export function moveRecord(actor) {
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
    heldPsr: [...(rec.heldPsr ?? [])], log: [...(rec.log ?? [])],
    turned: rec.turned ?? null, // turned in place since it last moved: { hexes, heading, facing, slick }
    owesSkid: !!rec.owesSkid, asked: !!rec.asked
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
  // Moved, and all of it on pavement?
  const legs = rec.log.filter(e => e.meters > 0), road = legs.length > 0 && legs.every(e => e.road);
  return { hexes, meters, turns, backward, terrain, terrainParts: terrain ? rec.terrainParts : {}, stand, mp, mode, modeSet, road };
}

/** The way a unit was last travelling this turn (a bearing), or null: the direction it skids in. */
export function lastHeading(actor) {
  return moveRecord(actor)?.log.filter(e => e.heading != null).at(-1)?.heading ?? null;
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
 * the distance moved, `turns` the hexsides turned, `mode` the movement mode ('auto' to infer it again).
 * Declaring a jump after the token moved drops the Piloting Skill Rolls its
 * path over the ground queued (only the landing hex counts); taking it back
 * restores those not rolled yet.
 */
export async function setMovement(actor, changes = {}) {
  if (actor && currentTurnKey()) await inOrder(actor, () => applyMovement(actor, changes));
}

async function applyMovement(actor, { hexes, mode, turns }) {
  const rec = moveRecord(actor);
  if (!rec) return;
  const before = movedThisTurn(actor).mode;
  if (hexes != null) rec.meters = Math.max(0, num(hexes)) * GROUND_HEX_M;
  if (turns != null) rec.turns = Math.max(0, Math.trunc(num(turns)));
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

/** Where a token stands and which way its legs point (a twisted torso takes the token's rotation with it). */
const place = (p) => ({ x: num(p?.x), y: num(p?.y), rotation: turned(p?.rotation, -twistOf(p)) });
/** A rotation turned some hexsides. */
const turned = (rotation, hexsides) => hexsides ? ((num(rotation) + hexsides * HEXSIDE) % 360 + 360) % 360 : num(rotation);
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
  // (`end`: where the token was dropped, for a move the ground cut short.)
  if (!mine.length || !(samePlace(mine[0].to, at) || (mine[0].end && samePlace(mine[0].end, at)))) return [];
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

/** The rotation for a turn by hand: always one of the six facings, at least one hexside the way it was turned. */
function turnedRotation(from, to) {
  const was = torsoFacing({ rotation: from }), f = torsoFacing({ rotation: to });
  if (f !== was) return facingRotation(f);
  const by = ((num(to) - facingRotation(was)) % 360 + 540) % 360 - 180;
  return facingRotation(Math.abs(by) < 1 ? was : (was + Math.sign(by) + 6) % 6);
}

/**
 * Track token movement while a combat is running (metres → 30 m hexes), on the
 * moving user's client. A unit keeps its facing as it moves, whatever Foundry's
 * own auto-rotation wants; it turns only when it is turned (preMoveToken is the
 * one place Foundry lets auto-rotation be switched off). preUpdateToken notes
 * where the token stood (options.mfMove, by token id — one update can move
 * several tokens). moveToken then charges the path actually travelled, which is
 * right whether Foundry performs a waypoint drag as one move or many;
 * updateToken charges turns on the spot. Undoing either refunds its charge.
 */
export function registerMovementTracking() {
  Hooks.on("preUpdateToken", (doc, changes, options, userId) => {
    // A displaced unit keeps its facing too.
    if (options.mfDisplaced) {
      if (!('x' in changes) && !('y' in changes)) return;
      delete changes.rotation;
    }
    if (userId !== game.user.id || options.mfSystem) return;
    const actor = doc.actor;
    const movement = options.movement?.[doc.id];
    const moved = 'x' in changes || 'y' in changes || !!movement?.waypoints?.length;
    const rotated = 'rotation' in changes;
    if (!faces(actor) || (!moved && !rotated)) return;
    const at = place(doc._source);
    const to = { x: changes.x ?? at.x, y: changes.y ?? at.y };
    (options.mfMove ??= {})[doc.id] = { ...at, turnOnly: !moved };
    if (undoing(doc, options)) {
      const undone = moved && !rotated ? undoneCharges(actor, doc.id, at, to) : [];
      if (undone.length) changes.rotation = turned(undone.at(-1).from.rotation, twistOf(doc._source));
      return;
    }
    if (!moved) { changes.rotation = turnedRotation(doc._source.rotation, changes.rotation); return; }
    delete changes.rotation;
  });

  // Without this the token swings round on every screen while it moves, then snaps back.
  Hooks.on("preMoveToken", (doc, movement, options) => {
    if (options?.mfDisplaced || faces(doc.actor)) movement.autoRotate = false;
  });

  Hooks.on("moveToken", (doc, movement, options, user) => {
    if ((user?.id ?? user) !== game.user.id || options.mfSystem) return;
    const actor = doc.actor;
    const start = options.mfMove?.[doc.id] ?? { ...place(movement.origin), rotation: place(doc._source).rotation };
    if (start.turnOnly || !faces(actor)) return;
    const end = place(doc._source);
    if (undoing(doc, options, movement)) return tracked(actor) ? inOrder(actor, () => refund(actor, doc.id, start, end)) : undefined;
    if (!moveCounts(actor)) return;
    const path = movePath(movement.origin ?? start, movement.passed?.waypoints, end);
    if (path.length < 2 || !tracked(actor)) return;
    const move = { token: doc.id, from: { ...path[0], rotation: num(start.rotation) }, to: end, turns: 0, backward: backwardLegs(tokenFacing(start), path), key: currentTurnKey(),
      points: path.map(p => tokenCenter(doc, p)), scene: doc.parent ?? globalThis.canvas?.scene };
    return inOrder(actor, async () => { await askJump(actor, move); return charge(actor, move); }).then(t => t && afterMove(actor, t, move, doc));
  });

  // Turning in place (Q / E, the HUD or the rotation handle). A torso twist leaves the legs, so it costs nothing.
  Hooks.on("updateToken", (doc, changes, options, userId) => {
    const start = options.mfMove?.[doc.id];
    if (userId !== game.user.id || options.mfSystem || !start?.turnOnly || !('rotation' in changes)) return;
    const actor = doc.actor;
    if (!tracked(actor)) return;
    const end = place(doc._source);
    if (samePlace(start, end)) return;
    if (undoing(doc, options)) return inOrder(actor, () => refund(actor, doc.id, start, end));
    const turns = hexsideTurns(tokenFacing(start), tokenFacing(end));
    if (!turns || !moveCounts(actor)) return;
    const here = hexAt(tokenCenter(doc, end), terrainRegions(doc.parent ?? globalThis.canvas?.scene));
    const slick = here.paved || here.ice, mech = actor.type === 'mech', muddy = mech && here.mud && !here.paved;
    return inOrder(actor, () => charge(actor, { token: doc.id, from: place(start), to: end, turns, backward: 0, key: currentTurnKey(), slick: slick && !mech, muddy }))
      .then(async (t) => {
        if (t) Hooks.callAll("mechFoundryUnitMoved", actor, null);
        if (t?.mud) return terrainAftermath(actor, { psr: t.psr, hazards: autoRolls() ? [{ type: 'psr', p: tokenCenter(doc, end), ...t.mud }] : [] }, { doc });
        return slick && !mech && !autoRolls() ? terrainAftermath(actor, { psr: [], skidTurns: turns }) : undefined;
      });
  });
}

const tracked = (actor) => !!currentTurnKey() && tracks(actor) && (actor.isOwner || game.user.isGM);

/** Add a move (or a turn in place) to this turn's record and log what it cost. Returns the terrain it passed, if any. */
async function charge(actor, { token, from, to, turns, backward, key, points = null, scene = null, slick = false, muddy = false }) {
  const rec = moveRecord(actor);
  if (rec?.key !== key) return; // the round advanced meanwhile
  const jumps = rec.modeSet && rec.mode === 'jumped';
  const d = points ? measureMeters(points) : null;
  const meters = d ? d.meters ?? num(d.hexes) * GROUND_HEX_M : 0;
  // Terrain along the path (the map's terrain regions): extra MP, prohibited
  // terrain, Piloting Skill Rolls.
  const regions = d?.meters > 0 ? terrainRegions(scene) : [];
  const { mineRegions, minesAlong } = await import("./tw-mines.mjs"), fields = d?.meters > 0 ? mineRegions(scene) : [];
  const t = regions.length || fields.length ? pathTerrain(actor, points, { regions, mode: rec.modeSet ? rec.mode : '', priorMeters: rec.meters, facing: tokenFacing(from),
    mines: fields.length ? (pts, o) => minesAlong(actor, fields, pts, o) : null, open: { parts: rec.openParts, psr: rec.openPsr } }) : null;
  if (!meters && !turns) return;
  if (!meters && turnsFree(actor)) turns = 0;
  const heading = meters ? bearing(points.at(-2), points.at(-1)) : null;
  const entry = { id: foundry.utils.randomID(), token, from, to, meters, turns, backward, heading, road: !!t?.road, terrain: t?.mp ?? 0, parts: partsList(t?.parts),
    openParts: partsList(rec.openParts), openPsr: rec.openPsr, landing: [], dropped: [], turned: rec.turned };
  const auto = autoRolls();
  const falls = actor.type === 'mech' && !actor.system?.conditions?.prone;
  const own = (list) => (falls && !auto ? list ?? [] : []).map(r => ({ ...r, move: entry.id }));
  // Some ground trips only a 'Mech that runs: until it does, it is noted (movementPSRReasons).
  if (t && falls && !jumps) sortRunning(actor, rec, t, entry);
  const queued = own(t?.psr);
  entry.landing = own(t?.landing);
  // Turning in the mud at a run (core rulebook p. 124).
  const slip = muddy && turns && falls && !jumps ? { key: 'mud', label: 'Turned in mud at a run', mod: -1 } : null, mud = slip && runsWith(actor, rec, entry) ? slip : null;
  if (slip && !mud) entry.slips = [slip];
  if (mud) queued.push(...own([mud]));
  let psr = null;
  if (jumps) {
    // Only where the jump ends counts: this landing replaces the last one's.
    const { mine, rest } = splitPSR(actor, rec.log);
    entry.dropped = mine;
    if (mine.length || queued.length) psr = [...rest, ...queued];
  } else if (queued.length) psr = [...(pendingPSR(actor)?.reasons ?? []), ...queued];
  // Turned in place after moving: a skid (or sideslip) check when it moves on at a run.
  const turned = meters ? rec.turned : null, before = rec.hexes;
  if (meters) rec.turned = null;
  else if (before && !jumps && actor.type === 'ground_vehicle') {
    const was = rec.turned ?? { hexes: before, heading: rec.log.filter(e => e.heading != null).at(-1)?.heading ?? null, facing: tokenFacing(from), slick: false };
    rec.turned = tokenFacing(to) === was.facing ? null : { ...was, slick: was.slick || slick };
  }
  // A hull-down 'Mech gets up before it moves off (2 MP); a vehicle just leaves, or turns out of it.
  if (actor.system?.conditions?.hullDown && (meters || actor.type === 'ground_vehicle')) {
    if (actor.type === 'mech' && !jumps) { entry.terrain += 2; entry.parts.push({ label: 'getting up', mp: 2 }); }
    await actor.update({ 'system.conditions': { ...actor.system.conditions, hullDown: false } });
  }
  rec.meters = round6(rec.meters + meters);
  rec.turns += turns;
  rec.backward += backward;
  rec.terrain += entry.terrain;
  for (const { label, mp } of entry.parts) rec.terrainParts[label] = (rec.terrainParts[label] ?? 0) + mp;
  if (t) { rec.openParts = t.open.parts; rec.openPsr = t.open.psr; }
  else if (meters) { rec.openParts = {}; rec.openPsr = []; }
  rec.log.push(entry);
  await saveRecord(actor, rec, psr);
  const ran = rec.mode === 'ran';
  let skid = null, owed = false;
  if (turned && auto) {
    if (ran) skid = turned;
    else if (turned.slick || (actor.type === 'ground_vehicle' && ['hover', 'vtol', 'wige'].includes(actor.system?.movementType))) { rec.owesSkid = true; await saveRecord(actor, rec); }
  } else if (meters && ran && rec.owesSkid) { owed = true; rec.owesSkid = false; await saveRecord(actor, rec); }
  return { ...(t ?? { hazards: [] }), psr: queued, terrain: t, id: entry.id, skid, owed, mud };
}

/** Would this move have the unit running (declared, or by the MP it takes)? */
function runsWith(actor, rec, entry) {
  if (rec.modeSet) return rec.mode === 'ran';
  const hexes = metersToHexes(rec.meters + entry.meters, GROUND_HEX_M, { sameHex: false });
  return inferMode(actor, hexes, rec.turns + entry.turns, rec.terrain + entry.terrain, standMP(actor)) === 'ran';
}
function sortRunning(actor, rec, t, entry) {
  if (runsWith(actor, rec, entry)) return;
  entry.slips = t.psr.filter(r => r.running).map(({ key, label, mod }) => ({ key, label, mod }));
  t.psr = t.psr.filter(r => !r.running);
  t.hazards = t.hazards.filter(h => !h.running);
}

/** Are Piloting Skill Rolls, skids and sideslips along a move rolled by themselves (world setting)? */
export function autoRolls() {
  try { return game.settings.get("mech-foundry", "autoMoveRolls") !== false; } catch { return true; }
}

/**
 * A unit with jump jets crosses ground that does something to one that walks,
 * and nobody said how it moves: ask, before anything is rolled.
 */
async function askJump(actor, move) {
  const rec = moveRecord(actor);
  if (!autoRolls() || !rec || rec.modeSet || rec.asked || rec.turns || rec.key !== move.key) return;
  const { movementLimit } = await import("./tw-phase.mjs");
  const jump = num(movementLimit(actor, 'jumped')?.limit), d = jump ? measureMeters(move.points) : null, regions = d?.meters > 0 ? terrainRegions(move.scene) : [];
  if (!regions.length || metersToHexes(rec.meters + d.meters, GROUND_HEX_M, { sameHex: false }) > jump) return;
  const t = pathTerrain(actor, move.points, { regions, priorMeters: rec.meters, open: { parts: rec.openParts, psr: rec.openPsr } });
  const what = [...new Set([...t.prohibited, ...t.hazards.filter(h => h.type !== 'bridge').map(h => ({ psr: h.label?.toLowerCase(), bog: h.why, ice: 'ice', crust: 'magma crust', magma: 'liquid magma', liquid: 'hazardous liquid', fire: 'fire', heat: h.why })[h.type])].filter(Boolean))];
  if (!what.length) return;
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: `Did ${actor.name} jump?`, icon: 'fa-solid fa-person-running' },
    content: `<p>This move crosses ground that matters to a unit on foot (${foundry.utils.escapeHTML?.(what.join(', ')) ?? what.join(', ')}).</p>`,
    buttons: [
      { action: 'ground', label: 'On the ground', icon: 'fa-solid fa-shoe-prints', default: true },
      { action: 'jumped', label: 'Jumped', icon: 'fa-solid fa-jet-fighter-up' }
    ],
    rejectClose: false
  });
  if (answer === 'jumped') await applyMovement(actor, { mode: 'jumped' });
  else await saveRecord(actor, { ...rec, asked: true });
}

/** Take an entry's charges out of the record. */
function takeBack(rec, e) {
  rec.meters = Math.max(0, round6(rec.meters - num(e.meters)));
  rec.turns = Math.max(0, rec.turns - num(e.turns));
  rec.backward = Math.max(0, rec.backward - num(e.backward));
  rec.terrain = Math.max(0, rec.terrain - num(e.terrain));
  for (const { label, mp } of e.parts ?? []) {
    rec.terrainParts[label] = num(rec.terrainParts[label]) - mp;
    if (rec.terrainParts[label] <= 0) delete rec.terrainParts[label];
  }
}

/** A path up to the point where it was cut short. */
function pathTo(points, p) {
  let best = { d: Infinity, i: 1 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const k = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2)) : 0;
    const d = Math.hypot(p.x - a.x - k * (b.x - a.x), p.y - a.y - k * (b.y - a.y));
    if (d < best.d - 0.01) best = { d, i };
  }
  return [...points.slice(0, best.i), { x: p.x, y: p.y }];
}

/** The unit got no further than `p` (null: it never left): charge only the way it went, and ask no rolls for the rest. */
async function cutShort(actor, id, move, p) {
  const rec = moveRecord(actor), entry = rec?.log.find(e => e.id === id);
  if (!entry || rec.key !== move.key) return null;
  const { mine, rest } = splitPSR(actor, [entry]), up = (entry.parts ?? []).filter(x => x.label === 'getting up');
  takeBack(rec, entry);
  let t = null, kept = [];
  if (!p) {
    rec.log = rec.log.filter(e => e !== entry);
    rec.openParts = partsObject(entry.openParts); rec.openPsr = [...(entry.openPsr ?? [])];
  } else {
    const points = pathTo(move.points, p), d = measureMeters(points), regions = terrainRegions(move.scene);
    t = pathTerrain(actor, points, { regions, mode: rec.modeSet ? rec.mode : '', priorMeters: rec.meters, facing: tokenFacing(entry.from), open: { parts: partsObject(entry.openParts), psr: entry.openPsr } });
    const half = { x: move.points.at(-1).x - num(entry.to.x), y: move.points.at(-1).y - num(entry.to.y) };
    Object.assign(entry, { end: entry.to, to: { ...entry.to, x: Math.round(p.x - half.x), y: Math.round(p.y - half.y) }, meters: d.meters ?? num(d.hexes) * GROUND_HEX_M,
      heading: points.length > 1 ? bearing(points.at(-2), points.at(-1)) : entry.heading, road: t.road, parts: [...partsList(t.parts), ...up], terrain: t.mp + up.reduce((n, x) => n + x.mp, 0) });
    rec.meters = round6(rec.meters + entry.meters);
    rec.backward += entry.backward;
    rec.terrain += entry.terrain;
    for (const { label, mp } of entry.parts) rec.terrainParts[label] = (rec.terrainParts[label] ?? 0) + mp;
    rec.openParts = t.open.parts; rec.openPsr = t.open.psr;
    kept = mine.slice(0, t.psr.length);
  }
  await saveRecord(actor, rec, mine.length ? [...rest, ...kept] : null);
  return t;
}

/**
 * Everything that follows a move, in the order it happens: a vehicle's skid or sideslip
 * check for a turn before it, building walls, then the ground along the way.
 */
async function afterMove(actor, t, move, doc) {
  let ground = t.terrain, came = true;
  if (t.skid) {
    const { sideslips, sideslipCheck, skidCheck } = await import("./tw-skid.mjs");
    const slips = sideslips(actor);
    if (slips || t.skid.slick) {
      const { writeToken } = await import("./gm-relay.mjs");
      // On a failure it never made this move: back to where it turned, and it slides from there.
      const onFail = async () => { came = false; await inOrder(actor, () => cutShort(actor, t.id, move, null)); await writeToken(doc, { x: move.from.x, y: move.from.y }); };
      await (slips ? sideslipCheck : skidCheck)(actor, { hexes: t.skid.hexes, heading: t.skid.heading, at: move.points[0], onFail });
    }
  }
  if (came) {
    const stop = await terrainAftermath(actor, t, { backward: move.backward > 0, doc });
    if (stop) ground = await inOrder(actor, () => cutShort(actor, t.id, move, stop.p)) ?? ground;
  }
  // The over-MP and prohibited-terrain warnings (tw-phase.mjs), for the way it really went.
  Hooks.callAll("mechFoundryUnitMoved", actor, came ? ground : null);
}

/** Spend MP on something other than moving (going hull down): charged like terrain. */
export async function spendMP(actor, label, mp) {
  if (!currentTurnKey() || !(mp > 0)) return;
  await inOrder(actor, async () => {
    const rec = moveRecord(actor);
    rec.terrain += mp;
    rec.terrainParts[label] = num(rec.terrainParts[label]) + mp;
    await saveRecord(actor, rec);
  });
}

/** Has it just stood up? Then it turns to any facing it likes until it moves on. */
export function turnsFree(actor) {
  const rec = moveRecord(actor), stood = actor?.flags?.['mech-foundry']?.justStood;
  return !!rec && stood?.key === rec.key && num(stood.meters) === rec.meters;
}

/** The turns in place since the unit last moved this turn, oldest first. */
export function lastTurns(actor) {
  const log = moveRecord(actor)?.log ?? [], out = [];
  for (let i = log.length - 1; i >= 0 && !log[i].meters && samePoint(log[i].from, log[i].to) && log[i].token === log.at(-1).token; i--) out.unshift(log[i]);
  return out;
}

const tokenOf = (actor, id) => globalThis.canvas?.scene?.tokens?.get?.(id) ?? (actor.token?.id === id ? actor.token : null) ?? actor.getActiveTokens?.().map(t => t.document).find(d => d?.id === id) ?? null;

/** Turn the unit back to how it faced before its last turns in place, and give their MP back. */
export async function undoTurns(actor) {
  const turns = lastTurns(actor);
  if (!turns.length) { ui.notifications.info(`${actor.name} hasn't turned since it last moved.`); return false; }
  const doc = tokenOf(actor, turns[0].token);
  if (!doc) { ui.notifications.warn(`${actor.name}'s token isn't on this scene.`); return false; }
  await doc.update({ rotation: turned(turns[0].from.rotation, twistOf(doc._source ?? doc)) }, { isUndo: true });
  return true;
}

/**
 * Wipe this turn's movement (GM): all MP back, and the Piloting Skill Rolls it
 * queued gone. `back`: put the token where, and as, it stood at the start.
 */
export async function resetMovement(actor, { back = false } = {}) {
  await inOrder(actor, async () => {
    const rec = moveRecord(actor);
    if (!rec) return;
    const first = rec.log[0], { mine, rest } = splitPSR(actor, rec.log), doc = back && first ? tokenOf(actor, first.token) : null;
    await saveRecord(actor, { key: rec.key, meters: 0, turns: 0, backward: 0, terrain: 0, terrainParts: {}, mode: 'stationary', modeSet: false, openParts: {}, openPsr: [], heldPsr: [], log: [], turned: null, owesSkid: false, asked: false }, mine.length ? rest : null);
    if (doc) await doc.update({ x: first.from.x, y: first.from.y, rotation: turned(first.from.rotation, twistOf(doc._source ?? doc)) }, { mfSystem: true });
  });
}

/** Ask the GM how to reset a unit's movement, and do it. */
export async function askResetMovement(actor) {
  const mv = movedThisTurn(actor);
  if (!mv.mp && !mv.modeSet) { ui.notifications.info(`${actor.name} has used no MP this turn.`); return; }
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: `Reset movement — ${actor.name}`, icon: 'fa-solid fa-rotate-left' },
    content: `<p>${foundry.utils.escapeHTML(actor.name)} has used ${mpBreakdown(mv)} this turn. Give it all back?</p>`,
    buttons: [
      { action: 'back', label: 'Yes, and put it back where it started', icon: 'fa-solid fa-backward', default: true },
      { action: 'mp', label: 'Only the MP', icon: 'fa-solid fa-check' },
      { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }
    ],
    rejectClose: false
  });
  if (answer === 'back' || answer === 'mp') await resetMovement(actor, { back: answer === 'back' });
}

/** An undone move or turn: take back what it (and any later move undone with it) charged. */
async function refund(actor, tokenId, at, back) {
  const undone = undoneCharges(actor, tokenId, at, back);
  if (!undone.length) return;
  const rec = moveRecord(actor);
  const ids = new Set(undone.map(e => e.id));
  const { mine, rest } = splitPSR(actor, undone);
  const dropped = undone.flatMap(e => e.dropped ?? []).filter(r => !ids.has(r.move));
  for (const e of undone) takeBack(rec, e);
  const first = undone.at(-1);
  rec.openParts = partsObject(first.openParts);
  rec.openPsr = [...(first.openPsr ?? [])];
  rec.turned = first.turned ?? null;
  rec.heldPsr = rec.heldPsr.filter(r => !ids.has(r.move));
  rec.log = rec.log.filter(e => !ids.has(e.id));
  await saveRecord(actor, rec, mine.length || dropped.length ? [...rest, ...dropped] : null);
}

/**
 * After a move through terrain: roll the building walls it passed and tell the
 * mover (and the GM) which Piloting Skill Rolls are owed.
 */
async function terrainAftermath(actor, t, { backward = false, doc = null } = {}) {
  let stop = null;
  // Building walls passed: rolled now (a failure is damage, not a fall).
  if (t.walls?.length) {
    const { resolveBuildingWalls } = await import("./tw-buildings.mjs");
    await resolveBuildingWalls(actor, t.walls, { backward });
  }
  // Soft ground, ice, magma, fire, bridges (tw-ground.mjs); then the floor it stands on.
  if (doc && (t.hazards?.length || num(doc.elevation) > 0)) {
    const { checkFloor, resolveHazards } = await import("./tw-ground.mjs");
    if (t.hazards?.length) stop = (await resolveHazards(actor, doc, t.hazards, { psr: autoRolls() }))?.stop ?? null;
    await checkFloor(doc);
  }
  // Rolls for ground it never reached aren't owed.
  if (stop && t.psr.length) t = { ...t, psr: [] };
  const notes = [];
  if (t.psr.length) notes.push(`${t.psr.length === 1 ? 'a Piloting Skill Roll' : `${t.psr.length} Piloting Skill Rolls`} pending (${t.psr.map(r => `${r.label}${r.mod ? ` ${r.mod > 0 ? '+' : '−'}${Math.abs(r.mod)}` : ''}`).join('; ')}) — roll from the sheet or the GM checklist`);
  if (t.skidTurns && movedThisTurn(actor).mode === 'ran') notes.push(`turned on pavement / ice while flanking — make a Skid check from the sheet`);
  if (t.owed) notes.push(`turned on its way before it started flanking — make a ${actor.type === 'ground_vehicle' && ['hover', 'vtol', 'wige'].includes(actor.system?.movementType) ? 'Sideslip check' : 'Skid check'} from the sheet`);
  for (const n of t.notes ?? []) notes.push(n);
  if (!notes.length) return stop;
  const text = `${actor.name}: ${notes.join('; ')}.`;
  ui.notifications?.info?.(text);
  const gms = game.users?.filter?.(u => u.isGM).map(u => u.id) ?? [];
  await ChatMessage.create({ whisper: [...new Set([game.user.id, ...gms])], speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-mountain"></i> ${text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</div>` });
  return stop;
}

/** Unit types whose tokens face one of the six hexsides. */
const FACING_TYPES = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry', 'aerospace_fighter', 'small_craft']);
function faces(actor) { return FACING_TYPES.has(actor?.type) || !!landed(actor); }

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
  if (isInfantry(actor)) return false; // (the others fight on without their leader)
  const crew = actor?.system?.pilot || actor?.system?.crew || {};
  const linked = linkedCrew(actor);
  if (linked) return !!linked.system?.unconscious;
  return !!crew.unconscious || num(crew.hits) >= 6;
}

/** Immobile target: shut down, unconscious warrior, a 'Mech without legs, or a vehicle marked immobile. */
export function isImmobile(actor) {
  if (taserDown(actor)) return true;
  if (!actor) return false;
  if (isShip(actor) && landed(actor)) return true;
  const c = actor.system?.conditions || {};
  // Damage that immobilizes a vehicle in an attack phase counts once the phase is over (TW p. 193).
  if (c.shutdown || (c.immobile && !(c.immobileFrom && c.immobileFrom === currentPhaseKey()))) return true;
  if (['mech', 'protomech', 'ground_vehicle'].includes(actor.type) && pilotUnconscious(actor)) return true;
  if (legDamage(actor).gone > 1) return true;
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
  if (tracks(attacker) && !isInfantry(attacker)) {
    const mv = movedThisTurn(attacker);
    const m = MOVE_MODES.find(x => x.key === mv.mode);
    const lbl = attacker.type === 'ground_vehicle' ? m.vlabel : m.label;
    if (fallingOf(attacker)) add('attackerMove', 'Attacker falling', 5, 'a jump, and 2 for the drop'); else add('attackerMove', `Attacker ${lbl.toLowerCase()}`, MODE_MOD[mv.mode], `${mv.hexes ? `${hexText(mv)}, ` : ''}${lbl}${mv.modeSet ? '' : currentTurnKey() ? ' (auto)' : ''}`);
  }
  // The linked warrior's A Time of War injury / fatigue (see tw-skills.mjs).
  for (const m of crewConditionMods(attacker)) add(m.key, m.label, m.value, m.hint);
  // Repairs that weren't quite right (tw-workshop.mjs).
  for (const m of spiritRolls(attacker)) add(m.key, m.label, m.value, m.hint);
  for (const m of [...faultMods(attacker, 'toHit'), ...(weapon ? faultMods(attacker, 'weapon', weapon) : [])]) add(m.key, m.label, m.value, m.hint);
  if (attacker?.type === 'mech' && attacker.system?.conditions?.prone) add('attackerProne', 'Attacker prone', 2, '');
  // Skidding (TW p. 63): +1 to a skidding unit's attacks, +2 to attacks against it, that turn.
  const skidded = (a) => !!currentTurnKey() && a?.flags?.['mech-foundry']?.skid?.key === currentTurnKey();
  if (skidded(attacker)) add('attackerSkid', 'Attacker skidded', 1, '');
  if (currentTurnKey() && attacker?.flags?.['mech-foundry']?.spotting?.key === currentTurnKey()) add('spotting', 'Spotting for indirect fire', 1, '');

  if (taserState(attacker)?.mod) add('taser', 'Scrambled by a taser', taserState(attacker).mod, '');
  if (narcPods(attacker, 'haywire').length) add('haywire', 'Haywire pod', 1, '');

  // The weapon's own to-hit modifier (pulse lasers −2 …).
  if (weapon) {
    const th = weaponOwnToHit(weapon, attacker);
    if (th) add('weaponMod', /pulse/i.test(weapon.name || '') ? 'Pulse laser' : 'Weapon modifier', th, weapon.name || '');
  }

  // Attacker 'Mech damage (weapon attacks only).
  if (attacker?.type === 'mech') {
    if (cockpitMod(attacker.system)) add('cockpit', 'No advanced fire control', cockpitMod(attacker.system), attacker.system.cockpitType);
    if (num(attacker.system?.systemHits?.sensors) > 0) add('sensors', 'Sensor hit', 2, '');
    const arm = weaponArm(weapon);
    if (arm) {
      const a = destroyedActuators(attacker, arm);
      if (a.shoulder) add('actuators', 'Shoulder hit', 4, `weapon in ${arm.toUpperCase()}`);
      else if (a.upperArm) add('actuators', 'Upper arm actuator', 1, `weapon in ${arm.toUpperCase()}`);
      if (hasAES(attacker, arm)) add('aes', 'Actuator Enhancement System', -1, `weapon in ${arm.toUpperCase()}`);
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
    if (weapon && !crits[stab] && stabilizerFault(attacker, vehicleWeaponLocation(weapon))) add('stabilizer', 'Stabilizer not quite right', 1, '');
    if (weapon && stab && crits[stab]) add('stabilizer', 'Stabilizer hit', MODE_MOD[movedThisTurn(attacker).mode] ?? 0, `weapon in the ${vehicleWeaponLocation(weapon)}`);
  }

  // Target.
  if (targetActor) {
    // What it moved this turn still counts once it is immobile (core rulebook p. 64).
    if (isImmobile(targetActor)) add('immobile', 'Target immobile', -4, '');
    if (tracks(targetActor)) {
      const mv = movedThisTurn(targetActor);
      const v = targetMoveMod(mv.hexes) + (mv.mode === 'jumped' ? 1 : 0);
      if (fallingOf(targetActor)) add('targetMove', 'Falling', 1, '');
      else if (justDropped(targetActor)) add('targetMove', 'Has only just come down', 3, '');
      else if (ambushTarget(attacker) === targetActor.uuid) add('targetMove', 'Point-blank from ambush: its movement doesn\'t count', 0, '');
      else if (v || !isImmobile(targetActor)) add('targetMove', `Target moved ${mv.hexes} hex${mv.hexes === 1 ? '' : 'es'}${mv.mode === 'jumped' ? ', jumped' : ''}`, v, hexText(mv));
    }
    if (targetActor.type === 'mech' && num(targetActor.system?.tonnage) > 100) add('largeTarget', 'Large target', -1, 'superheavy');
    const ride = beastOf(targetActor);
    if (ride?.toHit) add('largeTarget', `${ride.label}s: ${ride.size} animals`, ride.toHit, '');
    // Battle armor's spread-out formation: +1 for non-infantry attackers.
    if (targetActor.type === 'battle_armor' && !isInfantry(attacker)) add('battleArmor', 'Battle armor target', 1, '');
    for (const m of concealmentMods(targetActor, movedThisTurn(targetActor).hexes)) add(m.key, m.label, m.value, m.hint);
    // Airborne VTOL: an additional +1 target movement modifier (TW p. 197).
    if (targetActor.type === 'ground_vehicle' && targetActor.system?.movementType === 'vtol' && num(targetActor.system?.elevation) >= 1) add('airborneVTOL', 'Airborne VTOL', 1, `elevation ${num(targetActor.system.elevation)}`);
    if (skidded(targetActor)) add('targetSkid', 'Target skidded', 2, '');
    const stuck = targetActor.flags?.['mech-foundry']?.stuck?.why;
    if (stuck) add('targetStuck', 'Target bogged down', -2, stuck);
  }
  return mods;
}

/**
 * A weapon's own to-hit modifier: the sheet's "To-Hit" value when set (imported
 * weapons carry it), otherwise looked up in the equipment catalog by name.
 */
export function weaponOwnToHit(weapon, attacker = null) {
  // (MRMs lost their +1 to hit in the 2026 core rulebook: imported ones may still carry it.)
  if (/\bMRM\b/i.test(weapon?.name ?? '') && [undefined, null, '', 1, '1'].includes(weapon.toHit)) return 0;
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

/**
 * +2 against a hull-down target: a 'Mech behind partial cover, or a vehicle in a
 * fortified position fired at from anywhere but behind it (MegaMek ComputeTerrainMods).
 */
export function hullDownMods(targetActor, { partialCover = false, targetFortified = false } = {}, direction = 'front') {
  if (!targetActor?.system?.conditions?.hullDown) return [];
  const helps = targetActor.type === 'mech' ? partialCover : targetActor.type === 'ground_vehicle' && targetFortified && direction !== 'rear';
  return helps ? [{ label: 'Hull down', value: 2 }] : [];
}

/** Terrain / cover / secondary-target modifiers from the dialog inputs. */
export function terrainMods({ lightWoods = 0, heavyWoods = 0, targetWoods = 'none', partialCover = false, secondary = 'none', extras = [], extra = null } = {}) {
  const mods = [];
  // Fields, industrial zones …: as entered in the dialog, else from the map.
  const more = extras.reduce((t, m) => t + m.value, 0);
  if (extra !== null && extra !== more) { if (extra) mods.push({ label: 'Other terrain between', value: extra }); }
  else mods.push(...extras);
  if (lightWoods > 0) mods.push({ label: `Light woods/smoke between ×${lightWoods}`, value: lightWoods });
  if (heavyWoods > 0) mods.push({ label: `Heavy woods/smoke between ×${heavyWoods}`, value: 2 * heavyWoods });
  if (targetWoods === 'light') mods.push({ label: 'Target in light woods/smoke', value: 1 });
  if (targetWoods === 'heavy') mods.push({ label: 'Target in heavy woods/smoke', value: 2 });
  if (targetWoods === 'ultra') mods.push({ label: 'Target in ultra-heavy woods', value: 3 });
  if (partialCover) mods.push({ label: 'Partial cover', value: 1 });
  // +1 wherever it stands (core rulebook p. 64); aerospace units pay +2 out of their nose arc.
  if (secondary && secondary !== 'none') mods.push({ label: `Secondary target${secondary === 'side' ? ' (side/rear)' : ''}`, value: secondary === 'side' ? 2 : 1 });
  return mods;
}
