/** A company's fighters as a squadron in the quick air battle: what happens to them is on their sheets. Run: node tests/air-company.test.mjs */
import { MockDocument, cards, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
Math.random = () => 0; // the first fighter is the first target
const Q = await import('../module/helpers/tw-air-quick.mjs');
const A = await import('../module/helpers/tw-air.mjs');
const W = await import('../module/helpers/tw-wings.mjs');
const { fuelStores } = await import('../module/helpers/locations.mjs');
const L = (v, max = v) => ({ value: v, max });
const world = [];
globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null;
Object.assign(game.actors, { get: (id) => world.find(a => a.id === id), filter: (f) => world.filter(f), find: (f) => world.find(f) });
const jet = (id, armor = 120, o = {}) => { const a = new MockDocument({ id, type: 'aerospace_fighter', name: id, statuses: new Set(), prototypeToken: { disposition: 1 }, system: Object.assign(templateData('Actor', 'aerospace_fighter'), { tonnage: 30, thrust: { safe: 10, max: 15 }, structuralIntegrity: L(6), heatSinks: { count: 10, type: 'single' }, fuel: 400, fuelMax: 400,
  armor: { nose: L(armor / 4, 30), leftWing: L(armor / 4, 30), rightWing: L(armor / 4, 30), aft: L(armor / 4, 30) }, weapons: ['Nose', 'Left Wing'].map(at => ({ id: at, name: 'Laser', location: at, damage: 8, heat: 3, aeroRange: 'short' })), flight: { velocity: 3, altitude: 5 }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...o }) }); world.push(a); return a; };
const battle = (list = [], air = {}) => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: true, round: 1, phaseName: 'Weapon Attack', flags: { 'mech-foundry': { air: { on: true, mode: 'quick', retreat: 'never', ...air } } }, getFlag: () => null, combatants: list.map(a => ({ actor: a, name: a.name })) }); };
const armor = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0), si = (a) => a.system.structuralIntegrity.value, wing = (id) => game.combat.flags['mech-foundry'].air.wings[id], entry = (id) => Q.quickEntries().find(e => e.id === id);
const HIT = 12, MISS = 2;

const v1 = jet('Viper 1'), v2 = jet('Viper 2', 60), v3 = jet('Viper 3', 120, { crew: { gunnery: 2, piloting: 5, hits: 0, actorId: '', unconscious: false } }), dead = jet('Viper 4', 120, { structuralIntegrity: L(0, 6) }), dry = jet('Viper 5', 120, { fuel: 0 }), foe = jet('Bandit', 120);
const co = new MockDocument({ id: 'co', type: 'company', name: 'Kestrels', system: { locations: [], mtoe: [{ id: 'sq', name: 'Viper Squadron', type: 'command' }, { id: 'a', name: 'A Flight', type: 'aerospace', parentId: 'sq', units: [v1, v2].map(a => ({ actorId: a.id })) }, { id: 'b', name: 'B Flight', type: 'aerospace', parentId: 'sq', units: [v3, dead, dry].map(a => ({ actorId: a.id })) }, { id: 'inf', name: 'Guards', type: 'infantry' }] } });
world.push(co);

console.log('Who goes up');
battle();
eq(Q.companySquadrons().map(x => [x.box.name, x.ready.length, x.all.length]), [['Viper Squadron', 3, 5], ['A Flight', 2, 2], ['B Flight', 1, 3]], 'units with fighters, a command with those under it');
const id = await Q.addCompanyWing(co, 'sq', { side: 1 });
ok(/Staying behind: Viper 4 \(destroyed\), Viper 5 \(no fuel\)/.test(warnings.at(-1)), 'those that can\'t fly stay behind');
eq([wing(id).name, entry(id).planes, entry(id).fuel, entry(id).list.map(x => [x.name, x.card.skill, x.card.check])], ['Viper Squadron', 3, 40, [['Viper 1', 6, 7], ['Viper 2', 6, 6], ['Viper 3', 4, 7]]], 'each with the numbers of its own sheet: pilot and armor');
ok(/Skill 4–6 · Thrust 3 · 8×2 short · Check 6–7\+ over 2/.test(Q.cardLines(entry(id).list)), 'told as ranges');
eq(await Q.addCompanyWing(co, 'a'), null, 'nobody goes up twice'); await A.launch(v1); ok(/flying with Viper Squadron/.test(warnings.at(-1)), 'nor alone at the same time');

console.log('A round');
{
  const other = await Q.addWing(foe, { count: 3, side: -1, name: 'Bandits' });
  // Vipers fire first at the Bandits or the other way round; the Bandits' six shots: 9+ (6 and Thrust 3).
  const seq = [];
  const R = globalThis.Roll; globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = seq.length ? seq.shift() : MISS; this.dice = []; return this; } };
  await Q.setJob(entry(other), 'support'); await Q.setJob(entry(id), 'station'); await Q.setJob(entry(other), 'intercept');
  await Q.setJob(entry(id), 'support');
  // Each hits its own once: 8 damage. Viper 1 holds (6 < 7), Viper 2 goes down (6), Viper 3 isn't hit.
  seq.push(HIT, MISS, HIT, MISS, MISS, MISS, 6, 6);
  const r = await Q.resolveQuick(); globalThis.Roll = R;
  eq([si(v1), si(v2), si(v3)], [6, 0, 6], 'the one shot down is lost on its own sheet');
  eq([armor(v1), armor(v2), armor(v3)], [112, 60, 120], 'the one that held together has the damage off its armor, the third nothing');
  eq([entry(id).planes, entry(id).count, entry(id).list.map(x => [x.name, x.worn])], [2, 3, [['Viper 1', 1], ['Viper 3', 0]]], 'and only it is worn');
  ok(r.notes.some(n => /shot down: Viper 2/.test(n)) && r.notes.includes('Damaged: Viper 1 (8).'), 'by name on the card');
  eq([foe.system.structuralIntegrity.value, armor(foe)], [6, 120], 'the other side\'s are only a number');
  await game.combat.update({ [`flags.mech-foundry.air.wings.${other}.uuid`]: '' });
}

console.log('Wearing down');
{
  // 8 armor lost and a check survived: 1 lower, not more, however much armor went.
  const own = entry(id).list[0]; eq([own.card.check, own.worn, own.spent, wing(id).spents[v1.id]], [7, 1, 8, 8], 'its number stays that of the armor it came with, less 1 for the check it survived');
  const was = v1.system.armor; v1.system.armor = Object.fromEntries(Object.entries(was).map(([k]) => [k, L(5, 30)])); wing(id).spents[v1.id] = 100;
  eq(entry(id).list[0].card.check, 7, 'so also after losing most of it'); wing(id).spents[v1.id] = 8;
  eq(entry(id).list[0].card.check, 5, 'damage from elsewhere, flown or fired at, does count'); v1.system.armor = was;
  Math.random = () => 0.7; const at = await import('../module/helpers/tw-air-quick.mjs'); eq([at.firstMark(3), at.firstMark(1), at.firstMark(0)], [2, 0, 0], 'who is shot at first is chance'); Math.random = () => 0;
}

console.log('Fire from the ground, fuel, and home');
{
  const token = { uuid: 'T', actor: new MockDocument({ type: 'aerospace_fighter', name: 'Viper Squadron', system: v1.system, flags: { 'mech-foundry': { wing: id, flak: { list: [{ id: 'm', name: 'Atlas', damage: 15 }, { id: 'n', name: 'Bull', damage: 1 }] } } } }), async delete() {} };
  world.push(token); await game.combat.update({ [`flags.mech-foundry.air.wings.${id}.token`]: 'T' });
  dice.push(3); await W.flakChecks(game.combat); // 15 damage: +1, 6 needed
  eq([dice.length, armor(v1), armor(v3), entry(id).list.map(x => x.worn)], [0, 97, 119, [2, 0]], 'damage comes off the armor of those hit, to the point');
  ok(/15 damage to Viper 1: Destroy Check 6\+, rolled 4/.test(cards.at(-1).context.notes.join()), 'by name');
  v3.system.fuel = 10; await A.airEndPhase(game.combat);
  eq([v1.system.fuel, v3.system.fuel, wing(id).home, /heading home: Viper Squadron/.test(messages.at(-1).content)], [390, 0, true, true], 'each burns its own fuel; they go home with the first that runs dry');
  eq([Q.grounded(v1), Q.grounded(v2), Q.grounded(v3)], ['', 'destroyed', 'no fuel'], 'to be repaired and refueled like any other');
  ok(!!fuelStores(v1), '');
}

console.log('Losing heart');
{
  const six = [1, 2, 3, 4, 5, 6].map(i => jet(`Heron ${i}`)), flock = new MockDocument({ id: 'fl', type: 'company', name: 'Herons', system: { locations: [], mtoe: [{ id: 'h', name: 'Heron Squadron', type: 'aerospace', units: six.map(a => ({ actorId: a.id })) }] } }); world.push(flock);
  battle([], { retreat: 'auto' }); const h = await Q.addCompanyWing(flock, 'h'), b = await Q.addWing(foe, { count: 6, side: -1, name: 'Bandits' });
  const all = () => Q.quickEntries(), stay = () => Q.stayNumber(entry(h), all());
  eq(stay(), null, 'whole, it stays');
  six[0].system.structuralIntegrity.value = 0; eq(stay(), null, 'one of six gone too');
  six[1].system.structuralIntegrity.value = 0; eq(stay(), 6, 'a third gone: 6+ to stay');
  six[2].system.structuralIntegrity.value = 0; eq(stay(), 9, 'half, against twice its number: 3 and 5 and 1');
  await game.combat.update({ [`flags.mech-foundry.air.wings.${b}.count`]: 2 }); eq(stay(), 8, 'and not against fewer'); for (const a of six) a.system.crew.gunnery = 2; eq(stay(), 6, 'veterans hold on longer'); for (const a of six) a.system.crew.gunnery = 4;
  wing(h).tested = 3; eq(stay(), null, 'it rolls once for the same losses');
  wing(h).tested = 0; const e = all(); dice.length = 0; dice.push(2); const told = await Q.morale(e);
  const me = e.find(x => x.id === h); eq([told, me.planes, me.gone.length], [['Heron Squadron: withdrawing with 3 of 6 gone (rolled 2, 8+ to stay).'], 0, 3], 'failing, all that is left of it leaves');
  { const pair = [['a', 1, 2], ['b', -1, 1]].map(([id, side, planes]) => ({ id, name: id, side, wing: true, count: 6, planes, tested: 0, list: Array.from({ length: planes }, () => ({ actor: foe })) })); dice.push(2); eq([await Q.morale(pair), pair[0].planes], [['b: withdrawing with 5 of 6 gone (rolled 2, 12+ to stay).'], 2], 'the worst hit first: then the other has won and stays'); }
  // Through a whole round: those who withdraw are neither lost nor marked.
  await game.combat.update({ [`flags.mech-foundry.air.wings.${b}.count`]: 1 }); for (const x of [h, b]) await Q.setJob(entry(x), 'intercept');
  const R = globalThis.Roll; globalThis.Roll = class { async evaluate() { this.total = 2; this.dice = []; return this; } };
  const r = await Q.resolveQuick(); globalThis.Roll = R;
  eq([wing(h).lost, wing(h).away.length, six.map(a => a.system.structuralIntegrity.value), /Heron Squadron: withdrawing/.test(r.notes.join())], [3, 3, [0, 0, 0, 6, 6, 6], true], 'they come home as they are');
  eq([Q.retreatOf(), Q.retreatOf({ flags: {} })], ['auto', 'ask'], 'only when the GM leaves it to the dice');
}

console.log('The GM decides');
{
  const six = [1, 2, 3, 4, 5, 6].map(i => jet(`Ibis ${i}`)), flock = new MockDocument({ id: 'ib', type: 'company', name: 'Ibises', system: { locations: [], mtoe: [{ id: 'h', name: 'Ibis Squadron', type: 'aerospace', units: six.map(a => ({ actorId: a.id })) }] } }); world.push(flock);
  battle([], { retreat: 'ask' }); const h = await Q.addCompanyWing(flock, 'h'), b = await Q.addWing(foe, { count: 6, side: -1, name: 'Bandits' });
  for (const a of six.slice(0, 3)) a.system.structuralIntegrity.value = 0;
  const R = globalThis.Roll, low = () => { globalThis.Roll = class { async evaluate() { this.total = 2; this.dice = []; return this; } }; };
  low(); const r = await Q.resolveQuick({ rounds: 30 }); globalThis.Roll = R;
  eq([entry(h).planes, r.rounds, /Ibis Squadron: should withdraw/.test(r.notes.join()), /The fight stops here/.test(r.notes.join())], [3, 1, true, true], 'a failed roll is advice; a fight to the end stops for it');
  eq(entry(h).advice, '3 of 6 gone (rolled 2, 9+ to stay)', 'and the board keeps it');
  low(); await Q.resolveQuick(); globalThis.Roll = R; eq([entry(h).planes, entry(h).advice], [3, ''], 'told to fight on, it does: it asks again after new losses');
  six[3].system.structuralIntegrity.value = 3; six[3].system.crits.engine = 2;
  eq(await Q.withdraw(entry(h), { only: true }), 1, 'the crippled sent home'); eq([entry(h).list.map(x => x.name), wing(h).away], [['Ibis 5', 'Ibis 6'], ['Ibis 4']], 'the others stay');
  game.user.isGM = false; eq(await Q.withdraw(entry(h)), null, 'not by a player'); game.user.isGM = true;
  await Q.withdraw(entry(h)); eq([entry(h).planes, wing(h).lost, wing(h).away.length, six[4].system.structuralIntegrity.value], [0, 3, 3, 6], 'and then all of it'); ok(!!wing(b), '');
}

console.log('To the end');
{
  battle(); v3.system.fuel = 400; v1.system.armor = { nose: L(100) }; const x = await Q.addCompanyWing(co, 'sq'), y = await Q.addWing(foe, { count: 2, side: -1 });
  const f1 = v1.system.fuel; let k = 0;
  const R = globalThis.Roll; globalThis.Roll = class { async evaluate() { this.total = [7, 9, 10, 4, 11, 6, 8, 3][k++ % 8]; this.dice = []; return this; } };
  const r = await Q.resolveQuick({ rounds: 30 }); globalThis.Roll = R;
  const alive = [v1, v3].filter(a => si(a) > 0);
  eq([alive.length, entry(x).planes], [entry(x).planes, alive.length], `after ${r.rounds} rounds the sheets show who is left (${alive.length} of 2)`);
  eq(v1.system.fuel, f1 - 10 * r.rounds, 'and the fuel of every round'); ok(!!wing(y), '');
}

console.log('One by one, on the map');
{
  const [a, b, c, gone, craft] = [jet('Egret 1'), jet('Egret 2'), jet('Egret 3', 120, { fuel: 0 }), jet('Egret 4'), jet('Egret Lifter')]; craft.type = 'small_craft';
  const egrets = new MockDocument({ id: 'eg', type: 'company', name: 'Egrets', system: { locations: [], mtoe: [{ id: 'hq', name: 'Egret Squadron', type: 'command' }, { id: 'h1', name: 'Egret Flight', type: 'aerospace', parentId: 'hq', units: [a, b, c].map(x => ({ actorId: x.id })) }, { id: 'h2', name: 'Egret Lift', type: 'aerospace', parentId: 'hq', units: [craft, gone].map(x => ({ actorId: x.id })) }] } });
  world.push(egrets);
  const sky = (list = []) => { battle(list, { mode: 'fly' }); game.combat.createEmbeddedDocuments = async (_t, l) => { for (const d of l) game.combat.combatants.push(new MockDocument({ ...d, actor: world.find(x => x.id === d.actorId) })); }; };
  sky([b]); game.combat.combatants[0].update ??= async () => {};
  eq(Q.companySquadrons(game.combat, Q.FLYERS).filter(u => u.company === egrets).map(u => [u.box.name, u.ready.length, u.all.length]), [['Egret Squadron', 4, 5], ['Egret Flight', 2, 3], ['Egret Lift', 2, 2]], 'the company\'s units are offered, small craft too');
  const up = await Q.flyCompany(egrets, 'hq', { side: 1 }), at = up.map(x => A.airState(x));
  eq([up.map(x => x.name).sort(), game.combat.combatants.length], [['Egret 1', 'Egret 2', 'Egret 4', 'Egret Lifter'], 4], 'those that can go are on the map, each in the encounter once');
  ok(/Staying behind: Egret 3 \(no fuel\)/.test(warnings.at(-1)), 'and who stays is said');
  eq([new Set(at.map(s => `${s.q},${s.r}`)).size, at.every(s => s.entering)], [4, true], 'each at a place of its own, still to be set');
  eq([await Q.addCompanyWing(egrets, 'h1'), (await Q.flyCompany(egrets, 'hq')).length], [null, 0], 'nobody goes up twice');

  game.combat.combatants = game.combat.combatants.filter(x => x.actor !== a); eq([Q.grounded(a), Q.grounded(b)], ['', 'already in the battle'], 'one deleted from the combat tracker can go up again');
  eq([(await Q.flyCompany(egrets, 'h1', { side: 1 })).map(x => x.name), game.combat.combatants.length], [['Egret 1'], 4], 'and does');
  for (const x of [a, b, gone, craft]) x.flags = {}; sky();
  const id = await Q.addCompanyWing(egrets, 'h1', { side: -1 }), rec = game.combat.flags['mech-foundry'].air.wings[id];
  Object.assign(rec, { worns: { [a.id]: 2 }, spents: { [a.id]: 30 } });
  a.system.armor.nose.value = 1;
  const over = await Q.flyWing(id);
  eq([over.map(x => x.name), A.airUnits().map(u => u.side), !!W.wingWith(game.combat, a), entry(id)], [['Egret 1', 'Egret 2'], [-1, -1], false, undefined], 'a squadron of the quick battle comes over to its side of the map, and is gone from there');
  eq([A.airState(a).worn, A.airState(a).spent, A.airState(b).worn, a.system.armor.nose.value], [2, 30, 0, 1], 'as worn and damaged as it was');
  const numbers = await Q.addWing(foe, { count: 3 }); eq((await Q.flyWing(numbers)).length, 0, 'one made of numbers has nobody to fly');
  const lost = await Q.addCompanyWing(egrets, 'h2'); game.user.isGM = false; eq([(await Q.flyWing(lost)).length, (await Q.flyCompany(egrets, 'hq')).length], [0, 0], 'only the GM does either'); game.user.isGM = true;
}
done('company squadron');
