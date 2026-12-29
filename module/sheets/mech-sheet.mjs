import { MechFoundryUnitSheet } from "./unit-sheet.mjs";
import { actorSkillRating, applyCrewDamage, CREW_DAMAGE, MECH_GUNNERY_SKILLS, MECH_PILOTING_SKILLS } from "../helpers/atow-conversion.mjs";
import { heatResolvedThisTurn, resolveMechHeat, standardMechSlots, SLOT_TYPES } from "../helpers/tw-combat.mjs";
import { pendingPSR } from "../helpers/tw-psr.mjs";
import { mechEffectiveMP } from "../helpers/tw-movement.mjs";
import { manualFall, rollPendingPSR, standUp, wakeRoll } from "../helpers/tw-falls.mjs";

const CRIT_LOCATIONS = [
  ['head', 'Head'], ['ct', 'Center Torso'], ['lt', 'Left Torso'], ['rt', 'Right Torso'],
  ['la', 'Left Arm'], ['ra', 'Right Arm'], ['ll', 'Left Leg'], ['rl', 'Right Leg']
];

/** Armor locations in display order, with rear-armor mapping for torsos. */
const ARMOR_LOCATIONS = [
  { key: 'la', label: 'Left Arm', code: 'LA', col: 'left' },
  { key: 'lt', label: 'Left Torso', code: 'LT', col: 'left', rear: 'ltRear' },
  { key: 'll', label: 'Left Leg', code: 'LL', col: 'left' },
  { key: 'head', label: 'Head', code: 'HD', col: 'center' },
  { key: 'ct', label: 'Center Torso', code: 'CT', col: 'center', rear: 'ctRear' },
  { key: 'ra', label: 'Right Arm', code: 'RA', col: 'right' },
  { key: 'rt', label: 'Right Torso', code: 'RT', col: 'right', rear: 'rtRear' },
  { key: 'rl', label: 'Right Leg', code: 'RL', col: 'right' }
];

/** System-hit trackers: max crit slots per system. */
const SYSTEM_HITS = [
  { key: 'engine', label: 'Engine', max: 3 },
  { key: 'gyro', label: 'Gyro', max: 2 },
  { key: 'sensors', label: 'Sensors', max: 2 },
  { key: 'lifeSupport', label: 'Life Support', max: 2 }
];

/** Pilot hit ladder length (0 undamaged … 6 dead). */
const PILOT_HIT_MAX = 6;

/**
 * BattleMech Actor Sheet (Foundry v14, ApplicationV2).
 *
 * Status tab shows the armor-over-structure location map (current / max with
 * bars), a heat gauge with a live effect readout, movement, conditions and the
 * (optionally linked) pilot block. Combat holds the weapons table; Crits &
 * Loadout the system-hit trackers and heat sinks; Details the construction data
 * and biography. Construction values are stored as entered — no auto-derivation.
 *
 * @extends {MechFoundryUnitSheet}
 */
export class MechFoundryMechSheet extends MechFoundryUnitSheet {

  #mechBound = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "unit-sheet", "mech-sheet"],
    position: { width: 720, height: 760 }
  };

  /** @override — mech uses its own template, not the shared placeholder. */
  static PARTS = MechFoundryUnitSheet.unitParts('mech');

  /** @override */
  static CREW = { path: 'pilot', title: 'Link Pilot / Crew' };

  /* -------------------------------------------- */
  /*  Context                                      */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const sys = this.actor.system;

    // Armor / structure location map + running totals.
    const armor = sys.armor || {};
    const structure = sys.structure || {};
    const bar = (loc) => {
      const value = Number(loc?.value) || 0;
      const max = Number(loc?.max) || 0;
      return { value, max, pct: max > 0 ? Math.round((value / max) * 100) : 0, damaged: value < max };
    };

    let armorVal = 0, armorMax = 0, structVal = 0, structMax = 0;
    const cols = { left: [], center: [], right: [] };
    for (const def of ARMOR_LOCATIONS) {
      const a = bar(armor[def.key]);
      const s = bar(structure[def.key]);
      armorVal += a.value; armorMax += a.max;
      structVal += s.value; structMax += s.max;
      let rear = null;
      if (def.rear) {
        rear = bar(armor[def.rear]);
        armorVal += rear.value; armorMax += rear.max;
        rear.rearKey = def.rear;
      }
      cols[def.col].push({ ...def, armor: a, structure: s, rear });
    }
    context.mechLocations = cols;
    context.armorTotal = { value: armorVal, max: armorMax, damaged: armorVal < armorMax };
    context.structureTotal = { value: structVal, max: structMax, damaged: structVal < structMax };

    // Construction grid (Details tab): the "max" values, entered once per record sheet.
    context.setupLocations = ARMOR_LOCATIONS.map(def => ({
      key: def.key, label: def.label, code: def.code,
      rearKey: def.rear || null,
      armorMax: Number(armor[def.key]?.max) || 0,
      rearMax: def.rear ? (Number(armor[def.rear]?.max) || 0) : null,
      structMax: Number(structure[def.key]?.max) || 0
    }));

    // Movement (run is derived; jump entered).
    const walk = Number(sys.movement?.walk) || 0;
    context.movement = {
      walk,
      run: Math.ceil(walk * 1.5),
      jump: Number(sys.movement?.jump) || 0,
      effective: mechEffectiveMP(this.actor) // after leg / hip / jump-jet damage and heat
    };

    // Heat + live effects.
    context.heat = {
      value: Number(sys.heat?.value) || 0,
      scale: 30
    };
    context.heat.pct = Math.min(100, Math.round((context.heat.value / context.heat.scale) * 100));
    context.heatEffects = MechFoundryMechSheet.heatEffects(context.heat.value);

    // System-hit trackers (render pips).
    context.systemHits = SYSTEM_HITS.map(def => {
      const taken = Math.max(0, Math.min(def.max, Number(sys.systemHits?.[def.key]) || 0));
      return { ...def, taken, pips: Array.from({ length: def.max }, (_, i) => i < taken) };
    });

    // Pilot block + optional actor link.
    const pilot = sys.pilot || {};
    const linked = pilot.actorId ? game.actors.get(pilot.actorId) : null;
    const hits = Math.max(0, Math.min(PILOT_HIT_MAX, Number(pilot.hits) || 0));
    context.pilot = {
      name: pilot.name ?? '',
      gunnery: pilot.gunnery ?? 4,
      piloting: pilot.piloting ?? 5,
      hits,
      pips: Array.from({ length: PILOT_HIT_MAX }, (_, i) => i < hits),
      gunneryDerived: false,
      pilotingDerived: false,
      unconscious: !!pilot.unconscious,
      dead: hits >= PILOT_HIT_MAX
    };
    context.pilotLinked = linked ? { id: linked.id, uuid: linked.uuid, name: linked.name, img: linked.img } : null;

    // When linked, derive Gunnery/Piloting live from the character's AToW skills
    // (TW Rating = Base TN − Skill Level; A Time of War pp. 42-43).
    if (linked) {
      const g = actorSkillRating(linked, MECH_GUNNERY_SKILLS);
      const p = actorSkillRating(linked, MECH_PILOTING_SKILLS);
      if (g) {
        context.pilot.gunnery = g.rating;
        context.pilot.gunneryDerived = true;
        context.pilot.gunnerySource = `${linked.name}: ${g.skillName} Lvl ${g.level}`;
      }
      if (p) {
        context.pilot.piloting = p.rating;
        context.pilot.pilotingDerived = true;
        context.pilot.pilotingSource = `${linked.name}: ${p.skillName} Lvl ${p.level}`;
      }
    }

    context.conditions = sys.conditions || {};
    // Linked pilots' consciousness is the character's AToW condition.
    if (linked) context.pilot.unconscious = !!linked.system?.unconscious;
    const psr = pendingPSR(this.actor);
    context.psrPending = psr ? psr.reasons.map(r => r.label) : null;
    context.heatSinks = sys.heatSinks || { count: 0, type: 'single' };

    // Critical slots (Crits & Loadout tab).
    const cs = sys.critSlots || {};
    // Weapon and ammunition slots link to a weapon (crits destroy that weapon;
    // an ammo bin's explosion uses its weapon's shots and damage).
    const weaponsList = sys.weapons || [];
    const slotOptions = (type, weaponId) => weaponsList
      .filter(w => type !== 'ammo' || String(w.ammoType || '').trim())
      .map(w => ({ id: w.id, selected: w.id === weaponId, label: type === 'ammo' ? `Ammo (${w.ammoType}) — ${w.name || 'weapon'}` : (w.name || 'Weapon') }));
    // CASE: a slot of its own, or (Clan) none — then ticked here (system.caseLocations).
    const slotless = Array.isArray(sys.caseLocations) ? sys.caseLocations : [];
    context.critSlotLocations = CRIT_LOCATIONS.map(([key, label]) => ({
      key, label, caseSlot: (cs[key] || []).some(s => s.type === 'case'), hasCase: slotless.includes(key),
      slots: (cs[key] || []).map((s, i) => {
        const linkable = s.type === 'weapon' || s.type === 'ammo';
        return { index: i + 1, name: s.name, type: s.type, hit: !!s.hit, linkable, options: linkable ? slotOptions(s.type, s.weaponId) : [] };
      })
    }));
    context.hasCritSlots = CRIT_LOCATIONS.some(([k]) => (cs[k] || []).length > 0);
    context.slotTypes = SLOT_TYPES;

    return context;
  }

  /**
   * BattleMech heat-scale effects (Total Warfare). Returns the live movement
   * and firing penalties plus the current shutdown / ammo-explosion avoid rolls.
   * @param {number} heat
   */
  static heatEffects(heat) {
    const h = Number(heat) || 0;
    // Movement: -1 MP per full 5 heat (max -5 at 25).
    const mp = Math.min(5, Math.floor(h / 5));
    // Firing to-hit: +1@8, +2@13, +3@17, +4@24.
    const toHit = [8, 13, 17, 24].filter(t => h >= t).length;
    const pick = (table) => {
      let hit = null;
      for (const row of table) if (h >= row.at) hit = row;
      return hit;
    };
    const sd = pick([
      { at: 14, text: '4+' }, { at: 18, text: '6+' }, { at: 22, text: '8+' },
      { at: 26, text: '10+' }, { at: 30, text: 'Automatic' }
    ]);
    const ammo = pick([
      { at: 19, text: '4+' }, { at: 23, text: '6+' }, { at: 28, text: '8+' }
    ]);
    return {
      mp, toHit,
      shutdown: { active: !!sd, text: sd ? sd.text : '—' },
      ammo: { active: !!ammo, text: ammo ? ammo.text : '—' },
      auto: h >= 30
    };
  }

  /* -------------------------------------------- */
  /*  Rendering / listeners                        */
  /* -------------------------------------------- */

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.#mechBound !== this.element) {
      this._activateMechListeners($(this.element));
      this.#mechBound = this.element;
    }
  }

  _activateMechListeners(html) {
    if (!this.isEditable) return;
    html.on('click', '.sys-pip', this._onSystemHitPip.bind(this));
    html.on('click', '.consc-pip', this._onPilotHitPip.bind(this));
    html.on('click', '.resolve-heat', (ev) => {
      ev.preventDefault();
      if (heatResolvedThisTurn(this.actor)) return ui.notifications.warn(`${this.actor.name}'s heat has already been resolved this turn.`);
      resolveMechHeat(this.actor);
    });
    html.on('click', '.init-critslots', this._onInitCritSlots.bind(this));
    html.on('change', '.critslot-field', this._onCritSlotFieldChange.bind(this));
    html.on('change', '.critslot-hit', this._onCritSlotHitToggle.bind(this));
    html.on('change', '.case-location', this._onCaseToggle.bind(this));
    html.on('click', '.psr-roll', (ev) => { ev.preventDefault(); rollPendingPSR(this.actor); });
    html.on('click', '.stand-up', (ev) => { ev.preventDefault(); standUp(this.actor); });
    html.on('click', '.mech-fall', (ev) => { ev.preventDefault(); manualFall(this.actor); });
    html.on('click', '.wake-roll', (ev) => { ev.preventDefault(); wakeRoll(this.actor); });
  }

  _updateCritSlots(mutator) {
    return this._queueWrite(async () => {
      const cs = foundry.utils.deepClone(this.actor.system.critSlots || {});
      if (mutator(cs) === false) return;
      await this.actor.update({ 'system.critSlots': cs });
    });
  }

  /** CASE in a location that uses no critical slot (Clan CASE). */
  async _onCaseToggle(event) {
    const { loc } = event.currentTarget.dataset;
    const checked = event.currentTarget.checked;
    await this._queueWrite(() => {
      const locs = new Set(Array.isArray(this.actor.system.caseLocations) ? this.actor.system.caseLocations : []);
      if (checked) locs.add(loc); else locs.delete(loc);
      return this.actor.update({ 'system.caseLocations': [...locs] });
    });
  }

  /** Fill the standard biped layout for any location that has no slots yet. */
  async _onInitCritSlots(event) {
    event.preventDefault();
    const std = standardMechSlots();
    await this._updateCritSlots(cs => {
      let filled = 0;
      for (const [key] of CRIT_LOCATIONS) {
        if (!Array.isArray(cs[key]) || cs[key].length === 0) { cs[key] = std[key]; filled++; }
      }
      if (!filled) { ui.notifications.info("Critical slots are already initialized."); return false; }
    });
  }

  async _onCritSlotFieldChange(event) {
    const { loc, index, field } = event.currentTarget.dataset;
    const value = event.currentTarget.value;
    await this._updateCritSlots(cs => {
      const slot = cs[loc]?.[parseInt(index)];
      if (!slot) return false;
      if (field === 'weaponId') {
        const w = (this.actor.system.weapons || []).find(x => x.id === value);
        slot.weaponId = w ? w.id : '';
        if (w) slot.name = slot.type === 'ammo' ? `Ammo (${w.ammoType})` : w.name;
        return;
      }
      slot[field] = value;
      if (field === 'type' && value !== 'weapon' && value !== 'ammo') delete slot.weaponId;
    });
  }

  async _onCritSlotHitToggle(event) {
    const { loc, index } = event.currentTarget.dataset;
    const checked = event.currentTarget.checked;
    await this._updateCritSlots(cs => {
      const slot = cs[loc]?.[parseInt(index)];
      if (!slot) return false;
      slot.hit = checked;
    });
  }

  /* -------------------------------------------- */
  /*  Handlers                                     */
  /* -------------------------------------------- */

  /** Click a system-hit pip: set the level, or clear it if already at that level. */
  async _onSystemHitPip(event) {
    event.preventDefault();
    const { sys, level } = event.currentTarget.dataset;
    const lvl = parseInt(level);
    const current = Number(this.actor.system.systemHits?.[sys]) || 0;
    const next = current === lvl ? lvl - 1 : lvl;
    await this.actor.update({ [`system.systemHits.${sys}`]: Math.max(0, next) });
  }

  /**
   * Click a consciousness pip: set pilot hits, or clear if already at that level.
   * When hits increase and a character is linked, apply the AToW pilot-hit damage
   * (1B/3 per hit, MechWarrior/Pilot/Crew Damage Table) to that character.
   */
  async _onPilotHitPip(event) {
    event.preventDefault();
    const lvl = parseInt(event.currentTarget.dataset.level);
    const current = Number(this.actor.system.pilot?.hits) || 0;
    const next = Math.max(0, current === lvl ? lvl - 1 : lvl);
    await this.actor.update({ 'system.pilot.hits': next });
    const delta = next - current;
    if (delta > 0) await this._applyPilotHits(delta);
  }

  /** Apply `count` pilot-hit damage events to the linked character. */
  async _applyPilotHits(count) {
    const linked = game.actors.get(this.actor.system.pilot?.actorId);
    if (!linked) return;
    let applied = 0;
    for (let i = 0; i < count; i++) {
      if (!(await applyCrewDamage(linked, CREW_DAMAGE.pilotHit))) break;
      applied++;
    }
    if (applied) {
      ui.notifications.info(`${this.actor.name}: applied ${applied} pilot hit(s) to ${linked.name} (${CREW_DAMAGE.pilotHit.bd} damage each).`);
    }
  }
}
