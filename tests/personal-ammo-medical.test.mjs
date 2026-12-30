/** Reloading personal weapons, and healing patients the medic doesn't own. Run: node tests/personal-ammo-medical.test.mjs */
import { MockDocument, checks, templateData } from './support/foundry-mock.mjs';

const { MechFoundryActor } = await import('../module/documents/actor.mjs');
const relay = await import('../module/helpers/gm-relay.mjs');
const { ok, eq, done } = checks();

/** A character with items that can be created and deleted. */
function character(items = []) {
  const a = new MechFoundryActor({ type: 'character', name: 'Kai', system: templateData('Actor', 'character') });
  const add = (d) => {
    const it = new MockDocument({ ...d, documentName: 'Item', parent: a });
    it.delete = async () => { a.items.delete(it.id); };
    it.toObject = () => JSON.parse(JSON.stringify({ name: it.name, type: it.type, system: it.system }));
    a.items.set(it.id, it);
    return it;
  };
  a.items = new Map();
  a.items.filter = (f) => [...a.items.values()].filter(f);
  a.createEmbeddedDocuments = async (_t, list) => list.map(add);
  items.forEach(add);
  return a;
}
const gun = (id, o = {}) => ({ id, type: 'weapon', name: `Pistol ${id}`, system: { ammoType: 'pistol', ammo: { value: 0, max: 10 }, loadedAmmo: null, ...o } });
const box = (id, n, o = {}) => ({ id, type: 'ammo', name: 'Standard', system: { ammoCategory: 'ballistics', ammoType: 'pistol', quantity: { value: n, max: 10 }, loadedInWeapon: null, ...o } });
const rounds = (a) => a.items.filter(i => i.type === 'ammo').reduce((t, i) => t + i.system.quantity.value, 0);
const fire = async (a, id, n) => {
  const w = a.items.get(id), left = w.system.ammo.value - n;
  await w.update({ 'system.ammo.value': left });
  await a.items.get(w.system.loadedAmmo).update({ 'system.quantity.value': left });
};

console.log('Reloading');
const a = character([gun('A'), box('b1', 10), box('b2', 20)]);
await a.loadAmmoIntoWeapon('A', 'b1');
eq(a.getCompatibleAmmo('A').map(x => x.id), ['b2'], 'the loaded clip is not offered as spare ammunition');
await fire(a, 'A', 7);
eq([await a.reloadWeapon('A', 'b2'), a.items.get('A').system.ammo.value, a.items.get('b1').system.quantity.value, a.items.get('b2').system.quantity.value], [true, 10, 10, 13], 'a reload tops up from the spare stack');
eq(rounds(a), 23, 'no rounds appear or vanish (30 less the 7 fired)');
await fire(a, 'A', 5);
eq([await a.reloadWeapon('A', 'b1'), a.items.get('A').system.ammo.value, !!a.items.get('b1')], [false, 5, true], "the loaded clip can't reload itself");
await a.reloadWeapon('A');
eq([a.items.get('A').system.ammo.value, rounds(a)], [10, 18], 'without a choice it uses spares of the same kind');
const last = character([gun('A'), box('b1', 10), box('b2', 4)]);
await last.loadAmmoIntoWeapon('A', 'b1');
await fire(last, 'A', 9);
await last.reloadWeapon('A', 'b2');
eq([last.items.get('A').system.ammo.value, !!last.items.get('b2'), !!last.items.get(last.items.get('A').system.loadedAmmo)], [5, false, true], 'a stack used up is removed, and the gun stays loaded');
const swap = character([gun('A'), box('b1', 10), { ...box('ap', 10), name: 'Armor-Piercing' }]);
await swap.loadAmmoIntoWeapon('A', 'b1');
await fire(swap, 'A', 3);
await swap.reloadWeapon('A', 'ap');
eq([swap.items.get('A').system.loadedAmmo, swap.items.get('b1').system.quantity.value, swap.items.get('b1').system.loadedInWeapon], ['ap', 7, null], 'other ammunition is swapped in, the old clip kept');
const two = character([gun('A'), gun('B'), box('b1', 10)]);
await two.loadAmmoIntoWeapon('A', 'b1');
eq([two.getCompatibleAmmo('B').length, await two.loadAmmoIntoWeapon('B', 'b1'), two.items.get('B').system.ammo.value], [0, false, 0], "one clip can't be loaded into two guns");
two.items.delete('A');
eq(two.getCompatibleAmmo('B').length, 1, 'a clip whose gun is gone is free again');

console.log("Healing a patient the medic doesn't own");
const patient = character();
Object.assign(patient, { isOwner: false });
Object.assign(patient.system, { damage: { value: 6, max: 10 }, bleeding: true, wounds: [{ type: 'hemorrhage', severity: 4 }, { type: 'dazed', severity: 2 }] });
const gm = game.user, player = { id: 'p', isGM: false };
// One process plays both clients: what the player emits, the GM handles, and back.
game.socket.emit = (_c, msg) => setTimeout(async () => {
  const was = game.user;
  game.user = 'op' in msg ? gm : player;
  await relay.onMessage(msg);
  game.user = was;
}, 0);
const as = async (user, fn) => { game.user = user; try { return await fn(); } finally { game.user = gm; } };
eq([await as(player, () => relay.writePatient(patient, { 'system.damage.value': 3, 'system.firstAidUsedThisCombat': true })), patient.system.damage.value], [true, 3], 'First Aid goes through the GM');
await as(player, () => patient.reduceWoundSeverity(0, 2));
eq(patient.system.wounds[0].severity, 2, 'surgery reduces a wound');
await as(player, () => patient.healWound(0));
eq([patient.system.wounds.map(w => w.type), patient.system.bleeding], [['dazed'], false], 'and removes it, stopping the bleeding');
const refuse = async (data, name) => { const before = JSON.stringify(patient.system); ok(await as(player, () => relay.writePatient(patient, data)) === false && JSON.stringify(patient.system) === before, `refused: ${name}`); };
await refuse({ 'system.damage.value': 9 }, 'adding damage');
await refuse({ 'system.cbills': 5 }, 'any other field');
await refuse({ 'system.wounds': [{ type: 'concussion', severity: 1 }] }, 'a wound the patient lacks');
await refuse({ 'system.wounds': [{ type: 'dazed', severity: 9 }] }, 'a worse wound');
{
  const { AMMO_SEED } = await import('../module/data/ammo.mjs');
  const loaded = (name, weapon) => {
    const a = character([{ id: 'w', type: 'weapon', name: 'Gun', system: { ap: 4, apFactor: 'B', bd: 4, bdFactor: 'B', range: {}, loadedAmmo: 'r', ...weapon } },
      { ...AMMO_SEED.find(e => e.item.name === name).item, id: 'r' }]);
    const s = a.getWeaponEffectiveStats('w');
    return `${s.ap}${s.apFactor}/${s.bd}${s.bdFactor}`;
  };
  eq(loaded('Flechette Rounds'), '1B/5BS', "the book's example (p. 284): an automatic rifle with flechettes keeps its burst fire");
  eq(loaded('Flechette Rounds', { bdFactor: '' }), '1B/5S', 'a single-shot weapon gains none');
  eq(loaded('Subsonic Rounds', { ap: 1, bd: 0 }), '0B/0B', 'AP and BD stop at 0');
  eq(loaded('GDPC Rounds (Gauss)', { ap: 9, bd: 8, bdFactor: '' }), '1S/5ACD', 'GDPC rounds do what a Class D gas grenade does');
  const { correctAmmo } = await import('../module/helpers/ammo-seeder.mjs');
  const sent = [];
  globalThis.Item = { ...globalThis.Item, updateDocuments: async (u) => sent.push(...u), createDocuments: async () => [] };
  const stored = (notes) => ({ id: 'g', name: 'GDPC Rounds (Gauss)', system: { ammoCategory: 'ballistics', notes } });
  const pack = (...docs) => ({ collection: 'mech-foundry.ammunition', locked: false, configure: async () => {}, folders: [], getDocuments: async () => docs });
  eq([await correctAmmo(pack(stored('penetrating discarding-sabot rounds'))), sent[0]?.system.ammoCategory], [['GDPC Rounds (Gauss)'], 'ordnance'], 'a stored one is corrected');
  eq(await correctAmmo(pack(stored('My own'))), [], 'one the GM rewrote is not');
}
done('personal ammunition and medical');
