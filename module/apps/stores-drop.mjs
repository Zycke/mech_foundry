/**
 * What a drag from the stores, a compendium or a sheet puts into a place's stores. Asks for the weight of things whose sheet has none
 * and that are too big to be left out (vehicles). `group`: the ammunition list it was dropped on.
 */
import { stowItem } from "../helpers/shared-writes.mjs";
import { STORED_TYPES, bulkOf, kgOf } from "../helpers/stores.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { confirmAction } from "../helpers/confirm.mjs";
import { sized } from "./fit-component.mjs";

/** @returns {Promise<boolean>} whether it is in the stores now */
export async function dropIntoStores(location, data, { group = null } = {}) {
  if (data?.mfCargo) {
    const from = await fromUuid(data.mfCargo.uuid);
    return !!from && from !== location && stowItem(from, { do: 'move', id: data.mfCargo.id, to: location.uuid });
  }
  if (data?.mfFitted) { // a weapon dragged off a unit's sheet
    const unit = await fromUuid(data.mfFitted.uuid);
    if (!unit || !await confirmAction('Take it off?', `${data.mfFitted.name} comes off ${unit.name} and into the stores of ${location.name}, at once. As work that takes its time it is a refit: see the workshop.`)) return false;
    return stowItem(location, { do: 'unfit', unit: unit.uuid, key: data.mfFitted.key });
  }
  const item = await Item.implementation.fromDropData(data);
  if (!item) return false;
  if (!STORED_TYPES.includes(item.type)) { ui.notifications.warn(`${item.name} isn't something to keep in stores: drop equipment, ammunition or supplies.`); return false; }
  let kg = null;
  if (item.type === 'vehicle' && !bulkOf(item) && !kgOf(item) && !location.system.cargoSupplies?.items?.some(e => e.type === 'vehicle' && e.name === item.name)) {
    const tons = await askForm({ title: item.name, label: 'Stow it', icon: 'fa-solid fa-box', content: `<div class="tw-attack-dialog"><div class="form-group"><label>What does it weigh, in tons?</label><input type="number" name="tons" min="0.01" step="any" value="1" autofocus /></div><p class="notes">Its sheet doesn't say.</p></div>`, read: (f) => ({ tons: Number(f.tons.value) }) });
    if (!(tons?.tons > 0)) return false;
    kg = tons.tons * 1000;
  }
  if (item.type === 'component') {
    const it = await sized(foundry.utils.deepClone(item.toObject()));
    return !!it && stowItem(location, { do: 'add', item: it, from: item.uuid ?? '', kg });
  }
  // A company's own item moves in; anything else is copied, as on every sheet.
  const mine = item.parent?.type === 'company';
  return stowItem(location, { do: 'add', item: mine ? null : item.toObject(), asset: mine ? item.uuid : '', from: item.uuid ?? '', kg, group });
}

/** Something dragged out of the stores onto a sheet: take one out. False when that can't be. */
export async function takeFromStores(data) {
  if (data?.mfFitted) { ui.notifications.warn('Drop it into the stores of a ship or installation.'); return false; }
  if (!data?.mfCargo) return true;
  const from = await fromUuid(data.mfCargo.uuid);
  return !!from && stowItem(from, { do: 'take', id: data.mfCargo.id, qty: 1 });
}
