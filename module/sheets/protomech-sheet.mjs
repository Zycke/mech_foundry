import { MechFoundryUnitSheet } from "./unit-sheet.mjs";
import { PROTO_GUNNERY_SKILLS, PROTO_PILOTING_SKILLS } from "../helpers/atow-conversion.mjs";
import { wakeRoll } from "../helpers/tw-falls.mjs";
import {
  PROTO_LOCATIONS, isGlider, protoAttackMods, protoCrits, protoDestroyed, protoEffectiveMP, protoGone, protoStructure, protoWeaponLocation
} from "../helpers/tw-proto.mjs";

const CHASSIS = { biped: 'Biped', quad: 'Quad', glider: 'Glider' };
const ECM = { '': 'None', clan: 'Clan ECM', angel: 'Angel ECM' };
const PROBE = { '': 'None', clan: 'Clan probe', light: 'Light probe' };
const options = (table, chosen) => Object.entries(table).map(([key, label]) => ({ key, label, selected: key === (chosen ?? '') }));

/**
 * ProtoMech Actor Sheet (Foundry v14, ApplicationV2). Status shows armor,
 * structure and critical hits by location, movement, equipment and the pilot;
 * Combat the weapons; Details the maximums and biography.
 *
 * @extends {MechFoundryUnitSheet}
 */
export class MechFoundryProtoMechSheet extends MechFoundryUnitSheet {

  #bound = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "unit-sheet", "mech-sheet", "protomech-sheet"],
    position: { width: 700, height: 740 }
  };

  /** @override */
  static PARTS = MechFoundryUnitSheet.unitParts('protomech');

  /** @override */
  static CREW = { path: 'pilot', title: 'Link Pilot' };

  /** @override */
  static NEW_WEAPON = { ...MechFoundryUnitSheet.NEW_WEAPON, location: 'Torso' };

  /** @override */
  async _prepareContext(opts) {
    const context = await super._prepareContext(opts);
    const sys = this.actor.system;
    const bar = (loc) => {
      const value = Number(loc?.value) || 0, max = Number(loc?.max) || 0;
      return { value, max, pct: max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0, damaged: value < max };
    };
    context.allLocations = PROTO_LOCATIONS.map(({ key, label, crits }) => {
      const taken = protoCrits(sys, key);
      return { key, label, armor: bar(sys.armor?.[key]), structure: bar(sys.structure?.[key]), gone: protoGone(sys, key), pips: Array.from({ length: crits }, (_, i) => i < taken) };
    });
    // A location without structure isn't there (a quad's arms, no main gun).
    context.locations = context.allLocations.filter(l => l.structure.max || l.armor.max);
    const total = (kind) => {
      const t = context.allLocations.reduce((s, l) => ({ value: s.value + l[kind].value, max: s.max + l[kind].max }), { value: 0, max: 0 });
      return { ...t, damaged: t.value < t.max };
    };
    context.armorTotal = total('armor');
    context.structureTotal = total('structure');

    context.mp = protoEffectiveMP(this.actor);
    const walk = Number(sys.movement?.walk) || 0;
    context.fullRun = sys.gear?.booster ? walk * 2 : Math.ceil(walk * 1.5);
    context.glider = isGlider(this.actor);
    context.destroyed = protoDestroyed(sys);
    context.clampLost = !!sys.gear?.destroyed?.magneticClamp;
    context.meleeChoices = { '': '—', weapon: 'Melee weapon', quad: 'Quad melee system' };
    const arm = (key) => protoCrits(sys, key);
    context.effects = [
      ...protoAttackMods(this.actor).map(m => `${m.label}: +${m.value} to hit with every weapon${m.value >= 2 ? ', and nothing past medium range' : ''}`),
      ...(arm('ra') || arm('la') ? [`Arm criticals: right arm weapons +${arm('ra')}, left arm +${arm('la')}, main gun +${arm('ra') + arm('la')}${arm('ra') + arm('la') >= 4 ? ' (it can\'t fire)' : ''}`] : [])
    ];
    context.chassisOptions = options(CHASSIS, sys.chassis);
    context.ecmOptions = options(ECM, sys.gear?.ecm);
    context.probeOptions = options(PROBE, sys.gear?.probe);
    Object.assign(context, this._pilotContext(PROTO_GUNNERY_SKILLS, PROTO_PILOTING_SKILLS));
    context.weapons = context.weapons.map(w => {
      const at = protoWeaponLocation(w);
      return { ...w, locOpts: PROTO_LOCATIONS.map(l => ({ key: l.label, label: l.code, selected: l.key === at })) };
    });
    return context;
  }

  /** @override */
  _onRender(context, opts) {
    super._onRender(context, opts);
    if (this.#bound === this.element) return;
    this.#bound = this.element;
    if (!this.isEditable) return;
    const html = $(this.element);
    html.on('click', '.crit-pip', this._onCritPip.bind(this));
    html.on('click', '.wake-roll', (ev) => { ev.preventDefault(); wakeRoll(this.actor); });
    html.on('click', '.proto-structure', this._onStandardStructure.bind(this));
  }

  /** Click a critical-hit pip: that many hits, or one fewer when it was the last. */
  async _onCritPip(event) {
    event.preventDefault();
    const { loc, level } = event.currentTarget.dataset;
    const n = Number(level), now = Number(this.actor.system.crits?.[loc]) || 0;
    await this.actor.update({ [`system.crits.${loc}`]: now === n ? n - 1 : n });
  }

  /** Internal structure for the tonnage and chassis; a new, undamaged ProtoMech's current values follow. */
  async _onStandardStructure(event) {
    event.preventDefault();
    const sys = this.actor.system;
    const table = protoStructure(sys.tonnage, { quad: sys.chassis === 'quad', mainGun: Number(sys.armor?.mainGun?.max) > 0 || Number(sys.structure?.mainGun?.max) > 0 });
    const structure = Object.fromEntries(Object.entries(table).map(([key, max]) => {
      const was = sys.structure?.[key] ?? {};
      return [key, { max, value: Number(was.value) === Number(was.max) ? max : Math.min(max, Number(was.value) || 0) }];
    }));
    await this.actor.update({ 'system.structure': structure });
  }
}
