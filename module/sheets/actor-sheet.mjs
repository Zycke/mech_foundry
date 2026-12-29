import { ScrollKeeperMixin } from "./scroll-keeper.mjs";
import { MechFoundryActor } from '../documents/actor.mjs';
import { OpposedRollHelper } from '../helpers/opposed-rolls.mjs';
import { ItemEffectsHelper } from '../helpers/effects-helper.mjs';
import { writePatient } from '../helpers/gm-relay.mjs';
import { MechFoundryItem } from '../documents/item.mjs';
import { CharacterWizard } from '../apps/character-wizard.mjs';
import { ShopApplication } from '../apps/shop.mjs';

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/** User-typed text (names) made safe to put into dialog and chat HTML. */
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));

const signed = (n) => `${n >= 0 ? '+' : ''}${n}`;

/** Item types these sheets show. Any other type would sit on the actor unseen. */
const SHEET_ITEM_TYPES = new Set(['skill', 'trait', 'weapon', 'armor', 'electronics', 'healthcare', 'prosthetics',
  'drugpoison', 'vehicle', 'fuel', 'supplies', 'ammo', 'activeEffect']);

/** Status checkboxes that other code also changes (damage sets some of them). */
const STATUS_FIELDS = ['bleeding', 'stun', 'unconscious', 'criticallyInjured', 'stabilized', 'dying'];

/**
 * Actor sheet for characters and NPCs (Foundry v14 ApplicationV2).
 *
 * First-pass V2 migration: the class scaffolding (options, parts, context,
 * drag/drop) is V2, but the large body of jQuery event handlers is reused
 * verbatim via `_activateSheetListeners` inside `_onRender`. Converting those to
 * V2 `actions` is a later cleanup.
 *
 * @extends {ActorSheetV2}
 */
export class MechFoundryActorSheet extends ScrollKeeperMixin(HandlebarsApplicationMixin(ActorSheetV2)) {

  /** Active tab id, preserved across submitOnChange re-renders. */
  #activeTab = null;
  #dragDrop;
  /** The frame element the delegated listeners are currently bound to. */
  #boundElement = null;

  constructor(options = {}) {
    super(options);
    this.#dragDrop = this.#createDragDropHandlers();
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor"],
    position: { width: 850, height: 750 },
    tag: "form",
    form: { submitOnChange: true, closeOnSubmit: false },
    window: { resizable: true },
    actions: {
      editImage: MechFoundryActorSheet._onEditImage,
      launchWizard: MechFoundryActorSheet._onLaunchWizard,
      openShop: MechFoundryActorSheet._onOpenShop
    },
    dragDrop: [{ dragSelector: ".item", dropSelector: null }]
  };

  /** @override — add a "Character Builder" control for player characters. */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if (this.actor.type === 'character' && this.isEditable) {
      controls.push({
        icon: 'fa-solid fa-hat-wizard',
        label: 'MECHFOUNDRY.WizardTitle',
        action: 'launchWizard'
      });
      controls.push({
        icon: 'fa-solid fa-cart-shopping',
        label: 'MECHFOUNDRY.ShopTitle',
        action: 'openShop'
      });
    }
    return controls;
  }

  /** Open the step-by-step character-creation wizard for this actor. */
  static _onLaunchWizard() {
    if (!this.isEditable) return;
    new CharacterWizard({ actor: this.actor }).render(true);
  }

  /** Open the equipment shop bound to this actor. */
  static _onOpenShop() {
    if (!this.isEditable) return;
    new ShopApplication({ actor: this.actor }).render(true);
  }

  /**
   * @override — C-Bills is a comma-formatted text field for readability; strip
   * the separators back to a plain number before it is written to the actor.
   * Text that isn't a number, and damage above capacity, keep the old value.
   */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    const sys = data.system;
    if (!sys) return data;
    const field = (name) => form.elements[`system.${name}`];

    if (typeof sys.cbills === 'string') {
      const n = Number(sys.cbills.replace(/[,\s]/g, ''));
      if (Number.isFinite(n)) sys.cbills = n;
      else {
        ui.notifications.warn(`"${sys.cbills}" is not a number of C-Bills.`);
        delete sys.cbills;
        field('cbills').value = field('cbills').defaultValue;
      }
    }

    for (const [key, label] of [['damage', 'Standard Damage'], ['fatigue', 'Fatigue']]) {
      const input = field(`${key}.value`);
      if (!input || !sys[key] || input.value === input.defaultValue) continue;
      if (input.max !== '' && sys[key].value > Number(input.max)) {
        ui.notifications.error(`${label} cannot exceed maximum of ${input.max}!`);
        delete sys[key].value;
        input.value = input.defaultValue;
      } else if (!(sys[key].value > 0)) sys[key].value = 0; // blank or negative
    }

    // Write a status only when its box was clicked: some are derived, and a
    // change of damage in the same submission may set them.
    for (const key of STATUS_FIELDS) {
      const box = field(key);
      if (box && box.checked === box.defaultChecked) delete sys[key];
    }
    return data;
  }

  /** Placeholder; real template chosen per actor type in _configureRenderParts. */
  static PARTS = {
    form: { template: "systems/mech-foundry/templates/actor/actor-character-sheet.hbs" }
  };

  /** @override */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    const view = this.actor.limited ? 'limited' : this.actor.type;
    parts.form = { template: `systems/mech-foundry/templates/actor/actor-${view}-sheet.hbs` };
    return parts;
  }

  /* -------------------------------------------- */
  /*  Image action                                */
  /* -------------------------------------------- */

  static async _onEditImage(event, target) {
    const attr = target.dataset.edit || "img";
    const current = foundry.utils.getProperty(this.document, attr);
    const fp = new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current,
      callback: (path) => this.document.update({ [attr]: path })
    });
    return fp.browse();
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
    if (el.classList.contains("inventory-header")) return;
    const itemId = el.dataset.itemId || el.closest("[data-item-id]")?.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : null;
    if (!item) return;
    event.dataTransfer.setData("text/plain", JSON.stringify(item.toDragData()));
  }

  _onDragOver(event) {}

  async _onDrop(event) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    const allowed = Hooks.call("dropActorSheetData", this.actor, this, data);
    if (allowed === false) return;
    switch (data.type) {
      case "Item": return this._onDropItem(event, data);
      case "Folder": return this._onDropFolder(event, data);
    }
  }

  /** Add every item of a dropped item folder. */
  async _onDropFolder(event, data) {
    if (!this.actor.isOwner) return;
    const folder = await Folder.implementation.fromDropData(data);
    if (folder?.type !== "Item") return;
    // A compendium folder lists index entries, not items.
    const items = await Promise.all(folder.contents.map(i => i.toObject ? i : fromUuid(i.uuid)));
    return this._onDropItemCreate(items.filter(Boolean).map(i => i.toObject()));
  }

  /**
   * Reorder an item within the same actor.
   * @param {DragEvent} event
   * @param {object} itemData
   */
  _onSortItem(event, itemData) {
    const items = this.actor.items;
    const source = items.get(itemData._id);
    const dropTarget = event.target.closest(".item[data-item-id]");
    if (!dropTarget) return;
    const target = items.get(dropTarget.dataset.itemId);
    if (!target || source.id === target.id) return;

    const siblings = [];
    for (const el of dropTarget.parentElement.children) {
      const sid = el.dataset.itemId;
      if (sid && sid !== source.id && items.has(sid)) siblings.push(items.get(sid));
    }

    const sortUpdates = foundry.utils.performIntegerSort(source, { target, siblings });
    const updateData = sortUpdates.map(u => ({ _id: u.target.id, sort: u.update.sort }));
    return this.actor.updateEmbeddedDocuments("Item", updateData);
  }

  /* -------------------------------------------- */
  /*  XP Cost Tables (A Time of War)              */
  /* -------------------------------------------- */

  /**
   * Attribute / skill XP math is owned by the MechFoundryActor document so the
   * sheet, the character-creation builder, and roll logic all share one source
   * of truth (see actor.mjs: ATTRIBUTE_XP_PER_POINT, SKILL_XP_COSTS, and the
   * get*FromXP / get*NextCost statics). These thin wrappers preserve the sheet's
   * historical method names for existing call sites and templates.
   */

  static getAttributeNextCost(currentScore) {
    return MechFoundryActor.getAttributeNextCost(currentScore, 10);
  }

  static getAttributeScoreFromXP(xp) {
    return MechFoundryActor.getAttributeScoreFromXP(xp);
  }

  static getSkillLevelFromXP(xp) {
    return MechFoundryActor.getSkillLevelFromXP(xp);
  }

  static getSkillNextCost(currentLevel) {
    const lvl = Number(currentLevel);
    if (!Number.isFinite(lvl) || lvl >= 10) return 0;
    return MechFoundryActor.SKILL_XP_COSTS[lvl + 1] ?? 0;
  }

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    // Limited permission shows only the portrait and name.
    if (this.actor.limited) return { actor: this.actor };

    const context = {
      editable: this.isEditable,
      actor: this.actor,
      document: this.document,
      system: this.document.toObject(false).system,
      isGM: game.user.isGM
    };

    // Prepare XP costs for attributes
    context.xpCosts = this._prepareXPCosts(context.system);

    // Prepare character data and items
    this._prepareItems(context);

    // Enrich biography
    context.enrichedBiography = await foundry.applications.ux.TextEditor.implementation.enrichHTML(
      this.actor.system.biography,
      { secrets: this.document.isOwner, relativeTo: this.actor }
    );

    // Read-only summary of a character-wizard build (if this actor was created
    // or rebuilt through the wizard).
    context.creation = this.actor.getFlag('mech-foundry', 'creation') || null;
    context.creationCards = this._prepareCreationCards(context.creation);

    return context;
  }

  /**
   * Group a creation snapshot's modules into per-stage cards for the biography
   * tab (replaces the old flat text list). Returns [] when the actor was not
   * built through the wizard.
   * @param {Object|null} creation The stored `creation` flag
   * @returns {Array<{stage:number,label:string,modules:Array}>}
   */
  _prepareCreationCards(creation) {
    if (!creation?.modules?.length) return [];
    const STAGE_LABELS = {
      0: 'Affiliation', 1: 'Early Childhood', 2: 'Late Childhood',
      3: 'Higher Education', 4: 'Real Life'
    };
    const byStage = new Map();
    for (const m of creation.modules) {
      const stage = Number(m.stage) || 0;
      if (!byStage.has(stage)) byStage.set(stage, []);
      byStage.get(stage).push({ name: m.name, xp: Number(m.xp) || 0 });
    }
    return [...byStage.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([stage, modules]) => ({
        stage,
        label: STAGE_LABELS[stage] || `Stage ${stage}`,
        modules
      }));
  }

  /**
   * Prepare XP cost data for the template
   * @param {Object} systemData The actor's system data
   * @returns {Object} XP costs object
   */
  _prepareXPCosts(systemData) {
    const xpCosts = {
      attributeNext: {}
    };

    // Calculate next level cost for each attribute
    for (const [key, attr] of Object.entries(systemData.attributes || {})) {
      xpCosts.attributeNext[key] = MechFoundryActorSheet.getAttributeNextCost(attr.value);
    }

    return xpCosts;
  }

  /**
   * Organize and classify Items for sheets
   * @param {Object} context The actor data context
   */
  _prepareItems(context) {
    // Initialize containers
    const skills = [];
    const traits = [];
    const weapons = [];
    const armor = [];
    const activeEffects = [];

    // Initialize inventory categories
    const inventory = {
      armor: [],
      weapons: [],
      electronics: [],
      healthcare: [],
      prosthetics: [],
      drugpoisons: [],
      vehicles: [],
      fuel: [],
      gear: [],
      ammo: [],
      other: [] // items of types this sheet has no list for, so they can still be removed
    };

    // Get items directly from the actor and convert to plain objects
    // In Foundry v11+, we need to explicitly get items from the actor
    const items = this.actor.items.map(i => {
      const itemData = i.toObject(false);
      itemData._id = i.id; // Ensure _id is set for template data-item-id attributes
      return itemData;
    }).sort((a, b) => (a.sort || 0) - (b.sort || 0));

    // Iterate through items, allocating to containers
    for (let i of items) {
      i.img = i.img || Item.DEFAULT_ICON;
      i.canEquip = MechFoundryItem.EQUIPPABLE_TYPES.includes(i.type);

      // Calculate effective skill level (with link modifiers baked in)
      if (i.type === 'skill') {
        // Calculate skill level from XP (using Standard rate)
        const calculatedLevel = MechFoundryActorSheet.getSkillLevelFromXP(i.system.xp || 0);
        i.system.level = calculatedLevel;

        // Calculate next level cost
        i.nextLevelCost = MechFoundryActorSheet.getSkillNextCost(calculatedLevel);

        // Calculate total link modifier for display
        let totalLinkMod = 0;
        if (i.system.linkedAttribute1) {
          const attr = context.system.attributes[i.system.linkedAttribute1];
          if (attr) totalLinkMod += attr.linkMod || 0;
        }
        if (i.system.linkedAttribute2) {
          const attr = context.system.attributes[i.system.linkedAttribute2];
          if (attr) totalLinkMod += attr.linkMod || 0;
        }
        i.totalLinkMod = totalLinkMod;
        i.effectiveLevel = calculatedLevel + totalLinkMod;
        skills.push(i);
      }
      else if (i.type === 'trait') {
        // Calculate trait XP cost from TP (Trait Points)
        // Positive traits cost XP, negative traits give XP back
        const tp = Math.abs(i.system.cost || 0);
        i.xpCost = tp * 100; // 100 XP per Trait Point

        // Expandable detail: the trait's own description (falling back to the
        // canonical ATOW summary) plus what its current rank/TP means.
        const cfg = game.mechfoundry?.config || {};
        const baseName = String(i.name).split('/')[0].trim();
        const meta = (cfg.traitsList || []).find(t => t.name === baseName);
        const stored = (i.system.description || '').trim();
        // Auto-generated short form written by earlier seeds/grants; if the item
        // still carries that (or nothing), upgrade it to the richer longDesc.
        const autoShort = meta ? `<p>${meta.desc}</p>` : '';
        let descHTML;
        if (meta?.longDesc && (!stored || stored === autoShort)) {
          descHTML = meta.longDesc;
        } else if (stored) {
          descHTML = stored;
        } else {
          const summary = (cfg.traitDescriptions || {})[baseName] || meta?.desc || '';
          descHTML = summary ? `<p>${summary}</p>` : '<p><em>No description recorded for this trait.</em></p>';
        }
        const level = Number(i.system.cost) || 0;
        i.detail = {
          descHTML: foundry.utils.cleanHTML(descHTML),
          level,
          levelSigned: `${level > 0 ? '+' : ''}${level}`,
          range: meta?.tp ? `${meta.tp} TP` : '',
          typeLabel: meta?.type
            ? meta.type.charAt(0).toUpperCase() + meta.type.slice(1)
            : (i.system.traitType === 'negative' ? 'Negative' : 'Positive'),
          // For flexible traits the sign of the rank flips benefit ↔ penalty.
          rankNote: level === 0 ? 'Not yet ranked.'
            : (level > 0 ? 'A beneficial rank (higher is stronger).'
                         : 'A detrimental rank (more negative is worse).')
        };
        traits.push(i);
      }
      else if (i.type === 'weapon') {
        // Add loaded ammo data for display
        if (i.system.loadedAmmo || i.system.loadedAmmoName) {
          const loadedAmmoItem = i.system.loadedAmmo ? this.actor.items.get(i.system.loadedAmmo) : null;
          if (loadedAmmoItem) {
            i.loadedAmmoData = loadedAmmoItem.toObject(false);
            i.isEnergyWeapon = loadedAmmoItem.system.ammoCategory === 'energy';
            // Calculate shots remaining for energy weapons
            if (i.isEnergyWeapon && i.system.pps > 0) {
              i.shotsRemaining = Math.floor(loadedAmmoItem.system.quantity.value / i.system.pps);
            }
            // Calculate effective stats (modified by ammo)
            const effectiveStats = this.actor.getWeaponEffectiveStats(i._id);
            if (effectiveStats) {
              i.effectiveAp = effectiveStats.ap;
              i.effectiveApFactor = effectiveStats.apFactor;
              i.effectiveBd = effectiveStats.bd;
              i.effectiveBdFactor = effectiveStats.bdFactor;
              // Check if stats are modified from base
              i.hasModifiedStats = (effectiveStats.ap !== i.system.ap ||
                                   effectiveStats.apFactor !== i.system.apFactor ||
                                   effectiveStats.bd !== i.system.bd ||
                                   effectiveStats.bdFactor !== i.system.bdFactor);
            }
          } else if (i.system.loadedAmmoName) {
            // Fallback: use stored ammo info when item doesn't exist
            i.loadedAmmoData = {
              name: i.system.loadedAmmoName,
              system: {
                ammoCategory: i.system.loadedAmmoCategory,
                quantity: { value: i.system.ammo?.value || 0, max: i.system.ammo?.max || 0 }
              }
            };
            i.isEnergyWeapon = i.system.loadedAmmoCategory === 'energy';
          }
        }
        // Carries its own ammunition (bows, tranq guns): no ammo item to load.
        i.selfContained = !i.system.ammoType && i.system.ammo?.max > 0;
        weapons.push(i);
        inventory.weapons.push(i);
      }
      else if (i.type === 'armor') {
        // Calculate current BAR values (after armor damage)
        const armorDamage = i.system.armorDamage || 0;
        const maxBar = i.system.bar || { m: 0, b: 0, e: 0, x: 0 };
        i.currentBar = {
          m: Math.max(0, (maxBar.m || 0) - armorDamage),
          b: Math.max(0, (maxBar.b || 0) - armorDamage),
          e: Math.max(0, (maxBar.e || 0) - armorDamage),
          x: Math.max(0, (maxBar.x || 0) - armorDamage)
        };
        i.isDamaged = armorDamage > 0;
        i.armorDamage = armorDamage;

        armor.push(i);
        inventory.armor.push(i);
      }
      else if (i.type === 'vehicle') {
        inventory.vehicles.push(i);
      }
      else if (i.type === 'electronics') {
        inventory.electronics.push(i);
      }
      else if (i.type === 'healthcare') {
        inventory.healthcare.push(i);
      }
      else if (i.type === 'prosthetics') {
        inventory.prosthetics.push(i);
      }
      else if (i.type === 'drugpoison') {
        inventory.drugpoisons.push(i);
      }
      else if (i.type === 'fuel') {
        inventory.fuel.push(i);
      }
      else if (i.type === 'supplies') {
        inventory.gear.push(i);
      }
      else if (i.type === 'ammo') {
        // Add isFull flag for stacking display
        i.isFull = i.system.quantity.value === i.system.quantity.max;
        i.loadedInWeaponName = this.actor.getWeaponHolding(this.actor.items.get(i._id))?.name;
        inventory.ammo.push(i);
      }
      else if (i.type === 'activeEffect') {
        activeEffects.push(i);
      }
      else inventory.other.push(i);
    }

    // Sort skills alphabetically
    skills.sort((a, b) => a.name.localeCompare(b.name));

    // Assign to context
    context.skills = skills;
    context.traits = traits;
    context.weapons = weapons;
    context.armor = armor;

    // Filter equipped items for combat tab
    // weapons/armor here are plain objects (toObject), so check carryStatus
    // directly rather than the document's isEquipped getter.
    context.equippedWeapons = weapons.filter(w => w.system.carryStatus === 'equipped');
    context.equippedArmor = armor.filter(a => a.system.carryStatus === 'equipped');

    // Protection per body part: the best layer counts, as in combat (getBAR)
    context.totalArmor = this._calculateTotalArmor(context.equippedArmor);

    // Weight and encumbrance are derived on the actor, where they limit movement.
    inventory.hasItems = Object.values(inventory)
      .some(arr => Array.isArray(arr) && arr.length > 0);
    inventory.encumbrance = context.system.encumbrance ?? {};
    inventory.totalWeight = (inventory.encumbrance.carriedWeight ?? 0).toFixed(1);
    // Everything but weapons, armor and ammunition in one list (NPC sheet).
    inventory.misc = ['electronics', 'healthcare', 'prosthetics', 'drugpoisons', 'gear', 'vehicles', 'fuel', 'other'].flatMap(k => inventory[k]);

    context.inventory = inventory;

    // Calculate highest equipped BAR (M type as default)
    context.equippedBAR = armor
      .filter(a => a.system.carryStatus === 'equipped')
      .reduce((max, a) => Math.max(max, a.currentBar.m), 0);

    // Add active effects - split into categories
    context.activeEffects = activeEffects;

    // Separate activeEffects into persistent and continuous damage
    context.persistentEffects = activeEffects.filter(e =>
      e.system.effectType !== 'continuous_damage'
    );
    context.continuousDamageEffects = activeEffects.filter(e =>
      e.system.effectType === 'continuous_damage'
    );

    // Get item-based effects from equipped items (including inactive toggleable ones)
    context.itemBasedEffects = ItemEffectsHelper.getAllEquippedItemEffects(this.actor);

    // Get toggleable effects for Combat tab
    context.toggleableEffects = context.itemBasedEffects.filter(e => e.isToggleable);
    context.hasToggleableEffects = context.toggleableEffects.length > 0;

    // Calculate active modifiers summary for display
    const activeModifiersSummary = [];

    // Add modifiers from persistent Active Effects
    for (const effect of activeEffects) {
      if (effect.system.active && effect.system.effectType === 'persistent') {
        // Ensure persistentModifiers is an array (may be {} from old data)
        const modifiers = Array.isArray(effect.system.persistentModifiers)
          ? effect.system.persistentModifiers
          : [];
        for (const mod of modifiers) {
          let targetLabel = mod.target;
          if (mod.targetType === 'attribute') {
            targetLabel = String(mod.target ?? '').toUpperCase();
          } else if (mod.targetType === 'movement') {
            targetLabel = String(mod.target ?? '').capitalize();
          }
          const isMultiplicative = mod.operation === 'multiply';
          activeModifiersSummary.push({
            target: targetLabel,
            value: mod.value,
            source: effect.name,
            targetType: mod.targetType,
            isMultiplicative: isMultiplicative,
            effectSource: 'activeEffect'
          });
        }
      }
    }

    // Add modifiers from active item-based effects
    const activeItemEffects = ItemEffectsHelper.getEquippedItemEffects(this.actor);
    for (const effect of activeItemEffects) {
      let targetLabel = effect.effectType;
      let value = effect.value || 0;

      // Format combat effect labels
      if (effect.effectType.includes('attack_bonus')) {
        targetLabel = effect.effectType.replace('_', ' ').replace('attack bonus', 'Attack');
      } else if (effect.effectType.includes('damage_bonus')) {
        targetLabel = effect.effectType.replace('_', ' ').replace('damage bonus', 'Damage');
      } else if (effect.effectType === 'attribute_bonus') {
        targetLabel = (effect.target || '').toUpperCase();
      } else if (effect.effectType === 'movement_bonus') {
        targetLabel = (effect.target || '').charAt(0).toUpperCase() + (effect.target || '').slice(1);
      } else if (effect.effectType === 'skill_bonus') {
        targetLabel = effect.target || 'Skill';
      } else if (effect.effectType.startsWith('vision_')) {
        targetLabel = 'Vision: ' + effect.effectType.replace('vision_', '');
        value = effect.value + 'm';
      }

      activeModifiersSummary.push({
        target: targetLabel,
        value: value,
        source: effect.name || effect.sourceItemName,
        effectSource: 'itemEffect',
        isToggleable: effect.isToggleable
      });
    }

    context.activeModifiersSummary = activeModifiersSummary;
    context.hasActiveModifiers = activeModifiersSummary.length > 0;
  }

  /**
   * Protection per body part from equipped armor. Layers don't add up: for each
   * damage type the highest current BAR covering the location applies.
   * @param {Array} equippedArmor Array of equipped armor items
   * @returns {Object} Armor values per location
   */
  _calculateTotalArmor(equippedArmor) {
    const totalArmor = {};
    for (const location of ['head', 'torso', 'arms', 'legs']) {
      const layers = equippedArmor.filter(a => a.system.coverage?.[location]);
      const best = (type) => Math.max(0, ...layers.map(a => a.currentBar[type]));
      totalArmor[location] = { m: best('m'), b: best('b'), e: best('e'), x: best('x'), isDamaged: layers.some(a => a.isDamaged) };
    }
    return totalArmor;
  }

  /* -------------------------------------------- */

  /** @override */
  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    // Apply the per-type class the CSS targets (.character-sheet / .npc-sheet)
    this.element.classList.add(`${this.actor.type}-sheet`);
    // Bind the delegated jQuery listeners once per frame element. The frame is
    // reused across in-place re-renders but recreated after close/reopen, so
    // track the element rather than a one-time boolean.
    if (this.#boundElement !== this.element) {
      this._activateSheetListeners($(this.element));
      this.#boundElement = this.element;
    }
    // Tabs and drag/drop must (re)bind against freshly rendered content each render.
    this._applyActiveTab();
    this.#dragDrop.forEach((d) => d.bind(this.element));
  }

  /**
   * Apply/restore the active tab and (re)bind tab clicks. Uses onclick assignment
   * so repeated renders don't stack handlers.
   */
  _applyActiveTab() {
    const navs = this.element.querySelectorAll(".sheet-tabs .item[data-tab]");
    const bodies = this.element.querySelectorAll(".sheet-body .tab[data-tab]");
    if (!navs.length || !bodies.length) return;

    if (!this.#activeTab || ![...bodies].some(b => b.dataset.tab === this.#activeTab)) {
      this.#activeTab = bodies[0].dataset.tab;
    }

    for (const n of navs) {
      n.classList.toggle("active", n.dataset.tab === this.#activeTab);
      n.onclick = (ev) => { ev.preventDefault(); this.#activeTab = n.dataset.tab; this._applyActiveTab(); };
    }
    for (const b of bodies) {
      b.classList.toggle("active", b.dataset.tab === this.#activeTab);
    }
  }

  /** Bind once per frame. Editing handlers check permission when used, as ownership can change while the sheet is open. */
  _activateSheetListeners(html) {
    const edit = (handler) => (ev) => { if (this.isEditable) return handler.call(this, ev); };

    html.on('click', '.item-edit', (ev) => this._itemOf(ev.currentTarget)?.sheet.render(true));

    // Click a trait name to expand/collapse its description + current-rank detail.
    html.on('click', '.trait-toggle', (ev) => {
      const id = ev.currentTarget.dataset.traitId;
      const detail = this.element.querySelector(`.trait-detail-row[data-detail-for="${id}"]`);
      if (!detail) return;
      const nowHidden = detail.classList.toggle('hidden');
      const caret = ev.currentTarget.querySelector('.trait-caret');
      caret?.classList.toggle('fa-caret-down', !nowHidden);
      caret?.classList.toggle('fa-caret-right', nowHidden);
    });

    // Items
    html.on('click', '.item-create', edit(this._onItemCreate));
    html.on('click', '.item-delete', edit(this._onItemDelete));
    html.on('click', '.add-inventory-item', edit(this._onAddInventoryItem));
    html.on('click', '.carry-status-toggle', edit(this._onCarryStatusToggle));
    html.on('click', '.armor-toggle', edit(this._onArmorToggle));
    html.on('click', '.armor-repair', edit(this._onArmorRepair));

    // Rolls
    html.on('click', '.skill-roll', edit(this._onSkillRoll));
    html.on('click', '.attribute-roll', edit(this._onAttributeRoll));
    html.on('click', '.weapon-attack-roll', edit(this._onWeaponAttack));
    html.on('click', '.burn-edge', edit(this._onBurnEdge));

    // Weapon ammo management
    html.on('click', '.weapon-reload', edit(this._onWeaponReload));
    html.on('click', '.weapon-unload', edit(this._onWeaponUnload));
    html.on('click', '.ammo-load-into-weapon', edit(this._onAmmoLoadIntoWeapon));

    // XP input field changes (characters), skill level (NPCs)
    html.on('change', '.attr-xp-input', edit(this._onAttributeXPChange));
    html.on('change', '.skill-xp-input', edit(this._onSkillXPChange));
    html.on('change', '.trait-xp-input', edit(this._onTraitXPChange));
    html.on('change', '.skill-level-input', edit(this._onSkillLevelChange));

    // Conditions and medical care
    html.on('click', '.clear-stun', edit(this._onClearStun));
    html.on('click', '.recover-fatigue', edit(this._onRecoverFatigue));
    html.on('click', '.consciousness-check', edit(this._onConsciousnessCheck));
    html.on('click', '.condition-box', edit(this._onConditionBoxClick));
    html.on('click', '.first-aid', edit(this._onFirstAid));
    html.on('click', '.stabilize-patient', edit(this._onStabilize));
    html.on('click', '.surgery', edit(this._onSurgery));
    html.on('click', '.heal-wound', edit(this._onHealWound));
    html.on('click', '.add-wound', edit(this._onAddWound));

    // Effects
    html.on('change', '.effect-toggle', edit(this._onEffectToggle));
    html.on('change', '.item-effect-toggle', edit(this._onItemEffectToggle));

    // Drag-out of items is handled by the V2 DragDrop set up in the constructor.
  }

  /** The item a control belongs to: its own data-item-id, else its row's. */
  _itemOf(el) {
    return this.actor.items.get(el.dataset.itemId || el.closest('.item[data-item-id]')?.dataset.itemId);
  }

  /** Delete an item after confirmation. */
  async _onItemDelete(event) {
    event.preventDefault();
    const item = this._itemOf(event.currentTarget);
    if (!item) return;
    const ok = await DialogV2.confirm({
      window: { title: `Delete ${item.name}` },
      content: `<p>Delete <strong>${esc(item.name)}</strong>?${item.system.xp ? ` The ${item.system.xp} XP invested in it is not refunded.` : ''}</p>`,
      rejectClose: false
    });
    if (ok) await item.delete();
  }

  /**
   * Handle creating a new Owned Item for the actor
   * @param {Event} event The originating click event
   * @private
   */
  async _onItemCreate(event) {
    event.preventDefault();
    const header = event.currentTarget;
    const type = header.dataset.type;

    const name = `New ${type.capitalize()}`;
    const itemData = {
      name: name,
      type: type,
      system: {}
    };

    // Set default values for activeEffect items
    if (type === 'activeEffect') {
      itemData.name = "New Effect";
      itemData.system = {
        active: true,
        effectType: 'persistent',
        continuousDamage: { standardDamage: 0, fatigueDamage: 0 },
        persistentModifiers: []
      };
    }

    return await Item.create(itemData, { parent: this.actor });
  }

  /**
   * Handle skill rolls
   * @param {Event} event The originating click event
   * @private
   */
  async _onSkillRoll(event) {
    event.preventDefault();
    const element = event.currentTarget;
    const itemId = element.closest('.item').dataset.itemId;
    const skill = this.actor.items.get(itemId);
    if (!skill) return;

    // Check for selected target
    const target = OpposedRollHelper.getTarget();
    const hasTarget = !!target;
    const targetName = target?.name || '';

    // Build target section
    let targetHtml = '';
    if (hasTarget) {
      targetHtml = `
        <div class="form-group target-info">
          <label>Target: <strong>${esc(targetName)}</strong></label>
        </div>
        <hr/>
      `;
    }

    const dialogContent = `
      <form class="skill-roll-dialog">
        <div class="form-group">
          <label>Skill: <strong>${esc(skill.name)}</strong></label>
        </div>
        <div class="form-group">
          <label>Target Number: <strong>${skill.system.targetNumber || 7}</strong></label>
        </div>
        <hr/>
        ${targetHtml}
        <div class="form-group">
          <label>Modifier</label>
          <input type="number" name="modifier" value="0"/>
        </div>
      </form>
    `;

    new Dialog({
      title: `${skill.name} Skill Check`,
      content: dialogContent,
      buttons: {
        roll: {
          icon: '<i class="fas fa-dice"></i>',
          label: "Roll",
          callback: async (html) => {
            const modifier = parseInt(html.find('[name="modifier"]').val()) || 0;
            await this.actor.rollSkill(itemId, { modifier });
          }
        },
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel"
        }
      },
      default: "roll"
    }).render(true);
  }

  /**
   * Handle attribute roll clicks
   * @param {Event} event The originating click event
   * @private
   */
  async _onAttributeRoll(event) {
    event.preventDefault();
    const element = event.currentTarget;
    const attributeKey = element.dataset.attribute;
    const double = event.shiftKey; // Shift+click: start with a double check

    // Check for selected target
    const target = OpposedRollHelper.getTarget();
    const hasTarget = !!target;
    const targetName = target?.name || '';

    // Build target section
    let targetHtml = '';
    if (hasTarget) {
      targetHtml = `
        <div class="form-group target-info">
          <label>Target: <strong>${esc(targetName)}</strong></label>
        </div>
        <hr/>
      `;
    }

    // Build attribute options for double check
    const attributes = Object.keys(this.actor.system.attributes);
    const attr2Options = attributes
      .filter(a => a !== attributeKey)
      .map(a => `<option value="${a}">${a.toUpperCase()}</option>`)
      .join('');

    const content = `
      <form class="attribute-roll-dialog">
        <div class="form-group">
          <label>Attribute: <strong>${attributeKey.toUpperCase()}</strong></label>
        </div>
        <hr/>
        ${targetHtml}
        <div class="form-group">
          <label>
            <input type="checkbox" name="doubleCheck" ${double ? 'checked' : ''}/>
            Double Attribute Check (TN 18)
          </label>
        </div>
        <div class="form-group double-attr-select" ${double ? '' : 'style="display: none;"'}>
          <label>Second Attribute</label>
          <select name="attr2">${attr2Options}</select>
        </div>
        <div class="form-group">
          <label>Modifier</label>
          <input type="number" name="modifier" value="0"/>
        </div>
      </form>
    `;

    new Dialog({
      title: `${attributeKey.toUpperCase()} Attribute Check`,
      content: content,
      buttons: {
        roll: {
          icon: '<i class="fas fa-dice"></i>',
          label: "Roll",
          callback: async (html) => {
            const modifier = parseInt(html.find('[name="modifier"]').val()) || 0;
            const isDoubleCheck = html.find('[name="doubleCheck"]').is(':checked');
            const attr2 = isDoubleCheck ? html.find('[name="attr2"]').val() : null;
            await this.actor.rollAttribute(attributeKey, attr2, { modifier });
          }
        },
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel"
        }
      },
      default: "roll",
      render: (html) => {
        // Toggle second attribute select visibility
        html.find('[name="doubleCheck"]').on('change', (e) => {
          const checked = e.currentTarget.checked;
          html.find('.double-attr-select').toggle(checked);
        });
      }
    }).render(true);
  }

  /**
   * Toggle armor equipped status
   * @param {Event} event
   * @private
   */
  async _onArmorToggle(event) {
    event.preventDefault();
    const li = $(event.currentTarget).parents(".item");
    const item = this.actor.items.get(li.data("itemId"));
    // Toggle the canonical carryStatus flag (equipped <-> carried).
    const nowEquipped = item.system.carryStatus === 'equipped';
    await item.update({ "system.carryStatus": nowEquipped ? 'carried' : 'equipped' });
  }

  /**
   * Clear stun effect
   * @param {Event} event
   * @private
   */
  async _onClearStun(event) {
    event.preventDefault();
    return this.actor.clearStun();
  }

  /**
   * Recover fatigue
   * @param {Event} event
   * @private
   */
  async _onRecoverFatigue(event) {
    event.preventDefault();
    return this.actor.recoverFatigue();
  }

  /**
   * Roll consciousness check
   * @param {Event} event
   * @private
   */
  async _onConsciousnessCheck(event) {
    event.preventDefault();
    return this.actor.rollConsciousness();
  }

  /** The single targeted actor, or null (with a warning). Without a target: this character, if `self` is allowed. */
  _getPatient(action, self) {
    const targets = Array.from(game.user.targets);
    if (targets.length > 1) {
      ui.notifications.warn(`Please target exactly one creature for ${action}.`);
      return null;
    }
    const patient = targets.length ? targets[0].actor : (self ? this.actor : null);
    if (!patient) {
      ui.notifications.warn(targets.length || self ? `No valid target for ${action}.`
        : `Please target a creature for ${action}. You cannot perform ${action.toLowerCase()} on yourself.`);
    }
    return patient;
  }

  /**
   * A medical check: ask for the kit and modifier, roll, apply the result to the
   * patient and post the card. The kit's charge is spent once the result stands.
   * @param {object} o
   * @param {string} o.title          Dialog and card heading
   * @param {Actor} o.patient
   * @param {string} o.skill          Skill rolled ("MedTech")
   * @param {string[]} o.untrained    Attributes rolled without the skill
   * @param {string} o.bonusField     The kit's bonus field ("medTechBonus")
   * @param {number} o.targetNumber
   * @param {Array} [o.fixed]         Further modifiers: [label, value]
   * @param {string} [o.fields]       More form HTML
   * @param {string} o.hint           What success does
   * @param {function} o.resolve      ({ success, mos, wound }) → text for the card, or null when the patient couldn't be updated
   */
  async _medicalCheck({ title, patient, skill, untrained, bonusField, targetNumber, fixed = [], fields = '', hint, resolve }) {
    const skillItem = this.actor.items.find(i => i.type === 'skill' && i.name.toLowerCase().includes(skill.toLowerCase()));
    // Skill level is derived from XP (system.level is display-only and never saved).
    // XP below Level 0 means untrained, which takes the attribute check.
    const level = skillItem ? MechFoundryActor.getSkillLevelFromXP(skillItem.system?.xp) : -1;
    const trained = level >= 0;
    const attributes = trained ? [skillItem.system.linkedAttribute1, skillItem.system.linkedAttribute2].filter(Boolean) : untrained;
    const linkMod = attributes.reduce((sum, k) => sum + (this.actor.system.attributes[k]?.linkMod || 0), 0);
    const baseMod = (trained ? level : 0) + linkMod;
    const checkName = trained ? skill : `${untrained.map(k => k.toUpperCase()).join('+')} Check`;
    const mods = fixed.filter(([, v]) => v);

    const kits = this.actor.items.filter(i => i.type === 'healthcare' && i.system.carryStatus !== 'stored' &&
      (!i.system.charges?.max || i.system.charges.value > 0));
    const kitOptions = kits.map(i => {
      const { value, max } = i.system.charges ?? {};
      return `<option value="${i.id}">${esc(i.name)}${i.system[bonusField] ? ` [${signed(i.system[bonusField])}]` : ''}${max ? ` (${value}/${max})` : ''}</option>`;
    }).join('');

    const form = await DialogV2.wait({
      window: { title: `${title} - ${patient.name}` },
      content: `
        <div class="form-group">
          <label>Patient</label>
          <span><strong>${esc(patient.name)}</strong>${patient.uuid === this.actor.uuid ? ' (Self)' : ''}</span>
        </div>
        ${fields}
        <div class="form-group">
          <label>Healthcare Item</label>
          <select name="kit"><option value="">None</option>${kitOptions}</select>
        </div>
        <div class="form-group">
          <label>Modifier (+/-)</label>
          <input type="number" name="modifier" value="0"/>
        </div>
        <p class="hint">
          <strong>${checkName}:</strong> ${trained ? `Level ${level}, ` : ''}link ${signed(linkMod)}${mods.map(([l, v]) => `, ${l} ${signed(v)}`).join('')} = ${signed(baseMod + mods.reduce((t, [, v]) => t + v, 0))}<br>
          <strong>Target Number:</strong> ${targetNumber}<br>
          <strong>Effect:</strong> ${hint}
        </p>`,
      buttons: [
        { action: 'roll', label: `Roll ${checkName}`, icon: 'fa-solid fa-dice', default: true,
          callback: (ev, button) => {
            const el = button.form.elements;
            return { kit: el.kit.value, modifier: parseInt(el.modifier.value) || 0, wound: Number(el.wound?.value) };
          } },
        { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }
      ],
      rejectClose: false
    });
    if (!form || form === 'cancel') return;

    const kit = this.actor.items.get(form.kit);
    const bonus = kit?.system[bonusField] || 0;
    if (bonus) mods.push([kit.name, bonus]);
    if (form.modifier) mods.push(['Mod', form.modifier]);
    const totalMod = baseMod + mods.reduce((t, [, v]) => t + v, 0);

    const roll = new Roll('2d6');
    await roll.evaluate();
    const result = roll.total + totalMod;
    const mos = result - targetNumber;
    const success = mos >= 0;

    const text = await resolve({ success, mos, wound: form.wound });
    if (text === null) ui.notifications.warn(`${title}: the result could not be applied to ${patient.name}. A GM must be online to change a patient you don't own.`);
    else if (kit?.system.charges?.max > 0) {
      await kit.update({ 'system.charges.value': Math.max(0, kit.system.charges.value - 1) });
    }

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: `
        <div class="mech-foundry roll-result">
          <h3>${title}</h3>
          <div class="roll-details">
            <span class="roll-target-name">Patient: ${esc(patient.name)}</span>
            <span class="roll-formula">2d6 ${signed(totalMod)} (${checkName}${mods.map(([l, v]) => `, ${esc(l)} ${signed(v)}`).join('')})</span>
            <span class="roll-result">${roll.total} ${signed(totalMod)} = <strong>${result}</strong></span>
            <span class="roll-target">TN: ${targetNumber}</span>
            <span class="roll-mos ${success ? 'success' : 'failure'}">MoS: ${mos} - ${success ? 'SUCCESS' : 'FAILURE'}</span>
            <br>${text ?? '<strong>Not applied</strong> - the GM must apply this result.'}
          </div>
        </div>`,
      rolls: [roll]
    });
  }

  /**
   * First Aid: heal the targeted patient, or this character (at -2). Not on a
   * critically injured or dying patient until stabilized, and once per combat.
   */
  async _onFirstAid(event) {
    event.preventDefault();
    const patient = this._getPatient('First Aid', true);
    if (!patient) return;

    if ((patient.system.criticallyInjured || patient.system.dying) && !patient.system.stabilized) {
      ui.notifications.warn(`${patient.name} is critically injured or dying and must be stabilized before First Aid can be applied.`);
      return;
    }
    // Once per combat, for those fighting in it; the end of the combat clears the mark (mech-foundry.mjs).
    const fighting = () => !!game.combat?.started && [...game.combat.combatants].some(c => c.actor?.uuid === patient.uuid);
    if (fighting() && patient.system.firstAidUsedThisCombat) {
      ui.notifications.warn(`First Aid has already been used on ${patient.name} this combat.`);
      return;
    }

    await this._medicalCheck({
      title: 'First Aid', patient, skill: 'MedTech', untrained: ['int'], bonusField: 'medTechBonus', targetNumber: 7,
      fixed: [['Self', patient.uuid === this.actor.uuid ? -2 : 0]],
      hint: 'Heal MoS/2 damage (min 1) on success',
      resolve: async ({ success, mos }) => {
        const healed = success ? Math.max(1, Math.floor(mos / 2)) : 0;
        const before = patient.system.damage.value || 0;
        const after = Math.max(0, before - healed);
        const update = {};
        if (healed) update['system.damage.value'] = after;
        if (fighting()) update['system.firstAidUsedThisCombat'] = true;
        if (Object.keys(update).length && !await writePatient(patient, update)) return null;
        return healed ? `<strong>Healed ${before - after} damage on ${esc(patient.name)}!</strong> (${before} → ${after})` : 'First Aid failed. No healing.';
      }
    });
  }

  /** Stabilize: stop the bleeding of the targeted patient, or of this character (at -2); also on the dying. */
  async _onStabilize(event) {
    event.preventDefault();
    const patient = this._getPatient('Stabilize', true);
    if (!patient) return;
    const wounds = (patient.system.wounds || []).length;

    await this._medicalCheck({
      title: 'Stabilize', patient, skill: 'MedTech', untrained: ['int'], bonusField: 'medTechBonus', targetNumber: 7,
      fixed: [['Self', patient.uuid === this.actor.uuid ? -2 : 0], ['Wounds', -wounds]],
      hint: 'Stops bleeding and dying, sets Stabilized status',
      resolve: async ({ success }) => {
        if (!success) return 'Stabilization failed.';
        const update = { 'system.bleeding': false, 'system.stabilized': true, 'system.dying': false };
        if (!await writePatient(patient, update)) return null;
        return `<strong>${esc(patient.name)} stabilized!</strong> Bleeding stopped.`;
      }
    });
  }

  /** Surgery on a wound of the targeted patient (never oneself): success lowers its severity by the MoS. */
  async _onSurgery(event) {
    event.preventDefault();
    const patient = this._getPatient('Surgery', false);
    if (!patient) return;

    if (patient.uuid === this.actor.uuid) {
      ui.notifications.warn("You cannot perform surgery on yourself.");
      return;
    }
    const wounds = foundry.utils.deepClone(patient.system.wounds || []);
    if (!wounds.length) {
      ui.notifications.warn(`${patient.name} has no wounds to treat with surgery.`);
      return;
    }
    if (!patient.system.stabilized && patient.system.bleeding) {
      ui.notifications.warn(`${patient.name} must be stabilized before surgery can be performed.`);
      return;
    }

    const woundOptions = wounds.map((w, i) =>
      `<option value="${i}">${esc(this.actor._getWoundName(w.type))}${w.location ? ` (${esc(w.location)})` : ''} [Severity: ${w.severity ?? 5}]</option>`).join('');
    await this._medicalCheck({
      title: 'Surgery', patient, skill: 'Surgery', untrained: ['int', 'dex'], bonusField: 'surgeryBonus', targetNumber: 9,
      fields: `<div class="form-group"><label>Wound to Treat</label><select name="wound">${woundOptions}</select></div>`,
      hint: "Reduces the wound's severity by MoS",
      resolve: async ({ success, mos, wound }) => {
        if (!success) return 'Surgery failed. Wound remains.';
        if (!mos) return 'Surgery barely succeeded. No severity reduction (MoS 0).';
        const picked = wounds[wound], name = esc(this.actor._getWoundName(picked.type));
        // The patient's wounds may have changed while the dialog was open.
        const now = patient.system.wounds || [];
        const index = now.findIndex(w => w.type === picked.type && w.timestamp === picked.timestamp);
        if (index < 0) return `The ${name} wound has already healed.`;
        const severity = now[index].severity ?? 5, left = Math.max(0, severity - mos);
        if (!await (left ? patient.reduceWoundSeverity(index, mos) : patient.healWound(index))) return null;
        return left ? `<strong>Surgery progress!</strong> ${name} severity reduced: ${severity} → ${left}`
          : `<strong>Surgery successful!</strong> ${name} wound removed from ${esc(patient.name)}. (Severity ${severity} → 0)`;
      }
    });
  }

  /**
   * Handle heal wound button click (manual GM/owner removal)
   * @param {Event} event
   * @private
   */
  async _onHealWound(event) {
    event.preventDefault();
    const woundIndex = parseInt(event.currentTarget.dataset.woundIndex);
    const wounds = this.actor.system.wounds || [];

    if (woundIndex < 0 || woundIndex >= wounds.length) {
      ui.notifications.error("Invalid wound index.");
      return;
    }

    const wound = wounds[woundIndex];

    const woundTypeName = this.actor._getWoundName(wound.type);
    const locationText = wound.location ? ` (${wound.location})` : '';

    // Confirm dialog
    const confirmed = await Dialog.confirm({
      title: "Heal Wound",
      content: `<p>Are you sure you want to heal this wound?</p>
                <p><strong>${esc(woundTypeName + locationText)}</strong></p>
                <p>This will remove the wound effect.</p>`,
      yes: () => true,
      no: () => false
    });

    if (!confirmed) return;

    // Remove the wound using the actor method
    await this.actor.healWound(woundIndex);
  }

  /**
   * Handle manually adding a wound (GM only)
   * @param {Event} event The originating click event
   * @private
   */
  async _onAddWound(event) {
    event.preventDefault();

    // GM only check
    if (!game.user.isGM) {
      ui.notifications.warn("Only the GM can manually add wounds.");
      return;
    }

    // Wound type options
    const woundTypes = {
      dazed: 'Dazed (+1d6 Fatigue)',
      concussion: 'Concussion (-2 INT/WIL)',
      hemorrhage: 'Hemorrhage (Automatic Bleeding)',
      traumaticImpact: 'Traumatic Impact (+1d6 Standard)',
      nerveDamage: 'Nerve Damage (-2 DEX/RFL)',
      severeStrain: 'Severe Strain (-50% Movement)',
      severelyWounded: 'Severely Wounded (3 capacity penalty)'
    };

    let woundOptions = '';
    for (const [type, label] of Object.entries(woundTypes)) {
      woundOptions += `<option value="${type}">${label}</option>`;
    }

    const content = `
      <form>
        <div class="form-group">
          <label>Wound Type</label>
          <select name="woundType">${woundOptions}</select>
        </div>
        <div class="form-group">
          <label>Location (optional)</label>
          <input type="text" name="location" placeholder="e.g., Left Arm"/>
        </div>
      </form>
    `;

    new Dialog({
      title: `Add Wound - ${this.actor.name}`,
      content: content,
      buttons: {
        add: {
          icon: '<i class="fas fa-plus"></i>',
          label: "Add Wound",
          callback: async (html) => {
            const woundType = html.find('[name="woundType"]').val();
            const location = html.find('[name="location"]').val() || null;
            await this.actor.inflictWound(woundType, location, 'GM Added');
          }
        },
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel"
        }
      },
      default: "add"
    }).render(true);
  }

  /**
   * Repair damaged armor
   * @param {Event} event
   * @private
   */
  async _onArmorRepair(event) {
    event.preventDefault();

    const btn = $(event.currentTarget);
    const itemId = btn.data("itemId") || btn.parents(".item").data("itemId");
    const item = this.actor.items.get(itemId);

    if (!item || item.type !== 'armor') return;

    const armorDamage = item.system.armorDamage || 0;
    if (armorDamage <= 0) {
      ui.notifications.info(`${item.name} is not damaged.`);
      return;
    }

    const patchCost = item.system.patchCost || 0;
    const content = `
      <p>Repair <strong>${esc(item.name)}</strong>?</p>
      <p>Current Damage: <strong>${armorDamage}</strong></p>
      ${patchCost > 0 ? `<p>Patch Cost: <strong>${patchCost} C-bills</strong></p>` : ''}
    `;

    new Dialog({
      title: `Repair Armor - ${item.name}`,
      content: content,
      buttons: {
        repair: {
          icon: '<i class="fas fa-wrench"></i>',
          label: "Repair",
          callback: async () => {
            await item.repairArmor();
          }
        },
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel"
        }
      },
      default: "repair"
    }).render(true);
  }

  /** Burn Edge points. */
  async _onBurnEdge(event) {
    event.preventDefault();

    const edg = this.actor.system.attributes.edg;
    const available = edg.total - (edg.burned || 0);
    if (available <= 0) {
      ui.notifications.warn("No Edge points available to burn!");
      return;
    }

    const choice = await DialogV2.wait({
      window: { title: "Burn Edge" },
      content: `
        <div class="form-group">
          <label>Points to Burn (${available} available)</label>
          <input type="number" name="points" value="1" min="1" max="${available}" step="1"/>
        </div>
        <div class="form-group">
          <label>Timing</label>
          <select name="timing">
            <option value="before">Before Roll (x2 modifier)</option>
            <option value="after">After Roll (x1 modifier)</option>
            <option value="reroll">Force Reroll (1 point)</option>
          </select>
        </div>`,
      buttons: [
        { action: 'burn', label: 'Burn Edge', icon: 'fa-solid fa-fire', default: true,
          callback: (ev, button) => ({ points: Number(button.form.elements.points.value), timing: button.form.elements.timing.value }) },
        { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }
      ],
      rejectClose: false
    });
    if (!choice?.timing) return;

    const { timing } = choice;
    const points = timing === 'reroll' ? 1 : choice.points;
    if (!Number.isInteger(points) || points < 1 || points > available) {
      ui.notifications.warn(`Enter a number of Edge points from 1 to ${available}.`);
      return;
    }
    // 0 when the points were spent elsewhere meanwhile (burnEdge has warned).
    const modifier = await this.actor.burnEdge(points, timing);
    if (!modifier) return;

    let message = `${esc(this.actor.name)} burns ${points} Edge point(s)`;
    if (timing === 'before') message += ` for a +${modifier} modifier to the next roll.`;
    else if (timing === 'after') message += ` for a +${modifier} modifier to the roll result.`;
    else message += ` to force a reroll.`;
    ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content: message });
  }

  /**
   * Handle attribute XP input change
   * @param {Event} event The change event
   * @private
   */
  async _onAttributeXPChange(event) {
    event.preventDefault();
    event.stopPropagation();
    const input = event.currentTarget;
    const attrKey = input.dataset.attr;
    const newXP = parseInt(input.value) || 0;

    // Get the ACTUAL current XP from actor data (not the input which may have been changed)
    const currentXP = foundry.utils.getProperty(this.actor, `system.attributes.${attrKey}.xp`) || 0;

    if (newXP === currentXP) return;

    // Immediately revert the input to show original value while dialog is open
    input.value = currentXP;

    const isGM = game.user.isGM;
    const xpDifference = newXP - currentXP;

    // If reducing XP, only GM can do this
    if (xpDifference < 0 && !isGM) {
      ui.notifications.warn("Only the GM can reduce XP invested.");
      return;
    }

    // Show confirmation dialog
    await this._confirmXPChange("attribute", attrKey, null, currentXP, newXP, xpDifference);
  }

  /**
   * Handle skill XP input change
   * @param {Event} event The change event
   * @private
   */
  async _onSkillXPChange(event) {
    event.preventDefault();
    event.stopPropagation();
    const input = event.currentTarget;
    const itemId = input.dataset.itemId;
    const item = this.actor.items.get(itemId);
    if (!item) return;

    const newXP = parseInt(input.value) || 0;
    const currentXP = item.system.xp || 0;

    if (newXP === currentXP) return;

    // Immediately revert the input to show original value while dialog is open
    input.value = currentXP;

    const isGM = game.user.isGM;
    const xpDifference = newXP - currentXP;

    // If reducing XP, only GM can do this
    if (xpDifference < 0 && !isGM) {
      ui.notifications.warn("Only the GM can reduce XP invested.");
      return;
    }

    // Show confirmation dialog
    await this._confirmXPChange("skill", null, itemId, currentXP, newXP, xpDifference);
  }

  /**
   * Handle trait XP input change
   * @param {Event} event The change event
   * @private
   */
  async _onTraitXPChange(event) {
    event.preventDefault();
    event.stopPropagation();
    const input = event.currentTarget;
    const itemId = input.dataset.itemId;
    const item = this.actor.items.get(itemId);
    if (!item) return;

    const newXP = parseInt(input.value) || 0;
    const currentXP = item.system.xp || 0;
    const xpCost = parseInt(input.dataset.xpCost) || 0;

    if (newXP === currentXP) return;

    // Immediately revert the input to show original value while dialog is open
    input.value = currentXP;

    const isGM = game.user.isGM;
    const xpDifference = newXP - currentXP;

    // If reducing XP, only GM can do this
    if (xpDifference < 0 && !isGM) {
      ui.notifications.warn("Only the GM can reduce XP invested.");
      return;
    }

    // Show confirmation dialog
    await this._confirmXPChange("trait", null, itemId, currentXP, newXP, xpDifference, xpCost);
  }

  /**
   * Show confirmation dialog for XP changes
   * @param {string} type Type of XP change (attribute, skill, trait)
   * @param {string} attrKey Attribute key (for attributes)
   * @param {string} itemId Item ID (for skills/traits)
   * @param {number} currentXP Current XP value
   * @param {number} newXP New XP value
   * @param {number} xpDifference The XP difference
   * @param {number} xpCost Total XP cost for trait
   * @private
   */
  async _confirmXPChange(type, attrKey, itemId, currentXP, newXP, xpDifference, xpCost = 0) {
    const isGM = game.user.isGM;
    const availableXP = this.actor.system.xp.value || 0;
    const isReduction = xpDifference < 0;

    let targetName = "";
    let newValue = 0;

    if (type === "attribute") {
      targetName = attrKey.toUpperCase();
      newValue = MechFoundryActorSheet.getAttributeScoreFromXP(newXP);
    } else if (type === "skill") {
      const item = this.actor.items.get(itemId);
      targetName = item?.name || "Unknown";
      newValue = MechFoundryActorSheet.getSkillLevelFromXP(newXP);
    } else if (type === "trait") {
      const item = this.actor.items.get(itemId);
      targetName = item?.name || "Unknown";
      // Check if trait is purchased (XP >= cost)
      newValue = newXP >= xpCost ? "Purchased" : "Not Purchased";
    }

    // Build dialog content
    let content = `
      <form>
        <p>${isReduction ? 'Remove' : 'Add'} XP ${isReduction ? 'from' : 'to'} <strong>${esc(targetName)}</strong>?</p>
        <p>XP Change: <strong>${isReduction ? '' : '+'}${xpDifference} XP</strong></p>
        <p>New Total XP: <strong>${newXP}</strong></p>
        <p>New ${type === 'trait' ? 'Status' : (type === 'skill' ? 'Level' : 'Score')}: <strong>${type === 'skill' ? (newValue >= 0 ? '+' + newValue : newValue) : newValue}</strong></p>
    `;

    if (!isReduction) {
      content += `<p>Available XP: <strong>${availableXP}</strong></p>`;
    }

    // Add Free XP option for GMs
    if (isGM) {
      content += `
        <div class="form-group">
          <label>
            <input type="checkbox" name="freeXP" value="1"/>
            ${isReduction ? 'Do not refund the XP to the available pool (GM only)' : 'Free XP (GM only - does not deduct from available XP)'}
          </label>
        </div>
      `;
    }

    content += `</form>`;

    new Dialog({
      title: `${isReduction ? 'Remove' : 'Add'} XP - ${targetName}`,
      content: content,
      buttons: {
        confirm: {
          label: "Confirm",
          callback: async (html) => {
            const freeXP = isGM && html.find('[name="freeXP"]').is(':checked');
            // What is available now: another purchase may have gone through since the dialog opened.
            const availableXP = this.actor.system.xp.value || 0;

            // Check if enough XP available (unless free XP or reduction)
            if (!freeXP && !isReduction && xpDifference > availableXP) {
              ui.notifications.warn(`Not enough XP! Need ${xpDifference}, have ${availableXP}.`);
              this.render(false);
              return;
            }

            // Apply the XP change
            if (type === "attribute") {
              const newScore = MechFoundryActorSheet.getAttributeScoreFromXP(newXP);
              const updates = {
                [`system.attributes.${attrKey}.xp`]: newXP,
                [`system.attributes.${attrKey}.value`]: newScore
              };

              if (!freeXP) {
                if (isReduction) {
                  // Refund XP to available pool
                  updates["system.xp.value"] = availableXP + Math.abs(xpDifference);
                  updates["system.xp.spent"] = (this.actor.system.xp.spent || 0) - Math.abs(xpDifference);
                } else {
                  updates["system.xp.value"] = availableXP - xpDifference;
                  updates["system.xp.spent"] = (this.actor.system.xp.spent || 0) + xpDifference;
                }
              }

              await this.actor.update(updates);
            } else if (type === "skill") {
              const item = this.actor.items.get(itemId);
              if (item) {
                await item.update({ "system.xp": newXP });

                if (!freeXP) {
                  const updates = {};
                  if (isReduction) {
                    updates["system.xp.value"] = availableXP + Math.abs(xpDifference);
                    updates["system.xp.spent"] = (this.actor.system.xp.spent || 0) - Math.abs(xpDifference);
                  } else {
                    updates["system.xp.value"] = availableXP - xpDifference;
                    updates["system.xp.spent"] = (this.actor.system.xp.spent || 0) + xpDifference;
                  }
                  await this.actor.update(updates);
                }
              }
            } else if (type === "trait") {
              const item = this.actor.items.get(itemId);
              if (item) {
                await item.update({
                  "system.xp": newXP,
                  "system.purchased": newXP >= xpCost
                });

                if (!freeXP) {
                  const updates = {};
                  if (isReduction) {
                    updates["system.xp.value"] = availableXP + Math.abs(xpDifference);
                    updates["system.xp.spent"] = (this.actor.system.xp.spent || 0) - Math.abs(xpDifference);
                  } else {
                    updates["system.xp.value"] = availableXP - xpDifference;
                    updates["system.xp.spent"] = (this.actor.system.xp.spent || 0) + xpDifference;
                  }
                  await this.actor.update(updates);
                }
              }
            }

            // Notify
            const method = freeXP ? (isReduction ? "removed (not refunded)" : "granted (Free)") : (isReduction ? "refunded" : "spent");
            ui.notifications.info(`${Math.abs(xpDifference)} XP ${method} on ${targetName}.`);
          }
        },
        cancel: {
          label: "Cancel",
          callback: () => {
            // Re-render to reset the input value
            this.render(false);
          }
        }
      },
      default: "confirm",
      close: () => {
        // Re-render if dialog closed without action
        this.render(false);
      }
    }).render(true);
  }

  /** An NPC's skill level is typed in; the XP it derives from follows. -1 = untrained. */
  async _onSkillLevelChange(event) {
    const input = event.currentTarget;
    const item = this._itemOf(input);
    if (!item) return;
    const current = MechFoundryActorSheet.getSkillLevelFromXP(item.system.xp);
    const typed = input.value.trim() === '' ? NaN : Math.trunc(Number(input.value));
    const level = Number.isFinite(typed) ? Math.max(-1, Math.min(typed, 10)) : current;
    input.value = level;
    if (level === current) return;
    await item.update({ 'system.xp': level < 0 ? 0 : MechFoundryActor.SKILL_XP_COSTS[level] });
  }

  /**
   * Handle clicking on a condition box (damage/fatigue bubble)
   * Clicking an empty box fills it and all boxes to its left
   * Clicking a filled box empties it and all boxes to its right
   * @param {Event} event The click event
   * @private
   */
  async _onConditionBoxClick(event) {
    event.preventDefault();
    const box = event.currentTarget;
    const index = parseInt(box.dataset.index);
    const type = box.dataset.type; // 'damage' or 'fatigue'
    const isFilled = box.classList.contains('filled');

    // Determine the new value
    // Index is 0-based, so clicking box 0 means 1 damage, box 1 means 2 damage, etc.
    // If the box is filled, we want to set damage to this index (unfill this and all to the right)
    // If the box is empty, we want to set damage to index + 1 (fill this and all to the left)
    const newValue = isFilled ? index : index + 1;

    // Update the appropriate value
    if (type === 'damage') {
      await this.actor.update({ "system.damage.value": newValue });
    } else if (type === 'fatigue') {
      await this.actor.update({ "system.fatigue.value": newValue });
    }
  }

  /**
   * Handle adding a new inventory item with type selection dialog
   * @param {Event} event The originating click event
   * @private
   */
  async _onAddInventoryItem(event) {
    event.preventDefault();

    const itemTypes = [
      { type: 'weapon', label: 'Weapon' },
      { type: 'armor', label: 'Armor' },
      { type: 'electronics', label: 'Electronics' },
      { type: 'healthcare', label: 'Health Care' },
      { type: 'prosthetics', label: 'Prosthetics' },
      { type: 'drugpoison', label: 'Drugs & Poisons' },
      { type: 'vehicle', label: 'Vehicle' },
      { type: 'fuel', label: 'Fuel' },
      { type: 'supplies', label: 'Field Gear' },
      { type: 'ammo', label: 'Ammunition' }
    ];

    const options = itemTypes.map(t =>
      `<option value="${t.type}">${t.label}</option>`
    ).join('');

    new Dialog({
      title: "Add Inventory Item",
      content: `
        <form>
          <div class="form-group">
            <label>Item Type</label>
            <select name="type">${options}</select>
          </div>
        </form>
      `,
      buttons: {
        create: {
          label: "Create",
          callback: async (html) => {
            const type = html.find('[name="type"]').val();
            const typeLabel = itemTypes.find(t => t.type === type)?.label || type;
            await Item.create({
              name: `New ${typeLabel}`,
              type: type,
              system: {}
            }, { parent: this.actor });
          }
        },
        cancel: {
          label: "Cancel"
        }
      },
      default: "create"
    }).render(true);
  }

  /**
   * Handle carry status toggle (equipped/carried/stored)
   * @param {Event} event The originating click event
   * @private
   */
  async _onCarryStatusToggle(event) {
    event.preventDefault();
    const element = event.currentTarget;
    const li = $(element).parents(".item");
    const item = this.actor.items.get(li.data("itemId"));
    if (!item) return;

    const currentStatus = item.system.carryStatus || 'carried';
    const canEquip = MechFoundryItem.EQUIPPABLE_TYPES.includes(item.type);

    let newStatus;
    if (canEquip) {
      // Cycle: equipped -> carried -> stored -> equipped
      newStatus = currentStatus === 'equipped' ? 'carried' :
                  currentStatus === 'carried' ? 'stored' : 'equipped';
    } else {
      // Cycle: carried -> stored -> carried
      newStatus = currentStatus === 'carried' ? 'stored' : 'carried';
    }

    await item.update({ "system.carryStatus": newStatus });
  }

  /**
   * Handle weapon attack roll
   * @param {Event} event The originating click event
   * @private
   */
  async _onWeaponAttack(event) {
    event.preventDefault();
    const li = $(event.currentTarget).parents(".item");
    const weapon = this.actor.items.get(li.data("itemId"));
    if (!weapon) return;

    // What the weapon does with the loaded ammunition; factors combine ("BCS").
    const stats = this.actor.getWeaponEffectiveStats(weapon.id);

    // AOE weapons get their own dialog flow
    if (MechFoundryActor.hasFactor(stats.bdFactor, 'A')) {
      return this._onAOEWeaponAttack(weapon, stats);
    }

    const hasBurstFire = MechFoundryActor.hasFactor(stats.bdFactor, 'B');
    const burstRating = weapon.system.burstRating || 0;
    const recoil = Math.abs(weapon.system.recoil || 0);
    const currentAmmo = weapon.system.ammo?.value || 0;
    const maxAmmo = weapon.system.ammo?.max || 0;
    const isMelee = weapon.system.weaponType === 'melee';

    // Check for selected target
    const target = OpposedRollHelper.getTarget();
    const hasTarget = !!target;
    const targetName = target?.name || '';

    // Get target's cover status for display
    const targetActor = target?.actor || null;
    const targetCover = targetActor?.system?.cover || 'none';
    const coverLabels = { none: 'None', light: 'Light (-1)', moderate: 'Moderate (-2)', heavy: 'Heavy (-3)', full: 'Full (-4)' };

    // Build target/opposed roll section
    let targetHtml = '';
    if (hasTarget) {
      targetHtml = `
        <div class="form-group target-info">
          <label>Target: <strong>${esc(targetName)}</strong></label>
        </div>
        ${isMelee ? `
        <div class="form-group opposed-roll-option">
          <label>
            <input type="checkbox" name="opposedRoll" checked/>
            Opposed Roll
          </label>
        </div>
        ` : ''}
        ${!isMelee && targetCover !== 'none' ? `
        <div class="form-group cover-info">
          <label>Target Cover: <strong>${coverLabels[targetCover]}</strong></label>
        </div>
        ` : ''}
        <hr/>
      `;
    } else {
      targetHtml = `
        <div class="form-group no-target-hint">
          <em>Select a target for opposed rolls</em>
        </div>
        <hr/>
      `;
    }

    // Build firing mode options
    let firingModeHtml = '';
    if (hasBurstFire) {
      firingModeHtml = `
        <div class="form-group">
          <label>Firing Mode</label>
          <select name="firingMode" class="firing-mode-select">
            <option value="single">Single Shot</option>
            <option value="burst">Burst Fire${recoil ? ` (recoil -${recoil})` : ''}</option>
            <option value="controlled">Controlled Burst</option>
            <option value="suppression">Suppression Fire${recoil ? ` (recoil -${recoil})` : ''}</option>
          </select>
        </div>
        <div class="burst-options" style="display: none;">
          <div class="form-group">
            <label>Shots (max ${burstRating})</label>
            <input type="number" name="burstShots" value="1" min="1" max="${burstRating}"/>
          </div>
        </div>
        <div class="controlled-options" style="display: none;">
          <div class="form-group">
            <label>Shots</label>
            <select name="controlledShots">
              <option value="2">2 shots</option>
              <option value="3">3 shots</option>
            </select>
          </div>
        </div>
        <div class="suppression-options" style="display: none;">
          <div class="form-group">
            <label>Zone Length (m)</label>
            <input type="number" name="suppressionArea" value="1" min="1"/>
          </div>
          <div class="form-group">
            <label>Rounds per m\u00b2 (1-5)</label>
            <input type="number" name="roundsPerSqm" value="1" min="1" max="5"/>
          </div>
          <div class="form-group suppression-hint">
            <em><i class="fas fa-ruler"></i> Place a 1m-wide suppression zone on the map. Targets detected automatically.</em>
          </div>
        </div>
      `;
    }

    // Build ranged-only options (cover, friendly fire)
    let rangedOptionsHtml = '';
    if (!isMelee) {
      rangedOptionsHtml = `
        ${hasTarget ? `
        <div class="form-group">
          <label>
            <input type="checkbox" name="ignoreCover"/>
            Ignore Cover
          </label>
        </div>
        ` : ''}
        <div class="form-group">
          <label>
            <input type="checkbox" name="friendlyInLoF"/>
            Friendly in Line of Fire (-1)
          </label>
        </div>
      `;
    }

    // Build aimed shot section (available for both melee and ranged)
    const aimedShotHtml = `
      <div class="form-group">
        <label>
          <input type="checkbox" name="aimedShot" class="aimed-shot-toggle"/>
          Aimed Shot
        </label>
      </div>
      <div class="aimed-shot-options" style="display: none;">
        <div class="form-group">
          <label>Target Body Part</label>
          <select name="aimedLocation">
            <option value="chest">Chest (-2)</option>
            <option value="arm">Arm (-3)</option>
            <option value="leg">Leg (-3)</option>
            <option value="abdomen">Abdomen (-3)</option>
            <option value="head">Head (-5)</option>
            <option value="hand">Hand (-5)</option>
            <option value="foot">Foot (-5)</option>
          </select>
        </div>
      </div>
    `;

    const dialogContent = `
      <form class="weapon-attack-dialog">
        <div class="form-group">
          <label>Weapon: <strong>${esc(weapon.name)}</strong></label>
        </div>
        <div class="form-group">
          <label>Linked Skill: <strong>${esc(weapon.system.skill || 'None')}</strong></label>
        </div>
        <div class="form-group">
          <label>Current Ammo: <strong>${currentAmmo}/${maxAmmo}</strong></label>
        </div>
        <hr/>
        ${targetHtml}
        <div class="form-group">
          <label>Modifier</label>
          <input type="number" name="modifier" value="0"/>
        </div>
        ${rangedOptionsHtml}
        ${aimedShotHtml}
        ${firingModeHtml}
      </form>
    `;

    new Dialog({
      title: `Attack with ${weapon.name}`,
      content: dialogContent,
      buttons: {
        attack: {
          icon: '<i class="fas fa-crosshairs"></i>',
          label: "Attack",
          callback: async (html) => {
            const modifier = parseInt(html.find('[name="modifier"]').val()) || 0;
            const firingMode = html.find('[name="firingMode"]').val() || 'single';
            const useOpposedRoll = html.find('[name="opposedRoll"]').is(':checked');

            const ignoreCover = html.find('[name="ignoreCover"]').is(':checked');
            const friendlyInLoF = html.find('[name="friendlyInLoF"]').is(':checked');
            const aimedShot = html.find('[name="aimedShot"]').is(':checked');
            const aimedLocation = aimedShot ? html.find('[name="aimedLocation"]').val() : null;

            // Typed numbers can lie outside the inputs' own limits.
            const count = (name, max = Infinity) => Math.min(Math.max(parseInt(html.find(`[name="${name}"]`).val()) || 1, 1), max);
            const options = {
              modifier,
              firingMode,
              burstShots: count('burstShots', burstRating || Infinity),
              controlledShots: parseInt(html.find('[name="controlledShots"]').val()) || 2,
              suppressionArea: count('suppressionArea'),
              roundsPerSqm: count('roundsPerSqm', 5),
              // Suppression targets are auto-detected from the placed Region; the
              // numTargets fallback in rollWeaponAttack defaults to 1 when absent.
              target: hasTarget ? target : null,
              ignoreCover,
              friendlyInLoF,
              aimedShot,
              aimedLocation
            };

            // For melee attacks with target and opposed roll checked, use opposed roll flow
            if (isMelee && hasTarget && useOpposedRoll) {
              await this.actor.rollOpposedMeleeAttack(weapon._id, target, options);
            } else {
              await this.actor.rollWeaponAttack(weapon._id, options);
            }
          }
        },
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel"
        }
      },
      default: "attack",
      render: (html) => {
        // Toggle firing mode options
        html.find('.firing-mode-select').on('change', (e) => {
          const mode = e.currentTarget.value;
          html.find('.burst-options, .controlled-options, .suppression-options').hide();
          if (mode === 'burst') html.find('.burst-options').show();
          else if (mode === 'controlled') html.find('.controlled-options').show();
          else if (mode === 'suppression') html.find('.suppression-options').show();
        });

        // Toggle aimed shot body part dropdown
        html.find('.aimed-shot-toggle').on('change', (e) => {
          const checked = e.currentTarget.checked;
          html.find('.aimed-shot-options').toggle(checked);
        });
      }
    }).render(true);
  }

  /**
   * Handle AOE weapon attack dialog
   * Shows blast info and modifier, then triggers template placement flow
   * @param {Item} weapon The AOE weapon
   * @param {object} stats Its effective stats with the loaded ammunition
   * @private
   */
  async _onAOEWeaponAttack(weapon, stats) {
    const currentAmmo = weapon.system.ammo?.value || 0;
    const maxAmmo = weapon.system.ammo?.max || 0;
    const bd = stats.bd || 0;
    const ap = stats.ap || 0;
    const apFactor = stats.apFactor || '';

    const dialogContent = `
      <form class="weapon-attack-dialog aoe-attack-dialog">
        <div class="form-group">
          <label>Weapon: <strong>${esc(weapon.name)}</strong></label>
        </div>
        <div class="form-group">
          <label>Linked Skill: <strong>${esc(weapon.system.skill || 'None')}</strong></label>
        </div>
        <div class="form-group">
          <label>Current Ammo: <strong>${currentAmmo}/${maxAmmo}</strong></label>
        </div>
        <hr/>
        <div class="aoe-info">
          <label><i class="fas fa-bomb"></i> Area Effect Weapon</label>
        </div>
        <div class="aoe-stats">
          <table>
            <tr><td>Blast Radius</td><td><strong>${bd}m</strong></td></tr>
            <tr><td>Base Damage</td><td><strong>${bd}</strong></td></tr>
            <tr><td>AP</td><td><strong>${ap}${apFactor}</strong></td></tr>
            <tr><td>AOE Bonus</td><td><strong>+2</strong> to hit</td></tr>
            <tr><td>MoS</td><td><strong>Always 0</strong></td></tr>
            <tr><td>Falloff</td><td><strong>-1 BD / -1 AP</strong> per meter</td></tr>
          </table>
        </div>
        <hr/>
        <div class="form-group">
          <label>
            <input type="checkbox" name="indirectFire" class="indirect-fire-toggle"/>
            Indirect Fire <span class="indirect-penalty">(-4)</span>
          </label>
        </div>
        <div class="spotter-option" style="display: none;">
          <div class="form-group">
            <label>
              <input type="checkbox" name="spotter"/>
              Spotter (reduces penalty to -2)
            </label>
          </div>
        </div>
        <div class="form-group">
          <label>Additional Modifier</label>
          <input type="number" name="modifier" value="0"/>
        </div>
        <div class="form-group aoe-hint">
          <em><i class="fas fa-bullseye"></i> After clicking Attack, place the blast template on the map.</em>
        </div>
      </form>
    `;

    new Dialog({
      title: `Area Effect Attack: ${weapon.name}`,
      content: dialogContent,
      buttons: {
        attack: {
          icon: '<i class="fas fa-bomb"></i>',
          label: "Attack (Place Template)",
          callback: async (html) => {
            const modifier = parseInt(html.find('[name="modifier"]').val()) || 0;
            const indirectFire = html.find('[name="indirectFire"]').is(':checked');
            const spotter = html.find('[name="spotter"]').is(':checked');
            await this.actor.rollWeaponAttack(weapon._id, { modifier, indirectFire, spotter });
          }
        },
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel"
        }
      },
      default: "attack",
      render: (html) => {
        html.find('.indirect-fire-toggle').on('change', (e) => {
          const checked = e.currentTarget.checked;
          html.find('.spotter-option').toggle(checked);
          html.find('.indirect-penalty').text(checked ? '(-4)' : '');
          if (!checked) {
            html.find('[name="spotter"]').prop('checked', false);
          }
        });
        html.find('[name="spotter"]').on('change', (e) => {
          const spotterChecked = e.currentTarget.checked;
          html.find('.indirect-penalty').text(spotterChecked ? '(-2)' : '(-4)');
        });
      }
    }).render(true);
  }

  /**
   * Load or reload a weapon: pick one of the spare stacks. Reloading with what is
   * already loaded tops the magazine up; anything else is swapped in.
   */
  async _onWeaponReload(event) {
    event.preventDefault();
    event.stopPropagation();
    const weapon = this._itemOf(event.currentTarget);
    if (!weapon) return;
    // Bows, tranq guns and the like carry their own ammunition.
    if (!weapon.system.ammoType) return this.actor.reloadWeapon(weapon.id);

    const loaded = this.actor.items.get(weapon.system.loadedAmmo);
    const spares = this.actor.getCompatibleAmmo(weapon.id);
    if (!spares.length) {
      ui.notifications.warn(`No compatible ammunition available for ${weapon.name}.`);
      return;
    }
    // Offer more of what is loaded first.
    spares.sort((a, b) => (b.name === loaded?.name) - (a.name === loaded?.name));

    const ammoId = await this._pickItem({
      title: `Load/Swap Ammo: ${weapon.name}`,
      label: 'Select Ammunition',
      intro: loaded ? `<p>Loaded: <strong>${esc(loaded.name)}</strong> (${this._ammoCount(loaded)})</p>` : '',
      options: spares.map(a => [a.id, `${a.name} (${this._ammoCount(a)})`])
    });
    if (ammoId) await this.actor.reloadWeapon(weapon.id, ammoId);
  }

  _ammoCount(ammo) {
    const { value, max } = ammo.system.quantity;
    return `${value}/${max}${ammo.system.ammoCategory === 'energy' ? ' PP' : ''}`;
  }

  /** Ask for one of `options` ([value, label] pairs). Resolves its value, or null when cancelled. */
  async _pickItem({ title, label, intro = '', options }) {
    const choice = await DialogV2.wait({
      window: { title },
      content: `${intro}
        <div class="form-group">
          <label>${label}</label>
          <select name="choice">${options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>
        </div>`,
      buttons: [
        { action: 'load', label: 'Load', icon: 'fa-solid fa-redo', default: true, callback: (ev, button) => button.form.elements.choice.value },
        { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }
      ],
      rejectClose: false
    });
    return choice && choice !== 'cancel' ? choice : null;
  }

  /**
   * Handle weapon unload
   * @param {Event} event The originating click event
   * @private
   */
  async _onWeaponUnload(event) {
    event.preventDefault();
    event.stopPropagation();

    let itemId = event.currentTarget.dataset.itemId;
    if (!itemId) {
      const li = $(event.currentTarget).parents(".item");
      itemId = li.data("itemId");
    }

    await this.actor.unloadAmmoFromWeapon(itemId);
  }

  /** Load ammo into a weapon from the ammo list. */
  async _onAmmoLoadIntoWeapon(event) {
    event.preventDefault();
    event.stopPropagation();
    const ammo = this._itemOf(event.currentTarget);
    if (!ammo) return;

    const weapons = this.actor.items.filter(i => i.type === 'weapon' && this.actor._isAmmoCompatible(i, ammo));
    if (!weapons.length) {
      ui.notifications.warn(`No weapons are compatible with ${ammo.name}.`);
      return;
    }
    const weaponId = await this._pickItem({
      title: `Load ${ammo.name} into Weapon`,
      label: 'Select Weapon',
      options: weapons.map(w => [w.id, `${w.name}${w.system.loadedAmmo ? ` (loaded: ${w.system.loadedAmmoName})` : ''}`])
    });
    if (weaponId) await this.actor.reloadWeapon(weaponId, ammo.id);
  }

  /**
   * Handle toggling an active effect's active state
   * @param {Event} event The change event
   */
  async _onEffectToggle(event) {
    event.preventDefault();
    const checkbox = event.currentTarget;
    const itemId = checkbox.dataset.itemId;
    const item = this.actor.items.get(itemId);
    if (!item) return;

    await item.update({ "system.active": checkbox.checked });
  }

  /**
   * Handle toggling an item effect's active state
   * @param {Event} event The change event
   */
  async _onItemEffectToggle(event) {
    event.preventDefault();
    const checkbox = event.currentTarget;
    const itemId = checkbox.dataset.itemId;
    const effectIndex = parseInt(checkbox.dataset.effectIndex);
    const item = this.actor.items.get(itemId);
    if (!item) return;

    const itemEffects = [...(item.system.itemEffects || [])];
    if (effectIndex >= 0 && effectIndex < itemEffects.length) {
      itemEffects[effectIndex].active = checkbox.checked;
      await item.update({ 'system.itemEffects': itemEffects });
    }
  }

  /**
   * Handle the drop of an Item onto the Actor sheet
   * @param {DragEvent} event The concluding drag event
   * @param {Object} data The drop data from the event
   * @override
   */
  async _onDropItem(event, data) {
    try {
      // Check if the user has permission to modify this actor
      if (!this.actor.isOwner) return false;

      // Retrieve the dropped item
      const item = await Item.implementation.fromDropData(data);
      if (!item) return false;

      // If the item is from the same actor, just sort it
      if (this.actor.uuid === item.parent?.uuid) {
        return this._onSortItem(event, item.toObject());
      }

      // Otherwise, create a copy of the item on this actor
      const itemData = item.toObject();
      return this._onDropItemCreate(itemData);
    } catch (err) {
      console.error("Mech Foundry | Error handling item drop:", err);
      ui.notifications?.error("Failed to drop item. See console for details.");
      return false;
    }
  }

  /**
   * Handle dropping of Item data onto the Actor sheet
   * @param {DragEvent} event The concluding drag event
   * @param {Object} data The dropped data transfer
   * @override
   */
  async _onDropItemCreate(itemData) {
    try {
      // Ensure itemData is an array
      const items = Array.isArray(itemData) ? itemData : [itemData];

      // Filter out items that cannot be added to this actor
      const toCreate = [];
      for (const item of items) {
        if (!SHEET_ITEM_TYPES.has(item.type)) {
          ui.notifications.warn(`${item.name} (${item.type}) can't be added to a ${this.actor.type}.`);
          continue;
        }
        const result = await this._onDropSingleItem(item);
        if (result) toCreate.push(result);
      }

      // Don't create if nothing to create
      if (toCreate.length === 0) return [];

      // Create the owned items
      const created = await this.actor.createEmbeddedDocuments("Item", toCreate);

      // Force a re-render to ensure the sheet updates
      this.render(false);

      return created;
    } catch (err) {
      console.error("Mech Foundry | Error creating dropped item:", err);
      ui.notifications?.error("Failed to create item. See console for details.");
      return [];
    }
  }

  /**
   * Process a single dropped item and prepare it for creation
   * @param {Object} itemData The item data being dropped
   * @returns {Object|null} The processed item data or null if it should be rejected
   * @private
   */
  async _onDropSingleItem(itemData) {
    // Clone the item data to avoid modifying the original
    const item = foundry.utils.deepClone(itemData);

    // Ensure system data exists
    item.system = item.system || {};

    // For activeEffect items dropped from compendiums or other actors, ensure defaults
    if (item.type === 'activeEffect') {
      // Set default values if not present
      item.system.active = item.system.active ?? true;
      item.system.effectType = item.system.effectType || 'persistent';
      item.system.continuousDamage = item.system.continuousDamage || { standardDamage: 0, fatigueDamage: 0 };
      // Ensure persistentModifiers is always an array (may be {} from old data)
      item.system.persistentModifiers = Array.isArray(item.system.persistentModifiers)
        ? item.system.persistentModifiers
        : [];
    }

    // Remove any properties that shouldn't be copied (like _id, ownership, etc.)
    delete item._id;
    delete item.ownership;
    delete item.folder;
    delete item.sort;

    return item;
  }
}
