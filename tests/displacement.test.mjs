/**
 * Physical weapons from the critical slots, and the units that pushes, charges,
 * deaths from above, skids and sideslips move. Run: node tests/displacement.test.mjs
 */
import { readFileSync } from 'node:fs';
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, autoDisplace: true };
game.settings.get = (_s, k) => settings[k] ?? true;
CONFIG.statusEffects = [];

// 10 px a metre: a hex is 300 px. The map is 60 × 60 hexes.
const HEX = 300;
const scene = { id: 's', grid: { size: 10, distance: 1, units: 'm' }, dimensions: { sceneRect: { x: 0, y: 0, width: 60 * HEX, height: 60 * HEX } }, regions: [], tokens: [] };
globalThis.canvas = { scene, grid: { size: 10, distance: 1, measurePath: (p) => ({ distance: Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y) / 10 }) }, tokens: { controlled: [], placeables: [] } };

const phys = await import('../module/helpers/tw-physical.mjs');
const skid = await import('../module/helpers/tw-skid.mjs');
const D = await import('../module/helpers/tw-displace.mjs');
const melee = await import('../module/helpers/tw-melee.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
const relay = await import('../module/helpers/gm-relay.mjs');
const chat = await import('../module/helpers/tw-chat.mjs');
mv.registerMovementTracking();

const L = (v, max = v) => ({ value: v, max });
const mech = (system = {}, name = 'Mech') => {
  const base = templateData('Actor', 'mech');
  for (const k of Object.keys(base.armor)) base.armor[k] = L(40);
  for (const k of Object.keys(base.structure)) base.structure[k] = L(20);
  return new MockDocument({ type: 'mech', name, system: { ...base, tonnage: 50, movement: { walk: 5, jump: 5 }, ...system } });
};
const tank = (movementType = 'tracked', system = {}, name = 'Tank') => {
  const base = templateData('Actor', 'ground_vehicle');
  for (const k of Object.keys(base.armor)) base.armor[k] = L(40);
  return new MockDocument({ type: 'ground_vehicle', name, system: { ...base, movementType, tonnage: 50, structure: L(5), ...system } });
};
let n = 0;
/** Put a unit on the map at a hex column and row (its centre there). */
function place(actor, x, y, { rotation = 0, elevation = 0 } = {}) {
  const doc = new MockDocument({ documentName: 'Token', id: `t${++n}`, uuid: `Scene.s.Token.t${n}`, actor, name: actor.name, parent: scene, width: 1, height: 1, x: x * HEX - 5, y: y * HEX - 5, rotation, elevation });
  doc.options = [];
  const update = doc.update.bind(doc);
  doc.update = async (data, options = {}) => { for (const f of hooks.preUpdateToken ?? []) f(doc, data, options, 'gm'); doc.options.push(options); return update(data); };
  const token = { document: doc, actor, name: actor.name, get center() { return { x: doc.x + 5, y: doc.y + 5 }; } };
  actor.getActiveTokens = () => [token];
  scene.tokens.push(doc);
  return token;
}
const at = (t) => [t.center.x / HEX, t.center.y / HEX].map(v => Math.round(v * 100) / 100);
const clear = () => { scene.tokens = []; scene.regions = []; dice.length = 0; messages.length = 0; warnings.length = 0; };
const region = (x0, y0, x1, y1, system) => {
  const r = { name: system.terrain, parent: scene, polygonTree: { testPoint: p => p.x >= x0 * HEX && p.x < x1 * HEX && p.y >= y0 * HEX && p.y < y1 * HEX } };
  r.behaviors = [new MockDocument({ documentName: 'RegionBehavior', uuid: `RB.${++n}`, type: 'mech-foundry.terrain', parent: r, system: { terrain: 'clear', level: 0, damage: 0, ...system } })];
  scene.regions.push(r);
  return r;
};
const combat = () => { game.combat = { id: 'C', round: 1, started: true, phaseName: 'Physical Attack', combatants: [], getFlag: () => null }; };
const attack = (a, t, type, more = {}) => phys.resolvePhysicalAttack(a, t, { type, piloting: 5, auto: [], terrain: {}, other: 0, direction: 'front', hexes: 4, levelDiff: null, ...more });
const psr = (a) => (a.flags['mech-foundry']?.psr?.reasons ?? []).map(r => r.key);
const slots = (...names) => names.map(name => ({ type: 'equipment', name, hit: false }));

console.log('Physical weapons a unit carries');
{
  combat();
  const arm = ['Shoulder', 'Upper Arm Actuator', 'Lower Arm Actuator', 'Hand Actuator'].map(name => ({ type: 'actuator', name, hit: false }));
  const a = mech({ tonnage: 45, critSlots: { ra: [...arm, ...slots('Hatchet', 'Hatchet', 'Hatchet')], la: [...arm, ...slots('ISClaw')], lt: slots('Mining Drill (R)'), ll: slots('Talons'), rl: slots('Talons') } }, 'Hatchetman');
  eq(melee.carriedMelee(a).map(m => [m.key, m.loc, m.works]), [['hatchet', 'ra', true], ['miningDrill', 'lt', true]], 'a hatchet in the right arm and a drill in the torso');
  eq(['Sword', 'IS Lance', 'ISLargeVibroblade', 'MiningDrill', 'Heavy-Duty Pile Driver', 'ISClaw', 'Vibrosword', 'Medium Laser', 'Combine', 'CLSword'].map(melee.meleeKind),
    ['sword', 'lance', 'vibroLarge', 'miningDrill', 'pileDriver', 'claw', '', '', 'combine', 'sword'], 'MegaMek names are read');
  eq([phys.physicalDamage(a, 'punchL'), phys.physicalDamage(a, 'punchR'), phys.physicalDamage(a, 'kick'), phys.physicalDamage(a, 'weapon', { weaponKey: 'hatchet' })], [7, 5, 14, 9], 'claw, fist, taloned kick and hatchet');
  eq(phys.actuatorEffects(a, 'punchL').mods, [{ label: 'Claw', value: 1 }], 'a claw punches at +1');
  const up = mech();
  eq(phys.physicalBlock(a, 'weapon', { arm: 'lt', weaponKey: 'miningDrill', target: up }), null, 'a torso drill needs no arm');
  a.system.critSlots.ra[5].hit = true;
  ok(/hatchet in the RA is destroyed/.test(phys.physicalBlock(a, 'weapon', { arm: 'ra', weaponKey: 'hatchet', target: up })), 'a hit slot puts the hatchet out of action');
}

console.log('The window');
{
  clear(); combat();
  const arm = ['Shoulder', 'Upper Arm Actuator', 'Lower Arm Actuator', 'Hand Actuator'].map(name => ({ type: 'actuator', name, hit: false }));
  const a = mech({ tonnage: 45, critSlots: { ra: [...arm, ...slots('Hatchet')], la: [...arm, ...slots('Sword')] } }, 'Hatchetman');
  a.system.critSlots.la[4].hit = true;
  const b = mech();
  place(a, 10, 10); const tb = place(b, 10, 9);
  game.user.targets = new Set([tb]);
  let shown = null;
  foundry.applications.api.DialogV2.wait = async (o) => { shown = o; return null; };
  await phys.physicalAttack(a);
  ok(/<option value="weapon:hatchet:ra" selected>Hatchet — Right Arm \(−1\)/.test(shown.content), 'the hatchet is offered first and picked', shown.content.match(/<select name="type">.{0,300}/)?.[0]);
  ok(/value="weapon:sword:la" disabled title="The sword in the LA is destroyed\."/.test(shown.content), 'the broken sword is greyed out, with the reason');
  ok(/value="dfa" disabled/.test(shown.content), 'and so is a death from above without a jump');
  const fields = Object.fromEntries(['piloting', 'hexes', 'lightWoods', 'heavyWoods', 'other'].map(k => [k, { value: k === 'piloting' ? '5' : '0' }]));
  Object.assign(fields, { type: { value: 'weapon:hatchet:ra' }, weaponKey: { value: 'backhoe' }, arm: { value: 'la' }, targetWoods: { value: 'none' }, partialCover: { checked: false }, direction: { value: 'front' }, ignoreArc: { checked: false } });
  const r = shown.buttons[0].callback(null, { form: { elements: fields } });
  eq([r.type, r.weaponKey, r.arm], ['weapon', 'hatchet', 'ra'], 'and is what is swung');
  ok(/Needs <b>4\+<\/b> \(92%\) · <b>9<\/b> damage/.test(phys.physicalPreview(a, tb, r)), 'the line under it tells the odds and damage', phys.physicalPreview(a, tb, r));
  dice.push(4, 7);
  const hit = await phys.resolvePhysicalAttack(a, tb, r);
  eq([hit.hit, b.system.armor.ct.value], [true, 31], 'a 4 hits for 9');
  game.user.targets = new Set();
}

console.log('Weapons with a sting in the tail');
{
  clear(); combat();
  const a = mech({ tonnage: 60 }), b = mech();
  const tb = place(b, 10, 9); place(a, 10, 10);
  dice.push(2, 7);
  await attack(a, tb, 'weapon', { weaponKey: 'flail', arm: 'ra' });
  eq([b.system.armor.ct.value, a.system.armor.ct.value, psr(a)], [40, 35, ['selfHit']], 'a 2 with a flail strikes its owner for half');
  const c = mech({ tonnage: 60 }); place(c, 10, 10);
  dice.push(3);
  await attack(c, tb, 'weapon', { weaponKey: 'mace', arm: 'ra' });
  eq(psr(c), [], 'missing with a mace costs nothing more');
  const v = mech(); place(v, 10, 10);
  dice.push(12, 7);
  await attack(v, tb, 'weapon', { weaponKey: 'vibroLarge', arm: 'ra' });
  eq([b.system.armor.ct.value, melee.physicalHeat(v, 'C:1')], [26, 7], 'a large vibroblade does 14 and makes 7 heat');
}

console.log('Pushes');
{
  clear(); combat();
  const a = mech({}, 'Atlas'), b = mech({}, 'Locust');
  const ta = place(a, 10, 10), tb = place(b, 10, 9, { rotation: 60 });
  dice.push(12);
  const r = await attack(a, tb, 'push');
  eq([at(tb), at(ta), tb.document.rotation], [[10, 8], [10, 9], 60], 'the target goes one hex straight back, the attacker follows; facings stay');
  ok(r.notes.some(x => /pushed one hex north; Atlas moves into its place/.test(x)), 'the card says so', r.notes.join('|'));
  eq([psr(b), mv.movedThisTurn(b).hexes, mv.mayMoveOutOfPhase(b)], [['pushed'], 0, false], 'it owes a roll, spent no MP and needs no further move');
  ok(tb.document.options.every(o => o.mfSystem && o.mfDisplaced), "and the move isn't the unit's own");
  const message = messages.at(-1);
  await chat.undoCard(new MockDocument({ documentName: 'ChatMessage', uuid: 'ChatMessage.1', flags: message.flags }));
  eq([at(tb), at(ta), psr(b)], [[10, 9], [10, 10], []], 'Undo puts both back');

  // The edge of the map.
  clear();
  const tc = place(mech({}, 'C'), 10, 1), td = place(mech({}, 'D'), 10, 0.5);
  dice.push(12);
  const e = await attack(tc.actor, td, 'push');
  eq([at(td), at(tc), psr(td.actor)], [[10, 0.5], [10, 1], ['pushed']], 'nobody is pushed off the map, but the roll is still owed');
  ok(e.notes.some(x => /can't be displaced \(the edge of the map\)/.test(x)), 'and the card says why');

  // Dominoes.
  clear();
  const p1 = place(mech({}, 'P'), 10, 10), p2 = place(mech({}, 'Q'), 10, 9), p3 = place(mech({}, 'R'), 10, 8), i = place(new MockDocument({ type: 'infantry', name: 'Platoon', system: { ...templateData('Actor', 'infantry'), troopers: L(20) } }), 10, 7);
  dice.push(12);
  await attack(p1.actor, p2, 'push');
  eq([at(p2), at(p3), psr(p3.actor), at(i)], [[10, 8], [10, 7], ['domino'], [10, 7]], "a 'Mech in the way is pushed on and rolls too; infantry shares the hex");

  // A setting turns it off.
  clear();
  settings.autoDisplace = false;
  const o1 = place(mech(), 10, 10), o2 = place(mech(), 10, 9);
  dice.push(12);
  const off = await attack(o1.actor, o2, 'push');
  eq([at(o2), mv.mayMoveOutOfPhase(o2.actor), off.notes.some(x => /move both tokens/.test(x))], [[10, 9], true, true], 'with the setting off the players move them');
  settings.autoDisplace = true;
}

console.log('Terrain');
{
  clear(); combat();
  region(0, 0, 20, 8.5, { terrain: 'clear', level: 3 });
  const a = place(mech(), 10, 10), b = place(mech({}, 'B'), 10, 9);
  dice.push(12);
  const r = await attack(a.actor, b, 'push', { levelDiff: 0 });
  ok(at(b)[1] === 9 && r.notes.some(x => /ground 3 levels higher/.test(x)), 'nobody is pushed up a cliff', r.notes.join('|'));

  clear();
  region(0, 0, 20, 8.5, { terrain: 'clear', level: -2 });
  const c = place(mech(), 10, 10), d = place(mech({}, 'D'), 10, 9);
  dice.push(12, 2, 7, 7, 7, 12); // push; the fall: on its front, three groups, the warrior
  await attack(c.actor, d, 'push', { levelDiff: 0 });
  eq([at(d), d.actor.system.conditions.prone, d.actor.system.armor.ct.value], [[10, 8], true, 25], 'over a ledge: it falls 2 levels, 5 × 3 damage');

  clear();
  region(0, 0, 20, 8.5, { terrain: 'water', depth: 1 });
  const e = place(mech(), 10, 10), f = place(mech({}, 'F'), 10, 9);
  dice.push(12);
  await attack(e.actor, f, 'push', { levelDiff: 0 });
  eq([at(f), psr(f.actor)], [[10, 8], ['pushed']], 'into water: no second roll (only running or jumping into it calls for one)');
}

console.log('Narrow terrain on the way (no hexes)');
{
  const push = async (setup, type = 'mech', sys = {}) => {
    clear(); combat(); setup();
    const a = place(mech({}, 'A'), 10, 10), b = place(type === 'mech' ? mech(sys, 'B') : tank(type, sys, 'B'), 10, 9);
    dice.push(12, 1, 7, 7, 7, 12);
    const r = await attack(a.actor, b, type === 'mech' ? 'push' : 'charge', { levelDiff: 0 });
    return { a, b, r };
  };
  // Strips 3 m wide, 15 m behind the target: the spot 30 m back is clear ground.
  const strip = (system) => () => region(0, 8.45, 20, 8.55, system);
  let t = await push(strip({ terrain: 'clear', level: 3 }));
  ok(at(t.b)[1] === 9 && t.r.notes.some(x => /ground 3 levels higher/.test(x)), 'a thin ridge stops a push');
  t = await push(strip({ terrain: 'clear', level: -2 }));
  eq([at(t.b), t.b.actor.system.conditions.prone], [[10, 8.5], true], 'a ditch catches the target, which falls in');
  t = await push(strip({ terrain: 'water', depth: 1 }));
  eq([at(t.b), psr(t.b.actor)], [[10, 8], ['pushed']], 'through a stream: it ends up on the far bank');
  clear(); combat();
  region(0, 8.45, 20, 8.55, { terrain: 'building', buildingClass: 'light', height: 2, cf: 15 });
  const map = D.mapOf(place(mech(), 1, 1).document), bt = place(mech(), 10, 9);
  eq(D.canEnter(bt.actor, bt.document, bt.center, { x: 3000, y: 2400 }, map).walls.map(w => w.entering), [true, false], 'a thin building: in through one wall and out through the other');

  clear();
  region(12.4, 0, 12.5, 60, { terrain: 'clear', level: 2 });
  const s = place(tank('tracked', {}, 'Rhino'), 10, 20);
  dice.push(2, 7, 2);
  let r = await skid.skidCheck(s.actor, { hexes: 8, heading: 90 });
  ok(at(s)[0] > 12.3 && at(s)[0] < 12.4 && r.notes.some(x => /higher ground/.test(x)), 'a skid stops at a thin wall between two steps', JSON.stringify(at(s)));

  clear();
  const e = place(tank('tracked', {}, 'Rhino'), 10, 20), v = place(mech({}, 'Victim'), 11.5, 20.3);
  dice.push(2, 12, 1, 1, 1, 1, 7, 7, 7, 7, 7, 7);
  r = await skid.skidCheck(e.actor, { hexes: 8, heading: 90 });
  eq([at(e), at(v)], [[11.5, 20.3], [12.5, 20.3]], 'and a unit between two steps is struck');

  // Any angle, and a neighbour closer than a hex behind the target.
  clear();
  const p = place(mech(), 10, 10), q = place(mech({}, 'Q'), 10.6, 10.8), near = place(mech({}, 'Near'), 10.9, 11.2);
  dice.push(12);
  await attack(p.actor, q, 'push');
  eq([at(q), at(p), at(near)], [[11.2, 11.6], [10.6, 10.8], [11.8, 12.4]], "30 m along the very line it was struck; the 'Mech behind it is moved clear");
}

console.log('Reach');
{
  clear(); combat();
  const a = place(mech(), 10, 10), b = place(mech({}, 'Far'), 10, 7);
  eq([phys.reachBlock(a.actor, b), phys.reachBlock(a.actor, place(mech(), 10.7, 10.7))], ['Far is 90 m away: physical attacks reach 30 m.', null], '30 m from centre to centre, at any angle');
  const gm = game.user;
  game.user = { id: 'p', isGM: false };
  eq([await attack(a.actor, b, 'punchL', { ignoreReach: true }), warnings.at(-1)], [null, 'Far is 90 m away: physical attacks reach 30 m.'], 'a player is refused');
  game.user = gm;
  eq(await attack(a.actor, b, 'punchL'), null, 'so is the GM');
  dice.push(12, 3);
  const r = await attack(a.actor, b, 'punchL', { ignoreReach: true });
  ok(r?.hit, 'who can let it stand');
  ok(/90 m away/.test(phys.physicalPreview(a.actor, b, { type: 'punchL', piloting: 5, auto: [], terrain: {}, other: 0 })), 'the window says it before the roll');
}

console.log('Charges and deaths from above');
{
  clear(); combat();
  const a = place(mech({}, 'A'), 10, 10), b = place(mech({}, 'B'), 11, 10);
  dice.push(12, 7, 7, 7, 7, 7, 7, 7);
  await attack(a.actor, b, 'charge');
  eq([at(b), at(a), b.actor.system.armor.ct.value, a.actor.system.armor.ct.value], [[12, 10], [11, 10], 10, 35], 'a charge drives the target on and takes its hex: 50 tons ÷ 5 × (2 for 5 hexes + 1) = 30 damage out, 5 back');
  eq([psr(b.actor), psr(a.actor)], [['charged', 'dmg20'], ['charging']], 'both roll');

  clear();
  const c = place(mech({}, 'C'), 10, 10), d = place(mech(), 10, 9);
  dice.push(2);
  await attack(c.actor, d, 'charge');
  eq([at(d), at(c), mv.mayMoveOutOfPhase(c.actor)], [[10, 9], [10, 10], false], 'missed: both stay where they are');
  clear();
  const c2 = place(tank('tracked', {}, 'C2'), 10, 10), d2 = place(mech(), 10, 9);
  dice.push(2, 1);
  await attack(c2.actor, d2, 'charge');
  eq([at(d2), at(c2), mv.mayMoveOutOfPhase(c2.actor)], [[10, 9], [10.87, 9.5], true], 'a vehicle that misses runs past on one side, or the other if the player likes');
  clear();
  region(0, 0, 10, 20, { terrain: 'clear', level: 1 });
  const g = place(tank('tracked', {}, 'G'), 10.2, 10), h = place(mech(), 10.2, 9);
  dice.push(2);
  await attack(g.actor, h, 'charge', { levelDiff: 0 });
  ok(at(g)[0] < 10, 'the higher side first');

  clear();
  const e = place(mech({}, 'E'), 10, 10), f = place(mech(), 10, 9), wall = place(mech(), 10, 8);
  e.actor.flags = { 'mech-foundry': { moved: { key: 'C:1', hexes: 3, meters: 90, mode: 'jumped', modeSet: true } } };
  dice.push(2);
  dice.push(1, 7, 7, 7, 12);
  await attack(e.actor, f, 'dfa');
  eq([at(e), at(f), at(wall), mv.mayMoveOutOfPhase(f.actor)], [[10, 9], [10.87, 8.5], [10, 8], true], 'a missed death from above: the target steps aside, avoiding others, and may choose again');
}

console.log("A player's push");
{
  clear(); combat();
  const a = place(mech(), 10, 10), b = place(mech({}, 'B'), 10, 9);
  const gm = game.user, player = { id: 'p', isGM: false, active: true };
  game.users.push(player); game.users.activeGM = gm;
  a.document.isOwner = a.actor.isOwner = true;
  b.document.isOwner = b.actor.isOwner = false;
  const who = async (fn, u) => { const was = game.user; game.user = u; try { return await fn(); } finally { game.user = was; } };
  // The GM's client handles each request; its answer reaches the player's afterwards.
  const seen = [], replies = [];
  game.socket.emit = (_c, data) => {
    if (data.eventType !== 'gmRelayRequest') { replies.push(data); return; }
    seen.push(data.op);
    queueMicrotask(async () => { await who(() => relay.onMessage(data), gm); game.user = player; for (const x of replies.splice(0)) relay.onMessage(x); });
  };
  dice.push(12);
  await who(() => attack(a.actor, b, 'push'), player);
  eq([at(b), seen.includes('displace')], [[10, 8], true], "the GM's client moves the other unit");
  const req = (payload) => new Promise(res => { game.socket.emit = (_c, d) => res(d); who(() => relay.onMessage({ eventType: 'gmRelayRequest', op: 'displace', gmId: gm.id, userId: 'p', requestId: 'x', payload }), gm); });
  eq([(await req({ uuid: b.document.uuid, x: 9000, y: 9000 })).ok, (await req({ uuid: a.actor.uuid, x: 1, y: 1 })).ok, (await req({ uuid: b.document.uuid, x: 'a', y: 1 })).ok], [false, false, false], 'but no further than a displacement goes, and only tokens');
  game.user = gm; game.users.pop();
}

console.log('Skids');
{
  clear(); combat();
  eq([await skid.skidCheck(place(mech(), 5, 5).actor, { hexes: 6 }), /only ground vehicles/.test(warnings.at(-1))], [null, true], "a 'Mech doesn't skid");
  const a = place(tank('tracked', {}, 'Runner'), 10, 20);
  a.actor.flags = { 'mech-foundry': { moved: { key: 'C:1', meters: 180, hexes: 6, mode: 'ran', modeSet: true, log: [{ id: 'x', token: 't', heading: 90, meters: 180 }] } } };
  dice.push(2, 2); // fails; motive damage
  let r = await skid.skidCheck(a.actor, { hexes: 6 });
  eq(at(a), [13, 20], 'a flanking tank slides 3 hexes the way it was going');
  ok(r.notes.some(x => /skids east, up to 3 hexes/.test(x)), 'says the card', r.notes.join('|'));

  clear();
  region(12, 0, 60, 60, { terrain: 'clear', level: 1 });
  const b = place(tank('wheeled', {}, 'Truck'), 10, 20);
  dice.push(2, 7, 2); // the check, the bump, motive damage
  r = await skid.skidCheck(b.actor, { hexes: 8, heading: 90 });
  eq([at(b), b.actor.system.armor.front.value + b.actor.system.armor.right.value + b.actor.system.armor.left.value], [[11.95, 20], 117], 'higher ground stops it, right in front of it: 50 t / 20 = 3 damage');

  clear();
  const c = place(tank('tracked', {}, 'Rhino'), 10, 20), d = place(mech({}, 'Victim'), 12, 20);
  dice.push(2, 12, 1, 1, 1, 1, 7, 7, 7, 7, 7, 7);
  r = await skid.skidCheck(c.actor, { hexes: 8, heading: 90 });
  eq([at(c), at(d)], [[12, 20], [13, 20]], 'a unit in the way is struck and knocked on; the skid ends in its place');
  ok(psr(d.actor).includes('charged') && r.results.length === 2, 'as by a charge', JSON.stringify(psr(d.actor)));

  clear();
  region(11.5, 0, 13, 60, { terrain: 'lightWoods' });
  const e = place(tank('tracked', {}, 'Rhino'), 10, 20);
  dice.push(2, 2);
  await skid.skidCheck(e.actor, { hexes: 7, heading: 90 });
  eq(at(e), [13, 20], 'light woods take a hex off the slide');

  clear();
  const barn = region(11.5, 19, 14, 21, { terrain: 'building', buildingClass: 'medium', height: 2, cf: 40 });
  const g = place(tank('tracked', {}, 'Rhino'), 10, 20);
  dice.push(2, 7, 2);
  r = await skid.skidCheck(g.actor, { hexes: 6, heading: 90 });
  eq([at(g), barn.behaviors[0].system.damage, g.actor.system.armor.front.value + g.actor.system.armor.right.value + g.actor.system.armor.left.value], [[12, 20], 30, 116], 'into a building: 5 × 6 = 30 to it, a tenth of its CF back, and there it stops');

  clear();
  const edge = place(tank('tracked', {}, 'Rhino'), 58.5, 20);
  dice.length = 0;
  dice.push(2, 2);
  r = await skid.skidCheck(edge.actor, { hexes: 8, heading: 90 });
  eq([at(edge), r.notes.includes('Stops at the edge of the map.')], [[59.5, 20], true], 'it stops at the edge of the map');
}

console.log('Sideslips');
{
  clear(); combat();
  const h = place(tank('hover', {}, 'Hover'), 10, 20);
  h.actor.flags = { 'mech-foundry': { moved: { key: 'C:1', meters: 240, hexes: 8, mode: 'ran', modeSet: true, log: [{ id: 'x', token: 't', heading: 0, meters: 240 }] } } };
  dice.push(3);
  const r = await skid.sideslipCheck(h.actor, { hexes: 8 });
  const slip = r.res.tn - 3;
  eq([at(h), mv.movedThisTurn(h.actor).hexes], [[10, 20 - slip], 8 + slip], `a hovercraft slips ${slip} on its old course; the hexes count`);

  clear();
  region(0, 0, 60, 18.5, { terrain: 'heavyWoods' });
  const v = place(tank('vtol', { elevation: 2 }, 'Warrior'), 10, 20);
  dice.push(2, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7);
  const s = await skid.sideslipCheck(v.actor, { hexes: 4, heading: 0 });
  eq([at(v), s.crash], [[10, 18.52], { hexes: 6, side: 'front' }], 'a VTOL slipping into the treetops crashes');
  ok(messages.length >= 2 && !!v.actor.flags['mech-foundry'].crashed, 'on a card of its own');
}

ok(/autoDisplace/.test(readFileSync(new URL('../module/mech-foundry.mjs', import.meta.url), 'utf8')), 'the setting is registered');
done('displacement');
