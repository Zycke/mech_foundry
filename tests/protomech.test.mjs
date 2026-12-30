/** ProtoMechs: structure, movement, gunnery, damage and criticals. Run: node tests/protomech.test.mjs */
import { MockDocument, checks, dice, templateData, warnings } from './support/foundry-mock.mjs';

const P = await import('../module/helpers/tw-proto.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const M = await import('../module/helpers/tw-movement.mjs');
const F = await import('../module/helpers/tw-facing.mjs');
const R = await import('../module/helpers/tw-repair.mjs');
const { unitDestroyed } = await import('../module/helpers/tw-status.mjs');
const { movementLimit } = await import('../module/helpers/tw-phase.mjs');
const { motiveOf, hexCost } = await import('../module/helpers/tw-terrain.mjs');
const phys = await import('../module/helpers/tw-physical.mjs');
const { ok, eq, done } = checks();

game.combat = { id: 'c', started: true, round: 1, combatants: [], getFlag: () => 2 };
const WEAPONS = [
  { id: 'gun', name: 'ER Medium Laser', location: 'Main Gun', damage: 7, rangeS: 5, rangeM: 10, rangeL: 15 },
  { id: 'arm', name: 'ER Micro Laser', location: 'Right Arm', damage: 2, rangeS: 1, rangeM: 2, rangeL: 4 },
  { id: 'a', name: 'SRM 2', location: 'Torso', damage: 2, clusterSize: 2, rangeS: 3, rangeM: 6, rangeL: 9, ammoType: 'SRM 2', ammo: 5 },
  { id: 'b', name: 'AP Gauss Rifle', location: 'Torso', damage: 3, rangeS: 3, rangeM: 6, rangeL: 9 }
];
/** A 7-ton biped with a main gun: walk 5, jump 4. */
function proto(patch = {}) {
  const sys = templateData('Actor', 'protomech');
  const L = (n) => ({ value: n, max: n });
  const st = P.protoStructure(patch.tonnage ?? 7, { quad: patch.chassis === 'quad' });
  Object.assign(sys, { tonnage: 7, movement: { walk: 5, jump: 4 }, weapons: structuredClone(WEAPONS),
    armor: { head: L(3), torso: L(8), ra: L(3), la: L(3), legs: L(6), mainGun: L(3) }, structure: Object.fromEntries(Object.entries(st).map(([k, n]) => [k, L(n)])) }, patch);
  return new MockDocument({ type: 'protomech', name: 'Roc', system: sys });
}
const hit = (p, damage, ...rolls) => { dice.length = 0; dice.push(...rolls); return T.resolveDamageAgainst(p, 'front', [].concat(damage), [], p.name); };
const TORSO = 7, LEGS = 5, RA = 4, GUN = 2, HEAD = 12, MISS = 3;

console.log('Structure and movement');
eq([P.protoStructure(2, { mainGun: false }), P.protoStructure(9), P.protoStructure(15), P.protoStructure(7, { quad: true })].map(s => Object.values(s)),
  [[1, 2, 1, 1, 2, 0], [2, 9, 2, 2, 5, 1], [4, 15, 4, 4, 8, 2], [2, 7, 0, 0, 8, 1]], 'head, torso, arms, legs, main gun by tonnage');
const mp = (p) => { const e = P.protoEffectiveMP(p); return [e.walk, e.run, e.jump]; };
eq([mp(proto()), mp(proto({ crits: { legs: 1 } })), mp(proto({ crits: { legs: 2, torso: 1 } })), mp(proto({ crits: { legs: 3 } }))], [[5, 8, 4], [4, 6, 4], [2, 3, 3], [0, 0, 4]], 'leg and torso criticals slow it');
eq([mp(proto({ gear: { booster: true } })), mp(proto({ chassis: 'glider', crits: { legs: 2 }, wingHits: 1 }))], [[5, 10, 4], [4, 6, 4]], 'a myomer booster doubles it; a glider loses 1 per wing hit');
eq([movementLimit(proto(), 'ran').limit, movementLimit(proto(), 'jumped').limit, motiveOf(proto()), motiveOf(proto({ chassis: 'glider' }))], [8, 4, 'proto', 'wige'], 'the movement checks know it');
eq(hexCost('proto', { building: true, buildingRec: { buildingClass: 'hardened' } }).mp, 1, 'any building costs 1 MP');

console.log('Firing');
const mods = (p, id) => M.autoAttackMods(p, p.system.weapons.find(w => w.id === id), null).filter(m => ['sensors', 'actuators'].includes(m.key)).map(m => [m.key, m.value]);
eq([mods(proto(), 'gun'), mods(proto({ crits: { head: 1, ra: 1, la: 1 } }), 'gun'), mods(proto({ crits: { ra: 1 } }), 'a')], [[], [['sensors', 1], ['actuators', 2]], []], 'head and arm criticals');
const block = (p, id) => T.weaponBlock(p, T.unitWeapons(p).find(w => w.id === id));
ok(/no arms left/.test(block(proto({ crits: { ra: 2, la: 2 } }), 'gun') ?? ''), 'no main gun without arms');
eq(T.unitWeapons(proto({ crits: { head: 2 } })).map(w => w.rangeL), [10, 2, 6, 6], 'without head sensors nothing reaches long range');
const fired = proto();
fired.flags = { 'mech-foundry': { fired: { key: 'c:1', list: [{ id: 'arm', heat: 0 }] } } };
ok(/same turn/.test(block(fired, 'gun') ?? '') && !block(fired, 'a'), 'the main gun and the arms not in one turn');
ok(P.protoVolleyConflict([WEAPONS[0], WEAPONS[1]]) && !P.protoVolleyConflict([WEAPONS[0], WEAPONS[2]]), '… nor in one volley');
eq(['gun', 'arm', 'a'].map(id => F.weaponArc(proto(), WEAPONS.find(w => w.id === id)).arc), ['mainGun', 'rightArm', 'forward'], 'firing arcs');
eq([F.inArc('mainGun', 110), F.inArc('mainGun', 180), F.inArc('mainGun', 250)], [true, false, true], 'the main gun covers all but the rear');

console.log('Taking damage');
let p = proto(), f = await hit(p, 5, TORSO);
eq([p.system.armor.torso.value, f.groups[0].facingLabel, f.critResults.length, f.applied], [3, 'Torso', 0, true], 'armor first');
p = proto(); f = await hit(p, 20, MISS);
eq([p.system.armor.torso.value, f.groups[0].facingLabel, f.destroyed], [8, 'Near miss', false], 'a 3 or 11 is a near miss');
p = proto({ chassis: 'glider' }); await hit(p, 20, 11);
eq(p.system.wingHits, 1, 'which damages the wings of a glider');
p = proto(); f = await hit(p, 10, LEGS, 6 + 1); // legs: 6 armor, 4 structure
eq([p.system.structure.legs.value, p.system.crits.legs, mp(p)[0], f.destroyed], [0, 3, 0, false], 'legs destroyed: it can no longer walk');
eq([p.system.pilot.hits, f.locChanges.map(c => [c.code, c.destroyed])], [1, [['L', true]]], '… and the pilot is hurt once');
p = proto(); f = await hit(p, 9, RA, 7); // arm: 3 + 2, 4 on to the torso
eq([p.system.structure.ra.value, p.system.armor.torso.value, p.system.weapons.find(w => w.id === 'arm').destroyed, f.groups[0].facingLabel], [0, 4, true, 'Right Arm → Torso'], 'an arm lost with its weapon; the rest goes to the torso');
f = await hit(p, 4, RA);
eq([p.system.armor.torso.value, f.groups[0].facingLabel], [0, 'Torso'], 'later hits there strike the torso');
p = proto(); f = await hit(p, 40, TORSO, 12, 12, 12);
eq([f.destroyed, unitDestroyed(p), p.system.pilot.hits], [true, true, 3], 'torso destroyed: the ProtoMech is, and its pilot takes 3');
p = proto({ chassis: 'quad' }); await hit(p, 1, RA);
eq(p.system.armor.legs.value, 5, 'a quad has no arms: the legs are hit');

console.log('Criticals');
p = proto(); p.system.armor.torso.value = 0;
f = await hit(p, 1, TORSO, 8, 3, 12); // 8: one critical; 1D6 3: second torso weapon; consciousness
eq([p.system.crits.torso, p.system.weapons.map(w => !!w.destroyed), p.system.pilot.hits], [1, [false, false, false, true], 1], 'a torso critical hits a torso weapon and the pilot');
ok(/AP Gauss Rifle destroyed/.test(f.critResults[0].effect), 'and the card says which');
f = await hit(p, 1, TORSO, 10, 1, 12, 12); // two criticals: the second and the third
eq([p.system.crits.torso, f.destroyed, p.system.structure.torso.value], [3, true, 0], 'three torso criticals destroy it');
p = proto(); p.system.armor.head.value = 0;
f = await hit(p, 1, HEAD, 12, 12);
eq([p.system.crits.head, p.system.structure.head.value, p.system.pilot.hits, f.destroyed], [2, 0, 1, false], 'the head lost: sensors gone, the pilot hurt once');
p = proto(); p.system.armor.mainGun.value = 0; p.system.structure.mainGun = { value: 2, max: 2 };
f = await hit(p, 1, GUN, 12);
eq([f.critResults[0].effect, p.system.weapons[0].destroyed], ['No critical hit', undefined], 'the main gun has no critical slots');
eq(dice.length, 0, 'no unexpected rolls');

console.log('Infernos');
const { resolveProtoDamage } = await import('../module/helpers/tw-proto-damage.mjs');
p = proto(); dice.length = 0; dice.push(LEGS, 12);
f = await resolveProtoDamage(p, [], [], { burn: 1 });
eq([p.system.structure.legs.value, p.system.armor.legs.value, f.destroyed], [0, 0, false], 'burn a location away');

console.log('Physical attacks and repair');
const mech = new MockDocument({ type: 'mech', name: 'Orion', system: { ...templateData('Actor', 'mech'), tonnage: 75 } });
ok(/cannot be charged/.test(phys.physicalBlock(mech, 'charge', { target: proto() }) ?? '') && /same level/.test(phys.physicalBlock(mech, 'punchL', { target: proto() }) ?? '') && !phys.physicalBlock(mech, 'kick', { target: proto() }), "'Mechs can kick it, not punch or charge it");
p = proto(); await hit(p, [9, 40], RA, 7, TORSO, 12, 12, 12);
eq(R.repairOptions(p).map(o => o.key), ['armor', 'structure', 'crits', 'weapons'], 'what can be repaired');
await p.update(R.repairUpdate(p, ['armor', 'structure', 'crits', 'weapons']));
eq([R.repairOptions(p), mp(p)], [[], [5, 8, 4]], 'and it is whole again');

console.log('Its pilot');
p = proto(); p.system.pilot.hits = 6;
ok(unitDestroyed(p), 'a killed sheet-only pilot takes it out');
p = proto(); p.system.pilot.unconscious = true;
ok(M.isImmobile(p), 'an unconscious one leaves it an immobile target');
console.log('Frenzy and armor-piercing rounds');
eq([5, 7, 12].map(tonnage => phys.physicalDamage(proto({ tonnage }), 'frenzy')), [1, 2, 3], 'a frenzy’s damage by tonnage');
eq([phys.physicalDamage(proto({ gear: { melee: 'weapon' } }), 'frenzy'), phys.physicalDamage(proto({ gear: { melee: 'quad' } }), 'frenzy')], [4, 6], 'more with a melee weapon');
ok(phys.physicalBlock(proto(), 'frenzy') === null && phys.physicalBlock(proto(), 'punchL') && phys.physicalBlock(new MockDocument({ type: 'mech', name: 'M', system: { ...templateData('Actor', 'mech') } }), 'frenzy'), 'only ProtoMechs have one, and nothing else');
eq(phys.physicalMods(proto(), null, { type: 'frenzy', piloting: 5, auto: [], terrain: {}, other: 0 }).mods.reduce((t, m) => t + m.value, 0), 4, 'it needs a 4');
{
  const q = proto(); dice.length = 0; dice.push(TORSO, 12, 6, 12); await T.resolveDamageAgainst(q, 'front', [2], [], q.name, { specialCrit: { mod: -3, label: 'Armor-piercing' } });
  eq([q.system.armor.torso.value, q.system.crits.torso, dice.length], [6, 1, 0], 'armor-piercing: a hit the armor stopped still rolls, at a penalty');
}
eq(warnings, [], 'no warnings');
done('ProtoMech');
