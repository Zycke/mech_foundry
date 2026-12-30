/** Combat flow: firing arcs, the phase lock, critical slots by hand, exploding weapons, cooling, Piloting rolls on cards. Run: node tests/combat-flow.test.mjs */
import { MockDocument, cards, checks, dice, docs, messages, templateData } from './support/foundry-mock.mjs';

globalThis.CONFIG.statusEffects = [];
const T = await import('../module/helpers/tw-combat.mjs');
const F = await import('../module/helpers/tw-facing.mjs');
const L = await import('../module/helpers/tw-phase-lock.mjs');
const C = await import('../module/helpers/tw-crits.mjs');
const P = await import('../module/helpers/tw-psr.mjs');
const { pendingRolls, rollPendingPSR } = await import('../module/helpers/tw-falls.mjs');
const { cardActionsHTML } = await import('../module/helpers/tw-chat.mjs');
const { beginRecording, endRecording } = await import('../module/helpers/gm-relay.mjs');
const { ok, eq, done } = checks();

globalThis.fromUuidSync = (uuid) => docs.get(uuid) ?? null;
const bar = (v, max = v) => ({ value: v, max });
const slot = (type, name, o = {}) => ({ type, name, hit: false, ...o });
const mech = (sys = {}, o = {}) => new MockDocument({ type: 'mech', name: 'Behemoth', statuses: new Set(), system: Object.assign(templateData('Actor', 'mech'), {
  tonnage: 100, movement: { walk: 3, jump: 0 }, critSlots: T.standardMechSlots(), heatSinks: { count: 15, type: 'double' }, pilot: { name: 'Kai', gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false },
  armor: { head: bar(9), ct: bar(30), ctRear: bar(10), lt: bar(20), ltRear: bar(8), rt: bar(20), rtRear: bar(8), la: bar(20), ra: bar(20), ll: bar(20), rl: bar(20) },
  structure: { head: bar(3), ct: bar(31), lt: bar(21), rt: bar(21), la: bar(17), ra: bar(17), ll: bar(21), rl: bar(21) }
}, sys), ...o });

console.log('Firing arcs');
const at = (deg) => ({ x: 100 * Math.sin(deg * Math.PI / 180), y: -100 * Math.cos(deg * Math.PI / 180) });
const reaches = (location, facing = 0) => [0, 45, 80, 110, 135, 180, 225, 250, 280, 315].filter(a => F.arcCheck({ actor: { type: 'mech' }, weapon: { location }, from: { x: 0, y: 0 }, facing, to: at(a) }).ok);
eq(reaches('CT'), [0, 45, 80, 280, 315], 'torso weapons cover the front 180°');
eq(reaches('LL'), reaches('CT'), 'leg weapons too');
eq(reaches('LA'), [0, 45, 250, 280, 315], 'the left arm the same half circle, turned 30° left');
eq(reaches('RA'), [0, 45, 80, 110, 315], 'the right arm turned 30° right');
eq(reaches('CT (R)'), [110, 135, 180, 225, 250], 'rear-mounted weapons cover the rear 180°');
eq(reaches('LT', 3), [110, 135, 180, 225, 250], 'turned about, it all turns with the unit');
eq([['kick', 80], ['kick', 45], ['punchL', 250], ['punchR', 250], ['club', 80]].map(([type, a]) => F.physicalArcCheck({ type, from: { x: 0, y: 0 }, facing: 0, to: at(a) }).ok), [false, true, true, false, true], 'punches follow the arms, clubs the torso; kicks stay forward');
eq([85, 120, 180, 240].map(a => F.attackSideFromAngle(a, true)), ['front', 'right', 'rear', 'left'], 'hit locations are unchanged');

console.log('Phase lock');
const a = mech(), outsider = mech();
const combat = (phaseName) => { game.combat = { id: 'c', round: 1, started: true, phaseName, combatants: [{ actor: a }], getFlag: () => null }; };
combat('Movement');
eq([!!L.phaseBlock(a, 'Weapon Attack'), L.phaseBlock(a, 'Movement'), L.phaseBlock(outsider, 'Weapon Attack')], [true, null, null], 'no firing in the Movement Phase; units outside the combat are free');
combat('Weapon Attack');
eq([L.phaseBlock(a, 'Weapon Attack'), !!L.phaseBlock(a, 'Physical Attack')], [null, true], 'weapons yes, physical attacks not yet');
/** A sheet with one button, clicked the way a browser does it. */
const sheet = () => {
  const listeners = [];
  const button = { classes: new Set(), title: '', disabled: false, clicks: 0, classList: { add: (c) => button.classes.add(c) }, closest: (s) => s.includes('.physical-attack') ? button : null, click() { return press(); } };
  const root = { dataset: {}, querySelectorAll: (s) => s.includes('.physical-attack') ? [button] : [], addEventListener: (t, f) => listeners.push(f) };
  const press = async () => { let stopped = false; const all = listeners.map(f => f({ target: button, preventDefault() {}, stopImmediatePropagation() { stopped = true; } })); if (!stopped) button.clicks++; await Promise.all(all); };
  return { root, button, press };
};
let s = sheet();
L.holdToPhases(s.root, a);
eq([s.button.classes.has('mf-off-phase'), s.button.disabled], [true, false], 'the GM sees it dimmed');
await s.press();
eq(s.button.clicks, 1, 'and it goes ahead once they agree');
foundry.applications.api.DialogV2.confirm = async () => false;
await s.press();
eq(s.button.clicks, 1, 'not if they decline');
const gm = game.user;
game.user = { id: 'p', isGM: false };
s = sheet();
L.holdToPhases(s.root, a);
await s.press();
eq([s.button.disabled, s.button.clicks], [true, 0], 'a player can\'t');
game.user = gm;
game.combat = null;

console.log('Critical slots by hand');
const m = mech({ weapons: [{ id: 'g', name: 'Gauss Rifle', location: 'RA', damage: 15 }, { id: 'l', name: 'Medium Laser', location: 'LA', damage: 5 }] });
m.system.critSlots.ra.splice(4, 2, slot('weapon', 'Gauss Rifle', { weaponId: 'g' }), slot('weapon', 'Gauss Rifle', { weaponId: 'g' }));
m.system.critSlots.lt = [slot('heatSink', 'Double Heat Sink 1'), slot('heatSink', 'Double Heat Sink 1'), slot('ammo', 'x')];
const tick = async (loc, i, hit = true) => { const u = C.slotToggleUpdate(m.system, loc, i, hit); if (u) await m.update(u); };
await tick('ct', 0); await tick('ct', 3); await tick('head', 1);
eq([m.system.systemHits.engine, m.system.systemHits.gyro, m.system.systemHits.sensors], [1, 1, 1], 'engine, gyro and sensor slots count as hits');
await tick('ra', 4); await tick('ra', 5);
eq(m.system.weapons[0].destroyed, true, 'a weapon slot destroys the weapon');
await tick('ra', 4, false);
eq(m.system.weapons[0].destroyed, true, 'which stays down while its other slot is hit');
await tick('ra', 5, false);
eq(m.system.weapons[0].destroyed, false, 'and works again after that');
await tick('lt', 0); await tick('lt', 1);
eq(m.system.heatSinks.count, 14, 'a double heat sink is lost once, however many slots it fills');
eq(C.slotToggleUpdate(m.system, 'ct', 0, true), null, 'ticking a slot already hit does nothing');
const says = C.mechDamageEffects(m).join(' | ');
ok(/Engine: \+5 heat/.test(says) && /Gyro: \+2/.test(says) && /Sensors: \+2/.test(says), 'the sheet says what the damage does', says);
await tick('ct', 0, false); await tick('ct', 3, false); await tick('head', 1, false);
eq(C.mechDamageEffects(m), [], 'and nothing once it is taken back');

console.log('A Gauss rifle is hit');
m.system.armor.ra = bar(0, 20);
// Right arm; critical roll 8: one hit, upper row, slot 5; no critical from the blast; the warrior's consciousness roll.
dice.length = 0; dice.push(4, 8, 2, 5, 7, 12);
const boom = await T.resolveDamageAgainst(m, 'front', [1], [], m.name);
ok(boom.explosionLines.some(l => /WEAPON EXPLOSION — Gauss Rifle .*: 4 internal/.test(l)), 'it explodes for 2 a slot', boom.explosionLines.join(' | '));
eq([m.system.structure.ra.value, m.system.weapons[0].destroyed, m.system.pilot.hits], [12, true, 1], 'inside the arm, and hurts the warrior');
eq(dice.length, 0, 'every die used');
eq(['Heavy Gauss Rifle', 'Light Gauss Rifle', 'HAG/30', 'AP Gauss Rifle', 'Medium Laser'].map(name => T.weaponExplosion({ name })), [25, 16, 15, 3, 0], 'by weapon');

console.log('Heat');
const hot = mech({ heat: { value: 4 } });
combat('Heat');
hot.flags = { 'mech-foundry': { fired: { key: 'c:1', list: [{ id: 'x', heat: 20 }] } } };
cards.length = 0;
await T.resolveMechHeat(hot, true);
let card = cards.at(-1).context;
eq([card.made, card.dissipated, card.capacity, card.newHeat], [20, 24, 30, 0], 'the card shows the heat made and what the sinks got rid of');
eq(card.cooling, [{ label: 'Heat sinks (15 double)', value: 30 }], 'and the cooling it had');
canvas.scene = { grid: { units: 'm' }, tokens: [], regions: [{ name: 'lake', polygonTree: { testPoint: () => true }, behaviors: [{ type: 'mech-foundry.terrain', uuid: 'R', system: { terrain: 'water', depth: 2 } }] }] };
const wet = mech();
wet.getActiveTokens = () => [{ center: { x: 0, y: 0 }, document: { elevation: 0, parent: canvas.scene } }];
eq(T.waterCooling(wet), 6, 'deep water cools 6 more');
canvas.scene.regions[0].behaviors[0].system.depth = 1;
eq(T.waterCooling(wet), 0, 'knee-deep water only the sinks in the legs');
wet.system.critSlots.ll[4] = slot('heatSink', 'Double Heat Sink 9');
eq(T.waterCooling(wet), 2, 'one double sink there: 2');
canvas.scene = null;

console.log('A Piloting roll on a card');
combat('Weapon Attack');
const struck = mech();
beginRecording();
dice.length = 0; dice.push(7, 7);
await T.resolveDamageAgainst(struck, 'front', [10, 10], [], struck.name);
const message = { flags: { 'mech-foundry': endRecording() } };
eq(P.psrLine(struck), 'Behemoth: Piloting Skill Roll to avoid falling (20+ damage this phase)', 'it says what the roll is for');
eq(pendingRolls(struck).map(r => r.tn), [6], 'and what it needs');
let html = cardActionsHTML(message);
ok(/to avoid falling/.test(html) && /Roll PSR \(6\+\) to avoid falling/.test(html) && !/disabled/.test(html), 'on the button', html);
dice.push(9);
await rollPendingPSR(struck);
html = cardActionsHTML(message);
ok(/disabled/.test(html) && /PSR rolled/.test(html), 'which is greyed out once rolled', html);
await struck.update({ 'flags.mech-foundry.psr': P.queuePSR(struck, [{ key: 'kicked', label: 'Was kicked', mod: 0 }]) });
ok(/PSR rolled/.test(cardActionsHTML(message)), 'and stays so when another attack calls for a new roll');
eq(messages.length > 0, true, 'the roll was posted');

done('combat flow');
