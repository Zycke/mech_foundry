/** Squadrons of the quick air battle attack the ground, each fighter by itself; and their heat. Run: node tests/wing-runs.test.mjs */
import { MockDocument, cards, checks, dice, warnings } from './support/foundry-mock.mjs';
import { clear, place, region, scene, unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
const Q = await import('../module/helpers/tw-air-quick.mjs'), W = await import('../module/helpers/tw-wing-runs.mjs'), D = await import('../module/helpers/tw-air-detail.mjs');
Math.random = () => 0;
const L = (v, max = v) => ({ value: v, max }), world = [];
Object.assign(scene, { dimensions: { sceneX: -1500, sceneY: -1500, sceneWidth: 3000, sceneHeight: 3000, sceneRect: { x: -1500, y: -1500, width: 3000, height: 3000 } } });
scene.createEmbeddedDocuments = async () => [];
globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null;
Object.assign(game.actors, { get: (id) => world.find(a => a.id === id), filter: (f) => world.filter(f), find: (f) => world.find(f) });
const gun = (id, damage, heat, o = {}) => ({ id, name: id, location: 'Nose', damage, heat, aeroRange: 'medium', ...o });
const jet = (id, o = {}) => { const a = unit('aerospace_fighter', { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 10, type: 'single' }, bombs: 4, fuel: 400, fuelMax: 400, heat: { value: 0 },
  armor: { nose: L(60), leftWing: L(44), rightWing: L(44), aft: L(36) }, flight: { velocity: 5, altitude: 5 }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [gun('Large Laser', 8, 8), gun('PPC', 8, 10), gun('AC/10', 8, 3, { ammoType: 'AC/10', ammo: 10 })], ...o }, id); a.id = id; a.uuid = `A.${id}`; a.prototypeToken = { disposition: 1 }; world.push(a); return a; };
const battle = (air = {}, round = 1) => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: true, round, phaseName: 'Weapon Attack', combatants: [], flags: { 'mech-foundry': { air: { on: true, mode: 'quick', retreat: 'never', wings: {}, ...air } } }, getFlag: () => null }); };
const wing = (id) => game.combat.flags['mech-foundry'].air.wings[id], entry = (id) => Q.quickEntries().find(e => e.id === id);
const mech = (name, x, y) => { const a = unit('mech', { tonnage: 75, movement: { walk: 4 } }, name), t = place(a, x, y, { disposition: -1 }); return Object.assign(a, { doc: t.document }); };
const lost = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.max - x.value, 0);
const squad = (list, o = {}) => { game.combat.flags['mech-foundry'].air.wings.w = { name: 'Vipers', uuid: list[0].uuid, members: list.map(a => a.uuid), worns: {}, spents: {}, states: {}, side: 1, count: list.length, lost: 0, job: 'support', target: '', through: true, struck: false, fuel: null, head: 0, ...o }; return 'w'; };
const at = (...spots) => async () => { const s = spots.shift(); return s ? { x: s[0] * 100, y: s[1] * 100, ...(s[2] === undefined ? {} : { rotation: s[2] }) } : null; };

console.log('Each fighter has its own attack');
const [a, b, c] = [jet('Viper 1'), jet('Viper 2'), jet('Viper 3')];
{
  clear(); battle(); const id = squad([a, b, c]), one = mech('Atlas', 0, -2), two = mech('Bull', 0, -4), far = mech('Crab', 6, 0);
  eq([W.readyFor(entry(id)).length, W.runWhy(entry(id), 'strafe'), W.runWhy(entry(id), 'bomb')], [3, '', ''], 'three to attack, any way they like');
  const plan = await W.planRuns(entry(id), 'strafe', { placeAt: at([0, 0], null) });
  eq([plan.length, plan[0].names, plan[0].what], [1, 'Viper 1', 'Atlas, Bull'], 'a strip for the first, with those it meets; then the user stops');
  plan.push(...await W.planRuns(entry(id), 'strike', { planned: plan, placeAt: at([6, 0], null) })); plan.push(...await W.planRuns(entry(id), 'bomb', { planned: plan, placeAt: at([0, -2]) }));
  eq(plan.map(r => [r.type, r.keys, r.what]), [['strafe', ['Viper 1'], 'Atlas, Bull'], ['strike', ['Viper 2'], 'Crab'], ['bomb', ['Viper 3'], 'up to 4 bombs']], 'the second strikes, the third bombs');
  eq(W.runWhy(entry(id), 'strike', plan), 'Everybody has an attack planned.', 'and nobody is left');
  eq((await W.planRuns(entry(id), 'strafe', { placeAt: at([0, 0, 0], null) }))[0]?.what ?? warnings.at(-1), 'Nobody is in that strip.', 'a strip turned to the east meets nobody');
  // Skill 6. Strafing 8: both lasers, 18 heat with room for 14: 12.4 in 2 groups of 6. All dice are 12, then locations.
  const cost = game.combat, n = dice.length; dice.push(...Array(400).fill(8));
  const r = await W.wingAttacks(entry(id), plan); dice.length = 0;
  ok(r.notes[0].startsWith('Viper 1 strafing Atlas on 8+') && /Viper 1 strafing Bull on 8\+/.test(r.notes[1]), 'strafing: 2 harder, at everyone in the strip', r.notes.slice(0, 2).join(' | '));
  ok(/^Viper 2 at Crab on 6\+/.test(r.notes[2]) && /^Viper 3 bombs: 0 of 4 on the hex, on 9\+/.test(r.notes[3]), 'a strike, and bombs from altitude 3', r.notes.slice(2, 4).join(' | '));
  ok(lost(one) > 0 && lost(two) > 0 && lost(far) > 0, 'each did its damage');
  eq([a.system.bombs, c.system.bombs, b.system.weapons[2].ammo, a.system.weapons[2].ammo], [4, 0, 9, 10], 'bombs and rounds are gone from the sheets of those who used them');
  eq([wing(id).struck, W.readyFor(entry(id)).length, await W.wingAttacks(entry(id), plan)], [['Viper 1', 'Viper 2', 'Viper 3'], 0, null], 'one attack each a round');
  eq([wing(id).states['Viper 1'].heat, wing(id).states['Viper 2'].heat, wing(id).states['Viper 3']], [4, 4, undefined], 'the heat stays with those who fired: 14 less 10 for the sinks, however many were in the strip');
  ok(!!cost && !n, '');
}

console.log('Several at a time, and fighters made of numbers');
{
  clear(); battle(); const type = jet('Stand-in'); game.combat.flags['mech-foundry'].air.wings.s = { name: 'Bandits', uuid: type.uuid, side: -1, count: 6, lost: 0, job: 'support', target: '', through: true, fuel: null };
  const t = mech('Atlas', 0, -2), plan = await W.planRuns(entry('s'), 'strike', { each: 4, placeAt: at([0, -2], null) });
  eq([plan[0].keys, plan[0].names], [['#0', '#1', '#2', '#3'], '4 of Bandits'], 'four at one unit');
  dice.push(...Array(300).fill(7)); const r = await W.wingAttacks(entry('s'), plan); dice.length = 0;
  ok(/^4 fighters at Atlas/.test(r.notes[0]) && lost(t) > 0, 'told together', r.notes[0]);
  eq([wing('s').struck.length, W.readyFor(entry('s')).length, wing('s').states.map(x => x?.heat ?? 0)], [4, 2, [4, 4, 4, 4, 0, 0]], 'two are left, and still cool');
  dice.push(...Array(60).fill(12)); await W.wingAttacks(entry('s'), await W.planRuns(entry('s'), 'bomb', { planned: [], placeAt: at([0, -2], null) })); dice.length = 0;
  eq([W.bombsOf(entry('s'), entry('s').list[4]), type.system.bombs], [0, 4], 'their bombs are counted for them, not on the sheet they come from');
}

console.log('Heat');
{
  // 21 heat a volley, 10 sinks.
  const card = (o) => { const x = Q.airCard(a, o); return [x.skill, x.groups * x.damage, x.heat]; }; a.system.weapons[2].ammo = 10;
  eq([card(), card({ at: 4 }), card({ at: 14 })], [[6, 16, 14], [6, 11, 10], [8, 0, 0]], 'careful: 4 over its sinks when cool, what the sinks take after that, nothing when it is too hot');
  eq([card({ all: true }), card({ at: 11, all: true })], [[6, 24, 21], [7, 24, 21]], 'everything: the full volley every time, harder to hit with the hotter it is');
  battle(); const x = { actor: a, name: 'Viper 1', state: null }, e = { actor: a };
  eq([await Q.coolDown(x, e, 14), x.state.heat], ['', 4], 'a round later the sinks have taken 10');
  dice.push(3); eq([await Q.coolDown(x, e, 21), x.state], ['shut down', { heat: 15, spare: 0, shut: true }], 'at 15 it needs 4+ to avoid a shutdown');
  eq([Q.airCard(a, { at: 15, shut: true }).groups, await Q.coolDown(x, e, 0), x.state.shut], [0, '', false], 'and can\'t fire until it has cooled off');
  x.state = { heat: 20, spare: 0, shut: false }; dice.push(12, 3); eq(await Q.coolDown(x, e, 10), 'blows up', 'at 20 the ammunition may go up');
  ok(!dice.length, '');
  // Round after round.
  world.length = 0; const own = jet('Hawk 1'), foe = jet('Bandit 1'); own.system.armor.nose = foe.system.armor.nose = L(900);
  const fight = async (fire) => { battle(); game.combat.flags['mech-foundry'].air.wings = { w: { name: 'Hawks', uuid: own.uuid, members: [own.uuid], worns: {}, spents: {}, states: {}, side: 1, count: 1, lost: 0, job: 'intercept', target: '', fuel: null, fire }, f: { name: 'Bandits', uuid: foe.uuid, side: -1, count: 1, lost: 0, job: 'intercept', target: '', fuel: null } }; const heat = []; const R = globalThis.Roll; globalThis.Roll = class { async evaluate() { this.total = 5; this.dice = []; return this; } }; for (let i = 0; i < 3; i++) { game.combat.round = i + 1; await Q.resolveQuick(); heat.push(wing('w').states['Hawk 1'].heat); } globalThis.Roll = R; return heat; };
  eq([await fight(''), await fight('all')], [[4, 4, 4], [11, 22, 12]], 'careful it stays at 4; firing everything it climbs to 22, shuts down, and cools off');
  wing('w').states['Hawk 1'] = { heat: 22, shut: true }; eq(Q.restStates(wing('w'))['Hawk 1'], { heat: 12, shut: false, spare: 10 }, 'a round without a fight cools it');
}

console.log('One by one on the board');
{
  world.length = 0; const type = jet('Type'); battle(); game.combat.flags['mech-foundry'].air.wings.s = { name: 'Types', uuid: type.uuid, side: 1, count: 3, lost: 0, job: 'intercept', target: '', fuel: null, wear: [2], states: [{ heat: 9 }, { armor: { nose: 0, leftWing: 44, rightWing: 44, aft: 36 }, si: 6, ooc: true }, null] };
  const list = D.standIns(entry('s')), whole = list[2].check;
  eq(list.map(m => [m.name, m.pct, m.heat, whole - m.check, m.marks.map(k => k.key).includes('ooc')]), [['#1', 100, 9, 2, false], ['#2', 67, 0, 1, true], ['#3', 100, 0, 0, false]], 'fighters without a sheet: armor, heat, checks survived and marks for each');
}

console.log('Escorts');
{
  world.length = 0; const g = jet('Guard'), h = jet('Hunter'); battle(); game.combat.flags['mech-foundry'].air.wings = { g: { name: 'Guards', uuid: g.uuid, side: 1, count: 2, lost: 0, job: 'escort', target: '', fuel: null }, h: { name: 'Hunters', uuid: h.uuid, side: -1, count: 2, lost: 0, job: 'intercept', target: '', fuel: null } };
  const R = globalThis.Roll; globalThis.Roll = class { async evaluate() { this.total = 2; this.dice = []; return this; } }; const r = await Q.resolveQuick(); globalThis.Roll = R;
  ok(r.notes.some(n => /Dogfight — Hunters: Guards/.test(n)), 'one with nobody to guard shoots back', r.notes.join(' | '));
}
ok(!!cards.length && !!D && !!region, ''); done('squadron attack');
