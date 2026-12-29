import { MechFoundryActorSheetV2 } from "./base-actor-sheet.mjs";
import { LOCATION_PARTIALS, LocationSheetMixin } from "./location-sheet.mjs";
import { applyTabs } from "./tabs.mjs";

/**
 * Installation Actor Sheet (ApplicationV2): a base a company operates from,
 * with the supplies and people it holds.
 * @extends {MechFoundryActorSheetV2}
 */
export class MechFoundryInstallationSheet extends LocationSheetMixin(MechFoundryActorSheetV2) {

  #boundElement = null;

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["mech-foundry", "sheet", "actor", "installation-sheet"],
    position: { width: 760, height: 680 }
  };

  /** @override */
  static PARTS = {
    body: { template: "systems/mech-foundry/templates/actor/actor-installation-sheet.hbs", templates: LOCATION_PARTIALS, scrollable: [".sheet-body"] }
  };

  /** @override — Limited permission shows only the portrait and name. */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    if (this.actor.limited) parts.body = { template: "systems/mech-foundry/templates/actor/actor-limited-sheet.hbs" };
    return parts;
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this._prepareLocation(context);
    return context;
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.#boundElement !== this.element) {
      this._activateLocationListeners($(this.element));
      this.#boundElement = this.element;
    }
    applyTabs(this);
  }
}
