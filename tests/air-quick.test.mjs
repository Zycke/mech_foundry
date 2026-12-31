/** The quick air battle: numbers from the sheet, jobs, a round, squadrons. Run: node tests/air-quick.test.mjs */
import { MockDocument, cards, checks, dice, messages, templateData } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
Math.random = () => 0; // the first fighter is the first target
const Q = await import('../module/helpers/tw-air-quick.mjs');
const RUN = await import('../module/helpers/tw-wing-runs.mjs');
const L = (v, max = v) => ({ value: v, max });
const W = (name, location, damage, heat, aeroRange, clusterSize = 0) => ({ id: name + location, name, location, damage, heat, aeroRange, clusterSize });
const make = (name, side, tonnage, safe, armor, sinks, weapons, air = {}) => new MockDocument({ type: 'aerospace_fighter', name, statuses: new Set(), prototypeToken: { disposition: side }, flags: { 'mech-foundry': { air: { combat: 'C', q: 0, r: 0, head: 0, ...air } } },
  system: Object.assign(templateData('Actor', 'aerospace_fighter'), { tonnage, thrust: { safe, max: 0 }, structuralIntegrity: L(6), heatSinks: { count: sinks, type: 'single' }, armor: { nose: L(armor / 4), leftWing: L(armor / 4), rightWing: L(armor / 4), aft: L(armor / 4) }, weapons, flight: { velocity: 3, altitude: 5 }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false } }) });
const SPARROW = (side, air) => make('Sparrowhawk', side, 30, 10, 120, 10, [W('ML', 'Nose', 5, 3, 'short'), W('ML2', 'Nose', 5, 3, 'short'), W('SL', 'Left Wing', 3, 1, 'short'), W('SL2', 'Right Wing', 3, 1, 'short')], air);
const STUKA = (side, air) => make('Stuka', side, 100, 5, 240, 30, [W('LRM 20', 'Nose', 1, 6, 'long', 20), W('ML', 'Nose', 5, 3, 'short'), W('SRM 4', 'Nose', 2, 3, 'short', 4), ...['L', 'L2'].map(n => W(n, 'Left Wing', 8, 8, 'medium')), ...['R', 'R2'].map(n => W(n, 'Right Wing', 8, 8, 'medium')), W('ML', 'Aft', 5, 3, 'short')], air);
const battle = (list, extra = {}) => { game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: true, round: 1, phaseName: 'Weapon Attack', flags: { 'mech-foundry': { air: { on: true, mode: 'quick', ...extra } } }, getFlag: () => null, combatants: list.map(a => ({ actor: a, name: a.name })) }); };
const entries = () => Q.quickEntries(), one = (n) => entries().find(e => e.name === n);
const HIT = 12, MISS = 2;

console.log('The numbers');
{
  const c = Q.airCard(SPARROW(1)), s = Q.airCard(STUKA(1));
  eq([c.skill, c.thrust, c.damage, c.groups, c.range, c.check, c.threshold], [6, 3, 8, 2, 0, 7, 2], "a Sparrowhawk's come out as the book prints them (p. 166)");
  eq([s.thrust, s.damage, s.groups, s.threshold, s.rear], [1, 8, 5, 8, true], "a Stuka's five groupings (p. 172 has 8 damage), and its guns astern");
  ok(/8×2 short/.test(Q.cardLine(c)), 'in a line');
}

console.log('Jobs');
{
  const bomber = STUKA(-1, { job: 'support' }), guard = SPARROW(-1, { job: 'escort' }), a = SPARROW(1), b = SPARROW(1); a.name = 'Red'; b.name = 'Blue'; guard.name = 'Guard'; battle([bomber, guard, a, b]);
  let plan = Q.assign(entries()), who = (n) => [...plan].find(([e]) => e.name === n)?.[1]?.name;
  eq([who('Red'), who('Blue'), who('Guard')], ['Stuka', 'Stuka', 'Stuka'], 'interceptors go for an attack run, its escort guards it');
  bomber.flags['mech-foundry'].air.job = 'intercept'; plan = Q.assign(entries());
  eq([who('Red') !== who('Blue'), who('Stuka')], [true, 'Red'], 'without one they spread over whoever is up there');
  await Q.setJob(one('Red'), 'station'); eq(one('Red').job, 'station', 'a job is given');
}

console.log('A round');
{
  const bomber = STUKA(-1, { job: 'support' }), guard = SPARROW(-1, { job: 'escort' }), a = SPARROW(1); a.name = 'Red'; guard.name = 'Guard'; battle([bomber, guard, a]);
  // The escort needs 6 + 3 − 2 = 7: one hit for 8, a check of 7 that holds. Red then needs 6 + 1 + 1 + 1 − 2 + 2 = 9.
  dice.push(7, MISS, 6, 9, 8, 5);
  const r = await Q.resolveQuick();
  eq(dice.length, 0, 'every die used');
  eq([a.system.structuralIntegrity.value, a.flags['mech-foundry'].air.worn, Object.values(a.system.armor).reduce((t, x) => t + x.value, 0)], [6, 1, 112], 'Red survives its check: easier to finish next time, and 8 points of armor gone');
  eq([one('Red').card.check, bomber.system.structuralIntegrity.value, bomber.flags['mech-foundry'].air.over, bomber.system.flight.altitude], [7, 6, true, 3], 'the Stuka gets through, down to altitude 3');
  ok(/Through to the battle map: Stuka/.test(r.notes.at(-1)) && /Escort — Red/.test(r.notes[0]), 'and the card tells it');
  // Shot down before it can attack: the escort loses, the run dies.
  battle([bomber, a]); bomber.flags['mech-foundry'].air.over = false; bomber.system.armor = { nose: L(0, 60) };
  dice.push(HIT, HIT, HIT);
  await Q.resolveQuick();
  eq([bomber.system.structuralIntegrity.value, bomber.flags['mech-foundry'].air.over], [0, false], 'one shot down makes no run');
}

console.log('Squadrons');
{
  const type = SPARROW(-1), mine = STUKA(1); game.actors = [type, mine]; globalThis.fromUuidSync = (u) => [type, mine].find(a => a.uuid === u); battle([]);
  const x = await Q.addWing(type, { count: 6, side: -1, name: 'Wasps' }), y = await Q.addWing(mine, { count: 3, side: 1, name: 'Hammers' });
  eq(entries().map(e => [e.name, e.planes, e.side]), [['Wasps', 6, -1], ['Hammers', 3, 1]], 'any number of fighters in one entry');
  // Wasps: 12 shots; Hammers fire back, 15.
  let seq = 0; const R = globalThis.Roll; globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = [7, 9, 4, 11, 6, 8, 10, 3, 5, 7][seq++ % 10]; this.dice = [{ results: [] }]; return this; } };
  await game.combat.update({ 'flags.mech-foundry.air.retreat': 'never' });
  const res = await Q.resolveQuick({ rounds: 50 });
  globalThis.Roll = R;
  const w = game.combat.flags['mech-foundry'].air.wings, left = [w[x], w[y]].map(q => q.count - q.lost);
  ok(left.includes(0) && left.some(n => n > 0) && res.rounds < 50, `fought to the end in one go (${res.rounds} rounds, ${left.join(' against ')} left)`);
  eq([type.system.structuralIntegrity.value, mine.system.armor.nose.value], [6, 60], 'without touching the unit whose numbers they use');
  ok(messages.length > 0 && cards.length > 0, 'one card for all of it');
}
{
  const type = STUKA(-1), t = new MockDocument({ type: 'mech', name: 'Atlas', statuses: new Set(), system: Object.assign(templateData('Actor', 'mech'), { tonnage: 100, armor: Object.fromEntries(['head', 'ct', 'ctRear', 'lt', 'ltRear', 'rt', 'rtRear', 'la', 'ra', 'll', 'rl'].map(k => [k, L(40)])), structure: Object.fromEntries(['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'].map(k => [k, L(20)])) }) });
  globalThis.fromUuidSync = () => type; battle([]); const id = await Q.addWing(type, { count: 1 }); game.combat.flags['mech-foundry'].air.wings[id].through = true;
  dice.push(6, MISS, MISS, MISS, MISS, 7); // Skill 6 at a unit that stands still
  eq([await RUN.wingStrike(entries()[0], { name: 'Atlas', actor: t, document: { x: 0, y: 0, width: 1, height: 1, parent: { grid: { size: 100 }, regions: [] } } }), t.system.armor.ct.value, game.combat.flags['mech-foundry'].air.wings[id].struck], [1, 32, ["#0"]], 'a squadron that got through strikes a unit on the map, once');
}
done('quick air battle');
