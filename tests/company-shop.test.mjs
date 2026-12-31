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
const DialogV2 = { answer: null, confirms: true, asked: [], wait: async () => DialogV2.answer, confirm: async (o) => { DialogV2.asked.push(o.content); return DialogV2.confirms; } };
Object.assign(foundry.applications, {
  api: { ApplicationV2: App, DialogV2, HandlebarsApplicationMixin: (B) => B },
  sheets: { ActorSheetV2: App }, apps: {}, ux: { DragDrop: { implementation: class {} } }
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
const { MechFoundryInstallationSheet: BaseSheet } = await import('../module/sheets/installation-sheet.mjs');
const Sh = await import('../module/helpers/shared-writes.mjs'), { transfer } = Sh;
const L = await import('../module/helpers/locations.mjs');
const roster = await import('../module/helpers/roster.mjs');
const { mtoeChart: chartOf } = await import('../module/helpers/mtoe.mjs');
const hooks = [];
Hooks.on = (name, fn) => { if (name === 'updateActor') hooks.push(fn); };
roster.registerRosterSync();
/** Change a unit's sheet as Foundry does: the update hooks run, and what they start is awaited. */
const onSheet = async (doc, data) => {
  await doc.update(data);
  const system = {}; for (const k of Object.keys(data)) system[k.split('.')[1]] = {};
  for (const fn of hooks) fn(doc, { system }, {}, game.user.id);
  await new Promise(r => setTimeout(r, 30));
};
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
const move = (from, to, amount, what = { cargo: [{ group: 'ship', key: 'fuel', amount }] }) => transfer(co, world[from] ?? co, world[to] ?? co, what);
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
const plan = (amount) => cargo.cargoTransferPlan(a, b, [{ group: 'groundAmmo', name: 'SRM', amount }]);
await check('ammunition can be moved too', [4, [6], ['SRM', 'Lance', 4]], async () => {
  const p = plan(4);
  await Actor.updateDocuments(p.updates);
  const [got] = b.system.cargoSupplies.groundAmmo;
  return [p.moved, a.system.cargoSupplies.groundAmmo.map(x => x.value), [got.name, got.usedBy, got.value]];
});

await check('several lines at once share the room at the destination', [[['fuel', 30], ['SRM', 10]], 0], async () => {
  const from = add('full', 'naval_ship', hold(100, { ship: { fuel: 30 }, groundAmmo: [{ id: 's', name: 'SRM', value: 20 }] })), to = add('small', 'naval_ship', hold(40));
  const p = cargo.cargoTransferPlan(from, to, [{ group: 'ship', key: 'fuel', amount: 30 }, { group: 'groundAmmo', name: 'SRM', amount: 20 }]);
  await Actor.updateDocuments(p.updates);
  return [[['fuel', to.system.cargoSupplies.ship.fuel], ['SRM', to.system.cargoSupplies.groundAmmo[0].value]], 40 - cargo.cargoUsed(to)];
});
await check('nothing moves to a place outside the company', [55, 'Both places must belong to the company.'], async () => {
  add('stray', 'installation');
  await move('ship-a', 'stray', 5);
  return [fuel(a)[0], warnings.at(-1)];
});

console.log('Supplies, on the location\'s own sheet');
const edit = (doc, key, v, S = ShipSheet) => new S({ document: doc })._onSupplyChange(ev({ group: 'ship', key }, v));
const over = add('over', 'naval_ship', hold(50, { ship: { fuel: 60, spareParts: 60 } }));
await check('an overfull ship can be emptied bit by bit', 55, async () => { await edit(over, 'fuel', '55'); return over.system.cargoSupplies.ship.fuel; });
await check('but not filled further', 55, async () => { await edit(over, 'fuel', '58'); return over.system.cargoSupplies.ship.fuel; });
await check('two quick edits both stick', [5, 6], async () => {
  const c = add('quick', 'naval_ship', hold(50));
  await Promise.all([edit(c, 'fuel', '5'), edit(c, 'consumables', '6')]);
  return [c.system.cargoSupplies.ship.fuel, c.system.cargoSupplies.ship.consumables];
});
await check('an installation has no limit until one is entered', [900, 900, 100], async () => {
  const c = add('depot', 'installation');
  await edit(c, 'fuel', '900', BaseSheet);
  const first = c.system.cargoSupplies.ship.fuel;
  c.system.cargoCapacity = 1000;
  await edit(c, 'consumables', '500', BaseSheet);
  return [first, c.system.cargoSupplies.ship.fuel, c.system.cargoSupplies.ship.consumables];
});
await check('a small craft holds what is entered, else nothing', [0, 20], () => {
  const c = add('shuttle', 'small_craft');
  const none = cargo.cargoCapacity(c);
  c.system.cargoCapacity = 20;
  return [none, cargo.cargoCapacity(c)];
});
await check('ammunition is only removed once confirmed', [1, 0], async () => {
  const c = add('ammo-ship', 'naval_ship', hold(50, { groundAmmo: [{ id: 'g', name: 'AC/10', value: 3 }] })), s = new ShipSheet({ document: c });
  const remove = () => s._onSupplyAmmoRemove(ev({ group: 'groundAmmo', ammoId: 'g' }));
  DialogV2.confirms = false; await remove();
  const before = c.system.cargoSupplies.groundAmmo.length;
  DialogV2.confirms = true; await remove();
  return [before, c.system.cargoSupplies.groundAmmo.length];
});

console.log('Refueling');
{
  const R = await import('../module/helpers/refuel.mjs');
  const jet = (id, fuel, o = {}, owner) => add(id, 'aerospace_fighter', { thrust: { safe: 5, max: 8 }, structuralIntegrity: { value: 5, max: 5 }, fuel, fuelMax: 400, ...o }, owner);
  const carrier = add('carrier', 'naval_ship', hold(100, { ship: { fuel: 5 }, ground: { fuel: 1 } })), f1 = jet('f1', 380), f2 = jet('f2', 10), prop = jet('prop', 100, { engineType: 'ICE' }), away = jet('away', 0), nobody = jet('nobody', 5);
  const wing = add('wing', 'company', { locations: [{ id: 'l1', actorId: 'carrier' }], mtoe: [{ id: 'm1', type: 'aerospace', locationId: 'carrier', units: [f1, f2, prop].map(a => ({ actorId: a.id })) }, { id: 'm2', type: 'aerospace', units: [{ actorId: 'away' }] }] });
  const fuelOf = (...l) => l.map(a => a.system.fuel), left = () => [carrier.system.cargoSupplies.ship.fuel, carrier.system.cargoSupplies.ground.fuel];
  await check('a fighter fills up where its unit is based; one based nowhere may use any of the company\'s stores', [['carrier', 1], [undefined, 1], [undefined, 0]], () => [f1, away, nobody].map(a => { const s = L.fuelStores(a); return [s.base?.id, s.places.length]; }));
  let asked = '';
  const answer = (store) => { DialogV2.wait = async (o) => { asked = o.content; return o.buttons[0].callback({}, { form: { elements: { from: { value: store } } } }); }; };
  answer(carrier.uuid);
  await check('20 points are a quarter of a ton of ship fuel', [[400], [4.75, 1]], async () => { await as(player, () => R.refuelUnit(f1)); return [fuelOf(f1), left()]; });
  eq(/20 points to a full tank: 0.25 t of ship fuel/.test(asked) && /carrier \(5 t\)/.test(asked), true, 'the window says so first');
  await check('a combustion engine burns ground fuel, 160 points a ton; what isn\'t enough fills what it can', [[260], [4.75, 0]], async () => { await R.refuelUnit(prop); return [fuelOf(prop), left()]; });
  answer('');
  await check('fuel from elsewhere leaves the stores alone', [[400], [4.75, 0]], async () => { await R.refuelUnit(prop); return [fuelOf(prop), left()]; });
  await check('a fighter of no company is just filled', [400], async () => { asked = ''; await R.refuelUnit(nobody); return asked ? 'asked' : fuelOf(nobody); });
  f1.system.fuel = 0; f2.system.fuel = 300;
  await check('everyone at a place at once, as far as it goes', [2, [380, 300], [0, 0], ['f1: 380 points (4.75 t), 20 short of full', 'f2: no ship fuel left']], async () => {
    const n = R.thirsty(carrier).length; await Sh.refuel(carrier, R.thirsty(carrier));
    return [n, fuelOf(f1, f2), left(), [...messages.at(-1).content.matchAll(/<div>([^<]*)<\/div>/g)].map(m => m[1]).slice(0, 2)];
  });
  const { refuel } = await import('../module/helpers/shared-writes.mjs');
  carrier.system.cargoSupplies.ship.fuel = 10;
  await check('two at once take turns with the stores', [[400, 400], [8.5, 0]], async () => { await Promise.all([refuel(carrier, [f1]), refuel(carrier, [f2])]); return [fuelOf(f1, f2), left()]; });
  await check('refused: from a place it isn\'t at', [0, 'They can only take fuel where they are based.'], async () => { await refuel(a, [away]); return [away.system.fuel, warnings.at(-1)]; });
  carrier.owner = 'gm'; f1.system.fuel = 0;
  await check('refused: from a ship the player doesn\'t own', [0, 8.5], async () => { await as(player, () => refuel(carrier, [f1])); return [f1.system.fuel, left()[0]]; });
  DialogV2.wait = async () => DialogV2.answer; delete world.wing; ok(!!wing, '');
}

console.log('Ships from their own holds');
{
  await import('../module/helpers/megamek-import.mjs'); // (knows the shots in a ton)
  const R = await import('../module/helpers/refuel.mjs'), U = await import('../module/helpers/tw-supplies.mjs'), { refuel, rearm } = await import('../module/helpers/shared-writes.mjs');
  const u = add('union', 'naval_ship', { shipType: 'dropship_spheroid', tonnage: 3600, structuralIntegrity: { value: 10, max: 10 }, movement: { safeThrust: 3, initialFuel: 6000, currentFuel: 5400 }, weapons: [{ id: 'g', name: '2× Gauss Rifle', ammo: 'Gauss Rifle ×4', ammoMax: 'Gauss Rifle ×32' }], ...hold(200, { ship: { fuel: 15 } }) }); u.system.cargoSupplies.shipAmmo = [{ id: 'a', name: 'Gauss Rifle', value: 2 }]; delete u.system.movement.x;
  await check('a 3,600-ton ship gets 30 points from a ton', [20, [u.id]], () => [L.fuelNeed(u).tons, L.fuelStores(u).places.map(p => p.id)]);
  await check('and fills her tank as far as her holds go', [5850, 0, 2], async () => { await refuel(u, [u]); return [u.system.movement.currentFuel, u.system.cargoSupplies.ship.fuel, u.system.cargoSupplies.shipAmmo[0].value]; });
  await check('her bays: what is missing, 8 rounds a ton', [[['Gauss Rifle', 4, 32, 8]]], () => [U.ammoNeeds(u).map(n => [n.name, n.have, n.full, n.perTon])]);
  await check('2 tons are 16 rounds', ['Gauss Rifle ×20', 0], async () => { const line = R.rearmPlan(u, u)[0].line; await rearm(u, [{ uuid: u.uuid, lines: [line] }]); return [u.system.weapons[0].ammo, u.system.cargoSupplies.shipAmmo[0].value]; });
}

console.log('Re-arming');
{
  const R = await import('../module/helpers/refuel.mjs'), U = await import('../module/helpers/tw-supplies.mjs'), { rearm } = await import('../module/helpers/shared-writes.mjs');
  const gun = (id, ammoType, ammo, shotsPerTon, more = {}) => ({ id, name: ammoType, ammoType, ammo, shotsPerTon, damage: 1, ...more });
  const armed = (id, weapons, o = {}, type = 'aerospace_fighter') => add(id, type, { structuralIntegrity: { value: 5, max: 5 }, weapons, ...o });
  const needs = (a) => U.ammoNeeds(a).map(n => [n.name, n.have, n.full]);
  const jet = armed('jet', [gun('l', 'LRM 20', 5, 6, { load: { ammo: 12 } }), gun('s', 'SRM 6', 15, 15, { load: { ammo: 15, infernoAmmo: 15 }, infernoAmmo: 5, clusterSize: 6 }), { id: 'e', name: 'Large Laser' }], { bombs: 1, bombLoad: 4 });
  await check('what a unit needs: against its full load, each kind of round, and bombs', [['LRM 20', 5, 12], ['SRM 6 Inferno', 5, 15], ['Bomb', 1, 4]], () => needs(jet));
  await check('without a remembered load, whole tons', [[['AC/10', 13, 20]], [['AC/5', 0, 20]], []], () => [[gun('a', 'AC/10', 13, 10)], [gun('a', 'AC/5', 0, 20)], [gun('a', 'AC/5', 20, 20)]].map((w, i) => needs(armed(`w${i}`, w))));
  const names = ['IS LRM-20 Ammo', 'SRM', 'Autocannon/10', 'HE Bombs', 'SRM Inferno'].map((name, id) => ({ group: 'groundAmmo', id: `${id}`, name, tons: 1 }));
  await check('stores are found however they are written, a family for its sizes, special rounds only as such', ['IS LRM-20 Ammo', 'SRM', 'Autocannon/10', 'SRM Inferno', null, null], () => ['LRM 20', 'SRM 6', 'AC/10', 'SRM 6 Inferno', 'LRM 20 Swarm', 'Gauss Rifle'].map(n => U.stockFor(n, names)?.name ?? null));
  const base = add('fort', 'installation', { cargoSupplies: { ship: {}, ground: {}, shipAmmo: [], groundAmmo: [{ id: 'a', name: 'LRM-20', value: 1 }, { id: 'b', name: 'Inferno SRM 6', value: 5 }] } }), mech = armed('walker', [gun('a', 'LRM 20', 0, 6, { load: { ammo: 6 } })], {}, 'mech');
  add('arms', 'company', { locations: [{ id: 'l', actorId: 'fort' }], mtoe: [{ id: 'm', type: 'aerospace', locationId: 'fort', units: [{ actorId: 'jet' }] }, { id: 'n', type: 'mech', locationId: 'fort', units: [{ actorId: 'walker' }] }] });
  const store = () => base.system.cargoSupplies.groundAmmo.map(a => a.value);
  await check('everyone at a base, a walker too, as far as the stores go', [2, [11, 0], [15], [0, 4.33], true], async () => {
    const n = R.unarmed(base).length; await as(player, () => Sh.rearm(base, R.unarmed(base).map(a => ({ uuid: a.uuid, lines: R.rearmPlan(base, a).flatMap(x => x.line ?? []) })).filter(u => u.lines.length)));
    return [n, [jet, mech].map(a => a.system.weapons[0].ammo), [jet.system.weapons[1].infernoAmmo], store(), /jet: LRM 20 ×6 \(1 t\), SRM 6 Inferno ×10 \(0.67 t\)/.test(messages.at(-1).content)];
  });
  eq(R.rearmPlan(base, jet).filter(n => !n.line).map(n => n.name), ['LRM 20', 'Bomb'], 'and what is missing is known');
  let asked = ''; const answer = (f) => { DialogV2.wait = async (o) => { asked = o.content; return o.buttons[0].callback({}, { form: { elements: Object.fromEntries(Object.entries(f).map(([k, value]) => [k, { value }])) } }); }; };
  base.system.cargoSupplies.groundAmmo.push({ id: 'c', name: 'Bombs', value: 2 });
  answer({ shots_0: '1', from_0: 'free', shots_1: '9', from_1: 'fort|groundAmmo|c' });
  await check('one unit, by choice: elsewhere, and from the stores; never more than fits or is there', [12, 3, [0, 4.33, 0]], async () => { await R.rearmUnit(jet); return [jet.system.weapons[0].ammo, jet.system.bombs, store()]; });
  eq(/value="fort\|groundAmmo\|c" selected>Bombs, 2 t \(fort\)/.test(asked), true, 'the right entry is picked beforehand');
  await check('refused: what it doesn\'t need', [12, true], async () => { await rearm(base, [{ uuid: jet.uuid, lines: [{ weaponId: 'l', field: 'ammo', shots: 50, group: 'groundAmmo', id: 'b' }] }]); return [jet.system.weapons[0].ammo, /nothing for them/.test(warnings.at(-1))]; });
  base.owner = 'gm'; await check('refused: from a base the player doesn\'t own', [0, 0], async () => { await as(player, () => rearm(base, [{ uuid: mech.uuid, lines: [{ weaponId: 'a', field: 'ammo', shots: 6, group: 'groundAmmo', id: 'a' }] }])); return [mech.system.weapons[0].ammo, store()[0]]; });
  game.combat = { started: true, combatants: [{ actor: mech }] }; await check('not in the middle of a battle', true, async () => { await R.rearmUnit(mech); return /is in a battle/.test(warnings.at(-1)); }); game.combat = null;
  DialogV2.wait = async () => DialogV2.answer; delete world.arms;
}

console.log('Bays and what is left for cargo');
const bayShip = (id, components = [], o = {}) => add(id, 'naval_ship', { shipType: 'dropship_spheroid', tonnage: 3500, bays: [{ id: 'b', name: 'Bay', components }], ...o });
const addPart = (doc, type) => new ShipSheet({ document: doc })._onQuickAddComponent(ev({ bayId: 'b', type }));
const plan3 = (d) => { const p = cargo.bayPlan(d); return [p.space, p.cubicles, p.cargo]; };
await check('unused tonnage is what the sheet leaves; engine, controls, structure, fuel and weapons come off it', [['Engine', 910], ['Controls', 27], ['Structure', 70], ['Fuel', 34], ['Heat sinks', 0], ['Weapons and ammunition', 30]], () => {
  const s = bayShip('bs1', [], { movement: { safeThrust: 4, initialFuel: 1000 }, structuralIntegrity: { value: 10, max: 10 }, weapons: [{ id: 'w', name: '2× Gauss Rifle' }] });
  return cargo.bayPlan(s).masses.map(m => [m.label, m.tons]);
});
await check('each cubicle comes off the cargo', [[3473, 0, 3473], [3473, 150, 3323], [3473, 358, 3115]], async () => {
  const s = bayShip('bs2'), out = [plan3(s)];
  await addPart(s, 'mechCubicle'); out.push(plan3(s));
  await addPart(s, 'smallCraftCubicle'); await addPart(s, 'baSquadBay'); out.push(plan3(s));
  return out;
});
await check('and is given back when it is removed', [3473, 0, 3473], async () => {
  const s = bayShip('bs3', [{ id: 'm', type: 'mechCubicle' }]);
  await new ShipSheet({ document: s })._onRemoveComponent(ev({ bayId: 'b', componentId: 'm' }));
  return plan3(s);
});
await check('a ship from before keeps its cargo, and new cubicles come off it', [[100, 0, 100], [100, 50, 50]], async () => {
  const s = bayShip('bs4', [{ id: 'c', type: 'cargo', tonnage: 100 }]), before = plan3(s);
  await addPart(s, 'lightVeeCubicle');
  return [before, plan3(s)];
});
await check('an entered space wins; a hold with its own size leaves the rest to the other', [[1000, 150, 850], 550, 0], () => {
  const s = bayShip('bs5', [{ id: 'm', type: 'mechCubicle' }, { id: 'c', type: 'cargo', tonnage: 300 }, { id: 'd', type: 'cargo', tonnage: 0 }], { baySpace: { tons: 1000, auto: false } });
  return [plan3(s), cargo.bayPlan(s).rest, cargo.bayPlan(s).over];
});
await check('too many bays: no cargo, and how far over', [0, 50, true], async () => {
  const s = bayShip('bs6', [{ id: 'm', type: 'mechCubicle' }], { baySpace: { tons: 150, auto: false } });
  await addPart(s, 'lightVeeCubicle');
  return [cargo.cargoCapacity(s), cargo.bayPlan(s).over, /50 t over/.test(warnings.at(-1))];
});
await check('back to the unused tonnage', ['entered', 'estimate'], async () => {
  const s = world.bs5, before = cargo.bayPlan(s).source;
  await new ShipSheet({ document: s })._onBaySpaceAuto(ev({}));
  return [before, cargo.bayPlan(s).source];
});
await check('platoons and squads by size: foot 5 t, jump 6 t, Clan battle armor 10 t', [5, 6, 10, 12], async () => {
  const { componentTons: tons } = await import('../module/helpers/ship-tonnage.mjs');
  return [tons({ type: 'infantryCompartment' }), tons({ type: 'infantryCompartment', platoon: 'jump' }), tons({ type: 'baSquadBay' }, true), tons({ type: 'baSquadBay', squadSize: 6 })];
});

await check('the armor type sets what armor weighs: MegaMek gives the Gorgon Carrier 51.5 t', [51.5, 58], async () => {
  const { shipMasses } = await import('../module/helpers/ship-tonnage.mjs');
  const gorgon = { ...templateData('Actor', 'naval_ship'), shipType: 'dropship_aerodyne', tonnage: 6800, structuralIntegrity: { max: 12 }, armor: { nose: { max: 231 }, left: { max: 211 }, right: { max: 211 }, aft: { max: 202 } } };
  return ['ferroAluminum', 'standard'].map(armorType => shipMasses({ ...gorgon, armorType }).masses.find(m => m.label === 'Armor').tons);
});
await check('heat sinks beyond the engine\'s free ones weigh a ton each, ammunition and extra fire control count', [[6, 6], 6, 20.5], async () => {
  const { shipMasses, weaponTonnage } = await import('../module/helpers/ship-tonnage.mjs');
  const m = shipMasses({ ...templateData('Actor', 'naval_ship'), tonnage: 3500, movement: { safeThrust: 4, heatSinks: 84 } }).masses.find(x => x.label === 'Heat sinks');
  return [[m.tons, 84 - 78], weaponTonnage([{ id: 'a', arc: 'nose', name: 'Anti-Missile System', ammo: 'Anti-Missile System ×72' }], false).tons - 0.5, weaponTonnage([{ id: 'a', arc: 'nose', name: '17× Medium Laser, 17× Large Laser' }], false).control];
});
await check('a livestock hold carries 83 t in 100, a repair bay takes what is entered', [83, 150], () => {
  const s = bayShip('bs8', [{ id: 'c', type: 'cargo', cargoKind: 'livestock' }], { baySpace: { tons: 100, auto: false } }), r = bayShip('bs9', [{ id: 'f', type: 'facility', mass: 150 }]);
  return [cargo.cargoCapacity(s), cargo.bayPlan(r).cubicles];
});

console.log('A ship\'s captain');
await check('an NPC dropped on the ship is its captain; a Mech is refused; removing asks first', ['skipper', 'skipper', true, ''], async () => {
  const ship = add('cap-ship', 'naval_ship'), ss = new ShipSheet({ document: ship }), npc = add('skipper', 'npc');
  await ss._onDropActor({}, npc);
  const first = ship.system.captainId;
  await ss._onDropActor({}, add('no-captain', 'mech'));
  const after = ship.system.captainId, refused = /can't captain a ship/.test(warnings.at(-1));
  DialogV2.confirms = false; await ss._onCaptainRemove(ev({}));
  const kept = ship.system.captainId === 'skipper';
  DialogV2.confirms = true; await ss._onCaptainRemove(ev({}));
  return [first, after, refused && kept, ship.system.captainId];
});

console.log('Crew');
const dept = { id: 'd', type: 'gunnery', requiredPrimary: 5, requiredOfficers: 1, assignedPrimary: 0, assignedOfficers: 0, xp: 0 };
const crewed = (n, { posts = 0, reserve = {}, aboard = 0 } = {}) => {
  const ship = add(`crew-ship-${n}`, 'naval_ship', { departments: [{ ...dept, assignedPrimary: posts }] }), base = add(`crew-base-${n}`, 'installation');
  ship.system.personnel.gunners = aboard;
  const c = add(`crew-co-${n}`, 'company', { personnel: { ...templateData('Actor', 'company').personnel, ...reserve }, locations: [{ id: 'l1', actorId: ship.id }, { id: 'l2', actorId: base.id }] });
  return { c, ship, base, s: new Sheet({ document: c }), ss: new ShipSheet({ document: ship }) };
};
await check('those who work in a department stay behind', [5, 3], async () => {
  const { c, ship, base } = crewed(1, { posts: 5, aboard: 8 });
  await transfer(c, ship, base, { personnel: { gunners: 8 } });
  return [ship.system.personnel.gunners, base.system.personnel.gunners];
});
await check('new hires go from the reserves to a location; troops don\'t', [2, 4, 3], async () => {
  const { c, base } = crewed(2, { reserve: { bayTechs: 6, infantry: 3 } });
  await transfer(c, c, base, { personnel: { bayTechs: 4, infantry: 3 } });
  return [c.system.personnel.bayTechs, base.system.personnel.bayTechs, c.system.personnel.infantry];
});
await check('a ship\'s department takes no more than are free aboard', [4, true], async () => {
  const { ship, ss } = crewed(4, { aboard: 4 });
  await ss._onDeptAssignChange(ev({ deptId: 'd', field: 'assignedPrimary' }, '9'));
  return [ship.system.departments[0].assignedPrimary, /Only 4 Gunners/.test(warnings.at(-1))];
});
await check('one already short of people can still be reduced', 6, async () => {
  const { ship, ss } = crewed(5, { posts: 9 });
  await ss._onDeptAssignChange(ev({ deptId: 'd', field: 'assignedPrimary' }, '6'));
  return ship.system.departments[0].assignedPrimary;
});
await check('the company sheet reads the ship: staffing, and everyone counted and paid', [[5, 5, 83], [15, 10, 5], 15000], () => {
  const { s } = crewed(6, { posts: 5, aboard: 10, reserve: { gunners: 5 } }), context = {};
  s._prepareLocations(context); s._preparePersonnel(context);
  const [d] = context.locations[0].departments, { total, assigned, reserve } = context.personnel;
  return [[d.crew[0].assigned, d.crew[0].required, d.staffPct], [total, assigned, reserve], s._computeMonthlyExpenses()];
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
const lance = (id, parentId, vehicle, o = {}) => mtoe(vehicle ? [{ actorId: vehicle }] : [], { id, name: id, parentId, ...o });
await check('basing a unit asks about its sub-units: all, only it, or nothing', [['base2', 'base2', ''], ['base2', '', ''], ['', '', '']], async () => {
  add('locust', 'mech'); add('base2', 'installation');
  const out = [];
  for (const answer of ['all', 'one', 'cancel']) {
    const [c, s] = company(`c6-${answer}`, { mtoe: [lance('u1', '', 'atlas'), lance('u2', 'u1', 'locust'), lance('u3', '')] });
    DialogV2.answer = answer;
    await s._onBoxLocationChange(ev({ boxId: 'u1' }, 'base2'));
    out.push(c.system.mtoe.map(b => b.locationId));
  }
  return out;
});
add('c6', 'company', { locations: [{ id: 'y', actorId: 'base2' }], mtoe: [lance('u1', '', 'atlas', { locationId: 'base2' }), lance('u2', 'u1', 'locust', { locationId: 'base2' })] });
await check('not when they need more cubicles together than there are; it says which', ['base2', true], async () => {
  const ship = add('one-cubicle', 'naval_ship', { bays: [{ id: 'b', components: [{ id: '1', type: 'mechCubicle' }] }] }), c = world.c6;
  c.system.locations.push({ id: 'z', actorId: ship.id });
  await transfer(c, world.base2, ship, { units: ['u1', 'u2'] });
  return [c.system.mtoe[0].locationId, /lacks 1 Mech cubicle \(needs 2, has 1\)/.test(warnings.at(-1))];
});
await check('space: a heavy tank needs a heavy cubicle, a platoon a compartment; small craft take troops only', [['1 heavy vehicle cubicle'], [], ['1 infantry compartment'], [], ['1 Mech cubicle']], () => {
  add('demolisher', 'ground_vehicle', { tonnage: 80 }); add('scout', 'ground_vehicle', { tonnage: 20 });
  const bays = (...types) => ({ bays: [{ id: 'b', components: types.map((type, i) => ({ id: `${i}`, type })) }] });
  const light = add('sp-light', 'naval_ship', bays('lightVeeCubicle', 'infantryCompartment')), boat = add('sp-boat', 'small_craft');
  const squad = (n) => ({ id: 'i', type: 'infantry', units: [], personnel: Array.from({ length: n }, () => ({ status: 'Healthy' })) });
  const lacks = (place, box) => cargo.spaceLacking(place, [{ id: 'x', personnel: [], ...box }]).map(l => `${l.short} ${l.label}`);
  return [lacks(light, { type: 'vehicle', units: [{ actorId: 'demolisher' }] }), lacks(light, { type: 'vehicle', units: [{ actorId: 'scout' }] }),
    lacks(light, squad(40)), lacks(light, squad(28)), lacks(boat, { type: 'mech', units: [{ actorId: 'atlas' }] })];
});

await check('a player whose transfer the GM\'s client refuses is told why', ['base2', true], async () => {
  const c = world.c6;
  await as(player, () => transfer(c, world.base2, world['one-cubicle'], { units: ['u1', 'u2'] }));
  return [c.system.mtoe[0].locationId, /No space at one-cubicle: it lacks 1 Mech cubicle/.test(warnings.at(-1))];
});
await check('a location lists sub-units under and further in than their unit; one whose unit is elsewhere under the next one up', [['HQ', 0, 1], ['Lance', 1, 1], ['Squad', 2, 2], ['Other', 0, 1]], () => {
  const hall = add('hall', 'installation'), at = { locationId: 'hall' };
  company('tree', { mtoe: [lance('Squad', 'far', null, { ...at, id: 's1' }), lance('HQ', '', null, at), lance('far', 'Lance', null), lance('Other', '', null, at), lance('Lance', 'HQ', null, at), lance('Squad', 'Lance', null, { ...at, id: 's2' })] });
  return new BaseSheet({ document: hall })._unitsHere().map(r => [r.name, r.depth, r.count]);
});

console.log('Named people');
const people = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Person ${i}`, status: 'Healthy', hits: 0, vehicleId: '' }));
const pool = (o) => ({ ...templateData('Actor', 'company').personnel, ...o });
const addTo = (s, boxId, n) => s._onAddPersonnel({ preventDefault() {}, currentTarget: { dataset: { boxId }, parentElement: { querySelector: () => ({ value: String(n) }) } } });
await check('people only come from the reserves, each with a name of their own', [3, 0, 3, true], async () => {
  const [c, s] = company('n1', { personnel: pool({ mechPilots: 3 }), mtoe: [lance('u1', '')] });
  await addTo(s, 'u1', 5);
  const [box] = c.system.mtoe;
  return [box.personnel.length, c.system.personnel.mechPilots, new Set(box.personnel.map(p => p.name)).size, /Only 3 Mech Pilots/.test(warnings.at(-1))];
});
await check('with none in the reserves nobody is added', [0, true], async () => {
  const [c, s] = company('n2', { mtoe: [lance('u1', '')] });
  await addTo(s, 'u1', 1);
  return [c.system.mtoe[0].personnel.length, /no Mech Pilots in the reserves/.test(warnings.at(-1))];
});
await check('taken out, the living return to the reserves and the killed don\'t', [1, 1], async () => {
  const [c, s] = company('n3', { mtoe: [lance('u1', '', null, { personnel: [{ ...people(1)[0], status: 'KIA' }, { ...people(2)[1] }, { ...people(3)[2] }] })] });
  await s._onRemovePersonnel(ev({ boxId: 'u1', personId: 'p0' }));
  await s._onRemovePersonnel(ev({ boxId: 'u1', personId: 'p1' }));
  return [c.system.personnel.mechPilots, c.system.mtoe[0].personnel.length];
});
await check('a deleted unit sends everyone back', 4, async () => {
  const [c, s] = company('n4', { mtoe: [lance('u1', '', null, { personnel: people(4) })] });
  await s._onRemoveBox(ev({ boxId: 'u1' }));
  return c.system.personnel.mechPilots;
});
{
  Hooks.call ??= () => true;
  foundry.applications.ux.TextEditor = { implementation: { getDragEventData: (e) => e.data } };
  Actor.implementation = { fromDropData: async (d) => world[d.id] };
  const f1 = add('Stuka A', 'aerospace_fighter'), f2 = add('Stuka B', 'aerospace_fighter');
  for (const f of [f1, f2]) await f.update({ 'system.crew.actorId': add(`Pilot ${f.id}`, 'character').id });
  const [c, s] = company('air', { personnel: pool({ aeroPilots: 1 }) });
  const target = (box) => ({ closest: (q) => q.includes('tab') ? {} : box ? { dataset: { boxId: box, boxIds: box } } : null });
  // Foundry's sheet class and ours each hand the same drop on.
  const drop = async (id, box) => { const e = { data: { type: 'Actor', id }, target: target(box) }; await Promise.all([s._onDrop(e), s._onDrop(e)]); };
  const chart = () => c.system.mtoe.map(b => [b.name, b.units.map(u => u.actorId).join()]);
  await check('a fighter dropped on the MTOE is there once', [['Stuka A', 'Stuka A'], ['Stuka B', 'Stuka B']], async () => { await drop('Stuka A'); await drop('Stuka B'); return chart(); });
  await check('dropped on a lance it moves there, and the unit it leaves empty goes', [['Lance', 'Stuka A,Stuka B']], async () => {
    await s._addBlock({ name: 'Lance', type: 'aerospace' });
    const lance = c.system.mtoe.at(-1).id;
    await drop('Stuka A', lance); await drop('Stuka B', lance);
    return chart();
  });
  await check('its linked pilot shows there', [['Pilot Stuka A', 'Pilot Stuka B'], ''], () => [s._blockDetail(c.system.mtoe[0]).roster.map(r => r.pilot?.name), chartOf(c).columns.concat(chartOf(c).hq ?? []).map(n => n.warn).join()]);
  await check('a double from before is cleared up with the next change', [['Lance', 'Stuka A,Stuka B']], async () => {
    c.system.mtoe.push({ ...c.system.mtoe[0], id: 'old', name: 'Stuka A 2', units: [{ actorId: 'Stuka A', status: 'Undamaged' }], personnel: [] });
    c.system.mtoe[0].parentId = '';
    await s._onBoxCallsignChange(ev({ boxId: c.system.mtoe[0].id }, 'Vultures'));
    return chart();
  });
}
const hunter = add('hunter', 'mech'), pc = add('pc', 'character');
await check('a pilot\'s name is written to their Mech', true, async () => {
  const [c, s] = company('n5', { personnel: pool({ mechPilots: 2 }), mtoe: [lance('u1', '', 'hunter')] });
  await addTo(s, 'u1', 2);
  const [p] = c.system.mtoe[0].personnel;
  return p.vehicleId === 'hunter' && !!p.name && hunter.system.pilot.name === p.name;
});
const pilot = () => world.n5.system.mtoe[0].personnel.find(p => p.vehicleId === 'hunter');
await check('hits in combat show in the unit: wounded, then killed', [['Wounded', 2], ['KIA', 6]], async () => {
  const out = [];
  for (const hits of [2, 6]) { await onSheet(hunter, { 'system.pilot.hits': hits }); out.push([pilot().status, pilot().hits]); }
  return out;
});
await check('the GM can edit name and condition, and the Mech\'s sheet follows; a player can\'t', [['Kai', 0], 'Kai'], async () => {
  const s = new Sheet({ document: world.n5 }), id = pilot().id, set = (field, v) => s._onPersonFieldChange(ev({ boxId: 'u1', personId: id, field }, v));
  await set('status', 'Healthy'); await set('name', 'Kai');
  const now = [hunter.system.pilot.name, hunter.system.pilot.hits];
  await as(player, () => set('name', 'Nope'));
  return [now, pilot().name];
});
await check('taken out of the unit, the Mech has nobody', ['', 2], async () => {
  await new Sheet({ document: world.n5 })._onBoxUnitRemove(ev({ boxId: 'u1', actorId: 'hunter' }));
  return [hunter.system.pilot.name, world.n5.system.mtoe[0].personnel.length];
});
await check('a Mech linked to a character keeps the link, and the unit shows them', ['pc', 'pc', ''], async () => {
  await hunter.update({ 'system.pilot.actorId': pc.id });
  const [c, s] = company('n6', { personnel: pool({ mechPilots: 1 }), mtoe: [lance('u1', '', 'hunter')] });
  await addTo(s, 'u1', 1);
  return [c.system.mtoe[0].personnel[0].name, hunter.system.pilot.actorId, hunter.system.pilot.name];
});
await check('a vehicle\'s crew: driver hit is Wounded, crew killed is KIA', ['Wounded', 'KIA'], async () => {
  const tank = world.scout, out = [];
  const [c, s] = company('n7', { personnel: pool({ vehicleCrew: 1 }), mtoe: [mtoe([{ actorId: 'scout' }], { type: 'vehicle' })] });
  await addTo(s, 'u1', 1);
  await onSheet(tank, { 'system.crew.driverHit': true }); out.push(c.system.mtoe[0].personnel[0].status);
  await onSheet(tank, { 'system.conditions.crewKilled': true }); out.push(c.system.mtoe[0].personnel[0].status);
  return out;
});

console.log('Command units');
await check('one takes the average XP of all units under it, at any depth', [150, 'Regular', 'Green'], async () => {
  const { unitXP, veterancy } = await import('../module/helpers/mtoe.mjs');
  const boxes = [mtoe([], { id: 'hq', type: 'command', xp: 999 }), lance('a', 'hq', null, { xp: 300 }), mtoe([], { id: 'b', type: 'command', parentId: 'hq' }), lance('c', 'b', null, { xp: 0 }), lance('d', 'b', null, { xp: 150 })];
  return [unitXP(boxes, boxes[0]), veterancy(unitXP(boxes, boxes[0])).label, veterancy(unitXP([boxes[0]], boxes[0])).label];
});
await check('it takes no people or vehicles', [0, 0, true], async () => {
  add('spare', 'mech');
  const [c, s] = company('cmd', { personnel: pool({ mechPilots: 3 }), mtoe: [mtoe([], { type: 'command' })] });
  await addTo(s, 'u1', 1); await drop(s, 'spare');
  return [c.system.mtoe[0].personnel.length, c.system.mtoe[0].units.length, /only holds sub-units/.test(warnings.at(-1))];
});
await check('a unit made a command unit sends its people back', ['command', 0, 2], async () => {
  const [c, s] = company('cmd2', { mtoe: [lance('u1', '', null, { personnel: people(2) })] });
  await s._onBlockTypeChange(ev({ boxId: 'u1' }, 'command'));
  return [c.system.mtoe[0].type, c.system.mtoe[0].personnel.length, c.system.personnel.mechPilots];
});

console.log('A company from before people had names');
await check('names, reserves, ship departments with their XP, and crew sent to their posts; once', [[2, 'Wounded', true], 3, [5, 120, 5, 7], 0, false], async () => {
  const wolf = add('wolf', 'mech'), ship = add('old-ship', 'naval_ship', { departments: [{ id: 'd', type: 'gunnery', requiredPrimary: 5, requiredOfficers: 0 }] });
  ship.system.personnel.mechPilots = 4;
  const c = add('old', 'company', { personnel: pool({ gunners: 12, mechPilots: 1 }), locations: [{ id: 'l', actorId: 'old-ship', deptAssignments: { d: { primary: 5, officers: 0, xp: 120 } } }],
    mtoe: [lance('u1', '', 'wolf', { locationId: 'old-ship', personnel: [{ id: 'x', status: 'Active' }, { id: 'y', status: 'Injured' }] })] });
  await roster.upgradeCompany(c);
  const [a, b2] = c.system.mtoe[0].personnel, d = ship.system.departments[0];
  return [[c.system.mtoe[0].personnel.length, b2.status, !!a.name && wolf.system.pilot.name === a.name], c.system.personnel.mechPilots,
    [d.assignedPrimary, d.xp, ship.system.personnel.gunners, c.system.personnel.gunners], ship.system.personnel.mechPilots, roster.needsUpgrade(c)];
});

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

console.log('MTOE chart');
const { blockSummary, findNode, mtoeChart } = await import('../module/helpers/mtoe.mjs');
const u = (id, name, parentId = '', o = {}) => ({ id, name, type: 'infantry', parentId, personnel: [], units: [], status: 'Combat Ready', locationId: '', ...o });
const squads = ['a', 'b', 'c'].flatMap(p => [u(p, 'Platoon', 'hq', { callsign: p.toUpperCase(), status: p === 'b' ? 'Combat Ineffective' : 'Combat Ready' }), u(`${p}1`, 'Squad', p, { personnel: people(8) }), u(`${p}2`, 'Squad', p, { personnel: people(8) })]);
await check('one unit at the top is the HQ; like units under it are one stack, down the tree', ['HQ', [['Platoon', '×3', 'A · B · C', 'bad'], ['Lance', '', '', 'ok']], [['Squad', '×2', '8 people each', 6]]], async () => {
  const [c] = company('ch1', { mtoe: [u('hq', 'HQ'), ...squads, u('l', 'Lance', 'hq', { type: 'mech' })] });
  const { hq, columns } = mtoeChart(c);
  return [hq.name, columns.map(n => [n.name, n.badge, n.call, n.level]), columns[0].children.map(n => [n.name, n.badge, n.meta, n.total])];
});
await check('an uneven stack shows its totals', ['×5 in all', '41 people'], () => {
  const [c] = company('ch2', { mtoe: [u('hq', 'HQ'), ...squads.slice(0, -1).map(b => b.id === 'a1' ? { ...b, personnel: people(9) } : b)] });
  const n = mtoeChart(c).columns[0].children[0];
  return [n.badge, n.meta];
});
await check('several units at the top, one whose parent is gone, and hidden sub-units', [null, ['One', 'Two', 'Lost'], [0, 1, true]], () => {
  const [c] = company('ch3', { mtoe: [u('1', 'One'), u('2', 'Two'), u('3', 'Lost', 'gone'), u('4', 'Sub', '1')] });
  const { hq, columns } = mtoeChart(c, { collapsed: new Set(['1']) });
  return [hq, columns.map(n => n.name), [columns[0].children.length, columns[0].inside, columns[0].collapsed]];
});
await check('a unit is found in its stack', ['a', 'b', 'c'], () => findNode(mtoeChart(world.ch1), 'b').ids);
const onChart = (s, id, box) => s._onDropActor({ target: { closest: (sel) => /tab/.test(sel) ? {} : box ? { dataset: box } : null } }, { id });
await check('an installation joins an installation unit, and becomes a location', [['fort'], ['fort'], 3], async () => {
  const fort = add('fort', 'installation');
  const [c, s] = company('ch4', { mtoe: [u('i', 'Fort', '', { type: 'installation' })] });
  fort.system.personnel.installationCrew = 3;
  await onChart(s, 'fort', { boxId: 'i', boxIds: 'i' });
  return [c.system.mtoe[0].units.map(x => x.actorId), c.system.locations.map(l => l.actorId), L.personnelAt(fort).installationCrew];
});
await check('a ship dropped beside the units gets a unit of its own, with the crew of its departments', ['naval', 'Crew 4 / 6', ['Short of crew']], async () => {
  const ship = add('frigate', 'naval_ship', { departments: [{ ...dept, assignedPrimary: 4 }] });
  const [c, s] = company('ch5', {});
  await onChart(s, 'frigate', null);
  const [box] = c.system.mtoe, sum = blockSummary(c, box);
  return [box.type, sum.text, sum.warnings];
});
await check('a ship is refused by a Mech unit, and by a second unit', [0, 1], async () => {
  const c = world.ch5, s = new Sheet({ document: c });
  c.system.mtoe.push(u('m', 'Lance', '', { type: 'mech' }));
  add('other-ship', 'naval_ship');
  await onChart(s, 'other-ship', { boxId: 'm', boxIds: 'm' });
  await onChart(s, 'frigate', null);
  return [c.system.mtoe[1].units.length, c.system.mtoe.filter(b => b.units.length).length];
});
await check('a box that stands for several units asks which one', [0, true], async () => {
  const c = world.ch1, s = new Sheet({ document: c });
  add('grunts', 'infantry');
  await onChart(s, 'grunts', { boxId: 'a', boxIds: 'a b c' });
  return [c.system.mtoe.reduce((n, b) => n + b.units.length, 0), /stands for 3 units/.test(warnings.at(-1))];
});
await check('outside the MTOE tab a small craft becomes a location', ['shuttle'], async () => {
  const [c, s] = company('ch6', {});
  await s._onDropActor({ target: { closest: () => null } }, { id: 'shuttle' });
  return c.system.locations.map(l => l.actorId);
});
await check('a copy has the sub-units, with people from the reserves, but no actors', [4, ['Platoon', 'Squad'], 0, 8], async () => {
  const [c, s] = company('ch7', { personnel: pool({ infantry: 20 }), mtoe: [u('a', 'Platoon', '', { units: [{ actorId: 'grunts' }] }), u('b', 'Squad', 'a', { personnel: people(8) })] });
  await s._onDuplicateBox(ev({ boxId: 'a' }));
  const copy = c.system.mtoe.slice(2);
  return [c.system.mtoe.length, copy.map(b => b.name), copy[0].units.length, copy[1].parentId === copy[0].id ? copy[1].personnel.length : 'wrong parent'];
});
await check('a location lists the units based there, and its troops are theirs', [['Squad'], 5, 5], () => {
  const fort2 = add('fort2', 'installation');
  company('ch8', { mtoe: [u('a', 'Squad', '', { locationId: 'fort2', personnel: people(5) }), u('b', 'Other', '', { personnel: people(2) })] });
  return [L.unitsAt(fort2).map(x => x.box.name), L.personnelAt(fort2).infantry, L.troopsIn(world.ch8, b => L.boxBase(b) === 'fort2').infantry];
});
await check('new units go under the HQ once it has sub-units', ['', '1', '1'], async () => {
  const [c, s] = company('ch9', { mtoe: [u('1', 'HQ')] });
  await s._onAddBlock(ev({ parentId: '1' })); await s._onAddBlock(ev({}));
  return c.system.mtoe.map(b => b.parentId);
});
await check('a unit that stands for a ship isn\'t moved by a transfer', 'Nothing', async () => {
  await transfer(world.ch5, world.frigate, world.ch5, { units: [world.ch5.system.mtoe[0].id] });
  return warnings.at(-1).slice(0, 7);
});

console.log('Every remove button asks first');
const { MechFoundryUnitSheet: UnitSheet } = await import('../module/sheets/unit-sheet.mjs');
await check('ship, company and unit sheets', [], async () => {
  const ship = add('rm-ship', 'naval_ship', { bays: [{ id: 'b', components: [{ id: 'c', type: 'cargo' }] }], weapons: [{ id: 'w', name: 'PPC' }], departments: [{ id: 'd', type: 'medical' }] });
  const [c, s] = company('rm-co', { locations: [{ id: 'l', actorId: 'rm-ship' }], financialLedger: [{ id: 'e' }],
    mtoe: [mtoe([{ actorId: 'atlas' }], { personnel: people(1), loadout: { weapons: [{ id: 'lw', name: 'Rifle' }] } })] });
  const m = add('rm-mech', 'mech', { weapons: [{ id: 'w', name: 'PPC' }] });
  const ss = new ShipSheet({ document: ship }), us = new UnitSheet({ document: m });
  const calls = {
    bay: () => ss._onRemoveBay(ev({ bayId: 'b' })), component: () => ss._onRemoveComponent(ev({ bayId: 'b', componentId: 'c' })),
    shipWeapon: () => ss._onRemoveWeapon(ev({ weaponId: 'w' })), department: () => ss._onRemoveDept(ev({ deptId: 'd' })), weapon: () => us._onRemoveWeapon(ev({ weaponId: 'w' })),
    location: () => s._onLocationRemove(ev({ locId: 'l' })), person: () => s._onRemovePersonnel(ev({ boxId: 'u1', personId: 'p0' })), vehicle: () => s._onBoxUnitRemove(ev({ boxId: 'u1', actorId: 'atlas' })),
    loadout: () => s._onRemoveLoadoutWeapon(ev({ boxId: 'u1', weaponId: 'lw' })), unit: () => s._onRemoveBox(ev({ boxId: 'u1' })), ledger: () => s._onLedgerDelete(ev({ ledgerId: 'e' }))
  };
  const state = () => JSON.stringify([ship.system, c.system, m.system]), wrong = [];
  for (const [name, call] of Object.entries(calls)) {
    const before = state(), asked = DialogV2.asked.length;
    DialogV2.confirms = false; await call();
    if (DialogV2.asked.length !== asked + 1 || state() !== before) wrong.push(`${name}: not asked`);
  }
  DialogV2.confirms = true;
  for (const name of ['component', 'bay', 'shipWeapon', 'department', 'weapon', 'person', 'vehicle', 'loadout', 'unit', 'location', 'ledger']) {
    const before = state(); await calls[name]();
    if (state() === before) wrong.push(`${name}: not removed`);
  }
  return wrong;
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
