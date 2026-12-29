/** Combat unit sheets: weapon edits, repairs, CASE, derived display. Run: node tests/unit-sheets.test.mjs */
import { existsSync, readFileSync } from 'node:fs';
import { MockDocument, checks, dice, templateData } from './support/foundry-mock.mjs';

class SheetBase {
  constructor({ document }) { this.document = document; }
  get actor() { return this.document; }
  get isEditable() { return true; }
  async _prepareContext() { return {}; }
}
foundry.applications.api.HandlebarsApplicationMixin = (B) => class extends B {};
foundry.applications.api.ApplicationV2 = class {};
foundry.applications.sheets = { ActorSheetV2: SheetBase };
foundry.applications.ux = { TextEditor: { implementation: { enrichHTML: async (t) => t } } };
game.user.targets = new Set();
game.combat = { id: 'c', started: true, round: 2, combatants: [] };

const sheets = {};
for (const f of ['mech', 'ground-vehicle', 'aerospace-fighter', 'battle-armor', 'infantry', 'protomech']) Object.assign(sheets, await import(`../module/sheets/${f}-sheet.mjs`));
const T = await import('../module/helpers/tw-combat.mjs');
const R = await import('../module/helpers/tw-repair.mjs');
const { mechEffectiveMP, vehicleEffectiveCruise } = await import('../module/helpers/tw-movement.mjs');
const { ok, eq, done } = checks();

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path.replace('systems/mech-foundry/', ''), ROOT), 'utf8');
const L = (v, max = v) => ({ value: v, max });
const unit = (type, patch = {}) => new MockDocument({ type, name: type, system: Object.assign(templateData('Actor', type), patch) });
const ev = (dataset = {}, rest = {}) => ({ preventDefault() {}, currentTarget: { dataset, ...rest } });
/** Make updates take a server round trip, as they do for a client in Foundry. */
const slow = (doc) => { const update = doc.update.bind(doc); doc.update = async (d) => { await new Promise(r => setTimeout(r, 15)); return update(d); }; return doc; };

console.log('Templates');
for (const [name, cls] of Object.entries(sheets)) {
  const part = cls.PARTS.form;
  ok([part.template, ...part.templates].every(t => existsSync(new URL(t.replace('systems/mech-foundry/', ''), ROOT))), `${name}: its templates exist`);
  ok(![part.template, ...part.templates].some(t => /title="[^"]*\\'/.test(read(t))), `${name}: no backslashes in tooltips`);
}

console.log('Edits in quick succession');
const weapons = () => [{ id: 'w1', name: 'AC/20', damage: 0, ammo: 5, ammoType: 'AC/20' }, { id: 'w2', name: 'Medium Laser', damage: 5 }];
const m = slow(unit('mech', { weapons: weapons() }));
const ms = new sheets.MechFoundryMechSheet({ document: m });
await Promise.all([
  ms._onWeaponFieldChange(ev({ weaponId: 'w1', field: 'damage' }, { value: '20' })),
  ms._onToggleWeaponDestroyed(ev({ weaponId: 'w2' })),
  ms._onAddWeapon(ev())
]);
eq([m.system.weapons.length, m.system.weapons[0].damage, m.system.weapons[1].destroyed], [3, 20, true], 'a field left by clicking a button is saved, and so is the click');
await ms._onWeaponFieldChange(ev({ weaponId: 'w1', field: 'heat' }, { value: '-7' }));
eq(m.system.weapons[0].heat, 0, 'numbers are never negative');
await Promise.all([ms._onCaseToggle(ev({ loc: 'lt' }, { checked: true })), ms._onCaseToggle(ev({ loc: 'rt' }, { checked: true }))]);
eq(m.system.caseLocations, ['lt', 'rt'], 'CASE ticked in two locations');
await ms._onCaseToggle(ev({ loc: 'lt' }, { checked: false }));
eq(m.system.caseLocations, ['rt'], '… and cleared in one');
delete m.system.caseLocations; // stored before the field existed
eq((await ms._prepareContext({})).critSlotLocations.every(l => !l.hasCase), true, "an older 'Mech without the field opens");

console.log('Weapon rows');
const rows = (await new sheets.MechFoundryMechSheet({ document: unit('mech', { weapons: [
  { id: 'a', name: 'LRM 20', damage: 1, clusterSize: 20, rangeMin: 6, rangeS: 7, rangeM: 14, rangeL: 21, ammoType: 'LRM 20', ammo: 0, guidance: 'artemis4' },
  { id: 'b', name: 'Medium Laser', damage: 5, rangeS: 3, rangeM: 6, rangeL: 9 }, { id: 'c', name: 'SRM 6', damage: 2, clusterSize: 6, ammoType: 'SRM 6', ammo: 15, infernoAmmo: 5 }
] }) })._prepareContext({})).weapons;
eq(rows.map(w => w.rangeText), ['(6) 7/14/21', '3/6/9', '—'], 'ranges in one column');
eq(rows.map(w => [w.tracksAmmo, w.outOfAmmo]), [[true, true], [false, false], [true, false]], 'rounds shown for weapons that use them');
eq(rows.map(w => w.notes.map(n => n.text)), [['Artemis IV'], [], ['5 inferno']], 'fire control and special rounds under the name');

console.log("Repairing a 'Mech");
const slot = (type, name, o = {}) => ({ type, name, hit: false, ...o });
const wreck = unit('mech', { tonnage: 75, movement: { walk: 4, jump: 0 }, heatSinks: { count: 12, type: 'double' }, weapons: [
  { id: 'lrm', name: 'LRM 20', location: 'LT', damage: 1, clusterSize: 20, ammoType: 'LRM 20', ammo: 12, shotsPerTon: 6 },
  { id: 'ml', name: 'Medium Laser', location: 'LA', damage: 5 }, { id: 'ppc', name: 'PPC', location: 'RA', damage: 10 }] });
for (const [k, a, s] of [['head', 9, 3], ['ct', 30, 23], ['lt', 5, 16], ['rt', 20, 16], ['la', 20, 12], ['ra', 20, 12], ['ll', 20, 16], ['rl', 20, 16]]) { wreck.system.armor[k] = L(a); wreck.system.structure[k] = L(s); }
for (const k of ['ctRear', 'ltRear', 'rtRear']) wreck.system.armor[k] = L(8);
wreck.system.critSlots = T.standardMechSlots();
wreck.system.critSlots.lt = [slot('engine', 'Engine'), slot('engine', 'Engine'), slot('weapon', 'LRM 20', { weaponId: 'lrm' }), slot('ammo', 'LRM 20 Ammo', { weaponId: 'lrm' }),
  slot('heatSink', 'Double Heat Sink #1'), slot('heatSink', 'Double Heat Sink #1'), slot('heatSink', 'Double Heat Sink #1')];
eq(R.repairOptions(wreck), [], 'nothing to repair on an undamaged unit');
dice.push(8, 2, 2, 2); // left torso; no critical hits
await T.resolveDamageAgainst(wreck, 'front', [21], [], 'wreck');
dice.length = 0;
const before = wreck.system;
eq([before.structure.lt.value, before.weapons[0].destroyed, before.weapons[1].destroyed, before.systemHits.engine, before.heatSinks.count], [0, true, true, 2, 11], 'combat destroys the left torso and the arm with it');
const keys = R.repairOptions(wreck).map(o => o.key);
ok(['lt', 'la', 'systems'].every(k => keys.includes(k)) && !keys.includes('ra'), 'the damaged locations are offered', keys.join());
await wreck.update(R.repairUpdate(wreck, ['lt']));
eq([wreck.system.structure.lt.value, wreck.system.armor.lt.value, wreck.system.weapons[0].destroyed, wreck.system.systemHits.engine, wreck.system.heatSinks.count], [16, 5, false, 0, 12], 'the torso, its launcher, engine slots and heat sink are back');
eq([wreck.system.structure.la.value, wreck.system.weapons[1].destroyed], [0, true], "the arm, which wasn't chosen, is not");
eq(wreck.system.weapons[0].ammo, 6, "ammunition isn't reloaded");
await wreck.update(R.repairUpdate(wreck, ['la']));
eq([R.repairOptions(wreck), mechEffectiveMP(wreck).walk], [[], 4], 'and then the arm: nothing left to repair');

console.log('Repairing a vehicle and a fighter');
const v = unit('ground_vehicle', { movement: { cruise: 6 }, structure: L(2, 5), weapons: [{ id: 'w', name: 'AC/5', malfunction: true }] });
v.system.armor.front = L(0, 20);
Object.assign(v.system.crits, { motiveHits: 2, motiveHalvings: 1, motiveDriving: 3, stabFront: true, stabTurret: true, sensorHits: 1, turretLocked: true, engineHit: true });
Object.assign(v.system.crew, { driverHit: true, commanderHit: true });
Object.assign(v.system.conditions, { immobile: true, turretJammed: true, crewKilled: true, stunned: true, stunFrom: 1, stunnedThrough: 9 });
ok(vehicleEffectiveCruise(v) < 6, 'the vehicle is crippled');
eq(R.repairOptions(v).map(o => o.key), ['armor', 'structure', 'motive', 'crits', 'crew', 'weapons'], 'every kind of damage is offered');
await v.update(R.repairUpdate(v, R.repairOptions(v).map(o => o.key)));
eq([R.repairOptions(v), vehicleEffectiveCruise(v), T.crewStunnedNow(v), v.system.weapons[0].malfunction, v.system.crits.stabTurret], [[], 6, false, false, false], 'all of it is put right');
const f = unit('aerospace_fighter', { structuralIntegrity: L(4, 7), weapons: [] });
Object.assign(f.system.crits, { fcs: 3, landingGear: true });
await f.update(R.repairUpdate(f, ['crits']));
eq([f.system.crits.fcs, f.system.crits.landingGear, f.system.structuralIntegrity.value], [0, false, 4], "a fighter's critical hits, without its Structural Integrity");

console.log('Derived display');
const { aeroHeatEffects } = sheets.MechFoundryAerospaceFighterSheet;
const at = (h) => { const e = aeroHeatEffects(h); return [e.toHit, e.randomMovement.text, e.shutdown.text, e.ammo.text, e.pilotDamage.text]; };
eq([at(0), at(5), at(21), at(30)], [[0, '—', '—', '—', '—'], [0, '5+', '—', '—', '—'], [3, '8+', '6+', '4+', '6+'], [4, '10+', 'Automatic', '8+', '9+']], "the fighter's heat panel follows the Heat Phase's own table");
const fc = await new sheets.MechFoundryAerospaceFighterSheet({ document: unit('aerospace_fighter', { thrust: { safe: 6, max: 99 }, flight: { velocity: 0, altitude: 0, thrustSpent: 8 } }) })._prepareContext({});
eq([fc.flight.max, fc.flight.thrustSpent], [9, 0], 'maximum thrust from Safe Thrust; thrust spent is this turn\'s');
const baCtx = async (patch) => (await new sheets.MechFoundryBattleArmorSheet({ document: unit('battle_armor', patch) })._prepareContext({})).squad;
let sq = await baCtx({ techBase: 'clan' });
eq([sq.size, sq.entered, sq.byTech], [5, '', 5], "battle armor: an unset squad size follows the tech base and isn't written back");
sq = await baCtx({ techBase: 'clan', squadSize: 4 });
eq([sq.size, sq.entered], [4, 4], 'one that was entered stays');
const elev = async (movementType) => (await new sheets.MechFoundryGroundVehicleSheet({ document: unit('ground_vehicle', { movementType }) })._prepareContext({})).showElevation;
eq([await elev('vtol'), await elev('wige'), await elev('tracked')], [true, true, false], 'VTOLs and WiGEs have an elevation');

console.log('Linked crew');
const pilot = new MockDocument({ type: 'character', name: 'Kai', system: {} });
game.actors.filter = () => [pilot];
foundry.applications.api.DialogV2.wait = async () => pilot.id;
for (const [name, type, path] of [['MechFoundryMechSheet', 'mech', 'pilot'], ['MechFoundryGroundVehicleSheet', 'ground_vehicle', 'crew']]) {
  const a = unit(type), s = new sheets[name]({ document: a });
  await s._onCrewLink(ev());
  ok(a.system[path].actorId === pilot.id, `${type}: linked at system.${path}`);
  await s._onCrewUnlink(ev());
  eq(a.system[path].actorId, '', '… and unlinked');
}

done('unit sheet');
