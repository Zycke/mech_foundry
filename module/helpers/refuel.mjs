/**
 * Refueling and re-arming, out of combat.
 *
 * Ammunition: from the ammunition in the stores where a unit is based, by the shots per ton of each weapon
 * (tw-supplies.mjs), for any unit with bins. It takes no roll, but a technical team's time (Campaign Operations p. 209).
 *
 * Fuel: fighters and small craft fill up from the stores of the ship or installation
 * they are at (`cargoSupplies`, in tons): ship fuel, 80 points a ton; ground fuel
 * and 160 for an internal combustion engine (MegaMek getFuelPointsPerTon).
 */
import { fuelTank, isAero, tracksFuel } from "./tw-aero.mjs";
import { airState } from "./tw-air.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { fuelNeed, fuelStores, unitsAt } from "./locations.mjs";
import { bayList } from "./cargo.mjs";
import { rearm, refuel } from "./shared-writes.mjs";
import { wingWith } from "./tw-wings.mjs";
import { ARMED, ammoNeeds, ammoStock, ammoTons, keepLoad, stockFor } from "./tw-supplies.mjs";
import { askForm } from "./form-dialog.mjs";

const esc = (t) => foundry.utils.escapeHTML(String(t));

/** Is it in a battle that is going on? */
export const fighting = (actor) => !!airState(actor) || !!wingWith(game.combat, actor) || (!!game.combat?.started && [...(game.combat.combatants ?? [])].some(c => c.actor?.uuid === actor.uuid));

/** The units at a location: those of MTOE units based there, and in its cubicles. `all`: the lost and those in a battle too; `boxes`: only of these MTOE units. */
export function unitsHere(location, { all = false, boxes = null } = {}) {
  const ids = [...unitsAt(location).filter(({ box }) => !boxes || boxes.includes(box.id)).flatMap(({ box }) => (box.units || []).map(u => u.actorId)), ...(boxes ? [] : bayList(location)).flatMap(b => (b.components || []).map(c => c.unitId))];
  return [...new Set(ids)].map(id => game.actors.get(id)).filter(a => a && a !== location && (all || (!unitDestroyed(a) && !fighting(a))));
}
/** The fighters and small craft at a location that could take fuel. */
export const thirsty = (location, boxes = null) => unitsHere(location, { boxes }).filter(a => isAero(a) && tracksFuel(a.system) && fuelNeed(a).points > 0);
/** The units at a location with room in their bins. */
export const unarmed = (location, boxes = null) => unitsHere(location, { boxes }).filter(a => ARMED.has(a.type) && ammoNeeds(a).length);

/** Fill one fighter's tank: from the stores where it is, or from elsewhere. */
export async function refuelUnit(actor) {
  const { points, tons, kind } = fuelNeed(actor);
  if (!points) return ui.notifications.info(`${actor.name}'s tank is full.`);
  if (fighting(actor)) return ui.notifications.warn(`${actor.name} is in a battle: refuel it afterwards.`);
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
export function refuelHere(location, boxes = null) {
  const list = thirsty(location, boxes).filter(a => a.isOwner);
  if (!list.length) return ui.notifications.info(`No fighter of yours at ${location.name} needs fuel.`);
  return refuel(location, list);
}

/** Fill one unit's bins: pick for each kind of round how many, and where they come from. */
export async function rearmUnit(actor) {
  const needs = ammoNeeds(actor);
  if (!needs.length) return ui.notifications.info(`${actor.name}'s bins are full.`);
  if (fighting(actor)) return ui.notifications.warn(`${actor.name} is in a battle: re-arm it afterwards.`);
  const { base, places } = fuelStores(actor), open = places.filter(p => p.isOwner), stock = open.flatMap(p => ammoStock(p).filter(a => a.tons > 0).map(a => ({ ...a, place: p, value: `${p.id}|${a.group}|${a.id}` })));
  const rows = needs.map((n, i) => {
    const best = stockFor(n.name, stock);
    return `<div class="tw-rearm"><b>${esc(n.name)}</b><span>${esc(n.weapon)}: ${n.have} of ${n.full}${n.perTon ? `, ${ammoTons(n.missing, n.perTon)} t to fill` : ''}</span>
      <label>Shots <input type="number" name="shots_${i}" value="${n.missing}" min="0" max="${n.missing}" /></label>
      ${n.perTon ? '' : `<label title="Not on its sheet (Shots per ton)">Shots a ton <input type="number" name="ton_${i}" value="" min="1" /></label>`}
      <select name="from_${i}" aria-label="Where ${esc(n.name)} comes from"><option value="">Leave it</option>${stock.map(a => `<option value="${esc(a.value)}" ${a === best ? 'selected' : ''}>${esc(a.name)}, ${a.tons} t (${esc(a.place.name)})</option>`).join('')}<option value="free" ${places.length ? '' : 'selected'}>Another source, not the company's stores</option></select></div>`;
  });
  const hint = !places.length ? '' : !open.length ? `${places.map(p => p.name).join(', ')}: not yours to take ammunition from.` : !stock.length ? `No ammunition in store at ${open.map(p => p.name).join(', ')}.` : base ? '' : 'It isn\'t based anywhere: give its unit a base on the company sheet to use that one\'s stores only.';
  const lines = await askForm({
    title: `Re-arm: ${actor.name}`, label: 'Re-arm', icon: 'fa-solid fa-box-open',
    content: `<div class="tw-attack-dialog">${rows.join('')}${hint ? `<p class="tw-hint">${esc(hint)}</p>` : ''}</div>`,
    read: (f) => needs.map((n, i) => ({ ...n, shots: Math.min(n.missing, Math.max(0, Math.trunc(Number(f[`shots_${i}`].value) || 0))), from: f[`from_${i}`].value, perTon: n.perTon || Math.max(0, Math.trunc(Number(f[`ton_${i}`]?.value) || 0)) })).filter(l => l.shots && l.from)
  });
  if (!lines?.length) return null;
  const free = lines.filter(l => l.from === 'free');
  for (const place of open) {
    const mine = lines.filter(l => l.from.startsWith(`${place.id}|`)).map(l => { const [, group, id] = l.from.split('|'); return { weaponId: l.weaponId, field: l.field, shots: l.shots, group, id, perTon: l.perTon }; });
    if (mine.some(l => !l.perTon)) ui.notifications.warn('Enter the shots a ton for rounds taken from the stores.');
    if (mine.length) await rearm(place, [{ uuid: actor.uuid, lines: mine }]);
  }
  if (free.length) {
    const weapons = foundry.utils.deepClone(actor.system.weapons ?? []), data = {};
    for (const l of free) {
      if (!l.weaponId) { data['system.bombs'] = (Number(actor.system.bombs) || 0) + l.shots; continue; }
      const w = keepLoad(weapons.find(x => x.id === l.weaponId));
      w.load[l.field] = Math.max(Number(w.load[l.field]) || 0, l.full);
      w[l.field] = (Number(w[l.field]) || 0) + l.shots;
      data['system.weapons'] = weapons;
    }
    await actor.update(data);
  }
  return lines;
}

/** Re-arm everyone at a location with what its stores hold for them. */
export async function rearmHere(location, boxes = null) {
  const stock = ammoStock(location), missing = new Set(), units = unarmed(location, boxes).filter(a => a.isOwner).map(a => ({ uuid: a.uuid, lines: ammoNeeds(a).flatMap(n => { const s = n.perTon ? stockFor(n.name, stock) : null; if (!s) { missing.add(n.name); return []; } return [{ weaponId: n.weaponId, field: n.field, shots: n.missing, group: s.group, id: s.id }]; }) })).filter(u => u.lines.length);
  if (missing.size) ui.notifications.warn(`${location.name} has no ${[...missing].join(', ')} in store.`);
  if (!units.length && !missing.size) ui.notifications.info('Their bins are full.');
  return units.length ? rearm(location, units) : null;
}
