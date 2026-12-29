import { MechFoundryActorSheetV2 } from "./base-actor-sheet.mjs";

/**
 * Installation Actor Sheet (ApplicationV2) - placeholder for future expansion.
 * @extends {MechFoundryActorSheetV2}
 */
export class MechFoundryInstallationSheet extends MechFoundryActorSheetV2 {

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "installation-sheet"]
  };

  /** @override */
  static PARTS = {
    body: { template: "systems/mech-foundry/templates/actor/actor-installation-sheet.hbs" }
  };

  /** @override — Limited permission shows only the portrait and name. */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    if (this.actor.limited) parts.body = { template: "systems/mech-foundry/templates/actor/actor-limited-sheet.hbs" };
    return parts;
  }
}
