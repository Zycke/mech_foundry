import { leaderOf, leaderOut, leaderSuit } from "../helpers/tw-leader.mjs";
import { SUIT_GEAR } from "../helpers/tw-gear.mjs";
import { MechFoundryUnitSheet } from "./unit-sheet.mjs";
import { actorSkillRating, BATTLESUIT_GUNNERY_SKILLS, BATTLESUIT_ANTIMECH_SKILLS } from "../helpers/atow-conversion.mjs";
import { bombBlock, bombRacks, dropMicroBombs, jettison, vibroAttack, vibroBlock } from "../helpers/tw-battlesuit.mjs";
import { burdened, infantryMP, manipulatorCount, packsOf,
  BA_TECH, BA_WEIGHTS, MANIPULATORS, STEALTH_TYPES, attachedCarrier, attachment, baTroopers, baWeaponKind, squadSize, troopersForWrite
} from "../helpers/tw-infantry.mjs";
import { antiMechCapability, baSwarmDamage, mountCapability, riderPositions, swarmDamageBlock } from "../helpers/tw-antimech.mjs";

const opts = (map, current) => Object.entries(map).map(([key, label]) => ({ key, label: typeof label === 'string' ? label : label.label, selected: key === current }));

/**
 * Battle Armor Actor Sheet — Foundry v14, ApplicationV2. One actor is a whole
 * unit (a Squad / Point of 1–6 troopers).
 *
 * Status shows each trooper's damage track (Armor Value boxes + 1 for the
 * soldier), movement, and the crew block (Gunnery / Anti-'Mech, optionally
 * linked to a character). Combat holds the weapons table; Details the
 * construction data (armor value, manipulators, equipment).
 *
 * @extends {MechFoundryUnitSheet}
 */
export class MechFoundryBattleArmorSheet extends MechFoundryUnitSheet {

  #baBound = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "unit-sheet", "mech-sheet", "battle-armor-sheet"],
    position: { width: 700, height: 700 }
  };

  /** @override */
  static PARTS = MechFoundryUnitSheet.unitParts('battle_armor');

  /** @override */
  static CREW = { path: 'crew', title: 'Link Squad Leader' };

  /** @override */
  static NEW_WEAPON = { name: '', location: 'arm', damage: 0, clusterSize: 0, rangeMin: 0, rangeS: 0, rangeM: 0, rangeL: 0, ap: false, ammoType: '', ammo: 0 };

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const sys = this.actor.system;

    const troopers = baTroopers(this.actor);
    const head = leaderOf(this.actor), suit = leaderSuit(this.actor, troopers);
    context.leaderDown = head && leaderOut(head) ? `${head.name} is out of action: the unit fights with its own skills` : '';
    context.troopers = troopers.map((t, i) => ({
      ...t, leader: i === suit ? head.name : '',
      boxes: Array.from({ length: t.capacity }, (_, i) => ({ n: i + 1, on: i < t.damage, soldier: i === t.capacity - 1 }))
    }));
    // The default squad size is a placeholder on the field, so it follows the tech base until one is entered.
    context.squad = { size: squadSize(this.actor), entered: Number(sys.squadSize) || '', byTech: squadSize({ system: { techBase: sys.techBase } }), live: troopers.filter(t => t.alive).length, capacity: troopers[0]?.capacity ?? 1 };
    context.techBases = opts(BA_TECH, sys.techBase || 'is');
    context.weightClassOpts = opts(BA_WEIGHTS, sys.weightClass || 'medium');
    context.chassisOpts = opts({ humanoid: 'Humanoid', quad: 'Quad' }, sys.chassis || 'humanoid');
    context.manipLeft = opts(MANIPULATORS, sys.manipulators?.left || 'none');
    context.manipRight = opts(MANIPULATORS, sys.manipulators?.right || 'none');
    const gear = sys.gear ?? {}, named = (list) => ({ '': 'None', ...list });
    context.suitGear = { ecm: opts(named(SUIT_GEAR.ecm), gear.ecm ?? ''), modes: gear.ecm ? opts({ '': 'ECM', eccm: 'ECCM' }, gear.ecmMode ?? '') : null, probe: opts(named(SUIT_GEAR.probe), gear.probe ?? ''), c3: opts(named(SUIT_GEAR.c3), gear.c3 ?? ''), network: gear.c3 ? { name: gear.c3Network ?? '' } : null };
    context.stealthOpts = opts(STEALTH_TYPES, sys.equipment?.stealth || 'none');
    context.equipment = sys.equipment || {};
    context.move = sys.movement || {};
    context.weapons = context.weapons.map(w => ({
      ...w,
      kind: baWeaponKind(w),
      locOpts: opts({ arm: 'Arm', body: 'Body', turret: 'Turret' }, w.location || 'arm')
    }));

    // Swarming / riding, and anti-'Mech capability.
    const att = attachment(this.actor);
    if (att && att.mode !== 'inside') {
      const carrier = attachedCarrier(this.actor);
      context.attached = {
        swarm: att.mode === 'swarm', ride: att.mode === 'ride', carrierName: carrier?.name ?? '(unit not found)',
        swarmBlock: att.mode === 'swarm' ? swarmDamageBlock(this.actor) : null,
        swarmDamage: att.mode === 'swarm' ? baSwarmDamage(this.actor).damage : 0,
        positions: att.mode === 'ride' ? riderPositions(this.actor, carrier) : null
      };
    }
    context.antiMechBlock = antiMechCapability(this.actor);
    context.mpNotes = infantryMP(this.actor).notes;
    context.canJettison = packsOf(this.actor).length > 0 || burdened(this.actor);
    context.hasBombs = bombRacks(this.actor).length > 0;
    context.bombBlock = context.hasBombs ? bombBlock(this.actor) : null;
    context.hasVibro = manipulatorCount(this.actor, 'vibroClaw') > 0;
    context.vibroBlock = vibroBlock(this.actor);
    context.mountBlock = mountCapability(this.actor);

    // Crew block + optional link (Gunnery / Anti-'Mech).
    const crew = sys.crew || {};
    const linked = crew.actorId ? game.actors.get(crew.actorId) : null;
    context.crew = { name: crew.name ?? '', gunnery: crew.gunnery ?? 4, antiMech: crew.antiMech ?? 5, gunneryDerived: false, antiMechDerived: false };
    context.crewLinked = linked ? { id: linked.id, name: linked.name, img: linked.img } : null;
    if (linked && !leaderOut(linked)) {
      const g = actorSkillRating(linked, BATTLESUIT_GUNNERY_SKILLS);
      const a = actorSkillRating(linked, BATTLESUIT_ANTIMECH_SKILLS);
      if (g) Object.assign(context.crew, { gunnery: g.rating, gunneryDerived: true, gunnerySource: `${linked.name}: ${g.skillName} Lvl ${g.level}` });
      if (a) Object.assign(context.crew, { antiMech: a.rating, antiMechDerived: true, antiMechSource: `${linked.name}: ${a.skillName} Lvl ${a.level}` });
    }
    return context;
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.#baBound !== this.element) {
      this._activateBattleArmorListeners($(this.element));
      this.#baBound = this.element;
    }
  }

  _activateBattleArmorListeners(html) {
    if (!this.isEditable) return;
    html.on('click', '.trooper-box', this._onTrooperBox.bind(this));
    html.on('click', '.vibro-attack', (ev) => { ev.preventDefault(); vibroAttack(this.actor); });
    html.on('click', '.micro-bombs', (ev) => { ev.preventDefault(); dropMicroBombs(this.actor); });
    html.on('click', '.jettison', (ev) => { ev.preventDefault(); jettison(this.actor); });
  }

  /**
   * Click a damage box: mark damage up to it (clicking the last marked box
   * clears it). The last box of each track is the soldier inside.
   */
  async _onTrooperBox(event) {
    event.preventDefault();
    const idx = parseInt(event.currentTarget.dataset.trooper) - 1;
    const box = parseInt(event.currentTarget.dataset.box);
    await this._queueWrite(async () => {
      const troopers = baTroopers(this.actor);
      const t = troopers[idx];
      if (!t) return;
      t.damage = t.damage === box ? box - 1 : box;
      await this.actor.update({ 'system.troopers': troopersForWrite(troopers) });
    });
  }
}
