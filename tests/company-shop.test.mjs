/** Company, ship and shop: money, cargo, units, edits that overlap. Run: node tests/company-shop.test.mjs */
import { MockDocument, checks, templateData, warnings, messages } from './support/foundry-mock.mjs';

const tick = () => new Promise(r => setTimeout(r, 2));
class App {
  constructor(o = {}) { this.options = { dragDrop: [], ...o }; this.document = o.document; }
  get actor() { return this.document; }
  get isEditable() { return this.document.isOwner; }
  render() { return this; }
  async close() {}
}
const DialogV2 = { answer: null, confirms: true, wait: async () => DialogV2.answer, confirm: async () => DialogV2.confirms };
Object.assign(foundry.applications, {
  api: { ApplicationV2: App, DialogV2, HandlebarsApplicationMixin: (B) => B },
  sheets: { ActorSheetV2: App }, ux: { DragDrop: { implementation: class {} } }
});

/** An actor whose writes take a moment, and are refused to users who don't own it. */
class Doc extends MockDocument {
  constructor(id, type, system = {}, owner = 'player') {
    super({ id, type, name: id, system: { ...templateData('Actor', type), ...system }, owner });
    this.items = Object.assign([], { get: (i) => this.items.find(x => x.id === i) });
    delete this.isOwner;
  }
  get isOwner() { return this.testUserPermission(game.user, 'OWNER'); }
  set isOwner(_v) {}
  testUserPermission(user) { return user.isGM || this.owner === user.id; }
  async update(data) {
    if (!this.isOwner) throw new Error(`User lacks permission to update ${this.name}`);
    await tick();
    return super.update(data);
  }
  async createEmbeddedDocuments(_t, list) { await tick(); this.items.push(...list); return list; }
}
Actor.updateDocuments = async (updates) => {
  const list = updates.map(({ _id, ...data }) => ({ doc: game.actors.get(_id), data }));
  if (list.some(({ doc }) => !doc.isOwner)) throw new Error('User lacks permission');
  await tick();
  await Promise.all(list.map(({ doc, data }) => MockDocument.prototype.update.call(doc, data)));
};
const world = {};
game.actors.get = (id) => world[id];
game.actors[Symbol.iterator] = () => Object.values(world)[Symbol.iterator]();
game.actors.filter = (f) => Object.values(world).filter(f);
const add = (...a) => { const d = new Doc(...a); world[d.id] = d; return d; };

const gm = game.user, player = { id: 'player', isGM: false, active: true, name: 'Kai' };
game.users.push(player);
game.users.get = (id) => game.users.find(u => u.id === id);
const as = async (user, fn) => { game.user = user; try { return await fn(); } finally { game.user = gm; } };

const { MechFoundryCompanySheet: Sheet } = await import('../module/sheets/company-sheet.mjs');
const { MechFoundryNavalShipSheet: ShipSheet } = await import('../module/sheets/naval-ship-sheet.mjs');
const { ShopApplication: Shop } = await import('../module/apps/shop.mjs');
const relay = await import('../module/helpers/gm-relay.mjs');
const cargo = await import('../module/helpers/cargo.mjs');
const { eq, ok, done } = checks();
/** Check what `fn` returns; an error it throws counts as the (wrong) result. */
const check = async (name, expected, fn) => eq(await Promise.resolve().then(fn).catch(e => `threw: ${e.message}`), expected, name);
const ev = (dataset, value) => ({ preventDefault() {}, currentTarget: { dataset, value } });
const hold = (tons, supplies = {}) => ({ bays: [{ id: 'b', components: [{ id: 'c', type: 'cargo', tonnage: tons }] }], cargoSupplies: { ship: {}, ground: {}, shipAmmo: [], groundAmmo: [], ...supplies } });

console.log('Company money');
const co = add('co', 'company', { cbills: 1000 });
const sheet = new Sheet({ document: co });
const take = (amount, reason) => { DialogV2.answer = { amount, reason }; return sheet._onRemoveFunds(ev({})); };
await check('two withdrawals at once are both counted, and both in the ledger', [300, ['B', 'A'], [300, 600]], async () => {
  await Promise.all([take(400, 'A'), take(300, 'B')]);
  return [co.system.cbills, co.system.financialLedger.map(e => e.reason), co.system.financialLedger.map(e => e.balance)];
});
await check('the second of two withdrawals that together exceed the balance is refused', [100, 3, 'Insufficient funds for this transaction.'], async () => {
  await Promise.all([take(200, 'C'), take(200, 'D')]);
  return [co.system.cbills, co.system.financialLedger.length, warnings.at(-1)];
});
await check('a deposit and a deleted ledger entry at once both happen', [600, ['E', 'B', 'A']], async () => {
  DialogV2.answer = { amount: 500, reason: 'E' };
  await Promise.all([sheet._onAddFunds(ev({})), sheet._onLedgerDelete(ev({ ledgerId: co.system.financialLedger[0].id }))]);
  return [co.system.cbills, co.system.financialLedger.map(e => e.reason)];
});

console.log('A player, with the GM online: the GM\'s client applies it');
// One process plays both clients: what the player emits, the GM handles, and back.
const wire = (_c, msg) => setTimeout(() => as('op' in msg ? gm : player, () => relay.onMessage(msg)), 0);
game.socket.emit = wire;
const request = (op, payload) => as(player, () => relay.relayRequest(op, { expires: Date.now() + 5000, ...payload }));
await check('a withdrawal is entered under the player\'s name', [500, 'Kai', 100], async () => {
  await as(player, () => take(100, 'Fuel'));
  const [e] = co.system.financialLedger;
  return [co.system.cbills, e.submittedBy, e.amount];
});
const other = add('other', 'company', { cbills: 1000 }, 'someone else');
await check('refused: another player\'s company', [false, 1000], async () => [await request('cbills', { uuid: other.uuid, amount: 50 }), other.system.cbills]);
await check('refused: an amount that is no number', [false, 500], async () => [await request('cbills', { uuid: co.uuid, amount: '50' }), co.system.cbills]);
await check('refused: a request that arrives after the player was told it failed', [false, 500], async () => [await request('cbills', { uuid: co.uuid, amount: 50, expires: Date.now() - 1 }), co.system.cbills]);
await check('refused: a player deleting a ledger entry', [false, true], async () => {
  const n = co.system.financialLedger.length;
  return [await request('ledgerDelete', { uuid: co.uuid, id: co.system.financialLedger[0].id }), co.system.financialLedger.length === n];
});
game.users.activeGM = null;
await check('with no GM online the owner\'s client applies it', [400, 'Kai'], async () => {
  await as(player, () => take(100, 'Food'));
  return [co.system.cbills, co.system.financialLedger[0].submittedBy];
});
game.users.activeGM = gm;

console.log('Moving cargo');
const a = add('ship-a', 'naval_ship', hold(100, { ship: { fuel: 60 }, groundAmmo: [{ id: 'x', name: 'SRM', usedBy: 'Lance', value: 10 }] }));
const b = add('ship-b', 'naval_ship', hold(100, { ship: { fuel: 70 } }));
const theirs = add('ship-gm', 'naval_ship', hold(100), 'gm');
co.system.locations = [{ id: 'la', actorId: 'ship-a' }, { id: 'lb', actorId: 'ship-b' }, { id: 'lc', actorId: 'ship-gm' }];
const fuel = (...s) => s.map(x => Number(x.system.cargoSupplies.ship.fuel) || 0);
const move = (from, to, amount, cat = '0') => { DialogV2.answer = { from, to, cat, amount: String(amount) }; return sheet._onTransferSupplies(ev({})); };
await check('to a ship the player doesn\'t own: nothing leaves the source', [60, 0], async () => {
  await as(player, () => move('ship-a', 'ship-gm', 40)).catch(() => {});
  return fuel(a, theirs);
});
await check('two transfers at once: no ton is lost or made', [130, 100, 30], async () => {
  await Promise.all([move('ship-a', 'ship-b', 20), move('ship-a', 'ship-b', 20)]);
  const [x, y] = fuel(a, b);
  return [x + y, y, x];
});
await check('a player\'s own transfer goes through the GM', [55, 75], async () => {
  await as(player, () => move('ship-b', 'ship-a', 25));
  return fuel(a, b);
});
const plan = (amount) => cargo.cargoTransferPlan(a, b, { group: 'groundAmmo', name: 'SRM' }, amount);
await check('ammunition can be moved too', [4, [6], ['SRM', 'Lance', 4]], async () => {
  const p = plan(4);
  await Actor.updateDocuments(p.updates);
  const [got] = b.system.cargoSupplies.groundAmmo;
  return [p.moved, a.system.cargoSupplies.groundAmmo.map(x => x.value), [got.name, got.usedBy, got.value]];
});

console.log('Editing cargo');
const over = add('over', 'naval_ship', hold(50, { ship: { fuel: 60, spareParts: 60 } }));
await check('an overfull ship can be emptied bit by bit', 55, async () => {
  await sheet._onCargoScalarChange(ev({ actorId: 'over', group: 'ship', key: 'fuel' }, '55'));
  return over.system.cargoSupplies.ship.fuel;
});
await check('but not filled further', 55, async () => {
  await sheet._onCargoScalarChange(ev({ actorId: 'over', group: 'ship', key: 'fuel' }, '58'));
  return over.system.cargoSupplies.ship.fuel;
});
await check('two quick edits both stick', [5, 6], async () => {
  const c = add('quick', 'naval_ship', hold(50));
  await Promise.all([['fuel', '5'], ['consumables', '6']].map(([key, v]) => sheet._onCargoScalarChange(ev({ actorId: 'quick', group: 'ship', key }, v))));
  return [c.system.cargoSupplies.ship.fuel, c.system.cargoSupplies.ship.consumables];
});

console.log('Units and where they are based');
add('atlas', 'mech');
const base = add('base', 'installation');
const mtoe = (units, o = {}) => ({ id: 'u1', name: 'Alpha', type: 'mech', units, personnel: [], locationId: '', ...o });
const company = (id, system) => { const c = add(id, 'company', system); return [c, new Sheet({ document: c })]; };
await check('a Mech unit can be based at an installation', 'base', async () => {
  const [c, s] = company('c1', { mtoe: [mtoe([{ actorId: 'atlas' }])] });
  await s._onBoxLocationChange(ev({ boxId: 'u1' }, base.id));
  return c.system.mtoe[0].locationId;
});
await check('not on a ship without a cubicle for it', '', async () => {
  const [c, s] = company('c2', { mtoe: [mtoe([{ actorId: 'atlas' }])] });
  await s._onBoxLocationChange(ev({ boxId: 'u1' }, 'ship-a'));
  return c.system.mtoe[0].locationId;
});
Actor.implementation = { fromDropData: async ({ id }) => world[id] };
const drop = (s, id) => s._onDropActor({ target: { closest: () => ({ dataset: { boxId: 'u1' } }) } }, { id });
await check('a vehicle can join a unit whose ship was deleted', ['atlas'], async () => {
  const [c, s] = company('c3', { mtoe: [mtoe([], { locationId: 'gone' })] });
  await drop(s, 'atlas');
  return c.system.mtoe[0].units.map(u => u.actorId);
});
await check('removing a location frees the units based there', [[], ''], async () => {
  const [c, s] = company('c4', { locations: [{ id: 'l', actorId: 'ship-a' }], mtoe: [mtoe([], { locationId: 'ship-a' })] });
  await s._onLocationRemove(ev({ locId: 'l' }));
  return [c.system.locations, c.system.mtoe[0].locationId];
});
await check('two quick edits to a unit both stick', ['Bravo', 150], async () => {
  const [c, s] = company('c5', { mtoe: [mtoe([])] });
  await Promise.all([s._onBoxNameChange(ev({ boxId: 'u1' }, 'Bravo')), s._onBoxXpChange(ev({ boxId: 'u1' }, '150'))]);
  return [c.system.mtoe[0].name, c.system.mtoe[0].xp];
});
await check('two quick weapon edits on a ship both stick', ['PPC', '15'], async () => {
  const s = add('gunship', 'naval_ship', { weapons: [{ id: 'w', name: '', heat: '' }] });
  const ss = new ShipSheet({ document: s });
  await Promise.all([['name', 'PPC'], ['heat', '15']].map(([field, v]) => ss._onWeaponFieldChange(ev({ weaponId: 'w', field }, v))));
  return [s.system.weapons[0].name, s.system.weapons[0].heat];
});
const mech = (ct, armor = 50) => ({ type: 'mech', items: [], system: { ...templateData('Actor', 'mech'), structure: { ct: { value: ct, max: 31 }, hd: { value: 3, max: 3 } },
  derived: { armorTotal: { value: armor, max: 50 }, structureTotal: { value: 60 + ct, max: 91 } } } });
await check('a Mech with no center torso left is Destroyed, not Damaged', ['Destroyed', 'Damaged', 'Undamaged'], () => [mech(0), mech(31, 20), mech(31)].map(cargo.unitDamageStatus));

console.log('Company assets');
const item = { id: 'i1', type: 'weapon', name: 'Rifle', sheet: { render() { item.opened = true; } }, delete: async () => { item.deleted = true; } };
co.items.push(item);
// An asset row carries the item id, but no `.item` class.
const row = { dataset: { itemId: 'i1' }, closest: (sel) => sel === '[data-item-id]' ? row : null };
await check('an asset can be opened', true, () => { sheet._onItemEdit({ preventDefault() {}, currentTarget: row }); return item.opened; });
await check('and deleted, once confirmed', [undefined, true], async () => {
  DialogV2.confirms = false; await sheet._onItemDelete({ preventDefault() {}, currentTarget: row });
  const before = item.deleted;
  DialogV2.confirms = true; await sheet._onItemDelete({ preventDefault() {}, currentTarget: row });
  return [before, item.deleted];
});

console.log('Shop');
const act = Shop.DEFAULT_OPTIONS.actions, line = (id) => ({ dataset: { uuid: `Compendium.mech-foundry.weapons.${id}` } });
const stock = { rifle: 400, pistol: 100, missing: 500 };
globalThis.fromUuid = async (uuid) => {
  await tick();
  const id = uuid.split('.').at(-1);
  return stock[id] && id !== 'missing' ? { type: 'weapon', toObject: () => ({ _id: id, name: id, type: 'weapon', system: {} }) } : Object.values(world).find(d => d.uuid === uuid) ?? null;
};
game.packs = new Map([['mech-foundry.weapons', { folders: [], getIndex: async () => Object.assign(Object.entries(stock).map(([_id, cost]) => ({ _id, name: _id, type: 'weapon', system: { cost } })), { size: 3 }) }]]);
let shoppers = 0;
async function shop(ids, script, setup = () => {}) {
  const pc = add(`pc${++shoppers}`, 'character', { cbills: 1000 }, 'gm');
  setup(pc);
  const s = new Shop({ actor: pc });
  await s._prepareContext();
  for (const id of ids) act.addToCart.call(s, null, line(id));
  await script(s);
  return [pc.system.cbills, pc.items.map(i => i.name)];
}
const buy = (s) => act.checkout.call(s);
await check('a purchase', [500, ['rifle', 'pistol']], () => shop(['rifle', 'pistol'], buy));
await check('a double click on Buy buys once', [600, ['rifle']], () => shop(['rifle'], s => Promise.all([buy(s), buy(s)])));
await check('a cart change during a purchase is ignored', [500, ['rifle', 'pistol']], () =>
  shop(['rifle', 'pistol'], s => { const p = buy(s); act.incCart.call(s, null, line('pistol')); return p; }));
await check('an item that no longer exists isn\'t charged', [600, ['rifle']], () => shop(['rifle', 'missing'], buy));
await check('a purchase that fails is refunded', [1000, []], () => shop(['rifle'], s => buy(s).catch(() => {}), pc => { pc.createEmbeddedDocuments = async () => { throw new Error('no'); }; }));
await check('too expensive', [1000, []], () => shop(['rifle', 'rifle', 'rifle'], buy));
ok(messages.length > 0, 'transfers are posted to chat');
done('company, ship and shop');
