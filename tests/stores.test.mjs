/** Items in the stores of ships and installations. Run: node tests/stores.test.mjs */
import { MockDocument, checks, docs, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
class Doc extends MockDocument { testUserPermission() { return true; } toObject() { return structuredClone({ _id: this.id, name: this.name, type: this.type, img: this.img, system: this.system, flags: this.flags ?? {} }); } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
Actor.updateDocuments = async (l) => { for (const { _id, ...d } of l) await game.actors.get(_id).update(d); };
const { unitSupplySeed } = await import('../module/data/unit-supplies.mjs'), { WEAPON_ROWS } = await import('../module/data/tw-equipment.mjs'), { WEAPON_SEED } = await import('../module/data/weapons.mjs'), { VEHICLE_SEED } = await import('../module/data/vehicles.mjs'), { FIELD_GEAR_SEED } = await import('../module/data/field-gear.mjs'), { AMMO_SEED } = await import('../module/data/ammo.mjs');
const T = await import('../module/helpers/tw-supplies.mjs'), C = await import('../module/helpers/cargo.mjs'), S = await import('../module/helpers/shared-writes.mjs'), St = await import('../module/helpers/stores.mjs'), L = await import('../module/helpers/locations.mjs');
const seed = unitSupplySeed(), pick = (n, list = seed) => { const e = list.find(x => x.item.name === n); if (!e) throw new Error(`no ${n}`); return structuredClone(e.item); };
const make = (id, type, system = {}) => new Doc({ id, type, name: id, system: { ...templateData('Actor', type), ...system } });
const add = (a, item, o = {}) => S.stowItem(a, { do: 'add', item, ...o }), cs = (a) => a.system.cargoSupplies;

console.log('The compendium');
{
  eq([new Set(seed.map(e => e.item.name)).size === seed.length, seed.every(e => e.item.system.mass > 0 && e.folder), seed.length > 150 && seed.length < 450], [true, true, true], `${seed.length} entries, each once, with a weight and a folder`);
  const stock = seed.filter(e => e.item.type === 'ammo').map((e, i) => ({ group: 'groundAmmo', id: String(i), name: e.item.name, tons: 1 })), missing = [];
  for (const [n, , , , , , , , , , family, , flags] of WEAPON_ROWS) if (family && !/ba|os/.test(flags) && /^(AC|LRM|SRM|Streak|Ultra|LB|Gauss|MRM|Rotary|Light (AC|Gauss)|Heavy Gauss|Machine Gun|Arrow|Long Tom|Thunderbolt|Hyper)/i.test(n) && !/THB|Prototype|\bI-?OS\b|\(/.test(n) && !T.stockFor(n, stock)) missing.push(n);
  ok(!missing.length, 'there is ammunition for the common weapons', [...new Set(missing)].join(', '));
  eq(['SRM 6 Inferno', 'LRM 20 Semi-guided', 'AC/10 Precision', 'LB 10-X Cluster'].map(n => T.stockFor(n, stock)?.name), ['SRM 6 Inferno', 'LRM 20 Semi-guided', 'AC/10 Precision', 'LB 10-X Cluster'], 'and the special rounds');
  eq([pick('AC/10 Precision').system.quantity.max, pick('Kraken').system.mass], [5, 100000], 'half the shots of a precision round, and a missile of 100 t');
}

console.log('Into the stores');
{
  const b = make('Base', 'installation', { cargoCapacity: 10 });
  await add(b, pick('LRM 20'), { from: 'Compendium.x' }); await add(b, pick('LRM 20')); eq(cs(b).groundAmmo.map(a => [a.name, a.value]), [['LRM 20', 2]], 'ammunition stacks by the ton');
  cs(b).groundAmmo.push({ id: 'typed', name: 'IS SRM-6 Ammo', value: 1, usedBy: '' }); await add(b, pick('SRM 6')); eq(cs(b).groundAmmo.map(a => a.value), [2, 2], 'also with what was typed in before');
  await add(b, pick('Spare Parts: Mechs')); eq([cs(b).ground.sparePartsMech, C.cargoUsed(b)], [1, 5], 'spare parts are counted by the ton');
  await add(b, pick('Killer Whale')); eq([cs(b).shipAmmo.length, warnings.at(-1)], [0, 'No space for Killer Whale at Base: it needs 50 t, and 5 t are free.'], 'what doesn\'t fit stays out');
  const rifle = WEAPON_SEED.find(e => e.item.system.mass === 4 || e.item.system.mass === 5).item, kg = rifle.system.mass; for (let i = 0; i < 3; i++) await add(b, structuredClone(rifle)); eq([cs(b).items.map(e => [e.name, e.qty]), C.cargoUsed(b)], [[[rifle.name, 3]], 5 + 3 * kg / 1000], 'equipment by the piece, with its weight');
  const id = cs(b).items[0].id; await S.stowItem(b, { do: 'set', id, qty: 40 }); eq(cs(b).items[0].qty, 40, 'more of it'); await S.stowItem(b, { do: 'set', id, qty: 99999 }); eq([cs(b).items[0].qty, /No space at Base/.test(warnings.at(-1))], [40, true], 'only as many as fit');
  await Promise.all([1, 2, 3, 4].map(() => add(b, structuredClone(rifle)))); eq(cs(b).items[0].qty, 44, 'nothing is lost when several are dropped at once');
  await add(b, { name: 'Gunnery', type: 'skill', system: {} }); eq([cs(b).items.length, /isn't something to keep/.test(warnings.at(-1))], [1, true], 'no skills');
  const tool = FIELD_GEAR_SEED[0].item; await add(b, { ...structuredClone(tool), system: { ...tool.system, quantity: 4 } }); eq(cs(b).items.at(-1).qty, 4, 'gear that comes in fours');
  const car = structuredClone(VEHICLE_SEED[0].item); await add(b, car, { kg: 3000 }); await add(b, car); eq([cs(b).items.at(-1).qty, /needs 3 t/.test(warnings.at(-1))], [1, true], 'a second car of 3 t doesn\'t fit');
  await S.stowItem(b, { do: 'set', id, qty: 0 }); ok(!cs(b).items.some(e => e.id === id), 'none left: it is gone');
  const rounds = structuredClone(AMMO_SEED[0].item); await add(b, rounds); eq(cs(b).items.at(-1).kg, null, 'its weight isn\'t given: to be entered'); await S.stowItem(b, { do: 'set', id: cs(b).items.at(-1).id, kg: 0.5 }); eq(cs(b).items.at(-1).kg, 0.5, 'and it is');
}

console.log('Out again');
{
  docs.clear(); const a = make('A', 'installation', {}), b = make('B', 'installation', { cargoCapacity: 0.02 }), rifle = { ...structuredClone(WEAPON_SEED[0].item), system: { ...structuredClone(WEAPON_SEED[0].item.system), mass: 5 } }; for (let i = 0; i < 6; i++) await add(a, structuredClone(rifle));
  const id = cs(a).items[0].id; eq(await S.stowItem(a, { do: 'take', id, qty: 1 }) && cs(a).items[0].qty, 5, 'one taken out'); eq(await S.stowItem(a, { do: 'take', id, qty: 9 }), false, 'not more than there are');
  await S.stowItem(a, { do: 'move', id, to: b.uuid }); eq([cs(a).items[0].qty, cs(b).items[0].qty], [1, 4], 'to another base as many as fit'); 
  const co = make('Co', 'company', { locations: [{ actorId: 'A' }, { actorId: 'B' }] }), back = L.transferPlan(co, b, a, { cargo: [{ group: 'items', key: cs(b).items[0].id, amount: 3 }] }); await Actor.updateDocuments(back.updates); eq([back.moved, cs(a).items[0].qty, cs(b).items[0].qty], [[`3 × ${rifle.name}`], 4, 1], 'and back by the transfer window');
  eq(L.transferPlan(co, a, b, { cargo: [{ group: 'items', key: cs(a).items[0].id, amount: 4 }] }).moved, [`3 × ${rifle.name}`], 'which stops at the space there is');
  eq(St.roomAt(a), Infinity, 'no limit without a capacity');
}

console.log('Rearming takes it from there');
{
  docs.clear(); const b = make('Base', 'installation', {}), m = make('M', 'mech', { weapons: [{ id: 'w', name: 'LRM 20', ammoType: 'LRM 20', ammo: 0, shotsPerTon: 6, load: { ammo: 12 } }] }); m.statuses = new Set(); make('Co', 'company', { locations: [{ actorId: 'Base' }], mtoe: [{ id: 'm', type: 'mech', name: 'L', locationId: 'Base', units: [{ actorId: 'M' }], personnel: [] }] });
  for (let i = 0; i < 3; i++) await add(b, pick('LRM 20')); const [s] = T.ammoStock(b); eq([T.stockFor('LRM 20', T.ammoStock(b))?.id, s.tons], [s.id, 3], 'it is found');
  await S.rearm(b, [{ uuid: m.uuid, lines: [{ weaponId: 'w', field: 'ammo', shots: 12, group: s.group, id: s.id }] }]); eq([m.system.weapons[0].ammo, cs(b).groundAmmo[0]?.value], [12, 1], 'two of the three tons go into the \'Mech');
}
done('stores');
