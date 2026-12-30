/**
 * Items in the stores of a ship, small craft or installation (`system.cargoSupplies`).
 *
 * Ammunition for units and supplies by the ton (the Unit Ammunition & Supplies compendium, or an ammo item of the category "unit")
 * go where rearming, repairs and refueling take them from: `groundAmmo` / `shipAmmo` and the tons of `ship` / `ground`. Everything
 * else is kept in `items`: { id, uuid (where it came from), name, type, img, qty, kg (of one; null: not given), data (the item) }.
 * The same kind of thing is one entry.
 */
import { cargoCapacity, cargoUsed, GROUND_SUPPLY_GROUPS, SHIP_SUPPLY_FIELDS } from "./cargo.mjs";
import { sameRound } from "./tw-supplies.mjs";

export const STORED_TYPES = ['weapon', 'armor', 'ammo', 'electronics', 'healthcare', 'prosthetics', 'drugpoison', 'fuel', 'supplies', 'vehicle', 'component'];
const num = (v) => Number(v) || 0, cents = (v) => Math.round(v * 100) / 100;

/** Where an item goes, if it is counted by the ton: { group, key? (a supply), tons }; null for a thing of its own. */
export function bulkOf(item) {
  const store = item.flags?.['mech-foundry']?.store, tons = num(item.system?.mass) / 1000 || 1;
  if (item.type === 'ammo' && item.system?.ammoCategory === 'unit') return { group: store?.group === 'shipAmmo' ? 'shipAmmo' : 'groundAmmo', tons };
  const fields = store?.group === 'ship' ? SHIP_SUPPLY_FIELDS : store?.group === 'ground' ? GROUND_SUPPLY_GROUPS.flatMap(g => g.fields) : [];
  return item.type === 'supplies' && fields.some(f => f.key === store.key) ? { group: store.group, key: store.key, tons } : null;
}
/** What one weighs, in kg; null when its sheet doesn't say. */
export const kgOf = (item) => item.type === 'component' ? num(item.system?.tons) * 1000 : num(item.system?.mass) > 0 ? num(item.system.mass) : null;
/** Free tons at a place. */
export const roomAt = (location) => Math.max(0, cargoCapacity(location) - cargoUsed(location));
/** How many of something fit into so many tons. */
export const fitting = (kg, tons) => kg > 0 && tons !== Infinity ? Math.floor(tons * 1000 / kg + 1e-6) : Infinity;
/** Do two entries stack? The same thing, and if it is a box of rounds, as full. */
const alike = (a, b) => a.type === b.type && a.name === b.name && num(a.data?.system?.quantity?.value) === num(b.data?.system?.quantity?.value)
  && (a.type !== 'component' || ['techBase', 'quality', 'tons'].every(k => a.data?.system?.[k] === b.data?.system?.[k]) && !!a.data?.system?.pod === !!b.data?.system?.pod);

/** An item as an entry. `count` for things that come with a quantity of their own. */
export function entryOf(item, { uuid = '', kg = null } = {}) {
  const { _id, folder, sort, ownership, _stats, ...data } = foundry.utils.deepClone(item);
  const qty = item.type === 'supplies' ? Math.max(1, Math.trunc(num(item.system?.quantity)) || 1) : 1;
  if (item.type === 'supplies') data.system.quantity = 1;
  return { id: foundry.utils.randomID(), uuid, name: item.name, type: item.type, img: item.img, qty, kg: kgOf(item) ?? (num(kg) > 0 ? num(kg) : null), data };
}

/**
 * Put an item into a place's stores: what that writes. Throws when there is no room for it.
 * @returns {{ data, text }} data: for Actor#update
 */
export function stow(location, item, { uuid = '', kg = null, group = null } = {}) {
  if (!STORED_TYPES.includes(item?.type)) throw new Error(`${item?.name ?? 'That'} isn't something to keep in stores.`);
  const cs = location.system.cargoSupplies ?? {}, room = roomAt(location), bulk = bulkOf(item);
  const refuse = (tons) => { throw new Error(`No space for ${item.name} at ${location.name}: it needs ${cents(tons)} t, and ${cents(room)} t are free.`); };
  if (bulk) {
    if (bulk.tons > room + 1e-6) refuse(bulk.tons);
    if (bulk.key) {
      const now = cents(num(cs[bulk.group]?.[bulk.key]) + bulk.tons);
      return { data: { [`system.cargoSupplies.${bulk.group}.${bulk.key}`]: now }, text: `${item.name}: ${now} t` };
    }
    const into = ['shipAmmo', 'groundAmmo'].includes(group) ? group : bulk.group, list = foundry.utils.deepClone(cs[into] ?? []);
    let row = list.find(a => sameRound(a.name, item.name));
    if (row) { row.value = cents(num(row.value) + bulk.tons); if (!row.uuid) Object.assign(row, { uuid, img: item.img }); }
    else list.push(row = { id: foundry.utils.randomID(), name: item.name, ...(into === 'groundAmmo' ? { usedBy: '' } : {}), value: bulk.tons, uuid, img: item.img });
    return { data: { [`system.cargoSupplies.${into}`]: list }, text: `${row.name}: ${row.value} t` };
  }
  const list = foundry.utils.deepClone(cs.items ?? []), entry = entryOf(item, { uuid, kg }), same = list.find(e => alike(e, entry)), each = same ? same.kg : entry.kg;
  if (num(each) * entry.qty / 1000 > room + 1e-6) refuse(num(each) * entry.qty / 1000);
  if (same) same.qty += entry.qty; else list.push(entry);
  return { data: { 'system.cargoSupplies.items': list }, text: `${item.name} ×${(same ?? entry).qty}` };
}

/** Change how many of an entry there are, or what one weighs; 0 takes it out. Throws when it doesn't fit. */
export function setEntry(location, id, { qty, kg }) {
  const list = foundry.utils.deepClone(location.system.cargoSupplies?.items ?? []), e = list.find(x => x.id === id);
  if (!e) throw new Error("That isn't in the stores any more.");
  const was = num(e.kg) * e.qty / 1000;
  if (qty !== undefined) e.qty = Math.max(0, Math.trunc(num(qty)));
  if (kg !== undefined) e.kg = num(kg) > 0 ? num(kg) : null;
  const more = num(e.kg) * e.qty / 1000 - was, room = roomAt(location);
  if (more > 0 && more > room + 1e-6) throw new Error(`No space at ${location.name} for that: ${cents(more)} t more, and ${cents(room)} t are free.`);
  return { 'system.cargoSupplies.items': list.filter(x => x.qty > 0) };
}

/** Add an item to a list of entries, on the line of its kind. */
export function putIn(list, item, uuid = '') { const e = entryOf(item, { uuid }), same = list.find(x => alike(x, e)); if (same) same.qty += e.qty; else list.push(e); return same ?? e; }
/** Take some out of a list of entries; false when there aren't as many. */
export function takeOut(list, id, n = 1) { const i = list.findIndex(x => x.id === id); if (i < 0 || list[i].qty < n) return false; list[i].qty -= n; if (!list[i].qty) list.splice(i, 1); return true; }
/** Move entries to another place's list, as many as asked: { left, got }. */
export function moveEntry(from, to, id, n) {
  const e = from.find(x => x.id === id), same = to.find(x => alike(x, e));
  if (same) same.qty += n; else to.push({ ...foundry.utils.deepClone(e), id: foundry.utils.randomID(), qty: n });
  e.qty -= n;
}
