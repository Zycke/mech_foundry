import {
  SHIP_SUPPLY_FIELDS, GROUND_SUPPLY_GROUPS, blankCargoSupplies, cargoCapacity, cargoLimit, cargoUsed
} from "../helpers/cargo.mjs";
import { CREW_TYPES, TROOP_TYPES, companiesOf, personnelAssigned, personnelAt } from "../helpers/locations.mjs";
import { inTurn } from "../helpers/shared-writes.mjs";
import { confirmRemove } from "../helpers/confirm.mjs";
import { openTransfer } from "../apps/transfer.mjs";

/** The partials a location sheet's template uses. */
export const LOCATION_PARTIALS = ['location-supplies', 'location-personnel', 'location-people'].map(n => `systems/mech-foundry/templates/actor/parts/${n}.hbs`);

/** Supplies stored on an actor, laid out for a template. */
export function supplyContext(actor) {
  const cs = actor.system.cargoSupplies || blankCargoSupplies();
  const capacity = cargoCapacity(actor), used = cargoUsed(actor);
  const cells = (group, fields) => fields.map(f => ({ key: f.key, label: f.label, value: Number(cs[group]?.[f.key]) || 0 }));
  const ammo = (group) => (cs[group] || []).map(a => ({ id: a.id, name: a.name || '', usedBy: a.usedBy || '', value: Number(a.value) || 0 }));
  return {
    capacity: capacity === Infinity ? '∞' : capacity, used, free: capacity === Infinity ? '∞' : Math.max(0, capacity - used),
    full: used >= capacity, over: used > capacity,
    ship: cells('ship', SHIP_SUPPLY_FIELDS),
    ground: GROUND_SUPPLY_GROUPS.map(g => ({ label: g.label, fields: cells('ground', g.fields) })),
    shipAmmo: ammo('shipAmmo'), groundAmmo: ammo('groundAmmo')
  };
}

/**
 * For the sheet of an actor that can be a company location: its supplies and
 * its people, edited here and read by the company sheet. The template includes
 * the partials above; the sheet calls `_prepareLocation` and
 * `_activateLocationListeners`.
 */
export const LocationSheetMixin = (Base) => class extends Base {

  _prepareLocation(context) {
    const here = personnelAt(this.actor), posted = personnelAssigned(this.actor);
    const rows = (types) => types.map(t => ({
      key: t.key, label: t.label, here: here[t.key], posted: posted[t.key], free: here[t.key] - posted[t.key], short: posted[t.key] > here[t.key]
    }));
    context.location = {
      supplies: supplyContext(this.actor),
      crew: rows(CREW_TYPES), troops: rows(TROOP_TYPES),
      total: Object.values(here).reduce((s, n) => s + n, 0),
      companies: companiesOf(this.actor).map(c => c.name).join(', '),
      canTransfer: this.isEditable
    };
  }

  _activateLocationListeners(html) {
    if (!this.isEditable) return;
    html.on('change', '.supply-amount', this._onSupplyChange.bind(this));
    html.on('click', '.supply-ammo-add', this._onSupplyAmmoAdd.bind(this));
    html.on('click', '.supply-ammo-remove', this._onSupplyAmmoRemove.bind(this));
    html.on('change', '.supply-ammo-field', this._onSupplyAmmoChange.bind(this));
    html.on('click', '.open-transfer', (ev) => {
      ev.preventDefault();
      openTransfer({ from: this.actor, tab: ev.currentTarget.dataset.kind });
    });
  }

  /** Change one of the ammo lists through a mutator (return false to cancel). Edits take turns. */
  async _updateSupplyAmmo(group, mutator) {
    await inTurn(this.actor, async () => {
      const list = foundry.utils.deepClone(this.actor.system.cargoSupplies?.[group] || []);
      if (mutator(list) === false) return;
      await this.actor.update({ [`system.cargoSupplies.${group}`]: list });
    });
    this.render(false); // show the stored number when the typed one was capped
  }

  /** A typed supply amount, clamped to what fits, given the amount it replaces. */
  _capSupply(current, typed) {
    const value = Math.max(0, parseInt(typed) || 0), max = cargoLimit(this.actor, current);
    if (value > max) { ui.notifications.warn(`Cargo full — capped at ${max} t.`); return max; }
    return value;
  }

  async _onSupplyChange(event) {
    const { group, key } = event.currentTarget.dataset; // group: 'ship' | 'ground'
    const typed = event.currentTarget.value;
    await inTurn(this.actor, async () => {
      const current = Number(this.actor.system.cargoSupplies?.[group]?.[key]) || 0;
      await this.actor.update({ [`system.cargoSupplies.${group}.${key}`]: this._capSupply(current, typed) });
    });
    this.render(false);
  }

  async _onSupplyAmmoAdd(event) {
    event.preventDefault();
    const { group } = event.currentTarget.dataset; // 'shipAmmo' | 'groundAmmo'
    await this._updateSupplyAmmo(group, list => {
      list.push({ id: foundry.utils.randomID(), name: '', value: 0, ...(group === 'groundAmmo' ? { usedBy: '' } : {}) });
    });
  }

  async _onSupplyAmmoRemove(event) {
    event.preventDefault();
    const { group, ammoId } = event.currentTarget.dataset;
    const ammo = this.actor.system.cargoSupplies?.[group]?.find(a => a.id === ammoId);
    if (!ammo || !await confirmRemove(`${ammo.name || 'this ammunition'} (${Number(ammo.value) || 0} t)`)) return;
    await this._updateSupplyAmmo(group, list => {
      const i = list.findIndex(a => a.id === ammoId);
      if (i < 0) return false;
      list.splice(i, 1);
    });
  }

  async _onSupplyAmmoChange(event) {
    const { group, ammoId, field } = event.currentTarget.dataset;
    const typed = event.currentTarget.value;
    await this._updateSupplyAmmo(group, list => {
      const ammo = list.find(a => a.id === ammoId);
      if (!ammo) return false;
      ammo[field] = field === 'value' ? this._capSupply(Number(ammo.value) || 0, typed) : typed;
    });
  }
};
