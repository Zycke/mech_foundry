import { BOMB_KINDS, bombCount } from "../helpers/tw-bombs.mjs";
import { askShed, wingsText } from "../helpers/tw-shed.mjs";
import { askDrop } from "../helpers/tw-drop.mjs";
import { askDoors, askLiftOff, landShip } from "../helpers/tw-landed.mjs";
import { landed } from "../helpers/tw-ship.mjs";
import { MechFoundryUnitSheet } from "./unit-sheet.mjs";
import { LOCATION_PARTIALS, LocationSheetMixin } from "./location-sheet.mjs";
import { actorSkillRating, applyCrewDamage, CREW_DAMAGE, AERO_GUNNERY_SKILLS, AERO_PILOTING_SKILLS } from "../helpers/atow-conversion.mjs";
import { heatResolvedThisTurn } from "../helpers/tw-combat.mjs";
import { wakeRoll } from "../helpers/tw-falls.mjs";
import { setAeroTurn, burnFuel, fuelHeld, fuelTank, podFuel, taxiMP, tracksFuel } from "../helpers/tw-aero.mjs";
import { refuelUnit } from "../helpers/refuel.mjs";
import { AERO_HEAT, aeroLanding, aeroManeuver, avoidFor, randomMovement, resolveAeroHeat, rollPendingControl } from "../helpers/tw-aero-flight.mjs";
import { pendingPSR } from "../helpers/tw-psr.mjs";

/** Armor facings in display order (each carries a threshold). */
const AERO_FACINGS = [
  { key: 'nose', label: 'Nose' },
  { key: 'leftWing', label: 'Left Wing' },
  { key: 'rightWing', label: 'Right Wing' },
  { key: 'aft', label: 'Aft' }
];

/** Critical-hit trackers with pip counts (Total Warfare aerospace). */
const AERO_CRITS = [
  { key: 'avionics', label: 'Avionics', max: 3 },
  { key: 'fcs', label: 'FCS', max: 3 },
  { key: 'sensors', label: 'Sensors', max: 3 },
  { key: 'engine', label: 'Engine', max: 3 }
];
/** … and those only a small craft has. Its engine takes six hits. */
const SMALL_CRAFT_CRITS = [{ key: 'thrusterLeft', label: 'Left thrusters', max: 4 }, { key: 'thrusterRight', label: 'Right thrusters', max: 4 }];

const PILOT_HIT_MAX = 6;

/**
 * Aerospace Fighter Actor Sheet — Foundry v14, ApplicationV2.
 *
 * Status shows facing armor (with threshold) over the Structural Integrity pool,
 * an aerospace heat gauge with live effects, the flight block (thrust/velocity/
 * altitude/fuel), the critical-hit checklist, and the linkable pilot block. A
 * small craft also has its cargo and the people aboard.
 *
 * @extends {MechFoundryUnitSheet}
 */
export class MechFoundryAerospaceFighterSheet extends LocationSheetMixin(MechFoundryUnitSheet) {

  #aeroBound = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "unit-sheet", "mech-sheet", "aerospace-fighter-sheet"],
    position: { width: 700, height: 740 }
  };

  /** @override */
  static PARTS = MechFoundryUnitSheet.unitParts('aerospace_fighter', LOCATION_PARTIALS);

  /** @override */
  static CREW = { path: 'crew', title: 'Link Pilot' };

  /** @override */
  static NEW_WEAPON = { ...MechFoundryUnitSheet.NEW_WEAPON, rangeE: 0 };

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const sys = this.actor.system;
    const armor = sys.armor || {};

    const bar = (loc) => {
      const value = Number(loc?.value) || 0;
      const max = Number(loc?.max) || 0;
      return {
        value, max, threshold: Number(loc?.threshold) || 0,
        pct: max > 0 ? Math.round((value / max) * 100) : 0, damaged: value < max
      };
    };

    context.facings = AERO_FACINGS.map(f => ({ ...f, armor: bar(armor[f.key]) }));
    context.si = bar(sys.structuralIntegrity);

    const at = sys.derived?.armorTotal || { value: 0, max: 0 };
    context.armorTotal = { value: at.value, max: at.max, damaged: at.value < at.max };

    // Aerospace heat gauge + live effects.
    const heat = Number(sys.heat?.value) || 0;
    context.heat = { value: heat, scale: 30, pct: Math.min(100, Math.round((heat / 30) * 100)) };
    context.heatEffects = MechFoundryAerospaceFighterSheet.aeroHeatEffects(heat);

    // Flight.
    const safe = Number(sys.thrust?.safe) || 0;
    context.fighter = this.actor.type === 'aerospace_fighter';
    context.landed = landed(this.actor) ? { where: game.scenes?.get?.(landed(this.actor).scene)?.name ?? 'a map', taxi: taxiMP(this.actor), doors: this.actor.type === 'small_craft' } : null;
    context.carries = this.actor.type === 'small_craft';
    context.flight = {
      safe, max: Math.ceil(safe * 1.5),
      velocity: Number(sys.flight?.velocity) || 0,
      altitude: Number(sys.flight?.altitude) || 0,
      thrustSpent: context.aeroTurn.thrust, // this turn's, in combat
      fuel: Number(sys.fuel) || 0, fuelMax: Math.max(Number(sys.fuelMax) || 0, Number(sys.fuel) || 0), tankFuel: Number(sys.tankFuel) || 0, wings: wingsText(this.actor), low: tracksFuel(sys) && fuelHeld(sys) < fuelTank(sys),
      bombs: BOMB_KINDS.map(k => ({ field: k.field, load: k.load, label: `${k.label} bombs`, tip: k.tip, now: Number(sys[k.field]) || 0, full: Number(sys[k.load]) || 0 }))
    };
    const hung = bombCount(sys) + (Number(sys.tanks) || 0), room = Math.floor((Number(sys.tonnage) || 0) / 5);
    Object.assign(context.flight, { tooMany: !!room && hung > room, wingText: `${hung}${room ? ` of ${room}` : ''} place${(room || hung) === 1 ? '' : 's'} under the wings used${hung ? `: Safe Thrust −${Math.ceil(hung / 5)}` : ''}` });

    // Critical-hit pip trackers + flags.
    const small = this.actor.type === 'small_craft';
    context.smallCraft = small;
    context.aeroCrits = (small ? [...AERO_CRITS.map(c => c.key === 'engine' ? { ...c, max: 6 } : c), ...SMALL_CRAFT_CRITS] : AERO_CRITS).map(def => {
      const taken = Math.max(0, Math.min(def.max, Number(sys.crits?.[def.key]) || 0));
      return { ...def, pips: Array.from({ length: def.max }, (_, i) => i < taken) };
    });
    context.crits = sys.crits || {};
    context.conditions = sys.conditions || {};
    context.heatSinks = sys.heatSinks || { count: 0, type: 'single' };

    // Construction grid (Details tab).
    context.setupFacings = AERO_FACINGS.map(f => ({
      key: f.key, label: f.label,
      max: Number(armor[f.key]?.max) || 0, threshold: Number(armor[f.key]?.threshold) || 0
    }));
    context.siMax = Number(sys.structuralIntegrity?.max) || 0;

    // Pilot block + optional link (Gunnery/Aerospace, Piloting/Aerospace).
    const pilot = sys.crew || {};
    const linked = pilot.actorId ? game.actors.get(pilot.actorId) : null;
    const hits = Math.max(0, Math.min(PILOT_HIT_MAX, Number(pilot.hits) || 0));
    context.pilot = {
      name: pilot.name ?? '', gunnery: pilot.gunnery ?? 4, piloting: pilot.piloting ?? 5,
      hits, pips: Array.from({ length: PILOT_HIT_MAX }, (_, i) => i < hits),
      gunneryDerived: false, pilotingDerived: false,
      unconscious: linked ? !!linked.system?.unconscious : !!pilot.unconscious,
      dead: hits >= PILOT_HIT_MAX
    };
    context.pilotLinked = linked ? { id: linked.id, name: linked.name, img: linked.img } : null;
    const pend = pendingPSR(this.actor);
    context.controlPending = pend ? pend.reasons.map(r => r.label) : null;
    if (linked) {
      const g = actorSkillRating(linked, AERO_GUNNERY_SKILLS);
      const p = actorSkillRating(linked, AERO_PILOTING_SKILLS);
      if (g) { context.pilot.gunnery = g.rating; context.pilot.gunneryDerived = true; context.pilot.gunnerySource = `${linked.name}: ${g.skillName} Lvl ${g.level}`; }
      if (p) { context.pilot.piloting = p.rating; context.pilot.pilotingDerived = true; context.pilot.pilotingSource = `${linked.name}: ${p.skillName} Lvl ${p.level}`; }
    }

    // A small craft carries cargo and people, like a ship.
    if (this.actor.type === 'small_craft') this._prepareLocation(context);

    return context;
  }

  /** The heat-scale rolls the Heat Phase makes at this heat (AERO_HEAT, tw-aero-flight.mjs), and the firing penalty. */
  static aeroHeatEffects(heat) {
    const h = Number(heat) || 0;
    const avoid = (table) => { const n = avoidFor(table, h); return { active: n !== null, text: n === null ? '—' : `${n}+` }; };
    return {
      toHit: [8, 13, 17, 24].filter(t => h >= t).length,
      randomMovement: avoid(AERO_HEAT.randomMovement),
      shutdown: h >= 30 ? { active: true, text: 'Automatic' } : avoid(AERO_HEAT.shutdown),
      ammo: avoid(AERO_HEAT.ammo),
      pilotDamage: avoid(AERO_HEAT.pilotDamage)
    };
  }

  /* -------------------------------------------- */

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.#aeroBound !== this.element) {
      this._activateAeroListeners($(this.element));
      this.#aeroBound = this.element;
    }
  }

  _activateAeroListeners(html) {
    if (this.actor.type === 'small_craft') this._activateLocationListeners(html);
    if (!this.isEditable) return;
    html.on('click', '.crit-pip', this._onCritPip.bind(this));
    html.on('click', '.consc-pip', this._onPilotHitPip.bind(this));
    html.on('change', '.flight-thrust', async (ev) => {
      const thrust = Math.max(0, parseInt(ev.currentTarget.value) || 0), fuel = burnFuel(this.actor, thrust);
      await setAeroTurn(this.actor, { thrust, burned: fuel?.burned ?? 0 });
      if (fuel) await this.actor.update(fuel.update);
    });
    html.on('change', '.ext-tanks', (ev) => { const n = Math.max(0, Math.trunc(Number(ev.currentTarget.value)) || 0), s = this.actor.system, was = Number(s.tanks) || 0, pod = podFuel(s); this.actor.update({ 'system.tanks': n, 'system.tankFuel': Math.min(n * pod, (Number(s.tankFuel) || 0) + Math.max(0, n - was) * pod), 'system.tankLoad': Math.max(Number(s.tankLoad) || 0, n) }); }); // (new ones are full)
    html.on('click', '.shed', (ev) => { ev.preventDefault(); askShed(this.actor); });
    html.on('click', '.refuel', (ev) => { ev.preventDefault(); refuelUnit(this.actor); });
    html.on('click', '.wake-roll', (ev) => { ev.preventDefault(); wakeRoll(this.actor); });
    html.on('click', '.resolve-heat', (ev) => {
      ev.preventDefault();
      if (heatResolvedThisTurn(this.actor)) return ui.notifications.warn(`${this.actor.name}'s heat has already been resolved this turn.`);
      resolveAeroHeat(this.actor);
    });
    html.on('click', '.control-roll', (ev) => { ev.preventDefault(); rollPendingControl(this.actor); });
    html.on('click', '.random-move', (ev) => { ev.preventDefault(); randomMovement(this.actor); });
    html.on('click', '.aero-maneuver', (ev) => { ev.preventDefault(); aeroManeuver(this.actor); });
    html.on('click', '.aero-landing', (ev) => { ev.preventDefault(); if (canvas?.ready && canvas.scene) landShip(this.actor, { turn: true }); else aeroLanding(this.actor); });
    html.on('click', '.craft-drop', (ev) => { ev.preventDefault(); askDrop(this.actor); });
    html.on('click', '.craft-doors', (ev) => { ev.preventDefault(); askDoors(this.actor); });
    html.on('click', '.aero-lift', (ev) => { ev.preventDefault(); askLiftOff(this.actor); });
  }

  /* -------------------------------------------- */

  /** Generic crit-pip toggle (data-path/data-level). */
  async _onCritPip(event) {
    event.preventDefault();
    const { path, level } = event.currentTarget.dataset;
    const lvl = parseInt(level);
    const current = Number(foundry.utils.getProperty(this.actor.system, path)) || 0;
    const next = current === lvl ? lvl - 1 : lvl;
    await this.actor.update({ [`system.${path}`]: Math.max(0, next) });
  }

  /** Pilot consciousness pip: set hits; apply pilot-hit damage on increase when linked. */
  async _onPilotHitPip(event) {
    event.preventDefault();
    const lvl = parseInt(event.currentTarget.dataset.level);
    const current = Number(this.actor.system.crew?.hits) || 0;
    const next = Math.max(0, current === lvl ? lvl - 1 : lvl);
    await this.actor.update({ 'system.crew.hits': next });
    const delta = next - current;
    if (delta > 0) {
      const linked = game.actors.get(this.actor.system.crew?.actorId);
      if (linked) {
        let applied = 0;
        for (let i = 0; i < delta; i++) { if (!(await applyCrewDamage(linked, CREW_DAMAGE.pilotHit))) break; applied++; }
        if (applied) ui.notifications.info(`${this.actor.name}: applied ${applied} pilot hit(s) to ${linked.name} (${CREW_DAMAGE.pilotHit.bd} damage each).`);
      }
    }
  }
}
