/** Characters who lead a squad or a platoon: the last to fall, and hit in person (tw-leader.mjs). Run: node tests/leader.test.mjs */
import { checks, dice, templateData } from './support/foundry-mock.mjs';
import { unit } from './support/hex-map.mjs';

globalThis.Combat ??= class {}; globalThis.Combatant ??= class {};
const { ok, eq, done } = checks(), { MechFoundryActor } = await import('../module/documents/actor.mjs'), { MechFoundryItem } = await import('../module/documents/item.mjs');
const Le = await import('../module/helpers/tw-leader.mjs'), I = await import('../module/helpers/tw-infantry.mjs'), C = await import('../module/helpers/tw-combat.mjs'), K = await import('../module/helpers/tw-skills.mjs'), M = await import('../module/helpers/tw-movement.mjs'), S = await import('../module/helpers/ground-sheets.mjs'), P = await import('../module/helpers/ground-simple.mjs'), D = await import('../module/helpers/dice.mjs'), Gr = await import('../module/helpers/tw-ground.mjs'), T = await import('../module/helpers/tw-taser.mjs'), { initiativeActor } = await import('../module/documents/combat.mjs');
const set = foundry.utils.setProperty, world = []; game.actors.get = (id) => world.find(a => a.id === id) ?? null; globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null;
/** Whose updates run _preUpdate and derive again, as in Foundry. */
class Person extends MechFoundryActor {
  async update(data) { const changed = {}; for (const [k, v] of Object.entries(data)) set(changed, k, v); const before = { ...changed.system }; await this._preUpdate(changed, {}, game.user); await super.update({ ...data, ...Object.fromEntries(Object.entries(changed.system ?? {}).filter(([k]) => !(k in before)).map(([k, v]) => [`system.${k}`, v])) }); this.derive(); return this; }
  derive() { this.prepareBaseData(); this.prepareDerivedData(); }
}
let n = 0;
/** (What a character rolls for themselves comes from Foundry's dice: here always the same.) */
const own = D.seeded(77), Queued = globalThis.Roll; globalThis.Roll = class extends Queued { async evaluate() { const m = /^(\d*)d(\d+)/.exec(this.formula); dice.length = 0; dice.push(Array.from({ length: Number(m?.[1]) || 1 }, () => 1 + Math.floor(own.next() * Number(m?.[2] ?? 6)))); return super.evaluate(); } };
function hero(skills = {}) {
  const a = new Person({ type: 'character', name: `Kai ${++n}`, id: `kai${n}`, uuid: `Actor.kai${n}`, system: templateData('Actor', 'character') }); a.items = new Map(); for (const f of ['filter', 'find', 'some']) a.items[f] = (fn) => [...a.items.values()][f](fn); a.items[Symbol.iterator] = () => a.items.values();
  for (const [name, xp] of Object.entries(skills)) { const it = new MechFoundryItem({ type: 'skill', name, documentName: 'Item', parent: a, actor: a, system: foundry.utils.mergeObject(templateData('Item', 'skill'), { xp }) }); a.items.set(it.id, it); }
  for (const k of Object.keys(a.system.attributes)) a.system.attributes[k].value = 6; a.derive(); world.push(a); return a;
}
const put = (a) => { a.uuid = `Actor.${a.id}`; a.getActiveTokens = () => []; a.prototypeToken = { disposition: 1 }; world.push(a); return a; };
const squad = (kai, damage = [0, 0, 0, 0]) => put(unit('battle_armor', { squadSize: 4, armorValue: 5, troopers: damage.map(x => ({ damage: x })), crew: { name: '', gunnery: 4, antiMech: 5, actorId: kai?.id ?? '' } }, `Squad ${++n}`));
const platoon = (kai, value = 28) => put(unit('infantry', { troopers: { value, max: 28, wound: 0 }, platoonType: 'foot', crew: { name: '', gunnery: 4, antiMech: 5, actorId: kai?.id ?? '' } }, `Platoon ${++n}`));
const hurt = (k) => k.system.damage.value, suits = (a) => a.system.troopers.map(t => t.damage), seeded = (seed, fn) => D.withDice(D.seeded(seed), fn);

console.log('A platoon');
{
  const kai = hero(), a = platoon(kai); let r = await seeded(1, () => I.resolvePlatoonHit(a, { infantryDamage: 20 })); eq([a.system.troopers.value, hurt(kai), r.killed], [8, 0, 20], 'as long as others are up, they take the hits');
  r = await seeded(2, () => I.resolvePlatoonHit(a, { infantryDamage: 20 })); ok(hurt(kai) > 0 && a.system.troopers.value === 1 && !r.destroyed && r.killed === 7, 'when the last of the others fall the leader is hit in person, and still stands', [hurt(kai), a.system.troopers.value, r.killed]); ok(r.lines.some(l => /^Kai \d+, the last one up, is hit: \d+ damage.*, still standing$/.test(l)), 'the card says so', r.lines);
  const before = hurt(kai), more = []; for (let i = 0; i < 6 && a.system.troopers.value; i++) { r = await seeded(10 + i, () => I.resolvePlatoonHit(a, { dv: 10 })); more.push(hurt(kai)); } ok(more[0] >= before && a.system.troopers.value === 0 && r.destroyed && Le.leaderOut(kai), 'alone they can take a hit or two; then they go down, and the unit with them', [before, more, a.system.troopers.value]);
  const plain = platoon(null, 3); r = await seeded(1, () => I.resolvePlatoonHit(plain, { infantryDamage: 5 })); eq([plain.system.troopers.value, r.destroyed], [0, true], 'without a character nothing is different');
}
console.log('Battle armor');
{
  const kai = hero(), a = squad(kai), dealt = []; let guard = 0;
  while (suits(a).slice(1).some(d => d < 6) && guard++ < 60) { await seeded(guard, () => I.resolveBattleArmorDamage(a, [3], [])); dealt.push(suits(a)[0]); }
  ok(dealt.every(d => d === 0) && hurt(kai) === 0, 'random hits never go to the leader\'s suit while another stands', dealt); eq(suits(a), [0, 6, 6, 6], 'three are down, the leader untouched');
  let r = await seeded(3, () => I.resolveBattleArmorDamage(a, [3], [])); eq([suits(a)[0], hurt(kai)], [3, 0], 'then the suit takes it first'); r = await seeded(3, () => I.resolveBattleArmorDamage(a, [5, 5], [])); ok(suits(a)[0] === 5 && hurt(kai) > 0 && r.remaining === 1 && !r.destroyed && r.killed === 0, 'and when it is holed the person, once for an attack', [suits(a), hurt(kai), r.remaining, r.killed]);
  const two = hero(), b = squad(two); await seeded(4, () => I.resolveBattleArmorDamage(b, [9], [], { areaEffect: true })); eq([suits(b), hurt(two)], [[0, 6, 6, 6], 0], 'a blast takes the others first too');
  const c = squad(hero(), [6, 0, 0, 0]); eq(Le.leaderSuit(c, I.baTroopers(c)), 1, 'the leader wears the first suit that works');
  const d = squad(hero(), [0, 6, 6, 6]), kd = Le.leaderOf(d); await seeded(5, () => T.taserEffect(d, { troopers: [1], rolls: [], notes: [] })); ok(suits(d)[0] === 5 && hurt(kd) > 0, 'a taser that gets through'); 
}
console.log('Everything at once');
{
  const k1 = hero(), a = platoon(k1), k2 = hero(), b = squad(k2); await seeded(6, () => Gr.loseUnit(a)); await seeded(7, () => Gr.loseUnit(b)); eq([a.system.troopers.value, suits(b), hurt(k1) > 0, hurt(k2) > 0], [1, [5, 6, 6, 6], true, true], 'a unit that is lost leaves its leader, hurt');
}
console.log('Without their leader');
{
  const kai = hero({ 'Small Arms': 600, 'Gunnery/Battlesuit': 600 }), a = platoon(kai), b = squad(kai), lent = [K.skillSource(a, 'gunnery').rating, K.skillSource(b, 'gunnery').rating]; ok(lent.every(x => x !== 4) && initiativeActor(a) === kai, 'up, they lend their skill and their initiative', lent);
  kai.system.unconscious = true; eq([K.skillSource(a, 'gunnery').rating, K.skillSource(b, 'gunnery').rating, K.crewConditionMods(a).length, initiativeActor(a) === a], [4, 4, 0, true], 'out cold, the unit uses its own'); eq([M.pilotUnconscious(a), S.awake(a)], [false, true], 'and fights on, on the map and in battles that are worked out');
  const m = put(unit('mech', { pilot: { name: '', gunnery: 4, piloting: 5, hits: 0, actorId: kai.id, unconscious: false } }, 'Mech')); eq(M.pilotUnconscious(m), true, 'a \'Mech does not');
  ok(!Le.isLed(a), 'nobody stands in for somebody who is out'); await I.applyPlatoonDamage(a, 40); eq(a.system.troopers.value, 0, 'and it falls like any other');
}
console.log('Battles that are worked out');
{
  const kai = hero(), b = squad(kai), x = S.ready({ actor: b, name: b.name, state: null }, b); ok(Le.isLed(x.copy) && !x.copy.system.crew.actorId, 'the copy knows it is led');
  P.wearOff(x.copy, 18); eq(x.copy.system.troopers.map(t => t.damage), [0, 6, 6, 6], 'simple: the leader\'s suit comes last'); await S.writeBack(x); eq([suits(b), hurt(kai)], [[0, 6, 6, 6], 0], 'and it is written so');
  const k2 = hero(), a = platoon(k2), y = S.ready({ actor: a, name: a.name, state: null }, a); y.copy.system.troopers.value = 0; await seeded(8, () => S.writeBack(y)); ok(a.system.troopers.value === 1 && hurt(k2) > 0, 'wiped out: the leader is hit in person, and is left', [a.system.troopers.value, hurt(k2)]);
  const drv = hero(), v = put(unit('ground_vehicle', { structure: { value: 5, max: 5 }, crew: { name: '', gunnery: 4, driving: 5, driverHit: false, commanderHit: false, coPilotHit: false, actorId: drv.id } }, 'Tank')), z = S.ready({ actor: v, name: 'Tank', state: null }, v); z.copy.system.crew.driverHit = true; await S.writeBack(z); const one = hurt(drv); ok(one > 0 && v.system.crew.driverHit, 'a hit on a vehicle\'s crew reaches their character', one);
  const w = S.ready({ actor: v, name: 'Tank', state: null }, v); w.copy.system.conditions.crewKilled = true; await S.writeBack(w); ok(hurt(drv) > one, 'and so does the one that kills it', hurt(drv));
}
done('leader');
