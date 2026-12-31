/** The quick air battle weapon by weapon: closing in, damage on the sheets, crashes, breaking off. Run: node tests/air-detail.test.mjs */
import { MockDocument, cards, checks, messages, templateData } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
const Q = await import('../module/helpers/tw-air-quick.mjs');
const D = await import('../module/helpers/tw-air-detail.mjs');
const W = await import('../module/helpers/tw-wings.mjs');
const A = await import('../module/helpers/tw-air.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const L = (v, max = v) => ({ value: v, max });
Math.random = () => 0;
const world = [];
globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null;
Object.assign(game.actors, { get: (id) => world.find(a => a.id === id), filter: (f) => world.filter(f), find: (f) => world.find(f) });
// Dice: what is queued, then `rest` for every 2D6 (or 1D6: 3).
let queue = [], rest = 7;
globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = queue.length ? queue.shift() : /^1d6/.test(this.formula) ? 3 : typeof rest === 'function' ? rest() : rest; this.dice = [{ results: [{ result: this.total }] }]; return this; } };
const seeded = (s) => () => { const d = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return 1 + Math.floor(s / 2147483648 * 6); }; return d() + d(); };
const gun = (id, damage, heat, aeroRange, location = 'Nose', more = {}) => ({ id, name: id, location, damage, heat, aeroRange, ...more });
const jet = (id, o = {}) => { const a = new MockDocument({ id, type: 'aerospace_fighter', name: id, statuses: new Set(), prototypeToken: { disposition: 1 }, flags: {}, system: Object.assign(templateData('Actor', 'aerospace_fighter'), { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 20, type: 'single' }, fuel: 400, fuelMax: 400,
  armor: Object.fromEntries(['nose', 'leftWing', 'rightWing', 'aft'].map(k => [k, { ...L(40), threshold: 100 }])), weapons: [gun('LRM 20', 1, 6, 'long', 'Nose', { clusterSize: 20, ammoType: 'LRM 20', ammo: 6 }), gun('Large Laser', 8, 8, 'medium'), gun('Medium Laser', 5, 3, 'short'), gun('Tail Laser', 5, 3, 'short', 'Aft')],
  flight: { velocity: 3, altitude: 5, inAtmosphere: true }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...o }) }); world.push(a); return a; };
const battle = (list = [], air = {}) => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: true, round: 1, phaseName: 'Weapon Attack', flags: { 'mech-foundry': { air: { on: true, mode: 'quick', detail: true, ...air } } }, getFlag: () => null, combatants: list.map(a => ({ actor: a, name: a.name, token: { disposition: a.side ?? 1 } })) }); for (const a of list) a.flags = { 'mech-foundry': { air: { combat: 'C', q: 0, r: 0, head: 0, ...(a.air ?? {}) } } }; };
const armor = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0), wing = (id) => game.combat.flags['mech-foundry'].air.wings[id], entry = (id) => Q.quickEntries().find(e => e.id === id);
const company = (id, list) => { const c = new MockDocument({ id, type: 'company', name: id, system: { locations: [], mtoe: [{ id: 'a', name: `${id} Flight`, type: 'aerospace', units: list.map(a => ({ actorId: a.id })) }] } }); world.push(c); return c; };

console.log('Closing in');
{
  const slow = { thrust: { safe: 5, max: 8 } }, a = jet('Red', slow), b = jet('Blue', slow); b.side = -1; battle([a, b]); rest = 2; // nobody hits
  const seen = [];
  const fire = async () => { const r = await Q.resolveQuick(); seen.push([/, (long range|medium range|close in):/.exec(r.notes[0])[1], Object.keys(T.firedThisTurn(a))]); game.combat.round++; };
  for (let i = 0; i < 4; i++) await fire();
  eq(seen.map(s => s[0]), ['long range', 'medium range', 'close in', 'close in'], 'two slow ones: long, medium, then close in');
  const at = (p, q, n) => { const side = (safe) => ({ seen: n, list: [{ actor: jet(`s${safe}`, { thrust: { safe, max: 9 } }) }] }); return D.gap(side(p), side(q)); };
  eq([at(5, 5, 0), at(5, 5, 1), at(10, 6, 1), at(6, 6, 1), at(5, 5, 2)], [18, 8, 4, 6, 4], 'by the Safe Thrust of both each round: fast ones are close in at once');
  eq(D.gap({ seen: 1, list: [{ actor: jet('q', { thrust: { safe: 10, max: 15 } }) }, { actor: jet('r', { thrust: { safe: 4, max: 6 } }) }] }, { seen: 1, list: [{ actor: jet('t', { thrust: { safe: 5, max: 8 } }) }] }), 9, 'a squadron flies as fast as its slowest');
  eq(seen.map(s => s[1]), [['LRM 20'], ['LRM 20', 'Large Laser'], ['LRM 20', 'Medium Laser', 'Large Laser'], ['LRM 20', 'Medium Laser', 'Large Laser']], 'each weapon from where it reaches; none aft without somebody there');
  eq([a.system.weapons[0].ammo, a.system.heat.value], [2, 0], 'ammunition is spent; its heat waits for the Heat Phase');
  await Q.setJob(entry(a.uuid), 'station'); await Q.setJob(entry(b.uuid), 'station'); await Q.resolveQuick(); eq(A.airState(a).seen, 0, 'apart for a round they start again');
}

console.log('Damage');
{
  const a = jet('Ace'), b = jet('Foe'); b.side = -1; a.air = b.air = { seen: 5 }; battle([a, b]); rest = 7; messages.length = 0; cards.length = 0;
  // Ace's shots (4, and 2 for the side): 7s hit; hits on the side go to the wings and nose.
  const before = armor(b); const r = await Q.resolveQuick();
  ok(armor(b) < before && armor(b) === before - [...r.notes.join(' ').matchAll(/Foe \(−(\d+) armor/g)].map(m => +m[1])[0], `on the armor of the sheet, and told (${before - armor(b)})`);
  eq(messages.length, 1, 'one card for all of it, Control Rolls too');
  ok(Object.values(b.system.armor).filter(x => x.value < x.max).length >= 1 && b.system.structuralIntegrity.value === 6, 'location by location');
  eq(cards.at(-1).context.unitName, 'Weapon by weapon', '');
  // Nothing is written before the end.
  const c = jet('Calm'), e = { id: 'x', name: 'x', side: 1, job: 'intercept', real: true, wing: true, seen: 5, list: [{ actor: c, name: 'Calm', worn: 0, spent: 0, took: 0 }], planes: 1, count: 1, actor: c }, f = { ...e, id: 'y', side: -1, list: [{ actor: jet('Other'), name: 'Other', worn: 0, spent: 0, took: 0 }] };
  await D.fightDetailed([e, f], { space: true }); eq([armor(c), e.list[0].copy !== c, c.updates], [160, true, undefined], 'the sheets stay as they are until it is over');
}

console.log('Losing control');
{
  const run = async (space, alt) => { const a = jet('A'), b = jet('B', { crew: { gunnery: 9, piloting: 9, hits: 0, actorId: '', unconscious: false }, flight: { velocity: 3, altitude: alt, inAtmosphere: !space } }); b.side = -1; a.air = b.air = { seen: 5 }; battle([a, b], { space }); rest = 7; const r = await Q.resolveQuick(); return [b.system.structuralIntegrity.value, !!b.system.conditions.outOfControl, /crashes/.test(r.notes.join())]; };
  // (2 to climb with, up to 5; it drops 3)
  eq(await run(false, 5), [6, true, false], 'damaged in an atmosphere it rolls, and drops');
  const low = jet('Low', { crew: { gunnery: 9, piloting: 9, hits: 0, actorId: '', unconscious: false }, thrust: { safe: 1, max: 2 }, flight: { velocity: 3, altitude: 1, inAtmosphere: true } }), hi = jet('Hi'); low.side = -1; low.air = hi.air = { seen: 5 }; battle([hi, low]); rest = 7;
  const r = await Q.resolveQuick(); eq([low.system.structuralIntegrity.value, /Low: crashes/.test(r.notes.join())], [0, true], 'too low, it crashes');
  eq(await run(true, 5), [6, false, false], 'in space there is nothing to fall to');
}

console.log('Squadrons');
{
  const own = [1, 2, 3].map(i => jet(`Viper ${i}`)), type = jet('Bandit'), co = company('Kestrel', own); battle();
  const id = await Q.addCompanyWing(co, 'a'), foe = await Q.addWing(type, { count: 3, side: -1, name: 'Bandits' });
  rest = seeded(11); let n = 0;
  await game.combat.update({ 'flags.mech-foundry.air.retreat': 'never' });
  while (n < 3) { await Q.resolveQuick(); n++; game.combat.round++; }
  eq([wing(foe).seen, wing(id).seen], [3, 3], 'they remember how close they are');
  const st = wing(foe).states;
  ok(st.length === entry(foe).planes && st.some(s => Object.values(s.armor).some(v => v < 40)), 'fighters that are only numbers keep their damage from round to round');
  ok(st.some(s => s.guns[0]?.ammo < 6), 'and their ammunition');
  eq([armor(type), type.system.weapons[0].ammo], [160, 6], 'the sheet they were made from is left alone');
  ok(own.some(a => armor(a) < 160) && own.every(a => a.system.weapons[0].ammo < 6), 'the company\'s are written on their sheets');
  ok(own.every(a => a.system.flight.altitude === 5 && !a.system.conditions?.outOfControl && !a.system.heat.value), 'but for what is over when they land');
  const total = (w) => wing(w).lost + (Array.isArray(wing(w).away) ? wing(w).away.length : num(wing(w).away)) + entry(w).planes; eq([total(id), total(foe)], [3, 3], 'everyone is accounted for');
}
function num(v) { return Number(v) || 0; }

console.log('Breaking off');
{
  const own = [jet('Hurt', { structuralIntegrity: L(3, 6) }), jet('Fine'), jet('Fine 2'), jet('Fine 3'), jet('Fine 4')], co = company('Hawk', own), go = async (breakOff) => { battle(); await game.combat.update({ 'flags.mech-foundry.air.retreat': breakOff ? 'auto' : 'never' }); const id = await Q.addCompanyWing(co, 'a'); await Q.addWing(jet('Drone', { weapons: [gun('Pop', 1, 0, 'long')] }), { count: 1, side: -1 }); rest = 4; const r = await Q.resolveQuick(); return [id, r]; };
  let [id] = await go(false); eq([entry(id).planes, wing(id).away], [5, []], 'told to stay they stay');
  let r; [id, r] = await go(true);
  eq([entry(id).planes, wing(id).away, wing(id).lost, /breaks off: Hurt/.test(r.notes.join())], [4, ['Hurt'], 0, true], 'a crippled one leaves, and isn\'t lost');
  eq([W.membersOf(wing(id)).length, own[0].system.structuralIntegrity.value], [5, 3], 'it comes home as it is');
  await A.airEndPhase(game.combat); eq(own.slice(0, 2).map(a => a.system.fuel), [400, 394], 'and burns no more fuel with them');
}

console.log('Fire from the ground, and the pilot');
{
  const own = [jet('Low 1'), jet('Low 2')], co = company('Owl', own); battle([], { space: true }); const id = await Q.addCompanyWing(co, 'a');
  const token = { uuid: 'T', actor: new MockDocument({ type: 'aerospace_fighter', name: 'Owl Flight', system: own[0].system, flags: { 'mech-foundry': { wing: id, flak: { list: [] } } } }), async delete() {} }; world.push(token); await game.combat.update({ [`flags.mech-foundry.air.wings.${id}.token`]: 'T' });
  W.flakFrom({ uuid: 'm', name: 'Atlas' }); await W.wingHit(token.actor, [15, 15]);
  rest = 7; await W.flakChecks(game.combat);
  eq([armor(own[0]), armor(own[1])], [130, 160], 'hit by hit on one of them, no Destroy Check');
  ok(/Low 1 \(−30 armor\)/.test(cards.at(-1).context.notes.join()), 'and told');
  // A linked character takes A Time of War damage, once, when it is written back.
  const pilot = new MockDocument({ id: 'kai', type: 'character', name: 'Kai', system: { unconscious: false }, hits: 0, items: [] }); world.push(pilot);
  const p = jet('Kai\'s', { crew: { gunnery: 4, piloting: 5, hits: 0, actorId: 'kai', unconscious: false } }), x = { actor: p, name: p.name, worn: 0, spent: 0, took: 0 };
  D.prepare([{ list: [x], actor: p, wing: true }]); eq([x.copy.system.crew.actorId, p.system.crew.actorId], ['', 'kai'], 'the copy leaves the character alone');
  let struck = 0; pilot.applyDamage = async () => { struck++; }; x.copy.system.crew.hits = 1; await D.writeBack(x);
  eq([struck, p.system.crew.hits, p.system.crew.actorId], [1, 0, 'kai'], 'who is hurt once it is written back');
}

console.log('What it took, and who is in trouble');
{
  const own = [1, 2].map(i => jet(`Wren ${i}`)), co = company('Wren', own), go = async (detail) => { battle([], { detail, retreat: 'never' }); const id = await Q.addCompanyWing(co, 'a'), f = await Q.addWing(jet('Crow'), { count: 3, side: -1 }); for (const w of [id, f]) wing(w).seen = 5; rest = 2; return [await Q.resolveQuick(), id, f]; };
  const spent = (r) => r.notes.filter(x => /spent/.test(x));
  let [r, id, f] = await go(true);
  eq(spent(r), ['Friendly side spent: 12 fuel; LRM 20 ×2.', 'Hostile side spent: 18 fuel; LRM 20 ×3.'], 'fuel and ammunition of each side');
  [r, id, f] = await go(false);
  eq([spent(r), own.map(a => a.system.weapons[0].ammo), wing(f).states.map(s => s.guns[0].ammo)], [['Friendly side spent: 12 fuel; LRM 20 ×2.', 'Hostile side spent: 18 fuel; LRM 20 ×3.'], [4, 4], [5, 5, 5]], 'simple rounds too: a shot of each gun that needs them, off the sheets');
  wing(id).states[own[0].id] = { ooc: true }; own[1].system.crew.unconscious = true; own[1].system.crits.engine = 2;
  eq(D.entryMarks(entry(id)).map(m => [m.label, m.n]), [['out of control', 1], ['pilot unconscious', 1], ['crippled', 1]], 'marks for what is wrong with them');
  eq(D.actorMarks(jet('Well')), [], 'none for a sound one');
  // Flown: told at the end of the round.
  const a = jet('Finch'); a.air = {}; battle([a], { mode: 'fly' }); Object.assign(a.flags['mech-foundry'], { aeroTurn: { key: 'C:1', burned: 7, thrust: 7 }, shots: { key: 'C:1', list: [{ name: 'LRM 20', n: 2 }] } }); a.system.conditions = { outOfControl: true };
  cards.length = 0; await A.airEndPhase(game.combat);
  eq(cards.at(-1).context.notes, ['Friendly side spent: 7 fuel; LRM 20 ×2.', 'Out of control: Finch.'], 'on the air map in the End Phase');
}

console.log('To the end');
{
  const own = [1, 2, 3, 4].map(i => jet(`Lance ${i}`)), co = company('Lancer', own); battle(); const id = await Q.addCompanyWing(co, 'a'), foe = await Q.addWing(jet('Raider'), { count: 4, side: -1 }); rest = seeded(5); messages.length = 0;
  await game.combat.update({ 'flags.mech-foundry.air.retreat': 'auto' });
  const r = await Q.resolveQuick({ rounds: 30 });
  ok(r.rounds >= 2 && r.rounds <= 20 && (!entry(id).planes || !entry(foe).planes), `one side has the air after ${r.rounds} rounds`);
  eq(messages.length, 1, 'on one card');
  eq(own.filter(a => a.system.structuralIntegrity.value <= 0).length, wing(id).lost, 'the losses are those on the sheets');
  ok(/long range[\s\S]*close in/.test(r.notes.join('\n')), 'from long range in');
  const [x, y] = [jet('Solo'), jet('Lone', { structuralIntegrity: L(3, 6) })]; y.side = -1; x.air = y.air = { seen: 5 }; battle([x, y], { retreat: 'auto' }); rest = 7; const s = await Q.resolveQuick({ rounds: 30 });
  eq([/Lone: .*breaks off/.test(s.notes.join()), A.airState(y), y.system.structuralIntegrity.value > 0], [true, null, true], 'one flying alone breaks off too, when left to the dice');
  const [u, v] = [jet('Duo'), jet('Weak', { structuralIntegrity: L(30), armor: Object.fromEntries(['nose', 'leftWing', 'rightWing', 'aft'].map(k => [k, { ...L(11, 40), threshold: 100 }])) })]; v.side = -1; u.air = v.air = { seen: 5 }; battle([u, v]); rest = 7; const q = await Q.resolveQuick({ rounds: 30 });
  eq([/Crippled: Weak/.test(q.notes.join()), entry(v.uuid)?.advice, /stops here/.test(q.notes.join())], [true, 'crippled', true], 'else the fight stops when it is crippled'); await Q.withdraw(entry(v.uuid)); eq(A.airState(v), null, 'and the GM, or who flies it, takes it home');
}
done('detailed air battle');
