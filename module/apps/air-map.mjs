/**
 * The air map: a window over the battle map where fighters fly on hexes of
 * 500 m (rules and state: helpers/tw-air.mjs). In the Movement Phase it plans a
 * flight hex by hex, in the Weapon Attack Phase it picks what to shoot at.
 * Whoever owns a fighter flies it; the GM opens and ends the air battle, and can settle it
 * by jobs and a few rolls instead (tw-air-quick.mjs), switching from one to the other between rounds.
 */
import { stillSeen } from "./wrecks.mjs";
import { MOST, bestKinds, follows, formSquad, inSixes, joinSquad, launchSquad, leadOf, leadsOf, leaveSquad, splitSquad, squadBlock, squadGuns, squadGunnery, squadHeat, squadName, squadOf, squadsNear, fireSquad } from "../helpers/tw-squad.mjs";
import { ORDERS, carryOn, giveOrder, holdOrders, onHold, orderOf, orderText } from "../helpers/tw-orders.mjs";
import { askHome } from "../helpers/tw-homecoming.mjs";
import { byVectors, courseOf, driftOf, vectorsOf, vectorsOn } from "../helpers/tw-vectors.mjs";
import { ROCKS, rockLeft, rocksOf, rockName, rockUnits, scatter } from "../helpers/tw-rocks.mjs";
import { askShed, wingsText } from "../helpers/tw-shed.mjs";
import { askRefuel, clearLines, inBay, refuelContext, stopRefuel } from "../helpers/tw-refuel.mjs";
import { askDrop, dropPlace, droppable } from "../helpers/tw-drop.mjs";
import { askUpFire, upSources } from "../helpers/tw-upfire.mjs";
import { askDoors, askLiftOff, chooseSite, doorsBlock, landShip, landingBlock, liftBlock, ridersAboard, ridersOutside, siteBlock } from "../helpers/tw-landed.mjs";
import { orbitalBlock, orbitalFire } from "../helpers/tw-orbital.mjs";
import { flyMissile, launchMissile, preyAt, strikeNumber, teleBays, unguided } from "../helpers/tw-missiles.mjs";
import { placeText } from "../helpers/tw-planet.mjs";
import { AIMS, ODDS, boardingOf, boardingTargets, fighters, oddsColumn, points, shipMod, startBoarding, withdrawBoarders } from "../helpers/tw-boarding.mjs";
import { DOCK_TIMES, castOff, declareRam, dockMods, dockTargets, dockedTo, ramTargets, startDocking, stopDocking } from "../helpers/tw-contact.mjs";
import { controlRollMods } from "../helpers/tw-aero-flight.mjs";
import { skillMod } from "../helpers/tw-skills.mjs";
import { aboard, landIn, landingAt, launchFrom, launchState, layScreen, screenBays } from "../helpers/tw-space.mjs";
import { isDefensive, isDropShip, isShip, landed, rounded, shipSinks, shipTurn } from "../helpers/tw-ship.mjs";
import { openShipFire, shipNumber } from "./ship-fire.mjs";
import { SPECIAL_MANEUVERS } from "../helpers/tw-aero-flight.mjs";
import { aeroAngleMod, aeroAttackMods, aeroFireBlock, aeroRangeBracket, aeroSinks, aeroTurnState, flies, isAero, safeThrust, vstol } from "../helpers/tw-aero.mjs";
import { AHEAD, airDistance, airBattle, airPoint, airShot, airState, airTarget, airUnits, altitudeOf, bestNumber, FACES, fieldHexes, flightPlan, flyPlan, flyRandom, hasFlown, hexAtPoint, hovers, inSpace, launch, MANEUVERS, missileUnits, sameMap, screensOf, setAirTarget, stepsTo, tumbles, turned } from "../helpers/tw-air.mjs";
import { fireWeapons, firedThisTurn, heatToHitMod, hitChance, unitWeapons, weaponBlock, weaponToHitPreview } from "../helpers/tw-combat.mjs";
import { bombsOf, drawRuns, heldBy, keyOf, planRuns, readyFor, RUNS, runWhy, wingAttacks } from "../helpers/tw-wing-runs.mjs";
import { FLYERS, JOBS, JOB_HINTS, SHIP_JOBS, addCompanyWing, addWing, cardLine, cardLines, companySquadrons, flyAll, flyCompany, flyWing, setLayer, heatOf, mayLead, orderWing, retreatOf, jobTargets, quickEntries, resolveQuick, setFire, setJob, withdraw } from "../helpers/tw-air-quick.mjs";
import { actorMarks, cripples, detailLine, standIns, entryMarks } from "../helpers/tw-air-detail.mjs";
import { membersOf, removeWings, wingOf, wingWith } from "../helpers/tw-wings.mjs";
import { BOMB_KINDS, bombCount, bombsHeld, takeBombs } from "../helpers/tw-bombs.mjs";
import { addLayer, bothMaps, layerWhy, toSpaceTurn } from "../helpers/tw-layers.mjs";
import { HIGHEST, LONGEST, MOST_BOMBS, attackRun, dogfightsLeft, holdFire, rowOf, runBlock, strafers } from "../helpers/tw-air-runs.mjs";
import { facingRotation } from "../helpers/tw-facing.mjs";
import { askForm, showIf } from "../helpers/form-dialog.mjs";
import { endTurn, isUp, oneAtATime, phaseBlock, phaseRuleOn } from "../helpers/tw-phase-lock.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";
import { currentTurnKey } from "../helpers/tw-turn.mjs";
import { onUnitUpdate } from "../helpers/unit-updates.mjs";

import { groundBattle } from "../helpers/ground-battle.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const num = (v) => Number(v) || 0;
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;
const WAYS = ['north', 'northeast', 'southeast', 'south', 'southwest', 'northwest'];
export const MAP_UNIT = 42; // drawing units from one hex to the next
const U = MAP_UNIT;
const SIDE_TEXT = { front: 'its nose', rear: 'its tail', left: 'its left side', right: 'its right side' }, SIDE_OWN = { front: 'ahead of you', rear: 'on your tail', left: 'on your left', right: 'on your right' };

/** Out of phase a player is told no and the GM asked. */
/** Those on the map: units, and tele-operated missiles. */
/** Everybody the map shows: a squadron is one, by the name of its squadron. */
const everyone = (combat) => [...leadsOf(airUnits(combat)).map(u => u.state?.sq?.id ? { ...u, name: squadName(u.actor, u.name) } : u), ...missileUnits(combat)];

/** Does it set down on the battle map, with units aboard: a DropShip or a small craft? */
const setsDown = (a) => isDropShip(a) || a?.type === 'small_craft';
/** Those of the encounter that have landed. Like airUnits. */
function below(combat = game.combat) {
  const out = [];
  for (const c of airBattle(combat).on ? combat?.combatants ?? [] : []) {
    const a = c.actor, here = landed(a);
    if (!setsDown(a) || unitDestroyed(a) || airState(a, combat) || out.some(u => u.actor.uuid === a.uuid) || !here) continue;
    const d = num(c.flags?.['mech-foundry']?.side ?? c.token?.disposition ?? a.prototypeToken?.disposition);
    out.push({ combatant: c, actor: a, side: Math.sign(d), state: null, name: c.name || a.name, lost: false, landed: true, text: `landed on ${game.scenes?.get(here.scene)?.name ?? 'the battle map'}` });
  }
  return out;
}

async function inPhase(actor, phase, anyTurn = false) {
  if (actor.missile) actor = everyone().find(u => u.actor.uuid === actor.missile.by)?.actor ?? actor;
  let why = phaseBlock(actor, phase);
  // A fighter that has just left its ship, and she herself after her move: whoever's turn it is.
  if (anyTurn && why && game.combat?.phaseName === phase) why = null;
  if (!why) return true;
  if (!game.user.isGM) { ui.notifications.warn(why); return false; }
  return !!await foundry.applications.api.DialogV2.confirm({ window: { title: 'Out of phase' }, content: `<p>${esc(why)}</p><p>Do it anyway?</p>`, rejectClose: false });
}

/** What it can do to the ground from this altitude. */
const runText = (actor, altitude) => {
  const can = [['strafe', 'strafe', strafers(actor).length > 0], ['strike', 'strike', altitude > 1], ['bomb', 'bomb', bombCount(actor.system) > 0], ['dive', 'dive bomb', bombCount(actor.system) > 0 && altitude > 2]].filter(([k, , ok]) => ok && altitude <= HIGHEST[k]).map(([, t]) => t);
  return `At altitude ${altitude} it can ${can.length ? can.join(' or ') : 'do nothing to the ground'}. Strafing takes altitude ${HIGHEST.strafe} or lower, a strike 2 to ${HIGHEST.strike}.`;
};
/** "4 bombs over 3 hexes", and how many are too many for a run in level flight. */
const rowText = (n, hexes) => { const row = rowOf(n, hexes), most = row > 1 ? 2 * row : MOST_BOMBS, few = Math.min(n, most); return `${few} on ${row > 1 ? `${row} hexes in a row` : 'one hex'}${n > most ? ` (no more than ${row > 1 ? 'two on each' : MOST_BOMBS} in level flight; a dive takes all ${n})` : ''}`; };
/** How many weapons it has fired this turn. */
export const shots = (actor) => Object.keys(firedThisTurn(actor)).length;
const fresh = (actor) => ({ velocity: num(actor.system.flight?.velocity), altitude: altitudeOf(actor), moves: [], maneuver: '', face: null, evade: false, run: null, late: false, roll: false });

export class AirMap extends HandlebarsApplicationMixin(ApplicationV2) {
  static #instance = null;
  static get instance() { return (this.#instance ??= new this()); }
  static get open() { return !!this.#instance?.rendered; }

  /** @override */
  static DEFAULT_OPTIONS = {
    id: "mf-air-map", classes: ["mech-foundry", "mf-air-window"], tag: "div",
    window: { title: "Air Map", icon: "fa-solid fa-plane", resizable: true },
    position: { width: 1060, height: 640 },
    actions: {
      start: function (_e, el) { return this.#battle({ on: true, mode: 'fly', space: el.dataset.space === '1', screens: [], missiles: [], upshots: [], planet: null }); },
      join: function () { return this.#join(); },
      flywing: async function (_e, el) { this.#take(await flyWing(el.dataset.id)); },
      sortie: async function (_e, el) { const s = this.actor, f = globalThis.fromUuidSync?.(el.dataset.uuid); if (s && f && await inPhase(s, 'Movement', true)) { await launchFrom(s, f); this.render(); } },
      board: async function () { const a = this.actor, all = a ? squadOf(a) : []; if (a && await inPhase(a, 'Movement', true)) { const up = isUp(a); for (const x of all.length ? [...all].reverse() : [a]) if (!landingAt(x)?.why) await landIn(x); this.render(); if (up && !airState(a)) await endTurn(a); } },
      sally: async function (_e, el) { const s = this.actor, unit = this.#hangarContext(s)?.units.find(x => x.id === el.dataset.id); if (!s || !unit || !await inPhase(s, 'Movement', true)) return; const kind = this.#sally, out = await launchSquad(s, unit.list.map(f => globalThis.fromUuidSync(f.uuid)), { name: unit.name, order: ORDERS[kind] && !ORDERS[kind].needs ? { kind, to: '', at: kind === 'hold' ? (({ q, r }) => ({ q, r }))(airState(s)) : null, asks: '', why: '', ok: [] } : null }); this.#take(out.slice(0, 1)); },
      launchas: function (_e, el) { this.#apart = el.dataset.apart === '1'; this.render(); },
      form: function () { return this.#form(); },
      fallout: async function (_e, el) { const a = globalThis.fromUuidSync?.(el.dataset.uuid); if (a?.isOwner) { await leaveSquad(a); this.#uuid = a.uuid; this.render(); } },
      split: async function () { const a = this.actor; if (a) { await splitSquad(a); this.render(); } },
      rejoin: async function (_e, el) { const a = this.actor, lead = this.#find(el.dataset.uuid)?.actor; if (a && lead) { await joinSquad(a, lead); this.#uuid = lead.uuid; this.render(); } },
      carryon: async function () { const a = this.actor; if (a) { await carryOn(a); this.render(); } },
      order: async function (_e, el) { const a = this.actor; if (a) { await giveOrder(a, el.dataset.kind ?? ''); this.render(); } },
      allorders: function () { return this.#allOrders(); },
      holdorders: function () { return holdOrders(!onHold()); },
      ram: async function (_e, el) { const a = this.actor, t = this.#find(el.dataset.uuid)?.actor; if (a && t && await inPhase(a, 'Weapon Attack') && await foundry.applications.api.DialogV2.confirm({ window: { title: 'Ram' }, content: `<p>${esc(el.title)}</p><p>First they need the nerve: 11+ on 2D6. Then ${esc(a.name)} can't fire, and rams as the phase ends.</p>`, rejectClose: false })) { await declareRam(a, t); this.render(); } },
      refuel: async function (_e, el) { const a = this.actor, s = this.#find(el.dataset.uuid)?.actor; if (a && s) { await askRefuel(a, s); this.render(); } },
      shed: async function () { const a = this.actor; if (a) { await askShed(a); this.render(); } },
      unhook: async function () { const a = this.actor; if (a) { await stopRefuel(a); this.render(); } },
      unhook_all: async function () { const a = this.actor; if (a) { await clearLines(a); this.render(); } },
      pump: async function (_e, el) { const s = this.actor, f = globalThis.fromUuidSync?.(el.dataset.uuid); if (!s || !f) return; if (inBay(s).find(x => x.actor === f)?.pumping) await stopRefuel(f); else await askRefuel(f, s, { bay: true }); this.render(); },
      dock: function (_e, el) { return this.#dock(this.#find(el.dataset.uuid)?.actor); },
      undock: async function () { const a = this.actor; if (a) { await castOff(a); this.render(); } },
      undo_dock: async function () { const a = this.actor; if (a) { await stopDocking(a); this.render(); } },
      party: function (_e, el) { return this.#boardShip(this.#find(el.dataset.uuid)?.actor); },
      recall: async function (_e, el) { const t = this.#find(el.dataset.uuid)?.actor; if (t) { await withdrawBoarders(t); this.render(); } },
      drop: async function () { const a = this.actor; if (a && await inPhase(a, 'Movement', true)) { await askDrop(a); this.render(); } },
      upfire: async function () { await askUpFire(); this.render(); },
      bombard: async function () { const a = this.actor; if (a && await inPhase(a, 'Weapon Attack')) { await orbitalFire(a, this.#find(a.uuid)?.side); this.render(); } },
      tele: async function (_e, el) { const a = this.actor; if (a && await inPhase(a, 'Weapon Attack') && await launchMissile(a, el.dataset.id)) this.render(); },
      screen: function (_e, el) { this.#laying = this.#laying === el.dataset.id ? null : el.dataset.id; this.render(); },
      layer: async function (_e, el) { const deep = el.dataset.layer === 'space', b = airBattle(); if ((deep ? b.space : !b.space || bothMaps()) || await this.#addLayer(deep)) this.#layer = deep; this.#uuid = null; this.#view = null; this.render(); },
      goes: async function (_e, el) { const e = quickEntries().find(x => x.id === el.dataset.id); if (e) await setLayer(e, !e.goes); this.render(); },
      hexes: function (_e, el) { this.#hexes = Math.max(1, Math.min(LONGEST, this.#hexes + num(el.dataset.by))); this.render(); },
      site: async function () { const a = this.actor; if (a && (game.combat?.phaseName === 'Movement' || await inPhase(a, 'Movement'))) { await chooseSite(a); this.render(); } },
      touch: async function () { const a = this.actor; if (a && await inPhase(a, 'Movement')) { await landShip(a); this.render(); if (landed(a)) await this.#done(a); } },
      doors: async function () { const a = this.actor; if (a && await inPhase(a, 'Movement', true)) { await askDoors(a); this.render(); } },
      lift: async function () { const a = this.actor; if (a && await inPhase(a, 'Movement')) { await askLiftOff(a); this.render(); if (!landed(a)) await this.#done(a); } },
      late: function (_e, el) { this.#change(p => { p.late = el.dataset.late === '1'; if (!vectorsOn()) p.moves = []; }); },
      vectors: async function () { const on = vectorsOn(); await this.#battle({ vectors: !on }); this.#plans.clear(); this.render(); },
      rocks: function () { return this.#rocks(); },
      stop: function () { return this.#stop(); },
      zoom: function (_e, el) { this.#zoom(num(el.dataset.by)); },
      fit: function () { this.#view = null; this.render(); },
      pick: function (_e, el) { this.pick(this.#find(el.dataset.uuid)?.actor); },
      launch: function (_e, el) { return this.#launch(this.#find(el.dataset.uuid)); },
      leave: function (_e, el) { return this.#find(el.dataset.uuid)?.actor.update({ 'flags.mech-foundry.air': { combat: '' } }); },
      face: function (_e, el) { const s = airState(this.actor); return s && this.actor.update({ 'flags.mech-foundry.air': { ...s, head: turned(s.head, num(el.dataset.by)) } }); },
      begin: function (_e, el) { return this.#begin(el.dataset.field, num(el.dataset.by)); },
      ready: function () { const s = airState(this.actor); return s && this.actor.update({ 'flags.mech-foundry.air': { ...s, entering: false } }); },
      velocity: function (_e, el) { this.#change(p => { p.velocity = Math.max(0, p.velocity + num(el.dataset.by)); p.moves = []; }); },
      altitude: function (_e, el) { this.#change(p => { p.altitude = Math.max(0, p.altitude + num(el.dataset.by)); }); },
      move: function (_e, el) { this.#change(p => p.moves.push(el.dataset.move)); },
      undo: function () { this.#change(p => p.moves.pop()); },
      fly: function () { return this.#fly(); },
      tumble: function () { return this.#tumble(); },
      aim: function (_e, el) { this.#aim(this.#find(el.dataset.uuid)?.actor); },
      fire: function () { return this.#fire(); },
      run: function (_e, el) { return this.#run(el.dataset.type); },
      bombs: function (_e, el) { const held = bombsHeld(this.actor?.system), k = el.dataset.kind, now = this.#dropped(this.actor); this.#drop = { ...now, [k]: Math.max(0, Math.min(held[k], now[k] + num(el.dataset.by))) }; this.render(); },
      mode: function (_e, el) { return this.#battle({ mode: el.dataset.mode === 'quick' ? 'quick' : 'fly' }); },
      resolve: async function () { await this.#settle(1); },
      finish: async function () { await this.#settle(30); },
      wing: function () { return this.#addWing(); },
      withdraw: async function (_e, el) { const e = quickEntries().find(x => x.id === el.dataset.id); if (e) await withdraw(e, { only: el.dataset.only === '1' }); this.render(); },
      detail: function (_e, el) { return this.#battle({ detail: el.dataset.detail === '1' }); },
      sheet: function (_e, el) { return globalThis.fromUuidSync?.(el.dataset.uuid)?.sheet?.render(true); },
      unwing: async function (_e, el) { if (!game.user.isGM) return; await removeWings(game.combat, [el.dataset.id]); await game.combat.update({ [`flags.mech-foundry.air.wings.${el.dataset.id}`]: { ...(game.combat.flags['mech-foundry'].air.wings?.[el.dataset.id] ?? {}), uuid: '' } }); },
      plan: function (_e, el) { return this.#plan(el.dataset.id, el.dataset.type); },
      each: function (_e, el) { const id = el.dataset.id; this.#each.set(id, Math.max(1, (this.#each.get(id) ?? 1) + num(el.dataset.by))); this.render(); },
      unplan: function (_e, el) { const l = this.#runs.get(el.dataset.id) ?? []; if (el.dataset.at === undefined) l.length = 0; else l.splice(num(el.dataset.at), 1); this.#marks(); this.render(); },
      attack: async function (_e, el) { const id = el.dataset.id, e = quickEntries().find(x => x.id === id), l = this.#runs.get(id) ?? []; if (!e || !l.length) return; this.#runs.delete(id); this.#marks(); await wingAttacks(e, l); this.render(); },
      go: function (_e, el) { this.#uuid = el.dataset.id; return this.#run(el.dataset.type); },
      hold: async function () { await holdFire(this.actor); this.render(); },
      pass: async function () { const a = game.combat?.combatant?.actor; if (a && await endTurn(a)) this.render(); }
    }
  };
  /** @override */
  static PARTS = { body: { template: "systems/mech-foundry/templates/apps/air-map.hbs", scrollable: [".mf-air-side"] } };

  #apart = false; #sally = '';
  #uuid = null; #plans = new Map(); #chosen = new Map(); #view = null; #timer = 0; #drag = null; #drop = null; #hexes = 1; #busy = false; #laying = null; #layer = null;

  /** @override */
  get title() { return airBattle().on && this.#deep(this.actor) ? 'Space Map' : 'Air Map'; }
  /** Does the window show space? A battle over a planet has both: that of the craft in the panel, or the one the user has picked. */
  #deep(actor) {
    const b = airBattle();
    if (b.space && b.mode === 'quick') { const l = quickEntries().filter(e => e.planes && !e.home); return this.#layer ?? (!l.length || l.some(e => e.deep)); }
    return b.space && (actor && airState(actor) ? inSpace(actor) : this.#layer ?? !airUnits().some(u => u.state?.low));
  }

  /* ---- Who ---- */

  #find(uuid) { const one = globalThis.fromUuidSync?.(uuid); if (one && follows(one)) uuid = leadOf(one).uuid; return everyone().find(u => u.actor.uuid === uuid) ?? rockUnits().find(u => u.actor.uuid === uuid) ?? below().find(u => u.actor.uuid === uuid) ?? null; }
  /** The fighter in the panel: the one picked, else the user's first with something to do. */
  get actor() {
    const all = everyone().filter(u => u.actor.isOwner && !u.lost && u.state), picked = all.find(u => u.actor.uuid === this.#uuid), own = this.#layer === null ? all : all.filter(u => !u.state.low === this.#layer);
    if (picked) return picked.actor;
    const low = below().filter(u => u.actor.isOwner), down = low.find(u => u.actor.uuid === this.#uuid) ?? (this.#time === 'fly' ? low.find(u => isUp(u.actor)) : null);
    if (down) return down.actor;
    const up = game.combat?.combatant?.actor;
    const runs = this.#time === 'fire' ? (u) => u.state.run && !Object.keys(firedThisTurn(u.actor)).length : () => false;
    return (own.find(u => u.actor === up || u.actor.uuid === up?.uuid) ?? own.find(runs) ?? own.find(u => !hasFlown(u.actor) && !u.state.docked) ?? own[0])?.actor ?? null;
  }
  pick(actor) { if (actor?.rock) return this.#time === 'fire' && isShip(this.actor) ? this.#aim(actor) : undefined; if (actor?.isOwner && (airState(actor) || below().some(u => u.actor.uuid === actor.uuid))) { this.#turnTo(actor); this.#uuid = actor.uuid; inBar(actor); } else if (actor && game.combat?.phaseName === 'Weapon Attack') return this.#aim(actor); this.render(); }

  /** To the map this one is on. */
  #turnTo(actor) { const a = this.actor; if (!a || !actor || !airState(a) || !airState(actor) || !sameMap(a, actor)) this.#view = null; this.#layer = null; }
  /** The turn has come to this one: show it. */
  follow(actor) { this.#turnTo(actor); this.#uuid = actor?.uuid ?? null; if (actor) inBar(actor); if (this.rendered) this.refresh(); }
  /** Another phase: whoever has something to do in it comes first again. */
  forget() { this.#uuid = null; }
  /** Done with what it can do in this phase: the turn passes on. A ship's missiles are flown in her turn. */
  async #done(actor) {
    const ship = actor?.missile ? this.#find(actor.missile.by)?.actor : actor, c = game.combat;
    if (!ship || airBattle().mode !== 'fly' || !isUp(ship)) return;
    if (c.phaseName === 'Movement') {
      const own = everyone().find(u => u.missile && u.actor.missile?.by === ship.uuid && !hasFlown(u.actor));
      if (airState(ship) && !landed(ship) && !hasFlown(ship) && !airState(ship).docked) return;
      if (own) { this.#uuid = own.actor.uuid; this.render(); return; }
    }
    const phase = c.phaseName;
    await endTurn(ship);
    // (the turn passes on by itself: say so)
    const now = game.combat?.combatant;
    if (phase === 'Movement' && game.combat?.phaseName === phase && now?.actor && !isUp(ship)) ui.notifications.info(`${ship.name} has flown. Now it is ${now.name || now.actor.name}'s turn.`);
  }
  /** It has fired from the command bar: on with the turn if there is nothing left to fire at. `before`: how many weapons it had fired. */
  async fired(actor, before) { this.#chosen.delete(actor.uuid); this.refresh(); if (airState(actor) && !isShip(actor) && shots(actor) > before && !this.#canFire(actor)) await this.#done(actor); }
  /** An attack run ordered from the command bar, with these weapons. */
  async attack(actor, type, ids = []) { this.#uuid = actor.uuid; if (ids.length) this.#chosen.set(actor.uuid, new Set(ids)); await this.#run(type); }
  /** Can it still hit anybody in the air this turn? */
  #canFire(actor) { return this.#fireContext(actor)?.targets.some(t => t.number !== '—') ?? false; }

  /** Is it time to fly (true), to shoot ('fire'), or neither? */
  get #time() {
    const c = game.combat, phase = c?.started ? c.phaseName : 'Movement';
    return phase === 'Movement' ? 'fly' : phase === 'Weapon Attack' ? 'fire' : '';
  }

  /* ---- Plans ---- */

  /** (A plan made in space is no good in the air, nor one from before the craft was put somewhere else.) */
  plan(actor) { const s = airState(actor), from = `${inSpace(actor)}:${altitudeOf(actor)}:${s?.entering}:${s?.done}`; if (this.#plans.get(actor.uuid)?.from !== from) this.#plans.set(actor.uuid, { ...fresh(actor), from }); return this.#plans.get(actor.uuid); }
  #opts(actor = this.actor) { return { space: !!actor && inSpace(actor), field: fieldHexes() }; }
  #change(fn) {
    const a = this.actor;
    if (!a || (!a.missile && !airState(a)) || this.#time !== 'fly' || hasFlown(a) || a.system.conditions?.outOfControl) return;
    fn(this.plan(a));
    this.render();
  }
  async #fly() {
    const a = this.actor;
    if (!a || !await inPhase(a, 'Movement', !!airState(a)?.from && !airState(a).trail?.length)) return;
    const p = this.plan(a);
    if (a.missile) { if (await flyMissile(a, p)) { this.#next(a); await this.#done(a); } return; }
    if (!await flyPlan(a, p, { ...this.#opts(), run: p.run ?? (!p.evade && !isShip(a)) })) return;
    // Low enough to land next turn: where?
    if (isDropShip(a) && !airState(a)?.site && !siteBlock(a) && globalThis.canvas?.ready) await chooseSite(a).catch(e => console.error('Mech Foundry | landing place', e));
    this.#next(a);
    await this.#done(a);
  }
  async #tumble() { const a = this.actor; if (a?.missile) { if (await inPhase(a, 'Movement', true)) { await flyMissile(a); this.#next(a); await this.#done(a); } return; } if (a && await inPhase(a, 'Movement')) { await flyRandom(a); this.#next(a); await this.#done(a); } }
  /** On to the user's next fighter that hasn't flown. */
  #next(a) { this.#plans.delete(a.uuid); const n = everyone().find(u => u.actor.isOwner && u.state && !u.state.docked && !u.lost && !hasFlown(u.actor)); if (n) { this.#uuid = n.actor.uuid; inBar(n.actor); } this.render(); }
  async #begin(field, by) {
    const a = this.actor, now = num(a?.system.flight?.[field]);
    if (a && airState(a)?.entering && !(field === 'altitude' && airState(a).low && !game.user.isGM) && !(field === 'velocity' && hovers(a))) await a.update({ [`system.flight.${field}`]: Math.max(field === 'altitude' ? 1 : 0, Math.min(field === 'altitude' ? 10 : Math.max(2 * safeThrust(a.system), inSpace(a) ? 30 : 0), now + by)) });
    this.#plans.delete(a?.uuid);
  }

  /* ---- Fire ---- */

  #aim(actor) { const a = this.actor; if (a && actor && actor !== a) { setAirTarget(a, airTarget(a) === actor ? null : actor); this.#chosen.delete(a.uuid); refreshHud(); this.render(); } }
  async #fire() {
    const a = this.actor;
    if (!a || (!isShip(a) && !airTarget(a)) || !await inPhase(a, 'Weapon Attack')) return;
    if (isShip(a)) { await openShipFire(a); this.render(); return; }
    const before = shots(a), flock = squadOf(a).length ? new Set(this.#fireContext(a).weapons.filter(w => w.on).map(w => w.id)) : null;
    if (flock) await fireSquad(a, airTarget(a), flock); else await fireWeapons(a, this.#fireContext(a).weapons.filter(w => w.on).map(w => w.id));
    this.#chosen.delete(a.uuid);
    this.render();
    if (shots(a) > before && !this.#canFire(a)) await this.#done(a);
  }

  async #run(type) {
    const a = this.actor;
    if (!a || !await inPhase(a, 'Weapon Attack')) return;
    const before = shots(a), made = await attackRun(a, type, { ids: this.#chosen.has(a.uuid) ? [...this.#chosen.get(a.uuid)] : null, bombs: airBattle().mode === 'quick' ? type === 'dive' ? Infinity : this.#hexes > 1 ? 2 * this.#hexes : MOST_BOMBS : this.#dropped(a), hexes: this.#hexes });
    this.#chosen.delete(a.uuid);
    this.#drop = null;
    this.render();
    if (made && (['bomb', 'dive'].includes(type) || shots(a) > before)) await this.#done(a);
  }

  /* ---- The battle ---- */

  /** The bombs set to drop: one to begin with. */
  #dropped(actor) { return takeBombs(bombsHeld(actor?.system), this.#drop ?? 1); }
  /** GM: this battle has no such map yet. */
  async #addLayer(deep) {
    if (!game.user.isGM || !game.combat) return false;
    const r = await askForm({ title: deep ? 'Space' : 'The air', label: deep ? 'To space' : 'To the air', icon: `fa-solid ${deep ? 'fa-globe' : 'fa-plane'}`, content: `<div class="tw-attack-dialog"><p>${deep ? 'This battle is fought in the air so far.' : 'This battle is fought in space so far, with no planet below.'}</p><div class="form-group"><label>What to do</label><select name="how"><option value="add">${deep ? 'Add space above it: everybody stays in the air' : 'Add a planet with its air: everybody stays in space'}</option><option value="all">${deep ? 'Take everybody up into space' : 'Bring everybody down into the air'}</option></select></div></div>`, read: (f) => ({ all: f.how.value === 'all' }) });
    return !!r && await addLayer(deep, r);
  }
  /** The switch between the two maps, or null when there is nothing to switch. */
  #layers(space, count) {
    return bothMaps() || game.user.isGM ? [['space', 'Space', true], ['air', 'Air', false]].map(([key, label, deep]) => ({ key, label, tip: deep ? 'Hexes of 18 km, down to the ground row' : 'The air around the battle: hexes of 500 m, altitudes 1 to 10', on: space === deep, n: count(deep) })) : null;
  }

  /** A squadron's attacks on the ground, set up one after the other on the map. */
  #runs = new Map(); #each = new Map(); #load = new Map();
  #marks() { drawRuns([...this.#runs.values()].flat()); }
  async #plan(id, type) {
    const e = quickEntries().find(x => x.id === id), list = this.#runs.get(id) ?? [];
    if (!e || !mayLead(e)) return;
    this.#runs.set(id, list);
    await planRuns(e, type, { each: this.#each.get(id) ?? 1, planned: [...list], hexes: this.#hexes, load: this.#load.get(id) ?? '', add: (r) => { list.push(r); this.#marks(); } });
    this.render();
  }
  /** What the board shows of it. */
  #runContext(e) {
    // (whoever is gone since, or has attacked, is out of the plan)
    const free = new Set(readyFor(e).map(x => keyOf(e, x))), plan = (this.#runs.get(e.id) ?? []).filter(r => r.keys.every(k => free.has(k)));
    if (plan.length !== (this.#runs.get(e.id) ?? []).length) { this.#runs.set(e.id, plan); this.#marks(); }
    const left = readyFor(e, plan), bombs = left.reduce((t, x) => t + bombsOf(e, x), 0), each = Math.min(this.#each.get(e.id) ?? 1, Math.max(1, left.length));
    const kinds = BOMB_KINDS.filter(k => left.some(x => heldBy(e, x)[k.key])), load = kinds.some(k => k.key === this.#load.get(e.id)) ? this.#load.get(e.id) : '';
    return { hexes: bombs > 1 ? this.#hexes : null, loads: kinds.length > 1 ? [{ value: '', label: 'Bombs: whatever they have' }, ...kinds.map(k => ({ value: k.key, label: `Bombs: ${k.label.toLowerCase()}` }))].map(o => ({ ...o, selected: o.value === load })) : null, left: left.length, some: left.length > 0, apiece: each, many: left.length > 1, kinds: Object.entries(RUNS).map(([type, label]) => ({ type, label: type === 'dive' ? 'Dive' : label, n: ['bomb', 'dive'].includes(type) ? bombs : 0, why: runWhy(e, type, plan) })),
      plan: plan.map((r, at) => ({ at, what: RUNS[r.type], names: r.names, aim: r.what })), n: plan.length };
  }
  /** How hot an entry's fighters are: { text, cls, tip }. */
  #heat(e) {
    const all = e.list.map(heatOf), a = Math.min(...all), b = Math.max(...all), cards = e.list.map(x => x.card).filter(c => c.base), hot = cards.length ? Math.max(...cards.map(c => c.base.hot)) : 0, sinks = cards.length ? Math.min(...cards.map(c => c.base.sinks)) : 0;
    return all.length && cards.length ? { text: `Heat ${a === b ? a : `${a}–${b}`} · all guns ${hot}, sinks ${sinks}`, cls: b >= 14 ? 'hot' : b >= 8 ? 'warm' : '', tip: 'Firing adds the heat of the guns, each round takes off what the sinks can. 8 or more: harder to hit with. 14: it may shut down. 19: its ammunition may explode' } : null;
  }

  /** The first of those that have just come up is the one to fly. */
  #take(up) { if (up.length) { this.#uuid = up[0].uuid; this.#view = null; inBar(up[0]); } this.render(); }
  /** GM: bring a company's unit, a ship, fighter or small craft into the encounter; they need no tokens. */
  async #join() {
    if (!game.user.isGM || !game.combat) return;
    const there = new Set(airUnits().map(u => u.actor.uuid)), space = airBattle().space && !this.#air(), kinds = [[space ? 'Ships' : 'DropShips', (a) => space ? isShip(a) : isDropShip(a)], ['Small craft', (a) => a.type === 'small_craft'], ['Fighters', (a) => a.type === 'aerospace_fighter']];
    const list = [...game.actors].filter(a => flies(a) && !there.has(a.uuid) && (space || !isShip(a) || isDropShip(a)) && !unitDestroyed(a) && !wingOf(a) && !wingWith(game.combat, a)).sort((a, b) => a.name.localeCompare(b.name)), units = companySquadrons(game.combat, FLYERS).filter(u => u.ready.length);
    const group = (label, l) => l.length ? `<optgroup label="${esc(label)}">${l.join('')}</optgroup>` : '', ours = (v) => units.find(u => `${u.company.id}:${u.box.id}` === v), few = (n) => `${n} craft`;
    if (!list.length && !units.length) { ui.notifications.warn('Everything that flies is in this encounter already: import or make another one first.'); return; }
    const r = await askForm({ title: 'Add to the battle', label: 'Add', icon: 'fa-solid fa-plus', content: `<div class="tw-attack-dialog"><div class="form-group"><label>Unit or craft</label><select name="id">
        ${[...new Set(units.map(u => u.company))].map(c => group(c.name, units.filter(u => u.company === c).map(u => `<option value="${esc(`${c.id}:${u.box.id}`)}">${esc(u.box.name || 'Unit')} (${u.ready.length === u.all.length ? few(u.all.length) : `${u.ready.length} of ${u.all.length} ready`})</option>`))).join('')}
        ${kinds.map(([label, is]) => group(label, list.filter(is).map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`))).join('')}</select></div>
        <div class="form-group company"><label>They fly</label><select name="squad"><option value="1">As squadrons: one turn for up to ${MOST} fighters</option><option value="">One by one: a turn for each</option></select></div>
        <div class="form-group"><label>Side</label><select name="side"><option value="-1">Hostile</option><option value="1">Friendly</option></select></div></div>`, read: (f) => ({ id: f.id.value, side: num(f.side.value), squad: !!f.squad.value }),
      wire: (root) => { const id = root.querySelector('[name=id]'), side = root.querySelector('[name=side]'), sync = () => { const u = ours(id.value); side.value = u ? num(u.all[0].prototypeToken?.disposition) < 0 ? '-1' : '1' : num(game.actors.get(id.value)?.prototypeToken?.disposition) > 0 ? '1' : '-1'; showIf(root, '.company', !!u); }; id?.addEventListener('change', sync); sync(); } });
    if (!r) return;
    const u = ours(r.id), a = game.actors.get(r.id);
    this.#take(u ? await flyCompany(u.company, u.box.id, { ...r, low: this.#air() }) : a ? await flyAll([a], r.side, { low: this.#air() }) : []);
  }

  /** How to dock with a ship. The GM can set ships up docked. */
  async #dock(target) {
    const a = this.actor, gm = game.user.isGM;
    if (!a) return;
    const list = target ? [target] : airUnits().filter(u => u.state && isShip(u.actor) && u.actor !== a && !u.state.docked).map(u => u.actor);
    if (!list.length) return;
    const mods = (t) => dockMods(a, list[0], t).map(m => m.value).reduce((x, y) => x + y, 0), usual = num(skillMod(a, 'piloting').value) + controlRollMods(a).reduce((t, m) => t + m.value, 0);
    const r = await askForm({ title: 'Docking', label: 'Dock', icon: 'fa-solid fa-link', content: `<div class="tw-attack-dialog"><div class="form-group"><label>With</label><select name="to">${list.map(x => `<option value="${esc(x.uuid)}">${esc(x.name)}</option>`).join('')}</select></div>
      <div class="form-group"><label>Time</label><select name="turns">${target ? DOCK_TIMES.map(([t]) => { const tn = usual + mods(t); return `<option value="${t}" ${t === 30 ? 'selected' : ''}>${t} turns: ${Math.max(2, tn)}+ (${hitChance(tn)}%)</option>`; }).join('') : ''}${gm ? `<option value="0" ${target ? '' : 'selected'}>They are docked already (GM)</option>` : ''}</select></div>
      ${isDropShip(a) && !isDropShip(list[0]) ? '<div class="form-group"><label>She docks with her</label><select name="arc"><option value="nose">Nose</option><option value="aft">Aft</option></select></div>' : ''}
      <p class="tw-hint">Both hold their heading and velocity until then. The weapons on that side can't fire while they are docked.</p></div>`, read: (f) => ({ to: f.to.value, turns: num(f.turns.value), arc: f.arc?.value ?? 'nose' }) });
    if (r) { await startDocking(a, list.find(x => x.uuid === r.to), r); this.render(); }
  }
  /** Who goes across, and what for. */
  async #boardShip(target) {
    const a = this.actor, own = a ? fighters(a) : [];
    if (!target || !a) return;
    const guard = points(fighters(target, { crew: true })) * shipMod(target), row = (p, i) => `<div class="form-group"><label>${esc(p.label)} <span class="tw-hint">${p.each} each</span></label><input type="number" name="n${i}" min="0" max="${p.n}" value="${p.n}" /> of ${p.n}</div>`;
    const r = await askForm({ title: `Board ${target.name}`, label: 'Board her', icon: 'fa-solid fa-person-military-rifle', content: `<div class="tw-attack-dialog mf-boarding">${own.map(row).join('') || '<p class="tw-hint">She has no marines or troops aboard: enter how many go across.</p>'}
      <div class="form-group"><label>Others <span class="tw-hint">Marine Points</span></label><input type="number" name="other" min="0" value="0" /></div>
      <div class="form-group"><label>What for</label><select name="aim"><option value="">To take her</option><option value="wreck">To wreck what they can</option>${AIMS.map(([k, l]) => `<option value="${k}">To wreck ${l}</option>`).join('')}</select></div>
      <p class="odds"></p><p class="tw-hint">A round of fighting every End Phase. Until they have a foothold, the defenders lose half.</p></div>`,
      wire: (root) => { const el = root.querySelector('.odds'), read = () => { const f = root.querySelector('form')?.elements ?? {}, pts = own.reduce((t, p, i) => t + num(f[`n${i}`]?.value) * p.each, 0) + num(f.other?.value), aim = f.aim?.value ?? ''; if (el) el.innerHTML = `<b>${Math.round(pts)}</b>${aim ? ` (counts ${aim === 'wreck' ? 'three times' : 'twice'})` : ''} against <b>${game.user.isGM || target.isOwner ? Math.round(guard) : '?'}</b>${game.user.isGM || target.isOwner ? `: ${ODDS[oddsColumn(Math.ceil(pts) * (aim === 'wreck' ? 3 : aim ? 2 : 1), Math.ceil(guard))]}` : ''}`; }; root.addEventListener('input', read); read(); },
      read: (f) => ({ party: [...own.map((p, i) => ({ ...p, n: Math.max(0, Math.min(p.n, num(f[`n${i}`].value))) })), { kind: 'other', label: 'others', n: num(f.other.value), each: 1, uuid: '' }].filter(p => p.n), aim: f.aim.value }) });
    if (r) { await startBoarding(a, target, r); this.render(); }
  }

  async #battle(patch) { if (game.user.isGM && game.combat) await game.combat.update({ 'flags.mech-foundry.air': { ...(game.combat.flags?.['mech-foundry']?.air ?? {}), ...patch } }); }
  /** Quick: fight a round, or the whole battle. */
  async #settle(rounds) {
    if (!game.user.isGM || this.#busy) return;
    const key = currentTurnKey();
    if (rounds === 1 && key && game.combat.flags?.['mech-foundry']?.air?.resolved === key
      && !await foundry.applications.api.DialogV2.confirm({ window: { title: 'Again this round?' }, content: '<p>This round of the air battle has been fought. Fight another now?</p>', rejectClose: false })) return;
    if (rounds > 1 && !await foundry.applications.api.DialogV2.confirm({ window: { title: 'Fight to the end' }, content: '<p>Fight round after round until one side has no fighters left?</p>', rejectClose: false })) return;
    this.#busy = true;
    try { await resolveQuick({ rounds }); } finally { this.#busy = false; this.render(); }
  }
  #addWing() { return askSquadron({ low: this.#air() }); }

  async #stop() {
    if (!await foundry.applications.api.DialogV2.confirm({ window: { title: 'End the air battle' }, content: '<p>Take every fighter off the air map?</p>', rejectClose: false })) return;
    await askHome(game.combat);
    await removeWings(game.combat);
    await this.#battle({ on: false, wings: Object.fromEntries(Object.entries(game.combat.flags?.['mech-foundry']?.air?.wings ?? {}).map(([id, w]) => [id, { ...w, uuid: '' }])) });
    for (const u of airUnits()) if (u.actor.flags?.['mech-foundry']?.air?.combat) await u.actor.update({ 'flags.mech-foundry.air': { combat: '' } });
  }
  /** Is the air under a space battle on show? Whoever joins now joins there. */
  #air() { return airBattle().space && !this.#deep(this.actor); }
  async #launch(u) {
    if (!u?.actor.isOwner) return;
    await launch(u.actor, { low: this.#air(), side: u.side, index: airUnits().filter(x => x.state && (x.side < 0) === (u.side < 0)).length });
    this.#uuid = u.actor.uuid;
    this.#view = null;
    this.render();
  }

  /* ---- Drawing ---- */

  refresh() { if (!this.rendered) return; clearTimeout(this.#timer); this.#timer = setTimeout(() => { if (this.rendered && !this.#drag) this.render(); }, 80); }

  /** @override */
  async _prepareContext() {
    const combat = game.combat, battle = airBattle(combat), units = everyone(combat), gm = game.user.isGM, space = this.#deep(this.actor), here = (u) => !battle.space || !u.state || !u.state.low === space;
    if (!battle.on) return { on: false, noCombat: !combat, gm, fighters: units.length, one: units.length === 1, ships: units.some(u => isShip(u.actor)) };
    if (battle.mode === 'quick') return this.#quickContext(combat, units);
    const actor = this.actor, state = actor ? airState(actor) : null, time = this.#time, key = combat.started ? combat.phaseName : '';
    const me = units.find(u => u.actor === actor), wild = actor?.missile ? unguided(actor.missile) : '', loose = !!wild || !!actor?.system.conditions?.outOfControl, flown = actor ? hasFlown(actor) : false;
    const plan = actor && state && !state.entering && !state.docked && time === 'fly' && !flown && !loose ? this.#planContext(actor, state, units, me) : null;
    const up = combat.started ? units.find(u => !u.missile && isUp(u.actor)) : null, turn = combat.started && combat.combatant ? { name: combat.combatant.name ?? combat.combatant.actor?.name ?? '', mine: !!up && up.actor.isOwner,
      // It has to fly before its turn is over; what drifts or is docked, and one not on the map yet, needn't.
      pass: !!up && up.actor.isOwner && (time !== 'fly' || !up.state || !!up.state.docked || hasFlown(up.actor)) } : null;
    const low = below(combat), orders = actor && !actor.missile ? this.#orders(actor, state, combat) : null, mineLow = combat.started && low.some(u => isUp(u.actor) && u.actor.isOwner);
    if (turn && mineLow) Object.assign(turn, { mine: true, pass: true });
    const wait = actor && state && !state.entering && time ? phaseBlock(actor.missile ? units.find(u => u.actor.uuid === actor.missile.by)?.actor ?? actor : actor, time === 'fly' ? 'Movement' : 'Weapon Attack') : null;
    const fire = actor && !actor.missile && state && !state.entering && time === 'fire' ? this.#fireContext(actor, units, me) : null;
    return {
      on: true, gm, space, deep: battle.space, layers: this.#layers(space, (deep) => units.filter(u => u.state && !u.lost && (battle.space && !u.state.low) === deep).length), ship: actor && isShip(actor), hangar: actor && state && !state.entering && time === 'fly' && space ? this.#hangarContext(actor) : null, now: combat.started ? `Round ${combat.round} · ${key} Phase` : 'Before the battle',
      turn, orders, low: low.map(u => ({ uuid: u.actor.uuid, name: u.name, own: u.actor.isOwner, on: u.actor === actor, up: combat.started && isUp(u.actor), side: u.side < 0 ? 'foe' : u.side > 0 ? 'friend' : 'other', text: u.text })), wait: plan || fire ? wait : null, locked: !!wait && !gm,
      unit: actor ? { name: me?.name ?? actor.name, state: actor.missile ? '' : loose ? 'out of control' : '' } : null, missile: actor?.missile ? { wild, text: `${num(actor.missile.fuel)} fuel, ${num(actor.missile.damage)} damage${num(actor.missile.hurt) ? `, ${num(actor.missile.damage) - num(actor.missile.hurt)} points left` : ''}` } : null,
      entering: state?.entering ? { fixed: !!state.low && !gm, hover: hovers(actor), velocity: num(actor.system.flight?.velocity), altitude: altitudeOf(actor) } : null,
      troops: !orders && !!actor && !!state && !state.entering && time === 'fly' && (gm || actor.isOwner) && ['naval_ship', 'small_craft'].includes(actor.type) && !dropPlace(actor, combat).why && droppable(actor, combat).length > 0,
      upfire: battle.space && battle.planet !== null && time === 'fire' && (gm || upSources(combat).length > 0),
      place: !plan && state && actor && space ? placeText(actor, state) : '', planets: battle.space ? [['', 'No planet'], ...[6, 10, 15, 20, 30].map(n => [String(n), `A planet, ${n} hexes below the middle`])].map(([value, label]) => ({ value, label, selected: value === String(battle.planet ?? '') })) : null,
      refuel: actor && !actor.missile && state && !state.entering ? refuelContext(actor) : null,
      squad: this.#squadContext(actor, state), wingmen: airUnits(combat).filter(u => u.state && !u.lost && u.actor.isOwner && follows(u.actor) && !leadOf(u.actor).isOwner).map(u => ({ uuid: u.actor.uuid, name: u.name, squad: squadName(u.actor) })), order: this.#orderContext(actor, state, units, me), anyOrders: units.some(u => u.state && !u.missile && u.actor.isOwner), held: gm && units.some(u => u.state?.order) ? { on: onHold(combat) } : null,
      wings: actor && !actor.missile && state && !state.entering ? wingsText(actor) : '', open: gm && battle.space && battle.planet === null && space ? { vectors: vectorsOn(combat), rocks: rocksOf(combat).filter(k => !k.debris).length } : null, drifts: space && vectorsOn(combat),
      contact: actor && state && !state.entering && space ? this.#contactContext(actor, state, units) : actor && state && time === 'fire' && this.#ramContext(actor).length ? { rams: this.#ramContext(actor) } : null,
      random: !!state && !state.docked && !state.entering && loose && !flown && time === 'fly' && !!combat.started, wild: !!actor && tumbles(actor), plan, fire,
      quiet: state?.docked || (orders && !state) ? '' : actor && !state ? time === 'fire' && landed(actor) ? `${actor.name} is on the ground: it fires from the command bar or its sheet.` : 'Nothing to do on the map in this phase.' : !actor ? 'None of your fighters is on the air map.' : state?.entering || plan || fire || (loose && !flown) ? '' : time === 'fly' ? state?.run ? 'It has flown this turn, over the battle map. In the Weapon Attack Phase it can attack the ground: strafe, strike or bomb.' : 'It has flown this turn.' : 'Nothing to do on the map in this phase.',
      svg: this.#svg(units.filter(here), actor, plan?.flight ?? null, space),
      // Squadrons of the quick battle: a company's can come over, those that are only a number can't.
      flocks: quickEntries(combat).filter(e => e.wing && e.planes && !e.home).map(e => ({ id: e.id, name: e.name, side: e.side < 0 ? 'foe' : 'friend', fly: gm && e.real, text: `${e.planes} in Quick${e.real ? '' : ' only'}`, tip: e.real ? 'A squadron of the quick battle' : 'Made of numbers, not of actors: it only fights in Quick' })),
      roster: units.filter(u => !low.some(l => l.actor === u.actor)).map(u => ({
        uuid: u.actor.uuid, name: u.name, own: u.actor.isOwner, on: u.actor === actor, up: u === up, over: !!u.state?.over && !u.lost && (time === 'fire' || hasFlown(u.actor)), side: u.side < 0 ? 'foe' : u.side > 0 ? 'friend' : 'other',
        text: u.lost ? 'lost' : !u.state ? wingWith(combat, u.actor) ? `with ${wingWith(combat, u.actor).name}` : 'not on the air map' : `${inSpace(u.actor, combat) ? '' : `alt ${altitudeOf(u.actor)} · `}vel ${num(u.actor.system.flight?.velocity)}${combat.started ? u.state.docked ? ' · docked' : hasFlown(u.actor) ? ' · flown' : ' · to fly' : ''}`,
        launch: !u.missile && !u.state && !u.lost && u.actor.isOwner && !wingWith(combat, u.actor) && (battle.space || !isShip(u.actor) || isDropShip(u.actor)), away: !!u.state && !here(u), land: !!u.state && gm && !u.missile, marks: u.state && !u.lost ? this.#seen(u) : [], order: u.state && !u.missile && (u.actor.isOwner || gm) && orderOf(u.actor) ? { text: orderText(orderOf(u.actor)), asks: orderOf(u.actor).asks } : null
      }))
    };
  }

  /** A fighter's marks as this user may see them: whether an enemy is crippled is for its own side to know. */
  #seen(u) { return u.missile ? [] : actorMarks(u.actor).filter(m => u.actor.isOwner || m.key !== 'crippled'); }
  /** A company fighter in its squadron: how much armor it has left. */
  #member(actor, entry) {
    const x = entry.list.find(p => p.actor === actor), all = Object.values(actor.system.armor ?? {}), max = all.reduce((t, a) => t + num(a?.max), 0), pct = max ? Math.round(all.reduce((t, a) => t + num(a?.value), 0) / max * 100) : 100;
    return { uuid: actor.uuid, name: actor.name, heat: x ? heatOf(x) : 0, hot: !!x && heatOf(x) >= 8, lost: !x, hurt: !!x && pct < 100, text: x ? `${pct}%` : unitDestroyed(actor) ? 'lost' : 'left', marks: x || !unitDestroyed(actor) ? actorMarks(actor, x?.state ?? {}) : [], tip: x ? `${pct}% of its armor. ${cardLine(x.card, x.worn)}` : unitDestroyed(actor) ? 'Shot down' : `Broke off with ${pct}% of its armor` };
  }
  /** One that only exists as numbers: its armor in a detailed battle, its Destroy Check in a simple one. */
  #standIn(m, detail, card) {
    return { name: m.name, heat: m.heat, hot: m.heat >= 8, hurt: detail ? m.pct < 100 : m.check < num(card?.check), text: detail ? `${m.pct}%` : `${m.check}+`, marks: m.marks, tip: detail ? `${m.pct}% of its armor` : `A Destroy Check needs ${m.check}+` };
  }
  /** The quick battle: who has which job, side by side. */
  #quickContext(combat, units) {
    const gm = game.user.isGM, entries = quickEntries(combat), air = combat.flags?.['mech-foundry']?.air ?? {}, phase = combat.started ? combat.phaseName : '', drop = (e) => Math.min(this.#hexes > 1 ? 2 * this.#hexes : MOST_BOMBS, bombCount(e.actor.system));
    const overGround = !!groundBattle(combat), space = this.#deep(null), fleet = entries.some(e => isShip(e.actor)), wingData = air.wings ?? {}, both = bothMaps(combat), here = entries.filter(e => e.deep === space), rows = (foe) => here.filter(e => (e.side < 0) === foe).map(e => {
      const own = mayLead(e), aims = jobTargets(e, entries), through = e.through && e.planes > 0, there = e.planes > 0 && !e.home;
      return {
        id: e.id, name: e.name, wing: e.wing, lost: !there, fuel: there && e.fuel !== null ? `Fuel for ${e.fuel} round${e.fuel === 1 ? '' : 's'}` : '', dry: e.fuel !== null && e.fuel <= 2, planes: e.wing ? `${e.planes} of ${e.count}` : '', line: (air.detail || isShip(e.actor)) && e.list.length ? detailLine(e) : e.list.length ? cardLines(e.list) : cardLine(e.card), lineTip: air.detail ? 'Fought with the weapons, armor and structure of its sheet. They open at long range and close by the Safe Thrust of both each round' : 'Skill: what it needs to hit, before the target\'s Thrust. Damage × groupings and range. A Destroy Check comes at that much damage; its number drops by 1 for each it survives', away: e.away ? `${e.away} broke off` : '', members: e.wing && e.real && (gm || membersOf(wingData[e.id]).some(a => a.isOwner)) ? membersOf(wingData[e.id]).map(a => this.#member(a, e)) : e.wing && !e.real && gm && there ? standIns(e).map(m => this.#standIn(m, !!air.detail || fleet, e.card)) : null, own: own && there, advice: there && own ? e.advice === 'crippled' ? 'It is crippled' : e.advice ? `Should withdraw: ${e.advice}` : '' : '', withdraw: there && own, lame: there && own && e.wing && cripples(e).length < e.planes ? cripples(e).length : 0, gm, through,
        marks: there && !(e.wing && own) ? entryMarks(e).filter(m => own || m.key !== 'crippled').map(m => ({ ...m, text: e.wing ? `${m.n} ${m.label}` : m.label })) : [],
        jobText: !e.planes ? e.away ? 'out of the battle' : 'shot down' : e.home ? 'out of fuel, gone home' : isShip(e.actor) ? SHIP_JOBS[e.job] : JOBS[e.job], jobs: Object.entries(isShip(e.actor) ? SHIP_JOBS : JOBS).filter(([k]) => isShip(e.actor) || k === e.job || (k === 'support' ? !space : k === 'strike' ? space && here.some(x => isShip(x.actor)) : true)).map(([value, label]) => ({ value, label, selected: value === e.job })),
        targets: ['intercept', 'escort', 'strike', 'line'].includes(e.job) ? [{ value: '', label: e.job === 'escort' ? 'Any attack run' : e.job === 'strike' ? 'Any enemy ship' : 'Whoever is there', selected: !e.target }, ...aims.map(t => ({ value: t.id, label: t.name, selected: t.id === e.target }))] : null,
        runs: through && own && !e.wing && (phase === 'Weapon Attack' || !phase) ? [['strafe', 'Strafe'], ['strike', 'Strike'], ...(drop(e) ? [['bomb', `Bomb (${drop(e)})`], ['dive', `Dive (${bombCount(e.actor.system)})`]] : [])].map(([type, label]) => ({ type, label, why: runBlock(e.actor, type) })) : null,
        hexes: through && own && !e.wing && bombCount(e.actor.system) > 1 && (phase === 'Weapon Attack' || !phase) ? this.#hexes : null,
        goes: there && both && own && !layerWhy(e.actor, !space) ? { on: !!e.goes, label: e.goes ? 'Stay here' : space ? 'Down to the air' : 'Up to space', tip: e.goes ? 'Call it back before the round is fought' : 'It is on its way for the next round: it neither attacks nor is attacked, and is there afterwards' } : null, going: e.goes ? e.goes === 'space' ? 'on its way up to space' : 'on its way down to the air' : '',
        ways: through && own ? WAYS.map((w, i) => ({ value: i, label: `Flying ${w}`, selected: i === (e.wing ? e.head : airState(e.actor)?.head) })) : null, ground: through && e.wing && own && !overGround && (gm || phase === 'Weapon Attack' || !phase) ? this.#runContext(e) : null,
        heat: there && !isShip(e.actor) ? this.#heat(e) : null, fires: there && own && !isShip(e.actor) ? [['', 'Careful of the heat'], ['all', 'Fire everything']].map(([value, label]) => ({ value, label, selected: value === (e.fire || '') })) : null, jobHint: JOB_HINTS[e.job] ?? ''
      };
    });
    return {
      on: true, quick: true, gm, space, overGround, fleet: fleet && space, ships: fleet, both, next: both ? toSpaceTurn(overGround ? groundBattle(combat).round : air.clock) : 0, layers: this.#layers(space, (deep) => entries.filter(e => e.deep === deep && e.planes && !e.home).length), detail: !!air.detail || fleet, retreat: [['ask', 'Retreat: the GM decides'], ['auto', 'Retreat: by the dice'], ['never', 'Nobody retreats']].map(([value, label]) => ({ value, label, selected: value === retreatOf(combat) })), now: combat.started ? `Round ${combat.round} · ${phase} Phase` : 'Before the battle', sides: [{ cls: 'friend', title: 'Friendly', list: rows(false) }, { cls: 'foe', title: 'Hostile', list: rows(true) }], last: air.last ?? [], fought: !!currentTurnKey() && air.resolved === currentTurnKey(),
      roster: units.filter(u => !u.state && !u.lost).map(u => ({ uuid: u.actor.uuid, name: u.name, text: wingWith(combat, u.actor) ? `with ${wingWith(combat, u.actor).name}` : 'not in the air', side: u.side < 0 ? 'foe' : 'friend', launch: u.actor.isOwner && !wingWith(combat, u.actor) }))
    };
  }

  /** On a ship: who can be sent out. For a fighter beside its ship: landing. */
  #hangarContext(actor) {
    if (isShip(actor)) {
      const list = aboard(actor).filter(a => a.isOwner);
      if (!list.length) return null;
      const st = launchState(actor);
      const fuel = new Map(inBay(actor).map(x => [x.actor.uuid, x]));
      const unitOf = (a) => { for (const c of game.actors) if (c.type === 'company') { const b = (c.system.mtoe ?? []).find(x => (x.units ?? []).some(u => u.actorId === a.id)); if (b) return b; } return null; }, boxes = new Map();
      for (const a of list.filter(x => x.type === 'aerospace_fighter')) { const b = unitOf(a), id = b?.id ?? 'none'; boxes.set(id, { id, name: b?.name || b?.callsign || `${actor.name}'s fighters`, list: [...(boxes.get(id)?.list ?? []), a] }); }
      const units = [...boxes.values()].flatMap(b => inSixes(b.list).map((l, i, all) => ({ id: `${b.id}:${i}`, name: all.length > 1 ? `${b.name} ${i + 1}` : b.name, n: l.length, now: Math.min(l.length, st.free), list: l.map(a => ({ uuid: a.uuid, name: a.name })), names: l.map(a => a.name).join(', ') })));
      return { units, apart: this.#apart || !units.length, choice: units.length > 0, sally: [['', 'Flown by hand'], ...Object.entries(ORDERS).filter(([k, x]) => !x.hidden && !x.needs && !x.air && k !== 'home').map(([k, x]) => [k, x.label])].map(([value, label]) => ({ value, label, selected: value === this.#sally })), list: list.filter(a => this.#apart || !units.length || a.type !== 'aerospace_fighter').map(a => ({ uuid: a.uuid, name: a.name, fuel: fuel.get(a.uuid)?.wants ? `${fuel.get(a.uuid).pct}%` : '', pumping: !!fuel.get(a.uuid)?.pumping })), why: st.why, text: st.why ? '' : st.free ? `${st.free} more this turn without risk (${st.doors} door${st.doors === 1 ? '' : 's'})` : `Any more this turn need a Control Roll, +${st.risk}`, risk: !st.why && !st.free };
    }
    const l = landingAt(actor);
    return l ? { land: l.ship.name, why: l.why, thrust: num(aeroTurnState(l.ship).thrust) > 0 } : null;
  }
  /** What a DropShip or small craft can do about the ground: { title, where, list: [{ action, icon, label, tip, why, off }] }, or null. */
  #orders(actor, state, combat) {
    if (!setsDown(actor) || state?.entering || state?.docked || this.#time !== 'fly' || !(actor.isOwner || game.user.isGM)) return null;
    const gm = game.user.isGM, here = landed(actor), wait = phaseBlock(actor, 'Movement'), row = (action, icon, label, tip, why, hard = false) => ({ action, icon, label, tip, why, off: (!!why && (hard || !gm)) || (!!wait && !gm) });
    if (here) {
      const n = ridersAboard(actor).length, out = ridersOutside(actor).length, nobody = n || out ? '' : 'Nobody is based aboard, and nobody of its side stands next to it.';
      return { title: 'On the ground', wait, where: `${actor.name} stands on ${game.scenes?.get(here.scene)?.name ?? 'the battle map'}.`, list: [
        row('doors', 'fa-dolly', `Units in and out${n ? ` (${n} aboard)` : ''}…`, 'One unit a door each turn, for half its Walking MP; infantry needs no door', doorsBlock(actor) || nobody, true),
        row('lift', 'fa-plane-departure', 'Lift off…', 'A Control Roll, and the exhaust again', liftBlock(actor), true)] };
    }
    const place = dropPlace(actor, combat), n = droppable(actor, combat).length;
    const site = state?.site, low = !!state && !inSpace(actor, combat), spot = isDropShip(actor) && low ? [row('site', 'fa-location-crosshairs', site ? 'Show another place…' : 'Show where she comes down…', 'At altitude 1: everybody sees the place and her exhaust, and she lands there in her next turn', siteBlock(actor), true)] : [];
    return { title: 'To the ground', wait: state ? '' : wait, where: state ? '' : `${actor.name} is in the air over the battle.`, list: [...(site && !landingBlock(actor) ? [] : spot),
      row('touch', 'fa-plane-arrival', site ? 'Land there…' : 'Land on the battle map…', 'In place of its flight: you pick the spot and see the odds first', landingBlock(actor)), ...(site && !landingBlock(actor) ? spot : []),
      row('drop', 'fa-parachute-box', `Drop troops${n ? ` (${n} aboard)` : ''}…`, 'Units based aboard jump while it flies, one a door each turn', place.why || (n ? '' : 'No units are based aboard: its Bays tab, or the company\'s MTOE.'), true)] };
  }
  #ramContext(actor) { return ramTargets(actor).map(t => ({ uuid: t.actor.uuid, name: t.name, number: `${Math.max(2, t.tn)}+`, why: t.why, on: t.on, tip: `${t.tn}+ (${t.chance}%): about ${t.to} damage to ${t.name}, ${t.back} to itself` })); }
  /** Whom it is in contact with, or could be. */
  #contactContext(actor, state, units) {
    const name = (uuid) => units.find(u => u.actor.uuid === uuid)?.name ?? 'a ship', round = num(game.combat?.round), d = state.dock, mine = boardingOf(actor), say = (b) => `${Math.round(b.a)} points against ${Math.round(b.d)}${b.hold ? ', with a foothold' : ''}${b.out ? ', leaving' : ''}`;
    const out = {
      rams: this.#time === 'fire' ? this.#ramContext(actor) : [],
      docking: d ? { name: name(d.to), left: Math.max(1, num(d.turns) - (round - num(d.since))) } : null, docked: state.docked ? { name: name(state.docked.to), off: !!state.docked.off, now: !currentTurnKey() } : null, held: dockedTo(actor).map(u => u.name).join(', '),
      docks: d ? [] : dockTargets(actor).map(t => ({ uuid: t.actor.uuid, name: t.name, why: t.why, foe: t.foe })), setup: game.user.isGM && isShip(actor) && !d && !state.docked && !dockTargets(actor).length && units.some(u => u.state && isShip(u.actor) && u.actor !== actor && (u.side < 0) === (units.find(x => x.actor === actor)?.side < 0)),
      foes: boardingTargets(actor).map(t => ({ uuid: t.actor.uuid, name: t.name, fight: t.boarding ? say(t.boarding) : '', out: !!t.boarding?.out })), boarded: mine ? `${name(mine.by)} has people aboard: ${say(mine)}` : ''
    };
    return out.rams.length || out.docking || out.docked || out.held || out.docks.length || out.setup || out.foes.length || out.boarded ? out : null;
  }
  /** The lowest number one craft needs to hit another from there. */
  #best(actor, target, shot, { gunnery, thrust = null, ready, more = 0 }) {
    return isShip(actor) ? shipNumber(actor, target, shot, { more: more + (thrust !== null && thrust > safeThrust(actor.system) && num(aeroTurnState(actor).thrust) <= safeThrust(actor.system) ? 2 : 0) }) : bestNumber(actor, target, shot, { thrust, gunnery: gunnery + more, weapons: unitWeapons(actor), ready });
  }

  /** GM: asteroids on the map. */
  async #rocks() {
    const now = rocksOf().filter(k => !k.debris).length, r = await askForm({ title: 'Asteroids', label: 'Set them out', icon: 'fa-solid fa-meteor', content: `<div class="tw-attack-dialog"><div class="form-group"><label>How many</label><select name="kind"><option value="few">A few, standing still</option><option value="field">A field, standing still</option><option value="drifting">A field on the move, all one way</option><option value="wild">Each on its own way</option>${now ? '<option value="none">None: clear them away</option>' : ''}</select></div>
      <p class="tw-hint">Whoever shares a hex with one needs a Control Roll (+1, ships +2) or is hit for 1D6 × the margin in capital damage. They block lines of sight. Ships can shoot at them. Where ships lie now stays free.</p></div>`, read: (f) => ({ kind: f.kind.value }) });
    if (r) { await scatter(r.kind); this.render(); }
  }
  /** A flight by vectors: what it goes now, what it will, and what each step costs. */
  #vectorContext(f, p, state) {
    const say = (d) => vectorsOf(d).map(x => `${x.n} ${WAYS[x.way]}`).join(' and ') || 'standing still', v = f.vector, c = v.cost, step = (key, label, tip) => ({ key, label, tip: c[key] === null ? f.slow ? 'Not with this drive' : 'Not any more this turn' : `${tip}: ${c[key]} thrust`, off: c[key] === null });
    return { now: say(v.before), then: say(v.drift), changed: v.before.q !== v.drift.q || v.before.r !== v.drift.r, nose: WAYS[f.end.head], left: step('L', '↶ Turn', 'A hexside left'), right: step('R', 'Turn ↷', 'A hexside right'),
      jets: [['J5', '↖'], ['J1', '↗'], ['J4', '↙'], ['J3', '↓'], ['J2', '↘']].map(([k, l]) => step(k, l, k === 'J3' ? 'Jets: a hex less the way it points' : `Jets: a hex ${{ J1: 'ahead and to the right', J2: 'back and to the right', J4: 'back and to the left', J5: 'ahead and to the left' }[k]}, without turning`)), jetsDone: !v.jets, flip: v.flip, late: !!p.late, steps: p.moves.length, thrusting: p.moves.filter(m => m === 'T').length, slow: !!f.slow };
  }
  #planContext(actor, state, units, me) {
    const p = this.plan(actor), opts = this.#opts(), f = flightPlan(actor, state, p, opts), v0 = num(actor.system.flight?.velocity), a0 = altitudeOf(actor), pc = (n) => `${Math.round(Math.min(1, n / Math.max(1, f.max)) * 100)}%`;
    const at = { [actor.uuid]: { state: { ...state, ...f.end, trail: f.path.map(h => [h.q, h.r]) }, altitude: f.altitude } }, number = (x) => x === null ? '—' : `${Math.max(2, x)}+`;
    const prey = actor.missile && !f.left ? preyAt(actor.missile, f.end) : null, seen = actor.missile ? prey ? [{ text: `In ${prey.name}'s hex: it strikes`, number: `${strikeNumber(actor.missile, { spent: f.thrust, fuel: num(actor.missile.fuel) - f.thrust }).tn}+`, cls: 'good' }] : [] : f.left ? [] : units.filter(u => u.state && !u.lost && (u.side < 0) !== (me.side < 0) && sameMap(u.actor, actor)).flatMap(u => {
      const to = airShot(actor, u.actor, at), back = airShot(u.actor, actor, at), mine = p.evade && !isShip(actor) ? null : this.#best(actor, u.actor, to, { thrust: f.thrust, gunnery: squadGunnery(actor) + heatToHitMod(actor), ready: (w) => !weaponBlock(actor, w), more: p.evade ? 2 : 0 });
      const theirs = hasFlown(u.actor) || u.actor.isOwner ? this.#best(u.actor, actor, back, { gunnery: squadGunnery(u.actor), more: p.evade ? actor.type === 'aerospace_fighter' ? 3 : 2 : 0, ready: (w) => !w.destroyed }) : null;
      return [
        ...(mine !== null ? [{ text: `${u.name}: ${to.range} hexes, ${SIDE_TEXT[to.side]}`, number: number(mine), cls: 'good' }] : []),
        ...(theirs !== null ? [{ text: `${u.name} ${SIDE_OWN[back.side]}, ${back.range} hexes`, number: number(theirs), cls: 'bad' }] : [])
      ];
    });
    const slowText = !f.slow ? '' : f.slow === 'station' ? actor.system.civilian ? `Jets: ${f.saved} thrust saved, 1 turns it a hexside` : 'Its jets turn it a hexside a turn; it can\'t change its velocity' : `${f.saved} thrust saved: 1 changes its velocity by 1. A turn with a hexside saves nothing`;
    const v = p.velocity - v0, up = p.altitude - a0, cost = f.next.turn, way = (c) => ({ can: c !== null, text: c ? `Turn −${c}` : 'Turn', tip: c === null ? 'not here' : c ? `${c} thrust` : 'free' });
    return {
      ...f, flight: f, vec: f.vector ? this.#vectorContext(f, p, state) : null, canLand: !opts.space && !setsDown(actor) && !p.moves.length && !landingBlock(actor), place: placeText(actor, f.end), slowText, still: !f.hexes && !p.moves.length && !f.vector && !v && !up && !p.roll && !p.evade, warn: f.warn, velocity: p.velocity, altitude: p.altitude, accel: v ? `${Math.abs(v)} thrust` : '', climb: up > 0 ? `${up * 2} thrust` : up < 0 ? 'a dive is free' : '',
      left1: way(f.next.sides.L), right1: way(f.next.sides.R), late: !!p.late, changes: opts.space && v !== 0 && !f.slow, ship: isShip(actor), roll: !!p.roll, rolled: !!state.rolled,
      canTurn: cost !== null, turnText: cost ? `Turn −${cost}` : 'Turn', turnTip: cost === null ? 'not here' : cost ? `${cost} thrust` : 'free', canSlip: f.next.slip, any: p.moves.length > 0, evade: p.evade, seen, run: p.run ?? (!p.evade && !isShip(actor)), runText: f.over && !opts.space ? isShip(actor) ? f.altitude > 1 && f.altitude <= HIGHEST.strike ? `She can strike one unit${rounded(actor) || f.altitude > HIGHEST.strafe ? '' : ' or strafe'}, instead of firing at what flies. A strike takes her down an altitude.` : `A strike takes altitude 2 to ${HIGHEST.strike}.` : runText(actor, f.altitude) : '',
      fuelText: f.fuel === null ? '' : f.burn ? `Fuel ${f.fuel} → ${Math.max(0, f.fuel - f.burn)}` : `Fuel ${f.fuel}`, fuelLow: f.fuel !== null && f.fuel - f.burn < 3 * f.safe,
      green: pc(Math.min(f.thrust, f.safe)), amber: pc(Math.max(0, Math.min(f.thrust, f.max) - f.safe)), safeAt: pc(f.safe), stop: !!f.error || f.left > 0,
      maneuvers: MANEUVERS.map(k => ({ key: k, label: SPECIAL_MANEUVERS[k].label, selected: k === p.maneuver, disabled: p.velocity < SPECIAL_MANEUVERS[k].minVel })).filter(m => m.key !== 'viff' || vstol(actor)), noManeuvers: opts.space || !!f.hover || isShip(actor), hover: !!f.hover, goLabel: f.hover && up ? up < 0 ? `Come down to ${p.altitude}` : p.altitude > 10 ? 'Climb back to space' : `Climb to ${p.altitude}` : '', rollText: opts.space ? 'Roll over' : f.hover ? 'Turn her other side' : '', missile: !!actor.missile,
      maneuverTip: p.maneuver ? SPECIAL_MANEUVERS[p.maneuver].effect : 'Special maneuvers come first and need a Control Roll',
      faces: FACES.has(p.maneuver) ? WAYS.map((w, i) => ({ value: i, label: `Facing ${w}`, selected: i === (p.face ?? state.head) })) : null
    };
  }

  #fireContext(actor, units = everyone(), me = units.find(u => u.actor === actor)) {
    if (isShip(actor)) {
      const block = aeroFireBlock(actor), turn = shipTurn(actor), sinks = shipSinks(actor), prey = airTarget(actor);
      const targets = units.filter(u => u.state && !u.lost && u.actor !== actor && (u.side < 0) !== (me.side < 0) && (u.missile ? inSpace(actor) : sameMap(u.actor, actor))).map(u => { const s = airShot(actor, u.actor), n = this.#best(actor, u.actor, s, {}); return { uuid: u.actor.uuid, name: u.name, on: u.actor === prey, text: `${s.range} hexes, ${SIDE_TEXT[s.side]}`, number: n === null ? '—' : `${Math.max(2, n)}+` }; });
      if (inSpace(actor)) for (const u of rockUnits().filter(x => x.actor === prey || x.actor.uuid === prey?.uuid || airDistance(x.state, airState(actor)) <= 6)) { const q = airShot(actor, u.actor), n = this.#best(actor, u.actor, q, {}); targets.push({ uuid: u.actor.uuid, name: u.name, on: u.actor.uuid === prey?.uuid, text: `${q.range} hexes, ${Math.ceil(rockLeft(u.rock) / 10)} capital points left`, number: n === null ? '—' : `${Math.max(2, n)}+` }); }
      const here = airState(actor), strike = here?.over && !inSpace(actor) ? '' : null, groundWhy = (type) => runBlock(actor, type) || (turn.fired.size ? 'She has fired this turn.' : '') || (!here.run && !game.user.isGM ? 'She didn\'t say she would attack the ground when she flew.' : '');
      const guns = inSpace(actor) && airBattle().planet !== null && (actor.system.weapons ?? []).some(b => b.capital && !isDefensive(b));
      return { targets, run: strike === null ? null : { kinds: [...(rounded(actor) ? [] : [['strafe', 'Strafe', 'The energy weapons that point ahead, at everyone in five hexes in a row, instead of firing at what flies']]), ['strike', 'Strike', 'Every weapon that bears at one unit on the ground, instead of firing at what flies. She comes down an altitude']].map(([type, label, tip]) => ({ type, label, tip, why: groundWhy(type) })), reasons: [...new Set([...(rounded(actor) ? [] : [groundWhy('strafe')]), groundWhy('strike')].filter(Boolean))] }, orbital: guns ? { why: orbitalBlock(actor) } : null, tele: (inSpace(actor) ? teleBays(actor) : []).map(b => ({ ...b, label: `${b.kind[0]}-T${b.n > 1 ? ` ×${b.n}` : ''}: ${b.left} left`, tip: b.why || `${b.kind[1] * Math.max(1, b.n) * 10} damage, ${b.heat} heat. You fly it from the next Movement Phase${b.out ? '; the one it has out flies on by itself' : ''}` })), screens: (inSpace(actor) ? screenBays(actor) : []).map(b => ({ ...b, on: this.#laying === b.id })), laying: !!this.#laying && screenBays(actor).some(b => b.id === this.#laying), weapons: null, ready: !block && targets.length > 0, mods: [...(block ? [{ label: block, value: '', cls: 'bad' }] : []), { label: 'Heat this turn', value: `${turn.heat} of ${sinks}`, cls: '' }] };
    }
    const aim = airTarget(actor), gunnery = squadGunnery(actor), heat = heatToHitMod(actor), weapons = unitWeapons(actor), ready = (w) => !weaponBlock(actor, w);
    const targets = units.filter(u => u.state && !u.lost && u.actor !== actor && (u.side < 0) !== (me.side < 0) && (u.missile ? inSpace(actor) : sameMap(u.actor, actor))).map(u => {
      const s = airShot(actor, u.actor), n = bestNumber(actor, u.actor, s, { gunnery: gunnery + heat, weapons, ready });
      return { uuid: u.actor.uuid, name: u.name, on: u.actor === aim, why: s.why, text: s.why ? 'no shot' : `${s.range} hexes, ${SIDE_TEXT[s.side]}`, number: n === null ? '—' : `${Math.max(2, n)}+` };
    });
    const block = aeroFireBlock(actor), state = airState(actor), left = state?.over ? dogfightsLeft(actor).map(u => u.name) : [], bombs = bombCount(actor.system), held = bombsHeld(actor.system), drop = this.#dropped(actor), going = drop.he + drop.cluster + drop.laser;
    const run = state?.over ? {
      kinds: [['strafe', 'Strafe', 'Lasers at everyone in five hexes in a row: pick where on the battle map'], ['strike', 'Strike', 'Any weapons at one unit; it comes down an altitude'], ['bomb', 'Bomb', `Up to ${MOST_BOMBS} bombs on a hex, or one or two on each of a row of hexes; harder the higher it flies`], ['dive', 'Dive bomb', 'As many bombs as you like on a hex, no harder for the altitude. It comes down two altitudes']].map(([type, label, tip]) => ({ type, label, tip, why: runBlock(actor, type) || (!state.run && !game.user.isGM ? 'It didn\'t say it would attack the ground when it flew' : '') })),
      bombs, loads: bombs ? BOMB_KINDS.filter(k => held[k.key]).map(k => ({ key: k.key, label: k.key === 'he' && bombs === held.he ? 'Bombs to drop' : k.label, tip: k.tip, n: drop[k.key], of: held[k.key] })) : null, hexes: this.#hexes, row: bombs ? going ? `Bomb: ${rowText(going, this.#hexes)}` : 'Choose at least one bomb.' : '', wait: left.length ? `Dogfights first: ${left.join(', ')} can still fire at it.` : ''
    } : null, holding = targets.some(t => t.number !== '—') && !Object.keys(firedThisTurn(actor)).length && state?.held !== currentTurnKey() && !(oneAtATime() && phaseRuleOn());
    if (run) run.reasons = [...new Set(run.kinds.map(k => k.why).filter(Boolean))];
    if (!aim) return { run, holding, targets, weapons: null, mods: block ? [{ label: block, value: '', cls: '' }] : null };
    if (squadOf(actor).length) return this.#squadFire(actor, aim, { run, holding, targets });
    const shot = airShot(actor, aim), hit = weaponToHitPreview(actor), angle = aeroAngleMod(aim, shot.side), cls = (v) => v > 0 ? 'bad' : v < 0 ? 'good' : '';
    if (!this.#chosen.has(actor.uuid)) this.#chosen.set(actor.uuid, new Set(weapons.filter(w => ready(w) && hit[w.id] && !hit[w.id].oor).map(w => w.id)));
    const chosen = this.#chosen.get(actor.uuid), rows = weapons.map(w => {
      const why = weaponBlock(actor, w), h = hit[w.id], off = !!why || !!h?.oor;
      return { id: w.id, name: w.name || 'Weapon', heat: num(w.heat) ? `${num(w.heat)}H` : '', off, on: !off && chosen.has(w.id), number: why ? '—' : h?.text ?? '—', title: why || h?.title || '' };
    });
    const adding = weapons.filter(w => rows.find(r => r.id === w.id)?.on).reduce((t, w) => t + num(w.heat), 0), sys = actor.system, sinks = aeroSinks(sys), now = num(sys.heat?.value);
    const spent = Object.values(firedThisTurn(actor)).reduce((t, h) => t + num(h), 0), after = Math.max(0, now + spent + adding - sinks);
    const mods = [{ label: 'Gunnery', value: gunnery, cls: '' }, { label: `Range: ${shot.range} hexes`, value: aeroRangeBracket(shot.range, { aeroRange: 'extreme' }).mod }, ...(angle ? [angle] : []), ...aeroAttackMods(actor, aim), ...(heat ? [{ label: 'Heat', value: heat }] : [])];
    return { run, holding, targets, weapons: rows, ready: rows.some(r => r.on), heat: `${now} + ${spent + adding} − ${sinks} sinks`, after, heatCls: after >= 14 ? 'bad' : '',
      mods: shot.why ? [{ label: shot.why, value: '', cls: 'bad' }] : mods.map(m => ({ label: m.label, value: m.label === 'Gunnery' ? m.value : signed(m.value), cls: m.cls ?? cls(m.value) })) };
  }

  /** A squadron's fire: its weapons by kind, one roll for each. */
  #squadFire(actor, aim, { run, holding, targets }) {
    const { shot, kinds, auto, heat, gunnery, angle } = squadGuns(actor, aim), cls = (v) => v > 0 ? 'bad' : v < 0 ? 'good' : '', block = aeroFireBlock(actor);
    if (!this.#chosen.has(actor.uuid)) this.#chosen.set(actor.uuid, bestKinds(actor, kinds));
    const chosen = this.#chosen.get(actor.uuid), rows = kinds.map(k => ({ id: k.key, name: `${k.n || k.all}× ${k.name}${k.aft ? ' (aft)' : ''}`, heat: k.heat ? `${k.heat}H` : '', off: !!k.why, on: !k.why && chosen.has(k.key), number: k.why ? '—' : `${Math.max(2, k.tn)}+`, title: k.why || `One roll for all of them; the Cluster Hits Table says how many hit. About ${Math.round(k.damage)} damage each` }));
    const hot = squadHeat(actor, kinds.filter(k => rows.find(r => r.id === k.key)?.on)).sort((a, b) => b.after - a.after)[0];
    const mods = [{ label: 'Gunnery, on average', value: gunnery }, { label: `Range: ${shot.range} hexes`, value: aeroRangeBracket(shot.range, { aeroRange: 'extreme' }).mod }, ...(angle ? [angle] : []), ...auto.filter(m => m.value), ...(heat ? [{ label: 'Heat of the hottest', value: heat }] : [])];
    return { run, holding, targets, weapons: rows, ready: !block && rows.some(r => r.on), heat: hot ? `of the hottest: ${hot.now + hot.more} − ${hot.sinks} sinks` : '', after: hot?.after ?? 0, heatCls: (hot?.after ?? 0) >= 14 ? 'bad' : '', squad: true,
      mods: shot.why || block ? [{ label: shot.why || block, value: '', cls: 'bad' }] : mods.map((m, i) => ({ label: m.label, value: i ? signed(m.value) : m.value, cls: cls(i ? m.value : 0) })) };
  }

  /* ---- Squadrons and orders ---- */

  /** The squadron of the craft in the panel, or whom it could fly with. */
  #squadContext(actor, state) {
    if (!actor || actor.missile || !state || actor.type !== 'aerospace_fighter') return null;
    const list = squadOf(actor), pct = (a) => { const all = Object.values(a.system.armor ?? {}), max = all.reduce((t, x) => t + num(x?.max), 0); return max ? Math.round(all.reduce((t, x) => t + num(x?.value), 0) / max * 100) : 100; };
    if (list.length) return { name: state.sq.name, list: list.map((a, i) => ({ uuid: a.uuid, name: a.name, own: a.isOwner, lead: !i, text: `${pct(a)}%`, hurt: pct(a) < 50, tip: `${pct(a)}% of its armor, heat ${num(a.system.heat?.value)}`, marks: actorMarks(a).filter(m => a.isOwner || m.key !== 'crippled') })) };
    const near = actor.isOwner ? squadsNear(actor).filter(x => x.n < MOST).map(x => ({ uuid: x.lead.uuid, name: x.name, why: x.why })) : [], alone = actor.isOwner && this.#mates(actor).length > 0;
    return near.length || alone ? { near, form: alone } : null;
  }
  /** Other fighters of this user that could fly with this one from where they are. */
  #mates(actor) { const units = leadsOf(airUnits()), me = units.find(u => u.actor === actor); return !me?.state ? [] : units.filter(u => u !== me && u.state && !u.lost && u.actor.isOwner && !squadOf(u.actor).length && (u.side < 0) === (me.side < 0) && !squadBlock([actor, u.actor])); }
  async #form() {
    const a = this.actor, mates = a ? this.#mates(a) : [];
    if (!mates.length) return;
    const r = await askForm({ title: 'Fly as a squadron', label: 'Form up', icon: 'fa-solid fa-jet-fighter', content: `<div class="tw-attack-dialog mf-squad"><p><b>${esc(a.name)}</b> leads. Who flies with it?</p>${mates.map((u, i) => `<label class="row"><input type="checkbox" name="m_${i}" ${i < MOST - 1 ? 'checked' : ''}> ${esc(u.name)}</label>`).join('')}
      <div class="form-group"><label>Name</label><input type="text" name="name" value="${esc(airState(a)?.sq?.name ?? '')}" placeholder="${esc(a.name)}'s squadron"></div><p class="tw-hint">${MOST} at most. One turn and one move for all of them, by the slowest; each keeps its own armor, heat, ammunition and pilot.</p></div>`,
      read: (f) => ({ name: f.name.value.trim(), list: mates.filter((_u, i) => f[`m_${i}`].checked).map(u => u.actor) }) });
    if (r?.list.length) { await formSquad([a, ...r.list], { name: r.name }); this.render(); }
  }
  /** What the craft in the panel is ordered to do. */
  #orderContext(actor, state, units, me) {
    if (!actor || actor.missile || !state || state.docked || !me || !(actor.isOwner || game.user.isGM)) return null;
    const o = orderOf(actor), space = inSpace(actor), kinds = this.#kinds(actor, space), need = ORDERS[o?.kind]?.needs ?? '', list = need ? units.filter(u => u.state && !u.lost && !u.missile && u.actor !== actor && (need === 'foe') === ((u.side < 0) !== (me.side < 0)) && sameMap(u.actor, actor)) : [];
    return { kinds: [{ value: '', label: 'None: flown by hand', selected: !o }, ...kinds.map(([value, x]) => ({ value, label: x.label, selected: o?.kind === value }))], hint: o ? ORDERS[o.kind].hint : '', on: !!o, asks: o?.asks ?? '', why: o?.why ?? '', held: !!o && onHold(), whom: need ? [{ value: '', label: need === 'foe' ? 'Whom?' : 'Whom?', selected: !o.to }, ...list.map(u => ({ value: u.actor.uuid, label: u.name, selected: u.actor.uuid === o.to }))] : null, go: o && ['crippled', 'fuel'].includes(o.why) ? 'Return and land' : '' };
  }
  #kinds(actor, space) { const o = orderOf(actor); return Object.entries(ORDERS).filter(([k, x]) => (!x.hidden || o?.kind === k) && !(x.air && (space || isShip(actor))) && !(k === 'home' && isShip(actor))); }
  /** Orders for everybody this user leads, in one window. */
  async #allOrders() {
    const units = everyone().filter(u => u.state && !u.missile && !u.lost && !u.state.docked && u.actor.isOwner), all = everyone().filter(u => u.state && !u.lost && !u.missile);
    if (!units.length) return;
    const option = (value, label, on) => `<option value="${esc(value)}" ${on ? 'selected' : ''}>${esc(label)}</option>`, row = (u, i) => { const o = orderOf(u.actor), space = inSpace(u.actor); return `<div class="row"><b>${esc(u.name)}</b><select name="k_${i}" aria-label="Order for ${esc(u.name)}">${option('', 'By hand', !o)}${this.#kinds(u.actor, space).map(([k, x]) => option(k, x.label, o?.kind === k)).join('')}</select><select name="t_${i}" aria-label="Whom">${['foe', 'friend'].map(w => all.filter(x => x.actor !== u.actor && (w === 'foe') === ((x.side < 0) !== (u.side < 0)) && sameMap(x.actor, u.actor)).map(x => `<option data-for="${w}" value="${esc(x.actor.uuid)}" ${o?.to === x.actor.uuid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')).join('')}</select></div>`; };
    const part = (foe, title) => units.some(u => (u.side < 0) === foe) ? `<div class="head"><h4>${title}</h4><label>All of them <select data-all="${foe ? 1 : 0}">${option('-', '…', true)}${option('', 'By hand')}${Object.entries(ORDERS).filter(([, x]) => !x.hidden && !x.needs && !(x.air && airBattle().space)).map(([k, x]) => option(k, x.label)).join('')}</select></label></div>${units.map((u, i) => (u.side < 0) === foe ? row(u, i) : '').join('')}` : '';
    const r = await askForm({ title: 'Standing orders', label: 'Give these orders', icon: 'fa-solid fa-list-check', content: `<div class="mf-orders"><p>Whoever has an order plays its turns by itself, and stops to ask when it is crippled, low on fuel or has nobody left to go for.</p><div class="list">${part(false, 'Friendly')}${part(true, 'Hostile')}</div></div>`,
      wire: (root) => {
        const sync = () => units.forEach((_u, i) => { const k = root.querySelector(`[name=k_${i}]`), t = root.querySelector(`[name=t_${i}]`), need = ORDERS[k.value]?.needs ?? ''; t.style.visibility = need ? '' : 'hidden'; let first = null; for (const x of t.options) { const on = x.dataset.for === need; x.hidden = x.disabled = !on; if (on) first ??= x; } if (need && t.selectedOptions[0]?.disabled !== false && first) first.selected = true; });
        root.addEventListener('change', (ev) => { const all = ev.target.closest('[data-all]'); if (all && all.value !== '-') units.forEach((u, i) => { const k = root.querySelector(`[name=k_${i}]`); if ((u.side < 0) === (all.dataset.all === '1') && [...k.options].some(x => x.value === all.value)) k.value = all.value; }); sync(); }); sync();
      },
      read: (f) => units.map((u, i) => ({ u, kind: f[`k_${i}`].value, to: ORDERS[f[`k_${i}`].value]?.needs ? f[`t_${i}`].value : '' })) });
    for (const { u, kind, to } of r ?? []) { const o = orderOf(u.actor); if ((o?.kind ?? '') !== kind || (o?.to ?? '') !== to) await giveOrder(u.actor, kind, { to }); }
    this.render();
  }

  /** A planet at the bottom: where it pulls, the edge of its atmosphere, four rows of air and the ground, along the hexes. */
  #planet() {
    const { planet } = airBattle();
    if (planet === null) return '';
    const R = U / Math.sqrt(3), wide = 70, step = U * Math.sqrt(3) / 2;
    const top = (row) => { const l = []; for (let q = -wide; q <= wide; q++) { const x = q * step, y = (row + (q % 2 ? 0.5 : 0) - 0.5) * U; l.push([x - R / 2, y], [x + R / 2, y]); } return l; };
    const text = (l) => l.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L'), band = (from, to, cls) => `<path class="${cls}" d="M${text(top(from))}L${text(top(to).reverse())}Z"/>`, note = (row, words) => (words === 'Ground' ? [-14, 14] : [-14, 0, 14]).map(q => `<text class="zone" x="${q * step}" y="${(row + 0.1) * U}">${words}</text>`).join('');
    const bands = [1, 2, 3, 4].map(n => band(planet + n, planet + n + 1, `sky sky-${n}`)).join('');
    return `<g class="planet"><defs><linearGradient id="mf-ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb6e8"/><stop offset="0.04" stop-color="#3f79ad"/><stop offset="0.3" stop-color="#17395c"/><stop offset="1" stop-color="#091a2c"/></linearGradient></defs><path class="pull" d="M${text(top(planet - 10))}"/>${note(planet - 10, 'Gravity: a hex a turn from here down')}${band(planet, planet + 1, 'edge')}${bands}<path fill="url(#mf-ground)" d="M${text(top(planet + 5))}L${wide * step} ${(planet + 45) * U}L${-wide * step} ${(planet + 45) * U}Z"/>${note(planet, 'Edge of the atmosphere')}${note(planet + 5, 'Ground')}<g class="site" transform="translate(0 ${(planet + 5.05) * U})"><circle r="9"/><path d="M-14 0H14M0 -14V14"/><text y="27">The battle</text></g></g>`;
  }

  /** The map: hexes, the battle map, everyone's flight and, for the fighter in the panel, its arc and plan. */
  #svg(units, actor, flight, space = false) {
    const at = (h) => { const p = airPoint(h); return { x: p.x * U, y: p.y * U }; }, field = space ? [] : fieldHexes(), here = units.filter(u => u.state && (!u.lost || stillSeen(u.actor.uuid))); // (one destroyed is there until it blows up)
    const spots = [...field, ...here.flatMap(u => [u.state, ...(u.state.trail ?? []).map(([q, r]) => ({ q, r }))]), ...(flight?.path ?? []), ...(space && airBattle().planet !== null ? [{ q: 0, r: airBattle().planet + 4 }] : [])].map(at);
    if (!this.#view) {
      const xs = spots.map(p => p.x), ys = spots.map(p => p.y), pad = U * 2.2, x0 = Math.min(-U * 7, ...xs) - pad, x1 = Math.max(U * 7, ...xs) + pad, y0 = Math.min(-U * 5, ...ys) - pad, y1 = Math.max(U * 5, ...ys) + pad;
      this.#view = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    const v = this.#view, R = U / Math.sqrt(3), ring = Array.from({ length: 6 }, (_, i) => [R * Math.cos(i * Math.PI / 3), R * Math.sin(i * Math.PI / 3)]), hex = (p, cls) => `<polygon class="${cls}" points="${ring.map(([x, y]) => `${(p.x + x).toFixed(1)},${(p.y + y).toFixed(1)}`).join(' ')}"/>`;
    const line = (pts, cls) => pts.length > 1 ? `<path class="${cls}" d="M${pts.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}"/>` : '';
    const w = R * 3, h = U; // the pattern of hexes repeats every two columns
    const out = [`<defs><pattern id="mf-air-hexes" width="${w}" height="${h}" patternUnits="userSpaceOnUse" x="${-R}" y="${-U / 2}"><path class="grid" d="M0 ${h / 2}L${R / 2} 0H${R * 1.5}L${R * 2} ${h / 2}H${w}M${R * 2} ${h / 2}L${R * 1.5} ${h}H${R / 2}L0 ${h / 2}"/></pattern></defs>`,
      ...(space ? [this.#planet()] : []), `<rect x="-6000" y="-6000" width="12000" height="12000" fill="url(#mf-air-hexes)"/>`, ...field.map(f => hex(at(f), 'field'))];
    if (field.length) { const low = field.map(at).reduce((a, b) => b.y > a.y ? b : a); out.push(`<text class="field-name" x="${low.x}" y="${low.y + U * 0.85}">Battle map</text>`); }
    const own = actor && airState(actor), end = own && !actor.missile && (flight ? { ...own, ...flight.end } : own);
    if (end) {
      const c = at(end), sector = (from, to, n) => { const a = (from - 90) * Math.PI / 180, b = (to - 90) * Math.PI / 180, r = n * U; return `M${c.x} ${c.y}L${c.x + r * Math.cos(a)} ${c.y + r * Math.sin(a)}A${r} ${r} 0 0 1 ${c.x + r * Math.cos(b)} ${c.y + r * Math.sin(b)}Z`; };
      // A ship has guns all round.
      for (const [n, name] of [[20, 'long'], [12, 'medium'], [6, 'short']]) {
        out.push(isShip(actor) ? `<circle class="arc" cx="${c.x}" cy="${c.y}" r="${n * U}"/>` : `<path class="arc" d="${sector(end.head * 60 - 60, end.head * 60 + 60, n)}"/>`);
        const a = (end.head * 60 - 150) * Math.PI / 180;
        out.push(`<text class="range" x="${c.x + n * U * Math.cos(a)}" y="${c.y + n * U * Math.sin(a) - 4}">${name}</text>`);
      }
    }
    const aim = actor && this.#time === 'fire' ? airTarget(actor) : null;
    for (const u of here) out.push(line((u.state.trail ?? []).map(([q, r]) => at({ q, r })), `trail ${u.side < 0 ? 'foe' : 'friend'}`));
    if (flight) {
      out.push(line(flight.path.map(at), 'plan'), ...flight.path.slice(1).map(p => `<circle class="plan-dot" cx="${at(p).x}" cy="${at(p).y}" r="3.5"/>`));
      for (const t of flight.turns.filter(x => x.cost)) { const p = at(t.at); out.push(`<g class="cost" transform="translate(${p.x + (t.left ? 24 : -24)} ${p.y + 20})"><rect x="-15" y="-9" width="30" height="17" rx="4"/><text y="4">−${t.cost}</text></g>`); }
    }
    if (space) {
      // Asteroids and debris, and where those on the move go.
      for (const k of rocksOf()) {
        const c = at(k), R0 = [0, 11, 17, 24][k.size] ?? 14, seed = [...k.id].reduce((t, x) => t * 31 + x.charCodeAt(0) | 0, 7), bump = (i) => R0 * (0.78 + 0.3 * Math.abs(Math.sin(seed + i * 2.4))), pts = Array.from({ length: 9 }, (_, i) => { const a = i / 9 * 2 * Math.PI; return `${(c.x + bump(i) * Math.cos(a)).toFixed(1)},${(c.y + bump(i) * Math.sin(a)).toFixed(1)}`; }).join(' ');
        if (k.dq || k.dr) { const to = at({ q: k.q + k.dq, r: k.r + k.dr }); out.push(`<line class="rock-way" x1="${c.x}" y1="${c.y}" x2="${to.x}" y2="${to.y}"/>`); }
        out.push(`<g class="rock${k.debris ? ' debris' : ''}" data-uuid="rock.${esc(k.id)}"><title>${esc(rockName(k))}: ${Math.ceil(rockLeft(k) / 10)} of ${ROCKS[k.size].hp} capital points left. ${k.debris ? `Shots through it are ${k.size > 1 ? 2 : 1} harder` : 'It blocks lines of sight'}</title>${k.debris ? [0, 1, 2, 3, 4].map(i => `<path d="M${(c.x + Math.cos(seed + i * 1.9) * R0 * 0.8).toFixed(1)} ${(c.y + Math.sin(seed + i * 2.6) * R0 * 0.8).toFixed(1)}l6 -3l3 5l-7 4z"/>`).join('') : `<polygon points="${pts}"/><circle cx="${c.x - R0 * 0.25}" cy="${c.y - R0 * 0.2}" r="${R0 * 0.18}"/><circle cx="${c.x + R0 * 0.3}" cy="${c.y + R0 * 0.25}" r="${R0 * 0.13}"/>`}</g>`);
      }
      // Where momentum takes everybody next turn.
      if (vectorsOn()) for (const u of here) { if (u.missile || u.state.docked) continue; const mine = u.actor === actor && flight, from = mine ? { ...flight.end } : u.state, d = mine ? flight.vector?.drift ?? driftOf(u.actor, u.state) : driftOf(u.actor, u.state); if (!d.q && !d.r) continue; const a = at(from), b = at({ q: from.q + d.q, r: from.r + d.r }), turn = courseOf(d); out.push(`<g class="drift ${u.side < 0 ? 'foe' : 'friend'}"><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/><path d="M0 -9L6 5L0 2L-6 5Z" transform="translate(${b.x} ${b.y}) rotate(${turn})"/></g>`); }
    }
    for (const s of screensOf()) { const c = at(s); out.push(`<g class="screen"><title>Screen: no shots through it, ${1 + num(s.n)} harder into or out of it</title>${hex(c, 'cloud')}<circle cx="${c.x - 9}" cy="${c.y + 4}" r="11"/><circle cx="${c.x + 8}" cy="${c.y + 6}" r="10"/><circle cx="${c.x + 1}" cy="${c.y - 7}" r="12"/>${num(s.n) > 1 ? `<text x="${c.x}" y="${c.y + 5}">×${num(s.n)}</text>` : ''}</g>`); }
    if (aim) { const a = at(own), b = at(airState(aim)); out.push(`<line class="shot" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`); }
    // Several in one hex: around its middle, smaller, their names in a list below.
    const stacks = new Map(), crowd = new Map(), where = (u) => { const t = u.actor === actor && flight ? { ...u.state, ...flight.end } : u.state; return `${t.q},${t.r}`; };
    for (const u of here) crowd.set(where(u), num(crowd.get(where(u))) + 1);
    for (const u of here) {
      const mine = u.actor === actor, spot = mine && flight ? { ...u.state, ...flight.end } : u.state, c = at(spot), same = `${spot.q},${spot.r}`, n = stacks.get(same) ?? 0, src = u.combatant.token?.texture?.src || u.actor.prototypeToken?.texture?.src || u.actor.img || '';
      stacks.set(same, n + 1);
      const many = crowd.get(same), round = (n / many * 360 + (many === 2 ? 180 : -90)) * Math.PI / 180, mid = { ...c };
      if (many > 1) { c.x += (many === 2 ? 23 : 27) * Math.cos(round); c.y += (many === 2 ? 23 : 27) * Math.sin(round); }
      const big = isShip(u.actor), half = (big ? 40 : 26) * (many > 1 ? 0.56 : 1), ring = (big ? 40 : u.missile ? 16 : 25) * (many > 1 ? 0.56 : 1), label = many > 1 ? { x: mid.x, y: mid.y + 58 + n * 15 } : null;
      const art = (p, head, cls = '') => u.missile ? `<path class="missile ${cls}" d="M0 -13L4 -5V7L8 12H-8L-4 7V-5Z" transform="translate(${p.x} ${p.y}) rotate(${head * 60})"/>` : `<image class="${cls}" href="${esc(src)}" x="${p.x - half}" y="${p.y - half}" width="${2 * half}" height="${2 * half}" transform="rotate(${facingRotation(head)} ${p.x} ${p.y})"/>`;
      if (mine && flight?.moved) out.push(art(at(u.state), u.state.head, 'ghost'));
      const nose = (() => { const a = spot.head * Math.PI / 3 - Math.PI / 2, x = c.x + (ring + 5) * Math.cos(a), y = c.y + (ring + 5) * Math.sin(a); return `<path class="nose" d="M-4 5L0 -8L4 5L0 2Z" transform="translate(${x} ${y}) rotate(${spot.head * 60})"/>`; })();
      const tell = `${space ? '' : `alt ${mine && flight ? flight.altitude : altitudeOf(u.actor)} · `}vel ${mine && flight ? flight.velocity : num(u.actor.system.flight?.velocity)}${u.state.docked ? ' · docked' : ''}`, marks = this.#seen(u).map(m => m.label).join(' · ');
      out.push(`<g class="fighter ${u.side < 0 ? 'foe' : 'friend'}${mine ? ' mine' : ''}${u.actor === aim ? ' aimed' : ''}" data-uuid="${esc(u.actor.uuid)}"><title>${esc(u.name)}</title>${mine || u.actor === aim ? `<circle class="ringed" cx="${c.x}" cy="${c.y}" r="${ring}"/>` : `<circle class="spot" cx="${c.x}" cy="${c.y}" r="${ring - 3}"/>`}<g class="turns" data-x="${c.x}" data-y="${c.y}">${art(c, spot.head)}${nose}</g>${u.state.sq?.id && squadOf(u.actor).length ? `<circle class="squad-n" cx="${c.x + ring * 0.8}" cy="${c.y - ring * 0.8}" r="9"/><text class="squad-t" x="${c.x + ring * 0.8}" y="${c.y - ring * 0.8 + 4}">${squadOf(u.actor).length}</text>` : ''}
        ${label ? `<text class="name" x="${label.x}" y="${label.y}">${esc(u.name)} <tspan class="data">${tell}</tspan></text>` : `<text class="name" x="${c.x}" y="${c.y + ring + 16}">${esc(u.name)}</text><text class="data" x="${c.x}" y="${c.y + ring + 29}">${tell}</text>${marks ? `<text class="data marks" x="${c.x}" y="${c.y + ring + 42}">${marks}</text>` : ''}`}</g>`);
    }
    return `<svg viewBox="${v.x} ${v.y} ${v.w} ${v.h}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Air map">${out.join('')}</svg>`;
  }

  #zoom(by, about = null) {
    const v = this.#view;
    if (!v) return;
    const w = Math.max(U * 6, Math.min(U * 120, v.w * by)), k = w / v.w, c = about ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 };
    this.#view = { x: c.x - (c.x - v.x) * k, y: c.y - (c.y - v.y) * k, w, h: v.h * k };
    this.#show();
  }
  #show() { const v = this.#view; this.element.querySelector('.mf-air-map svg')?.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`); this.#sky(); }
  /** The stars are far away: they move a little when the map moves a lot. */
  #sky() { const map = this.element.querySelector('.mf-air-map.deep'), v = this.#view; if (map && v) map.style.backgroundPosition = `${(-v.x * 0.12 - 200).toFixed(1)}px ${(-v.y * 0.12 - 500).toFixed(1)}px`; }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.window?.title) this.window.title.textContent = this.title;
    const map = this.element.querySelector('.mf-air-map'), svg = map?.querySelector('svg');
    for (const el of this.element.querySelectorAll('[data-air]')) el.addEventListener('change', () => this.#field(el));
    for (const el of this.element.querySelectorAll('[data-quick]')) el.addEventListener('change', () => this.#quickField(el));
    if (!svg) return;
    this.#sky();
    this.#follow(svg);
    const point = (ev) => { const m = svg.getScreenCTM()?.inverse(); if (!m) return { x: 0, y: 0 }; return { x: ev.clientX * m.a + m.e, y: ev.clientY * m.d + m.f }; };
    map.addEventListener('wheel', (ev) => { ev.preventDefault(); this.#zoom(ev.deltaY > 0 ? 1.12 : 0.89, point(ev)); }, { passive: false });
    svg.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const from = point(ev), v = { ...this.#view };
      this.#drag = { moved: false };
      const move = (e) => {
        const m = svg.getScreenCTM(), dx = (e.clientX - ev.clientX) / m.a, dy = (e.clientY - ev.clientY) / m.d;
        if (!this.#drag.moved && Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < 5) return;
        this.#drag.moved = true;
        this.#view = { ...v, x: v.x - dx, y: v.y - dy };
        this.#show();
      };
      const up = (e) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        const dragged = this.#drag?.moved;
        this.#drag = null;
        if (!dragged) this.#click(from, e.target.closest?.('[data-uuid]')?.dataset.uuid ?? null);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  /* ---- Under way ---- */

  #poses = new Map(); #flights = new Map(); #frame = 0;
  /** Whoever is somewhere else than when the map was last drawn flies there: along the hexes it went through, turning on the way. */
  #follow(svg) {
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches, now = globalThis.Date.now(), here = new Map();
    for (const u of everyone()) {
      if (!u.state || u.lost) continue;
      const s = u.state, pose = { q: s.q, r: s.r, head: turned(s.head, 0), low: !!s.low, entering: !!s.entering }, was = this.#poses.get(u.actor.uuid);
      here.set(u.actor.uuid, pose);
      if (!was || still || was.entering || was.low !== pose.low || (was.q === pose.q && was.r === pose.r && was.head === pose.head)) continue;
      const trail = (s.trail ?? []).map(([q, r]) => ({ q, r })), fits = trail.length > 1 && trail[0].q === was.q && trail[0].r === was.r && trail.at(-1).q === pose.q && trail.at(-1).r === pose.r, path = fits ? trail : [{ q: was.q, r: was.r }, { q: pose.q, r: pose.r }];
      // On an ordinary flight it points where it goes; with momentum it just comes round.
      const way = (i) => fits && !vectorsOn() ? AHEAD.findIndex(([q, r]) => q === path[i + 1].q - path[i].q && r === path[i + 1].r - path[i].r) : -1;
      const heads = path.map((_h, i) => i === 0 ? was.head : i === path.length - 1 ? pose.head : way(i) >= 0 ? way(i) : null), turns = [was.head];
      for (let i = 1; i < heads.length; i++) { const to = heads[i] ?? (was.head + (((pose.head - was.head + 9) % 6) - 3) * i / (heads.length - 1)), from = turns[i - 1]; turns.push(from + (((to - from) % 6 + 9) % 6) - 3); }
      this.#flights.set(u.actor.uuid, { from: now, time: Math.min(2200, 450 + 170 * (path.length - 1)), at: path.map(h => { const p = airPoint(h); return { x: p.x * U, y: p.y * U }; }), turns });
    }
    this.#poses = here;
    if (this.#flights.size) { this.#pose(svg); this.#go(); }
  }
  #go() { globalThis.cancelAnimationFrame?.(this.#frame); this.#frame = globalThis.requestAnimationFrame?.(() => { const svg = this.rendered ? this.element?.querySelector('.mf-air-map svg') : null; if (!svg) { this.#flights.clear(); return; } this.#pose(svg); if (this.#flights.size) this.#go(); }); }
  /** Everybody under way where they are now. */
  #pose(svg) {
    for (const [uuid, f] of this.#flights) {
      const el = [...svg.querySelectorAll('.fighter')].find(x => x.dataset.uuid === uuid), t = Math.min(1, (globalThis.Date.now() - f.from) / f.time), n = f.at.length - 1, s = t * t * (3 - 2 * t) * n, i = Math.min(n - 1, Math.floor(s)), k = s - i, end = f.at[n];
      if (t >= 1) this.#flights.delete(uuid);
      if (!el) continue;
      const art = el.querySelector('.turns'), x = f.at[i].x + (f.at[i + 1].x - f.at[i].x) * k - end.x, y = f.at[i].y + (f.at[i + 1].y - f.at[i].y) * k - end.y, turn = (f.turns[i] + (f.turns[i + 1] - f.turns[i]) * k - f.turns[n]) * 60;
      if (t >= 1) { el.removeAttribute('transform'); art?.removeAttribute('transform'); continue; }
      el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      art?.setAttribute('transform', `rotate(${turn.toFixed(1)} ${art.dataset.x} ${art.dataset.y})`);
    }
  }

  /** A click on the map: a fighter to pick or aim at, else a hex to start in or fly to. */
  async #click(p, uuid) {
    const a = this.actor, s = a && airState(a), hex = hexAtPoint({ x: p.x / U, y: p.y / U });
    if (this.#laying && a && this.#time === 'fire') { if (await inPhase(a, 'Weapon Attack') && await layScreen(a, this.#laying, hex)) this.#laying = null; this.render(); return; }
    if (uuid && uuid !== a?.uuid) return this.pick(this.#find(uuid)?.actor);
    if (!s || this.#time !== 'fly') return;
    if (s.entering) { await a.update({ 'flags.mech-foundry.air': { ...s, q: hex.q, r: hex.r } }); return; }
    if (hasFlown(a) || a.system.conditions?.outOfControl) return;
    if (hovers(a)) { const way = stepsTo(a, s, this.plan(a), hex, this.#opts()); if (way || (hex.q === s.q && hex.r === s.r)) { this.plan(a).moves = way ?? []; this.render(); } return; }
    if (byVectors(a)) return;
    const plan = this.plan(a), opts = this.#opts(), back = flightPlan(a, s, plan, opts).path.findLastIndex(h => h.q === hex.q && h.r === hex.r), steps = stepsTo(a, s, plan, hex, opts);
    if (steps) plan.moves.push(...steps);
    // A hex already flown through takes the plan back to it.
    else if (back >= 0) { let n = 0; plan.moves = plan.moves.filter(m => m === 'L' || m === 'R' ? n < back : n++ < back); }
    else return;
    this.render();
  }

  async #quickField(el) {
    if (el.dataset.quick === 'retreat') { await this.#battle({ retreat: el.value }); return; }
    const e = quickEntries().find(x => x.id === el.dataset.id);
    if (!e) return;
    if (el.dataset.quick === 'load') { this.#load.set(e.id, el.value); return this.render(); }
    if (el.dataset.quick === 'fire') { await setFire(e, el.value); return; }
    if (el.dataset.quick === 'way' && e.wing) { if (mayLead(e)) await orderWing(e.id, { head: Number(el.value) }); return; }
    if (el.dataset.quick === 'way') { const s = airState(e.actor); if (s) await e.actor.update({ 'flags.mech-foundry.air': { ...s, head: Number(el.value) } }); return; }
    await setJob(e, el.dataset.quick === 'job' ? el.value : e.job, el.dataset.quick === 'target' ? el.value : '');
  }
  async #field(el) {
    const a = this.actor, { air, id } = el.dataset;
    if (air === 'order') { await giveOrder(a, el.value, { to: '' }); return this.render(); }
    if (air === 'whom') { const o = orderOf(a); if (o) await giveOrder(a, o.kind, { to: el.value }); return this.render(); }
    if (air === 'sally') { this.#sally = el.value; return; }
    if (air === 'planet') { this.#view = null; return this.#battle({ planet: el.value ? Number(el.value) : null }); }
    if (air === 'weapon') { const c = this.#chosen.get(a.uuid); c?.[el.checked ? 'add' : 'delete'](id); return this.render(); }
    this.#change(p => {
      if (air === 'evade') { p.evade = el.checked; if (p.evade) p.run = false; }
      if (air === 'roll') p.roll = el.checked;
      if (air === 'run') { p.run = el.checked; if (p.run) p.evade = false; }
      if (air === 'maneuver') { p.maneuver = el.value; p.moves = []; p.face = null; }
      if (air === 'face') { p.face = Number(el.value); p.moves = []; }
    });
  }
}

/** Ask for a squadron, and add it (GM): a company's, or any number of a fighter. `low`: in the air under a battle in space. */
export async function askSquadron({ low = false } = {}) {
  const types = (game.actors ?? []).filter(a => isAero(a) && !wingOf(a)).sort((a, b) => a.name.localeCompare(b.name)), units = companySquadrons();
  if (!types.length) { ui.notifications.warn('There are no fighters among the actors: import one first.'); return; }
  const foe = (u) => num(u.all[0].prototypeToken?.disposition) < 0, ours = (v) => units.find(u => `${u.company.id}:${u.box.id}` === v), group = (label, list) => list.length ? `<optgroup label="${esc(label)}">${list.join('')}</optgroup>` : '';
  const r = await askForm({ title: 'Add a squadron', label: 'Add', icon: 'fa-solid fa-plus',
    content: `<div class="tw-attack-dialog"><div class="form-group"><label>Squadron</label><select name="what">
        ${[...new Set(units.map(u => u.company))].map(c => group(c.name, units.filter(u => u.company === c).map(u => `<option value="${esc(`${c.id}:${u.box.id}`)}">${esc(u.box.name || 'Unit')} (${u.ready.length === u.all.length ? `${u.all.length} fighter${u.all.length === 1 ? '' : 's'}` : `${u.ready.length} of ${u.all.length} ready`})</option>`))).join('')}
        ${group('Any number of the same fighter', types.map(a => `<option value="${esc(a.uuid)}">${esc(a.name)}</option>`))}</select></div>
      <p class="tw-hint company">The company's own fighters: damage, losses and fuel go on their sheets.</p>
      <div class="form-group stand-in"><label>How many</label><input type="number" name="count" value="6" min="1" max="60" /></div>
      <div class="form-group"><label>Side</label><select name="side"><option value="-1">Hostile</option><option value="1" ${units.length && !foe(units[0]) ? 'selected' : ''}>Friendly</option></select></div>
      <div class="form-group stand-in"><label>Fuel, in rounds <span class="tw-hint">blank: a full tank</span></label><input type="number" name="fuel" value="" min="1" /></div>
      <div class="form-group stand-in"><label>Name <span class="tw-hint">blank: after the fighter</span></label><input type="text" name="name" value="" /></div></div>`,
    wire: (root) => {
      const what = root.querySelector('[name=what]'), side = root.querySelector('[name=side]'), sync = () => { const u = ours(what.value); showIf(root, '.stand-in', !u); showIf(root, '.company', !!u); };
      what.addEventListener('change', () => { const u = ours(what.value); side.value = u && !foe(u) ? '1' : '-1'; sync(); });
      sync();
    },
    read: (f) => ({ what: f.what.value, count: Math.max(1, Math.min(60, num(f.count.value))), side: num(f.side.value), fuel: num(f.fuel?.value) || null, name: f.name.value.trim() }) });
  if (!r) return;
  const u = ours(r.what), actor = types.find(a => a.uuid === r.what);
  if (u) await addCompanyWing(u.company, u.box.id, { ...r, low });
  else if (actor) await addWing(actor, { ...r, low });
}

/** The command bar shows the fighter's target too. */
const refreshHud = () => import("./combat-hud.mjs").then(m => m.hud.refresh());
/** Whoever is flown here is in the command bar as well. */
const inBar = (actor) => actor.missile ? null : import("./combat-hud.mjs").then(m => m.hud.show(actor)).catch(() => {});

/** Open the air map, on this fighter if it is the user's. */
export function openAirMap(actor = null) {
  const app = AirMap.instance;
  if (actor?.isOwner && (airState(actor) || below().some(u => u.actor.uuid === actor.uuid))) app.pick(actor);
  if (!app.rendered) app.render({ force: true }); else app.bringToFront?.();
  return app;
}

/** It is the turn of a craft on the air map: show it to whoever flies it (the GM, when no player who is here does). */
function followTurn(combat) {
  const a = combat.started ? combat.combatant?.actor : null;
  const low = below(combat).find(u => u.actor.uuid === a?.uuid);
  if (!a || !(airState(a, combat) || (low && combat.phaseName === 'Movement')) || airBattle(combat).mode !== 'fly' || !['Movement', 'Weapon Attack'].includes(combat.phaseName) || unitDestroyed(a)) return;
  const played = (game.users ?? []).some(u => u.active && !u.isGM && a.testUserPermission?.(u, 'OWNER'));
  if (!a.isOwner || (game.user.isGM && played)) return;
  // (one that has landed doesn't open the window by itself)
  if (AirMap.open) AirMap.instance.follow(a); else if (!low?.landed) openAirMap(a);
}

let tracking = 0;
/** The combat tracker: a squadron has one line, its leader's. */
function foldSquads(el, combat) {
  if (!airBattle(combat).on || airBattle(combat).mode !== 'fly') return;
  for (const row of el.querySelectorAll('[data-combatant-id]')) {
    const a = combat.combatants.get(row.dataset.combatantId)?.actor;
    if (!a || !squadOf(a).length) continue;
    if (follows(a)) { row.style.display = 'none'; continue; }
    const name = row.querySelector('.token-name .name, .token-name strong, .token-name h4');
    if (name) { name.textContent = squadName(a); name.title = squadOf(a).map(x => x.name).join(', '); }
  }
}

export function registerAirMap() {
  Hooks.on('renderCombatTracker', (_app, html) => { const el = html?.nodeType === 1 ? html : html?.[0]; if (el && game.combat) foldSquads(el, game.combat); });
  const refresh = () => { if (AirMap.open) AirMap.instance.refresh(); };
  for (const name of ["createCombat", "updateCombat", "deleteCombat", "createCombatant", "deleteCombatant", "combatStart", "canvasReady"]) Hooks.on(name, refresh);
  onUnitUpdate((actor, changes) => { if (!actor || flies(actor)) refresh(); if (actor && changes?.flags?.['mech-foundry']?.air?.sq !== undefined) { clearTimeout(tracking); tracking = setTimeout(() => globalThis.ui.combat?.render?.(), 150); } });
  // The players' window opens with the battle, when they have a fighter in it.
  Hooks.on("updateCombat", (combat, changed) => {
    if (combat === game.combat && foundry.utils.getProperty(changed, 'flags.mech-foundry.air.on') === true && !AirMap.open && airUnits(combat).some(u => u.actor.isOwner && !unitDestroyed(u.actor))) openAirMap();
  });
  // The window goes along with the turns: whose turn it is, their fighter comes up for them.
  Hooks.on("updateCombat", (combat, changed) => {
    if (combat !== game.combat) return;
    const phase = foundry.utils.getProperty(changed, 'flags.mech-foundry.phase') !== undefined || 'round' in changed;
    if (phase && AirMap.open) AirMap.instance.forget();
    if (phase || 'turn' in changed) followTurn(combat);
  });
  // An encounter deleted takes its squadrons' tokens along.
  Hooks.on("deleteCombat", (combat) => { if (game.users?.activeGM?.isSelf) removeWings(combat, null, { gone: true }); });
  Hooks.on("getSceneControlButtons", (controls) => {
    const tools = controls?.tokens?.tools;
    if (tools) tools.mfAir = { name: "mfAir", title: "MECHFOUNDRY.AirMap", icon: "fa-solid fa-plane", order: Object.keys(tools).length, button: true, onChange: () => openAirMap() };
  });
}
