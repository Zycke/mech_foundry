/**
 * Components dropped on a unit's sheet or into the stores: where on the unit it goes, or what it was made for. This changes the
 * sheet at once; as work that takes its time it is a refit, on the workshop's Refit page.
 */
import { askForm } from "../helpers/form-dialog.mjs";
import { confirmAction } from "../helpers/confirm.mjs";
import { shipArcs } from "../helpers/ship-arcs.mjs";
import { inTurn, stowItem } from "../helpers/shared-writes.mjs";
import { FITS, SIZED, noFit, placesFor, refit, refitData, size } from "../helpers/tw-components.mjs";

const esc = (t) => foundry.utils.escapeHTML(String(t ?? '')), num = (v) => Number(v) || 0;

/** Equipment built for one unit, from the compendium: ask for which size. Null when they think better of it. */
export async function sized(item) {
  const c = item.system, tc = c.formula === 'tc';
  if (!c.formula || num(c.minTons) || (!tc && !SIZED[c.formula])) return item;
  if (tc && / t\)$/.test(item.name)) return item;
  const pick = await askForm({
    title: item.name, label: 'Take it', icon: 'fa-solid fa-ruler',
    content: `<div class="tw-attack-dialog"><div class="form-group"><label>${tc ? 'Its weight in tons' : 'For a unit of how many tons?'}</label><input type="number" name="n" min="1" max="200" step="${tc ? 1 : 5}" value="${tc ? 2 : 50}" autofocus /></div><p class="notes">${tc ? `A ton for every ${/clan/i.test(c.techBase) ? 5 : 4} t of direct-fire weapons, rounded up.` : 'Its weight and size go by the unit it is built for.'}</p></div>`,
    read: (f) => ({ n: Math.trunc(Number(f.n.value)) })
  });
  if (!(pick?.n > 0)) return null;
  if (!tc) return size(item, { tonnage: pick.n });
  Object.assign(c, { tons: pick.n, slots: pick.n });
  item.name = `${item.name} (${pick.n} t)`;
  return item;
}

/** Can a component go on such a unit's sheet? */
export const takesComponents = (actor) => actor?.type in FITS;

/** Fit what was dropped on a unit's sheet. `data`: the drop. True when it is on. */
export async function fitDropped(actor, data) {
  if (data?.mfFitted) { ui.notifications.warn('Drop it into the stores of a ship or installation first.'); return false; }
  const doc = await Item.implementation.fromDropData(data);
  if (doc?.type !== 'component') return false;
  let item = foundry.utils.deepClone(doc.toObject());
  if (item.system.formula && item.system.formula !== 'tc' && !num(item.system.minTons)) item = size(item, actor.system);
  else item = await sized(item);
  if (!item) return false;
  const arcs = actor.type === 'naval_ship' ? shipArcs(actor.system.shipType) : [], places = placesFor(actor, item, arcs), rear = actor.type === 'mech' && item.system.kind === 'weapon';
  const blocked = places.length ? noFit(actor.type, foundry.utils.deepClone(actor.system), { ...item, system: { ...item.system, slots: 0 } }, places[0].key) : 'There is no place for it.';
  if (!places.length || item.system.kind === 'part' || !item.system.fits?.[FITS[actor.type]]) { ui.notifications.warn(blocked); return false; }
  const best = places.findIndex(p => p.free === null || p.free >= item.system.slots), pick = await askForm({
    title: `Fit ${item.name}`, label: 'Fit it', icon: 'fa-solid fa-wrench',
    content: `<div class="tw-attack-dialog mf-fit"><p>${esc(item.name)}: ${num(item.system.tons)} t${actor.type === 'mech' ? `, ${item.system.slots} critical slot${item.system.slots === 1 ? '' : 's'}` : ''}. ${esc(actor.name)} has ${num(actor.flags?.['mech-foundry']?.spareTons)} t free.</p>
      <div class="form-group"><label>Where</label><select name="loc">${places.map((p, i) => `<option value="${esc(p.key)}" ${i === best ? 'selected' : ''}>${esc(p.label)}${p.free === null ? '' : ` (${p.free} free)`}</option>`).join('')}</select></div>
      ${rear ? '<label class="chk"><input type="checkbox" name="rear" /> Facing the rear</label>' : ''}
      <p class="notes">This changes the sheet at once. For a refit that takes technicians and time, stow it at the unit's base and use the Refit page of the workshop.</p></div>`,
    read: (f) => ({ loc: f.loc.value, rear: !!f.rear?.checked })
  });
  if (!pick) return false;
  const plan = { add: [{ item, loc: pick.loc, rear: pick.rear }] }, first = refit(actor, plan, { arcs });
  if (first.problems.length && !await confirmAction('Fit it anyway?', first.problems.join(' '))) return false;
  // Out of the stores first, so that it can't be in two places.
  if (data.mfCargo) { const from = await fromUuid(data.mfCargo.uuid); if (!from || !await stowItem(from, { do: 'take', id: data.mfCargo.id, qty: 1 })) return false; }
  await inTurn(actor, () => actor.update(refitData(actor, refit(actor, plan, { arcs }))));
  ui.notifications.info(`${actor.name}: ${first.steps.map(x => x.text).join('; ')}.`);
  return true;
}
