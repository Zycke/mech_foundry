/**
 * Phases, rounds and physical attacks: Next Turn on the last combatant, whose
 * client does the writes, end-of-movement rolls, the round summary's buttons,
 * physical attack limits, falls, buildings, status syncing.
 * Run: node tests/turn-phases.test.mjs
 */
import { MockDocument, checks, dice, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();

const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
game.settings.get = (scope, key) => key === 'tokenFacingOffset' ? 0 : true;
CONFIG.statusEffects = [];
const measurePath = (p) => ({ distance: Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y) / 10 });
globalThis.canvas = { scene: { grid: { units: 'm' }, regions: [], tokens: [] }, grid: { size: 10, distance: 1, measurePath }, tokens: { controlled: [], placeables: [] } };

const gm = game.user, player = { id: 'player', isGM: false, active: true };
game.users.push(player);
game.users.get = (id) => game.users.find(u => u.id === id);

/* Foundry's Combat: nextTurn / nextRound as in core; round events run on the GM's client after the update. */
globalThis.Combatant = class {};
globalThis.Combat = class {
  constructor(combatants, { round = 1, phase = 1, turn = 0 } = {}) {
    Object.assign(this, { id: 'C', round, turn, started: true, settings: { skipDefeated: false }, flags: { 'mech-foundry': { phase } }, resets: 0 });
    this.combatants = Object.assign(combatants.map((c, i) => ({ id: `c${i}`, initiative: 5, isDefeated: false, ...c })), { get(id) { return this.find(c => c.id === id); } });
    game.combat = this;
    game.combats = { get: (id) => id === this.id ? this : undefined };
  }
  get turns() { return this.combatants; }
  get combatant() { return this.turns[this.turn]; }
  getFlag(s, k) { return this.flags[s]?.[k]; }
  setFlag(s, k, v) { return this.update({ [`flags.${s}.${k}`]: v }); }
  async update(data) {
    if (!game.user.isGM && Object.keys(data).some(k => !['round', 'turn'].includes(k))) throw new Error('User lacks permission to update Combat');
    for (const [k, v] of Object.entries(data)) foundry.utils.setProperty(this, k, v);
    if ('round' in data) await asGM(() => this._onStartRound({ round: this.round, skipped: false }));
  }
  async _onStartRound() {}
  async resetAll() { if (!game.user.isGM) throw new Error('User lacks permission to update Combatant'); this.resets++; }
  async updateEmbeddedDocuments(_t, list) { for (const { _id, ...d } of list) { const c = this.combatants.get(_id); for (const [k, v] of Object.entries(d)) foundry.utils.setProperty(c, k, v); } }
  async rollInitiative(ids) { this.rolled = ids; for (const c of this.combatants) if (ids.includes(c.id)) c.initiative = 7; }
  async nextRound() { await this.update({ round: this.round + 1, turn: 0 }); return this; }
  async previousRound() { this.round--; }
  async nextTurn() { if (this.turn + 1 >= this.turns.length) return this.nextRound(); await this.update({ turn: this.turn + 1 }); return this; }
};
async function asGM(fn) { const was = game.user; game.user = gm; try { return await fn(); } finally { game.user = was; } }

const { MechFoundryCombat } = await import('../module/documents/combat.mjs');
const relay = await import('../module/helpers/gm-relay.mjs');
const phys = await import('../module/helpers/tw-physical.mjs');
const round = await import('../module/helpers/tw-round.mjs');
const falls = await import('../module/helpers/tw-falls.mjs');
const bld = await import('../module/helpers/tw-buildings.mjs');
const shield = await import('../module/helpers/tw-shield.mjs');
const terrain = await import('../module/helpers/tw-terrain.mjs');
const status = await import('../module/helpers/tw-status.mjs');
status.registerUnitStatuses();

/* The socket: a player's request is handled on the GM's client, the answer comes back to the player's. */
game.socket.emit = (channel, data) => {
  if (data.eventType === 'gmRelayRequest') asGM(async () => { await relay.onMessage(data); for (let i = 0; i < 20; i++) await null; }); // (the phase change goes on after its answer)
  else { const was = game.user; game.user = game.users.get(data.userId); relay.onMessage(data); game.user = was; }
};

const wait = async (n = 60) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const unit = (type, system = {}, over = {}) => new MockDocument({ name: type, type, testUserPermission: (u) => u.isGM || !!over.players, ...over,
  system: { tonnage: 50, movement: { walk: 5, jump: 0 }, heat: { value: 0 }, systemHits: {}, structure: {}, armor: {}, critSlots: {}, conditions: {}, pilot: { piloting: 5 }, weapons: [], ...system } });
const state = (c) => [c.round, c.phaseName, c.turn];

const asPlayer = async (fn) => { game.user = player; let err = null; try { await fn(); } catch (e) { err = e.message; } await wait(); game.user = gm; return err; };

console.log('Next Turn');
{
  let c = new MechFoundryCombat([{ actor: unit('mech') }, { actor: unit('mech') }], { turn: 0 });
  await c.nextTurn();
  eq(state(c), [1, 'Movement', 1], 'the next combatant acts in the same phase');
  await c.nextTurn();
  eq(state(c), [1, 'Weapon Attack', 0], 'after the last one: the next phase, from the first combatant');
  c = new MechFoundryCombat([{ actor: unit('mech') }, { actor: unit('mech'), isDefeated: true }], { turn: 0 });
  c.settings.skipDefeated = true;
  await c.nextTurn();
  eq(state(c), [1, 'Weapon Attack', 0], 'defeated combatants are skipped when the tracker skips them');
  c = new MechFoundryCombat([{ actor: unit('mech'), isDefeated: true }, { actor: unit('mech') }, { actor: unit('mech') }], { turn: 2 });
  c.settings.skipDefeated = true;
  await c.nextTurn();
  eq(state(c), [1, 'Weapon Attack', 1], 'and the phase starts with the first one still standing');
  c = new MechFoundryCombat([{ actor: unit('mech') }], { phase: 5 });
  await c.nextTurn();
  eq([...state(c), c.resets], [2, 'Movement', 0, 0], 'after the End Phase: the next round starts with Movement, initiative kept');
  c = new MechFoundryCombat([{ actor: new MockDocument({ type: 'character', system: {} }) }], { phase: 0 });
  await c.nextTurn();
  eq(state(c), [2, 'Initiative', 0], 'a characters-only fight goes to the next round as before');
  c = new MechFoundryCombat([{ actor: unit('mech') }, { actor: unit('mech'), initiative: null }], { phase: 0, turn: 1 });
  await c.nextPhase();
  eq([state(c), c.rolled], [[1, 'Movement', 0], ['c1']], 'leaving the Initiative Phase rolls for whoever has none');
  c = new MechFoundryCombat([{ actor: unit('mech') }], { round: 2, phase: 1 });
  await c.previousPhase();
  eq(state(c), [1, 'End', 0], 'stepping back from round 2 goes to the End Phase of round 1');
  c = new MechFoundryCombat([{ actor: unit('mech') }, { actor: unit('mech') }], { phase: 1 });
  await Promise.all([c.nextPhase(), c.nextPhase()]);
  eq(state(c)[1], 'Weapon Attack', 'a double click on Next Phase moves one phase');
}
console.log('A player ends the last turn');
{
  warnings.length = 0;
  const mine = () => unit('mech', {}, { players: true });
  const theirs = (phase, actor = mine()) => new MechFoundryCombat([{ actor: unit('mech') }, { actor }], { phase, turn: 1 });
  let c = theirs(1);
  eq([await asPlayer(() => c.nextTurn()), state(c)], [null, [1, 'Weapon Attack', 0]], "the GM's client moves to the next phase");
  c = theirs(5);
  eq([await asPlayer(() => c.nextTurn()), state(c), c.resets], [null, [2, 'Movement', 0], 0], 'and to the next round after the End Phase');
  c = theirs(1, unit('mech'));
  await asPlayer(() => c.nextTurn());
  eq([state(c), warnings.length], [[1, 'Movement', 1], 1], "not on someone else's turn");
  warnings.length = 0;
  c = theirs(1);
  game.users.activeGM = null; gm.active = false;
  await asPlayer(() => c.nextTurn());
  game.users.activeGM = gm; gm.active = true;
  eq([state(c), warnings.length], [[1, 'Movement', 1], 1], 'with no GM online: nothing changes and the player is told');
}

console.log('End-of-movement rolls');
{
  const a = unit('mech', { critSlots: { ll: [{ type: 'actuator', name: 'Hip', hit: true }] } });
  a.flags = { 'mech-foundry': { moved: { key: 'C:1', hexes: 4, meters: 120, mode: 'ran', modeSet: true } } };
  const c = new MechFoundryCombat([{ actor: a }]);
  await c.nextPhase(); await c.previousPhase(); await c.nextPhase();
  eq(a.flags['mech-foundry'].psr.reasons.length, 1, 'stepping back and forward again queues the roll once');
}

console.log('Round summary');
{
  const [a, b] = [unit('mech', {}, { id: 'same', uuid: 'T.1', name: 'Locust 1' }), unit('mech', {}, { id: 'same', uuid: 'T.2', name: 'Locust 2' })];
  for (const u of [a, b]) u.flags = { 'mech-foundry': { moved: { key: 'C:1', hexes: 20, meters: 600, mode: 'ran', modeSet: true }, psr: { reasons: [{ label: 'Was kicked' }] } } };
  const c = new MechFoundryCombat([{ actor: a }, { actor: b }], { phase: 5 });
  const roll = round.roundSummary(c, []).todo.filter(t => t.action === 'roll');
  eq(roll.map(t => c.combatants.get(t.combatantId)?.actor.name), ['Locust 1', 'Locust 2'], 'each button names its own token of a shared actor');
  await round.acknowledge(c, 'c0');
  eq(round.roundSummary(c, []).todo.filter(t => t.action === 'ack').map(t => t.combatantId), ['c1'], 'dismissing one leaves the other');
  const d = new MechFoundryCombat([{ actor: a }], { phase: 5 });
  await round.acknowledge(d, 'same'); // the actor id, as before
  eq(round.roundSummary(d, []).todo.filter(t => t.action === 'ack').length, 0, 'a dismissal by actor id still works');
}

console.log('Physical attacks');
{
  new MechFoundryCombat([{ actor: unit('mech') }], { phase: 3 });
  const arm = (names) => names.map(name => ({ type: 'actuator', name }));
  const full = ['Shoulder', 'Upper Arm Actuator', 'Lower Arm Actuator', 'Hand Actuator'];
  const a = unit('mech', { weapons: [{ id: 'l', location: 'LL' }, { id: 'r', location: 'Right Leg' }], critSlots: { la: arm(full), ra: arm(full.slice(0, 2)) } });
  const prone = unit('mech', { conditions: { prone: true } }), up = unit('mech');
  const block = (type, target, levelDiff = 0, more = {}) => !!phys.physicalBlock(a, type, { target, levelDiff, ...more });
  eq([block('punchL', prone), block('punchL', prone, 1), block('punchL', up)], [true, false, false], "a prone 'Mech is punched only from a level below");
  eq([block('club', unit('mech', { conditions: { prone: true } })), block('kick', prone), block('kick', prone, -1), block('kick', up, -1)], [true, false, true, false], 'and kicked only on the same level (no club in hand)');
  ok(/prone/i.test(phys.physicalBlock(a, 'push', { target: prone }) ?? ''), 'and never pushed');
  const why = (type) => /can't make physical attacks on another/.test(phys.physicalBlock(prone, type, { target: up, arm: 'ra', weaponKey: 'hatchet' }) ?? '');
  eq(['kick', 'club', 'push', 'weapon', 'punchL'].map(why), [true, true, true, true, true], "a prone 'Mech attacks no other 'Mech");
  eq(phys.physicalBlock(prone, 'punchL', { target: unit('ground_vehicle'), levelDiff: 1 }), null, 'but it can punch a vehicle');
  a.flags = { 'mech-foundry': { fired: { key: 'C:1', list: [{ id: 'l', heat: 3 }] } } };
  eq(block('kick', up), false, 'one leg fired: the other can kick');
  a.flags = { 'mech-foundry': { fired: { key: 'C:1', list: [{ id: 'l', heat: 3 }, { id: 'r', heat: 3 }] } } };
  eq(block('kick', up), true, 'both legs fired: no kick');
  a.flags = {};
  const eff = phys.actuatorEffects(a, 'punchR');
  eq([eff.mods.reduce((t, m) => t + m.value, 0), eff.halvings], [3, 1], 'an arm built without a lower arm and hand punches at +3 and half damage');
  eq(phys.actuatorEffects(a, 'punchL'), { mods: [], halvings: 0 }, 'a complete arm is unaffected');
  eq(phys.actuatorEffects(unit('mech'), 'punchR'), { mods: [], halvings: 0 }, 'an arm with no critical slots recorded counts as complete');
  eq(['hatchet', 'chainsaw'].map(weaponKey => block('weapon', up, 0, { arm: 'ra', weaponKey })), [false, false], 'built without a hand: hatchet and chainsaw work all the same');
}

console.log('Falls');
{
  const a = unit('mech', { armor: {}, structure: {} });
  const doc = { isOwner: true, rotation: 0, async update(d) { Object.assign(this, d); } };
  a.getActiveTokens = () => [{ document: doc }];
  dice.push(2, 8); // 2: on its front; the warrior passes
  a.system.tonnage = 0;
  const f = await falls.resolveFall(a, {});
  eq([doc.rotation, f.location], [0, 'Front'], 'a fall leaves its facing alone');
  dice.push(1, 8);
  eq((await falls.resolveFall(a, {})).location, 'Rear', 'and is on its back on a 1');
  dice.length = 0;
}

console.log('Buildings');
{
  const poly = (x0, y0, x1, y1) => ({ points: [x0, y0, x1, y0, x1, y1, x0, y1] });
  const region = (x0, y0, x1, y1, system) => ({ name: 'Barracks', parent: canvas.scene, shapes: [{ type: 'rectangle', x: x0, y: y0, width: x1 - x0, height: y1 - y0 }],
    polygonTree: { polygons: [poly(x0, y0, x1, y1)], testPoint: p => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 },
    behaviors: [new MockDocument({ documentName: 'RegionBehavior', uuid: `RB.${x0}`, type: 'mech-foundry.terrain', system: { terrain: 'building', height: 2, buildingClass: 'light', damage: 0, ...system } })] });
  canvas.scene.regions = [region(-1500, -150, 1500, 150, { cf: 40 })];
  const [t] = bld.buildingTargets(unit('mech'), { center: { x: 1200, y: 450 }, document: { elevation: 0 } }, canvas.scene);
  eq([t.hexes, t.adjacent], [1, true], '30 m from the side of a long building is adjacent');
  ok(Math.abs(t.point.x - 1200) < 2 && Math.abs(t.point.y - 150) < 2, 'and the point aimed at is the nearest wall', JSON.stringify(t.point));

  canvas.scene.regions = [region(-300, -300, 300, 300, { cf: 10 })];
  const inf = unit('infantry', { troopers: { value: 20, max: 20 } });
  canvas.scene.tokens = [{ actor: inf, name: 'Platoon', x: 0, y: 0, width: 1, height: 1, elevation: 0, parent: canvas.scene }];
  shield.setBuildingTarget({ rec: terrain.terrainRegions(canvas.scene)[0], name: 'Barracks' });
  shield.buildingTargetHit([20]);
  const out = await bld.endBuildingTarget([]);
  eq([!!out.collapse, out.occupants?.notes?.length], [true, 1], 'infantry inside take their share of the hit that brings the building down');
  canvas.scene.regions = []; canvas.scene.tokens = [];
}

console.log('Status icons');
{
  const icons = (a) => {
    a.on = [];
    a.statuses = { has: (id) => a.on.includes(id) };
    a.toggleStatusEffect = async (id, { active }) => { await wait(3); if (active) a.on.push(id); else a.on.splice(a.on.indexOf(id), 1); };
    return a;
  };
  const a = icons(unit('mech', { conditions: { prone: true, shutdown: true } }));
  await Promise.all([status.syncUnitStatuses(a), status.syncUnitStatuses(a)]);
  eq(a.on.filter(id => ['mfProne', 'mfShutdown'].includes(id)), ['mfProne', 'mfShutdown'], 'two changes at once add each icon once');

  const v = icons(unit('ground_vehicle', { conditions: { stunned: true, stunFrom: 1, stunnedThrough: 2 }, structure: { value: 5, max: 5 } }));
  const c = new MechFoundryCombat([{ actor: v }], { round: 2 });
  for (const f of hooks.updateCombat ?? []) await f(c, { round: 2 });
  eq(v.on, ['mfStunned'], 'a stunned crew shows from the round after');
  c.round = 3;
  for (const f of hooks.updateCombat ?? []) await f(c, { round: 3 });
  eq(v.on, [], 'and clears when the stun runs out, with no change to the unit');
  c.round = 2;
  for (const f of hooks.updateCombat ?? []) await f(c, { round: 2 });
  game.combat = null;
  for (const f of hooks.deleteCombat ?? []) await f(c);
  const { crewStunnedNow } = await import('../module/helpers/tw-combat.mjs');
  eq(v.on.includes('mfStunned'), crewStunnedNow(v), 'and is checked again when the combat is deleted');
}
console.log('What flies');
{
  const jet = (name, air = {}) => unit('aerospace_fighter', { flight: { altitude: 5, velocity: 3 }, crew: {} }, { name, flags: { 'mech-foundry': { air: { combat: 'C', q: 0, r: 0, head: 0, ...air } } } });
  const air = { on: true, mode: 'fly' }, set = (c, a = air) => { c.flags['mech-foundry'].air = a; return c; }, up = (c) => c.combatant.actor.name;
  let c = set(new MechFoundryCombat([{ actor: unit('mech') }, { actor: jet('A') }, { actor: jet('B') }, { actor: unit('mech', {}, { name: 'last' }) }], { phase: 3 }));
  await c.nextTurn(); eq([up(c), c.phaseName], ['last', 'Physical Attack'], 'has no turn in the Physical Attack Phase');
  c = set(new MechFoundryCombat([{ actor: unit('mech') }, { actor: jet('A') }], { phase: 3 })); eq(c.isLastTurn, true, 'nor does the phase wait for it');
  c = set(new MechFoundryCombat([{ actor: jet('A') }, { actor: unit('mech') }], { phase: 2, turn: 1 })); await c.nextTurn(); eq([up(c), c.phaseName], ['mech', 'Physical Attack'], 'nor does it begin with it');
  c = set(new MechFoundryCombat([{ actor: jet('A') }, { actor: jet('B', { done: 'C:1' }) }, { actor: jet('D', { docked: { to: 'x' } }) }, { actor: jet('E') }], { phase: 1 }));
  await c.nextTurn(); eq(up(c), 'E', 'one that has flown already or is docked is passed over in the Movement Phase');
  c = set(new MechFoundryCombat([{ actor: unit('mech') }, { actor: jet('A') }], { phase: 1 }), { on: true, mode: 'quick' }); eq([c.isLastTurn, (c.flags['mech-foundry'].phase = 2, c.isLastTurn)], [true, false], 'in the quick air battle nobody flies one by one');
  c = new MechFoundryCombat([{ actor: unit('mech') }, { actor: jet('A') }], { phase: 1 }); eq(c.isLastTurn, false, 'without an air battle a fighter has its turn as before');
  // Two ships: the turn is the other one's as soon as the first has flown, and ending it then is no way past it.
  {
    const was = game.settings.get, wait0 = foundry.applications.api.DialogV2.wait, asked = []; let say = 'back'; game.settings.get = (s, k) => k === 'turnOrder' ? 'on' : was(s, k); foundry.applications.api.DialogV2.wait = async (o) => { asked.push(o); return say; };
    const sail = (name) => unit('naval_ship', { shipType: 'dropship_spheroid', flight: { velocity: 3, altitude: 0 }, movement: { safeThrust: 4 }, structuralIntegrity: { value: 9, max: 9 } }, { name, flags: { 'mech-foundry': { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '' } } } }), foe = sail('Foe'), own = sail('Own');
    c = set(new MechFoundryCombat([{ actor: foe }, { actor: own }], { phase: 1 }), { on: true, mode: 'fly', space: true }); foe.flags['mech-foundry'].air.done = 'C:1'; await c.nextTurn(); eq([up(c), asked.length], ['Own', 0], 'the first has flown: the other one is up');
    await c.nextTurn(); eq([up(c), c.phaseName, asked.length, /Own.*hasn't flown/.test(asked[0].content)], ['Own', 'Movement', 1, true], 'its turn doesn\'t end before it has flown, unless one says so');
    say = 'coast'; await c.nextTurn(); eq([own.flags['mech-foundry'].air.r, c.phaseName], [-3, 'Weapon Attack'], 'it can fly straight on');
    c = set(new MechFoundryCombat([{ actor: foe }, { actor: own }], { round: 2, phase: 1, turn: 1 }), { on: true, mode: 'fly', space: true }); say = 'skip'; await c.nextTurn(); eq([up(c), c.phaseName], ['Foe', 'Movement'], 'one that stands earlier in the order and hasn\'t flown isn\'t passed over'); await c.nextTurn(); eq([c.phaseName, foe.flags['mech-foundry'].air.done], ['Weapon Attack', 'C:2'], 'left where they are, both are done');
    // By orders alone: the turns play themselves, and the phase goes on.
    const O = await import('../module/helpers/tw-orders.mjs'); O.watch.pace = 0; for (const a of [foe, own]) Object.assign(a.flags['mech-foundry'].air, { order: { kind: 'hold', at: { q: 0, r: 0 }, ok: ['crippled'] } }); foe.prototypeToken = { disposition: -1 }; own.prototypeToken = { disposition: 1 }; asked.length = 0;
    c = set(new MechFoundryCombat([{ actor: foe }, { actor: own }], { round: 3, phase: 1 }), { on: true, mode: 'fly', space: true }); game.users.activeGM.isSelf = true; for (let i = 0; i < 4; i++) { await O.run(); await wait(20); } eq([c.round, ['Physical Attack', 'Weapon Attack'].includes(c.phaseName), foe.flags['mech-foundry'].air.done, own.flags['mech-foundry'].air.done, asked.length], [3, true, 'C:3', 'C:3', 0], 'two ships with orders play their turns, one after the other');
    c.flags['mech-foundry'].phase = 1; c.turn = 0; c.round = 4; c.flags['mech-foundry'].ordersHeld = true; await O.run(); eq(up(c) + foe.flags['mech-foundry'].air.done, 'FoeC:3', 'not while the GM holds them');
    // One at a time: after each the GM says Next.
    const say0 = ChatMessage.create, get1 = game.settings.get; let pace = 'step'; ChatMessage.create = async (m) => { O.watch.seen++; return say0(m); }; game.settings.get = (s, k) => k === 'orderPace' ? pace : get1(s, k); c.flags['mech-foundry'].ordersHeld = false; for (let i = 0; i < 3; i++) { await O.run(); await wait(20); }
    eq([up(c), foe.flags['mech-foundry'].air.done, own.flags['mech-foundry'].air.done, O.waitingOn(c)?.name], ['Foe', 'C:4', 'C:3', 'Foe'], 'one at a time: the first has flown, and the turn stays with it'); game.user.isGM = false; eq(await O.nextOrder(), false, 'only the GM passes it on'); game.user.isGM = true; await Promise.all([O.nextOrder(), O.nextOrder()]); eq([up(c), O.waitingOn(c)], ['Own', null], 'Next: the other one is up (a second click changes nothing)'); await O.run(); await wait(20); eq([own.flags['mech-foundry'].air.done, c.phaseName, O.waitingOn(c)?.name], ['C:4', 'Movement', 'Own'], 'and waits in its turn, before the phase goes on');
    await c.nextTurn(); eq([c.phaseName, O.waitingOn(c)], ['Weapon Attack', null], 'the tracker\'s own button does the same'); for (let i = 0; i < 4; i++) { await O.run(); await wait(20); } eq([c.round, c.phaseName === 'Weapon Attack' && !O.waitingOn(c)], [4, false], 'those with nothing to fire at are passed over'); c.flags['mech-foundry'].phase = 1; c.turn = 0; c.round = 5; await O.run(); await wait(20); pace = 'auto'; for (let i = 0; i < 3; i++) { await O.run(); await wait(20); } eq([own.flags['mech-foundry'].air.done, up(c) === 'Foe' && c.phaseName === 'Movement'], ['C:5', false], 'switched back they go on by themselves'); ChatMessage.create = say0; game.settings.get = get1; c.flags['mech-foundry'].air = { on: false }; game.settings.get = was; foundry.applications.api.DialogV2.wait = wait0;
  }
  // A squadron has one turn.
  {
    const wing = ['W1', 'W2', 'W3'].map((n, i) => jet(n, { sq: { id: 's', name: 'Wing', n: i } })); for (const a of wing) a.system.structuralIntegrity = { value: 5, max: 5 }; c = set(new MechFoundryCombat([{ actor: wing[0] }, { actor: wing[1] }, { actor: wing[2] }, { actor: unit('mech', {}, { name: 'M' }) }], { phase: 2 })); await c.nextTurn(); eq(up(c), 'M', 'a squadron has one turn, its leader\'s');
  }
  // Sorted: the ground first, then what flies; the lowest of each moves first and attacks last.
  c = set(new MechFoundryCombat([{ actor: jet('J3'), initiative: 3 }, { actor: unit('mech', {}, { name: 'M9' }), initiative: 9 }, { actor: jet('J8'), initiative: 8 }, { actor: unit('mech', {}, { name: 'M5' }), initiative: 5 }]));
  const order = (phase) => { c.flags['mech-foundry'].phase = phase; for (const x of c.combatants) x.parent = c; return [...c.combatants].sort(c._sortCombatants).map(x => x.actor.name).join(' '); };
  eq([order(1), order(2)], ['M5 M9 J3 J8', 'M9 J8 M5 J3'], 'moves after everything on the ground, and attacks by initiative with the rest');
}
console.log('Turn order');
{
  const L = await import('../module/helpers/tw-phase-lock.mjs'), PH = await import('../module/helpers/tw-phase.mjs'), was = game.settings.get;
  const mk = (name) => new MockDocument({ type: 'mech', name, uuid: `T.${name}`, system: { conditions: {}, movement: { walk: 4 } }, flags: {} });
  const fast = mk('Fast'), slow = mk('Slow'), c = new MechFoundryCombat([{ actor: fast, name: 'Fast', initiative: 9 }, { actor: slow, name: 'Slow', initiative: 4 }], { phase: 1 });
  let order = 'off'; game.settings.get = (s, k) => k === 'turnOrder' ? order : was(s, k);
  const sorted = (phase) => { c.flags['mech-foundry'].phase = phase; for (const x of c.combatants) x.parent = c; return [...c.combatants].sort(c._sortCombatants).map(x => x.name); }; // as Foundry's setupTurns has it: the function alone, without its combat
  eq([L.turnBlock(slow), PH.moveBlockReason({ actor: slow }, player)], [null, null], 'off: anyone moves in the Movement Phase');
  order = 'high'; ok(/Fast's turn/.test(PH.moveBlockReason({ actor: slow }, player)) && L.turnBlock(fast) === null, 'on: only the unit whose turn it is');
  order = 'low'; ok(L.turnBlock(slow), 'a world that had either order chosen is on');
  eq([1, 2, 3, 4].map(sorted), [['Slow', 'Fast'], ['Fast', 'Slow'], ['Fast', 'Slow'], ['Fast', 'Slow']], 'the lowest moves first, the highest attacks first'); order = 'off'; eq(sorted(1), ['Slow', 'Fast'], 'so it stands in the tracker with the setting off too'); order = 'low';
  c.flags['mech-foundry'].phase = 2; ok(/turn/.test(L.phaseBlock(slow, 'Weapon Attack')) && /belongs to/.test(L.phaseBlock(slow, 'Movement')), 'weapons wait for their turn too');
  c.flags['mech-foundry'].phase = 4; eq(L.phaseBlock(slow, 'Heat'), null, 'heat is anyone’s');
  // Units added to a new encounter: nobody has rolled yet, and it may not be the one being viewed.
  const tie = [{ id: 'a', flags: { 'mech-foundry': { rfl: 4 } }, actor: null }, { id: 'b', flags: { 'mech-foundry': { rfl: 6 } }, actor: { system: { attributes: { rfl: { total: 1 } } } } }, { id: 'B', actor: null }, { id: 'c', actor: null, initiative: 3 }], fresh = new MechFoundryCombat(tie, { round: 0, phase: 0 });
  for (const x of fresh.combatants) { x.parent = fresh; if (x.id !== 'c') x.initiative = null; } game.combat = null;
  eq([...fresh.combatants].sort(fresh._sortCombatants).map(x => x.id), ['c', 'b', 'a', 'B'], 'who has rolled first, then by the Reflexes they rolled with (not what they are now), then by id');
  eq([{ id: 'b' }, { id: 'a' }].sort(MechFoundryCombat.prototype._sortCombatants).map(x => x.id), ['a', 'b'], 'and no error for combatants of no combat at all');
  game.settings.get = was;
}
console.log('Who rolled what is kept');
{
  const kai = new MockDocument({ id: 'kai', type: 'character', system: { attributes: { rfl: { total: 7 } } } }), was = game.actors.get; game.actors.get = (id) => id === 'kai' ? kai : was(id); const m = unit('mech'); m.system.pilot = { actorId: 'kai' };
  const c = new MechFoundryCombat([{ actor: m, flags: {}, isOwner: true }, { actor: unit('mech'), flags: {}, isOwner: true }], { phase: 0 }); await c.rollInitiative(['c0', 'c1']); eq(c.combatants.map(x => x.flags['mech-foundry'].rfl), [7, 0], 'the tie-breaker is stored with the roll'); game.actors.get = was;
}
console.log('Players and the tracker');
{
  const J = await import('../module/helpers/tw-join.mjs'), PH = await import('../module/helpers/tw-phase.mjs'), may = (who) => (u, l) => l === 'OWNER' && (who === u.id || u.isGM), mine = unit('mech', {}, { name: 'Mine' }), theirs = unit('mech', {}, { name: 'Theirs' }), led = unit('mech', {}, { name: 'Led' }), kai = new MockDocument({ id: 'kai2', type: 'character', system: {} });
  mine.testUserPermission = may('player'); theirs.testUserPermission = led.testUserPermission = may('nobody'); kai.testUserPermission = may('player'); led.system.pilot = { actorId: 'kai2' }; const was = game.actors.get; game.actors.get = (id) => id === 'kai2' ? kai : was(id);
  const scene = { id: 'S', tokens: [] }, tok = (id, actor, hidden = false) => { const t = { id, actor, hidden, parent: scene, actorId: actor.id }; scene.tokens.push(t); return t; }, a = tok('t1', mine), b = tok('t2', theirs), d = tok('t3', led); tok('t4', mine, true); scene.tokens.get = (id) => scene.tokens.find(t => t.id === id); game.scenes = { get: (id) => id === 'S' ? scene : null }; canvas.scene.tokens = scene.tokens;
  const c = new MechFoundryCombat([], { phase: 0, round: 0 }); c.started = false; c.createEmbeddedDocuments = async (_t, l) => { for (const x of l) c.combatants.push({ ...x, id: `n${c.combatants.length}`, actor: scene.tokens.get(x.tokenId).actor, name: scene.tokens.get(x.tokenId).actor.name, initiative: null, flags: {} }); }; c.deleteEmbeddedDocuments = async (_t, ids) => { for (const i of ids) c.combatants.splice(c.combatants.findIndex(x => x.id === i), 1); };
  eq(J.mine(c, scene, player).out.map(t => t.id), ['t1', 't3'], 'their own units, and the one their character leads; no hidden token');
  const ask = async (fn) => { const r = await asPlayer(fn); for (let i = 0; i < 30; i++) await null; return r; };
  await ask(() => J.enterCombat([a, d], { combat: c })); eq(c.combatants.map(x => x.name), ['Mine', 'Led'], 'the GM\'s client brings them in'); warnings.length = 0; await ask(() => J.enterCombat([b], { combat: c })); eq([c.combatants.length, warnings.length], [2, 1], 'nobody else\'s');
  eq([PH.moveBlockReason({ actor: mine, parent: scene }, player) !== null, PH.moveBlockReason({ actor: mine, parent: scene }, gm), /Initiative Phase/.test(PH.moveBlockReason({ actor: mine, parent: scene }, player))], [true, null, true], 'in the encounter, even before it begins, a player\'s unit stays where it is; the GM moves it');
  c.started = true; c.round = 1; c.flags['mech-foundry'].phase = 2; c.combatants[0].sceneId = 'S'; ok(/isn't in the encounter yet/.test(PH.moveBlockReason({ actor: theirs, parent: scene }, player)) && PH.moveBlockReason({ actor: theirs, parent: { id: 'other' } }, player) === null, 'one that hasn\'t joined waits for the Movement Phase as well, on that scene'); c.flags['mech-foundry'].phase = 1; eq(PH.moveBlockReason({ actor: theirs, parent: scene }, player), null, 'and moves in it');
  await ask(() => J.rollFor(J.mine(c, scene, player).wait, c)); eq(c.combatants.map(x => Number.isFinite(x.initiative)), [true, true], 'they roll for all of theirs'); await ask(() => J.enterCombat([a], { leave: true, combat: c })); eq(c.combatants.map(x => x.name), ['Led'], 'and take one out again'); game.actors.get = was;
}
done('turn and phase');
