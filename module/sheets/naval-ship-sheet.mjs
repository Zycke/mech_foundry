import { ScrollKeeperMixin } from "./scroll-keeper.mjs";
import { LOCATION_PARTIALS, LocationSheetMixin } from "./location-sheet.mjs";
import { applyTabs } from "./tabs.mjs";
import { bayList, bayPlan, cargoUsed, mtoeVehiclesAtShip, shipCubiclesByVehicle } from "../helpers/cargo.mjs";
import {
  BAY_COMPONENT_TYPES, CARGO_KINDS, PLATOON_TYPES, SHIP_ARMOR, baSquad, bayComponentDef, cargoUse, componentTons, isClanShip, openLargestHold, shipArmorPoints
} from "../helpers/ship-tonnage.mjs";
import { DEPARTMENT_TYPES, STAFF_TYPES, departmentType, staffPosted } from "../helpers/locations.mjs";
import { veterancy } from "../helpers/mtoe.mjs";
import { inTurn } from "../helpers/shared-writes.mjs";
import { confirmRemove } from "../helpers/confirm.mjs";

const tidy = (v) => Math.round(v * 10) / 10;
const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/** Armor facings: four on a DropShip, six on the larger ships. */
const ARC_FIELDS = [
  { key: 'nose', label: 'Nose' },
  { key: 'left', label: 'Left' },
  { key: 'right', label: 'Right' },
  { key: 'aft', label: 'Aft' }
];
const BIG_SHIP_ARC_FIELDS = [
  { key: 'nose', label: 'Nose' },
  { key: 'left', label: 'Fore Left' },
  { key: 'right', label: 'Fore Right' },
  { key: 'aft', label: 'Aft' },
  { key: 'aftLeft', label: 'Aft Left' },
  { key: 'aftRight', label: 'Aft Right' }
];

/** Integrity tracks besides armor; the drive and sail only on ships that jump. */
const INTEGRITY_FIELDS = [
  { key: 'structuralIntegrity', label: 'Structural Integrity' },
  { key: 'kfDrive', label: 'K-F Drive', jump: true },
  { key: 'sail', label: 'Jump Sail', jump: true }
];

/** People aboard and the means to leave. */
const COMPLEMENT_FIELDS = [
  { key: 'crew', label: 'Crew (all)' }, { key: 'officers', label: 'Officers' }, { key: 'gunners', label: 'Gunners' },
  { key: 'passengers', label: 'Passengers' }, { key: 'marines', label: 'Marines' }, { key: 'battleArmor', label: 'Battle Armor' },
  { key: 'lifeBoats', label: 'Life Boats' }, { key: 'escapePods', label: 'Escape Pods' }
];

// Movement & Vitals arranged as columns of stacked pairs.
const MOVEMENT_COLUMNS = [
  [{ key: 'safeThrust', label: 'Safe Thrust' }, { key: 'maxThrust', label: 'Max Thrust' }],
  [{ key: 'currentFuel', label: 'Current Fuel' }, { key: 'initialFuel', label: 'Initial Fuel' }],
  [{ key: 'fighters', label: 'Fighters' }, { key: 'tonsBurnDay', label: 'Tons / Burn Day' }],
  [{ key: 'heatSinks', label: 'Heat Sinks' }]
];

const WEAPON_COLUMNS = [
  { key: 'heat', label: 'Heat' },
  { key: 'short', label: 'Short' },
  { key: 'medium', label: 'Medium' },
  { key: 'long', label: 'Long' },
  { key: 'ext', label: 'Ext.' }
];

/** Ship classes and the firing arcs each provides (Total Warfare / StratOps). */
const SHIP_TYPES = [
  { key: 'dropship_spheroid', label: 'DropShip (Spheroid)' },
  { key: 'dropship_aerodyne', label: 'DropShip (Aerodyne)' },
  { key: 'warship', label: 'WarShip' },
  { key: 'jumpship', label: 'JumpShip' },
  { key: 'station', label: 'Space Station' }
];

const SHIP_ARCS = {
  dropship_spheroid: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'leftFront', label: 'Left Front' }, { key: 'rightFront', label: 'Right Front' },
    { key: 'leftRear', label: 'Left Rear' }, { key: 'rightRear', label: 'Right Rear' }
  ],
  dropship_aerodyne: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'lwFront', label: 'Left Wing Front' }, { key: 'rwFront', label: 'Right Wing Front' },
    { key: 'lwRear', label: 'Left Wing Rear' }, { key: 'rwRear', label: 'Right Wing Rear' }
  ],
  warship: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'lwFront', label: 'Left Wing Front' }, { key: 'rwFront', label: 'Right Wing Front' },
    { key: 'lwRear', label: 'Left Wing Rear' }, { key: 'rwRear', label: 'Right Wing Rear' },
    { key: 'leftBroadside', label: 'Left Broadside' }, { key: 'rightBroadside', label: 'Right Broadside' }
  ],
  jumpship: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'leftFront', label: 'Left Front' }, { key: 'rightFront', label: 'Right Front' },
    { key: 'leftRear', label: 'Left Rear' }, { key: 'rightRear', label: 'Right Rear' }
  ]
};

SHIP_ARCS.station = SHIP_ARCS.jumpship;

function shipArcs(shipType) {
  return SHIP_ARCS[shipType] || SHIP_ARCS.dropship_spheroid;
}

const TRACK_TURNS = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'];

/**
 * Critical-hit reference (BattleSpace Dropship Record Sheet). Static game aid.
 */
const CRIT_TABLE = [
  ['Transfer', 'KF Boom', 'Dock. Coll.', 'Radar', 'Lndg. Gear', 'Nav. Sys.'],
  ['FL WP', 'Nose WP', 'FR WP', 'AL WP', 'Aft WP', 'AR WP'],
  ['Computer', 'Computer', 'Bridge', 'Bridge', 'Left Thruster', 'Right Thruster'],
  ['Bay Door', 'Bay Door', 'Bay Door', 'Bay Door', 'Bay Door', 'Life Support'],
  ['Bay 1', 'Bay 1', 'Bay 2', 'Bay 2', 'Bay 3', 'CIC']
];

/**
 * Naval Ship Actor Sheet (ApplicationV2, Foundry v14).
 *
 * Modelled on the BattleSpace Dropship Record Sheet: armor arcs, movement, a
 * per-turn thrust/velocity track, a weapons bay table, bay contents, and a
 * critical-hit reference. The "Crew & Departments" tab defines departments and
 * who of the crew works in them; the company Locations tab reads those.
 *
 * @extends {ActorSheetV2}
 */
export class MechFoundryNavalShipSheet extends LocationSheetMixin(ScrollKeeperMixin(HandlebarsApplicationMixin(ActorSheetV2))) {

  #boundElement = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "naval-ship-sheet"],
    position: { width: 860, height: 780 },
    tag: "form",
    form: { submitOnChange: true, closeOnSubmit: false },
    window: { resizable: true },
    actions: {
      editImage: MechFoundryNavalShipSheet._onEditImage
    }
  };

  /** @override */
  static PARTS = {
    form: {
      template: "systems/mech-foundry/templates/actor/actor-naval_ship-sheet.hbs",
      templates: LOCATION_PARTIALS,
      scrollable: [".sheet-body"]
    }
  };

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const system = this.actor.system;
    const context = {
      editable: this.isEditable,
      owner: this.document.isOwner,
      isGM: game.user.isGM,
      actor: this.actor,
      system,
      movementColumns: MOVEMENT_COLUMNS,
      weaponColumns: WEAPON_COLUMNS,
      trackTurns: TRACK_TURNS.map((key, i) => ({ key, num: i + 1 })),
      critTable: CRIT_TABLE,
      departmentTypes: DEPARTMENT_TYPES
    };

    context.weapons = (system.weapons || []).map(w => ({ ...w }));

    // Ship class + firing arcs. Weapons are grouped into per-arc panels; any
    // weapon whose arc isn't in the current class falls into an "Unassigned" panel.
    const shipType = system.shipType || 'dropship_spheroid';
    const arcs = shipArcs(shipType);
    context.shipTypes = SHIP_TYPES;
    context.shipType = shipType;
    const dropship = shipType.startsWith('dropship'), jumps = ['jumpship', 'warship'].includes(shipType);
    context.arcFields = dropship ? ARC_FIELDS : BIG_SHIP_ARC_FIELDS;
    context.integrityFields = INTEGRITY_FIELDS.filter(f => jumps || !f.jump);
    context.bigShip = !dropship;
    context.complementFields = COMPLEMENT_FIELDS;
    const byArc = new Map(arcs.map(a => [a.key, []]));
    const orphans = [];
    for (const w of context.weapons) {
      if (byArc.has(w.arc)) byArc.get(w.arc).push(w);
      else orphans.push(w);
    }
    context.weaponArcs = arcs.map(a => ({ key: a.key, label: a.label, weapons: byArc.get(a.key) }));
    context.weaponOrphans = orphans;
    context.allArcs = arcs;

    const n = (v) => Math.max(0, Number(v) || 0);
    context.departments = (system.departments || []).map(d => {
      const typeDef = departmentType(d.type), primaryLabel = STAFF_TYPES.find(t => t.key === typeDef.primary)?.label ?? '';
      const slot = (label, assignField, requireField) => ({ label, assignField, requireField, assigned: n(d[assignField]), required: n(d[requireField]), short: n(d[assignField]) < n(d[requireField]) });
      return {
        id: d.id, type: typeDef.key, typeLabel: typeDef.label, primaryLabel, xp: n(d.xp), veterancy: veterancy(d.xp).label,
        slots: [slot(primaryLabel, 'assignedPrimary', 'requiredPrimary'), slot('Officers', 'assignedOfficers', 'requiredOfficers')]
      };
    });
    context.deptTotals = Object.fromEntries(['assignedPrimary', 'requiredPrimary', 'assignedOfficers', 'requiredOfficers']
      .map(k => [k, (system.departments || []).reduce((t, d) => t + n(d[k]), 0)]));

    // The captain: an NPC (or character) dropped on the sheet.
    const captain = game.actors.get(system.captainId);
    context.captain = captain ? { id: captain.id, name: captain.name, img: captain.img, role: captain.system.role || '' } : null;
    context.captainMissing = !!system.captainId && !captain;

    // Bays + components. Free cubicles are auto-filled by MTOE units based here.
    const clan = isClanShip(system), plan = bayPlan(this.actor), loaded = cargoUsed(this.actor);
    context.bayComponentTypes = BAY_COMPONENT_TYPES.map(t => ({ key: t.key, label: t.label, tons: t.hasTonnage || t.hasMass ? '' : componentTons({ type: t.key }, clan) }));
    context.platoonTypes = PLATOON_TYPES;
    context.cargoKinds = CARGO_KINDS;
    // Armor made for this size of ship.
    context.armorTypes = Object.entries(SHIP_ARMOR).filter(([, a]) => a[dropship ? 'drop' : 'big']).map(([key, a]) => ({ key, label: a.label }));
    context.armorPoints = shipArmorPoints(system);
    context.bayPlan = {
      ...plan, tonnage: Number(system.tonnage) || 0, loaded, free: Math.round(Math.max(0, plan.cargo - loaded) * 10) / 10, overloaded: loaded > plan.cargo,
      typed: plan.source === 'estimate' ? '' : plan.space, estimated: plan.source === 'estimate',
      otherTons: Number(system.otherTons) || '', quarters: system.quarters ?? '', quartersHint: plan.masses.find(m => m.label === 'Quarters')?.tons ?? 0
    };

    // Build a map of compId → MTOE-derived occupant for empty cubicles.
    const cubs = shipCubiclesByVehicle(this.actor);
    const mtoe = mtoeVehiclesAtShip(this.actor.id);
    const mtoeByComp = {};
    for (const vt of Object.keys(cubs)) {
      const queue = [...(mtoe[vt] || [])];
      for (const cub of cubs[vt]) {
        if (cub.manualUnitId) continue; // manual assignment keeps the slot
        const occ = queue.shift();
        if (occ) mtoeByComp[cub.compId] = occ;
      }
    }

    context.bays = bayList(this.actor).map(bay => ({
      id: bay.id,
      name: bay.name || 'Bay',
      tons: tidy((bay.components || []).reduce((t, c) => t + (c.type === 'cargo' ? Number(c.tonnage) / cargoUse(c) || plan.rest : componentTons(c, clan)), 0)),
      components: (bay.components || []).map(c => {
        const def = bayComponentDef(c.type) || {};
        const comp = {
          id: c.id,
          type: c.type,
          label: def.label || c.type,
          assignable: !!def.unitType,
          hasSquadSize: !!def.hasSquadSize,
          hasTonnage: !!def.hasTonnage, tons: componentTons(c, clan)
        };
        if (def.hasPlatoon) comp.platoon = c.platoon || PLATOON_TYPES[0].key;
        if (def.unitType) {
          const assigned = c.unitId ? game.actors.get(c.unitId) : null;
          comp.unitId = c.unitId || '';
          const visible = (a) => a.testUserPermission(game.user, "LIMITED");
          comp.assignedExists = !!assigned && visible(assigned);
          // Don't list units this user can't see (e.g. the GM's hidden enemies).
          comp.options = game.actors
            .filter(a => a.type === def.unitType && (visible(a) || a.id === c.unitId))
            .map(a => ({ id: a.id, name: visible(a) ? a.name : 'Unknown unit', selected: a.id === c.unitId }));
          // MTOE occupant only when no manual unit is set.
          const occ = !assigned ? mtoeByComp[c.id] : null;
          if (occ) {
            comp.mtoe = { actorId: occ.actorId, name: occ.name, unitName: occ.unitName, status: occ.status };
          }
        }
        if (def.hasSquadSize) comp.squadSize = baSquad(c, clan);
        if (def.hasTonnage) Object.assign(comp, { tonnage: Number(c.tonnage) || '', rest: tidy(plan.rest * cargoUse(c)), cargoKind: c.cargoKind || 'standard', tons: tidy(Number(c.tonnage) / cargoUse(c) || plan.rest) });
        if (def.hasMass) Object.assign(comp, { hasMass: true, mass: Number(c.mass) || '' });
        return comp;
      })
    }));
    this._prepareLocation(context);

    context.enrichedBiography = await foundry.applications.ux.TextEditor.implementation.enrichHTML(
      system.biography ?? "",
      { secrets: this.document.isOwner, relativeTo: this.actor }
    );

    return context;
  }

  /* -------------------------------------------- */

  static async _onEditImage(event, target) {
    const attr = target.dataset.edit || "img";
    const current = foundry.utils.getProperty(this.document, attr);
    const fp = new foundry.applications.apps.FilePicker.implementation({
      type: "image", current,
      callback: (path) => this.document.update({ [attr]: path })
    });
    return fp.browse();
  }

  /* -------------------------------------------- */

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    if (this.#boundElement !== this.element) {
      this._activateListeners($(this.element));
      this.#boundElement = this.element;
    }
    applyTabs(this);
  }

  /** @override — An NPC or character dropped anywhere on the sheet becomes the ship's captain. */
  async _onDropActor(event, actor) {
    if (!this.isEditable) return null;
    if (!['npc', 'character'].includes(actor.type)) {
      ui.notifications.warn(`${actor.name} can't captain a ship: drop an NPC or character here.`);
      return null;
    }
    if (actor.pack) {
      ui.notifications.warn(`Import ${actor.name} from its compendium into the world first, then drop it here.`);
      return null;
    }
    await this.actor.update({ 'system.captainId': actor.id });
    return actor;
  }

  async _onCaptainRemove(event) {
    event.preventDefault();
    const name = game.actors.get(this.actor.system.captainId)?.name ?? 'the captain';
    if (await confirmRemove(`${name} as captain of ${this.actor.name}`, 'Their own sheet is not changed.')) await this.actor.update({ 'system.captainId': '' });
  }

  _activateListeners(html) {
    html.on('click', '.captain-open', (ev) => { ev.preventDefault(); game.actors.get(this.actor.system.captainId)?.sheet.render(true); }); // viewers too
    html.on('click', '.component-open', this._onComponentOpen.bind(this)); // viewers too
    this._activateLocationListeners(html);
    if (!this.isEditable) return;
    html.on('click', '.add-weapon', this._onAddWeapon.bind(this));
    html.on('click', '.remove-weapon', this._onRemoveWeapon.bind(this));
    html.on('click', '.duplicate-weapon', this._onDuplicateWeapon.bind(this));
    html.on('change', '.weapon-field', this._onWeaponFieldChange.bind(this));
    html.on('change', '.weapon-arc', this._onWeaponArcChange.bind(this));
    // Weapon drag between arc panels.
    html.on('dragstart', '.ship-weapon-row', this._onWeaponDragStart.bind(this));
    html.on('dragover', '.arc-panel', (ev) => { ev.preventDefault(); ev.currentTarget.classList.add('drag-over'); });
    html.on('dragleave', '.arc-panel', (ev) => ev.currentTarget.classList.remove('drag-over'));
    html.on('drop', '.arc-panel', this._onWeaponDrop.bind(this));
    // Bays quick-add.
    html.on('click', '.captain-remove', this._onCaptainRemove.bind(this));
    html.on('click', '.quick-add-component', this._onQuickAddComponent.bind(this));
    html.on('click', '.add-ship-dept', this._onAddDept.bind(this));
    html.on('click', '.remove-ship-dept', this._onRemoveDept.bind(this));
    html.on('change', '.ship-dept-type', this._onDeptTypeChange.bind(this));
    html.on('change', '.ship-dept-req', this._onDeptReqChange.bind(this));
    html.on('change', '.ship-dept-assign', this._onDeptAssignChange.bind(this));
    // Bays
    html.on('click', '.add-bay', this._onAddBay.bind(this));
    html.on('click', '.remove-bay', this._onRemoveBay.bind(this));
    html.on('change', '.bay-name', this._onBayNameChange.bind(this));
    html.on('change', '.add-component', this._onAddComponent.bind(this));
    html.on('click', '.remove-component', this._onRemoveComponent.bind(this));
    html.on('change', '.component-unit', this._onComponentUnitChange.bind(this));
    html.on('change', '.component-squad', this._onComponentNumChange.bind(this));
    html.on('change', '.component-tonnage', this._onComponentNumChange.bind(this));
    html.on('change', '.component-platoon, .component-cargo-kind', this._onComponentKindChange.bind(this));
    html.on('change', '.component-mass', this._onComponentNumChange.bind(this));
    html.on('change', '.bay-space', this._onBaySpaceChange.bind(this));
    html.on('click', '.bay-space-auto', this._onBaySpaceAuto.bind(this));
  }

  /* -------------------------------------------- */
  /*  Bays                                        */
  /* -------------------------------------------- */

  /**
   * Change one of the ship's stored lists (`weapons` or `departments`)
   * through a mutator (return false to cancel). Changes take turns, so a quick
   * second edit starts from the result of the first instead of undoing it.
   */
  _updateList(field, mutator) {
    return inTurn(this.actor, async () => {
      const list = foundry.utils.deepClone(this.actor.system[field] || []);
      if (mutator(list) === false) return;
      await this.actor.update({ [`system.${field}`]: list });
    });
  }

  /**
   * The same for `bays`, which old ships stored as an object (see bayList). A
   * ship whose space for bays was never settled keeps the space it has now, so
   * that what changes comes off the cargo.
   */
  _updateBays(mutator) {
    return inTurn(this.actor, async () => {
      const bays = foundry.utils.deepClone(bayList(this.actor)), update = {};
      if (bayPlan(this.actor).source === 'holds') {
        update['system.baySpace.tons'] = bayPlan(this.actor).space;
        openLargestHold(bays);
      } else if ((this.actor.system.baySpace?.tons ?? '') === '') update['system.baySpace.auto'] = true;
      if (mutator(bays) === false) return;
      await this.actor.update({ ...update, 'system.bays': bays });
      const { over } = bayPlan(this.actor);
      if (over) ui.notifications.warn(`${this.actor.name}'s bays are ${over} t over the space for them.`);
    });
  }

  /** Enter the ship's space for bays; blank goes back to the estimate. */
  async _onBaySpaceChange(event) {
    const typed = String(event.currentTarget.value).trim(), tons = Math.max(0, Number(typed) || 0);
    await this._setBaySpace(typed === '' ? { tons: null, auto: true } : { tons, auto: false });
  }

  async _onBaySpaceAuto(event) {
    event.preventDefault();
    await this._setBaySpace({ tons: null, auto: true });
  }

  _setBaySpace({ tons, auto }) {
    return inTurn(this.actor, async () => {
      const bays = foundry.utils.deepClone(bayList(this.actor));
      openLargestHold(bays); // some hold has to take up the difference
      await this.actor.update({ 'system.baySpace.tons': tons, 'system.baySpace.auto': auto, 'system.bays': bays });
    });
  }

  async _onAddBay(event) {
    event.preventDefault();
    await this._updateBays(bays => {
      bays.push({ id: foundry.utils.randomID(), name: `Bay ${bays.length + 1}`, components: [] });
    });
  }

  async _onRemoveBay(event) {
    event.preventDefault();
    const bayId = event.currentTarget.dataset.bayId;
    const bay = bayList(this.actor).find(b => b.id === bayId), slots = bay?.components?.length || 0;
    if (!bay || !await confirmRemove(bay.name || 'this bay', slots ? `Its ${slots} slot${slots === 1 ? '' : 's'} go${slots === 1 ? 'es' : ''} with it.` : '')) return;
    await this._updateBays(bays => {
      const i = bays.findIndex(b => b.id === bayId);
      if (i >= 0) bays.splice(i, 1);
    });
  }

  async _onBayNameChange(event) {
    const bayId = event.currentTarget.dataset.bayId;
    const value = event.currentTarget.value;
    await this._updateBays(bays => {
      const bay = bays.find(b => b.id === bayId);
      if (bay) bay.name = value;
    });
  }

  /** Fired when a bay's "add component" dropdown is changed to a real type. */
  async _onAddComponent(event) {
    const bayId = event.currentTarget.dataset.bayId;
    const type = event.currentTarget.value;
    if (!BAY_COMPONENT_TYPES.some(t => t.key === type)) return;
    await this._updateBays(bays => {
      const bay = bays.find(b => b.id === bayId);
      if (!bay) return false;
      if (!Array.isArray(bay.components)) bay.components = [];
      bay.components.push({ id: foundry.utils.randomID(), type, unitId: '', squadSize: 0, tonnage: 0 });
    });
  }

  /** Quick-add a component of a specific type via a per-bay button. */
  async _onQuickAddComponent(event) {
    event.preventDefault();
    const { bayId, type } = event.currentTarget.dataset;
    if (!BAY_COMPONENT_TYPES.some(t => t.key === type)) return;
    await this._updateBays(bays => {
      const bay = bays.find(b => b.id === bayId);
      if (!bay) return false;
      if (!Array.isArray(bay.components)) bay.components = [];
      bay.components.push({ id: foundry.utils.randomID(), type, unitId: '', squadSize: 0, tonnage: 0 });
    });
  }

  async _onRemoveComponent(event) {
    event.preventDefault();
    const { bayId, componentId } = event.currentTarget.dataset;
    const bay = bayList(this.actor).find(b => b.id === bayId), slot = bay?.components?.find(c => c.id === componentId);
    if (!slot || !await confirmRemove(`this ${bayComponentDef(slot.type)?.label ?? 'slot'} from ${bay.name || 'the bay'}`)) return;
    await this._updateBays(bays => {
      const bay = bays.find(b => b.id === bayId);
      if (bay) bay.components = (bay.components || []).filter(c => c.id !== componentId);
    });
  }

  async _onComponentUnitChange(event) {
    const { bayId, componentId } = event.currentTarget.dataset;
    const value = event.currentTarget.value;
    await this._updateBays(bays => {
      const c = bays.find(b => b.id === bayId)?.components?.find(x => x.id === componentId);
      if (c) c.unitId = value;
    });
  }

  /** What kind of platoon a compartment is for, or of cargo hold (`field`: platoon, cargoKind). */
  async _onComponentKindChange(event) {
    const { bayId, componentId, field } = event.currentTarget.dataset, value = event.currentTarget.value;
    await this._updateBays(bays => {
      const c = bays.find(b => b.id === bayId)?.components?.find(x => x.id === componentId);
      if (c && ['platoon', 'cargoKind'].includes(field)) c[field] = value;
    });
  }

  async _onComponentNumChange(event) {
    const { bayId, componentId, field } = event.currentTarget.dataset;
    const value = Math.max(0, parseInt(event.currentTarget.value) || 0);
    await this._updateBays(bays => {
      const c = bays.find(b => b.id === bayId)?.components?.find(x => x.id === componentId);
      if (c) c[field] = value;
    });
  }

  _onComponentOpen(event) {
    event.preventDefault();
    const actorId = event.currentTarget.dataset.actorId;
    const actor = game.actors.get(actorId);
    if (actor) actor.sheet.render(true);
  }

  /* -------------------------------------------- */
  /*  Weapons                                     */
  /* -------------------------------------------- */

  async _onAddWeapon(event) {
    event.preventDefault();
    const arc = event.currentTarget.dataset.arc || '';
    await this._updateList('weapons', weapons => {
      weapons.push({ id: foundry.utils.randomID(), name: '', heat: '', arc, short: '', medium: '', long: '', ext: '', capital: false, ammo: '' });
    });
  }

  async _onRemoveWeapon(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.weaponId;
    const weapon = (this.actor.system.weapons || []).find(w => w.id === id);
    if (!weapon || !await confirmRemove(weapon.name || 'this weapon')) return;
    await this._updateList('weapons', weapons => {
      const i = weapons.findIndex(w => w.id === id);
      if (i < 0) return false;
      weapons.splice(i, 1);
    });
  }

  /** Duplicate a weapon (new id) right after the original, in the same arc. */
  async _onDuplicateWeapon(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.weaponId;
    await this._updateList('weapons', weapons => {
      const i = weapons.findIndex(w => w.id === id);
      if (i < 0) return false;
      const copy = foundry.utils.deepClone(weapons[i]);
      copy.id = foundry.utils.randomID();
      weapons.splice(i + 1, 0, copy);
    });
  }

  async _onWeaponFieldChange(event) {
    const { weaponId, field } = event.currentTarget.dataset;
    const input = event.currentTarget;
    const value = input.type === 'checkbox' ? input.checked : input.value;
    await this._updateList('weapons', weapons => {
      const w = weapons.find(x => x.id === weaponId);
      if (!w) return false;
      w[field] = value;
    });
  }

  /** Move a weapon to another arc via the per-weapon arc dropdown. */
  async _onWeaponArcChange(event) {
    const weaponId = event.currentTarget.dataset.weaponId;
    const arc = event.currentTarget.value;
    await this._updateList('weapons', weapons => {
      const w = weapons.find(x => x.id === weaponId);
      if (!w) return false;
      w.arc = arc;
    });
  }

  _onWeaponDragStart(event) {
    const id = event.currentTarget.dataset.weaponId;
    const dt = event.originalEvent?.dataTransfer || event.dataTransfer;
    dt?.setData('text/plain', JSON.stringify({ mfWeaponId: id }));
    if (dt) dt.effectAllowed = 'move';
  }

  /** Drop a dragged weapon onto an arc panel → set its arc. */
  async _onWeaponDrop(event) {
    event.preventDefault();
    event.currentTarget.classList.remove('drag-over');
    const arc = event.currentTarget.dataset.arc;
    const dt = event.originalEvent?.dataTransfer || event.dataTransfer;
    let data;
    try { data = JSON.parse(dt?.getData('text/plain') || '{}'); } catch { return; }
    if (!data.mfWeaponId || arc === undefined) return;
    await this._updateList('weapons', weapons => {
      const w = weapons.find(x => x.id === data.mfWeaponId);
      if (!w || w.arc === arc) return false;
      w.arc = arc;
    });
  }

  /* -------------------------------------------- */
  /*  Departments                                 */
  /* -------------------------------------------- */

  async _onAddDept(event) {
    event.preventDefault();
    await this._updateList('departments', departments => {
      departments.push({ id: foundry.utils.randomID(), type: 'gunnery', requiredPrimary: 0, requiredOfficers: 0, assignedPrimary: 0, assignedOfficers: 0, xp: 0 });
    });
  }

  async _onRemoveDept(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.deptId;
    const dept = (this.actor.system.departments || []).find(d => d.id === id);
    if (!dept || !await confirmRemove(`the ${departmentType(dept.type).label} department`, 'Its crew become free.')) return;
    await this._updateList('departments', departments => {
      const i = departments.findIndex(d => d.id === id);
      if (i < 0) return false;
      departments.splice(i, 1);
    });
  }

  async _onDeptTypeChange(event) {
    const id = event.currentTarget.dataset.deptId;
    const value = event.currentTarget.value;
    await this._updateList('departments', departments => {
      const d = departments.find(x => x.id === id);
      if (!d) return false;
      if (departmentType(d.type).primary !== departmentType(value).primary) d.assignedPrimary = 0; // another kind of crew
      d.type = value;
    });
  }

  /** Put crew to work in a department: no more than are aboard and not in another. */
  async _onDeptAssignChange(event) {
    const { deptId, field } = event.currentTarget.dataset, typed = Math.max(0, parseInt(event.currentTarget.value) || 0);
    await this._updateList('departments', departments => {
      const d = departments.find(x => x.id === deptId);
      if (!d) return false;
      const key = field === 'assignedOfficers' ? 'officers' : departmentType(d.type).primary, now = Math.max(0, Number(d[field]) || 0);
      const aboard = Math.max(0, Number(this.actor.system.personnel?.[key]) || 0);
      // Never less than now: a department already short of people can still be reduced one by one.
      const max = Math.max(now, aboard - (staffPosted(this.actor)[key] - now));
      if (typed > max) ui.notifications.warn(`Only ${max} ${STAFF_TYPES.find(t => t.key === key).label} aboard are free for this department.`);
      d[field] = Math.min(typed, max);
    });
    this.render(false); // show the stored number when the typed one was capped
  }

  async _onDeptReqChange(event) {
    const { deptId, field } = event.currentTarget.dataset;
    const value = Math.max(0, parseInt(event.currentTarget.value) || 0);
    await this._updateList('departments', departments => {
      const d = departments.find(x => x.id === deptId);
      if (!d) return false;
      d[field] = value;
    });
  }
}
