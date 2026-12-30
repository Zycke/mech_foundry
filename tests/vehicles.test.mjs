/** Vehicles: speed limits, when damage immobilizes, sinking, exploding weapons, submarines and ships. Run: node tests/vehicles.test.mjs */
import { checks, dice, warnings } from './support/foundry-mock.mjs';
import { HEX, L, clear, combat, place, region, unit } from './support/hex-map.mjs';

const { eq, ok, done } = checks();
const T = await import('../module/helpers/tw-terrain.mjs');
const C = await import('../module/helpers/tw-combat.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
const P = await import('../module/helpers/tw-phase.mjs');
const Phys = await import('../module/helpers/tw-physical.mjs');
const W = await import('../module/helpers/tw-water.mjs');
const H = await import('../module/helpers/tw-heading.mjs');

const tank = (movementType = 'tracked', system = {}, name = 'Tank') => unit('ground_vehicle', { movementType, movement: { cruise: 4, flank: 6 }, ...system }, name);
const hit = (a, damage, rolls, direction = 'front', opts) => { dice.push(...rolls); return C.resolveDamageAgainst(a, direction, [].concat(damage), [], a.name, opts); };
const used = () => { const left = dice.length; dice.length = 0; return left; };

console.log('No faster than Cruising');
{
  clear();
  const v = tank(), lim = () => { const l = P.movementLimit(v, ''); return [l.walk, l.run, l.limitLabel]; };
  eq(lim(), [4, 6, 'Flanking'], 'sound, it flanks');
  v.system.crits.flightStabilizer = true;
  eq(lim(), [4, 4, 'Cruising'], 'not without its flight stabilizer');
  v.system.crits.flightStabilizer = false;
  Object.assign(v.system.conditions, { stunned: true, stunFrom: 1, stunnedThrough: 2, stunCombat: 'C' });
  eq(lim()[1], 6, 'a crew stunned this turn still moves as it likes');
  combat('Movement', { round: 2 });
  eq(lim()[1], 4, 'the turn after, no faster than Cruising');
  ok(/stunned/.test(Phys.physicalBlock(v, 'charge') ?? ''), 'and it can’t charge');
}

console.log('Immobilized');
{
  clear('Weapon Attack');
  const v = tank('tracked');
  await hit(v, 5, [3, 12]); // front, motive: 12, immobile
  eq([v.system.conditions.immobile, mv.isImmobile(v), used()], [true, false, 0], 'in the Weapon Attack Phase: it can’t move, but isn’t an immobile target yet');
  combat('Physical Attack', { phase: 3 });
  eq(mv.isImmobile(v), true, 'from the next phase it is');
  clear('Movement');
  const m = tank('tracked');
  await hit(m, 5, [3, 12]);
  eq(mv.isImmobile(m), true, 'in the Movement Phase (a mine) at once');
}

console.log('Sinking');
{
  clear('Weapon Attack'); region(0, 0, 3, 3, { terrain: 'water', depth: 1 });
  const h = tank('hover', {}, 'Hover'); place(h, 1, 1);
  const r = await hit(h, 5, [3, 9]); // 9 + 3 for hover: immobile
  eq([h.system.structure.value, r.destroyed], [0, true], 'a hovercraft immobilized over water sinks');
  const dry = tank('hover'); place(dry, 8, 1);
  await hit(dry, 5, [3, 9]);
  eq([dry.system.structure.value, dry.system.conditions.immobile], [30, true], 'on land it just stops');
}

console.log('Weapon Destroyed');
{
  clear('Weapon Attack');
  const guns = () => [{ id: 'l', name: 'Medium Laser', location: 'Front', damage: 5 }, { id: 'g', name: 'Gauss Rifle', location: 'Front', damage: 15, ammo: 8 }];
  const shot = async (die, sys = {}) => { const v = tank('tracked', { weapons: guns(), ...sys }); await hit(v, 0, [2, 11, die]); return v; }; // location 2: critical; 11: Weapon Destroyed
  let v = await shot(2);
  eq([v.system.weapons.map(w => !!w.destroyed), v.system.structure.value], [[true, false], 30], 'on a 1-3 the weakest goes');
  v = await shot(5);
  eq([v.system.weapons.map(w => !!w.destroyed), v.system.structure.value], [[false, true], 10], 'on a 4-6 the strongest; a Gauss rifle explodes for 20');
  v = await shot(5, { hasCASE: true });
  eq([v.system.structure.value, v.system.armor.rear.value, v.system.conditions.stunned], [30, 20, true], 'with CASE into the rear armor, and the crew is stunned');
  eq(used(), 0, 'every die used');
}

console.log('Submarines');
{
  clear(); region(0, 0, 9, 9, { terrain: 'water', depth: 3 });
  const s = tank('submarine', {}, 'Neptune'), t = place(s, 1, 1);
  const depth = () => W.submarineDepth(s)?.depth;
  ok(await W.dive(s, 1) && depth() === 1 && t.document.elevation === -6, 'dives a level, its token 6 m down');
  eq(mv.movedThisTurn(s).mp, 1, 'for 1 MP');
  await W.dive(s, 1); await W.dive(s, 1);
  eq([await W.dive(s, 1), depth()], [false, 3], 'no deeper than the water');
  const way = [{ x: HEX, y: HEX }, { x: HEX, y: 0 }];
  eq(H.pathRefusal(t.document, way)?.key, 'bottom', 'on the bottom it can’t move');
  await W.dive(s, -1);
  eq([depth(), H.pathRefusal(t.document, way)?.key], [2, undefined], 'until it rises');
  region(1, 0, 1, 0, { terrain: 'water', depth: 1 });
  {
    const shallow = T.pathTerrain(s, [{ x: HEX, y: 11 * HEX }, { x: HEX, y: 12 * HEX }], { pxPerHex: HEX });
    ok(/leave the water/.test(shallow.prohibited.join()), 'nor leave the water');
  }
  // What can hit what.
  const map = (a, b) => T.mapAttackTerrain(a.actor, b.actor, a.center, b.center, { attackerElevation: T.unitElevation(a.actor, a.document), targetElevation: T.unitElevation(b.actor, b.document) });
  const ship = place(tank('naval', {}, 'Monitor'), 4, 1), shore = place(tank('tracked', {}, 'Tank'), 12, 1);
  const LASER = { name: 'Medium Laser', rangeS: 3, rangeM: 6, rangeL: 9 }, TORP = { name: 'SRT 6', rangeS: 3, rangeM: 6, rangeL: 9 };
  const can = (a, b, w) => { const r = W.waterShot(map(a, b), a.actor, w); return r?.block ? 'no' : r?.hull ? 'hull' : 'yes'; };
  eq([can(ship, t, TORP), can(ship, t, LASER), can(shore, t, LASER)], ['yes', 'no', 'no'], 'dived, only torpedoes reach it');
  eq([can(t, ship, TORP), can(t, ship, LASER), can(t, shore, TORP)], ['hull', 'hull', 'no'], 'it strikes a ship in the hull, and nothing ashore');
  eq([can(shore, ship, LASER), can(ship, shore, LASER), can(ship, shore, TORP)], ['yes', 'yes', 'no'], 'ships and shore trade shots over the water');
  eq(W.waterShot(map(t, ship), s, LASER).weapon.rangeL, 6, 'a laser under water reaches less far');
}

console.log('Hull breaches');
{
  clear('Weapon Attack'); region(0, 0, 9, 9, { terrain: 'water', depth: 3 });
  const make = (type, elevation = 0) => { const v = tank(type, { hasTurret: true }, type); place(v, 1, 1, { elevation }); return v; };
  let v = make('submarine', -6);
  await hit(v, 5, [7, 5]);
  eq(v.system.structure.value, 30, 'dived, a 5 keeps the hull sound');
  await hit(v, 5, [7, 4]);
  eq(v.system.structure.value, 0, 'a 4 floods it');
  v = make('naval');
  await hit(v, 5, [7, 3]);
  eq(v.system.structure.value, 30, 'a ship hit above the water floods on a 2 only');
  await hit(v, 5, [11]);
  eq(v.system.armor.turret.value, 35, 'never by its turret');
  await hit(v, 5, [11, 4], 'front', { below: true });
  eq([v.system.armor.turret.value, v.system.structure.value], [35, 0], 'from below, the turret isn’t hit and a 4 floods it');
  v = make('naval'); v.system.armor.front = L(5);
  await hit(v, 5, [7]);
  eq(v.system.structure.value, 0, 'with its armor gone it goes down at once');
  eq(used(), 0, 'every die used');
}
done('vehicles');
