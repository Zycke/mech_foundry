/** Losing 'Mech locations and everything in them; single-missile weapons. Run: node tests/mech-destruction.test.mjs */
import { MockDocument, checks, dice, templateData } from './support/foundry-mock.mjs';

const T = await import('../module/helpers/tw-combat.mjs');
const { unitGear } = await import('../module/helpers/tw-gear.mjs');
const { readyAMS } = await import('../module/helpers/tw-weapons.mjs');
const { mechEffectiveMP } = await import('../module/helpers/tw-movement.mjs');
const { pickHits, animateVolley, shotProjectiles } = await import('../module/helpers/tw-animate.mjs');
const { ok, eq, done } = checks();

const slot = (type, name, o = {}) => ({ type, name, hit: false, ...o });
/** A 75-ton 'Mech whose left torso holds an LRM 20 and its ammo, ECM, AMS, heat sinks, a jump jet and XL engine slots. */
function mech({ lt = 16, ltArmor = 0, engine = 0, heat = 0 } = {}) {
  const sys = templateData('Actor', 'mech');
  const L = (v, max = v) => ({ value: v, max });
  Object.assign(sys, {
    tonnage: 75, movement: { walk: 4, jump: 3 }, heat: { value: heat }, heatSinks: { count: 15, type: 'single' },
    armor: { head: L(9), ct: L(30), ctRear: L(10), lt: L(ltArmor, 20), ltRear: L(8), rt: L(20), rtRear: L(8), la: L(20), ra: L(20), ll: L(20), rl: L(20) },
    structure: { head: L(3), ct: L(23), lt: L(lt, 16), rt: L(16), la: L(12), ra: L(12), ll: L(16), rl: L(16) },
    critSlots: { ...T.standardMechSlots() },
    weapons: [
      { id: 'lrm', name: 'LRM 20', location: 'LT', damage: 1, clusterSize: 20, heat: 6, ammoType: 'LRM 20', ammo: 12, shotsPerTon: 6 },
      { id: 'ams', name: 'Anti-Missile System', location: 'LT', damage: 0, ammoType: 'AMS', ammo: 12, shotsPerTon: 12 },
      { id: 'ppc', name: 'PPC', location: 'RA', damage: 10, heat: 10 },
      { id: 'ml', name: 'Medium Laser', location: 'Left Arm', damage: 5, heat: 3 }
    ]
  });
  sys.critSlots.lt = [slot('weapon', 'LRM 20', { weaponId: 'lrm' }), slot('ammo', 'LRM 20 Ammo', { weaponId: 'lrm' }), slot('equipment', 'Guardian ECM Suite'),
    slot('weapon', 'Anti-Missile System', { weaponId: 'ams' }), slot('heatSink', 'Double Heat Sink 1'), slot('heatSink', 'Double Heat Sink 1'), slot('heatSink', 'Double Heat Sink 2'),
    slot('jumpJet', 'Jump Jet'), ...Array.from({ length: engine }, () => slot('engine', 'Engine')), ...Array.from({ length: 4 - engine }, () => slot('empty', ''))];
  sys.critSlots.rt = [slot('ammo', 'LRM 20 Ammo', { weaponId: 'lrm' }), ...Array.from({ length: 11 }, () => slot('empty', ''))];
  return new MockDocument({ type: 'mech', name: 'Orion', system: sys });
}
const hit = (m, damage, ...rolls) => { dice.push(...rolls); return T.resolveDamageAgainst(m, 'front', [].concat(damage), [], m.name); };
const LT = 8; // front hit location roll

console.log('A side torso is destroyed');
const m = mech();
const frag = await hit(m, 16, LT, 2); // location LT; critical roll 2: none
const s = m.system;
eq([s.structure.lt.value, s.structure.la.value, s.armor.la.value], [0, 0, 0], 'the torso is gone and takes the arm with it');
ok(s.critSlots.lt.filter(x => x.type !== 'empty').every(x => x.hit) && s.critSlots.la.filter(x => x.type !== 'empty').every(x => x.hit), 'every slot in both is destroyed');
eq(s.weapons.map(w => !!w.destroyed), [true, true, false, true], 'the weapons there are destroyed, the others are not');
eq(s.weapons[0].ammo, 6, 'half the LRM ammunition (one of two bins) is lost, without exploding');
eq(s.heatSinks.count, 13, 'two heat sinks are lost (one of them fills two slots)');
eq([unitGear(m).ecm.has, unitGear(m).ecm.working], [true, false], 'its ECM no longer works');
eq(readyAMS(m, 'c:1'), null, 'its anti-missile system no longer engages');
eq(mechEffectiveMP(m).jump, 2, 'its jump jet is lost');
ok(frag.explosionLines.some(l => /Lost with the Left Torso: LRM 20, Anti-Missile System/.test(l)), 'the card lists what was lost', frag.explosionLines.join(' | '));
eq([s.systemHits.engine, frag.destroyedByCrit], [0, false], "a standard engine isn't hit");
eq(dice.length, 0, 'no unexpected rolls');

console.log('Afterwards');
m.system.heat.value = 40;
dice.push(3, 3, 3, 3, 3, 3, 3, 3, 3, 3);
await T.resolveMechHeat(m, true);
ok(m.system.structure.ct.value < 23, 'overheating can still set off the bin in the right torso');
const m1 = mech({ lt: 0, heat: 40 });
m1.system.critSlots.rt[0].hit = true; // the only other bin is gone; LT was zeroed by hand, its slots never marked
dice.length = 0; dice.push(3, 3, 3);
await T.resolveMechHeat(m1, true);
eq([m1.system.structure.ct.value, m1.system.pilot.hits < 6], [23, true], "ammunition in a torso already gone can't explode and kill the 'Mech");
eq([unitGear(m1).ecm.working, readyAMS(m1, 'c:1'), mechEffectiveMP(m1).jump], [false, null, 2], 'a location zeroed on the sheet counts as lost too');
dice.length = 0;

console.log('Hits on a destroyed location');
const m2 = mech();
await hit(m2, 16, LT, 2);
await hit(m2, 5, LT);
eq(m2.system.armor.ct.value, 25, 'transfer inward');
const sinks = m2.system.heatSinks.count;
await hit(m2, 5, LT);
eq(m2.system.heatSinks.count, sinks, "and don't count its losses twice");

console.log('Two hits in one attack');
const m3 = mech();
await hit(m3, [16, 5], LT, 2, 10); // LT destroyed, then a hit on the left arm (10)
eq([m3.system.structure.la.value, m3.system.armor.ct.value], [0, 25], 'the second, on the lost arm, goes through to the center torso');

console.log('XL engine');
const m4 = mech({ engine: 3 });
const f4 = await hit(m4, 16, LT, 2);
eq([m4.system.systemHits.engine, f4.destroyedByCrit], [3, true], "three engine slots lost with the torso destroy the 'Mech");
const m5 = mech({ engine: 2 });
const f5 = await hit(m5, 16, LT, 2);
eq([m5.system.systemHits.engine, f5.destroyedByCrit], [2, false], 'two (Clan XL) do not');

console.log('The warrior');
eq(m4.system.pilot.hits, 6, 'reactor failure kills a sheet-only warrior');
eq(m5.system.pilot.hits, 0, 'two engine hits do not');
const m6 = mech();
m6.system.armor.ct.value = 0;
m6.system.structure.ct.value = 5;
const f6 = await hit(m6, 5, 7); // front hit location 7: center torso; a destroyed location rolls no criticals
eq([f6.destroyedByCrit, m6.system.pilot.hits, f6.warriorLines], [true, 0, []], 'a center torso destroyed by ordinary damage leaves the warrior unharmed');
const m7 = mech();
m7.system.systemHits.engine = 3;
await hit(m7, 1, LT, 2);
eq(m7.system.pilot.hits, 0, 'a reactor that had already failed does nothing more');

console.log('Single-missile weapons');
eq([2, 7, 8, 12].map(r => T.clusterHits(1, r)), [1, 1, 1, 1], 'one missile never scores two hits');
eq([T.clusterHits(6, 7), T.clusterHits(20, 7), T.clusterHits(2, 12)], [4, 12, 2], 'the cluster table is unchanged for real launchers');
eq([pickHits(1, 2).size, pickHits(6, 4).size, pickHits(6, 9).size, pickHits(3, 0).size], [1, 4, 6, 0], 'picking projectiles always ends, whatever the counts');
let drawn = 0;
const effect = new Proxy({}, { get: (_t, _k, self) => () => self });
globalThis.Sequence = class { effect() { drawn++; return effect; } async play() {} };
game.modules.set('sequencer', { active: true });
const shot = { hit: true, hitResult: { clusterInfo: { size: 1, missiles: 2 } } };
eq(shotProjectiles({}, shot), { count: 1, hits: 1 }, 'an animation never has more hits than projectiles');
await animateVolley({ center: { x: 0, y: 0 } }, { center: { x: 500, y: 0 }, w: 100, h: 100 }, [{ weapon: { name: 'Thunderbolt 10', animation: 'x' }, shot }]);
eq(drawn, 1, 'and it plays instead of freezing');
done("'Mech destruction");
