/**
 * Define a set of template paths to pre-load
 * Pre-loaded templates are compiled and cached for fast access when rendering
 * @return {Promise}
 */
export const preloadHandlebarsTemplates = async function() {
  return foundry.applications.handlebars.loadTemplates([
    // Actor sheets
    "systems/mech-foundry/templates/actor/actor-character-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-npc-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-limited-sheet.hbs",
    "systems/mech-foundry/templates/actor/parts/carry-status.hbs",
    "systems/mech-foundry/templates/actor/actor-company-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-naval_ship-sheet.hbs",
    "systems/mech-foundry/templates/actor/parts/ship-arc-weapons.hbs",
    "systems/mech-foundry/templates/actor/parts/attached-infantry.hbs",
    "systems/mech-foundry/templates/actor/parts/weapon-special.hbs",
    "systems/mech-foundry/templates/actor/parts/weapon-markers.hbs",
    "systems/mech-foundry/templates/actor/parts/unit-gear.hbs",
    "systems/mech-foundry/templates/actor/parts/armor-type.hbs",
    "systems/mech-foundry/templates/actor/parts/armor-effects.hbs",
    "systems/mech-foundry/templates/actor/parts/weapon-animations.hbs",
    "systems/mech-foundry/templates/actor/parts/weapon-table.hbs",
    "systems/mech-foundry/templates/actor/actor-mech-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-ground_vehicle-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-aerospace_fighter-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-protomech-sheet.hbs",
    "systems/mech-foundry/templates/actor/parts/pilot-block.hbs",
    "systems/mech-foundry/templates/actor/actor-battle_armor-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-infantry-sheet.hbs",
    "systems/mech-foundry/templates/actor/actor-installation-sheet.hbs",
    "systems/mech-foundry/templates/actor/parts/location-supplies.hbs",
    "systems/mech-foundry/templates/actor/parts/location-personnel.hbs",
    "systems/mech-foundry/templates/actor/parts/location-units.hbs",
    "systems/mech-foundry/templates/actor/parts/mtoe-vehicle.hbs",
    "systems/mech-foundry/templates/actor/parts/mtoe-condition.hbs",
    "systems/mech-foundry/templates/actor/parts/mtoe-node.hbs",
    "systems/mech-foundry/templates/actor/parts/mtoe-panel.hbs",
    "systems/mech-foundry/templates/apps/transfer.hbs",
    "systems/mech-foundry/templates/hud/command-bar.hbs",
    "systems/mech-foundry/templates/hud/move-gauge.hbs",
    "systems/mech-foundry/templates/hud/heat-gauge.hbs",
    "systems/mech-foundry/templates/hud/token-card.hbs",

    // Item sheets
    "systems/mech-foundry/templates/item/item-skill-sheet.hbs",

    // Item partials
    "systems/mech-foundry/templates/item/parts/item-effects.hbs",
    "systems/mech-foundry/templates/item/item-trait-sheet.hbs",
    "systems/mech-foundry/templates/item/item-weapon-sheet.hbs",
    "systems/mech-foundry/templates/item/item-armor-sheet.hbs",
    "systems/mech-foundry/templates/item/item-vehicle-sheet.hbs",
    "systems/mech-foundry/templates/item/item-fuel-sheet.hbs",
    "systems/mech-foundry/templates/item/item-electronics-sheet.hbs",
    "systems/mech-foundry/templates/item/item-healthcare-sheet.hbs",
    "systems/mech-foundry/templates/item/item-prosthetics-sheet.hbs",
    "systems/mech-foundry/templates/item/item-drugpoison-sheet.hbs",
    "systems/mech-foundry/templates/item/item-activeEffect-sheet.hbs",
    "systems/mech-foundry/templates/item/item-ammo-sheet.hbs",
    "systems/mech-foundry/templates/item/item-personnel-sheet.hbs",
    "systems/mech-foundry/templates/item/item-supplies-sheet.hbs",
    "systems/mech-foundry/templates/item/item-component-sheet.hbs",
    "systems/mech-foundry/templates/item/item-lifeModule-sheet.hbs",

    // Application windows
    "systems/mech-foundry/templates/apps/character-wizard.hbs",
    "systems/mech-foundry/templates/apps/shop.hbs",
    "systems/mech-foundry/templates/apps/parts/wizard-grants.hbs",
    "systems/mech-foundry/templates/apps/parts/wizard-variant-picker.hbs",
    "systems/mech-foundry/templates/apps/parts/wizard-field-picker.hbs",
    "systems/mech-foundry/templates/apps/parts/wizard-field-card.hbs",

    // Chat partials
    "systems/mech-foundry/templates/chat/skill-roll.hbs",
    "systems/mech-foundry/templates/chat/weapon-attack.hbs",
    "systems/mech-foundry/templates/chat/parts/personal-damage.hbs",
    "systems/mech-foundry/templates/chat/parts/personal-hit.hbs",
    "systems/mech-foundry/templates/chat/tw-volley.hbs",
    "systems/mech-foundry/templates/chat/parts/tw-hit-result.hbs",
    "systems/mech-foundry/templates/chat/parts/tw-alerts.hbs",
    "systems/mech-foundry/templates/chat/parts/tw-locs.hbs",
    "systems/mech-foundry/templates/chat/parts/tw-shot-details.hbs",
    "systems/mech-foundry/templates/chat/parts/tw-roll-line.hbs",
    "systems/mech-foundry/templates/chat/tw-heat.hbs",
    "systems/mech-foundry/templates/chat/tw-psr.hbs",
    "systems/mech-foundry/templates/chat/casualties.hbs",
    "systems/mech-foundry/templates/chat/aoe-attack.hbs",
    "systems/mech-foundry/templates/chat/opposed-roll.hbs",

    // Dialog partials
    "systems/mech-foundry/templates/dialog/defender-prompt.hbs",
    "systems/mech-foundry/templates/apps/air-map.hbs"
  ]);
};
