/**
 * The 2026 BattleTech core rulebook's own worked examples, and what else it
 * changed for 'Mechs. Run: node tests/core-rules.test.mjs
 */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const T = await import('../module/helpers/tw-combat.mjs');
const F = await import('../module/helpers/tw-falls.mjs');
const P = await import('../module/helpers/tw-psr.mjs');
const phys = await import('../module/helpers/tw-physical.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
const G = await import('../module/helpers/tw-gear.mjs');
const W = await import('../module/helpers/tw-weapons.mjs');
const E = await import('../module/helpers/tw-ecm.mjs');
const B = await import('../module/helpers/tw-boost.mjs');
const { ok, eq, done } = checks();

const L = (v, max = v) => ({ value: v, max });
const act = (...names) => names.map(name => ({ type: 'actuator', name, hit: true }));
const mech = (sys = {}, name = 'Mech') => new MockDocument({ type: 'mech', name, statuses: new Set(), flags: {}, system: Object.assign(templateData('Actor', 'mech'), {
  tonnage: 50, movement: { walk: 5, jump: 0 }, critSlots: T.standardMechSlots(), pilot: { name: 'Kai', gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false },
  heatSinks: { count: 10, type: 'single' }, heat: { value: 0 },
  armor: { head: L(9), ct: L(30), ctRear: L(10), lt: L(24), ltRear: L(8), rt: L(24), rtRear: L(8), la: L(20), ra: L(20), ll: L(26), rl: L(26) },
  structure: { head: L(3), ct: L(23), lt: L(16), rt: L(16), la: L(12), ra: L(12), ll: L(16), rl: L(16) }, ...sys
}) });
const PHASES = ['Initiative', 'Movement', 'Weapon Attack', 'Physical Attack', 'Heat', 'End'];
const at = (phase) => { game.combat = { started: true, id: 'C', round: 1, phaseName: phase, combatants: [], getFlag: () => PHASES.indexOf(phase) }; };
const moved = (a, hexes, mode) => { a.flags['mech-foundry'] = { ...a.flags['mech-foundry'], moved: { key: 'C:1', hexes, meters: hexes * 30, mode, modeSet: true, log: [] } }; return a; };
const sum = (mods) => mods.reduce((t, m) => t + m.value, 0);
const swing = (type, more = {}) => ({ type, piloting: 5, auto: [], terrain: {}, other: 0, hexes: 0, direction: 'front', ...more });
const hit = (a, groups, rolls, opts = {}) => { dice.length = 0; dice.push(...rolls); return T.resolveDamageAgainst(a, opts.side ?? 'front', groups, [], a.name, opts); };

console.log('Piloting Skill Rolls (the example on p. 110)');
{
  at('Weapon Attack');
  const a = mech({ tonnage: 45 }, 'Hollander');
  const psr = () => F.pendingRolls(a).map(r => sum(r.mods));
  // 40 points and two actuators in the same leg: two rolls, 5 + 1 + 1 + 1.
  a.system.critSlots.ll.slice(1, 3).forEach(s => { s.hit = true; });
  await a.update(P.damagePSRUpdate(a, { structure: a.system.structure, systemHits: {} }, act('Upper Leg Actuator', 'Lower Leg Actuator').map(x => ({ loc: 'll', name: x.name })), 40).updates);
  eq(psr(), [8, 8], '40 damage and two actuators in one leg: two rolls at 8');
  await a.update({ 'flags.mech-foundry.psr': P.psrRolled(a) });
  at('Physical Attack');
  a.system.critSlots.rl[2].hit = true;
  const kick = { key: 'kicked', label: 'Was kicked', mod: 0 };
  await a.update(P.damagePSRUpdate(a, { structure: a.system.structure, systemHits: {} }, [], 10, [kick]).updates);
  await a.update(P.damagePSRUpdate(a, { structure: a.system.structure, systemHits: {} }, [{ loc: 'rl', name: 'Lower Leg Actuator' }], 10, [kick]).updates);
  eq(psr(), [9, 9, 9, 9], 'then two kicks, an actuator in the other leg and 20 damage: four rolls at 9');
  const m = (sys) => P.psrDamageMods(mech(sys).system).map(x => x.value);
  eq([m({ systemHits: { gyro: 1 } }), m({ systemHits: { gyro: 3 }, gyroType: 'Heavy Duty Gyro' }), m({ structure: { ...mech().system.structure, ll: L(0, 16) } }), m({ cockpitType: 'Small Cockpit' })], [[2], [3], [4], [1]], 'gyro +2, heavy-duty +1 a hit, lost leg +4, small cockpit +1');
  eq([P.gyroState({ gyroType: 'Superheavy Gyro', systemHits: { gyro: 2 } }).destroyed, P.gyroState({ gyroType: 'Heavy Duty Gyro', systemHits: { gyro: 3 } }).destroyed], [true, false], 'only a heavy-duty gyro takes four hits');
  eq(P.damagePSRUpdate(mech(), { structure: mech().system.structure, systemHits: {} }, [{ loc: 'll', name: 'Foot Actuator' }], 3).reasons, [], 'a foot hit calls for no roll');
  eq(P.damagePSRUpdate(mech({ gyroType: 'Heavy Duty Gyro' }), { structure: mech().system.structure, systemHits: { gyro: 1 } }, [], 3).reasons, [], 'nor does a heavy-duty gyro');
}

console.log('Falls (p. 116) and the seatbelt check');
{
  at('Movement');
  const a = mech({ tonnage: 75, armor: { ...mech().system.armor, ctRear: L(60) } }, 'Rakshasa');
  dice.length = 0; dice.push(2, 7, 7, 12);
  let f = await F.resolveFall(a, {});
  eq([f.damage, f.frag.groups.map(g => g.damage), f.location, f.warrior.tn], [8, [5, 3], 'Front', 5], 'a 75-ton ’Mech falling in place: 8, as 5 and 3, on the front');
  dice.push(1, ...Array(7).fill(7), 12);
  f = await F.resolveFall(a, { levels: 3 });
  eq([f.damage, f.location, f.warrior.tn], [32, 'Rear', 8], 'and 3 levels down: 32; the warrior +1 a level');
  a.system.systemHits = { gyro: 1 }; a.system.conditions = { prone: true };
  dice.length = 0; dice.push(12);
  const s = await F.standUp(a);
  eq(s.res.tn, 5 - 1 + 2, 'standing up: −1, with the gyro’s +2');
}

console.log('Movement');
{
  at('Movement');
  const tsm = (heat, more = {}) => mech({ movement: { walk: 7, jump: 0 }, heat: { value: heat }, gear: { ...templateData('Actor', 'mech').gear, tsm: true, supercharger: true }, ...more }, 'Kontio');
  const mp = (a) => { const e = mv.mechEffectiveMP(a); return [e.walk, e.run]; };
  const boosted = tsm(9); boosted.flags['mech-foundry'] = { boost: { key: 'C:1', supercharger: true } };
  eq([mp(tsm(0)), mp(tsm(9)), mp(boosted), mp(tsm(10))], [[7, 11], [8, 12], [8, 16], [7, 11]], 'the Kontio of p. 205: TSM, heat and a supercharger');
  eq([0, 1, 2, 3, 4, 5, 9].map(l => G.BOOST_FAILURE[Math.min(l, G.BOOST_FAILURE.length - 1)]), [3, 5, 7, 10, 11, 11, 11], 'the Escalating Failure Table');
  const run = (hits) => mv.movementPSRReasons(moved(mech(hits), 4, 'ran')).map(r => r.key), jump = (hits) => mv.movementPSRReasons(moved(mech(hits), 4, 'jumped')).map(r => r.key);
  const both = { critSlots: { ll: act('Hip'), rl: act('Foot Actuator') }, systemHits: { gyro: 1 } };
  eq([run(both), jump(both)], [['RanGyro', 'Ran_ll'], ['JumpedGyro', 'Jumped_ll', 'Jumped_rl']], 'one roll for the gyro and one for each leg that minds');
  const hd = { gyroType: 'Heavy Duty Gyro', systemHits: { gyro: 3 } };
  eq([run(hd), F.pendingRolls(Object.assign(mech(hd), { flags: { 'mech-foundry': { psr: { reasons: mv.movementPSRReasons(moved(mech(hd), 4, 'jumped')) } } } })).map(r => r.tn)], [[], [7]], 'a heavy-duty gyro only minds a jump: +2 whatever its hits');
}

console.log('Physical attacks');
{
  at('Physical Attack');
  const raks = mech({ tonnage: 75, critSlots: { ...T.standardMechSlots(), la: [{ type: 'actuator', name: 'Shoulder' }, { type: 'actuator', name: 'Upper Arm Actuator' }, { type: 'actuator', name: 'Lower Arm Actuator', hit: true }] } });
  const r = swing('punchL', { terrain: { targetWoods: 'light' } }), { mods, act: eff } = phys.physicalMods(raks, mech(), r);
  eq([sum(mods), phys.physicalDamage(raks, 'punchL', eff)], [8, 4], 'the Rakshasa of p. 83: 8 to hit, 4 damage');
  eq([phys.physicalDamage(mech({ tonnage: 45 }), 'charge', { hexes: 4 }), phys.physicalDamage(mech({ tonnage: 45 }), 'dfa')], [27, 14], 'a 45-ton charge over 5 hexes: 27; from above: 14');
  eq(phys.physicalDamage(mech({ tonnage: 55, heat: { value: 9 }, gear: { ...templateData('Actor', 'mech').gear, tsm: true } }), 'punchL'), 12, 'a 55-ton punch with TSM: 12');
  const tn = (type, more) => sum(phys.physicalMods(mech(), mech(), swing(type, more)).mods) - 5;
  eq([tn('punchR'), tn('kick'), tn('club'), tn('push'), tn('weapon', { weaponKey: 'hatchet', arm: 'ra' }), tn('weapon', { weaponKey: 'sword', arm: 'ra', table: 'punch' })], [-1, -1, -1, -1, -1, 2], 'every plain blow −1; a sword at the upper body −2 + 4');
  const still = mech({ conditions: { shutdown: true } }); still.system.pilot.piloting = 1;
  eq(phys.physicalMods(mech(), still, swing('charge')).mods.find(m => m.label === 'Relative Piloting')?.value, 1, 'charging an immobile ’Mech: it counts as Piloting 4');
  const down = mech({ conditions: { prone: true } }), why = (type, d) => !phys.physicalBlock(mech(), type, { target: down, levelDiff: d, arm: 'ra', weaponKey: 'hatchet' });
  eq([why('kick', 0), why('weapon', 0), why('weapon', 1), why('punchR', 0), why('punchR', 1)], [true, true, true, false, true], 'a ’Mech on the ground');
  eq([1, 0, -1, -2].map(d => !phys.physicalBlock(mech(), 'weapon', { target: mech(), levelDiff: d, arm: 'ra', weaponKey: 'hatchet' })), [true, true, true, false], 'a hatchet reaches a level up and down');
  // A lance the armor stops: 9+ still gets 1 point through, and a critical roll.
  const v = mech(), s = await hit(v, [10], [7, 9, 7], { lance: { need: 9, checks: 1 } });
  eq([v.system.armor.ct.value, v.system.structure.ct.value, dice.length], [20, 22, 0], 'a lance pierces on a 9', s.infantryLines);
}

console.log('Heat');
{
  const h = (sys, mode, n = 0) => T.movementHeat(mech(sys).system, mode, n), ijj = { critSlots: { rt: [{ type: 'jumpJet', name: 'Improved Jump Jet' }] } }, xxl = { engineType: 'XXL Fusion' };
  eq([h({}, 'stationary'), h({}, 'walked'), h({}, 'ran'), h({}, 'jumped', 1), h({}, 'jumped', 6)], [0, 1, 2, 3, 6], 'the usual');
  eq([h(xxl, 'stationary'), h(xxl, 'walked'), h(xxl, 'ran'), h(xxl, 'jumped', 2), h(xxl, 'jumped', 5)], [2, 4, 6, 6, 10], 'an XXL engine');
  eq([h(ijj, 'jumped', 5), h(ijj, 'jumped', 9), h({ ...ijj, ...xxl }, 'jumped', 5)], [3, 5, 5], 'improved jump jets, alone and with one');
}

console.log('Critical hits');
{
  at('Weapon Attack');
  const gun = { id: 'ac', name: 'AC/5', location: 'RT', damage: 5 }, slots = (n) => Array.from({ length: 12 }, (_, i) => i < n ? { type: 'weapon', name: 'AC/5', weaponId: 'ac', hit: false } : { type: 'empty', name: '', hit: false });
  const a = mech({ weapons: [{ ...gun }], armor: { ...mech().system.armor, rt: L(0, 24) } }); a.system.critSlots.rt = slots(4);
  await hit(a, [1], [6, 8, 1, 1]);
  eq([a.system.weapons[0].destroyed ?? false, a.system.weapons[0].acHit], [false, true], 'an autocannon survives its first critical');
  await hit(a, [1], [6, 8, 1, 1, 1, 2]);
  eq([a.system.weapons[0].destroyed, dice.length], [true, 0], 'not its second; a slot already hit is rolled again');
  // The Vulture of p. 95: with one slot left at the start of the phase, further criticals are lost …
  const b = mech({ armor: { ...mech().system.armor, rt: L(0, 24) } }); b.system.critSlots.rt = slots(0); b.system.critSlots.rt[0] = { type: 'engine', name: 'Engine', hit: false };
  await hit(b, [2], [6, 10, 1, 1]);
  await hit(b, [3], [6, 12]);
  eq([b.system.systemHits.engine, dice.length], [1, 0], 'criticals past the last slot are lost in that phase');
  at('Physical Attack');
  await hit(b, [1], [6, 8, 1, 4]);
  eq([b.system.systemHits.gyro, dice.length], [1, 0], 'and go on inward in the next');
  // A "2" on the hit table comes on top of the criticals of the damage.
  const c = mech({ armor: { ...mech().system.armor, ct: L(0, 30) } }), r = await hit(c, [1], [2, 7, 7]);
  eq([r.critChecks.length, dice.length], [0, 0], 'a through-armor hit on bare structure: two rolls');
}

console.log('Warriors');
{
  at('Weapon Attack');
  const a = mech();
  await hit(a, [1, 1, 1], [12, 12, 12]);
  eq([a.system.pilot.hits, a.system.pilot.checkDue, dice.length], [3, true, 0], 'three head hits: no roll yet');
  game.combat.combatants = [{ actor: a }];
  dice.push(6); await F.consciousnessChecks(game.combat);
  eq([a.system.pilot.unconscious, a.system.pilot.checkDue], [true, false], 'one roll as the phase ends, on 7+');
  at('Movement');
  const b = mech(); await hit(b, [1], [12, 3]);
  eq([b.system.pilot.hits, b.system.pilot.unconscious, dice.length], [1, false, 0], 'in the Movement Phase at once');
}

console.log('Weapons');
{
  const lrm = { name: 'LRM 10', clusterSize: 10, damage: 1 }, tagged = { tagged: true }, sg = (o) => sum(W.munitionToHit(lrm, 'semiguided', { terrain: 3, cover: true, ...o }));
  eq([sg(tagged), sg({}), sg({ ...tagged, indirect: true })], [-3, 0, 0], 'semi-guided at a TAG-designated target: terrain −2 and no cover');
  const cl = (o) => sum(W.guidanceMods(lrm, null, null, 'semiguided', o));
  eq([cl({}), cl(tagged), cl({ ...tagged, indirect: true })], [-1, 2, 0], 'and on the cluster roll');
  eq([sum(W.munitionToHit({ ...lrm, guidance: 'artemis5' }, '', {})), sum(W.munitionToHit({ ...lrm, guidance: 'artemis5' }, '', { indirect: true }))], [-1, 0], 'Artemis V −1 to hit, not indirectly');
  eq([sum(W.guidanceMods({ name: 'MRM 20', clusterSize: 20 }, null)), sum(W.guidanceMods({ name: 'MRM 20', clusterSize: 20 }, null, null, null, { apollo: true })), mv.weaponOwnToHit({ name: 'MRM 20', toHit: 1 })], [-1, 0, 0], 'MRMs −1 on the cluster roll and nothing to hit');
  eq(T.clusterGroupSize({ name: 'ATM 6', damage: 2, clusterSize: 6, clusterGroup: 'five' }), 6, 'ATMs in groups of 6');
  eq(['AC/2', 'Light AC/5', 'ProtoMech AC/4', 'AC/10', 'AC/20'].map(name => W.apCritMod({ name })), [-3, -2, -2, -1, -1], 'armor-piercing criticals');
  eq([W.jams({ name: 'Ultra AC/5' }, '2', 2), W.jams({ name: 'Rotary AC/5' }, '6', 4)], [false, true], 'Ultras don’t jam, rotaries do');
  eq([T.weaponExplosion({ name: 'Gauss Rifle' }, 7), T.weaponExplosion({ name: 'Medium Laser' }, 1)], [14, 0], 'a Gauss rifle blows up for 2 a slot');
  const ams = mech({ weapons: [{ id: 'x', name: 'Anti-Missile System', ammoType: 'AMS', ammo: 9 }] }), used = (n) => { ams.flags['mech-foundry'] = { amsUsed: { key: 'C:1', ids: Array(n).fill('x') } }; return !!W.readyAMS(ams, 'C:1'); };
  eq([used(0), used(1), used(2)], [true, true, false], 'an anti-missile system takes on two attacks a turn');
}

console.log('Lying down');
{
  at('Weapon Attack');
  const guns = [['l', 'LA'], ['r', 'RA'], ['t', 'CT'], ['g', 'LL']].map(([id, location]) => ({ id, name: 'Medium Laser', location, heat: 3 }));
  const a = mech({ weapons: guns, conditions: { prone: true } }), can = (id, others = []) => !T.proneBlock(a, guns.find(w => w.id === id), others);
  eq([can('l'), can('l', ['l', 'r']), can('l', ['l', 't']), can('t'), can('g')], [true, false, true, true, false], 'one arm props it up; legs don’t fire');
  a.system.structure.ra = L(0, 12);
  eq([can('l'), can('t')], [false, true], 'its only arm can’t do both');
  a.system.structure.la = L(0, 12);
  eq(can('t'), false, 'no arm: nothing fires');
}

console.log('C3 through enemy ECM');
{
  at('Weapon Attack');
  const gear = (o) => ({ ...templateData('Actor', 'mech').gear, c3Network: 'N', ...o });
  const tok = (sys, x, disposition, name) => ({ name, actor: mech(sys, name), center: { x: x * 30, y: 0 }, document: { disposition } });
  const me = tok({ gear: gear({ c3: 'master' }) }, 0, 1, 'Me'), mate = tok({ gear: gear({ c3: 'slave' }) }, 13, 1, 'Mate'), foe = tok({}, 15, -1, 'Foe');
  const jammer = tok({ gear: gear({ ecm: 'guardian', c3Network: '' }) }, 16, -1, 'Jammer'), o = (tokens) => ({ tokens, sources: E.ecmSources(tokens), pxPerHex: 30 });
  eq([E.c3Spotter(me, foe, o([me, mate, foe]))?.jammed, E.c3Spotter(me, foe, o([me, mate, foe, jammer]))?.jammed], ['', 'Jammer'], 'the link holds, jammed');
  const v = { gunnery: 4, autoSum: 0, heat: 0, other: 0, terrain: 0, range: 15, c3Range: 2 }, row = { s: 6, m: 12, l: 18, e: 0, min: 0, fixed: 0, mode: 'ground', stealth: null, byRange: null };
  eq([T.previewTN(v, row).tn, T.previewTN({ ...v, c3Jammed: 'Jammer' }, row).tn], [4, 6], 'long range at short: +0, or +1 a bracket when jammed');
}

console.log('MASC gives out');
{
  at('Movement');
  canvas.scene = null;
  const a = mech({ gear: { ...templateData('Actor', 'mech').gear, masc: true, supercharger: true } });
  dice.length = 0; dice.push(2, 10, 5, 1, 2);
  await B.engageBoost(a, 'masc');
  eq([a.system.critSlots.ll.filter(s => s.hit).length, a.system.critSlots.rl.filter(s => s.hit).length, dice.length], [2, 0, 0], 'two criticals, both on one leg');
  dice.push(2, 7);
  await B.engageBoost(a, 'supercharger');
  eq([a.system.gear.destroyed.supercharger, dice.length], [true, 0], 'a supercharger that fails is gone, damage or not');
}
eq(warnings.length, 0, 'no warnings', warnings.join('|'));
ok(messages.length > 0, 'cards were posted');
done('2026 core rules');
