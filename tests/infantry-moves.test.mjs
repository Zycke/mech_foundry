/** Beast-mounted platoons, swimmers, mounting in time, micro bombs. Run: node tests/infantry-moves.test.mjs */
import { checks, dice, warnings } from './support/foundry-mock.mjs';
import { HEX, L, clear, combat, place, region, unit } from './support/hex-map.mjs';

const { eq, ok, done } = checks();
const T = await import('../module/helpers/tw-terrain.mjs');
const C = await import('../module/helpers/tw-combat.mjs');
const I = await import('../module/helpers/tw-infantry.mjs');
const A = await import('../module/helpers/tw-antimech.mjs');
const B = await import('../module/helpers/tw-battlesuit.mjs');
const W = await import('../module/helpers/tw-water.mjs');
const P = await import('../module/helpers/tw-phase.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
const { parseUnitFile } = await import('../module/helpers/megamek-import.mjs');

const riders = (beast, sys = {}) => unit('infantry', { platoonType: 'beast', beast, movement: I.beastMP(I.BEASTS[beast]), troopers: L(28), ...sys }, beast);
const suits = (sys = {}, name = 'Suits') => unit('battle_armor', { armorValue: 5, squadSize: 4, troopers: [], manipulators: { left: 'battleClaw', right: 'battleClaw' }, ...sys }, name);

console.log('Beast-mounted platoons');
{
  clear();
  const file = (motion) => parseUnitFile(`<UnitType>\nInfantry\n</UnitType>\n<Name>\nRiders\n</Name>\n<motion_type>\n${motion}\n</motion_type>\n<squad_size>\n7\n</squad_size>\n<squadn>\n2\n</squadn>\n<Primary>\nRifle (Bolt-Action)\n</Primary>\n`, 'x.blk');
  const got = async (m) => { const u = await file(m); const s = (Array.isArray(u) ? u[0] : u).system; return [s.platoonType, s.beast, s.movement]; };
  eq(await got('Beast:Coventry Kangaroo'), ['beast', 'kangaroo', { ground: 3, jump: 0, vtol: 0, umu: 0 }], 'imported with their animals and MP');
  eq((await got('Beast:Branth'))[2], { ground: 0, jump: 0, vtol: 6, umu: 0 }, 'branths fly');
  eq((await got('Beast:Hipposaur'))[2], { ground: 1, jump: 0, vtol: 0, umu: 2 }, 'hipposaurs swim, and walk a little');
  eq([await got('Motorized SCUBA'), await got('Microlite')].map(x => [x[0], x[2].umu, x[2].vtol]), [['motorized', 2, 0], ['mechanized', 0, 6]], 'divers and fliers too');
  const horse = riders('horse'), elephant = riders('elephant'), hippo = riders('hipposaur'), foe = unit('mech');
  const size = (t) => mv.autoAttackMods(foe, null, t).find(m => m.key === 'largeTarget')?.value ?? 0;
  eq([size(horse), size(elephant), size(hippo)], [0, -1, -2], 'big animals are easier to hit');
  const no = (a, type) => A.antiMechBlock(a, type, foe, 0);
  eq([no(horse, 'swarm'), no(elephant, 'leg'), /no swarm/.test(no(elephant, 'swarm')), /no leg/.test(no(hippo, 'leg'))], [null, null, true, true], 'and keep their riders from some anti-’Mech attacks');
  const dmg = async (t) => (await I.resolvePlatoonHit(t, { infantryDamage: 8 })).killed;
  eq([await dmg(horse), await dmg(elephant), await dmg(hippo)], [8, 4, 2], 'thick hides divide the damage');
  region(0, 0, 9, 9, { terrain: 'water', depth: 1 }); region(12, 0, 14, 9, { terrain: 'building', height: 1, buildingClass: 'light', cf: 15 });
  const cost = (a, x) => { const c = T.hexCost(T.motiveOf(a), T.hexAt({ x: x * HEX, y: HEX }), T.infantryRide(a)); return c.prohibited ? 'no' : c.mp; };
  eq([cost(horse, 1), cost(elephant, 1), cost(hippo, 1)], ['no', 0, 0], 'elephants wade, hipposaurs swim, horses don’t');
  eq([cost(horse, 13), cost(elephant, 13), cost(hippo, 13)], [0, 1, 2], 'and big ones squeeze into buildings');
}

console.log('In the water');
{
  clear(); region(0, 0, 9, 9, { terrain: 'water', depth: 2 });
  const s = suits({ movement: { ground: 1, jump: 0, vtol: 0, umu: 4 } }), t = place(s, 1, 1), lim = () => { const l = P.movementLimit(s, ''); return [l.limit, l.limitLabel]; };
  eq(lim(), [4, 'UMU'], 'suits with UMU swim with it');
  t.document.x = 12 * HEX;
  eq(lim(), [1, 'Ground'], 'and walk ashore');
  t.document.x = HEX - 5;
  const other = place(suits({ movement: { ground: 1, umu: 4 } }), 3, 1), shore = place(unit('mech'), 12, 1);
  const map = (a, b) => T.mapAttackTerrain(a.actor, b.actor, a.center, b.center, { attackerElevation: T.unitElevation(a.actor, a.document), targetElevation: T.unitElevation(b.actor, b.document) });
  const can = (a, b, w) => !W.waterShot(map(a, b), a.actor, w)?.block;
  const LASER = { name: 'Small Laser', rangeS: 1, rangeM: 2, rangeL: 3 }, MG = { name: 'Machine Gun', rangeS: 1, rangeM: 2, rangeL: 3 };
  eq([can(shore, t, LASER), can(t, other, LASER), can(t, other, MG), can(t, shore, LASER)], [false, true, false, false], 'under water they are out of reach, and fire energy weapons at each other');
  const range = (d, wet) => { const r = I.ciRangeBracket('rifleEnergy', d, wet); return r.inRange ? r.mod : 'no'; };
  eq([[2, 3, 6].map(d => range(d)), [2, 3, 6].map(d => range(d, true))], [[0, 2, 4], [2, 4, 'no']], 'a platoon’s weapons reach half as far there');
  eq(W.waterShot(map(t, other), s, { id: 'platoon', ciType: 'rifleEnergy' }).weapon.wet, true, 'which the attack knows');
}

console.log('Mounting');
{
  clear();
  const s = suits(), omni = unit('mech', { omni: true }, 'Omni'); place(s, 1, 1); place(omni, 1, 1);
  eq(A.mountBlock(s, omni, 0), null, 'suits that haven’t moved can mount');
  s.flags = { 'mech-foundry': { moved: { key: 'C:1', hexes: 1, meters: 30, log: [] } } };
  ok(/takes all of its MP/.test(A.mountBlock(s, omni, 0)), 'not after moving');
  s.flags = { 'mech-foundry': { dismounted: { key: 'C:1' } } };
  ok(/came off its carrier/.test(A.mountBlock(s, omni, 0)), 'nor back on in the turn they got off');
  s.flags = {}; s.system.attached = { uuid: omni.uuid, mode: 'ride', key: 'C:1' };
  eq([await A.dismountCarrier(s), /mounted this turn/.test(warnings.at(-1))], [null, true], 'nor off again in the turn they got on');
  combat('Movement', { round: 2 });
  eq([await A.dismountCarrier(s), I.attachment(s)], [true, null], 'the turn after, they can');
}

console.log('Micro bombs');
{
  clear('Weapon Attack');
  const rack = () => ({ id: 'b', name: 'Bomb Rack (Micro)', location: 'body', damage: 0, oneShot: true });
  const fly = (elevation) => { const s = suits({ weapons: [rack()], movement: { ground: 1, vtol: 5 } }, 'Sylph'); return [s, place(s, 2, 2, { elevation })]; };
  let [s] = fly(12);
  ok(/exactly one level/.test(B.bombBlock(s)) && /Drop bombs/.test(C.weaponBlock(s, s.system.weapons[0])), 'only from one level up, with their own button');
  clear('Weapon Attack');
  [s] = fly(6);
  const v = unit('ground_vehicle', { movementType: 'tracked' }), far = unit('ground_vehicle', { movementType: 'tracked' }); place(v, 2, 2); place(far, 3, 2);
  const armor = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0), before = armor(v);
  dice.push(4, 7, 7); // Gunnery 4; 8 damage: 5 + 3
  const r = await B.dropMicroBombs(s);
  eq([r, before - armor(v), before - armor(far), dice.length], [{ success: true, damage: 8 }, 8, 0, 0], '2 damage a trooper to the hex below');
  ok(/has dropped/.test(B.bombBlock(s)), 'once');
}
done('infantry moves');
