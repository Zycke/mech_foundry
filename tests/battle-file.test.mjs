/** Dice from a seed, and battles that are saved and fought again without Foundry. Run: node tests/battle-file.test.mjs */
import { readFileSync, readdirSync } from 'node:fs';
import { G, loadBattle, world } from '../tools/headless.mjs';
import { MockDocument, checks } from './support/foundry-mock.mjs';
import { unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
const D = await import('../module/helpers/dice.mjs'), Q = await import('../module/helpers/tw-air-quick.mjs');

console.log('Dice');
{
  const a = D.seeded(42), b = D.seeded(42), c = D.seeded(43), ten = (s) => Array.from({ length: 10 }, () => D.roll('2d6', s).total); const x = ten(a); eq(x, ten(b), 'the same seed, the same dice'); ok(JSON.stringify(x) !== JSON.stringify(ten(c)), 'another seed, others');
  const s = D.seeded(7), faces = Array(7).fill(0); for (let i = 0; i < 60000; i++) faces[D.roll('1d6', s).total]++; ok(faces.slice(1).every(n => Math.abs(n - 10000) < 350), 'every face comes up as often', faces.slice(1));
  const sums = Array(13).fill(0), t = D.seeded(8); for (let i = 0; i < 36000; i++) sums[D.roll('2d6', t).total]++; ok(Math.abs(sums[7] - 6000) < 350 && Math.abs(sums[2] - 1000) < 150, 'two dice make a 7 six times as often as a 2', sums.slice(2));
  const r = D.roll('2d6 - 1 + 3', D.seeded(1)); eq(r.total, r.dice[0].results.reduce((n, d) => n + d.result, 0) + 2, 'with numbers added'); eq([r.dice[0].results.length, r.dice[0].faces], [2, 6], 'in the shape of Foundry\'s'); let why = ''; try { D.roll('2d6kh', a); } catch (e) { why = e.message; } ok(/Can't roll/.test(why), 'what it doesn\'t know it says');
  const one = [], two = []; await D.withDice(D.seeded(5), async () => { one.push((await D.rolled('2d6')).total, D.chance()); }); await D.withDice(D.seeded(5), async () => { two.push((await D.rolled('2d6')).total, D.chance()); }); eq(one, two, 'and whatever is worked out with them');
}
console.log('The rules ask nobody else for dice');
{
  const dir = new URL('../module/helpers/', import.meta.url), own = ['dice.mjs', 'dice-mechanics.mjs', 'aoe-helper.mjs']; eq(readdirSync(dir).filter(f => f.endsWith('.mjs') && !own.includes(f) && /new Roll\(/.test(readFileSync(new URL(f, dir), 'utf8'))), [], 'no module of the rules makes a roll of its own');
  const apps = new URL('../module/apps/', import.meta.url); eq(readdirSync(apps).filter(f => /new Roll\(/.test(readFileSync(new URL(f, apps), 'utf8'))), [], 'nor does a window (ships fire from one)');
  eq(readdirSync(dir).filter(f => /^(ground-|tw-air-|tw-combat|tw-wing)/.test(f) && /Math\.random/.test(readFileSync(new URL(f, dir), 'utf8'))), [], 'nor do battles leave anything to another chance');
}
console.log('Saved, and fought again');
{
  const L = (v) => ({ value: v, max: v }), gun = (id, damage, heat, r, o = {}) => ({ id, name: id, location: 'RA', damage, heat, rangeS: r[0], rangeM: r[1], rangeL: r[2], ...o });
  const put = (a, id) => { Object.assign(a, { id, uuid: `Actor.${id}`, documentName: 'Actor', items: [], flags: {}, ownership: {}, prototypeToken: { disposition: 1 }, getActiveTokens: () => [] }); world.push(a); return a; };
  const mech = (id) => { const a = put(unit('mech', { tonnage: 50, movement: { walk: 5, run: 8, jump: 0 }, heatSinks: { count: 12, type: 'single' }, weapons: [gun('Medium Laser', 5, 3, [3, 6, 9]), gun('AC/10', 10, 3, [5, 10, 15], { ammoType: 'AC/10', ammo: 10 }), gun('LRM 10', 1, 4, [7, 14, 21], { rangeMin: 6, clusterSize: 10, ammoType: 'LRM 10', ammo: 12 })] }, id), id); for (const [p, v] of [[a.system.armor, 20], [a.system.structure, 10]]) for (const k of Object.keys(p)) p[k] = L(v); return a; };
  const a = mech('Ajax'), b = mech('Brutus'), type = mech('Type'), jet = put(unit('aerospace_fighter', { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 20, type: 'single' }, bombs: 2, fuel: 400, fuelMax: 400, heat: { value: 0 }, armor: { nose: L(60), leftWing: L(44), rightWing: L(44), aft: L(36) }, flight: { velocity: 5, altitude: 5 }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [gun('Large Laser', 8, 8, [5, 10, 15], { location: 'Nose', aeroRange: 'medium' })] }, 'Jet'), 'Jet');
  put(new MockDocument({ type: 'company', name: 'Co', system: { mtoe: [{ id: 'l', parentId: '', name: 'Lance', type: 'mech', units: [{ actorId: 'Ajax' }, { actorId: 'Brutus' }], personnel: [] }, { id: 'o', parentId: '', name: 'Others', type: 'mech', units: [{ actorId: 'Type' }], personnel: [] }], locations: [] } }), 'Co');
  for (const detail of [true, false]) {
    for (const x of [a, b]) for (const [p, v] of [[x.system.armor, 20], [x.system.structure, 10]]) for (const k of Object.keys(p)) p[k] = L(v);
    const c = new MockDocument({ id: 'C', documentName: 'Combat', started: false, round: 0, combatants: [], flags: {}, getFlag: () => null }); game.combat = c; game.combats = [c]; await G.startGround({ detail }); await G.setGround({ retreat: 'never' });
    await G.joinCompany(game.actors.get('Co'), 'l', { side: 1 }); await G.joinNumbers(type, { count: 3, side: -1, name: 'Reds' }); await c.update({ 'flags.mech-foundry.air': { on: true, mode: 'quick', space: false, planet: null, detail, retreat: 'never', wings: {} } }); await Q.orderWing(await Q.addWing(jet, { count: 2, side: 1, name: 'Vipers' }), { job: 'support', mission: { type: 'strike', target: '' } });
    await G.resolveGround({ seed: 11 }); const r = await G.resolveGround({ rounds: 5, seed: 99 }), file = JSON.parse(JSON.stringify(G.fightFile())), after = JSON.stringify([a.system.armor, a.system.weapons, b.system.structure, game.combat.flags['mech-foundry'].ground.round]), keep = [...world];
    eq([file.format, file.seed, file.rounds, file.ground.round], [1, 99, 5, 1], `${detail ? 'detailed' : 'simple'}: the file has how it stood before the fight, and its dice`); eq(file.actors.map(x => x.name).sort(), ['Ajax', 'Brutus', 'Co', 'Jet', 'Type'], 'and everybody in it');
    await loadBattle(file); const again = await G.resolveGround({ rounds: file.rounds, seed: file.seed }), now = (id) => world.find(x => x.id === id).system; eq(again.notes, r.notes, 'fought again it goes the same way, line by line'); eq(JSON.stringify([now('Ajax').armor, now('Ajax').weapons, now('Brutus').structure, game.combat.flags['mech-foundry'].ground.round]), after, 'down to the last point of armor');
    await loadBattle(file); const other = await G.resolveGround({ rounds: file.rounds, seed: 100 }); ok(JSON.stringify(other.notes) !== JSON.stringify(r.notes), 'with other dice it goes another');
    world.length = 0; world.push(...keep);
  }
}
done('battle file');
