import { MechFoundryUnitSheet } from "./unit-sheet.mjs";
import { actorSkillRating, applyCrewDamage, CREW_DAMAGE, VEHICLE_GUNNERY_SKILLS, VEHICLE_DRIVING_SKILLS } from "../helpers/atow-conversion.mjs";
import { dive, submarineDepth } from "../helpers/tw-water.mjs";
import { cruiseOnly } from "../helpers/tw-phase.mjs";
import { crewStunnedNow, clearVehicleProblem } from "../helpers/tw-combat.mjs";
import { vehicleEffectiveCruise } from "../helpers/tw-movement.mjs";

/** Armor facings in display order; turret/rotor are optional. */
const VEHICLE_FACINGS = [
  { key: 'front', label: 'Front' },
  { key: 'left', label: 'Left Side' },
  { key: 'right', label: 'Right Side' },
  { key: 'rear', label: 'Rear' },
  { key: 'turret', label: 'Turret', optional: true },
  { key: 'rotor', label: 'Rotor', optional: true }
];

const MOVEMENT_TYPES = ['tracked', 'wheeled', 'hover', 'vtol', 'wige', 'naval', 'hydrofoil', 'submarine'];

/**
 * Ground Vehicle (Combat Vehicle) Actor Sheet — Foundry v14, ApplicationV2.
 *
 * Status shows facing armor bars over a single internal-structure pool, the
 * motive/critical checklist with a live movement/skill penalty, and the crew
 * block (Gunnery/Driving, optionally linked to a character). Combat holds the
 * weapons table; Details the construction data and biography.
 *
 * @extends {MechFoundryUnitSheet}
 */
export class MechFoundryGroundVehicleSheet extends MechFoundryUnitSheet {

  #vehBound = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "unit-sheet", "mech-sheet", "ground-vehicle-sheet"],
    position: { width: 700, height: 700 }
  };

  /** @override */
  static PARTS = MechFoundryUnitSheet.unitParts('ground_vehicle');

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const sys = this.actor.system;
    const armor = sys.armor || {};

    const bar = (loc) => {
      const value = Number(loc?.value) || 0;
      const max = Number(loc?.max) || 0;
      return { value, max, pct: max > 0 ? Math.round((value / max) * 100) : 0, damaged: value < max };
    };

    context.facings = VEHICLE_FACINGS
      .filter(f => !f.optional || (Number(armor[f.key]?.max) || 0) > 0 || f.key === 'turret' && sys.hasTurret)
      .map(f => ({ ...f, armor: bar(armor[f.key]) }));
    context.showTurret = !!sys.hasTurret || (Number(armor.turret?.max) || 0) > 0;
    context.showElevation = ['vtol', 'wige'].includes(sys.movementType);
    context.showRotor = (Number(armor.rotor?.max) || 0) > 0 || sys.movementType === 'vtol';

    context.structure = bar(sys.structure);

    const at = sys.derived?.armorTotal || { value: 0, max: 0 };
    context.armorTotal = { value: at.value, max: at.max, damaged: at.value < at.max };

    // Construction grid (Details tab): max values entered from the record sheet.
    context.setupFacings = VEHICLE_FACINGS.map(f => ({ key: f.key, label: f.label, max: Number(armor[f.key]?.max) || 0 }));
    context.structureMax = Number(sys.structure?.max) || 0;

    const cruise = Number(sys.movement?.cruise) || 0;
    const motiveHits = Math.max(0, Number(sys.crits?.motiveHits) || 0);
    // Motive / rotor damage reduces Cruising MP (−1 per moderate, half per heavy;
    // 0 after an engine hit); Flank is re-derived (Cruise × 1.5, round up).
    const effCruise = vehicleEffectiveCruise(this.actor);
    context.movement = {
      cruise, flank: Math.ceil(cruise * 1.5),
      type: sys.movementType || 'tracked',
      motivePenalty: motiveHits + (Number(sys.crits?.motiveHalvings) || 0) + (sys.crits?.engineHit ? 1 : 0),
      drivingMod: Number(sys.crits?.motiveDriving) || 0,
      sideslips: ['hover', 'vtol', 'wige'].includes(sys.movementType),
      canCrash: ['vtol', 'wige'].includes(sys.movementType),
      effCruise, effFlank: cruiseOnly(this.actor) ? effCruise : Math.ceil(effCruise * 1.5)
    };
    // How deep a submarine on the map is, and how deep the water.
    const sub = submarineDepth(this.actor);
    if (sub) context.submarine = { depth: sub.depth, bottom: sub.bottom, atTop: sub.depth <= 0, atBottom: sub.depth >= sub.bottom };
    context.movementTypes = MOVEMENT_TYPES;
    context.crits = sys.crits || {};
    context.conditions = sys.conditions || {};
    context.crewState = {
      stunned: crewStunnedNow(this.actor),
      killed: !!sys.conditions?.crewKilled,
      drivingTotal: (Number(sys.crits?.motiveDriving) || 0) + (sys.crew?.driverHit ? 2 : 0) + (sys.crew?.commanderHit ? 1 : 0)
    };

    // Motive / sensor pip arrays (motive 0-3, sensors 0-4).
    context.motivePips = Array.from({ length: 3 }, (_, i) => i < motiveHits);
    const sensorHits = Math.max(0, Number(sys.crits?.sensorHits) || 0);
    context.sensorPips = Array.from({ length: 4 }, (_, i) => i < sensorHits);

    // Crew block + optional link (Gunnery / Driving).
    const crew = sys.crew || {};
    const linked = crew.actorId ? game.actors.get(crew.actorId) : null;
    context.crew = {
      name: crew.name ?? '', gunnery: crew.gunnery ?? 4, driving: crew.driving ?? 5,
      driverHit: !!crew.driverHit, commanderHit: !!crew.commanderHit, coPilotHit: !!crew.coPilotHit,
      gunneryDerived: false, drivingDerived: false
    };
    context.crewLinked = linked ? { id: linked.id, name: linked.name, img: linked.img } : null;
    if (linked) {
      const g = actorSkillRating(linked, VEHICLE_GUNNERY_SKILLS);
      const d = actorSkillRating(linked, VEHICLE_DRIVING_SKILLS);
      if (g) { context.crew.gunnery = g.rating; context.crew.gunneryDerived = true; context.crew.gunnerySource = `${linked.name}: ${g.skillName} Lvl ${g.level}`; }
      if (d) { context.crew.driving = d.rating; context.crew.drivingDerived = true; context.crew.drivingSource = `${linked.name}: ${d.skillName} Lvl ${d.level}`; }
    }

    return context;
  }

  /* -------------------------------------------- */

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.#vehBound !== this.element) {
      this._activateVehicleListeners($(this.element));
      this.#vehBound = this.element;
    }
  }

  _activateVehicleListeners(html) {
    if (!this.isEditable) return;
    html.on('click', '.crit-pip', this._onCritPip.bind(this));
    html.on('change', '.crew-hit-flag', this._onCrewHitFlag.bind(this));
    html.on('click', '.sub-dive', (ev) => { ev.preventDefault(); dive(this.actor, Number(ev.currentTarget.dataset.by)); });
    html.on('click', '.clear-jam', (ev) => { ev.preventDefault(); clearVehicleProblem(this.actor, { jam: true }); });
    html.on('click', '.clear-malfunction', (ev) => { ev.preventDefault(); clearVehicleProblem(this.actor, { weaponId: ev.currentTarget.dataset.weaponId }); });
  }

  /* -------------------------------------------- */

  /** Generic crit-pip toggle: sets a numeric crit value from data-path/data-level. */
  async _onCritPip(event) {
    event.preventDefault();
    const { path, level } = event.currentTarget.dataset;
    const lvl = parseInt(level);
    const current = Number(foundry.utils.getProperty(this.actor.system, path)) || 0;
    const next = current === lvl ? lvl - 1 : lvl;
    await this.actor.update({ [`system.${path}`]: Math.max(0, next) });
  }

  /**
   * Toggle a crew hit flag (driver/commander). When newly set and a crew actor
   * is linked, apply the AToW Commander/Driver Hit damage (5B/4) to that actor.
   */
  async _onCrewHitFlag(event) {
    const flag = event.currentTarget.dataset.flag;   // 'driverHit' | 'commanderHit'
    const checked = event.currentTarget.checked;
    const was = !!this.actor.system.crew?.[flag];
    await this.actor.update({ [`system.crew.${flag}`]: checked });
    if (checked && !was) {
      const linked = game.actors.get(this.actor.system.crew?.actorId);
      if (linked && await applyCrewDamage(linked, CREW_DAMAGE.vehicleCrewHit)) {
        ui.notifications.info(`${this.actor.name}: applied Commander/Driver Hit (${CREW_DAMAGE.vehicleCrewHit.bd} damage) to ${linked.name}.`);
      }
    }
  }
}
