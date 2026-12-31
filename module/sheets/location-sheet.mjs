import {
  SHIP_SUPPLY_FIELDS, GROUND_SUPPLY_GROUPS, blankCargoSupplies, cargoCapacity, cargoLimit, cargoUsed, spaceLacking
} from "../helpers/cargo.mjs";
import { STAFF_TYPES, TROOP_TYPES, blockType, companiesOf, isLocation, lackingText, personnelAt, staffPosted, unitsAt } from "../helpers/locations.mjs";
import { UNIT_STATUSES, readiness, blockSummary, unitXP, veterancy } from "../helpers/mtoe.mjs";
import { inTurn, stowItem } from "../helpers/shared-writes.mjs";
import { confirmRemove } from "../helpers/confirm.mjs";
import { openWorkshop } from "../apps/workshop.mjs";
import { STORES, jobsOf } from "../helpers/tw-workshop.mjs";
import { thirsty, unarmed, unitsHere } from "../helpers/refuel.mjs";
import { openTransfer } from "../apps/transfer.mjs";
import { dropIntoStores } from "../apps/stores-drop.mjs";
import { fitDropped, takesComponents } from "../apps/fit-component.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { KINDS } from "../helpers/tw-components.mjs";

/** The partials a location sheet's template uses. */
export const LOCATION_PARTIALS = ['location-supplies', 'location-personnel', 'location-units'].map(n => `systems/mech-foundry/templates/actor/parts/${n}.hbs`);

const TYPE_NAMES = { weapon: 'Weapon', armor: 'Armor', ammo: 'Ammunition', electronics: 'Electronics', healthcare: 'Medical', prosthetics: 'Prosthetics', drugpoison: 'Drugs', fuel: 'Fuel', supplies: 'Gear', vehicle: 'Vehicle', component: 'Component' };

const totalText = (kg) => !kg ? '—' : kg < 100 ? `${Math.round(kg * 100) / 100} kg` : `${Math.round(kg / 10) / 100} t`;

/** Supplies stored on an actor, laid out for a template. */
export function supplyContext(actor) {
  const cs = actor.system.cargoSupplies || blankCargoSupplies();
  const capacity = cargoCapacity(actor), used = Math.round(cargoUsed(actor) * 100) / 100;
  const cells = (group, fields) => fields.map(f => ({ key: f.key, label: f.label, value: Number(cs[group]?.[f.key]) || 0 }));
  const ammo = (group) => (cs[group] || []).map(a => ({ id: a.id, name: a.name || '', usedBy: a.usedBy || '', value: Number(a.value) || 0, img: a.img || '', uuid: a.uuid || '' }));
  return {
    capacity: capacity === Infinity ? '∞' : capacity, used, free: capacity === Infinity ? '∞' : Math.round(Math.max(0, capacity - used) * 100) / 100,
    full: used >= capacity, over: used > capacity,
    ship: cells('ship', SHIP_SUPPLY_FIELDS),
    ground: GROUND_SUPPLY_GROUPS.map(g => ({ label: g.label, fields: cells('ground', g.fields) })),
    shipAmmo: ammo('shipAmmo'), groundAmmo: ammo('groundAmmo'),
    items: [...(cs.items || [])].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)).map(e => ({ id: e.id, name: e.name, img: e.img, component: e.type === 'component', type: e.type === 'component' ? `${KINDS[e.data?.system?.kind] ?? 'Component'}, ${e.data?.system?.quality ?? 'D'}` : TYPE_NAMES[e.type] ?? e.type, qty: e.qty, kg: e.kg ?? '', given: Number(e.data?.system?.mass) > 0 || e.type === 'component', total: totalText((Number(e.kg) || 0) * e.qty) }))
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
            strength: blockSummary(company, box).text, veterancy: veterancy(unitXP(all, box)).label, status: UNIT_STATUSES[readiness(box)].key, depth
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

  /** @override — Equipment, ammunition and supplies dropped on the sheet go into the stores. */
  async _onDrop(event) {
    if (!this.isEditable || !isLocation(this.actor)) return super._onDrop(event);
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data?.type !== 'Item') return super._onDrop(event);
    if (Hooks.call("dropActorSheetData", this.actor, this, data) === false) return null;
    // On a ship's weapons, or a small craft's sheet outside its stores: onto it.
    if (!data.mfFitted && !event.target?.closest?.('.tab[data-tab="logistics"]') && takesComponents(this.actor) && (await Item.implementation.fromDropData(data))?.type === 'component') { await fitDropped(this.actor, data); return null; }
    await dropIntoStores(this.actor, data, { group: event.target?.closest?.('[data-ammo-group]')?.dataset.ammoGroup });
    return null;
  }

  _activateLocationListeners(html) {
    html.on('click', '.stack-open', async (ev) => { // viewers too
      ev.preventDefault();
      const uuid = ev.currentTarget.dataset.uuid || this.actor.system.cargoSupplies?.items?.find(e => e.id === ev.currentTarget.dataset.id)?.uuid, item = uuid ? await fromUuid(uuid) : null;
      if (item) item.sheet.render(true); else ui.notifications.info('The item this came from is not in the world or a compendium any more.');
    });
    html.on('click', '.open-pack', (ev) => { ev.preventDefault(); game.packs.get(`mech-foundry.${ev.currentTarget.dataset.pack}`)?.render(true); });
    html.on('click', '.location-unit-open', (ev) => { // viewers too
      ev.preventDefault();
      const { companyId, boxId } = ev.currentTarget.dataset;
      game.actors.get(companyId)?.sheet.showUnit(boxId);
    });
    if (!this.isEditable) return;
    html.on('dragstart', '.stack-row', (ev) => {
      const e = this.actor.system.cargoSupplies?.items?.find(x => x.id === ev.currentTarget.dataset.id);
      if (e) (ev.originalEvent ?? ev).dataTransfer.setData('text/plain', JSON.stringify({ type: 'Item', data: e.data, mfCargo: { uuid: this.actor.uuid, id: e.id } }));
    });
    html.on('change', '.stack-field', async (ev) => {
      const { id, field } = ev.currentTarget.dataset;
      if (!await stowItem(this.actor, { do: 'set', id, [field]: Math.max(0, Number(ev.currentTarget.value) || 0) })) this.render(false);
    });
    html.on('click', '.stack-break', async (ev) => {
      ev.preventDefault();
      const e = this.actor.system.cargoSupplies?.items?.find(x => x.id === ev.currentTarget.dataset.id), fits = Object.entries({ mech: ['ground.sparePartsMech', "'Mechs"], proto: ['ground.sparePartsMech', "'Mechs"], vehicle: ['ground.sparePartsVehicle', 'Vehicles'], aero: ['ground.sparePartsAero', 'Aerospace'], ba: ['ground.sparePartsBA', 'Battle armor'], ship: ['ship.spareParts', 'Ships'] }).filter(([k]) => e?.data?.system?.fits?.[k]).map(([, v]) => v), kinds = [...new Map(fits)];
      const pick = e && await askForm({ title: `Break up ${e.name}`, label: 'Break it up', icon: 'fa-solid fa-hammer', content: `<div class="tw-attack-dialog"><p>One of them becomes ${(Number(e.kg) || 0) / 1000} t of spare parts.</p><div class="form-group"><label>Spare parts for</label><select name="into">${kinds.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div></div>`, read: (f) => ({ into: f.into.value }) });
      if (pick) await stowItem(this.actor, { do: 'break', id: e.id, into: pick.into });
    });
    html.on('click', '.stack-remove', async (ev) => {
      ev.preventDefault();
      const e = this.actor.system.cargoSupplies?.items?.find(x => x.id === ev.currentTarget.dataset.id);
      if (e && await confirmRemove(`${e.qty} × ${e.name}`)) await stowItem(this.actor, { do: 'set', id: e.id, qty: 0 });
    });
    html.on('change', '.supply-amount', this._onSupplyChange.bind(this));
    html.on('click', '.supply-ammo-add', this._onSupplyAmmoAdd.bind(this));
    html.on('click', '.supply-ammo-remove', this._onSupplyAmmoRemove.bind(this));
    html.on('change', '.supply-ammo-field', this._onSupplyAmmoChange.bind(this));
    // The workshop, at the page a button is for; one beside a unit picks that one.
    html.on('click', '.open-workshop', (ev) => {
      ev.preventDefault();
      const { page, boxes } = ev.currentTarget.dataset, only = boxes ? unitsHere(this.actor, { boxes: boxes.split(' ') }).filter(a => a.isOwner) : null;
      openWorkshop(this.actor, page === 'repair' ? only?.find(a => a.type in STORES && jobsOf(a).length) : null, page, ['refuel', 'rearm'].includes(page) ? only : null);
    });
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
