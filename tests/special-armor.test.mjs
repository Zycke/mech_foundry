/** Special armor in combat (tw-armor.mjs): damage, criticals, heat, stealth, and what players see. Run: node tests/special-armor.test.mjs */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const T = await import('../module/helpers/tw-combat.mjs');
const A = await import('../module/helpers/tw-armor.mjs');
const F = await import('../module/helpers/tw-falls.mjs');
const { resolveAeroHeat } = await import('../module/helpers/tw-aero-flight.mjs');
const { mechEffectiveMP } = await import('../module/helpers/tw-movement.mjs');
const { psrDamageMods } = await import('../module/helpers/tw-psr.mjs');
const { ecmSources, electronicWarfare } = await import('../module/helpers/tw-ecm.mjs');
const { stealthMod } = await import('../module/helpers/tw-infantry.mjs');
const { desiredStatuses } = await import('../module/helpers/tw-status.mjs');
const { repairOptions, repairUpdate } = await import('../module/helpers/tw-repair.mjs');
const { unitOutcome } = await import('../module/helpers/tw-cards.mjs');
const { ok, eq, done } = checks();

const L = (v, max = v) => ({ value: v, max });
const slot = (type, name) => ({ type, name, hit: false });
const unit = (type, sys = {}, o = {}) => new MockDocument({ type, name: o.name ?? type, statuses: new Set(), system: Object.assign(templateData('Actor', type), sys), ...o });
const mech = (armorType, sys = {}) => unit('mech', {
  tonnage: 50, movement: { walk: 5, jump: 0 }, critSlots: T.standardMechSlots(), pilot: { name: 'Kai', gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false },
  armor: { head: L(9), ct: L(20), ctRear: L(5), lt: L(10), ltRear: L(5), rt: L(10), rtRear: L(5), la: L(10), ra: L(10), ll: L(10), rl: L(10) },
  structure: { head: L(3), ct: L(16), lt: L(12), rt: L(12), la: L(8), ra: L(8), ll: L(12), rl: L(12) }, armorType, ...sys
}, { name: 'Target' });
const tank = (armorType, sys = {}) => unit('ground_vehicle', { movementType: 'tracked', armor: { front: L(20), left: L(20), right: L(20), rear: L(20), turret: L(0), rotor: L(0) }, structure: L(5), armorType, ...sys });
const hit = async (a, damage, rolls, kind, opts = {}) => {
  dice.length = 0; dice.push(...rolls);
  const frag = await T.resolveDamageAgainst(a, 'front', [].concat(damage), [], a.name, { kind, ...opts });
  eq(dice.length, 0, `  every die used (${a.system.armorType} ${kind})`);
  return frag;
};
const CT = 7, LEFT = 8, TAC = 2;

console.log('Damage by armor type');
const after = async (type, damage, kind, sys) => { const m = mech(type, sys); const f = await hit(m, damage, [CT], kind); return [m.system.armor.ct.value, f]; };
eq([(await after('standard', 10, 'energy'))[0], (await after('reflective', 10, 'energy'))[0], (await after('reflective', 10, 'ballistic'))[0], (await after('reflective', 8, 'physical'))[0]], [10, 15, 10, 4], 'reflective: energy half, physical double');
eq([(await after('reactive', 10, 'missile'))[0], (await after('reactive', 10, 'energy'))[0], (await after('ballistic', 10, 'missile'))[0], (await after('ballistic', 10, 'energy'))[0]], [15, 10, 15, 10], 'reactive and ballistic-reinforced');
eq([(await after('impact', 9, 'physical'))[0], (await after('impact', 9, 'fall'))[0], (await after('ferroLamellor', 10, 'energy'))[0], (await after('ferroLamellor', 10, 'ap'))[0]], [14, 16, 12, 12], 'impact-resistant (a third less, falls half) and ferro-lamellor');
const h = mech('hardened');
await hit(h, 5, [CT], 'energy');
eq([h.system.armor.ct.value, h.system.armor.ct.half], [18, true], 'hardened: 5 damage takes 2½ points');
await hit(h, 5, [CT], 'ballistic');
eq([h.system.armor.ct.value, h.system.armor.ct.half], [15, false], 'and 5 more the other 2½');
await hit(h, 5, [CT], 'ap');
eq(h.system.armor.ct.value, 10, 'armor-piercing rounds take it like standard armor');
const deep = mech('reflective', { armor: { ...mech('').system.armor, ct: L(2) } });
await hit(deep, 10, [CT, TAC], 'energy');
eq([deep.system.armor.ct.value, deep.system.structure.ct.value], [0, 10], '2 reflective points stop 4 of 10: 6 go inside');
const spill = mech('hardened', { armor: { ...mech('').system.armor, la: L(1) }, structure: { ...mech('').system.structure, la: L(2, 8) } });
await hit(spill, 14, [10], 'energy'); // the arm: 2 stopped, 2 structure, 10 on to the torso
eq([spill.system.structure.la.value, spill.system.armor.lt.value], [0, 5], 'damage going on to the next location meets its armor too');

eq((await after('standard', 14, 'physical'))[1].critChecks.length, 0, "a hit of more than 10 doesn't pierce ordinary armor");

console.log('What falls count');
const psr = async (type, kind) => (await hit(mech(type), Array(5).fill(5), [CT, CT, CT, 5, 5], kind)).psrReasons.length;
eq([await psr('standard', 'missile'), await psr('reactive', 'missile')], [1, 0], '25 missile damage forces a Piloting roll, but not once reactive armor halves it');

console.log('Critical hits');
let f = await hit(mech('standard'), 5, [TAC, 7], 'energy');
eq(f.critChecks.length, 0, 'a 7 on the critical roll: nothing');
f = await hit(mech('hardened'), 5, [TAC, 9], 'energy');
eq([f.critChecks[0]?.slots.length, /hardened armor -2/.test(f.critChecks[0]?.text)], [0, true], 'hardened: a 9 becomes a 7');
f = await hit(mech('ablative'), 5, [TAC], 'energy');
ok(!f.critChecks.length && f.groups[0].notes.some(n => /No through-armor critical: ablative/.test(n)), 'ablative: none at all');
const ap = { specialCrit: { mod: -3, label: 'Armor-piercing' } };
f = await hit(mech('ballistic'), 5, [CT], 'ap', ap);
ok(!f.critChecks.length && f.groups[0].notes.some(n => /No armor-piercing critical: ballistic/.test(n)), 'ballistic-reinforced armor stops armor-piercing criticals, and says so');
f = await hit(mech('reflective'), 5, [CT, 5], 'ap', ap);
ok(/Armor-piercing -3/.test(f.critChecks[0]?.text), 'reflective armor makes no difference to them', f.critChecks[0]?.text);
f = await hit(mech('commercial'), 6, [CT, 5], 'energy');
ok(/more than BAR 5/.test(f.critChecks[0]?.text), 'commercial armor: more than 5 damage rolls for a critical');
eq((await hit(mech('commercial'), 5, [CT], 'energy')).critChecks.length, 0, '5 does not');
const graze = mech('ferroLamellor');
f = await hit(graze, 1, [TAC], 'energy');
eq([graze.system.armor.ct.value, f.critChecks.length], [20, 0], 'ferro-lamellor stops a 1-point hit outright, its critical roll included');
f = await hit(mech('hardened'), 1, [TAC, 5], 'energy');
eq(f.critChecks.length, 1, 'half a point off hardened armor is still a hit');
f = await hit(mech('hardened'), 4, [LEFT, 9], 'energy', { autoCrit: true });
ok(/hardened armor -2/.test(f.critChecks[0]?.text), 'anti-\'Mech attacks roll at −2 against hardened armor');

console.log('Reactive armor going off');
const reactive = () => { const s = T.standardMechSlots(); s.lt = s.lt.map(() => slot('empty', 'Reactive')); return mech('reactive', { critSlots: s }); };
const boom = reactive();
f = await hit(boom, 13, [LEFT, 5], 'energy'); // through the armor: no armor left to set off
eq(f.critChecks.length, 0, 'armor gone: nothing to set off');
const live = reactive();
f = await hit(live, 1, [LEFT, 8, 2, 4], 'energy', { autoCrit: true }); // one critical, nothing but armor there: 2D6 = 2, then the critical roll of the internal damage
eq([live.system.armor.lt.value, live.system.armor.ltRear.value, live.system.structure.lt.value], [0, 0, 11], 'a 2 blows all the armor there off, with 1 inside');
f = await hit(reactive(), 1, [LEFT, 8, 6, 1, 1], 'energy', { autoCrit: true });
eq([f.critChecks[0].locLabel, /Engine hit 1/.test(f.critChecks[0].slots[0].text)], ['Center Torso', true], 'on any other roll the critical goes on inward');

console.log('Vehicles');
const v = tank('reactive');
f = await hit(v, [5, 5], [CT, CT], 'missile');
eq(v.system.armor.front.value, 14, 'missiles on a reactive tank: 3 points for each 5');
f = await hit(tank('hardened'), 5, [TAC, 7], 'energy');
eq([f.critResults[0].roll, /hardened armor -2/.test(f.critResults[0].note)], [5, true], 'hardened: −2 on the vehicle critical table');
f = await hit(tank('bar', { bar: 5 }), 6, [CT, 5], 'ballistic');
ok(/more than BAR 5/.test(f.critResults[0].note), 'a support vehicle hit for more than its BAR rolls for a critical');
eq((await hit(tank('bar', { bar: 10 }), 9, [CT], 'ballistic')).critResults.length, 0, 'BAR 10 is full armor');
eq((await hit(tank('hardened'), 5, [CT], 'ap', ap)).critResults.length, 0, 'hardened stops armor-piercing criticals');

console.log('Fighters');
const jet = (armorType) => unit('aerospace_fighter', { armor: { nose: { ...L(40), threshold: 4 }, leftWing: L(20), rightWing: L(20), aft: L(20) }, structuralIntegrity: L(8), armorType });
const j = jet('reflective');
f = await hit(j, 8, [6], 'energy');
eq([j.system.armor.nose.value, f.critResults.length], [36, 0], 'the threshold compares the damage done: 4 of 8');
eq((await hit(jet('standard'), 8, [6, 8], 'energy')).critResults.length, 1, 'on standard armor it is exceeded');

console.log('Battle armor');
const squad = (armorType, equipment = {}) => unit('battle_armor', { armorValue: 5, squadSize: 4, troopers: [], armorType, equipment: { ...templateData('Actor', 'battle_armor').equipment, ...equipment } });
const suits = async (type, dmg, kind, eqp, opts) => { const b = squad(type, eqp); await hit(b, dmg, opts?.areaEffect ? [] : [1], kind, opts); return b.system.troopers.map(t => t.damage); };
eq([(await suits('reactive', 4, 'missile'))[0], (await suits('reflective', 4, 'energy'))[0], (await suits('reflective', 4, 'physical'))[0], (await suits('standard', 4, 'missile'))[0]], [2, 2, 4, 4], 'reactive and reflective suits');
eq((await suits('reflective', 12, 'energy'))[0], 6, '12 damage: 10 used up on 5 points, the soldier takes the rest');
eq(await suits('reactive', 4, 'area', {}, { areaEffect: true }), [2, 2, 2, 2], 'area attacks on every reactive suit');
eq([(await suits('fireResistant', 3, 'flame'))[0], (await suits('standard', 6, 'plasma', { fireResistant: true }))[0]], [0, 3], 'fire-resistant suits ignore flamers and halve plasma');

console.log('Hardened armor on the move');
eq([mechEffectiveMP(mech('hardened')).run, mechEffectiveMP(mech('standard')).run, mechEffectiveMP(mech('patchwork', { armorByLoc: { ct: 'hardened' } })).run], [7, 8, 8], 'Run −1, only with it on a leg');
eq([psrDamageMods(mech('hardened').system)[0], psrDamageMods(mech('standard').system).length], [{ label: 'Hardened armor', value: 1 }, 0], '+1 to Piloting rolls');

console.log('Patchwork');
const patch = mech('patchwork', { armorByLoc: { ct: 'reactive', lt: 'hardened' } });
await hit(patch, [10, 4], [CT, LEFT], 'missile');
eq([patch.system.armor.ct.value, patch.system.armor.lt.value + patch.system.armor.rt.value], [15, 18], 'each location by its own type');

console.log('Stealth armor');
const ecm = { ...templateData('Actor', 'mech').gear, ecm: 'guardian' };
const ghost = mech('stealth', { stealthOn: true, gear: ecm });
const gunner = mech('standard');
eq(['Short', 'Medium', 'Long', 'Extreme'].map(b => stealthMod(ghost, b, gunner)), [0, 1, 2, 2], 'to be hit: +0 / +1 / +2');
eq([stealthMod(ghost, 'Long', { type: 'infantry' }), stealthMod(mech('stealth', { gear: ecm }), 'Long', gunner), stealthMod(mech('stealth', { stealthOn: true }), 'Long', gunner)], [0, 0, 0], 'not against infantry, switched off, or without ECM');
eq([desiredStatuses(ghost).mfStealth, desiredStatuses(gunner).mfStealth], [true, false], 'a token icon shows it');
const at = (actor, x, disposition) => ({ actor, center: { x, y: 0 }, document: { disposition } });
eq(ecmSources([at(ghost, 0, 1), at(mech('standard', { gear: ecm }), 9, 1)]).length, 1, 'its ECM makes no bubble');
const ew = electronicWarfare(at(ghost, 0, 1), at(gunner, 90, -1), { tokens: [], pxPerHex: 30 });
eq([ew.artemisECM, ew.probe], ['its own stealth armor', null], 'and it gets no Artemis bonus of its own');
dice.length = 0; messages.length = 0;
await T.resolveMechHeat(ghost, true);
eq(ghost.system.heat.value, 10, '10 heat a turn');
const wing = unit('aerospace_fighter', { armorType: 'vehicularStealth', stealthOn: true });
dice.push(9);
await resolveAeroHeat(wing, true);
eq(wing.system.heat.value, 10, 'a fighter\'s too');

console.log('Heat from enemy weapons');
const cool = (left) => ({ armorType: 'heatDissipating', armor: { ct: L(left, 5) } });
eq([A.shedsHeat('mech', cool(5)), A.shedsHeat('mech', cool(0)), A.shedsHeat('mech', { armorType: 'reflective', armor: { ct: L(5) } })], [true, false, false], 'heat-dissipating armor keeps all of it out, while any is left');

console.log('Falls');
const faller = mech('reflective');
dice.length = 0; dice.push(2, CT, 12);
await F.resolveFall(faller, {});
eq(faller.system.armor.ct.value, 10, 'a 5-point fall does 10 to reflective armor');

console.log('Weapons');
const kinds = { 'Medium Laser': 'energy', 'ER PPC': 'energy', 'LRM 20': 'missile', 'Streak SRM 6': 'missile', 'Ultra AC/5': 'ballistic', 'LB 10-X AC': 'ballistic', 'Gauss Rifle': 'ballistic', 'Machine Gun': 'ballistic', Flamer: 'flame', 'Plasma Rifle': 'plasma' };
eq(Object.keys(kinds).map(name => A.damageKind({ name })), Object.values(kinds), 'their kind of damage, by name');
eq([A.damageKind({ name: 'AC/5' }, 'ap'), A.damageKind({ name: 'Heirloom', damageType: 'missile' })], ['ap', 'missile'], 'armor-piercing rounds, and one set on the sheet');

console.log('What players see');
const shown = unitOutcome([await hit(mech('reactive'), [5, 5], [CT, LEFT], 'missile'), await hit(mech('reactive'), 5, [CT], 'missile')], 'Target');
eq(shown.alerts.filter(a => a.tag === 'ARMOR').map(a => a.text), ['Reactive armor: 15 missile damage takes off 9 armor'], 'the chat card sums it up over the volley');
ok(/Reflective armor: each point stops 2 damage of energy weapons/.test(A.armorLine(mech('reflective'))) && A.armorLine(gunner) === '', 'the attack dialog names the target\'s special armor');
const sheet = A.armorSheet(h);
eq([sheet.list[0].label, sheet.stealth, A.armorSheet(gunner)], ['Hardened', null, null], 'the sheet lists its effects');
eq(A.armorSheet(mech('stealth', { stealthOn: true })).stealth.why, 'no working ECM suite', 'and why stealth isn\'t working');

console.log('Repair');
const worn = mech('hardened');
await hit(worn, 1, [CT], 'energy');
eq(repairOptions(worn).map(o => o.key), ['ct'], 'half a point is damage to repair');
await worn.update(repairUpdate(worn, ['ct']));
eq([worn.system.armor.ct.value, worn.system.armor.ct.half], [20, false], 'and comes back');
eq(warnings.length, 0, 'no warnings');

done('special armor');
