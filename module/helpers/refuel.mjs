/**
 * Refueling fighters and small craft from the stores of the ship or installation
 * they are at (`cargoSupplies`, in tons): ship fuel, 80 points a ton; ground fuel
 * and 160 for an internal combustion engine (MegaMek getFuelPointsPerTon).
 */
import { fuelTank, isAero, tracksFuel } from "./tw-aero.mjs";
import { airState } from "./tw-air.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { fuelNeed, fuelStores, unitsAt } from "./locations.mjs";
import { bayList } from "./cargo.mjs";
import { refuel } from "./shared-writes.mjs";
import { askForm } from "./form-dialog.mjs";

const esc = (t) => foundry.utils.escapeHTML(String(t));

/** The fighters and small craft at a location that could take fuel: those of units based there, and in its cubicles. */
export function thirsty(location) {
  const ids = [...unitsAt(location).flatMap(({ box }) => (box.units || []).map(u => u.actorId)), ...bayList(location).flatMap(b => (b.components || []).map(c => c.unitId))];
  return [...new Set(ids)].map(id => game.actors.get(id)).filter(a => a && a !== location && isAero(a) && tracksFuel(a.system) && fuelNeed(a).points > 0 && !unitDestroyed(a) && !airState(a));
}

/** Fill one fighter's tank: from the stores where it is, or from elsewhere. */
export async function refuelUnit(actor) {
  const { points, tons, kind } = fuelNeed(actor);
  if (!points) return ui.notifications.info(`${actor.name}'s tank is full.`);
  if (airState(actor)) return ui.notifications.warn(`${actor.name} is in the air: it has to land first.`);
  const { base, places } = fuelStores(actor), fill = () => actor.update({ 'system.fuel': fuelTank(actor.system), 'system.fuelMax': fuelTank(actor.system) });
  if (!places.length) return fill(); // nobody's fighter: no stores to take it from
  const rows = places.map(p => ({ p, held: Math.max(0, Number(p.system.cargoSupplies?.[kind]?.fuel) || 0) })), open = rows.filter(r => r.held > 0 && r.p.isOwner);
  const label = kind === 'ship' ? 'ship fuel' : 'ground fuel';
  const from = await askForm({
    title: `Refuel: ${actor.name}`, label: 'Refuel', icon: 'fa-solid fa-gas-pump',
    content: `<div class="tw-attack-dialog"><p>${points} points to a full tank: ${tons} t of ${label}.</p>
      <div class="form-group"><label>From</label><select name="from">${open.map(({ p, held }) => `<option value="${esc(p.uuid)}">${esc(p.name)} (${held} t${held < tons ? ', not enough to fill it' : ''})</option>`).join('')}<option value="">Another source, not the company's stores</option></select></div>
      ${rows.filter(r => !open.includes(r)).map(({ p, held }) => `<p class="tw-hint">${esc(p.name)} ${held ? 'isn\'t yours to take fuel from' : `has no ${label}`}.</p>`).join('')}
      ${base ? '' : '<p class="tw-hint">It isn\'t based anywhere: give its unit a base on the company sheet to use that one\'s stores only.</p>'}</div>`,
    read: (f) => ({ store: f.from.value })
  });
  if (!from) return null;
  return from.store ? refuel(places.find(p => p.uuid === from.store), [actor]) : fill();
}

/** Fill the tanks of everyone at a location, in order, as far as its fuel goes. */
export function refuelHere(location) {
  const list = thirsty(location).filter(a => a.isOwner);
  if (!list.length) return ui.notifications.info(`No fighter of yours at ${location.name} needs fuel.`);
  return refuel(location, list);
}
