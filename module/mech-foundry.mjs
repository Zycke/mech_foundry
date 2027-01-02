/**
 * Mech Foundry - A mech-based TTRPG system for Foundry VTT
 * Based on A Time of War mechanics from the BattleTech universe
 *
 * Core Mechanics:
 * - 2d6 + modifiers vs Target Number
 * - 8 Attributes: STR, BOD, RFL, DEX, INT, WIL, CHA, EDG
 * - Link Attribute Modifiers: 0=-4, 1=-2, 2-3=-1, 4-6=+0, 7-9=+1, 10=+2, 11+=floor(score/3) max +5
 * - Skills have TN, Complexity (S/C), Linked Attributes, and Skill Level
 */

// Import document classes
import { registerWrecks } from "./apps/wrecks.mjs";
import { registerAirFx } from "./apps/air-fx.mjs";
import { registerAutoStep } from "./apps/auto-step.mjs";
import { registerGroundOrders } from "./apps/ground-orders.mjs";
import { registerOrders } from "./helpers/tw-orders.mjs";
import { registerStarMap } from "./apps/star-map.mjs";
import { registerStarTraffic } from "./helpers/star-traffic.mjs";
import { registerSidePanels } from "./apps/side-panels.mjs";
import { registerTurnPrompt } from "./apps/turn-prompt.mjs";
import { trackerStrip, wireStrip } from "./helpers/tw-join.mjs";
import { registerAboard } from "./helpers/tw-aboard.mjs";
import { registerCrashes } from "./helpers/tw-crash.mjs";
import { MechFoundryActor } from "./documents/actor.mjs";
import { MechFoundryItem } from "./documents/item.mjs";
import { MechFoundryCombat, MechFoundryCombatant } from "./documents/combat.mjs";

// Import sheet classes
import { MechFoundryActorSheet } from "./sheets/actor-sheet.mjs";
import { MechFoundryItemSheet } from "./sheets/item-sheet.mjs";
import { MechFoundryCompanySheet } from "./sheets/company-sheet.mjs";
import { MechFoundryNavalShipSheet } from "./sheets/naval-ship-sheet.mjs";
import { MechFoundryMechSheet } from "./sheets/mech-sheet.mjs";
import { MechFoundryGroundVehicleSheet } from "./sheets/ground-vehicle-sheet.mjs";
import { MechFoundryAerospaceFighterSheet } from "./sheets/aerospace-fighter-sheet.mjs";
import { MechFoundryProtoMechSheet } from "./sheets/protomech-sheet.mjs";
import { MechFoundryBattleArmorSheet } from "./sheets/battle-armor-sheet.mjs";
import { MechFoundryInfantrySheet } from "./sheets/infantry-sheet.mjs";
import { isLocation } from "./helpers/locations.mjs";
import { registerRosterSync, upgradeCompanies } from "./helpers/roster.mjs";
import { registerCommand } from "./helpers/command.mjs";
import { registerRanks } from "./helpers/ranks.mjs";
import { MechFoundryInstallationSheet } from "./sheets/installation-sheet.mjs";

// Import helper/utility classes
import { preloadHandlebarsTemplates } from "./helpers/templates.mjs";
import { seedLifeModules } from "./helpers/life-module-seeder.mjs";
import { seedReferenceCompendia, rebuildReferenceConfig, registerReferenceSeederSettings } from "./helpers/reference-seeder.mjs";
import { seedWeapons } from "./helpers/weapon-seeder.mjs";
import { seedAmmo } from "./helpers/ammo-seeder.mjs";
import { unitComponentSeed } from "./data/unit-components.mjs";
import { unitSupplySeed } from "./data/unit-supplies.mjs";
import { seedArmor } from "./helpers/armor-seeder.mjs";
import { makeFolderedSeeder, seedCompendia } from "./helpers/pack-seeder.mjs";
import { ELECTRONICS_SEED } from "./data/electronics.mjs";
import { FIELD_GEAR_SEED } from "./data/field-gear.mjs";
import { MEDICAL_SEED } from "./data/medical.mjs";
import { VEHICLE_SEED } from "./data/vehicles.mjs";
import { seedCharacters } from "./helpers/premade-characters.mjs";

const seedElectronics = makeFolderedSeeder("mech-foundry.electronics", () => ELECTRONICS_SEED, "Electronics");
const seedFieldGear = makeFolderedSeeder("mech-foundry.gear", () => FIELD_GEAR_SEED, "Field Gear");
const seedMedical = makeFolderedSeeder("mech-foundry.medical", () => MEDICAL_SEED, "Medical");
const seedUnitComponents = makeFolderedSeeder("mech-foundry.unit-components", unitComponentSeed, "Unit Weapons & Components");
const seedUnitSupplies = makeFolderedSeeder("mech-foundry.unit-supplies", unitSupplySeed, "Unit Ammunition & Supplies");
const seedVehicles = makeFolderedSeeder("mech-foundry.vehicles", () => VEHICLE_SEED, "Vehicles");
import { CharacterWizard } from "./apps/character-wizard.mjs";
import { ShopApplication } from "./apps/shop.mjs";
import { ATOW_SKILLS, ATOW_TRAITS, ATOW_TRAIT_DESCRIPTIONS } from "./data/atow-lists.mjs";
import { woundDescription, conditionDescription } from "./data/status-descriptions.mjs";
import { SocketHandler } from "./helpers/socket-handler.mjs";
import { initGMRelay } from "./helpers/gm-relay.mjs";
import { registerPersonalCards } from "./helpers/personal-cards.mjs";
import { registerMovementTracking } from "./helpers/tw-movement.mjs";
import { registerHeadingRule } from "./helpers/tw-heading.mjs";
import { registerMoveRuler } from "./helpers/tw-ruler.mjs";
import { registerCarriedTokens } from "./helpers/tw-carry.mjs";
import { registerHiddenUnits } from "./helpers/tw-hidden.mjs";
import { checklistHTML, registerPhaseEnforcement, toggleChecklist } from "./helpers/tw-phase.mjs";
import { acknowledge, roundSummaryHTML } from "./helpers/tw-round.mjs";
import { redrawAllFacing, registerFacingDisplay, registerFacingKeys } from "./helpers/tw-facing-ui.mjs";
import { registerTerrainBehavior, registerTerrainDisplay } from "./helpers/tw-terrain.mjs";
import { registerTerrainPainter } from "./apps/terrain-painter.mjs";
import { registerMinefieldBehavior, registerMinefieldDisplay } from "./helpers/tw-mines.mjs";
import { rollPendingPSR } from "./helpers/tw-falls.mjs";
import { resolveAeroHeat, rollPendingControl } from "./helpers/tw-aero-flight.mjs";
import { resolveMechHeat } from "./helpers/tw-combat.mjs";
import { isAero } from "./helpers/tw-aero.mjs";
import { registerUnitStatuses } from "./helpers/tw-status.mjs";
import { registerCombatChat } from "./helpers/tw-chat.mjs";
import { registerToHitRefresh } from "./sheets/unit-sheet.mjs";
import { registerCoreTheme } from "./helpers/core-theme.mjs";
import { registerMegaMekImport } from "./helpers/megamek-import-ui.mjs";
import { registerSprites } from "./helpers/megamek-sprites.mjs";
import { registerCamouflage } from "./apps/camo-picker.mjs";
import { registerCombatHud, registerHudSettings } from "./apps/combat-hud.mjs";
import { registerAirMap } from "./apps/air-map.mjs";
import { registerGroundBattle } from "./apps/ground-battle.mjs";
import { registerOverflights } from "./helpers/tw-overflight.mjs";
import { registerWorkshop } from './apps/workshop.mjs';
import { registerCasualties } from './helpers/casualties.mjs';
import { registerClock } from './helpers/tw-clock.mjs';
import { registerCalendar } from './apps/calendar.mjs';
import { OpposedRollHelper } from "./helpers/opposed-rolls.mjs";
import { DiceMechanics } from "./helpers/dice-mechanics.mjs";
import { ItemEffectsHelper, EFFECT_CATEGORIES, getEffectTypeOptions } from "./helpers/effects-helper.mjs";

/* -------------------------------------------- */
/*  Init Hook                                   */
/* -------------------------------------------- */

Hooks.once('init', function() {
  console.log("Mech Foundry | Initializing A Time of War System");

  // Add custom constants for configuration
  game.mechfoundry = {
    MechFoundryActor,
    MechFoundryItem,
    DiceMechanics,
    /** Fire a Total Warfare area attack (Scene Region blast) — GM tool. */
    areaAttack: () => import("./helpers/tw-combat.mjs").then(m => m.areaAttack()),
    ItemEffectsHelper,
    EFFECT_CATEGORIES,
    getEffectTypeOptions,
    CharacterWizard,
    /** Open the character-creation wizard, optionally bound to an actor. */
    openCharacterWizard: (actor = null) => new CharacterWizard({ actor }).render(true),
    /** Open the equipment shop bound to an actor (defaults to the selected token/character). */
    openShop: (actor = null) => new ShopApplication({
      actor: actor ?? game.user?.character ?? canvas?.tokens?.controlled?.[0]?.actor ?? null
    }).render(true),
    ShopApplication,
    /** Manually (re)seed the Life Modules compendium, adding any missing starters. */
    reseedLifeModules: () => seedLifeModules({ force: true }),
    /** Manually (re)seed the Skills/Traits reference compendia, then refresh config. */
    reseedReferences: () => seedReferenceCompendia({ force: true }).then(rebuildReferenceConfig),
    /** Manually (re)seed the Weapons compendium, adding any missing entries. */
    reseedWeapons: () => seedWeapons({ force: true }),
    /** Overwrite already-seeded weapons with the current seed data (pushes data
     *  corrections; discards GM edits to those weapons). */
    refreshWeapons: () => seedWeapons({ refresh: true }),
    /** Manually (re)seed the Ammunition compendium, adding any missing entries. */
    reseedAmmo: () => seedAmmo({ force: true }),
    /** Overwrite already-seeded ammo with the current seed data (pushes data
     *  corrections; discards GM edits to those items). */
    refreshAmmo: () => seedAmmo({ refresh: true }),
    /** Manually (re)seed the Armor compendium, adding any missing entries. */
    reseedArmor: () => seedArmor({ force: true }),
    /** Overwrite already-seeded armor with the current seed data (pushes data
     *  corrections; discards GM edits to those items). */
    refreshArmor: () => seedArmor({ refresh: true }),
    /** Manually (re)seed the Electronics compendium, adding any missing entries. */
    reseedElectronics: () => seedElectronics({ force: true }),
    refreshElectronics: () => seedElectronics({ refresh: true }),
    /** Manually (re)seed the Field Gear compendium, adding any missing entries. */
    reseedFieldGear: () => seedFieldGear({ force: true }),
    refreshFieldGear: () => seedFieldGear({ refresh: true }),
    /** Manually (re)seed the Medical compendium, adding any missing entries. */
    reseedMedical: () => seedMedical({ force: true }),
    refreshMedical: () => seedMedical({ refresh: true }),
    /** Manually (re)seed the Unit Weapons & Components compendium, adding any missing entries. */
    reseedUnitComponents: () => seedUnitComponents({ force: true }),
    refreshUnitComponents: () => seedUnitComponents({ refresh: true }),
    /** Manually (re)seed the Unit Ammunition & Supplies compendium, adding any missing entries. */
    reseedUnitSupplies: () => seedUnitSupplies({ force: true }),
    refreshUnitSupplies: () => seedUnitSupplies({ refresh: true }),
    /** Manually (re)seed the Vehicles compendium, adding any missing entries. */
    reseedVehicles: () => seedVehicles({ force: true }),
    refreshVehicles: () => seedVehicles({ refresh: true }),
    /** Bring back ready-made characters deleted from their compendium. */
    reseedCharacters: () => seedCharacters({ force: true }),
    config: MECHFOUNDRY
  };

  // Canonical A Time of War skill / trait reference lists (wizard dropdowns +
  // trait tooltips). On config so a module or GM can override them.
  MECHFOUNDRY.skillsList = ATOW_SKILLS;
  MECHFOUNDRY.traitsList = ATOW_TRAITS;
  MECHFOUNDRY.traitDescriptions = ATOW_TRAIT_DESCRIPTIONS;

  // Define custom Document classes
  CONFIG.Actor.documentClass = MechFoundryActor;
  CONFIG.Item.documentClass = MechFoundryItem;
  CONFIG.Combat.documentClass = MechFoundryCombat;
  CONFIG.Combatant.documentClass = MechFoundryCombatant;
  // Map terrain: the "Mech Foundry Terrain" Scene Region behaviour.
  registerTerrainBehavior();
  registerMinefieldBehavior();

  // Token bar attributes for combat units: the derived Total Armor / Total
  // Structure pools (bars) plus heat as a trackable single value. These appear
  // in the token config dropdowns; new units default to armor/structure bars.
  CONFIG.Actor.trackableAttributes = {
    ...(CONFIG.Actor.trackableAttributes || {}),
    mech: { bar: ["derived.armorTotal", "derived.structureTotal"], value: ["heat.value"] },
    ground_vehicle: { bar: ["derived.armorTotal", "derived.structureTotal"], value: [] },
    aerospace_fighter: { bar: ["derived.armorTotal", "derived.structureTotal"], value: ["heat.value"] },
    small_craft: { bar: ["derived.armorTotal", "derived.structureTotal"], value: ["heat.value"] }
  };

  // Register sheet application classes (v14: use the namespaced document
  // collections and the appv1 core sheet classes rather than bare globals).
  const ActorsCollection = foundry.documents.collections.Actors;
  const ItemsCollection = foundry.documents.collections.Items;

  ActorsCollection.unregisterSheet("core", foundry.appv1.sheets.ActorSheet);
  ActorsCollection.registerSheet("mech-foundry", MechFoundryActorSheet, {
    makeDefault: true,
    types: ["character", "npc"],
    label: "MECHFOUNDRY.SheetActor"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryCompanySheet, {
    types: ["company"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetCompany"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryNavalShipSheet, {
    types: ["naval_ship"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetNavalShip"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryMechSheet, {
    types: ["mech"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetMech"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryGroundVehicleSheet, {
    types: ["ground_vehicle"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetGroundVehicle"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryAerospaceFighterSheet, {
    types: ["aerospace_fighter", "small_craft"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetAerospaceFighter"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryProtoMechSheet, {
    types: ["protomech"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetProtoMech"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryBattleArmorSheet, {
    types: ["battle_armor"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetBattleArmor"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryInfantrySheet, {
    types: ["infantry"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetInfantry"
  });
  ActorsCollection.registerSheet("mech-foundry", MechFoundryInstallationSheet, {
    types: ["installation"],
    makeDefault: true,
    label: "MECHFOUNDRY.SheetInstallation"
  });

  ItemsCollection.unregisterSheet("core", foundry.appv1.sheets.ItemSheet);
  ItemsCollection.registerSheet("mech-foundry", MechFoundryItemSheet, {
    makeDefault: true,
    label: "MECHFOUNDRY.SheetItem"
  });

  // Preload Handlebars templates
  preloadHandlebarsTemplates();

  // Register Handlebars helpers
  _registerHandlebarsHelpers();

  // Register system settings
  _registerSystemSettings();

  // What the compendia have been given so far
  registerReferenceSeederSettings();
});

/* -------------------------------------------- */
/*  Ready Hook                                  */
/* -------------------------------------------- */

Hooks.once('ready', async function() {
  console.log("Mech Foundry | System Ready");

  // Sockets first: other clients may already need this one (damage relay, defence prompts, shop approval).
  SocketHandler.initialize();
  initGMRelay();
  registerAirFx();
  registerWrecks();
  ShopApplication.initSocket();

  // Add the built-in items this world hasn't been given yet (active GM only; never
  // throws), then rebuild the skill / trait lists FROM the compendia so GM edits
  // reach the wizard.
  await upgradeCompanies();
  await seedCompendia();
  try { await rebuildReferenceConfig(); }
  catch (err) { console.error("mech-foundry | Reading the skill and trait compendia failed", err); }


  // Make OpposedRollHelper available globally
  game.mechfoundry.OpposedRollHelper = OpposedRollHelper;
});

/* -------------------------------------------- */
/*  System Configuration                        */
/* -------------------------------------------- */

const MECHFOUNDRY = {
  attributes: {
    str: "MECHFOUNDRY.AttributeStr",
    bod: "MECHFOUNDRY.AttributeBod",
    rfl: "MECHFOUNDRY.AttributeRfl",
    dex: "MECHFOUNDRY.AttributeDex",
    int: "MECHFOUNDRY.AttributeInt",
    wil: "MECHFOUNDRY.AttributeWil",
    cha: "MECHFOUNDRY.AttributeCha",
    edg: "MECHFOUNDRY.AttributeEdg"
  },
  skillComplexity: {
    S: "MECHFOUNDRY.ComplexitySimple",
    C: "MECHFOUNDRY.ComplexityComplex"
  },
  traitTypes: {
    positive: "MECHFOUNDRY.TraitPositive",
    negative: "MECHFOUNDRY.TraitNegative"
  },
  // Ammunition families. A weapon and an ammo item are compatible when their
  // `ammoType` matches (and, for ordnance families, their ordnance class too).
  // Weapons get their ammoType automatically from the seed; the field is an
  // editable dropdown so a GM can override it.
  ammoTypes: {
    "": "None / single-use",
    ballistic: "Ballistic (slug rounds)",
    flechette: "Flechette / shotgun / needler",
    gauss: "Gauss slugs",
    gyrojet: "Gyrojet rockets",
    "power-pack": "Power pack (energy)",
    grenade: "Grenade (ordnance)",
    mortar: "Mortar (ordnance)",
    missile: "Missile (ordnance)",
    recoilless: "Recoilless (ordnance)",
    mine: "Mine (ordnance)",
    ordnance: "Ordnance (generic, by class)"
  },
  // Ordnance families require a matching class letter (A-E) between weapon & ammo.
  ordnanceAmmoTypes: ["grenade", "mortar", "missile", "recoilless", "mine"],
  ordnanceClasses: ["", "A", "B", "C", "D", "E"],
  weaponTypes: {
    melee: "MECHFOUNDRY.WeaponMelee",
    ranged: "MECHFOUNDRY.WeaponRanged",
    thrown: "MECHFOUNDRY.WeaponThrown"
  },
  // Target Numbers
  targetNumbers: {
    skillCheck: 7, // Default, varies by skill
    singleAttribute: 12,
    doubleAttribute: 18,
    consciousness: 7
  },
  // Range modifiers for ranged combat
  rangeModifiers: {
    pointBlank: 1,
    short: 0,
    medium: -2,
    long: -4,
    extreme: -6
  },
  // Cover modifiers
  coverModifiers: {
    light: -1,
    moderate: -2,
    heavy: -3,
    full: -4
  },
  // Size modifiers
  sizeModifiers: {
    monstrous: 5,
    veryLarge: 3,
    large: 1,
    medium: 0,
    small: -1,
    verySmall: -2,
    extremelySmall: -3,
    tiny: -4
  },
  // Phenotype configurations (A Time of War p.116)
  phenotypes: {
    normal: {
      label: "Normal Human",
      modifiers: { str: 0, bod: 0, dex: 0, rfl: 0, int: 0, wil: 0, cha: 0, edg: 0 },
      maxValues: { str: 8, bod: 8, dex: 8, rfl: 8, int: 8, wil: 8, cha: 9, edg: 9 },
      bonusTraits: []
    },
    aerospace: {
      label: "Aerospace",
      clanOnly: true,
      modifiers: { str: -1, bod: -1, dex: 2, rfl: 2, int: 0, wil: 0, cha: 0, edg: 0 },
      maxValues: { str: 7, bod: 7, dex: 9, rfl: 9, int: 8, wil: 8, cha: 9, edg: 8 },
      bonusTraits: ["G-Tolerance", "Glass Jaw", "Field Aptitude: Clan Fighter Pilot"]
    },
    elemental: {
      label: "Elemental",
      clanOnly: true,
      modifiers: { str: 2, bod: 1, dex: -1, rfl: 0, int: 1, wil: 0, cha: 0, edg: 0 },
      maxValues: { str: 9, bod: 9, dex: 7, rfl: 8, int: 9, wil: 8, cha: 9, edg: 8 },
      bonusTraits: ["Toughness", "Field Aptitude: Elemental"]
    },
    mechwarrior: {
      label: "MechWarrior",
      clanOnly: true,
      modifiers: { str: 0, bod: 0, dex: 1, rfl: 1, int: 0, wil: 0, cha: 0, edg: 0 },
      maxValues: { str: 8, bod: 8, dex: 9, rfl: 9, int: 8, wil: 8, cha: 9, edg: 8 },
      bonusTraits: ["Field Aptitude: Clan MechWarrior"]
    }
  }
};

/* -------------------------------------------- */
/*  Handlebars Helpers                          */
/* -------------------------------------------- */

function _registerHandlebarsHelpers() {
  // Equality check
  Handlebars.registerHelper('eq', function(a, b) {
    return a === b;
  });

  // Greater than or equal
  Handlebars.registerHelper('gte', function(a, b) {
    return a >= b;
  });

  // Less than
  Handlebars.registerHelper('lt', function(a, b) {
    return a < b;
  });

  // Greater than
  Handlebars.registerHelper('gt', function(a, b) {
    return a > b;
  });

  // Format modifier with sign
  Handlebars.registerHelper('formatMod', function(value) {
    if (value >= 0) return `+${value}`;
    return `${value}`;
  });

  // Hover-tooltip text for a wound type / medical condition (combat tab).
  Handlebars.registerHelper('woundDescription', function(type) {
    return woundDescription(type);
  });
  Handlebars.registerHelper('conditionDescription', function(key) {
    return conditionDescription(key);
  });

  // Thousands-separated number (e.g. 1000000 -> "1,000,000"), used for C-bill and
  // other large-number displays. Overrides Foundry's core `numberFormat` as a
  // safe superset: adds comma grouping while still honouring the `decimals` and
  // `sign` hash options and preserving precision when no decimals are requested.
  Handlebars.registerHelper('numberFormat', function(value, options) {
    const hash = (options && options.hash) || {};
    const n = Number(value);
    if (!Number.isFinite(n)) return value ?? '';
    const opts = { useGrouping: true };
    if (Number.isInteger(hash.decimals)) {
      opts.minimumFractionDigits = hash.decimals;
      opts.maximumFractionDigits = hash.decimals;
    } else {
      opts.maximumFractionDigits = 20; // don't lose precision when unspecified
    }
    let str = n.toLocaleString('en-US', opts);
    if (hash.sign && n >= 0) str = `+${str}`;
    return str;
  });

  // Math operations
  Handlebars.registerHelper('add', function(a, b) {
    return a + b;
  });

  Handlebars.registerHelper('subtract', function(a, b) {
    return a - b;
  });

  // "+ 2" / "- 3", for showing what a roll is made of; negate=true flips the sign.
  Handlebars.registerHelper('signed', function(value, options) {
    const n = (Number(value) || 0) * (options?.hash?.negate ? -1 : 1);
    return n < 0 ? `- ${-n}` : `+ ${n}`;
  });

  // Absolute value
  Handlebars.registerHelper('abs', function(value) {
    return Math.abs(value);
  });

  // Uppercase a string (e.g. attribute keys shown in the Links column)
  Handlebars.registerHelper('upper', function(value) {
    return String(value ?? '').toUpperCase();
  });

  // Not equal
  Handlebars.registerHelper('ne', function(a, b) {
    return a !== b;
  });

  // Repeat helper for damage/fatigue bubbles
  Handlebars.registerHelper('times', function(n, block) {
    let result = '';
    for (let i = 0; i < n; i++) {
      result += block.fn(i);
    }
    return result;
  });
}

/* -------------------------------------------- */
/*  System Settings                             */
/* -------------------------------------------- */

function _registerSystemSettings() {
  // Let players' attacks damage units they don't own by relaying the write through
  // the active GM's client (see helpers/gm-relay.mjs).
  game.settings.register("mech-foundry", "gmDamageRelay", {
    name: "MECHFOUNDRY.SettingGMDamageRelay",
    hint: "MECHFOUNDRY.SettingGMDamageRelayHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register("mech-foundry", "tokenFacingOffset", {
    name: "MECHFOUNDRY.SettingTokenFacingOffset",
    hint: "MECHFOUNDRY.SettingTokenFacingOffsetHint",
    scope: "world", config: true, type: Number, default: 0,
    choices: { 0: "Up", 90: "Right", 180: "Down", 270: "Left" }
  });
  game.settings.register("mech-foundry", "importMegaMekSprites", {
    name: "MECHFOUNDRY.SettingImportSprites",
    hint: "MECHFOUNDRY.SettingImportSpritesHint",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register("mech-foundry", "showFacing", {
    name: "MECHFOUNDRY.SettingShowFacing",
    hint: "MECHFOUNDRY.SettingShowFacingHint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => redrawAllFacing()
  });
  game.settings.register("mech-foundry", "showFiringArcs", {
    name: "MECHFOUNDRY.SettingShowFiringArcs",
    hint: "MECHFOUNDRY.SettingShowFiringArcsHint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => redrawAllFacing()
  });
  game.settings.register("mech-foundry", "firingArcLength", {
    name: "MECHFOUNDRY.SettingFiringArcLength",
    hint: "MECHFOUNDRY.SettingFiringArcLengthHint",
    scope: "client", config: true, type: Number, default: 1,
    range: { min: 0.5, max: 10, step: 0.5 },
    onChange: () => redrawAllFacing()
  });
  registerFacingKeys();
  registerHudSettings();
  registerTurnPrompt();
  registerAutoStep();
  registerSidePanels();
  registerStarTraffic();
  registerStarMap();

  game.settings.register("mech-foundry", "enforceMovementPhase", {
    name: "MECHFOUNDRY.SettingEnforceMovementPhase",
    hint: "MECHFOUNDRY.SettingEnforceMovementPhaseHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register("mech-foundry", "turnOrder", {
    name: "MECHFOUNDRY.SettingTurnOrder",
    hint: "MECHFOUNDRY.SettingTurnOrderHint",
    scope: "world",
    config: true,
    type: String,
    choices: { low: "MECHFOUNDRY.TurnOrderLow", off: "MECHFOUNDRY.TurnOrderOff" },
    default: "low",
    onChange: () => { for (const c of game.combats ?? []) c.setupTurns?.(); ui.combat?.render?.(); }
  });
  game.settings.register("mech-foundry", "noSidewaysMoves", {
    name: "MECHFOUNDRY.SettingNoSideways",
    hint: "MECHFOUNDRY.SettingNoSidewaysHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register("mech-foundry", "autoMoveRolls", {
    name: "MECHFOUNDRY.SettingAutoMoveRolls",
    hint: "MECHFOUNDRY.SettingAutoMoveRollsHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register("mech-foundry", "weaponFx", {
    name: "MECHFOUNDRY.SettingWeaponFx", hint: "MECHFOUNDRY.SettingWeaponFxHint", scope: "world", config: true, type: String, default: "builtin",
    choices: { builtin: "MECHFOUNDRY.SettingWeaponFxBuiltin", aa: "MECHFOUNDRY.SettingWeaponFxAA", off: "MECHFOUNDRY.SettingWeaponFxOff" }
  });
  game.settings.register("mech-foundry", "weaponFires", {
    name: "MECHFOUNDRY.SettingWeaponFires",
    hint: "MECHFOUNDRY.SettingWeaponFiresHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register("mech-foundry", "fireSpread", {
    name: "MECHFOUNDRY.SettingFireSpread",
    hint: "MECHFOUNDRY.SettingFireSpreadHint",
    scope: "world",
    config: true,
    type: String,
    choices: { off: "Fires don't spread", 0: "Wind blows north", 45: "Wind blows north-east", 90: "Wind blows east", 135: "Wind blows south-east", 180: "Wind blows south", 225: "Wind blows south-west", 270: "Wind blows west", 315: "Wind blows north-west" },
    default: "off"
  });
  // The calendar (tw-clock.mjs): the date world time counts from, and how far the bases' work has been carried on.
  game.settings.register("mech-foundry", "calendarStart", { scope: "world", config: false, type: String, default: "3025-01-01" });
  game.settings.register("mech-foundry", "calendarNotes", { scope: "world", config: false, type: Array, default: [] });
  game.settings.register("mech-foundry", "clockDone", { scope: "world", config: false, type: Number, default: -1 });
  game.settings.register("mech-foundry", "vehicleCrewsSurvive", {
    name: "MECHFOUNDRY.SettingCrewsSurvive",
    hint: "MECHFOUNDRY.SettingCrewsSurviveHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register("mech-foundry", "autoDisplace", {
    name: "MECHFOUNDRY.SettingAutoDisplace",
    hint: "MECHFOUNDRY.SettingAutoDisplaceHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  /* ---- Character creation (GM-tunable) --------------------------------- */

  // Starting XP pool for the character-creation wizard (ATOW default 5000).
  game.settings.register("mech-foundry", "creationStartingXP", {
    name: "MECHFOUNDRY.SettingCreationStartingXP",
    hint: "MECHFOUNDRY.SettingCreationStartingXPHint",
    scope: "world",
    config: true,
    type: Number,
    default: 5000
  });

  // How strictly the wizard enforces prerequisites / phenotype caps / stages.
  game.settings.register("mech-foundry", "creationStrictness", {
    name: "MECHFOUNDRY.SettingCreationStrictness",
    hint: "MECHFOUNDRY.SettingCreationStrictnessHint",
    scope: "world",
    config: true,
    type: String,
    default: "permissive",
    choices: {
      permissive: "MECHFOUNDRY.SettingCreationStrictnessPermissive",
      strict: "MECHFOUNDRY.SettingCreationStrictnessStrict"
    }
  });
}

/* -------------------------------------------- */
/*  Combat Hooks                                */
/* -------------------------------------------- */

// Total Warfare: per-turn hexes moved, from token moves during combat.
registerMovementTracking();
registerCarriedTokens();
registerPhaseEnforcement(); // after movement tracking: reads its measured distance
registerHeadingRule();
registerMoveRuler();
registerFacingDisplay();
registerHiddenUnits();
// Terrain regions: colour / name them; show the terrain under a hovered token.
registerTerrainDisplay();
registerMinefieldDisplay();
registerTerrainPainter();
// Token status icons mirror unit conditions (prone, shut down, PSR pending…).
registerUnitStatuses();
registerCrashes();
registerAboard();
// Roll PSR / Apply / Undo buttons on combat chat cards.
registerCombatChat();
// Apply Damage and Block / Both Deal Damage on personal combat cards.
registerPersonalCards();
// Weapon rows show to-hit vs the current target; keep them fresh.
Hooks.once("ready", () => registerToHitRefresh());
// "Import MegaMek Units" button in the Actors sidebar.
registerMegaMekImport();
registerSprites();
registerCamouflage();
registerCombatHud();
registerAirMap();
registerGroundBattle();
registerOverflights();
registerWorkshop();
registerCasualties();
registerOrders();
registerGroundOrders();
registerClock();
registerCalendar();
registerCoreTheme();
registerRosterSync();
registerCommand();
registerRanks();

// Actors tab: build a new character with the creation wizard.
Hooks.on("renderActorDirectory", (app, element) => {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root || !game.user.can?.("ACTOR_CREATE") || root.querySelector(".mf-create-character")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mf-create-character";
  button.innerHTML = '<i class="fas fa-hat-wizard"></i> Create Character';
  button.addEventListener("click", (ev) => { ev.preventDefault(); new CharacterWizard().render(true); });
  (root.querySelector(".header-actions") ?? root.querySelector(".directory-header") ?? root).append(button);
});

// Override initiative formula
Hooks.once("init", function() {
  CONFIG.Combat.initiative = {
    formula: "2d6",
    decimals: 2
  };
});

// Combat Sense (3d6, keep the highest 2) is rolled by MechFoundryCombatant (documents/combat.mjs).
// Initiative ties are broken by RFL in MechFoundryCombat#_sortCombatants
// (see documents/combat.mjs) — sorting the derived combat.turns array here
// would have no persistent effect.

// A new round, a new phase or the end of combat changes what a unit can do:
// refresh open unit sheets so their weapon badges and buttons update.
function refreshCombatantSheets(combat) {
  for (const c of combat?.combatants ?? []) {
    const sheet = c.actor?.sheet;
    if (sheet?.rendered) sheet.render(false);
  }
}
Hooks.on("updateCombat", (combat, changes) => {
  if ("round" in changes || foundry.utils.hasProperty(changes, "flags.mech-foundry.phase")) refreshCombatantSheets(combat);
});
Hooks.on("deleteCombat", (combat) => refreshCombatantSheets(combat));

// Initiative is kept for the whole fight: a unit joining after it was rolled rolls its own.
Hooks.on("createCombatant", async (combatant) => {
  const combat = combatant.parent;
  if (!game.users.activeGM?.isSelf || !combat?.started || !combat.hasUnits || combat.phaseName === 'Initiative' || Number.isFinite(combatant.initiative)) return;
  await combat.rollInitiative([combatant.id]);
});

// Total Warfare turn-phase bar in the combat tracker. The tracker re-renders
// in parts, so an existing bar is refreshed rather than skipped.
Hooks.on("renderCombatTracker", (app, html) => {
  const combat = game.combat;
  const el = html?.nodeType === 1 ? html : html?.[0]; // (in a window of its own it isn't this window's HTMLElement)
  if (!el) return;
  let bar = el.querySelector(".tw-phase-bar");
  if (!combat || typeof combat.nextPhase !== "function") { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "tw-phase-bar";
    // (popped out it is a window: under its header)
    (el.querySelector(":scope > .window-content") ?? el).prepend(bar);
  }
  bar.innerHTML = `<span class="tw-phase-label">Round ${combat.round || 0} · Phase: <strong>${combat.phaseName}</strong></span>` +
    (game.user.isGM ? `<button type="button" class="tw-prev-phase" title="Previous phase (nothing already resolved is undone)"><i class="fas fa-backward-step"></i></button>` +
      (combat.phaseName === 'End' && combat.started
        ? `<button type="button" class="tw-next-phase tw-next-round">Start Round ${(combat.round || 0) + 1} <i class="fas fa-forward-step"></i></button>`
        : `<button type="button" class="tw-next-phase"><i class="fas fa-forward-step"></i> Next Phase</button>`) : "");
  bar.querySelector(".tw-next-phase")?.addEventListener("click", () => game.combat?.nextPhase());
  bar.querySelector(".tw-prev-phase")?.addEventListener("click", () => game.combat?.previousPhase());
  // What a player can do about their own units.
  el.querySelectorAll(".tw-my-units").forEach(n => n.remove());
  const strip = trackerStrip(combat);
  if (strip) { bar.insertAdjacentHTML("afterend", strip); wireStrip(el.querySelector(".tw-my-units"), combat); }
  // GM phase checklist (the round summary in the End Phase): what each unit has done.
  el.querySelectorAll(".tw-phase-checklist, .tw-round-summary").forEach(n => n.remove());
  if (game.user.isGM && combat.started) {
    const wrap = document.createElement("div");
    wrap.innerHTML = combat.phaseName === 'End' ? roundSummaryHTML(combat) : checklistHTML(combat);
    const panel = wrap.firstElementChild;
    if (panel) {
      bar.after(panel);
      panel.querySelectorAll(".tw-check-tick").forEach(a => a.addEventListener("click", (ev) => { ev.preventDefault(); toggleChecklist(combat, a.dataset.combatantId); }));
      panel.querySelector(".tw-check-heat")?.addEventListener("click", () => combat._resolveHeat?.());
      panel.querySelectorAll(".tw-rs-act").forEach(b => b.addEventListener("click", async (ev) => {
        ev.preventDefault();
        // The combatant id tells unlinked tokens of one actor apart.
        const actor = combat.combatants.get(b.dataset.combatantId)?.actor ?? game.actors.get(b.dataset.actorId);
        if (b.dataset.action === 'ack') return acknowledge(combat, b.dataset.combatantId);
        if (!actor) return;
        if (b.dataset.action === 'roll') return isAero(actor) ? rollPendingControl(actor) : rollPendingPSR(actor);
        if (b.dataset.action === 'heat') return isAero(actor) ? resolveAeroHeat(actor, true) : resolveMechHeat(actor, true);
      }));
    }
  }
});
// New combat cards feed the End Phase summary.
Hooks.on("createChatMessage", (message) => {
  if (game.user.isGM && game.combat?.phaseName === 'End' && message.flags?.['mech-foundry']?.summary) ui.combat?.render?.();
});
// A phase change is only a flag update: make sure the tracker shows it.
Hooks.on("updateCombat", (combat, changes) => {
  if (foundry.utils.hasProperty(changes, "flags.mech-foundry.phase")) ui.combat?.render?.();
});

// Total Warfare area-attack tool in the token scene controls (GM only).
Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user.isGM) return;
  const tools = controls?.tokens?.tools; // v14: records keyed by name
  if (!tools) return;
  tools.twAreaAttack = {
    name: "twAreaAttack",
    title: "Area Attack (Total Warfare)",
    icon: "fa-solid fa-burst",
    order: Object.keys(tools).length,
    button: true,
    onChange: () => game.mechfoundry?.areaAttack?.()
  };
});

// Reset firstAidUsedThisCombat when combat ends
Hooks.on("deleteCombat", async (combat) => {
  // Only run for the GM to prevent duplicate processing
  if (!game.user.isGM) return;

  // Reset first aid flag for all actors that were in combat
  for (const combatant of combat.combatants) {
    let actor = combatant.actor;
    if (!actor) continue;

    if (actor.system.firstAidUsedThisCombat) {
      await actor.update({ "system.firstAidUsedThisCombat": false });
    }
  }
});

// Bleeding and continuous damage at the end of each round. Whoever advances the
// round, the active GM's client does the work, once per round: stepping back
// and forward again doesn't repeat it.
Hooks.on("updateCombat", async (combat, changes) => {
  if (!game.users.activeGM?.isSelf || !(changes.round > 1)) return;
  if (changes.round <= (combat.getFlag("mech-foundry", "upkeepRound") ?? 1)) return;
  await combat.setFlag("mech-foundry", "upkeepRound", changes.round);
  for (const combatant of combat.combatants) {
    const actor = combatant.actor; // a token's own actor, if unlinked
    if (["character", "npc"].includes(actor?.type)) await roundUpkeep(actor);
  }
});

/** A character's end-of-round damage: 1 from bleeding, plus active continuous-damage effects. */
async function roundUpkeep(actor) {
  const effects = actor.items.filter(i => i.type === "activeEffect" && i.system.active && i.system.effectType === "continuous_damage")
    .map(i => ({ name: i.name, standard: Number(i.system.continuousDamage?.standardDamage) || 0, fatigue: Number(i.system.continuousDamage?.fatigueDamage) || 0 }))
    .filter(e => e.standard > 0 || e.fatigue > 0);
  if (actor.system.bleeding) effects.unshift({ name: "Bleeding", standard: 1, fatigue: 0 });
  if (!effects.length) return;
  const sum = (k) => effects.reduce((t, e) => t + e[k], 0);
  const taken = await actor.takeRoundDamage({ standard: sum("standard"), fatigue: sum("fatigue") });
  const parts = ["standard", "fatigue"].filter(k => sum(k)).map(k => `${sum(k)} ${k} damage (${taken[k][0]} → ${taken[k][1]})`);
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="mech-foundry continuous-damage"><i class="fas fa-tint"></i> <strong>${esc(actor.name)}</strong> takes ${parts.join(" and ")}: <em>${esc(effects.map(e => e.name).join(", "))}</em></div>`
  });
}

/* -------------------------------------------- */
/*  Vision Effect Hooks                         */
/* -------------------------------------------- */

/**
 * Apply vision and light effects from equipped items to tokens
 * This integrates with Foundry's vision and lighting system
 *
 * Vision Modes (Foundry built-in):
 * - basic: Standard default vision
 * - darkvision: Desaturated vision in darkness, colors in lit areas
 * - monochromatic: No colors regardless of light source
 * - tremorsense: Radar-sweep visual effect
 * - lightAmplification: Night-vision goggles effect (green-tinted)
 */
async function applyVisionEffects(token, actor) {
  if (!token || !actor) return;

  // Calculate vision effects fresh from items (don't rely on cached actor.system.visionEffects
  // as it may not have been recalculated yet after an item update)
  const updates = ItemEffectsHelper.tokenVisionUpdate(token.document, ItemEffectsHelper.getVisionEffects(actor));
  if (updates) await token.document?.update(updates);
}

// Update token vision when a token is created
Hooks.on('createToken', async (tokenDocument, options, userId) => {
  if (game.user.id !== userId) return;

  const actor = tokenDocument.actor;
  if (!actor) return;

  // Delay to ensure token is fully created
  setTimeout(async () => {
    const token = canvas.tokens?.get(tokenDocument.id);
    if (token) {
      await applyVisionEffects(token, actor);
    }
  }, 100);
});

// Update token vision when actor items change (equip/unequip or effect toggle)
Hooks.on('updateItem', async (item, changes, options, userId) => {
  if (game.user.id !== userId) return;

  // Check if carryStatus changed (equip/unequip) or itemEffects changed (toggle)
  if (!changes.system?.carryStatus && !changes.system?.equipped && !changes.system?.itemEffects) return;

  const actor = item.parent;
  if (!actor) return;

  // Find all tokens for this actor and update their vision
  const tokens = actor.getActiveTokens();
  for (const token of tokens) {
    await applyVisionEffects(token, actor);
  }
});

// Update token vision when actor is updated (in case effects change)
Hooks.on('updateActor', async (actor, changes, options, userId) => {
  if (game.user.id !== userId) return;

  // Find all tokens for this actor and update their vision
  const tokens = actor.getActiveTokens();
  for (const token of tokens) {
    await applyVisionEffects(token, actor);
  }
});

/** Data a unit's status is made of (see unitDestroyed): a change to it shows on open company and ship sheets. */
const UNIT_STATUS_FIELDS = ['armor', 'structure', 'structuralIntegrity', 'systemHits', 'critSlots', 'pilot', 'conditions', 'crits', 'crew', 'troopers'];
const UNIT_TYPES = ['mech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech', 'battle_armor', 'infantry', 'naval_ship'];

/**
 * Redraw the open sheets that show an actor that changed: a company lists its
 * locations' supplies, people and departments and its units' condition; a ship
 * shows the units in its bays; a location shows who has a post there. Runs on
 * every client (rendering is local).
 */
Hooks.on('updateActor', (actor, changes) => {
  const sys = changes?.system ?? {}, location = isLocation(actor);
  const unit = UNIT_TYPES.includes(actor.type) && ('name' in changes || UNIT_STATUS_FIELDS.some(k => k in sys));
  const posts = actor.type === 'company' && ('locations' in sys || 'mtoe' in sys);
  if (!location && !unit && !posts) return;
  for (const other of game.actors) {
    if (other === actor || !other.sheet?.rendered) continue;
    const shows = other.type === 'company'
      ? (location && (other.system.locations || []).some(l => l.actorId === actor.id)) || (unit && (other.system.mtoe || []).some(box => (box.units || []).some(u => u.actorId === actor.id)))
      : isLocation(other) && (posts || (unit && other.type === 'naval_ship'));
    if (shows) other.sheet.render(false);
  }
});
