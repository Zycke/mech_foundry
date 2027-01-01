import { leaderOut } from "../helpers/tw-leader.mjs";
import { MechFoundryUnitSheet } from "./unit-sheet.mjs";
import { actorSkillRating, INFANTRY_GUNNERY_SKILLS, INFANTRY_SKILL_BASE_TN } from "../helpers/atow-conversion.mjs";
import { fireWeapons, weaponToHitPreview } from "../helpers/tw-combat.mjs";
import { armsLines, armorKit, armorKitNames, crewedGuns, infantryWeapon, infantryWeaponNames, platoonProfile,
  BEASTS, CI_WEAPONS, MECHANIZED_TYPES, PLATOON_TYPES, attachedCarrier, attachment, beastMP, beastOf, ciDamage, ciRangeBracket, genericPlatoon, liveTroopers
} from "../helpers/tw-infantry.mjs";
import { antiMechCapability, swarmDamageBlock } from "../helpers/tw-antimech.mjs";

const opts = (map, current) => Object.entries(map).map(([key, label]) => ({ key, label, selected: key === current }));

/**
 * Conventional Infantry Actor Sheet — Foundry v14, ApplicationV2. One actor is
 * a whole platoon: its type (foot / motorized / jump / mechanized), weapon
 * type and active troopers drive its single attack (Generic Conventional
 * Infantry tables). "Generic platoon" fills troopers and MP from the table.
 *
 * @extends {MechFoundryUnitSheet}
 */
export class MechFoundryInfantrySheet extends MechFoundryUnitSheet {

  #infBound = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "unit-sheet", "mech-sheet", "infantry-sheet"],
    position: { width: 720, height: 700 }
  };

  /** @override */
  static PARTS = MechFoundryUnitSheet.unitParts('infantry');

  /** @override */
  static NEW_WEAPON = { name: '', location: 'Field gun', crew: 2, damage: 0, clusterSize: 0, rangeMin: 0, rangeS: 0, rangeM: 0, rangeL: 0, ammoType: '', ammo: 0 };

  /** @override */
  static CREW = { path: 'crew', title: 'Link Platoon Leader' };

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const sys = this.actor.system;
    const own = platoonProfile(sys), generic = sys.weaponType || 'rifleBallistic', type = own ?? generic;
    const t = sys.troopers || {};
    const value = Math.max(0, Number(t.value) || 0), max = Math.max(0, Number(t.max) || 0);
    context.platoon = {
      value, max, pct: max > 0 ? Math.round((value / max) * 100) : 0, damaged: value < max,
      mechanized: sys.platoonType === 'mechanized', wound: Number(t.wound) || 0,
      damage: ciDamage(type, liveTroopers(this.actor)),
      burst: own ? own.burst : generic === 'mg', genericLabel: CI_WEAPONS[generic], unlisted: !!own && !infantryWeapon(sys.arms.primary),
      guns: crewedGuns(this.actor).size, flame: own ? own.flame : generic === 'flamer',
      notes: own ? [`${own.name}: ${Math.round(own.per * 1000) / 1000} damage per trooper`, own.nonPen && "Can't penetrate armor: no damage except to conventional infantry", own.flame && 'Flame-based: can heat a target up instead of damaging it'].filter(Boolean)
        : generic === 'flamer' ? ['Flame-based: can heat a target up instead of damaging it'] : [],
      // As far as it reaches.
      ranges: Array.from({ length: 22 }, (_, d) => ({ d, ...ciRangeBracket(type, d) })).filter(r => r.inRange).map(({ d, mod }) => ({ d, text: `${mod >= 0 ? '+' : ''}${mod}` })),
      generic: genericPlatoon(sys),
      lines: armsLines(sys, liveTroopers(this.actor)), reach: own ? [own.rows.findLastIndex(r => r <= 0), own.rows.findLastIndex(r => r <= 2), own.rows.length - 1].join(' / ') : ''
    };
    context.techBases = opts({ is: 'Inner Sphere', clan: 'Clan' }, sys.techBase || 'is');
    context.platoonTypes = opts(PLATOON_TYPES, sys.platoonType || 'foot');
    const ride = beastOf(this.actor);
    context.beast = ride ? { ...ride, notes: [ride.burst && `In its own hex: +${ride.burst}D6 against infantry, +${ride.extra} against others`, ride.divisor > 1 && `Damage taken ÷${ride.divisor}`, ride.toHit && `${-ride.toHit} easier to hit (${ride.size})`, !ride.swarm && `No ${ride.leg ? 'swarm' : "anti-'Mech"} attacks`].filter(Boolean) } : null;
    context.beasts = opts(Object.fromEntries(Object.entries(BEASTS).map(([k, b]) => [k, b.label])), sys.beast || 'horse');
    context.swims = Number(sys.movement?.umu) > 0; context.flies = Number(sys.movement?.vtol) > 0;
    context.mechanizedTypes = opts(MECHANIZED_TYPES, sys.mechanizedType || 'tracked');
    context.weaponTypes = opts(CI_WEAPONS, generic);
    context.weaponNames = infantryWeaponNames();
    context.kitNames = armorKitNames();
    context.attackToHit = weaponToHitPreview(this.actor).platoon || null;
    context.zeroMP = !['ground', 'jump', 'vtol', 'umu'].some(k => Number(sys.movement?.[k]) > 0);

    const att = attachment(this.actor);
    if (att?.mode === 'swarm') {
      context.attached = { swarm: true, carrierName: attachedCarrier(this.actor)?.name ?? '(unit not found)', swarmBlock: swarmDamageBlock(this.actor) };
    }
    context.antiMechBlock = antiMechCapability(this.actor);

    const crew = sys.crew || {};
    const linked = crew.actorId ? game.actors.get(crew.actorId) : null;
    context.leaderNote = !linked ? null : leaderOut(linked) ? { out: true, text: `${linked.name} is out of action: the platoon fights with its own skills` } : { text: `${linked.name} is one of the troopers, and the last to fall` };
    context.crew = { name: crew.name ?? '', gunnery: crew.gunnery ?? 4, antiMech: crew.antiMech ?? 5, gunneryDerived: false };
    context.crewLinked = linked ? { id: linked.id, name: linked.name, img: linked.img } : null;
    if (linked && !leaderOut(linked)) {
      const g = actorSkillRating(linked, INFANTRY_GUNNERY_SKILLS, INFANTRY_SKILL_BASE_TN);
      if (g) Object.assign(context.crew, { gunnery: g.rating, gunneryDerived: true, gunnerySource: `${linked.name}: ${g.skillName} Lvl ${g.level}` });
    }
    return context;
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.#infBound !== this.element) {
      this._activateInfantryListeners($(this.element));
      this.#infBound = this.element;
    }
  }

  _activateInfantryListeners(html) {
    if (!this.isEditable) return;
    html.on('click', '.platoon-attack', (ev) => { ev.preventDefault(); fireWeapons(this.actor, ['platoon']); });
    html.on('click', '.generic-platoon', this._onGenericPlatoon.bind(this));
    // Animals bring their MP.
    html.on('change', '.beast-type, .platoon-type', (ev) => {
      const type = ev.currentTarget.matches('.platoon-type') ? ev.currentTarget.value : 'beast', kind = ev.currentTarget.matches('.beast-type') ? ev.currentTarget.value : this.actor.system.beast || 'horse';
      if (type !== 'beast') return;
      ev.stopPropagation();
      this.actor.update({ 'system.platoonType': 'beast', 'system.beast': kind, 'system.movement': beastMP(BEASTS[kind]) });
    });
    // A kit from the list brings its divisor.
    html.on('change', '.kit-name', (ev) => {
      const kit = armorKit(ev.currentTarget.value);
      if (!kit) return;
      ev.stopPropagation();
      const sneak = (re) => /sneak/i.test(kit.name) && re.test(kit.name);
      this.actor.update({ 'system.kit': { name: kit.name, divisor: kit.divisor, encumbering: kit.encumbering }, 'system.equipment': { sneakCamo: sneak(/camo/i), sneakIR: sneak(/\bIR\b/), sneakECM: sneak(/ECM/), dest: /\bDEST\b/i.test(kit.name) } });
    });
  }

  /** Fill troopers and MP from the Generic Conventional Infantry Units Table. */
  async _onGenericPlatoon(event) {
    event.preventDefault();
    const g = genericPlatoon(this.actor.system);
    if (!g) return;
    await this.actor.update({
      'system.troopers': { value: g.troopers, max: g.troopers, wound: 0 },
      'system.movement': { ground: g.ground, jump: g.jump }
    });
  }
}
