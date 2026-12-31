/** Fighters that are only on the air map get a token while they are over the battle map, for the ground to shoot at. Run: node tests/overflight.test.mjs */
import { MockDocument, checks, dice } from './support/foundry-mock.mjs';
import { clear, combat, place, scene, unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll() {} };
const A = await import('../module/helpers/tw-air.mjs'), R = await import('../module/helpers/tw-air-runs.mjs'), O = await import('../module/helpers/tw-overflight.mjs'), T = await import('../module/helpers/tw-combat.mjs');
const L = (v, max = v) => ({ value: v, max });
Object.assign(scene, { dimensions: { sceneX: -1000, sceneY: -1000, sceneWidth: 2000, sceneHeight: 2000, sceneRect: { x: -1000, y: -1000, width: 2000, height: 2000 } } });
let n = 0; const roster = [];
scene.createEmbeddedDocuments = async (_t, list) => list.map(d => { const actor = roster.find(a => a.id === d.actorId), doc = new MockDocument({ documentName: 'Token', ...d, id: `g${++n}`, uuid: `T.g${n}`, actor, parent: scene }); doc.delete = async () => { scene.tokens.splice(scene.tokens.indexOf(doc), 1); }; scene.tokens.push(doc); return doc; });
scene.deleteEmbeddedDocuments = async (_t, ids) => { for (const id of ids) scene.tokens.splice(scene.tokens.findIndex(t => t.id === id), 1); };
game.scenes = [scene]; game.users.activeGM = game.user;
O.registerOverflights();
const jet = (name, side, altitude = 3) => { const a = unit('aerospace_fighter', { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(6), heatSinks: { count: 16, type: 'single' }, armor: { nose: L(60), leftWing: L(44), rightWing: L(44), aft: L(36) },
  flight: { velocity: 5, altitude, inAtmosphere: true }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [{ id: 'l', name: 'Large Laser', location: 'Nose', damage: 8, heat: 8, aeroRange: 'medium' }] }, name);
  a.id = name; a.prototypeToken = { disposition: side, texture: { src: 'x.png' } }; a.getActiveTokens = () => []; a.flags = { 'mech-foundry': { air: { combat: 'C', q: 0, r: 0, head: 1, trail: [], over: false } } }; return a; };
/** What Foundry does after an update: the hook, and then the change to the map. */
const fly = async (a, change) => { await a.update(change); await R.settleToken(a); for (const f of hooks.updateActor) f(a, { flags: { 'mech-foundry': { air: {} } }, system: {} }); await O.syncGhost(a); return O && R.ghostOf(a); };
const mech = (name, x, y, rangeL = 22) => { const a = unit('mech', { tonnage: 75, weapons: [{ id: 'g', name: 'Gauss Rifle', location: 'RA', damage: 15, heat: 1, rangeMin: 0, rangeS: 7, rangeM: 15, rangeL }] }, name); return [a, place(a, x, y)]; };
const start = (jets, mechs = []) => { const c = combat('Weapon Attack'); game.combat = Object.assign(c ?? game.combat, { id: 'C', started: true, round: 1, phaseName: 'Weapon Attack', flags: { 'mech-foundry': { air: { on: true, mode: 'fly' } } }, getFlag: () => null,
  combatants: [...jets.map(a => ({ actor: a, name: a.name, token: null })), ...mechs.map(([a, t]) => ({ actor: a, name: a.name, token: t.document }))] }); roster.length = 0; roster.push(...jets, ...mechs.map(m => m[0])); };
const over = (a, yes = true) => ({ 'flags.mech-foundry.air': { ...a.flags['mech-foundry'].air, over: yes, done: yes ? 'C:1' : '' } });

console.log('A fighter without a token');
clear();
const viper = jet('Viper', -1), atlas = mech('Atlas', 0, 4); start([viper], [atlas]);
eq([await fly(viper, over(viper, false)), scene.tokens.length], [null, 1], 'has none while it is elsewhere');
let g = await fly(viper, over(viper));
ok(!!g, 'and one while it is over the battle map');
eq([g?.actorLink, g?.actorId, g?.disposition, g?.alpha < 1, g?.hidden, g?.name], [true, 'Viper', -1, true, false, 'Viper'], 'its own, hostile, see-through');
const line = viper.flags['mech-foundry'].air.line, spot = { x: g.x, y: g.y };
ok(Math.abs(spot.x - (line.a.x + (line.b.x - line.a.x) * 0.12)) < 10 && Math.abs(spot.y - (line.a.y + (line.b.y - line.a.y) * 0.12)) < 10, 'where it comes in');
await fly(viper, { 'system.flight.velocity': 4 }); eq(scene.tokens.length, 2, 'only one, however often it changes');

console.log('Fire from the ground at it');
{
  const target = { document: g, actor: viper, name: g.name, center: { x: g.x + 5, y: g.y + 5 } }, s = R.skyShot(atlas[1], target);
  ok(!s.why && s.range >= 6 && s.range < 6 + 6, `it can be shot at: ${s.range} hexes, 6 of them for altitude 3`);
  g.object = target; game.user.targets = new Set([target]);
  ok(/\d\+/.test(T.weaponToHitPreview(atlas[0]).g?.text ?? ''), 'the weapon shows its number', JSON.stringify(T.weaponToHitPreview(atlas[0])));
  game.user.targets = new Set();
}
await R.settleToken(viper, R.runLine(scene, 1, { x: 300, y: 300 })); eq([g.x === spot.x, scene.tokens.length], [false, 2], 'an attack run moves it to the line it flies');
eq(O.overflights(scene).map(x => x.text), ['Viper: altitude 3 (+6 hexes)'], 'its way is drawn, with what the altitude adds');

console.log('Gone again');
eq([await fly(viper, over(viper, false)), scene.tokens.length], [null, 1], 'when it has flown on');
eq([!!await fly(viper, { ...over(viper), 'system.flight.altitude': 10 }), !!await fly(viper, { 'system.flight.altitude': 12 })], [true, false], 'or is too high: 22 hexes reach altitude 11');
atlas[0].system.weapons[0].rangeL = 9; eq([!!await fly(viper, { 'system.flight.altitude': 5 }), !!await fly(viper, { 'system.flight.altitude': 4 })], [false, true], 'a shorter reach, a lower ceiling');
game.combat.combatants.shift(); for (const f of hooks.deleteCombatant) f({ actor: viper }); await O.syncGhost(viper); eq(R.ghostOf(viper), null, 'or is taken out of the encounter');

console.log('Down');
start([viper], [atlas]); g = await fly(viper, over(viper));
viper.system.structuralIntegrity.value = 0; await O.syncGhost(viper); ok(R.ghostOf(viper) === g, 'shot down, it stays where it is');
await O.clearGhosts(); eq(scene.tokens.length, 1, 'until the encounter is over');
viper.system.structuralIntegrity.value = 6; g = await fly(viper, over(viper));
viper.flags['mech-foundry'].landed = { scene: 's', round: 1 }; viper.system.flight.altitude = 0; await O.syncGhost(viper);
eq([scene.tokens.includes(g), g.alpha, R.ghostOf(viper)], [true, 1, null], 'come down in one piece, it is its token from then on');

console.log('A fighter with a token');
clear(); const own = jet('Wasp', 1), t = place(own, 0, 0); start([own], [mech('Bull', 0, 4)]); game.combat.combatants[0].token = t.document;
await fly(own, over(own)); eq([scene.tokens.length, R.ghostOf(own)], [2, null], 'needs no other');
ok(!dice.length, ''); done('overflight');
