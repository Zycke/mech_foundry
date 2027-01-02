import { attachedCarrier } from "../helpers/tw-infantry.mjs";
import { askRide, askTroops, getOut, isInside, troopsContext } from "../helpers/tw-aboard.mjs";
import { supportRows } from "../helpers/support-gear.mjs";
import { fitDropped, takesComponents } from "../apps/fit-component.mjs";
import { fitted } from "../helpers/tw-components.mjs";
import { carriedMelee } from "../helpers/tw-melee.mjs";
import { MechFoundryActorSheetV2 } from "./base-actor-sheet.mjs";
import { currentTurnKey, fireWeapons, firedThisTurn, unjamWeapon, usesAmmo, weaponAttack, weaponToHitPreview } from "../helpers/tw-combat.mjs";
import { CLUBS, clubHeld, findClub } from "../helpers/tw-club.mjs";
import { MOVE_MODES, askResetMovement, lastTurns, movedThisTurn, mpBreakdown, setMovement, undoTurns, weaponOwnToHit } from "../helpers/tw-movement.mjs";
import { setTorsoTwist, twistText, unitToken } from "../helpers/tw-facing-ui.mjs";
import { twistOf } from "../helpers/tw-facing.mjs";
import { c3Network, ecmMode, enemyECM, sideOf } from "../helpers/tw-ecm.mjs";
import { automatedAnimationsActive, fxMode, sequencerActive } from "../helpers/tw-animate.mjs";
import { libraryThere, lookName } from "../helpers/fx-library.mjs";
import { POD_KINDS, damageByRange, EXTERNAL_HEAT_CAP, MUNITIONS, externalHeat, guidable, hasAnyAmmo, munitionKeys, munitionShots, narcPods, taggedThisTurn, weaponKind } from "../helpers/tw-weapons.mjs";
import { holdToPhases } from "../helpers/tw-phase-lock.mjs";
import { aeroMaxBracket, aeroTurnState, isAero, setAeroTurn } from "../helpers/tw-aero.mjs";
import { physicalAttack, physicalThisTurn } from "../helpers/tw-physical.mjs";
import { boostArmed, boostTarget, tsmActive, unitGear } from "../helpers/tw-gear.mjs";
import { buildNotes, capacitor, chargeCapacitor, raiseShield, raisedShield, shieldsOf } from "../helpers/tw-mech-gear.mjs";
import { engageBoost } from "../helpers/tw-boost.mjs";
import { sideslipCheck, skidCheck, vehicleCrash } from "../helpers/tw-skid.mjs";
import { setFire } from "../helpers/tw-fire.mjs";
import { fireAtHex, hexShots } from "../helpers/tw-smoke.mjs";
import { fireArtillery } from "../helpers/tw-artillery.mjs";
import { clearMines, laysMines, layMines } from "../helpers/tw-mines.mjs";
import { isArtillery } from "../helpers/tw-weapons.mjs";
import { hullDownBlock, toggleHullDown } from "../helpers/tw-hulldown.mjs";
import {
  antiMechAttack, attachedSummary, dismountCarrier, dropProneShakeOff, jumpShakeOff, mountCarrier, releaseSwarm, removeSwarmers,
  riderBuildingCheck, swarmAttack, takeOffShakeOff, vehicleShakeOff
} from "../helpers/tw-antimech.mjs";
import { actorSkillRating, applyCrewDamage, CREW_DAMAGE } from "../helpers/atow-conversion.mjs";
import { confirmRemove } from "../helpers/confirm.mjs";
import { armorSheet, damageKind, stealthOn } from "../helpers/tw-armor.mjs";
import { PATCHWORK_LOCATIONS, TECH_RATINGS, armorPoints, armorTons, armorTypeOf, armorTypes, techMatters } from "../helpers/armor-types.mjs";
import { askRepairAll } from "../helpers/repair-all.mjs";
import { repairOptions, repairUpdate, repairedSinks } from "../helpers/tw-repair.mjs";
import { keepLoad } from "../helpers/tw-supplies.mjs";
import { rearmUnit } from "../helpers/refuel.mjs";
import { STORES } from "../helpers/tw-workshop.mjs";
import { unitOf } from "../helpers/ranks.mjs";
import { veteranText } from "../helpers/veterans.mjs";
import { openWorkshop, workshopFor } from "../apps/workshop.mjs";

const { DialogV2 } = foundry.applications.api;
const esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);

/** Weight classes offered on unit sheets (free-form fallback allowed). */
const WEIGHT_CLASSES = ['Light', 'Medium', 'Heavy', 'Assault'];

/** Pilot hit ladder length (0 undamaged … 6 dead). */
const PILOT_HIT_MAX = 6;

/** Partials every unit sheet's template uses (Foundry loads a part's `templates` before rendering it). */
const PARTIALS = ['support-gear', 'armor-type', 'armor-effects', 'unit-gear', 'pilot-block', 'weapon-table', 'weapon-special', 'weapon-markers', 'weapon-animations', 'attached-infantry']
  .map(n => `systems/mech-foundry/templates/actor/parts/${n}.hbs`);

/**
 * What the combat unit sheets (mech, ground vehicle, aerospace fighter / small
 * craft, battle armor, infantry) share: the weapon table, this turn's movement,
 * swarming / riding infantry, tabs, the linked crew member, repairs. Each type
 * has its own subclass and template. Foundry v14 ApplicationV2.
 *
 * @extends {MechFoundryActorSheetV2}
 */
export class MechFoundryUnitSheet extends MechFoundryActorSheetV2 {

  #boundElement = null;
  #activeTab = null;
  /** Weapons whose set-up line is open (weapon ids); kept through re-renders. */
  #openWeapons = new Set();
  #writes = Promise.resolve();

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "unit-sheet"],
    position: { width: 640, height: 560 }
  };

  /** PARTS for a unit sheet's template, which may use more partials. */
  static unitParts(name, partials = []) {
    return { form: { template: `systems/mech-foundry/templates/actor/actor-${name}-sheet.hbs`, templates: [...PARTIALS, ...partials], scrollable: [".sheet-body"] } };
  }

  /** Where the linked character is stored (system.crew, or system.pilot on a 'Mech) and the link dialog's title. */
  static CREW = { path: 'crew', title: 'Link Crew' };

  /** A new weapon's fields. */
  static NEW_WEAPON = { name: '', location: '', heat: 0, damage: 0, clusterSize: 0, rangeS: 0, rangeM: 0, rangeL: 0, ammoType: '', ammo: 0 };

  /** The armor type and what the armor weighs, for the Details tab (null for units without a choice of armor). */
  _armorInfo() {
    const { type, system } = this.actor, types = Object.entries(armorTypes(type));
    if (!types.length) return null;
    const key = armorTypeOf(type, system), tons = armorTons(type, system), entered = Number(system.armorTons) > 0;
    const suit = type === 'battle_armor';
    return {
      types: types.map(([k, a]) => ({ key: k, label: a.label, selected: k === key })), points: armorPoints(type, system),
      tech: techMatters(type, key) ? system.armorTech : null, showTech: techMatters(type, key),
      ratings: key === 'bar' ? TECH_RATINGS.map(r => ({ key: r, selected: r === system.armorRating })) : null,
      patches: key === 'patchwork' ? Object.entries(PATCHWORK_LOCATIONS[type] ?? {}).map(([loc, label]) => ({ loc, label,
        types: types.filter(([k]) => !['patchwork', 'bar'].includes(k)).map(([k, a]) => ({ key: k, label: a.label, selected: k === (system.armorByLoc?.[loc] || 'standard') })) })) : null,
      weight: tons === null ? '—' : suit ? `${Math.round(tons * 1000)} kg` : `${tons} t`, entered, suit, unknown: tons === null
    };
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isGM = game.user.isGM;
    context.vetText = veteranText(this.actor, unitOf(this.actor)); // whose skills these are
    context.hasArtillery = (this.actor.system.weapons ?? []).some(isArtillery);
    context.laysMines = laysMines(this.actor);
    context.hexShots = hexShots(this.actor);
    context.hullDownBlock = ['mech', 'ground_vehicle'].includes(this.actor.type) ? hullDownBlock(this.actor) : null;
    context.weightClasses = WEIGHT_CLASSES;
    context.armorInfo = this._armorInfo();
    context.armorFx = armorSheet(this.actor);
    // Per-weapon state: fired this turn (only meaningful during combat), out of
    // ammunition, destroyed (set by crits or the row's toggle).
    const fired = currentTurnKey() ? firedThisTurn(this.actor) : {};
    const toHit = weaponToHitPreview(this.actor); // vs the user's current target
    context.weapons = (this.actor.system.weapons || []).map(w => ({
      ...w,
      toHit: toHit[w.id] || null,
      aeroMax: aeroMaxBracket(w),
      destroyed: !!w.destroyed,
      fired: fired[w.id] !== undefined,
      outOfAmmo: usesAmmo(w) && !hasAnyAmmo(w),
      tracksAmmo: usesAmmo(w),
      ...rangedDamage(w),
      special: weaponSpecialContext(w, this.actor),
      notes: weaponNotes(w),
      open: this.#openWeapons.has(w.id),
      rangeText: [w.rangeS, w.rangeM, w.rangeL].some(Number) ? `${Number(w.rangeMin) > 0 ? `(${w.rangeMin}) ` : ''}${[w.rangeS, w.rangeM, w.rangeL].map(r => Number(r) || 0).join('/')}` : '—',
      animDelay: w.animationDelay === undefined || w.animationDelay === '' ? 50 : w.animationDelay,
      animLook: lookName(w),
      animDuration: Number(w.animationDuration) || 0,
      animShots: Number(w.animationShots) > 0 ? Number(w.animationShots) : -1,
      animSize: Number(w.animationSize) > 0 ? Number(w.animationSize) : 1
    }));
    const turnKey = currentTurnKey();
    const markers = { narc: narcPods(this.actor, null).map(p => { const k = POD_KINDS[p.kind ?? 'homing'] ?? POD_KINDS.homing; return { by: p.by, label: (p.kind ?? 'homing') === 'homing' ? 'NARC POD' : k.label.toUpperCase(), tip: k.tip, loc: p.loc ? p.loc.toUpperCase() : '' }; }), tagged: taggedThisTurn(this.actor, turnKey), extHeat: Math.min(EXTERNAL_HEAT_CAP, externalHeat(this.actor, turnKey)) };
    markers.any = !!(markers.narc.length || markers.tagged || markers.extHeat);
    context.weaponMarkers = markers;
    // Weapon-fire animations (tw-animate.mjs): which animation modules are running.
    context.animStatus = { sequencer: sequencerActive(), library: libraryThere(), aa: automatedAnimationsActive(), off: fxMode() === 'off', byName: automatedAnimationsActive() && (fxMode() === 'aa' || !libraryThere()) };
    // This turn's movement (ground units, during combat): hexes accumulate from
    // token moves; the mode is inferred unless picked here (jumping must be picked).
    if (currentTurnKey() && ['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry'].includes(this.actor.type)) {
      const mv = movedThisTurn(this.actor);
      const vehicle = this.actor.type === 'ground_vehicle';
      const label = (m) => vehicle ? m.vlabel : m.label;
      context.turnMove = {
        hexes: mv.hexes, turns: mv.turns, canUndoTurns: lastTurns(this.actor).length > 0,
        meters: Math.round(mv.meters),
        mpNote: mv.mp > mv.hexes ? mpBreakdown(mv) : '',
        modes: [
          { key: 'auto', label: `Auto (${label(MOVE_MODES.find(m => m.key === mv.mode))})`, selected: !mv.modeSet },
          ...MOVE_MODES.map(m => ({ key: m.key, label: `${label(m)} (+${m.mod})`, selected: mv.modeSet && mv.mode === m.key }))
        ]
      };
    }
    // Which way the torso of its token on the map is twisted.
    const token = ['mech', 'protomech'].includes(this.actor.type) ? unitToken(this.actor) : null, twist = twistOf(token);
    if (token) context.torso = { twist, left: twist < 0, right: twist > 0, text: twistText(twist) || 'straight' };
    if (this.actor.type === 'mech') context.club = CLUBS[clubHeld(this.actor)]?.toLowerCase() ?? '';
    context.support = supportRows(this.actor);
    if (['mech', 'ground_vehicle'].includes(this.actor.type)) context.gear = gearContext(this.actor);
    if (isAero(this.actor)) context.aeroTurn = { ...aeroTurnState(this.actor), inCombat: !!currentTurnKey() };
    // Infantry swarming or riding this unit.
    if (['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft'].includes(this.actor.type)) context.attachedInfantry = attachedSummary(this.actor);
    if (this.actor.type === 'ground_vehicle') context.troops = troopsContext(this.actor);
    if (isInside(this.actor)) context.inside = attachedCarrier(this.actor)?.name ?? '(vehicle not found)';
    return context;
  }

  /**
   * The warrior block of a unit with a `pilot` record (parts/pilot-block.hbs):
   * { pilot, pilotLinked }. A linked character's skills give Gunnery and
   * Piloting (TW rating = Base TN − skill level; A Time of War pp. 42-43), and
   * its own condition says whether it's conscious.
   */
  _pilotContext(gunnerySkills, pilotingSkills) {
    const rec = this.actor.system.pilot || {};
    const linked = rec.actorId ? game.actors.get(rec.actorId) : null;
    const hits = Math.max(0, Math.min(PILOT_HIT_MAX, Number(rec.hits) || 0));
    const pilot = {
      name: rec.name ?? '', gunnery: rec.gunnery ?? 4, piloting: rec.piloting ?? 5, hits,
      pips: Array.from({ length: PILOT_HIT_MAX }, (_, i) => i < hits),
      gunneryDerived: false, pilotingDerived: false,
      unconscious: linked ? !!linked.system?.unconscious : !!rec.unconscious, dead: hits >= PILOT_HIT_MAX
    };
    for (const [key, skills] of linked ? [['gunnery', gunnerySkills], ['piloting', pilotingSkills]] : []) {
      const r = actorSkillRating(linked, skills);
      if (r) Object.assign(pilot, { [key]: r.rating, [`${key}Derived`]: true, [`${key}Source`]: `${linked.name}: ${r.skillName} Lvl ${r.level}` });
    }
    return { pilot, pilotLinked: linked ? { id: linked.id, uuid: linked.uuid, name: linked.name, img: linked.img } : null };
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

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this._keepDetailsOpen();
    if (this.#boundElement !== this.element) {
      this._activateUnitListeners($(this.element));
      this.#boundElement = this.element;
    }
    this._applyActiveTab();
    holdToPhases(this.element, this.actor);
  }

  /** Show the active tab (sheets without tabs: nothing to do). */
  _applyActiveTab() {
    const navs = this.element.querySelectorAll(".sheet-tabs .item[data-tab]");
    const bodies = this.element.querySelectorAll(".sheet-body .tab[data-tab]");
    if (!navs.length || !bodies.length) return;
    if (!this.#activeTab || ![...bodies].some(b => b.dataset.tab === this.#activeTab)) {
      this.#activeTab = bodies[0].dataset.tab;
    }
    for (const n of navs) n.classList.toggle("active", n.dataset.tab === this.#activeTab);
    for (const b of bodies) b.classList.toggle("active", b.dataset.tab === this.#activeTab);
  }

  /** `<details data-keep="…">` blocks the user opened stay open through re-renders. */
  #openDetails = new Set();

  /**
   * Every field change re-renders the sheet, which would redraw these blocks
   * closed; only a click on the block's own title opens or closes it.
   */
  _keepDetailsOpen() {
    for (const d of this.element?.querySelectorAll?.('details[data-keep]') ?? []) {
      if (this.#openDetails.has(d.dataset.keep)) d.open = true;
      d.addEventListener('toggle', () => {
        if (d.open) this.#openDetails.add(d.dataset.keep);
        else this.#openDetails.delete(d.dataset.keep);
      });
    }
  }

  /** @override — A weapon or component dropped on the sheet is fitted. */
  async _onDrop(event) {
    if (this.isEditable && takesComponents(this.actor)) {
      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
      if (data?.type === 'Item') {
        if (data.mfFitted) { if (data.mfFitted.uuid !== this.actor.uuid) ui.notifications.warn('Drop it into the stores of a ship or installation first.'); return null; }
        if ((await Item.implementation.fromDropData(data))?.type === 'component') { await this.#writes; await fitDropped(this.actor, data); return null; }
        ui.notifications.warn("Only unit weapons and components can be dropped on a unit. Ammunition goes into the stores of its base.");
        return null;
      }
    }
    return super._onDrop(event);
  }

  _activateUnitListeners(html) {
    html.on('click', '.sheet-tabs .item[data-tab]', (ev) => {
      ev.preventDefault();
      this.#activeTab = ev.currentTarget.dataset.tab;
      this._applyActiveTab();
    });
    html.on('click', '.weapon-more', this._onToggleWeaponMore.bind(this));
    if (!this.isEditable) return;
    html.on('click', '.weapon-attack', this._onWeaponAttack.bind(this));
    if (this.actor.system.pilot) html.on('click', '.consc-pip', this._onPilotHitPip.bind(this));
    html.on('click', '.repair-unit', this._onRepair.bind(this));
    html.on('click', '.repair-all', async (ev) => { ev.preventDefault(); await this.#writes; askRepairAll([this.actor]); });
    html.on('click', '.rearm-unit', async (ev) => { ev.preventDefault(); await this.#writes; rearmUnit(this.actor); });
    html.on('click', '.pilot-link, .crew-link', this._onCrewLink.bind(this));
    html.on('click', '.pilot-unlink, .crew-unlink', this._onCrewUnlink.bind(this));
    html.on('click', '.pilot-open, .crew-open', this._onCrewOpen.bind(this));
    html.on('click', '.add-weapon', this._onAddWeapon.bind(this));
    html.on('click', '.remove-weapon', this._onRemoveWeapon.bind(this));
    html.on('dragstart', '.w-drag', (ev) => {
      const id = ev.currentTarget.dataset.weaponId, w = (this.actor.system.weapons ?? []).find(x => x.id === id), f = w && fitted(this.actor).find(x => x.kind === 'weapon' && x.weaponId === id);
      if (f?.item) (ev.originalEvent ?? ev).dataTransfer.setData('text/plain', JSON.stringify({ type: 'Item', data: f.item, mfFitted: { uuid: this.actor.uuid, key: f.key, name: w.name } }));
    });
    html.on('click', '.duplicate-weapon', this._onDuplicateWeapon.bind(this));
    html.on('click', '.toggle-weapon-destroyed', this._onToggleWeaponDestroyed.bind(this));
    html.on('change', '.weapon-field', this._onWeaponFieldChange.bind(this));
    html.on('click', '.weapon-charge', async (ev) => { ev.preventDefault(); const id = ev.currentTarget.dataset.weaponId; await this.#writes; chargeCapacitor(this.actor, id, { fired: !!currentTurnKey() && firedThisTurn(this.actor)[id] !== undefined }); });
    html.on('click', '.shield-raise', (ev) => { ev.preventDefault(); raiseShield(this.actor, ev.currentTarget.dataset.loc, { acted: !!currentTurnKey() && (game.combat.phaseName === 'Physical Attack' ? physicalThisTurn(this.actor).length : Object.keys(firedThisTurn(this.actor)).length) > 0 }); });
    html.on('click', '.weapon-unjam', (ev) => { ev.preventDefault(); unjamWeapon(this.actor, ev.currentTarget.dataset.weaponId); });
    html.on('click', '.weapon-clear-state', (ev) => {
      ev.preventDefault();
      const id = ev.currentTarget.dataset.weaponId;
      this._updateWeapons(w => { const x = w.find(y => y.id === id); if (!x) return false; x.jammed = false; x.spent = false; });
    });
    html.on('click', '.clear-narc', (ev) => { ev.preventDefault(); this.actor.update({ 'flags.mech-foundry.narc': [] }); });
    html.on('click', '.boost-arm', (ev) => { ev.preventDefault(); engageBoost(this.actor, ev.currentTarget.dataset.which); });
    html.on('change', '.turn-move-field', this._onTurnMoveChange.bind(this));
    html.on('click', '.undo-turns', (ev) => { ev.preventDefault(); undoTurns(this.actor); });
    html.on('click', '.twist-set', (ev) => { ev.preventDefault(); setTorsoTwist(unitToken(this.actor), Number(ev.currentTarget.dataset.dir)); });
    html.on('click', '.reset-move', (ev) => { ev.preventDefault(); if (game.user.isGM) askResetMovement(this.actor); });
    html.on('click', '.find-club', (ev) => { ev.preventDefault(); findClub(this.actor); });
    html.on('change', '.weapon-flag', this._onWeaponFlagChange.bind(this));
    html.on('change', '.aero-evading', (ev) => setAeroTurn(this.actor, { evading: ev.currentTarget.checked }));
    html.on('click', '.physical-attack', (ev) => { ev.preventDefault(); physicalAttack(this.actor); });
    html.on('click', '.fire-weapons', async (ev) => { ev.preventDefault(); await this.#writes; fireWeapons(this.actor); });
    html.on('click', '.fire-artillery', async (ev) => { ev.preventDefault(); await this.#writes; fireArtillery(this.actor); });
    html.on('click', '.lay-mines', async (ev) => { ev.preventDefault(); await this.#writes; layMines(this.actor); });
    html.on('click', '.clear-mines', (ev) => { ev.preventDefault(); clearMines(this.actor); });
    html.on('click', '.fire-hex', async (ev) => { ev.preventDefault(); const what = ev.currentTarget.dataset.what; await this.#writes; fireAtHex(this.actor, what); });
    html.on('click', '.set-fire', async (ev) => { ev.preventDefault(); await this.#writes; setFire(this.actor); });
    html.on('click', '.hull-down', (ev) => { ev.preventDefault(); toggleHullDown(this.actor); });
    html.on('click', '.skid-check', (ev) => { ev.preventDefault(); skidCheck(this.actor); });
    html.on('click', '.sideslip-check', (ev) => { ev.preventDefault(); sideslipCheck(this.actor); });
    html.on('click', '.vehicle-crash', (ev) => { ev.preventDefault(); vehicleCrash(this.actor); });
    // Anti-'Mech attacks (infantry) and fighting off swarmers (the swarmed unit).
    html.on('click', '.anti-mech-attack', (ev) => { ev.preventDefault(); antiMechAttack(this.actor); });
    html.on('click', '.swarm-attack', (ev) => { ev.preventDefault(); swarmAttack(this.actor); });
    html.on('click', '.release-swarm', (ev) => { ev.preventDefault(); releaseSwarm(this.actor); });
    html.on('click', '.remove-swarmers', (ev) => { ev.preventDefault(); removeSwarmers(this.actor); });
    html.on('click', '.jump-shakeoff', (ev) => { ev.preventDefault(); jumpShakeOff(this.actor); });
    html.on('click', '.drop-prone-shakeoff', (ev) => { ev.preventDefault(); dropProneShakeOff(this.actor); });
    html.on('click', '.vehicle-shakeoff', (ev) => { ev.preventDefault(); vehicleShakeOff(this.actor); });
    html.on('click', '.takeoff-shakeoff', (ev) => { ev.preventDefault(); takeOffShakeOff(this.actor); });
    // Mechanized battle armor.
    html.on('click', '.mount-carrier', (ev) => { ev.preventDefault(); mountCarrier(this.actor); });
    html.on('click', '.vehicle-troops', (ev) => { ev.preventDefault(); askTroops(this.actor); });
    html.on('click', '.get-in', (ev) => { ev.preventDefault(); askRide(this.actor); });
    html.on('click', '.get-out', (ev) => { ev.preventDefault(); getOut(this.actor); });
    html.on('click', '.dismount-carrier', (ev) => { ev.preventDefault(); dismountCarrier(this.actor); });
    html.on('click', '.rider-building', (ev) => { ev.preventDefault(); riderBuildingCheck(this.actor); });
  }

  /** A boolean weapon field (e.g. Capital) from a checkbox. */
  async _onWeaponFlagChange(event) {
    const { weaponId, field } = event.currentTarget.dataset;
    const checked = event.currentTarget.checked;
    await this._updateWeapons(w => {
      const wpn = w.find(x => x.id === weaponId);
      if (!wpn) return false;
      wpn[field] = checked;
    });
  }

  /** Set this turn's movement mode or hexes moved. */
  async _onTurnMoveChange(event) {
    const el = event.currentTarget;
    if (el.dataset.field === 'hexes') await setMovement(this.actor, { hexes: Math.max(0, parseInt(el.value) || 0) });
    else if (el.dataset.field === 'turns') await setMovement(this.actor, { turns: Math.max(0, parseInt(el.value) || 0) });
    else await setMovement(this.actor, { mode: el.value });
  }

  /**
   * Mark a weapon destroyed or repaired. Mech crit slots set this automatically;
   * vehicle/aero 'Weapon Destroyed' crits don't say which weapon, so the owner
   * marks it here.
   */
  async _onToggleWeaponDestroyed(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.weaponId;
    await this._updateWeapons(w => {
      const wpn = w.find(x => x.id === id);
      if (!wpn) return false;
      wpn.destroyed = !wpn.destroyed;
    });
  }

  /** Insert a copy of a weapon (new id) directly after the original. */
  async _onDuplicateWeapon(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.weaponId;
    await this._updateWeapons(w => {
      const i = w.findIndex(x => x.id === id);
      if (i < 0) return false;
      const copy = foundry.utils.deepClone(w[i]);
      copy.id = foundry.utils.randomID();
      delete copy.destroyed; // a fresh copy starts intact
      w.splice(i + 1, 0, copy);
    });
  }

  /**
   * Run a read-change-write of a whole array or object after the ones already
   * under way, so each starts from the last one's result: a field left by
   * clicking a button is still being saved when the button's handler runs.
   */
  _queueWrite(write) {
    const done = this.#writes.then(write);
    this.#writes = done.catch(() => {});
    return done;
  }

  /** Change the weapons in place with `mutator` (return false to skip) and save them. */
  _updateWeapons(mutator) {
    return this._queueWrite(async () => {
      const weapons = foundry.utils.deepClone(this.actor.system.weapons || []);
      if (mutator(weapons) === false) return;
      await this.actor.update({ 'system.weapons': weapons });
    });
  }

  /** Open the GATOR to-hit dialog for the clicked weapon. */
  async _onWeaponAttack(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.weaponId;
    await this.#writes; // the field the player just left
    const weapon = (this.actor.system.weapons || []).find(w => w.id === id);
    if (weapon) await weaponAttack(this.actor, weapon);
  }

  /** Open or close a weapon's set-up line. */
  _onToggleWeaponMore(event) {
    event.preventDefault();
    const button = event.currentTarget, id = button.dataset.weaponId;
    const open = !this.#openWeapons.has(id);
    if (open) this.#openWeapons.add(id);
    else this.#openWeapons.delete(id);
    button.setAttribute('aria-expanded', String(open));
    const line = button.closest('tr')?.nextElementSibling;
    if (line) line.hidden = !open;
  }

  /** Add a weapon, with its set-up line open. */
  async _onAddWeapon(event) {
    event.preventDefault();
    const id = foundry.utils.randomID();
    this.#openWeapons.add(id);
    await this._updateWeapons(w => { w.push({ id, ...this.constructor.NEW_WEAPON }); });
  }

  async _onRemoveWeapon(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.weaponId;
    const weapon = (this.actor.system.weapons || []).find(w => w.id === id);
    if (!weapon || !await confirmRemove(weapon.name || 'this weapon')) return;
    await this._updateWeapons(w => {
      const i = w.findIndex(x => x.id === id);
      if (i >= 0) w.splice(i, 1);
    });
  }

  /** Weapon fields stored as non-negative integers (all others are strings). */
  static NUMERIC_WEAPON_FIELDS = ['heat', 'damage', 'clusterSize', 'rangeMin', 'rangeS', 'rangeM', 'rangeL', 'rangeE', 'ammo', 'shotsPerTon', 'animationDelay', 'animationDuration'];

  async _onWeaponFieldChange(event) {
    const { weaponId, field } = event.currentTarget.dataset;
    const raw = event.currentTarget.value;
    const numeric = MechFoundryUnitSheet.NUMERIC_WEAPON_FIELDS.includes(field);
    await this._updateWeapons(w => {
      const wpn = w.find(x => x.id === weaponId);
      if (!wpn) return false;
      const rounds = field === 'ammo' || field === 'clusterAmmo' || Object.values(MUNITIONS).some(m => m.field === field);
      if (rounds) keepLoad(wpn);
      // Blank means "automatic": the catalog to-hit modifier, cluster rounds from Rds.
      if (field === 'toHit') wpn[field] = String(raw).trim() === '' ? '' : (parseInt(raw) || 0);
      // Animation shots: -1 (or blank) = the rules count; size: a multiplier (blank = 1).
      else if (field === 'animationShots') wpn[field] = String(raw).trim() === '' ? -1 : Math.max(-1, parseInt(raw) || 0) || -1;
      else if (field === 'animationSize') { const v = parseFloat(raw); wpn[field] = Number.isFinite(v) && v > 0 ? v : 1; }
      else if (field === 'clusterAmmo' || Object.values(MUNITIONS).some(m => m.field === field)) wpn[field] = String(raw).trim() === '' ? '' : Math.max(0, parseInt(raw) || 0);
      else wpn[field] = numeric ? Math.max(0, parseInt(raw) || 0) : raw;
      // More than it ever held is its load from now on.
      if (rounds && wpn.load) wpn.load[field] = Math.max(Number(wpn.load[field]) || 0, Number(wpn[field]) || 0);
    });
  }

  /* -------------------------------------------- */
  /*  Crew and repairs                             */
  /* -------------------------------------------- */

  /** Link the unit's pilot / crew to a world character or NPC. */
  async _onCrewLink(event) {
    event.preventDefault();
    const { path, title } = this.constructor.CREW;
    const candidates = game.actors.filter(a => ['character', 'npc'].includes(a.type));
    if (!candidates.length) { ui.notifications.warn("No character or NPC actors exist to link."); return; }
    const options = candidates.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
    const result = await DialogV2.wait({
      window: { title, icon: "fa-solid fa-user-plus" },
      content: `<div class="form-group"><label>Actor</label><select name="actorId">${options}</select></div>`,
      buttons: [
        { action: "link", label: "Link", icon: "fa-solid fa-link", default: true, callback: (ev, button) => button.form.elements.actorId.value },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ],
      rejectClose: false
    });
    if (!result || result === "cancel") return;
    const actor = game.actors.get(result);
    if (!actor) return;
    const update = { [`system.${path}.actorId`]: actor.id };
    if (!this.actor.system[path]?.name) update[`system.${path}.name`] = actor.name;
    await this.actor.update(update);
  }

  async _onCrewUnlink(event) {
    event.preventDefault();
    await this.actor.update({ [`system.${this.constructor.CREW.path}.actorId`]: '' });
  }

  _onCrewOpen(event) {
    event.preventDefault();
    const actor = game.actors.get(this.actor.system[this.constructor.CREW.path]?.actorId);
    if (actor) actor.sheet.render(true);
    else ui.notifications.warn("The linked character was not found.");
  }

  /** Repairs: in the workshop where it is based, else at once. */
  async _onRepair(event) {
    event.preventDefault();
    const place = this.actor.type in STORES ? workshopFor(this.actor) : null;
    if (place) openWorkshop(place, this.actor);
    else await this.repairAtOnce();
  }

  /** Repair dialog: pick which damaged parts to put right, without rolls, time or parts (tw-repair.mjs). */
  async repairAtOnce() {
    const options = repairOptions(this.actor);
    if (!options.length) { ui.notifications.info(`${this.actor.name} has no damage to repair.`); return; }
    const mech = this.actor.type === 'mech';
    const sinks = mech ? repairedSinks(this.actor, options.map(o => o.key)) : 0;
    const result = await DialogV2.wait({
      window: { title: `Repair Damage — ${this.actor.name}`, icon: "fa-solid fa-screwdriver-wrench" },
      content: `<div class="tw-attack-dialog">
        <p>Everything ticked goes back to undamaged. Ammunition isn't reloaded (Re-arm does that)${mech ? " and the pilot isn't healed" : ''}.</p>
        ${options.map(o => `<div class="form-group"><label>${esc(o.label)}</label><input type="checkbox" name="part" value="${o.key}" checked /></div>`).join('')}
        ${mech ? `<div class="form-group"><label>Heat sinks afterwards</label><input type="number" name="heatSinks" value="${sinks}" min="0" /></div>` : ''}
      </div>`,
      buttons: [
        {
          action: "repair", label: "Repair", icon: "fa-solid fa-screwdriver-wrench", default: true,
          callback: (ev, button) => ({
            parts: [...button.form.querySelectorAll('input[name="part"]:checked')].map(i => i.value),
            heatSinks: button.form.elements.heatSinks?.value
          })
        },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ],
      rejectClose: false
    });
    if (!result?.parts?.length) return;
    await this._queueWrite(() => this.actor.update(repairUpdate(this.actor, result.parts, { heatSinks: result.heatSinks })));
  }
}

/**
 * Keep the weapon rows' to-hit numbers current: re-render open unit sheets
 * when this user changes target, or when a token moves / a unit updates
 * (range and movement modifiers change). Debounced.
 */
export function registerToHitRefresh() {
  const refresh = foundry.utils.debounce(() => {
    for (const app of foundry.applications.instances?.values?.() ?? []) {
      if (app instanceof MechFoundryUnitSheet && app.rendered) app.render(false);
    }
  }, 150);
  Hooks.on("targetToken", (user) => { if (user === game.user) refresh(); });
  Hooks.on("updateToken", (doc, changes) => { if ('x' in changes || 'y' in changes || 'rotation' in changes) refresh(); });
  Hooks.on("updateActor", () => { if (game.user.targets?.size) refresh(); });
}

/** Short notes under a weapon's name: its fire control and special rounds carried. */
function weaponNotes(w) {
  const control = { artemis4: 'Artemis IV', artemis5: 'Artemis V', narc: 'Narc-capable' }[guidable(w) ? w.guidance : ''];
  const notes = control ? [{ text: control, title: 'Fire control' }] : [];
  if (!usesAmmo(w)) return notes;
  if (weaponKind(w) === 'lbx' && String(w.clusterAmmo ?? '').trim() !== '') notes.push({ text: `${w.clusterAmmo} cluster`, title: 'LB-X cluster rounds left' });
  for (const k of munitionKeys(w)) {
    const left = munitionShots(w, k);
    if (left !== null) notes.push({ text: `${left} ${MUNITIONS[k].label.toLowerCase()}`, title: `${MUNITIONS[k].label} rounds left` });
  }
  return notes;
}

/** The damage fields of a weapon row: at short range, and at medium / long where it differs. */
function rangedDamage(w) {
  const d = damageByRange(w);
  return d ? { damage: d[0], damageM: d[1], damageL: d[2], damageText: d.join('/') } : {};
}

/** Kinds of damage a weapon can be set to (tw-armor.mjs), for special armor. */
const DAMAGE_TYPES = { energy: 'Energy', ballistic: 'Ballistic', missile: 'Missile', flame: 'Flamer', plasma: 'Plasma' };

/** Sheet data for a weapon's details line (see tw-weapons.mjs). */
function weaponSpecialContext(w, actor) {
  const kind = weaponKind(w);
  const auto = weaponOwnToHit({ ...w, toHit: undefined }, actor);
  const set = w.toHit === undefined || w.toHit === null ? '' : w.toHit;
  return {
    capacitor: capacitor(actor, w), ppc: actor.type !== 'mech' && /PPC/i.test(w.name ?? ''),
    kind, guidable: guidable(w), lbx: kind === 'lbx', rotary: kind === 'rotary',
    damageTypes: Object.entries(DAMAGE_TYPES).map(([key, label]) => ({ key, label, selected: key === w.damageType })), autoDamageType: DAMAGE_TYPES[damageKind({ ...w, damageType: '' })] ?? 'none',
    toHitSet: set, autoToHitText: auto > 0 ? `+${auto}` : String(auto), clearable: !!(w.jammed || w.spent),
    // Special munitions this weapon can carry (a blank count = none).
    munitions: usesAmmo(w) ? munitionKeys(w).map(k => ({ key: k, field: MUNITIONS[k].field, short: MUNITIONS[k].short, label: MUNITIONS[k].label, value: w[MUNITIONS[k].field] ?? '' })) : []
  };
}

/** Special equipment for the sheet: chips, MASC / supercharger arming, the editable record. */
export function gearContext(actor) {
  const g = unitGear(actor);
  const rec = actor.system?.gear ?? {};
  const key = currentTurnKey();
  const chips = [];
  const chip = (label, rec2, extra = {}) => chips.push({ label, state: !rec2.working ? 'destroyed' : extra.state ?? 'ready', title: `${rec2.name || label}${!rec2.working ? ' — destroyed' : extra.title ? ` — ${extra.title}` : ''}` });
  if (g.masc.has) chip('MASC', g.masc, boostArmed(actor, 'masc', key) ? { state: 'on', title: 'armed this turn' } : {});
  if (g.supercharger.has) chip('Supercharger', g.supercharger, boostArmed(actor, 'supercharger', key) ? { state: 'on', title: 'armed this turn' } : {});
  if (g.tsm.has) chip('TSM', g.tsm, tsmActive(actor) ? { state: 'on', title: 'active (heat 9+): +2 Walking MP, double punch / kick / club damage' } : { title: 'active at heat 9+' });
  for (const m of carriedMelee(actor, { fittings: true })) chip(`${m.label} (${m.loc.toUpperCase()})`, { working: m.works, name: m.label },
    { title: m.key === 'claw' ? 'punches at +1 for tonnage / 7' : m.key === 'talons' ? 'kicks do half as much again' : 'in the Physical Attack window' });
  if (g.sweeper.has) chip('Minesweeper', g.sweeper, { title: `clears mines it drives into on 6+; ${g.sweeper.armor} of 30 armor left` });
  if (g.tc.has) chip('Targeting Computer', g.tc, { title: '−1 to hit with direct-fire weapons, or an aimed shot at +3' });
  if (g.ecm.has) chip(`${{ guardian: 'Guardian', angel: 'Angel', clan: 'Clan', watchdog: 'Watchdog' }[g.ecm.kind] ?? ''} ECM`, g.ecm, stealthOn(actor) ? { state: 'on', title: 'running the stealth armor: no ECM bubble' } : ecmMode(actor) === 'ecm' ? { title: `${g.ecm.range} hexes` } : { state: 'on', title: `${ecmMode(actor) === 'eccm' ? 'set to ECCM: undoes enemy ECM' : 'ECM and ECCM at once'} within ${g.ecm.range} hexes` });
  if (g.probe.has) chip(`${{ beagle: 'Beagle', bloodhound: 'Bloodhound', clan: 'Clan', light: 'Light' }[g.probe.kind] ?? ''} Probe`, g.probe, { title: `${g.probe.range} hexes` });
  for (const x of supportRows(actor)) if (x.on) chip(x.name, { working: true, name: x.name }, { title: x.does });
  // On the map: is the unit inside an enemy ECM bubble, and who is on its C3 network now (tw-ecm.mjs)?
  const token = actor.getActiveTokens?.()[0] ?? null;
  const jam = token?.center ? enemyECM(sideOf(token), token.center) : null;
  if (g.c3.has) {
    const net = token && g.c3.working && g.c3.network ? c3Network(token) : null;
    const status = !g.c3.network ? { title: 'no network name set' }
      : !token ? {}
      : net ? { state: 'on', title: `linked: ${net.members.map(t => t.actor?.name).join(', ')}` }
      : { state: 'off', title: jam ? `cut off: inside ${jam.name}'s ECM` : g.c3.role === 'c3i' ? 'no link' : 'no working C3 master on the network' };
    chip(`C3 ${{ master: 'Master', slave: 'Slave', c3i: 'i' }[g.c3.role] ?? ''}${g.c3.network ? ` (${g.c3.network})` : ''}`.replace('C3 i', 'C3i'), g.c3, status);
  }
  if (jam) chips.push({ label: 'Enemy ECM', state: 'off', title: `Inside ${jam.name}'s ECM: no C3 link; Artemis / probe lines through it fail` });
  for (const n of buildNotes(actor)) chip(n.label, { working: true, name: n.label }, { title: n.title });
  const up = raisedShield(actor), shields = shieldsOf(actor).map(x => ({ loc: x.loc, up: up === x.loc, works: x.works, label: `${x.size[0].toUpperCase()}${x.size.slice(1)} shield (${x.loc.toUpperCase()})`,
    left: x.works ? `${x.da} a hit, ${x.dc} left` : 'finished',
    title: x.works ? `Takes ${x.da} off every hit on its arm, ${x.dc} times. Raise it at the start of the Weapon or Physical Attack Phase: it covers the center torso and that side too, and the weapons there can't fire.` : 'It no longer protects anything' }));
  const boosts = [];
  if (key) for (const [which, label] of [['masc', 'MASC'], ['supercharger', 'Supercharger']]) {
    if (!g[which].has) continue;
    const st = actor.flags?.['mech-foundry']?.boost;
    const failed = st?.key === key && !!st.failed?.[which];
    const armed = boostArmed(actor, which, key);
    const tn = boostTarget(actor, which, key);
    boosts.push({ which, label, tn, armed, failed, can: g[which].working && !armed && !failed,
      title: armed ? `${label} armed this turn` : failed ? `${label} failed this turn` : `Arm ${label} for this turn: 2D6 ≥ ${tn} (a lower roll fails)` });
  }
  const opts = (list, cur) => list.map(([value, label]) => ({ value, label, selected: String(cur ?? '') === value }));
  return {
    chips, boosts, shields, mech: actor.type === 'mech',
    edit: { masc: !!rec.masc, supercharger: !!rec.supercharger, tsm: !!rec.tsm, tc: !!rec.tc, sweeper: !!rec.sweeper, c3Network: rec.c3Network ?? '' },
    ecmOptions: opts([['', '— (or from crits)'], ['guardian', 'Guardian ECM'], ['angel', 'Angel ECM'], ['clan', 'Clan ECM'], ['watchdog', 'Watchdog CEWS']], rec.ecm),
    ecmModes: g.ecm.has ? opts([['', 'ECM'], ['eccm', 'ECCM'], ...(g.ecm.kind === 'angel' ? [['both', 'ECM and ECCM']] : [])], rec.ecmMode) : null,
    probeOptions: opts([['', '— (or from crits)'], ['beagle', 'Beagle (4)'], ['clan', 'Clan (5)'], ['bloodhound', 'Bloodhound (8)'], ['light', 'Light (3)']], rec.probe),
    c3Options: opts([['', '— (or from crits)'], ['master', 'C3 Master'], ['slave', 'C3 Slave'], ['c3i', 'C3i']], rec.c3)
  };
}
