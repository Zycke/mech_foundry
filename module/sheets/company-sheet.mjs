import { whereabouts } from '../helpers/star-traffic.mjs';
import { openShipOnMap } from '../apps/star-map.mjs';
import { askRepairAll, unitsUnder } from "../helpers/repair-all.mjs";
import { kitchensOf } from '../helpers/support-gear.mjs';
import { ScrollKeeperMixin } from "./scroll-keeper.mjs";
import { DiceMechanics } from '../helpers/dice-mechanics.mjs';
import { SHIP_SUPPLY_FIELDS, GROUND_SUPPLY_GROUPS, spaceLacking, unitDamageStatus } from '../helpers/cargo.mjs';
import {
  BLOCK_TYPES, LOCATION_ACTOR_TYPES, PERSONNEL_TYPES, STAFF_TYPES, TROOP_TYPES, blockTree, blockType, boxAnchor, boxBase, companyLocations,
  departmentType, isLocation, lackingText, living, payroll, personnelAt, reserves, staffPosted, troopsIn, unitTypeLabel
} from '../helpers/locations.mjs';
import { matchCompanyUnit, openCamoPicker } from '../apps/camo-picker.mjs';
import { boxActors, camoDue, paintable } from '../helpers/camo-paint.mjs';
import { boxCamo } from '../helpers/unit-camo.mjs';
import { MEDICAL, addPeople, awaitingMemorial, crewState, crewVehicle, dischargePeople, moveVehicle, pairUp, toMemorial, updateRoster } from '../helpers/roster.mjs';
import { changeCBills, deleteLedgerEntry, inTurn } from '../helpers/shared-writes.mjs';
import { confirmAction, confirmRemove } from '../helpers/confirm.mjs';
import { openTransfer } from '../apps/transfer.mjs';
import { dropIntoStores, takeFromStores } from '../apps/stores-drop.mjs';
import { roomAt } from '../helpers/stores.mjs';
import { askForm } from '../helpers/form-dialog.mjs';
import { DAY, clockNow, whenText } from '../helpers/tw-clock.mjs';
import { payDays } from '../helpers/tw-dates.mjs';
import { ALLEGIANCE, LOYALTY, MORALE, QUALITIES, fatigueOf, qualityOf, settle, spiritMods, spiritOf } from '../helpers/spirit.mjs';
import { debrief } from '../apps/debrief.mjs';
import { deployUnit } from '../apps/deploy.mjs';
import { lacking, mayMuster, musterUnit } from '../apps/muster.mjs';
import { coverOf, isTroops, strengthText, troopActors } from '../helpers/ranks.mjs';
import { supplyContext } from './location-sheet.mjs';
import { applyTabs, openTab } from './tabs.mjs';
import { UNIT_STATUSES, readiness, findNode, mtoeChart, crewRating, crewsOf, shipCrew, spaceProblem, unitXP, veterancy } from '../helpers/mtoe.mjs';
import { revealSelected, watchChart } from './mtoe-chart.mjs';
import { candidates, commands, commandersOf } from '../helpers/command.mjs';
import { groundBattle, groundUnits, joinCompany } from '../helpers/ground-battle.mjs';
import { openGround } from '../apps/ground-battle.mjs';

/** Equipment item types a company can own, in the Assets tab's groups. */
const ASSET_TYPES = ['weapon', 'armor', 'ammo', 'electronics', 'healthcare', 'prosthetics', 'drugpoison', 'fuel', 'supplies', 'vehicle'];

/** "Crew 12 / 20" of a ship, or who is aboard when it has no departments. */
const crewText = (c) => c.required ? `${c.assigned} / ${c.required}` : `${c.aboard} aboard`;

/** The jobs on the memorial that count as each type of troops. */
const JOBS = { infantry: ['Infantry', 'Battle Armor Trooper'], mechPilots: ['MechWarrior', 'ProtoMech Pilot'], aeroPilots: ['Aerospace Pilot'], vehicleCrew: ['Vehicle Crew'] };
const VEHICLE_STATUSES = ['Undamaged', 'Damaged', 'Destroyed'];
const MEDICAL_STATUSES = [
  { key: 'active', label: 'Healthy' },
  { key: 'wounded', label: 'Wounded' },
  { key: 'kia', label: 'KIA' }
];

const esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/** The character piloting a vehicle whom nobody of the company's own crews: { name, status }, or null. */
const linkedPilot = (actorId) => { const c = crewState(game.actors.get(actorId)); return c?.linked ? { name: c.name, status: c.status, id: `sheet:${actorId}`, kia: c.status === 'KIA' } : null; };

/**
 * Company Actor Sheet.
 * Tabs: Locations, Logistics, Personnel, Status, MTOE, Assets, Finances.
 *
 * Supplies and people are stored on the location actors and edited on their
 * sheets; this sheet shows them, moves them between locations, and staffs the
 * people into ship departments and MTOE unit boxes (see helpers/locations.mjs).
 * Departments and unit boxes carry XP-driven
 * veterancy and can roll. Foundry v14 ApplicationV2 sheet.
 * @extends {ActorSheetV2}
 */
export class MechFoundryCompanySheet extends ScrollKeeperMixin(HandlebarsApplicationMixin(ActorSheetV2)) {

  #dragDrop;
  #drops = new WeakSet();
  #boundElement = null;
  /** Ids of location cards currently expanded (collapsed by default). */
  #locExpanded = new Set();
  /** Ids of logistics rows currently expanded (collapsed by default). */
  #logiExpanded = new Set();
  /** MTOE: units whose sub-units are hidden, and the unit whose details are open. */
  #mtoeCollapsed = new Set();
  #mtoeSelected = null;
  #chartObserver = null;
  #revealUnit = false;
  /** The GM is editing names and medical conditions in the open unit. */
  #gmEdit = false;

  constructor(options = {}) {
    super(options);
    this.#dragDrop = this.#createDragDropHandlers();
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "company-sheet"],
    position: { width: 1000, height: 820 },
    tag: "form",
    form: { submitOnChange: true, closeOnSubmit: false },
    window: { resizable: true },
    actions: {
      editImage: MechFoundryCompanySheet._onEditImage
    },
    dragDrop: [{ dragSelector: ".asset-row", dropSelector: null }]
  };

  /** @override */
  static PARTS = {
    form: {
      template: "systems/mech-foundry/templates/actor/actor-company-sheet.hbs",
      templates: ["mtoe-node", "mtoe-panel", "mtoe-vehicle", "mtoe-condition"].map(n => `systems/mech-foundry/templates/actor/parts/${n}.hbs`),
      scrollable: [".sheet-body"]
    }
  };

  /* -------------------------------------------- */
  /*  Derivation helpers                           */
  /* -------------------------------------------- */

  /** Staffing level → roll modifier + whether the unit can act at all. */
  static staffing(assigned, required) {
    if (required <= 0) return { pct: 100, mod: 0, canRoll: true };
    const pct = Math.round((assigned / required) * 100);
    let mod = 0;
    let canRoll = true;
    if (pct < 50) canRoll = false;
    else if (pct < 65) mod = -2;
    else if (pct < 80) mod = -1;
    return { pct, mod, canRoll };
  }

  static _int(value) {
    return Math.max(0, parseInt(value) || 0);
  }

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const system = this.actor.system;
    const context = {
      editable: this.isEditable,
      isGM: game.user.isGM,
      actor: this.actor,
      system,
      medicalConditions: MEDICAL,
      vehicleStatuses: VEHICLE_STATUSES,
      medicalStatuses: MEDICAL_STATUSES
    };

    this._prepareAssets(context);
    this._preparePersonnel(context);
    this._prepareSpirit(context);
    this._prepareMedical(context);
    this._prepareMemorial(context);
    this._prepareLocations(context);
    this._prepareLogistics(context);
    this._prepareMTOE(context);

    context.locationCount = context.locations.length;
    context.unitBoxCount = (this.actor.system.mtoe || []).length;

    context.financialLedger = (system.financialLedger || []).map(entry => ({
      ...entry,
      formattedDate: new Date(entry.date).toLocaleDateString(game.i18n.lang || 'en', {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit'
      })
    }));

    context.enrichedBiography = await foundry.applications.ux.TextEditor.implementation.enrichHTML(
      system.biography || "",
      { relativeTo: this.actor }
    );

    return context;
  }

  /* -------------------------------------------- */

  /**
   * The Personnel tab: a line per place, a column per type. Staff are where
   * they are stored; troops are in units, which are at their base; everyone
   * else is in the reserves.
   */
  _prepareSpirit(context) {
    const s = spiritOf(this.actor), m = spiritMods(this.actor), f = fatigueOf(s.fatigue), sign = (v) => v > 0 ? `+${v}` : v < 0 ? `−${-v}` : 'no change', q = qualityOf(this.actor), opts = (o, on) => Object.entries(o).map(([value, [label]]) => ({ value, label, selected: value === on }));
    context.quality = {
      ...q, tone: ['green', 'regular', 'veteran', 'elite'][q.index], shown: q.average.toFixed(1),
      title: q.count ? `The average Gunnery and Piloting of its ${q.count} unit${q.count === 1 ? '' : 's'} is ${q.average.toFixed(1)} (lower is better): ${q.grades.map((n, i) => n ? `${n} ${QUALITIES[i]}` : '').filter(Boolean).reverse().join(', ')}` : 'No units on the MTOE yet'
    };
    const k = kitchensOf(this.actor), fed = s.kitchen || k.enough;
    context.spirit = {
      kitchens: k.n || s.kitchen ? { fed, text: k.n ? `${k.n} for ${k.feeds}, ${k.troops} troops` : 'as set below', from: k.from.join(', ') } : null,
      ...s, gm: game.user.isGM && this.isEditable, scale: MORALE.slice(1).map((r, i) => ({ value: i + 1, label: r.label, on: i + 1 === s.morale, tone: i < 3 ? 'good' : i === 3 ? 'ok' : 'bad' })), moraleText: MORALE[s.morale].label, fatigueText: f.label, dots: Array.from({ length: 17 }, (_x, i) => ({ on: i < s.fatigue, tone: i < 4 ? 'ok' : i < 8 ? 'warn' : 'bad' })),
      combat: sign(m.combat), work: sign(m.work), combatTone: m.combat > 0 ? 'good' : m.combat < 0 ? 'bad' : '', workTone: m.work > 0 ? 'good' : m.work < 0 ? 'bad' : '', quality: q.label, allegiances: opts(ALLEGIANCE, s.allegiance), loyalties: opts(LOYALTY, s.loyalty),
      leaving: s.leaving.map(l => ({ id: l.id, name: l.name, text: `${l.why === 'mutiny' ? 'has mutinied' : 'wants to desert'}${l.gear ? ', with their equipment' : ''}` })), history: s.log.slice(0, 6).map(l => ({ when: whenText(l.t, { time: false }), text: l.text })), fought: s.fought === null ? '' : whenText(s.fought, { time: false }), next: s.next === null ? '' : whenText(s.next, { time: false })
    };
  }

  _preparePersonnel(context) {
    const company = this.actor, spare = reserves(company), inUnits = troopsIn(company), places = companyLocations(company);
    const lines = places.map(actor => {
      const troops = troopsIn(company, box => boxBase(box) === actor.id), posted = staffPosted(actor);
      const cells = PERSONNEL_TYPES.map(t => {
        const staff = STAFF_TYPES.includes(t), value = staff ? Math.max(0, Number(actor.system.personnel?.[t.key]) || 0) : troops[t.key];
        return { key: t.key, value, title: `${t.label}: ${value}${staff ? ` here, ${posted[t.key]} in departments` : ' in the units based here'}`, short: staff && posted[t.key] > value };
      });
      return { actorId: actor.id, name: actor.name, canTransfer: this.isEditable && actor.isOwner, cells, total: cells.reduce((s, c) => s + c.value, 0) };
    });
    const ids = new Set(places.map(a => a.id)), adrift = troopsIn(company, box => !ids.has(boxBase(box)));
    if (Object.values(adrift).some(Boolean)) {
      const cells = PERSONNEL_TYPES.map(t => ({ key: t.key, value: adrift[t.key] || 0, title: `${t.label} in units without a location` }));
      lines.push({ name: 'Units without a location', cells, total: cells.reduce((s, c) => s + c.value, 0) });
    }
    const columns = PERSONNEL_TYPES.map((t, i) => {
      const assigned = STAFF_TYPES.includes(t) ? lines.reduce((s, l) => s + l.cells[i].value, 0) : inUnits[t.key];
      return { key: t.key, label: t.short ?? t.label, title: t.label, salary: t.salary, assigned, reserve: spare[t.key], total: assigned + spare[t.key] };
    });
    const sum = (key) => columns.reduce((s, c) => s + c[key], 0);
    context.personnel = {
      groups: [{ label: 'Staff: at a location', span: STAFF_TYPES.length }, { label: 'Troops: in units', span: TROOP_TYPES.length }],
      columns, lines, total: sum('total'), assigned: sum('assigned'), reserve: sum('reserve'), salaries: columns.reduce((s, c) => s + c.total * c.salary, 0)
    };
    context.totalPersonnel = context.personnel.total;
    context.monthlyExpenses = context.personnel.salaries;
    const pay = company.flags?.['mech-foundry']?.payday ?? {}, next = payDays({ flags: { 'mech-foundry': { payday: { ...pay, on: true } } } }, clockNow(), clockNow() + 62 * DAY)[0];
    context.payday = { on: !!pay.on, day: Number(pay.day) || 1, next: next === undefined ? '' : whenText(next, { time: false }) };
  }

  /** The memorial: the killed who were moved there, the last first, and those still on the MTOE. */
  _prepareMemorial(context) {
    const when = (d) => { const t = new Date(d); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString(game.i18n.lang || 'en', { year: 'numeric', month: 'short', day: 'numeric' }); };
    context.memorial = { rows: (this.actor.system.memorial || []).map(p => ({ ...p, when: when(p.date), served: [p.unit, p.vehicle].filter(Boolean).join(' · ') })).reverse(), waiting: awaitingMemorial(this.actor) };
  }

  _prepareMedical(context) {
    const medical = this.actor.system.medical || {};
    const totals = { active: 0, wounded: 0, kia: 0 };
    const people = (this.actor.system.mtoe || []).flatMap(b => (b.personnel || []).map(p => ({ troop: blockType(b).troop, status: p.status })));
    const spare = reserves(this.actor);
    const rows = PERSONNEL_TYPES.map(t => {
      // Troops have names and conditions of their own; staff are entered as numbers.
      const derived = TROOP_TYPES.includes(t), entry = medical[t.key] || {};
      const own = people.filter(p => p.troop === t.key), having = (status) => own.filter(p => (p.status || 'Healthy') === status).length;
      const counted = { active: having('Healthy') + spare[t.key], wounded: having('Wounded'), kia: having('KIA') + (this.actor.system.memorial || []).filter(p => JOBS[t.key]?.includes(p.job)).length };
      const cells = MEDICAL_STATUSES.map(s => {
        const v = derived ? counted[s.key] : Number(entry[s.key]) || 0;
        totals[s.key] += v;
        return { key: s.key, value: v };
      });
      return { key: t.key, label: t.label, derived, cells };
    });
    context.medicalRows = rows;
    context.medicalTotals = MEDICAL_STATUSES.map(s => ({ key: s.key, label: s.label, value: totals[s.key] }));
  }

  _prepareLocations(context) {
    const stored = this.actor.system.locations || [];
    const locations = [];

    for (const loc of stored) {
      const actor = game.actors.get(loc.actorId);
      // Departments, who works in them and their XP are on the location's own sheet.
      const shipDepts = actor?.system?.departments || [];
      const departments = shipDepts.map(sd => {
        const typeDef = departmentType(sd.type);
        const primary = typeDef.primary;
        const primaryLabel = STAFF_TYPES.find(c => c.key === primary)?.label || primary;
        const crew = [
          {
            slot: 'primary', key: primary, label: primaryLabel,
            required: Number(sd.requiredPrimary) || 0,
            assigned: Number(sd.assignedPrimary) || 0
          },
          {
            slot: 'officers', key: 'officers', label: 'Officers',
            required: Number(sd.requiredOfficers) || 0,
            assigned: Number(sd.assignedOfficers) || 0
          }
        ];
        const reqTotal = crew.reduce((s, c) => s + c.required, 0);
        const assignedTotal = crew.reduce((s, c) => s + c.assigned, 0);
        const vet = veterancy(sd.xp);
        const staff = MechFoundryCompanySheet.staffing(assignedTotal, reqTotal);
        const staffNote = !staff.canRoll ? "can't roll" : staff.mod < 0 ? `${staff.mod} to rolls` : '';
        return {
          id: sd.id,
          type: typeDef.key,
          typeLabel: typeDef.label,
          crew, reqTotal, assignedTotal,
          understaffed: assignedTotal < reqTotal,
          xp: vet.xp, veterancy: vet.label, vetMod: vet.mod, xpPct: vet.pct, xpInto: vet.into,
          staffPct: staff.pct, canRoll: staff.canRoll,
          staffNote
        };
      });
      const hasDeptSupport = Array.isArray(actor?.system?.departments);

      // Armor summary from the ship's arcs: current armor / total max armor.
      const arcs = actor?.system?.armor || {};
      let armorValue = 0, armorMax = 0;
      for (const arc of Object.values(arcs)) {
        armorMax += Number(arc?.max) || 0;
        armorValue += Number(arc?.value) || 0;
      }

      const here = personnelAt(actor), posted = staffPosted(actor);
      locations.push({
        where: whereabouts(actor),
        id: loc.id,
        actorId: loc.actorId,
        exists: !!actor,
        name: actor ? actor.name : (loc.name || 'Missing Location'),
        img: actor ? actor.img : 'icons/svg/hazard.svg',
        typeLabel: actor ? (LOCATION_ACTOR_TYPES[actor.type] || 'Location') : 'Missing',
        status: loc.status || '',
        departments,
        aboard: actor ? PERSONNEL_TYPES.map(t => ({
          label: t.label, here: here[t.key], isStaff: t.key in posted && !!actor.system.departments, free: here[t.key] - (posted[t.key] ?? 0), short: posted[t.key] > here[t.key]
        })).filter(a => a.here || a.short) : [],
        peopleTotal: Object.values(here).reduce((t, n) => t + n, 0),
        deptSupported: hasDeptSupport, crew: crewRating(actor),
        expanded: this.#locExpanded.has(loc.id),
        armorValue, armorMax,
        crewAssignedTotal: departments.reduce((s, d) => s + d.assignedTotal, 0),
        crewRequiredTotal: departments.reduce((s, d) => s + d.reqTotal, 0)
      });
    }
    context.locations = locations;
  }

  /**
   * Derive the ammo types required by the MTOE units based at a location, from
   * their vehicles' weapons and any infantry loadout, listing which units use each.
   */
  _ammoNeedsForLocation(shipId) {
    const needs = new Map(); // ammoType -> { units:Set, weapons:number, rounds:number }
    const add = (w, unitName) => {
      const ammoType = w?.ammoType;
      if (!ammoType) return;
      if (!needs.has(ammoType)) needs.set(ammoType, { units: new Set(), weapons: 0, rounds: 0 });
      const e = needs.get(ammoType);
      e.units.add(unitName);
      e.weapons += 1;
      e.rounds += Math.max(0, parseInt(w.ammo) || 0);
    };
    for (const box of (this.actor.system.mtoe || [])) {
      if (boxBase(box) !== shipId) continue;
      const unitName = box.name || 'Unit';
      for (const u of (box.units || [])) {
        const a = game.actors.get(u.actorId);
        for (const w of (a?.system?.weapons || [])) add(w, unitName);
      }
      if (blockType(box).loadout) for (const w of (box.loadout?.weapons || [])) add(w, unitName);
    }
    return [...needs.entries()].map(([ammoType, e]) => ({
      ammoType, weaponCount: e.weapons, unitCount: e.units.size,
      rounds: e.rounds, unitsLabel: [...e.units].join(', ')
    }));
  }

  /** Logistics: the supplies stored at each location (edited on its sheet), and their company-wide totals. */
  _prepareLogistics(context) {
    const locations = [];
    for (const loc of (this.actor.system.locations || [])) {
      const actor = game.actors.get(loc.actorId);
      if (!isLocation(actor)) continue;
      const s = supplyContext(actor);
      const stocked = (list) => list.filter(c => c.value > 0);
      locations.push({
        id: loc.id, actorId: actor.id, name: actor.name, img: actor.img,
        typeLabel: LOCATION_ACTOR_TYPES[actor.type],
        expanded: this.#logiExpanded.has(loc.id),
        canEdit: this.isEditable && actor.isOwner,
        supplies: s,
        ship: stocked(s.ship), ground: s.ground.map(g => ({ label: g.label, fields: stocked(g.fields) })).filter(g => g.fields.length),
        shipAmmo: s.shipAmmo, groundAmmo: s.groundAmmo, items: s.items,
        ammoNeeds: this._ammoNeedsForLocation(actor.id)
      });
    }

    const total = (pick) => locations.reduce((t, l) => t + pick(l.supplies), 0);
    context.logiLocations = locations;
    context.logiSummaryShip = SHIP_SUPPLY_FIELDS.map((f, i) => ({ label: f.label, value: total(s => s.ship[i].value) }));
    context.logiSummaryGround = GROUND_SUPPLY_GROUPS.map((g, gi) => ({
      label: g.label, fields: g.fields.map((f, i) => ({ label: f.label, value: total(s => s.ground[gi].fields[i].value) }))
    }));
    const ammo = {};
    for (const a of locations.flatMap(l => [...l.shipAmmo, ...l.groundAmmo])) ammo[a.name || '(unnamed)'] = (ammo[a.name || '(unnamed)'] || 0) + a.value;
    context.logiAmmoSummary = Object.entries(ammo).map(([name, tons]) => ({ name, tons: Math.round(tons * 100) / 100 }));
    const kept = new Map();
    for (const e of locations.flatMap(l => l.items)) kept.set(e.name, (kept.get(e.name) ?? 0) + e.qty);
    context.logiItemSummary = [...kept].map(([name, qty]) => ({ name, qty }));
  }

  /** Build the detail panel data for one block. */
  _blockDetail(box) {
    const def = blockType(box), all = this.actor.system.mtoe || [], troop = TROOP_TYPES.find(t => t.key === def.troop);
    const vehicles = (box.units || []).map(u => {
      const a = game.actors.get(u.actorId);
      return {
        actorId: u.actorId, exists: !!a, name: a ? a.name : 'Missing', status: u.status || 'Undamaged',
        derivedStatus: a ? unitDamageStatus(a) : null,
        crew: a?.type === 'naval_ship' ? crewText(shipCrew(a)) : isLocation(a) ? `${shipCrew(a).aboard} aboard` : ''
      };
    });
    const people = (box.personnel || []).map(p => ({
      id: p.id, name: p.name || 'Unnamed', status: p.status || 'Healthy', kia: p.status === 'KIA', open: p.status === 'KIA' && !!awaitingMemorial(this.actor).find(x => x.id === p.id)?.open, character: !!crewState(game.actors.get(p.vehicleId))?.linked, vehicle: (def.paired && vehicles.find(v => v.actorId === p.vehicleId)) || null
    }));
    // The people with what they crew, then the vehicles nobody crews.
    const crewed = new Set(people.map(p => p.vehicle?.actorId));
    const roster = def.paired ? [...people.map(person => ({ person, vehicle: person.vehicle })), ...vehicles.filter(v => !crewed.has(v.actorId)).map(vehicle => ({ vehicle, pilot: linkedPilot(vehicle.actorId) }))]
      : people.map(person => ({ person }));

    // Supply usage: ammo types from assigned vehicles' + infantry loadout weapons.
    const ammo = new Set();
    for (const u of (box.units || [])) {
      const a = game.actors.get(u.actorId);
      for (const w of (a?.system?.weapons || [])) if (w.ammoType) ammo.add(w.ammoType);
    }
    if (def.loadout) for (const w of (box.loadout?.weapons || [])) if (w.ammoType) ammo.add(w.ammoType);

    const cover = coverOf(all, box), suit = def.loadout && troopActors(box).find(a => a.type === 'battle_armor'), missing = lacking(this.actor, box.id);
    const base = game.actors.get(boxBase(box)), listed = (this.actor.system.locations || []).some(l => l.actorId === box.locationId);
    const spare = troop ? reserves(this.actor)[troop.key] : 0;
    const userName = (id) => game.users?.get?.(id)?.name ?? '', above = commandersOf(this.actor, box.id).filter(id => id !== box.commander).map(userName).filter(Boolean).join(', ');
    return {
      commander: box.commander ?? '', commanderName: userName(box.commander), above, mayAppoint: game.user.isGM && this.isEditable, candidates: candidates(),
      id: box.id, name: box.name || 'Unit', callsign: box.callsign || '', type: def.key, typeLabel: def.label,
      troopLabel: troop?.label ?? '', paired: !!def.paired, command: !!def.command, ships: def.key === 'naval', anchored: !!boxAnchor(box),
      vehicleLabel: def.vehicleLabel, dropLabel: def.key === 'installation' ? 'an installation' : def.vehicleLabel,
      parentId: box.parentId || '', status: box.status || UNIT_STATUSES[0].key, ready: UNIT_STATUSES[readiness(box)].key, byLosses: readiness(box) > Math.max(0, UNIT_STATUSES.findIndex(x => x.key === box.status)),
      people, roster, vehicles: def.paired ? [] : vehicles, allVehicles: vehicles, spare,
      canFight: !!groundBattle() && commands(game.user, this.actor, box.id) && groundUnits(this.actor, box.id).some(x => x.ready.length),
      canRepairAll: game.user.isGM && unitsUnder(this.actor, box.id).length > 0,
      canDeploy: (game.user.isGM || !!game.user.can?.('TOKEN_CREATE')) && blockTree(all, box.id).some(b => (b.units || []).length || (b.personnel || []).length),
      strength: living(box).length, killed: awaitingMemorial(this.actor).filter(p => p.boxId === box.id).length,
      gmEdit: this.#gmEdit && game.user.isGM && this.isEditable, problem: spaceProblem(box),
      departments: def.key === 'naval' && vehicles.length === 1 ? shipCrew(game.actors.get(vehicles[0].actorId)).departments : null,
      // Battle armor's equipment is on its sheet; a platoon's is the same here and there.
      loadout: !def.loadout ? null : suit ? { fixed: suit.name, armorType: '', weapons: (suit.system.weapons || []).map(w => ({ id: w.id, name: w.name, ammoType: w.ammoType })) } : { armorType: box.loadout?.armorType || '', weapons: (box.loadout?.weapons || []).map(w => ({ ...w })) },
      ranks: troopActors(box).map(a => ({ id: a.id, name: a.name, text: strengthText(a) })), partOf: cover && cover !== box ? cover.callsign || cover.name || 'Unit' : '',
      muster: missing.length ? { people: missing.reduce((t, x) => t + x.people, 0), own: missing.length === 1 && missing[0].box === box, some: troopActors(box).length > 0, units: missing.length, may: mayMuster() } : null,
      supplyChips: [...ammo],
      vet: veterancy(unitXP(all, box)), crewed: crewsOf(box).length > 0,
      // Camouflage: the unit's own or taken from above, and how many of its actors don't wear it.
      camo: boxCamo(all, box.id)?.name ?? '', canPaint: boxActors(this.actor, box.id).some(paintable),
      camoDue: camoDue(this.actor, box.id).reduce((n, d) => n + d.actors.length, 0),
      locationId: box.locationId || '',
      // Still based somewhere that is no longer a company location.
      formerLocation: box.locationId && !(base && listed) ? (base?.name ?? 'Missing Location') : ''
    };
  }

  /** What to call a unit where several have the same name. */
  _unitLabel(box) {
    const all = this.actor.system.mtoe || [], twins = all.filter(b => b.name === box.name);
    if (box.callsign) return box.callsign;
    const parent = all.find(b => b.id === box.parentId), name = box.name || 'Unit';
    if (twins.length < 2) return name;
    const siblings = twins.filter(b => (b.parentId || '') === (box.parentId || ''));
    return `${siblings.length > 1 ? `#${siblings.indexOf(box) + 1}` : name}${parent && twins.length > siblings.length ? ` (${this._unitLabel(parent)})` : ''}`;
  }

  _prepareMTOE(context) {
    const all = this.actor.system.mtoe || [];
    const box = all.find(b => b.id === this.#mtoeSelected) ?? null;
    if (!box) this.#mtoeSelected = null;
    const chart = mtoeChart(this.actor, { selected: box?.id, collapsed: this.#mtoeCollapsed });
    context.mtoe = {
      columns: chart.columns, hq: chart.hq && { ...chart.hq, children: [] }, any: all.length > 0,
      units: all.length, people: all.reduce((s, b) => s + living(b).length, 0), vehicles: all.reduce((s, b) => s + (b.units || []).length, 0),
      types: BLOCK_TYPES.map(t => ({ key: t.key, label: t.label })), statuses: UNIT_STATUSES
    };
    if (!box) return;
    const node = findNode(chart, box.id), under = new Set(blockTree(all, box.id));
    context.mtoe.detail = this._blockDetail(box);
    if (node?.stack) context.mtoe.detail.members = node.ids.map(id => ({ id, label: this._unitLabel(all.find(b => b.id === id)), current: id === box.id }));
    context.mtoe.parents = all.filter(b => !under.has(b)).map(b => ({ id: b.id, name: b.callsign ? `${b.name} “${b.callsign}”` : this._unitLabel(b).startsWith('#') ? `${b.name} ${this._unitLabel(b)}` : b.name || 'Unit' }));
    context.mtoe.locations = companyLocations(this.actor).map(a => ({ actorId: a.id, name: a.name }));
  }

  /**
   * Organize equipment items for the Assets tab, stacking identical items
   * (same type + name) into one row with a quantity.
   */
  _prepareAssets(context) {
    const buckets = Object.fromEntries(ASSET_TYPES.map(t => [t, []]));
    for (const item of this.actor.items) {
      if (!buckets.hasOwnProperty(item.type)) continue;
      const arr = buckets[item.type];
      const stack = arr.find(s => s._stackKey === item.name);
      if (stack) {
        stack.qty += 1;
      } else {
        const data = item.toObject(false);
        data.qty = 1;
        data._stackKey = item.name;
        arr.push(data);
      }
    }
    buckets.hasItems = Object.values(buckets).some(arr => arr.length > 0);
    context.companyAssets = buckets;
  }

  /* -------------------------------------------- */
  /*  Image action                                */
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
  /*  Render: tabs, drag/drop, listeners           */
  /* -------------------------------------------- */

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    if (this.#boundElement !== this.element) {
      this._activateSheetListeners($(this.element));
      this.#boundElement = this.element;
    }
    applyTabs(this);
    this.#chartObserver?.disconnect();
    this.#chartObserver = watchChart(this.element);
    // After the old scroll position is back (ScrollKeeperMixin).
    if (this.#revealUnit) requestAnimationFrame(() => revealSelected(this.element));
    this.#revealUnit = false;
    this.#dragDrop.forEach((d) => d.bind(this.element));
  }

  /* -------------------------------------------- */
  /*  Drag and Drop                               */
  /* -------------------------------------------- */

  #createDragDropHandlers() {
    return this.options.dragDrop.map((d) => {
      d.permissions = {
        dragstart: () => this.isEditable,
        drop: () => this.isEditable
      };
      d.callbacks = {
        dragstart: this._onDragStart.bind(this),
        dragover: this._onDragOver.bind(this),
        drop: this._onDrop.bind(this)
      };
      return new foundry.applications.ux.DragDrop.implementation(d);
    });
  }

  _onDragStart(event) {
    const el = event.currentTarget;
    const itemId = el.dataset.itemId || el.closest("[data-item-id]")?.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : null;
    if (!item) return;
    event.dataTransfer.setData("text/plain", JSON.stringify(item.toDragData()));
  }

  _onDragOver(event) {}

  async _onDrop(event) {
    // Foundry's own sheet class hears the drop as well as our handler: act on it once.
    if (this.#drops.has(event)) return;
    this.#drops.add(event);
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    const allowed = Hooks.call("dropActorSheetData", this.actor, this, data);
    if (allowed === false) return;
    switch (data.type) {
      case "Item": return this._onDropItem(event, data);
      case "Actor": return this._onDropActor(event, data);
      case "ActiveEffect": return this._onDropActiveEffect?.(event, data);
      case "Folder": return this._onDropFolder?.(event, data);
    }
  }

  /** @override */
  async _onDropItem(event, data) {
    if (!this.actor.isOwner) return false;
    if (event.target?.closest?.('.tab[data-tab="logistics"]')) { const place = await this._dropPlace(event); return place ? dropIntoStores(place, data) : false; }
    const item = await Item.implementation.fromDropData(data);
    if (!item) return false;
    if (this.actor.uuid === item.parent?.uuid) return false;
    if (!ASSET_TYPES.includes(item.type)) {
      ui.notifications.warn("Only equipment items can be added to the company (Assets tab).");
      return false;
    }
    if (!await takeFromStores(data)) return false;
    const created = await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
    this.render(false);
    return created;
  }

  /** The ship or installation something dropped on the Logistics tab is for: the one it was dropped on, the only one, or the one picked. */
  async _dropPlace(event) {
    const places = companyLocations(this.actor).filter(a => a.isOwner), id = event.target.closest('.logi-card')?.dataset.locId, on = id ? game.actors.get((this.actor.system.locations || []).find(l => l.id === id)?.actorId) : null;
    if (on) { if (!on.isOwner) ui.notifications.warn(`You do not have permission to change ${on.name}.`); return on.isOwner ? on : null; }
    if (!places.length) { ui.notifications.warn("Stores are kept at a location: add a ship or installation on the Locations tab first."); return null; }
    if (places.length === 1) return places[0];
    const esc = foundry.utils.escapeHTML, free = (a) => { const t = roomAt(a); return t === Infinity ? 'no limit' : `${Math.round(t * 100) / 100} t free`; };
    const pick = await askForm({ title: 'Into which stores?', label: 'Stow it', icon: 'fa-solid fa-box', content: `<div class="tw-attack-dialog"><div class="form-group"><label>Location</label><select name="place">${places.map(a => `<option value="${a.id}">${esc(a.name)} (${free(a)})</option>`).join('')}</select></div></div>`, read: (f) => ({ id: f.place.value }) });
    return pick ? game.actors.get(pick.id) ?? null : null;
  }

  /** @override */
  async _onDropActor(event, data) {
    if (!this.isEditable) return false;
    const actor = await Actor.implementation.fromDropData(data);
    if (!actor) return false;
    // The company refers to world actors by id, so a compendium entry can't be linked.
    if (actor.pack) {
      ui.notifications.warn(`Import ${actor.name} from its compendium into the world first, then drop it here.`);
      return false;
    }

    // On the MTOE tab an actor joins a unit; anywhere else a ship, small craft or installation becomes a location.
    if (event.target.closest('.tab[data-tab="mtoe"]')) await this._dropOnChart(event, actor);
    else if (isLocation(actor)) await this._addLocation(actor);
    else ui.notifications.warn(`Drop ${actor.name} on the MTOE tab to put it in a unit. Ships, small craft and installations can be locations.`);
    return false;
  }

  /** Make a ship, small craft or installation a company location. `quiet`: say nothing when it already is one. */
  async _addLocation(actor, { quiet = false } = {}) {
    await this._updateLocations(locations => {
      if (locations.some(l => l.actorId === actor.id)) {
        if (!quiet) ui.notifications.warn(`${actor.name} is already a company location.`);
        return false;
      }
      locations.push({ id: foundry.utils.randomID(), actorId: actor.id, status: '' });
      ui.notifications.info(`${actor.name} added as a company location.`);
    });
  }

  /** An actor dropped on the MTOE: into the unit it was dropped on, or, beside the units, into a new one. */
  async _dropOnChart(event, actor) {
    const def = BLOCK_TYPES.find(t => t.vehicles.includes(actor.type));
    if (!def) { ui.notifications.warn(`${actor.name} can't be part of an MTOE unit.`); return; }
    const all = this.actor.system.mtoe || [];
    const holder = all.find(b => (b.units || []).some(u => u.actorId === actor.id));
    const el = event.target.closest('.mtoe-box[data-box-id], .mtoe-panel[data-box-id]');
    // From one unit into another it moves; a ship or installation is its unit.
    if (holder && (!el || def.anchored)) { ui.notifications.warn(`${actor.name} is already in ${holder.name || 'another unit'}.${def.anchored ? '' : ' Drop it on another unit to move it there.'}`); return; }

    const ids = el?.dataset.boxIds?.split(' ') ?? (el ? [el.dataset.boxId] : []);
    if (ids.length > 1) {
      this.#mtoeSelected = ids.includes(this.#mtoeSelected) ? this.#mtoeSelected : ids[0];
      this.render(false);
      ui.notifications.warn(`That box stands for ${ids.length} units. Pick one in the details below and drop ${actor.name} there.`);
      return;
    }
    if (!el) {
      await this._addBlock({ name: actor.name, type: def.key, units: [{ actorId: actor.id, status: 'Undamaged' }] });
    } else {
      const box = all.find(b => b.id === ids[0]);
      if (!box) return;
      const want = blockType(box);
      if (want.command) {
        ui.notifications.warn(`${box.name || 'That unit'} is a command unit and only holds sub-units. Drop ${actor.name} into one of those, or beside the units for a new one.`);
        return;
      }
      if (want !== def) {
        ui.notifications.warn(`${box.name || 'That unit'} is a unit of type ${want.label} and takes ${want.vehicles.map(unitTypeLabel).join(' or ')} actors. Change its type, or drop ${actor.name} beside the units for a new one.`);
        return;
      }
      if (holder === box) { ui.notifications.info(`${actor.name} is already in ${box.name || 'that unit'}.`); return; }
      if (def.key === 'installation' && boxAnchor(box)) {
        ui.notifications.warn(`${box.name || 'That unit'} already stands for ${boxAnchor(box).name}. Remove that first.`);
        return;
      }
      // A platoon for a unit whose people are in its squads: for all of them?
      let whole = false;
      if (isTroops(actor) && !troopActors(box).length) {
        const under = blockTree(all, box.id).slice(1).filter(b => blockType(b) === want && !coverOf(all, b)).reduce((t, b) => t + living(b).length, 0), own = living(box).length;
        if (under) whole = await confirmAction('Whole unit?', `Does ${actor.name} stand for all ${own + under} people of ${box.name || 'this unit'} and its sub-units? If not, it stands only for the ${own} listed in ${box.name || 'the unit'} itself.`);
      }
      const joined = { ...box, units: [...(box.units || []), { actorId: actor.id, status: 'Undamaged', ...(whole ? { whole } : {}) }] };
      const place = def.anchored ? null : game.actors.get(box.locationId), before = spaceLacking(place, [box]);
      // Only what gets worse counts: who is aboard already needs no more room.
      const tight = spaceLacking(place, [joined]).filter(l => !(before.find(b => b.kind === l.kind)?.need >= l.need));
      if (tight.length) {
        const text = `${actor.name} at ${place.name}: it ${lackingText(tight)}.`;
        if (!isTroops(actor) || !(living(box).length || whole)) { ui.notifications.error(`No space for ${text}`); return; }
        ui.notifications.warn(`No proper space for ${text} Its people are there already, so it joins them.`);
      }
      await updateRoster(this.actor, ({ boxes }) => {
        const b = boxes.find(x => x.id === box.id);
        if (!b || (b.units || []).some(u => u.actorId === actor.id)) return false;
        const from = boxes.find(x => (x.units || []).some(u => u.actorId === actor.id));
        if (from) moveVehicle(boxes, from, b, actor.id);
        else (b.units ??= []).push({ actorId: actor.id, status: 'Undamaged' });
        const mine = b.units.find(u => u.actorId === actor.id);
        if (mine) { if (whole) mine.whole = true; else delete mine.whole; }
        pairUp(b);
      });
      if (holder) ui.notifications.info(`${actor.name} moved from ${holder.name || 'its unit'} to ${box.name || 'the unit'}.`);
    }
    // Its crew and people are read from the location.
    if (def.anchored) await this._addLocation(actor, { quiet: true });
  }

  /* -------------------------------------------- */
  /*  Array update helpers                         */
  /* -------------------------------------------- */

  /** Change the company's locations through a mutator (return false to cancel). Edits take turns. */
  _updateLocations(mutator) {
    return inTurn(this.actor, async () => {
      const list = foundry.utils.deepClone(this.actor.system.locations || []);
      if (mutator(list) === false) return;
      await this.actor.update({ 'system.locations': list });
    });
  }

  _updateLocation(locId, mutator) {
    return this._updateLocations(list => {
      const loc = list.find(l => l.id === locId);
      return loc ? mutator(loc) : false;
    });
  }

  _updateBox(boxId, mutator) {
    return updateRoster(this.actor, roster => {
      const box = roster.boxes.find(b => b.id === boxId);
      return box ? mutator(box, roster) : false;
    });
  }

  /* -------------------------------------------- */
  /*  Listeners                                    */
  /* -------------------------------------------- */

  _activateSheetListeners(html) {
    // Expanding, and opening linked sheets, works for viewers too.
    html.on('click', '.location-toggle', this._onToggleLocation.bind(this));
    html.on('click', '.logi-toggle', this._onToggleLogi.bind(this));
    html.on('click', '.mtoe-toggle', this._onToggleBlock.bind(this));
    html.on('click', '.mtoe-box', this._onSelectBox.bind(this));
    html.on('keydown', '.mtoe-box', (ev) => { if (['Enter', ' '].includes(ev.key) && ev.target === ev.currentTarget) this._onSelectBox(ev); });
    html.on('click', '.mtoe-member', (ev) => { ev.preventDefault(); this._selectUnit(ev.currentTarget.dataset.boxId); });
    html.on('click', '.mtoe-panel-close', (ev) => { ev.preventDefault(); this._selectUnit(null); });
    html.on('click', '.item-edit', this._onItemEdit.bind(this));
    html.on('click', '.mtoe-unit-open, .location-open', this._onUnitOpen.bind(this));
    html.on('click', '.star-map-open', (ev) => { ev.preventDefault(); ev.stopPropagation(); openShipOnMap(game.actors.get(ev.currentTarget.dataset.actorId)); });

    if (!this.isEditable) return;

    // Assets
    html.on('click', '.item-delete', this._onItemDelete.bind(this));

    // Finances
    html.on('click', '.cbills-add', this._onAddFunds.bind(this));
    html.on('click', '.cbills-remove', this._onRemoveFunds.bind(this));
    html.on('click', '.ledger-delete', this._onLedgerDelete.bind(this));
    html.on('click', '.pay-monthly-expenses', this._onPayMonthlyExpenses.bind(this));
    html.on('change', '.payday-field', (ev) => { const { field } = ev.currentTarget.dataset; this.actor.update({ [`flags.mech-foundry.payday.${field}`]: field === 'on' ? ev.currentTarget.checked : Math.min(28, Math.max(1, Math.trunc(Number(ev.currentTarget.value)) || 1)) }); });
    html.on('change', '.spirit-field', (ev) => { const { field } = ev.currentTarget.dataset, el = ev.currentTarget; this.actor.update({ [`flags.mech-foundry.spirit.${field}`]: el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.max(0, Math.trunc(Number(el.value)) || 0) : el.value }); });
    html.on('click', '.spirit-morale', (ev) => { ev.preventDefault(); this.actor.update({ 'flags.mech-foundry.spirit.morale': Number(ev.currentTarget.dataset.value) }); });
    html.on('click', '.spirit-settle', async (ev) => { ev.preventDefault(); const { id, go, name } = ev.currentTarget.dataset; if (go !== '1' || await confirmAction('Let them go?', `${name} will leave the company for good.`)) await settle(this.actor, id, go === '1'); });
    html.on('click', '.spirit-debrief', (ev) => { ev.preventDefault(); debrief(this.actor); });

    // Locations (departments are defined on the ship actor; here we only assign)
    html.on('click', '.location-remove', this._onLocationRemove.bind(this));
    html.on('change', '.location-status', this._onLocationStatusChange.bind(this));
    html.on('click', '.dept-roll', this._onDeptRoll.bind(this));

    // Moving supplies, people and units (they are stored on the location actors)
    html.on('click', '.open-transfer', this._onOpenTransfer.bind(this));

    // MTOE
    html.on('click', '.add-mtoe-unit', this._onAddBlock.bind(this));
    html.on('click', '.add-subunit', this._onAddBlock.bind(this));
    html.on('click', '.remove-mtoe-box', this._onRemoveBox.bind(this));
    html.on('click', '.duplicate-mtoe-box', this._onDuplicateBox.bind(this));
    html.on('click', '.make-actors', (ev) => { ev.preventDefault(); return musterUnit(this.actor, ev.currentTarget.dataset.boxId); });
    html.on('click', '.deploy-mtoe-box', (ev) => { ev.preventDefault(); return deployUnit(this.actor, ev.currentTarget.dataset.boxId); });
    html.on('click', '.fight-mtoe-box', async (ev) => { ev.preventDefault(); if (await joinCompany(this.actor, ev.currentTarget.dataset.boxId)) openGround(); this.render(false); });
    html.on('click', '.repair-all', (ev) => { ev.preventDefault(); const { boxId } = ev.currentTarget.dataset; askRepairAll(unitsUnder(this.actor, boxId), { company: this.actor, box: boxId, title: (this.actor.system.mtoe ?? []).find(b => b.id === boxId)?.name ?? this.actor.name }); });
    html.on('click', '.transfer-mtoe-box', this._onTransferBox.bind(this));
    html.on('click', '.mtoe-camo', (ev) => { ev.preventDefault(); openCamoPicker({ company: this.actor, box: ev.currentTarget.dataset.boxId }); });
    html.on('click', '.mtoe-camo-match', (ev) => { ev.preventDefault(); ev.currentTarget.disabled = true; matchCompanyUnit(this.actor, ev.currentTarget.dataset.boxId); });
    html.on('change', '.mtoe-box-name', this._onBoxNameChange.bind(this));
    html.on('change', '.mtoe-commander', async (ev) => { if (!game.user.isGM) return; const { boxId } = ev.currentTarget.dataset, value = ev.currentTarget.value; await this._updateBox(boxId, box => { box.commander = value; }); });
    html.on('change', '.mtoe-callsign', this._onBoxCallsignChange.bind(this));
    html.on('click', '.mtoe-gm-options', (ev) => { ev.preventDefault(); this.#gmEdit = !this.#gmEdit; this.render(false); });
    html.on('change', '.person-field', this._onPersonFieldChange.bind(this));
    html.on('change', '.mtoe-block-type', this._onBlockTypeChange.bind(this));
    html.on('change', '.mtoe-parent', this._onBlockParentChange.bind(this));
    html.on('change', '.mtoe-box-status', this._onBoxStatusChange.bind(this));
    html.on('change', '.mtoe-location', this._onBoxLocationChange.bind(this));
    html.on('change', '.mtoe-xp', this._onBoxXpChange.bind(this));
    html.on('click', '.mtoe-roll', this._onBoxRoll.bind(this));
    html.on('click', '.add-personnel', this._onAddPersonnel.bind(this));
    html.on('click', '.remove-personnel', this._onRemovePersonnel.bind(this));
    html.on('click', '.to-memorial', this._onToMemorial.bind(this));
    html.on('change', '.memorial-note', this._onMemorialNote.bind(this));
    html.on('click', '.memorial-remove', this._onMemorialRemove.bind(this));
    html.on('change', '.vehicle-status', this._onVehicleStatusChange.bind(this));
    html.on('click', '.mtoe-unit-remove', this._onBoxUnitRemove.bind(this));
    // Infantry loadout
    html.on('change', '.loadout-armor', this._onLoadoutArmorChange.bind(this));
    html.on('click', '.add-loadout-weapon', this._onAddLoadoutWeapon.bind(this));
    html.on('click', '.remove-loadout-weapon', this._onRemoveLoadoutWeapon.bind(this));
    html.on('change', '.loadout-weapon-field', this._onLoadoutWeaponField.bind(this));
  }

  /* -------------------------------------------- */
  /*  Location / department handlers               */
  /* -------------------------------------------- */

  _onToggleLocation(event) {
    event.preventDefault();
    const locId = event.currentTarget.dataset.locId;
    if (this.#locExpanded.has(locId)) this.#locExpanded.delete(locId);
    else this.#locExpanded.add(locId);
    this.render(false);
  }

  async _onLocationRemove(event) {
    event.preventDefault();
    const locId = event.currentTarget.dataset.locId;
    const loc = (this.actor.system.locations || []).find(l => l.id === locId);
    if (!loc) return;
    const name = game.actors.get(loc.actorId)?.name || loc.name || 'this location';
    if (!await confirmAction("Remove Location",
      `Remove ${name} from the company? Units based there are left without a location. Its supplies, crew and departments stay on its own sheet.`)) return;
    this.#locExpanded.delete(locId);
    await inTurn(this.actor, async () => {
      const { locations = [], mtoe = [] } = this.actor.system;
      const update = { 'system.locations': locations.filter(l => l.id !== locId) };
      // Units based there would otherwise keep occupying its cubicles.
      if (mtoe.some(b => b.locationId === loc.actorId)) {
        update['system.mtoe'] = foundry.utils.deepClone(mtoe).map(b => b.locationId === loc.actorId ? { ...b, locationId: '' } : b);
      }
      await this.actor.update(update);
    });
  }

  async _onLocationStatusChange(event) {
    const locId = event.currentTarget.dataset.locId;
    const value = event.currentTarget.value;
    await this._updateLocation(locId, loc => { loc.status = value; });
  }

  async _onDeptRoll(event) {
    event.preventDefault();
    const { locId, deptId } = event.currentTarget.dataset;
    const loc = (this.actor.system.locations || []).find(l => l.id === locId);
    if (!loc) return;
    const sd = (game.actors.get(loc.actorId)?.system?.departments || []).find(d => d.id === deptId);
    if (!sd) return;

    const typeDef = departmentType(sd.type);
    const reqTotal = (Number(sd.requiredPrimary) || 0) + (Number(sd.requiredOfficers) || 0);
    const assignedTotal = (Number(sd.assignedPrimary) || 0) + (Number(sd.assignedOfficers) || 0);
    const vet = veterancy(sd.xp);
    const staff = MechFoundryCompanySheet.staffing(assignedTotal, reqTotal);
    const locName = game.actors.get(loc.actorId)?.name || 'Location';

    if (!staff.canRoll) {
      ui.notifications.warn(`${typeDef.label} is below 50% staffing (${staff.pct}%) and cannot perform tasks.`);
      return;
    }
    await this._departmentRoll(`${locName} — ${typeDef.label}`, vet, staff);
  }

  /* -------------------------------------------- */
  /*  Logistics and personnel                      */
  /* -------------------------------------------- */

  _onToggleLogi(event) {
    event.preventDefault();
    const locId = event.currentTarget.dataset.locId;
    if (this.#logiExpanded.has(locId)) this.#logiExpanded.delete(locId);
    else this.#logiExpanded.add(locId);
    this.render(false);
  }

  /** Move supplies, people or units; a location's own button starts from there. */
  _onOpenTransfer(event) {
    event.preventDefault();
    event.stopPropagation(); // it sits in a header that expands on click
    const { kind, actorId } = event.currentTarget.dataset;
    openTransfer({ company: this.actor, from: game.actors.get(actorId), tab: kind });
  }

  /* -------------------------------------------- */
  /*  MTOE handlers                                */
  /* -------------------------------------------- */

  /** Hide or show the sub-units of a box (of every unit it stands for). */
  _onToggleBlock(event) {
    event.preventDefault();
    event.stopPropagation(); // the box around it opens the details
    const ids = event.currentTarget.closest('.mtoe-box').dataset.boxIds.split(' ');
    const hidden = ids.some(id => this.#mtoeCollapsed.has(id));
    for (const id of ids) { if (hidden) this.#mtoeCollapsed.delete(id); else this.#mtoeCollapsed.add(id); }
    this.render(false);
  }

  /** Open the sheet at a unit of the MTOE. */
  async showUnit(id) {
    openTab(this, 'mtoe');
    this.#mtoeSelected = id;
    this.#revealUnit = true;
    await this.render(true);
  }

  /** Show a unit's details (null: none). */
  _selectUnit(id) {
    if (id !== this.#mtoeSelected) this.#gmEdit = false;
    this.#mtoeSelected = id;
    this.#revealUnit = !!id;
    this.render(false);
  }

  _onSelectBox(event) {
    event.preventDefault();
    const ids = event.currentTarget.dataset.boxIds.split(' ');
    this._selectUnit(ids.includes(this.#mtoeSelected) ? null : ids[0]);
  }

  /**
   * Add a unit and show its details. Without a parent it goes under the
   * headquarters: the one unit at the top, once that has sub-units.
   */
  async _addBlock({ name, parentId, ...data }) {
    const id = foundry.utils.randomID(), actors = (data.units ?? []).map(u => u.actorId);
    const added = await updateRoster(this.actor, ({ boxes }) => {
      if (boxes.some(b => (b.units || []).some(u => actors.includes(u.actorId)))) return false; // it got into a unit meanwhile
      const ids = new Set(boxes.map(b => b.id)), top = boxes.filter(b => !ids.has(b.parentId));
      if (!parentId && top.length === 1 && boxes.length > 1) parentId = top[0].id;
      // Units with the same name become a stack, so give each a new one.
      const base = name ?? 'New Unit';
      let unique = base;
      for (let n = 2; boxes.some(b => b.name === unique); n++) unique = `${base} ${n}`;
      boxes.push({ id, name: unique, callsign: '', type: 'mech', parentId: parentId || '', status: UNIT_STATUSES[0].key, xp: 0, locationId: '', personnel: [], units: [], ...data });
    });
    if (added === false) return;
    if (parentId) this.#mtoeCollapsed.delete(parentId); // reveal it
    this._selectUnit(id);
  }

  /** Add a unit that the user then renames and retypes, optionally under another. */
  async _onAddBlock(event) {
    event.preventDefault();
    await this._addBlock({ parentId: event.currentTarget.dataset.parentId || '' });
  }

  /** Copy a unit with its sub-units. An actor can only be in one unit, so the copies have none. Their people come from the reserves. */
  async _onDuplicateBox(event) {
    event.preventDefault();
    const { boxId } = event.currentTarget.dataset;
    let copyId = null, wanted = 0, found = 0;
    await updateRoster(this.actor, roster => {
      const { boxes } = roster, tree = blockTree(boxes, boxId);
      if (!tree.length) return false;
      const ids = new Map(tree.map(b => [b.id, foundry.utils.randomID()]));
      copyId = ids.get(boxId);
      for (const b of tree) {
        const copy = {
          ...foundry.utils.deepClone(b), id: ids.get(b.id), parentId: ids.get(b.parentId) ?? b.parentId, callsign: '', xp: 0, units: [], personnel: [], commander: '',
          locationId: boxBase(b) && !boxAnchor(b) ? b.locationId : ''
        };
        boxes.push(copy);
        wanted += living(b).length;
        found += addPeople(roster, copy, living(b).length);
      }
    });
    if (found < wanted) ui.notifications.warn(`The copy has ${found} of ${wanted} people: there are no more in the reserves.`);
    if (copyId) this._selectUnit(copyId);
  }

  /** Open the transfer window with a unit and its sub-units picked. */
  _onTransferBox(event) {
    event.preventDefault();
    const all = this.actor.system.mtoe || [], tree = blockTree(all, event.currentTarget.dataset.boxId);
    if (!tree.length) return;
    const from = companyLocations(this.actor).find(l => l.id === boxBase(tree[0])) ?? this.actor;
    openTransfer({ company: this.actor, from, tab: 'units', units: tree.map(b => b.id) });
  }

  async _onBoxCallsignChange(event) {
    const { boxId } = event.currentTarget.dataset, value = event.currentTarget.value.trim();
    await this._updateBox(boxId, box => { box.callsign = value; });
  }

  /** The GM edits a person: `name`, `status` (medical condition) or `vehicleId` (what they crew). */
  async _onPersonFieldChange(event) {
    if (!game.user.isGM) return;
    const { boxId, personId, field } = event.currentTarget.dataset, value = String(event.currentTarget.value).trim();
    await this._updateBox(boxId, box => {
      const person = (box.personnel || []).find(p => p.id === personId);
      if (!person) return false;
      if (field === 'name') { if (!value) return false; person.name = value; }
      else if (field === 'status' && MEDICAL.includes(value)) Object.assign(person, { status: value, hits: value === 'KIA' ? 6 : value === 'Wounded' ? Math.min(5, person.hits || 1) : 0 });
      else if (field === 'vehicleId') {
        const other = value && box.personnel.find(p => p.vehicleId === value);
        if (other) other.vehicleId = person.vehicleId; // they swap
        person.vehicleId = '';
        if (value) crewVehicle(person, value);
      } else return false;
    });
    this.render(false);
  }

  /** Remove a block; its children are promoted to the removed block's parent. */
  async _onRemoveBox(event) {
    event.preventDefault();
    const boxId = event.currentTarget.dataset.boxId;
    const box = (this.actor.system.mtoe || []).find(b => b.id === boxId);
    if (!box || !await confirmAction("Delete Unit",
      `Delete ${box.name || 'this unit'} with its vehicle links and XP? Its people go back to the reserves (the killed to the memorial), and its sub-units move up a level.`)) return;
    await updateRoster(this.actor, roster => {
      const { boxes } = roster, i = boxes.findIndex(b => b.id === boxId);
      if (i < 0) return false;
      dischargePeople(roster, boxes[i]);
      const [{ parentId = '' }] = boxes.splice(i, 1);
      for (const b of boxes) if (b.parentId === boxId) b.parentId = parentId;
    });
  }

  async _onBoxNameChange(event) {
    const boxId = event.currentTarget.dataset.boxId;
    const value = event.currentTarget.value;
    await this._updateBox(boxId, box => { box.name = value; });
  }

  /** Change a block's type; clears its roster/vehicles since the type constraints change. */
  async _onBlockTypeChange(event) {
    const boxId = event.currentTarget.dataset.boxId;
    const value = event.currentTarget.value;
    if (!BLOCK_TYPES.some(t => t.key === value)) return;
    const def = BLOCK_TYPES.find(t => t.key === value);
    const old = (this.actor.system.mtoe || []).find(b => b.id === boxId);
    if (!old) return;
    const hasContent = old.personnel?.length || old.units?.length || old.loadout?.armorType || old.loadout?.weapons?.length;
    if (hasContent && !await confirmAction("Change Unit Type",
      `Changing the type of ${old.name || 'this unit'} takes out its vehicles and loadout, and sends its people back to the reserves. Continue?`)) {
      this.render(false); // revert the select
      return;
    }
    await this._updateBox(boxId, (box, roster) => {
      dischargePeople(roster, box);
      box.type = value;
      box.units = [];
      box.loadout = def.loadout ? { armorType: '', weapons: [] } : undefined;
    });
  }

  /** Reparent a block, guarding against cycles (can't parent to itself or a descendant). */
  async _onBlockParentChange(event) {
    const boxId = event.currentTarget.dataset.boxId;
    const value = event.currentTarget.value; // parent id or ''
    if (value === boxId) { ui.notifications.warn("A unit can't be its own parent."); this.render(false); return; }
    if (value) {
      // Walk up from the proposed parent; if we reach boxId, it's a cycle.
      const all = this.actor.system.mtoe || [];
      const byId = new Map(all.map(b => [b.id, b]));
      let cur = byId.get(value);
      const seen = new Set();
      while (cur && !seen.has(cur.id)) {
        if (cur.id === boxId) { ui.notifications.warn("That would create a loop in the hierarchy."); this.render(false); return; }
        seen.add(cur.id);
        cur = cur.parentId ? byId.get(cur.parentId) : null;
      }
    }
    await this._updateBox(boxId, box => { box.parentId = value; });
  }

  async _onBoxStatusChange(event) {
    const boxId = event.currentTarget.dataset.boxId;
    const value = event.currentTarget.value;
    await this._updateBox(boxId, box => { box.status = value; });
  }

  async _onBoxXpChange(event) {
    const boxId = event.currentTarget.dataset.boxId;
    const value = MechFoundryCompanySheet._int(event.currentTarget.value);
    await this._updateBox(boxId, box => { box.xp = value; });
  }

  /** Base a unit somewhere else, with its sub-units if the user wants, as long as there is space for them. Their people are wherever they are. */
  async _onBoxLocationChange(event) {
    const { boxId } = event.currentTarget.dataset;
    const value = event.currentTarget.value; // location actor id or ''
    const all = this.actor.system.mtoe || [], box = all.find(b => b.id === boxId), place = game.actors.get(value) ?? null;
    if (!box || (value && !place)) return;
    const under = blockTree(all, boxId).slice(1).filter(b => !boxAnchor(b) && (b.locationId || '') !== value);
    let going = [box];
    if (under.length) {
      const where = place ? `at ${place.name}` : 'without a location', n = under.length;
      const choice = await DialogV2.wait({
        window: { title: "Sub-units", icon: "fa-solid fa-sitemap" },
        content: `<p>${esc(box.name || 'This unit')} will be ${esc(where)}. Move ${n === 1 ? 'its sub-unit' : `its ${n} sub-units`} there too?</p>`,
        buttons: [
          { action: "all", label: "Yes, move them too", icon: "fa-solid fa-check", default: true },
          { action: "one", label: "Only this unit", icon: "fa-solid fa-xmark" },
          { action: "cancel", label: "Cancel" }
        ],
        rejectClose: false
      });
      if (choice === "all") going = [box, ...under];
      else if (choice !== "one") { this.render(false); return; } // revert the select
    }
    const lacking = spaceLacking(place, going);
    if (lacking.length) ui.notifications.error(`No space for ${going.length > 1 ? 'these units' : box.name || 'the unit'} at ${place.name}: it ${lackingText(lacking)}.`);
    else {
      const ids = new Set(going.map(b => b.id));
      await updateRoster(this.actor, ({ boxes }) => { for (const b of boxes) if (ids.has(b.id)) b.locationId = value; });
    }
    this.render(false); // revert the select when it wasn't moved
  }

  async _onBoxRoll(event) {
    event.preventDefault();
    const boxId = event.currentTarget.dataset.boxId;
    const box = (this.actor.system.mtoe || []).find(b => b.id === boxId);
    if (!box) return;
    const vet = veterancy(unitXP(this.actor.system.mtoe, box));
    await this._departmentRoll(box.name || 'Unit', vet, { mod: 0, canRoll: true, pct: 100 });
  }

  /** Bring people from the reserves into a unit: as many as entered beside the button. */
  async _onAddPersonnel(event) {
    event.preventDefault();
    const { boxId } = event.currentTarget.dataset;
    const wanted = Math.max(1, MechFoundryCompanySheet._int(event.currentTarget.parentElement?.querySelector('.people-count')?.value));
    let found = 0, label = '';
    await this._updateBox(boxId, (box, roster) => {
      label = TROOP_TYPES.find(t => t.key === blockType(box).troop)?.label ?? 'people';
      found = addPeople(roster, box, wanted);
      return found > 0;
    });
    if (found < wanted) ui.notifications.warn(found ? `Only ${found} ${label} were left in the reserves.` : `There are no ${label} in the reserves. Add them on the Personnel tab first.`);
  }

  async _onRemovePersonnel(event) {
    event.preventDefault();
    const { boxId, personId } = event.currentTarget.dataset;
    const box = (this.actor.system.mtoe || []).find(b => b.id === boxId);
    const person = box?.personnel?.find(p => p.id === personId);
    if (!person || !await confirmRemove(`${person.name || 'this person'} from ${box.name || 'this unit'}`, 'They go back to the reserves.')) return;
    await this._updateBox(boxId, (b, roster) => dischargePeople(roster, b, [personId]));
  }

  /** Move the killed to the memorial: one (`data-person-id`), a unit's (`data-box-id`), or all. */
  async _onToMemorial(event) {
    event.preventDefault();
    const { personId, boxId } = event.currentTarget.dataset, ids = personId ? [personId] : boxId ? awaitingMemorial(this.actor).filter(p => p.boxId === boxId && !p.open).map(p => p.id) : null, open = personId ? 0 : awaitingMemorial(this.actor).filter(p => p.open && (!boxId || p.boxId === boxId)).length;
    const n = await toMemorial(this.actor, ids);
    if (n) ui.notifications.info(n === 1 ? 'Moved to the memorial.' : `${n} people moved to the memorial.`);
    if (open) ui.notifications.warn(`${open === 1 ? 'A vehicle crew member' : `${open} vehicle crew members`} may still be alive: look for the wounded on the Medical tab of their base's workshop first, or move them one at a time.`);
  }

  async _onMemorialNote(event) {
    const { personId } = event.currentTarget.dataset, note = event.currentTarget.value.trim();
    await inTurn(this.actor, () => this.actor.update({ 'system.memorial': (this.actor.system.memorial || []).map(p => p.id === personId ? { ...p, note } : p) }));
  }

  async _onMemorialRemove(event) {
    event.preventDefault();
    const { personId } = event.currentTarget.dataset, p = (this.actor.system.memorial || []).find(x => x.id === personId);
    if (!p || !await confirmRemove(`${p.name} from the memorial`, 'This can\'t be undone.')) return;
    await inTurn(this.actor, () => this.actor.update({ 'system.memorial': (this.actor.system.memorial || []).filter(x => x.id !== personId) }));
  }

  async _onVehicleStatusChange(event) {
    const { boxId, actorId } = event.currentTarget.dataset;
    const value = event.currentTarget.value;
    await this._updateBox(boxId, box => {
      const u = (box.units || []).find(x => x.actorId === actorId);
      if (u) u.status = value;
    });
  }

  _onUnitOpen(event) {
    event.preventDefault();
    const actorId = event.currentTarget.dataset.actorId;
    const actor = game.actors.get(actorId);
    if (actor) actor.sheet.render(true);
    else ui.notifications.warn("That actor no longer exists.");
  }

  async _onBoxUnitRemove(event) {
    event.preventDefault();
    const { boxId, actorId } = event.currentTarget.dataset;
    const box = (this.actor.system.mtoe || []).find(b => b.id === boxId);
    if (!box || !await confirmRemove(`${game.actors.get(actorId)?.name ?? 'this unit'} from ${box.name || 'this unit'}`, 'Its actor is not deleted.')) return;
    await this._updateBox(boxId, box => {
      box.units = (box.units || []).filter(u => u.actorId !== actorId);
    });
  }

  /* -------------------------------------------- */
  /*  Infantry loadout                             */
  /* -------------------------------------------- */

  async _onLoadoutArmorChange(event) {
    const boxId = event.currentTarget.dataset.boxId;
    const value = event.currentTarget.value;
    await this._updateBox(boxId, box => {
      if (!box.loadout) box.loadout = { armorType: '', weapons: [] };
      box.loadout.armorType = value;
    });
  }

  async _onAddLoadoutWeapon(event) {
    event.preventDefault();
    const boxId = event.currentTarget.dataset.boxId;
    await this._updateBox(boxId, box => {
      if (!box.loadout) box.loadout = { armorType: '', weapons: [] };
      if (!Array.isArray(box.loadout.weapons)) box.loadout.weapons = [];
      box.loadout.weapons.push({ id: foundry.utils.randomID(), name: '', ammoType: '' });
    });
  }

  async _onRemoveLoadoutWeapon(event) {
    event.preventDefault();
    const { boxId, weaponId } = event.currentTarget.dataset;
    const weapon = (this.actor.system.mtoe || []).find(b => b.id === boxId)?.loadout?.weapons?.find(w => w.id === weaponId);
    if (!weapon || !await confirmRemove(weapon.name || 'this weapon', 'It comes out of the loadout.')) return;
    await this._updateBox(boxId, box => {
      if (box.loadout?.weapons) box.loadout.weapons = box.loadout.weapons.filter(w => w.id !== weaponId);
    });
  }

  async _onLoadoutWeaponField(event) {
    const { boxId, weaponId, field } = event.currentTarget.dataset;
    const value = event.currentTarget.value;
    await this._updateBox(boxId, box => {
      const w = box.loadout?.weapons?.find(x => x.id === weaponId);
      if (w) w[field] = value;
    });
  }

  /* -------------------------------------------- */
  /*  Rolls                                        */
  /* -------------------------------------------- */

  /**
   * Roll a department / unit task: 2d6 + veterancy mod + staffing mod (+ extra),
   * against a target number chosen in a dialog.
   */
  async _departmentRoll(label, vet, staff) {
    const baseMod = (vet?.mod || 0) + (staff?.mod || 0);
    const content = `
      <div class="form-group">
        <label>${esc(label)}</label>
        <p style="margin:2px 0;opacity:0.8;">Veterancy: ${vet?.label} (${vet?.mod >= 0 ? '+' : ''}${vet?.mod || 0})${staff && staff.mod ? ` · Staffing: ${staff.mod}` : ''}</p>
      </div>
      <div class="form-group">
        <label>Target Number (TN)</label>
        <input type="number" name="tn" value="8" min="1" />
      </div>
      <div class="form-group">
        <label>Additional Modifier</label>
        <input type="number" name="modifier" value="0" />
      </div>`;
    const result = await DialogV2.wait({
      window: { title: `${label} — Task Roll`, icon: "fa-solid fa-dice" },
      content,
      buttons: [
        {
          action: "roll", label: "Roll", icon: "fa-solid fa-dice", default: true,
          callback: (event, button) => ({
            tn: button?.form?.elements?.tn?.value ?? '8',
            modifier: button?.form?.elements?.modifier?.value ?? '0'
          })
        },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ],
      rejectClose: false
    });
    if (!result || result === "cancel") return;
    const tn = parseInt(result.tn) || 8;
    const extra = parseInt(result.modifier) || 0;
    await this._executeRoll(label, baseMod + extra, tn, vet, staff);
  }

  async _executeRoll(label, totalMod, tn, vet, staff) {
    const roll = await new Roll("2d6").evaluate();
    const dice = roll.dice[0].results.map(r => r.result);
    const specialRoll = await DiceMechanics.evaluateSpecialRoll(dice);
    const rollTotal = roll.total + totalMod;
    const result = DiceMechanics.determineSuccess(rollTotal, tn, specialRoll);

    let resultText, cssClass;
    if (specialRoll.isFumble) { resultText = game.i18n.localize("MECHFOUNDRY.Fumble"); cssClass = "fumble"; }
    else if (specialRoll.isMiraculousFeat) { resultText = game.i18n.localize("MECHFOUNDRY.MiraculousFeat"); cssClass = "miraculous"; }
    else if (specialRoll.isStunningSuccess) { resultText = game.i18n.localize("MECHFOUNDRY.StunningSuccess"); cssClass = "stunning"; }
    else { resultText = result.success ? game.i18n.localize("MECHFOUNDRY.Success") : game.i18n.localize("MECHFOUNDRY.Failure"); cssClass = result.success ? "success" : "failure"; }

    const mos = Math.abs(result.mos);
    const modParts = [];
    if (vet) modParts.push(`Veterancy (${vet.label}): ${vet.mod >= 0 ? '+' : ''}${vet.mod}`);
    if (staff && staff.mod) modParts.push(`Staffing (${staff.pct}%): ${staff.mod}`);

    const chatContent = `
      <div class="mech-foundry chat-card skill-roll">
        <h3>${esc(label)}</h3>
        <div class="roll-details">
          <div>Dice: ${dice.join(', ')}</div>
          ${modParts.length ? `<div>Modifiers: ${modParts.join(', ')}</div>` : ''}
          <div>Total: ${result.finalTotal} vs TN ${tn}</div>
        </div>
        <div class="roll-result ${cssClass}">
          <strong>${resultText}</strong>
          ${!specialRoll.isFumble ? `<div>${result.success ? 'MoS' : 'MoF'}: ${mos}</div>` : ''}
        </div>
      </div>`;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: chatContent,
      rolls: [roll]
    });
  }

  /* -------------------------------------------- */
  /*  C-Bills / Fund Management                    */
  /* -------------------------------------------- */

  static _fieldValue(button, name) {
    return button?.form?.elements?.[name]?.value ?? '';
  }

  /** Total monthly salary bill of everyone, wherever they are. */
  _computeMonthlyExpenses() {
    return payroll(this.actor);
  }

  async _onAddFunds(event) {
    event.preventDefault();
    const content = `
      <div class="form-group"><label>Amount (C-Bills)</label>
        <input type="number" name="amount" value="0" min="0" autofocus /></div>
      <div class="form-group"><label>Reason</label>
        <input type="text" name="reason" value="" placeholder="Reason for deposit" /></div>`;
    const result = await DialogV2.wait({
      window: { title: "Add Funds", icon: "fa-solid fa-coins" }, content,
      buttons: [
        { action: "confirm", label: "Confirm", icon: "fa-solid fa-check", default: true,
          callback: (event, button) => ({
            amount: MechFoundryCompanySheet._fieldValue(button, 'amount'),
            reason: MechFoundryCompanySheet._fieldValue(button, 'reason')
          }) },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ], rejectClose: false
    });
    if (!result || result === "cancel") return;
    const amount = Math.abs(parseInt(result.amount) || 0);
    if (amount <= 0) return;
    await changeCBills(this.actor, amount, result.reason);
  }

  async _onRemoveFunds(event) {
    event.preventDefault();
    const currentCBills = this.actor.system.cbills || 0;
    const content = `
      <div class="form-group"><label>Amount (C-Bills) — Current balance: ${currentCBills.toLocaleString()}</label>
        <input type="number" name="amount" value="0" min="0" autofocus /></div>
      <div class="form-group"><label>Reason</label>
        <input type="text" name="reason" value="" placeholder="Reason for withdrawal" /></div>`;
    const result = await DialogV2.wait({
      window: { title: "Remove Funds", icon: "fa-solid fa-coins" }, content,
      buttons: [
        { action: "confirm", label: "Confirm", icon: "fa-solid fa-check", default: true,
          callback: (event, button) => ({
            amount: MechFoundryCompanySheet._fieldValue(button, 'amount'),
            reason: MechFoundryCompanySheet._fieldValue(button, 'reason')
          }) },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ], rejectClose: false
    });
    if (!result || result === "cancel") return;
    const amount = Math.abs(parseInt(result.amount) || 0);
    if (amount <= 0) return;
    await changeCBills(this.actor, -amount, result.reason);
  }

  async _onPayMonthlyExpenses(event) {
    event.preventDefault();
    const totalExpenses = this._computeMonthlyExpenses();
    if (totalExpenses <= 0) { ui.notifications.warn("No personnel to pay. Enter new people in the reserves on the Personnel tab."); return; }
    const confirmed = await DialogV2.confirm({
      window: { title: "Pay Monthly Expenses", icon: "fa-solid fa-coins" },
      content: `<p>Deduct <strong>${totalExpenses.toLocaleString()} C-Bills</strong> for monthly personnel salaries?</p>`,
      rejectClose: false, modal: true
    });
    if (confirmed) await changeCBills(this.actor, -totalExpenses, 'Monthly Salaries');
  }

  async _onLedgerDelete(event) {
    event.preventDefault();
    if (!game.user.isGM) return;
    const id = event.currentTarget.dataset.ledgerId;
    if (!await confirmRemove('this ledger entry', 'The balance is not changed.')) return;
    await deleteLedgerEntry(this.actor, id);
  }

  /* -------------------------------------------- */
  /*  Item handlers (Assets)                       */
  /* -------------------------------------------- */

  _onItemEdit(event) {
    event.preventDefault();
    const item = this.actor.items.get(event.currentTarget.closest("[data-item-id]")?.dataset.itemId);
    if (item) item.sheet.render(true);
  }

  async _onItemDelete(event) {
    event.preventDefault();
    const item = this.actor.items.get(event.currentTarget.closest("[data-item-id]")?.dataset.itemId);
    if (!item) return;
    const qty = this.actor.items.filter(i => i.type === item.type && i.name === item.name).length;
    if (!await confirmAction("Delete Asset", `Delete ${qty > 1 ? `one of ${qty} × ` : ''}${item.name}?`)) return;
    await item.delete();
  }
}
