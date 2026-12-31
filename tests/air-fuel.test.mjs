/** Fuel in both kinds of air battle, and fire from the ground at squadrons. Run: node tests/air-fuel.test.mjs */
import { MockDocument, cards, checks, dice, messages, warnings } from './support/foundry-mock.mjs';
import { clear, place, scene, unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
Math.random = () => 0; // the first fighter is the first target
const A = await import('../module/helpers/tw-air.mjs');
const E = await import('../module/helpers/tw-aero.mjs');
const F = await import('../module/helpers/tw-aero-flight.mjs');
const Q = await import('../module/helpers/tw-air-quick.mjs');
const RUN = await import('../module/helpers/tw-wing-runs.mjs');
const W = await import('../module/helpers/tw-wings.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const L = (v, max = v) => ({ value: v, max });
Object.assign(scene, { uuid: 'Scene.s', dimensions: { sceneX: -1000, sceneY: -1000, sceneWidth: 2000, sceneHeight: 2000, width: 3000, height: 3000 } });
const world = new Map();
globalThis.fromUuidSync = (u) => world.get(u) ?? null;
// An unlinked token's unit: a copy of the actor with the token's changes on it.
const blend = (a, b) => { const o = structuredClone(a ?? {}); for (const [k, v] of Object.entries(b ?? {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) ? blend(o[k], v) : v; return o; };
scene.createEmbeddedDocuments = async (kind, list) => list.map(d => {
  const base = [...world.values()].find(a => a.id === d.actorId), actor = new MockDocument({ type: base.type, name: d.name, statuses: new Set(), system: blend(base.system, d.delta.system), flags: blend(base.flags, d.delta.flags) });
  const doc = new MockDocument({ ...d, documentName: kind, uuid: `Scene.s.Token.w${world.size}`, parent: scene, actor }), size = 5;
  const token = { id: doc.id, name: d.name, actor, document: doc, get center() { return { x: doc.x + size, y: doc.y + size }; } };
  doc.object = token; doc.delete = async () => { world.delete(doc.uuid); scene.tokens = scene.tokens.filter(t => t !== doc); };
  world.set(doc.uuid, doc); scene.tokens.push(doc);
  return doc;
});
const fighter = (name, side, sys = {}, air = {}) => {
  const a = unit('aerospace_fighter', { tonnage: 100, thrust: { safe: 5, max: 8 }, structuralIntegrity: L(10), heatSinks: { count: 30, type: 'single' }, fuel: 400, fuelMax: 400, armor: { nose: L(60), leftWing: L(60), rightWing: L(60), aft: L(60) },
    flight: { velocity: 4, altitude: 5, inAtmosphere: true }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [1, 2, 3, 4, 5].map(i => ({ id: `l${i}`, name: 'Large Laser', location: 'Nose', damage: 8, heat: 8, aeroRange: 'medium' })), ...sys }, name);
  a.prototypeToken = { disposition: side, toObject: () => ({ width: 1, height: 1, texture: { src: 'x.png' } }) };
  a.flags = { 'mech-foundry': { air: { combat: 'C', q: 0, r: 4, head: 0, trail: [], over: false, run: false, done: '', ...air } } };
  world.set(a.uuid, a);
  return a;
};
const battle = (list, air = {}, phase = 'Weapon Attack') => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: true, round: 1, phaseName: phase, scene, flags: { 'mech-foundry': { air: { on: true, ...air } } }, getFlag: () => null, combatants: list.map(a => ({ actor: a, name: a.name, token: a.getActiveTokens()[0]?.document })) }); };
const wing = (id) => game.combat.flags['mech-foundry'].air.wings[id];

console.log('Fuel for thrust');
{
  clear('Movement');
  const f = fighter('Stuka', 1); battle([f], {}, 'Movement');
  eq([E.fuelFor(f.system, 5), E.fuelFor(f.system, 7), E.fuelFor({ ...f.system, engineType: 'ICE' }, 5)], [5, 9, 2], '1 a point, 2 above Safe Thrust, half for an ICE');
  await A.flyPlan(f, { velocity: 6, altitude: 5, moves: Array(6).fill('F') });
  eq([f.system.fuel, f.flags['mech-foundry'].aeroTurn.burned], [398, 2], 'flying burns what the thrust cost');
  await F.aeroManeuver(f, { accel: 5, facings: 0, maneuver: '', velocity: 6, thrust: 5 });
  eq(f.system.fuel, 395, 'declared again, it replaces what was paid');
  f.system.fuel = 1; f.flags['mech-foundry'].aeroTurn = {}; 
  ok(/takes 2 fuel, and it has 1/.test(A.flightPlan(f, A.airState(f), { velocity: 8, moves: [] }).error), 'no more thrust than fuel');
  f.system.fuel = 0;
  eq([A.flightPlan(f, A.airState(f), { velocity: 7 }).error, A.flightPlan(f, A.airState(f), { velocity: 6 }).error], ['Its tank is empty: it can only coast.', ''], 'an empty tank: only coasting');
  await A.launch(f); ok(/has no fuel/.test(warnings.at(-1)), 'nor can it go up');
  f.system.fuelMax = 0; eq(A.flightPlan(f, A.airState(f), { velocity: 7 }).error, '', 'a fighter without a tank on its sheet is not tracked');
  f.system.fuel = 300; await F.aeroManeuver(f, { accel: 1, velocity: 6, thrust: 1 }); eq([f.system.fuel, f.system.fuelMax], [299, 300], 'one from an older import gets its tank');
}

console.log('A hit on the tank');
{
  clear('Weapon Attack');
  const hit = async (roll) => { const f = fighter('Stuka', 1, { flight: { velocity: 4, altitude: 5, inAtmosphere: false }, armor: { nose: L(60), leftWing: { ...L(60), threshold: 6 }, rightWing: { ...L(60), threshold: 6 }, aft: L(60) } }); dice.push(4, 8, roll); const r = await T.resolveDamageAgainst(f, 'rear', [8], []); eq(dice.length, 0, '  every die used'); return [f.system.structuralIntegrity.value, r.destroyed, r.critResults[0].system, r.critResults[0].note]; };
  eq(await hit(9), [10, false, 'Fuel tank', '8 damage, more than 6, rolled 8; rolled 9: it holds, 10+ would have set it off'], 'it holds on a 9');
  eq(await hit(10), [0, true, 'Fuel tank', '8 damage, more than 6, rolled 8; rolled 10: the fuel explodes'], 'on a 10 the fighter is gone');
}

console.log('Damage in an atmosphere');
{
  clear('Weapon Attack');
  const f = fighter('Stuka', 1), P = await import('../module/helpers/tw-psr.mjs'), hit = async (n) => { dice.push(3); return T.resolveDamageAgainst(f, 'front', [n], []); };
  const due = () => (P.pendingPSR(f)?.reasons ?? []).map(r => [r.label, r.mod]);
  await hit(8); await hit(8); const last = await hit(8);
  eq(due(), [['Damaged in atmosphere (24)', 1]], 'three hits in a phase: one Control Roll, for all of it');
  const C = await import('../module/helpers/tw-cards.mjs');
  eq(C.unitAlerts([{ controlRoll: true, psrReasons: ['Damaged in atmosphere (8)'] }, last], 'Stuka').filter(a => a.tag === 'CONTROL').map(a => /\((.*)\)$/.exec(a.text)[1]), ['Damaged in atmosphere (24)'], 'and the card says it once');
  game.combat.phaseName = 'Physical Attack'; await hit(5);
  eq(due(), [['Damaged in atmosphere (24)', 1], ['Damaged in atmosphere (5)', 0]], 'the next phase is another roll');
}

console.log('Fuel in the quick battle');
{
  clear('Weapon Attack');
  const f = fighter('Stuka', 1, { fuel: 12 }, { job: 'station' }), g = fighter('Dry', 1, { fuel: 5 }, { job: 'station' }); battle([f, g], { mode: 'quick' });
  const id = await Q.addWing(f, { count: 2, side: -1, fuel: 1, name: 'Hawks' }), full = await Q.addWing(f, { count: 2, side: -1, name: 'Owls' });
  eq([Q.quickEntries()[0].fuel, wing(id).fuel, wing(full).fuel], [3, 1, 80], 'counted in rounds at Safe Thrust; a squadron starts with a full tank');
  await A.airEndPhase(game.combat);
  eq([f.system.fuel, g.system.fuel, A.airState(g), wing(id).home, wing(full).fuel], [7, 0, null, true, 79], 'each round burns one, even on station; the dry go home');
  ok(/heading home: Dry, Hawks/.test(messages.at(-1).content), 'and that is told');
  eq(Q.quickEntries().filter(e => !e.home).map(e => e.name), ['Stuka', 'Owls'], 'they take no part any more');
  const R = globalThis.Roll; globalThis.Roll = class { async evaluate() { this.total = 2; this.dice = []; return this; } };
  await game.combat.update({ [`flags.mech-foundry.air.wings.${full}.fuel`]: 1 }); f.flags['mech-foundry'].air.job = 'intercept';
  const r = await Q.resolveQuick({ rounds: 30 }); globalThis.Roll = R;
  eq([r.rounds, wing(full).home, f.system.fuel], [1, true, 2], 'fought to the end, fuel runs out on the way');
  await A.airEndPhase(game.combat); eq(f.system.fuel, 2, 'and is not burned twice');
}

console.log('Ground fire at a squadron');
{
  clear('Weapon Attack');
  const type = fighter('Stuka', -1), gun = (id) => ({ id, name: 'Gauss Rifle', location: 'RA', damage: 15, heat: 1, rangeMin: 2, rangeS: 7, rangeM: 15, rangeL: 22 });
  const a = unit('mech', { tonnage: 75, weapons: [gun('g1'), gun('g2')] }, 'Atlas'), b = unit('mech', { tonnage: 75, weapons: [gun('g1')] }, 'Bull'); place(a, 0, 0); place(b, 0, 1); a.getActiveTokens()[0].document.object = a.getActiveTokens()[0];
  battle([a, b], { mode: 'quick', retreat: 'never' });
  const id = await Q.addWing(type, { count: 3, side: -1, name: 'Hawks' });
  const hawks = () => Q.quickEntries().find(e => e.id === id);
  await Q.setJob(hawks(), 'support');
  await Q.resolveQuick();
  const doc = world.get(wing(id).token), at = doc.object;
  eq([wing(id).through, doc.name, doc.actorLink, doc.disposition, doc.actor.system.flight.altitude, W.wingOf(doc.actor), type.flags['mech-foundry'].wing], [true, 'Hawks', false, -1, 3, id, undefined], 'one that gets through has a token of its own');
  game.user.targets = new Set([at]);
  // Through the middle, where the Atlas stands: 6 for altitude 3. Gunnery 4, short range, Thrust value 1.
  eq(T.weaponToHitPreview(a).g1.text, '5+', "Gunnery, range and the card's Thrust; the side it shows doesn't matter");
  const fields = (html) => { const f = {}; for (const [, x] of html.matchAll(/<input([^>]*)>/g)) { const g = (k) => (new RegExp(`${k}="([^"]*)"`).exec(x) || [])[1]; f[g('name')] = { value: g('value') ?? '', checked: /\bchecked\b/.test(x) }; } for (const [, n, y] of html.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) f[n] = { value: (/value="([^"]*)"[^>]* selected/.exec(y) ?? /value="([^"]*)"/.exec(y))?.[1] ?? '' }; return f; };
  foundry.applications.api.DialogV2.wait = async (o) => o.buttons[0].callback({}, { form: { elements: fields(o.content) } });
  dice.push(7, 7); await T.fireWeapons(a, ['g1', 'g2']);
  dice.push(7); await T.fireWeapons(b, ['g1']);
  eq([dice.length, doc.actor.flags['mech-foundry'].flak.list.map(x => [x.name, x.damage]), doc.actor.system.armor.nose.value, wing(id).lost], [0, [['Atlas', 30], ['Bull', 15]], 60, 0], 'hits are noted for each unit that fired, no armor lost');
  // 30 damage: +2, 10+ needed; 15: +1.
  dice.push(8, 8); await W.flakChecks(game.combat);
  eq([dice.length, wing(id).lost, wing(id).wear, wing(id).through], [0, 1, [1, 0], true], 'when the phase ends each fighter hit makes one Destroy Check: one down, one holds and only that one is worn');
  ok(cards.at(-1).context.notes.some(n => /30 damage.*10\+, rolled 10: shot down/.test(n)) && /2 of 3 left/.test(cards.at(-1).context.notes.at(-1)), 'on a card');
  await W.flakChecks(game.combat); eq(wing(id).lost, 1, 'only once');
  await T.fireWeapons(type, ['l1'], { target: at }); ok(/is a squadron/.test(warnings.at(-1)), 'fighters fight it in the air battle instead');
  dice.push(...Array(8).fill(2)); await RUN.wingStrike(hawks(), a.getActiveTokens()[0]); await RUN.wingStrike(hawks(), a.getActiveTokens()[0]);
  eq([dice.length, /has made its attack/.test(warnings.at(-1)), wing(id).through, world.has(wing(id).token)], [0, true, true, true], 'it strikes once, and can still be fired at');
  await A.airEndPhase(game.combat);
  eq([wing(id).through, wing(id).struck, wing(id).token, scene.tokens.length], [false, false, '', 2], 'the End Phase takes it off the map');
  // Shot down to the last one.
  await game.combat.update({ [`flags.mech-foundry.air.wings.${id}.lost`]: 2 }); await Q.resolveQuick();
  const last = world.get(wing(id).token); await last.actor.update({ 'flags.mech-foundry.flak': { list: [{ id: 'x', name: 'Atlas', damage: 45 }, { id: 'y', name: 'Bull', damage: 5 }] } });
  dice.push(12); await W.flakChecks(game.combat);
  eq([wing(id).lost, wing(id).through, wing(id).token], [3, false, ''], 'the last one gone, so is its token');
}
done('fuel and ground fire');
