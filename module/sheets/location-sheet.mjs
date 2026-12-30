import {
  SHIP_SUPPLY_FIELDS, GROUND_SUPPLY_GROUPS, blankCargoSupplies, cargoCapacity, cargoLimit, cargoUsed, spaceLacking
} from "../helpers/cargo.mjs";
import { STAFF_TYPES, TROOP_TYPES, blockType, companiesOf, lackingText, personnelAt, staffPosted, unitsAt } from "../helpers/locations.mjs";
import { UNIT_STATUSES, blockSummary, unitXP, veterancy } from "../helpers/mtoe.mjs";
import { inTurn } from "../helpers/shared-writes.mjs";
import { confirmRemove } from "../helpers/confirm.mjs";
import { openWorkshop } from "../apps/workshop.mjs";
import { STORES, jobsOf } from "../helpers/tw-workshop.mjs";
import { rearmHere, refuelHere, thirsty, unarmed, unitsHere } from "../helpers/refuel.mjs";
import { openTransfer } from "../apps/transfer.mjs";

/** The partials a location sheet's template uses. */
export const LOCATION_PARTIALS = ['location-supplies', 'location-personnel', 'location-units'].map(n => `systems/mech-foundry/templates/actor/parts/${n}.hbs`);

/** Supplies stored on an actor, laid out for a template. */
export function supplyContext(actor) {
  const cs = actor.system.cargoSupplies || blankCargoSupplies();
  const capacity = cargoCapacity(actor), used = Math.round(cargoUsed(actor) * 100) / 100;
  const cells = (group, fields) => fields.map(f => ({ key: f.key, label: f.label, value: Number(cs[group]?.[f.key]) || 0 }));
  const ammo = (group) => (cs[group] || []).map(a => ({ id: a.id, name: a.name || '', usedBy: a.usedBy || '', value: Number(a.value) || 0 }));
  return {
    capacity: capacity === Infinity ? '∞' : capacity, used, free: capacity === Infinity ? '∞' : Math.round(Math.max(0, capacity - used) * 100) / 100,
    full: used >= capacity, over: used > capacity,
    ship: cells('ship', SHIP_SUPPLY_FIELDS),
    ground: GROUND_SUPPLY_GROUPS.map(g => ({ label: g.label, fields: cells('ground', g.fields) })),
    shipAmmo: ammo('shipAmmo'), groundAmmo: ammo('groundAmmo')
  };
}

/**
 * For the sheet of an actor that can be a company location: its supplies and
 * its crew, edited here and read by the company sheet, and the units based there. The template includes
 * the partials above; the sheet calls `_prepareLocation` and
 * `_activateLocationListeners`.
 */
export const LocationSheetMixin = (Base) => class extends Base {

  _prepareLocation(context) {
    const here = personnelAt(this.actor), posted = staffPosted(this.actor);
    const lacking = spaceLacking(this.actor, unitsAt(this.actor).map(u => u.box));
    context.location = {
      supplies: supplyContext(this.actor),
      departments: Array.isArray(this.actor.system.departments),
      crew: STAFF_TYPES.map(t => ({ key: t.key, label: t.label, here: here[t.key], posted: posted[t.key], free: here[t.key] - posted[t.key], short: posted[t.key] > here[t.key] })),
      troops: TROOP_TYPES.map(t => ({ label: t.label, here: here[t.key] })).filter(t => t.here),
      units: this._unitsHere(), problem: lacking.length ? `No space for all of them: it ${lackingText(lacking)}.` : '',
      total: Object.values(here).reduce((s, n) => s + n, 0),
      companies: companiesOf(this.actor).map(c => c.name).join(', '),
      canTransfer: this.isEditable, thirsty: this.isEditable ? thirsty(this.actor).filter(a => a.isOwner).length : 0,
      unarmed: this.isEditable ? unarmed(this.actor).filter(a => a.isOwner).length : 0,
      damaged: this.isEditable ? unitsHere(this.actor).filter(a => a.isOwner && a.type in STORES && jobsOf(a).length).length : 0
    };
  }

  /**
   * The MTOE units based here, a line each, sub-units under and further in than
   * the unit they report to (or the nearest one above it that is here). Units
   * under the same one that are alike share a line.
   */
  _unitsHere() {
    const rows = [];
    for (const company of new Set(unitsAt(this.actor).map(u => u.company))) {
      if (!company.testUserPermission(game.user, "LIMITED")) continue;
      const all = company.system.mtoe || [], byId = new Map(all.map(b => [b.id, b]));
      const here = unitsAt(this.actor).filter(u => u.company === company).map(u => u.box), ids = new Set(here.map(b => b.id));
      const above = (box) => {
        const seen = new Set([box.id]);
        for (let id = box.parentId; byId.has(id) && !seen.has(id); id = byId.get(id).parentId) { if (ids.has(id)) return id; seen.add(id); }
        return '';
      };
      const parent = new Map(here.map(b => [b.id, above(b)])), done = new Set();
      const add = (parents, depth) => {
        const lines = new Map();
        for (const box of here) {
          if (done.has(box.id) || !parents.has(parent.get(box.id))) continue;
          done.add(box.id);
          const row = {
            companyId: company.id, company: company.name, name: box.name || 'Unit', callsign: box.callsign || '', type: blockType(box).label,
            strength: blockSummary(company, box).text, veterancy: veterancy(unitXP(all, box)).label, status: box.status || UNIT_STATUSES[0].key, depth
          };
          const key = JSON.stringify(row);
          if (!lines.has(key)) lines.set(key, { ...row, id: box.id, ids: new Set() });
          lines.get(key).ids.add(box.id);
        }
        for (const { ids: alike, ...row } of lines.values()) {
          const ids = [...alike], own = this.isEditable && company.isOwner, has = (list) => own && list.some(a => a.isOwner);
          rows.push({ ...row, count: alike.size, many: alike.size > 1, boxes: ids.join(' '), arm: has(unarmed(this.actor, ids)), fuel: has(thirsty(this.actor, ids)), mend: has(unitsHere(this.actor, { boxes: ids }).filter(a => a.type in STORES && jobsOf(a).length)) });
          add(alike, depth + 1);
        }
      };
      add(new Set(['']), 0);
    }
    return rows;
  }

  _activateLocationListeners(html) {
    html.on('click', '.location-unit-open', (ev) => { // viewers too
      ev.preventDefault();
      const { companyId, boxId } = ev.currentTarget.dataset;
      game.actors.get(companyId)?.sheet.showUnit(boxId);
    });
    if (!this.isEditable) return;
    html.on('change', '.supply-amount', this._onSupplyChange.bind(this));
    html.on('click', '.supply-ammo-add', this._onSupplyAmmoAdd.bind(this));
    html.on('click', '.supply-ammo-remove', this._onSupplyAmmoRemove.bind(this));
    html.on('change', '.supply-ammo-field', this._onSupplyAmmoChange.bind(this));
    const boxes = (ev) => ev.currentTarget.dataset.boxes?.split(' ') ?? null;
    html.on('click', '.rearm-here', (ev) => { ev.preventDefault(); rearmHere(this.actor, boxes(ev)); });
    html.on('click', '.refuel-here', (ev) => { ev.preventDefault(); refuelHere(this.actor, boxes(ev)); });
    html.on('click', '.repair-here', (ev) => { ev.preventDefault(); const ids = boxes(ev); openWorkshop(this.actor, ids ? unitsHere(this.actor, { boxes: ids }).find(a => a.isOwner && a.type in STORES && jobsOf(a).length) : null); });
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
    const value = Math.max(0, Math.round((parseFloat(typed) || 0) * 100) / 100), max = cargoLimit(this.actor, current);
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
