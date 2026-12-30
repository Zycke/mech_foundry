/** ECCM and Angel ECM, units in ambush, what active probes find. Run: node tests/electronics.test.mjs */
import { MockDocument, checks, dice, messages, warnings } from './support/foundry-mock.mjs';
import { HEX, clear, combat, place, scene, unit } from './support/hex-map.mjs';

const { eq, ok, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll() {} };
const E = await import('../module/helpers/tw-ecm.mjs');
const H = await import('../module/helpers/tw-hidden.mjs');
const G = await import('../module/helpers/tw-gear.mjs');
const Lock = await import('../module/helpers/tw-phase-lock.mjs');
const P = await import('../module/helpers/tw-phase.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
H.registerHiddenUnits();

const mech = (gear = {}, name = 'Mech', side = 1, x = 0, y = 0, o = {}) => { const a = unit('mech', {}, name); Object.assign(a.system.gear, gear); return place(a, x, y, { disposition: side, ...o }); };
const jammed = (side, t, o) => !!E.enemyECM(side, t.center, undefined, { pxPerHex: HEX, sources: E.ecmSources(undefined, { pxPerHex: HEX }), ...o });

console.log('ECCM');
{
  clear();
  const me = mech({}, 'Me', 1, 0, 0), foe = mech({ ecm: 'guardian' }, 'Foe', -1, 4, 0);
  eq(jammed(1, me), true, 'enemy ECM 4 hexes off');
  const friend = mech({ ecm: 'guardian', ecmMode: 'eccm' }, 'Friend', 1, 0, 3);
  eq(jammed(1, me), false, 'a friend’s ECCM in reach of its source undoes it');
  const foe2 = mech({ ecm: 'clan' }, 'Foe 2', -1, 3, 0);
  eq(jammed(1, me), true, 'but only one of two');
  friend.actor.system.gear.ecm = 'angel';
  eq(jammed(1, me), false, 'an Angel’s ECCM undoes any number of lesser ones');
  foe.actor.system.gear.ecm = 'angel';
  eq(jammed(1, me), true, 'and an Angel one for one: the other is left');
  friend.actor.system.gear.ecm = 'guardian'; foe2.actor.system.conditions.shutdown = true;
  eq(jammed(1, me), true, 'a Guardian can’t undo an Angel');
  friend.document.y = 40 * HEX;
  foe.actor.system.gear.ecm = 'guardian';
  eq(jammed(1, me), true, 'out of its reach it does nothing');
  friend.actor.system.gear.ecmMode = 'both';
  eq(E.ecmMode(friend.actor), 'ecm', 'only an Angel does both');
  eq(E.enemyECM(-1, friend.center, undefined, { pxPerHex: HEX, sources: E.ecmSources(undefined, { pxPerHex: HEX }) })?.name, 'Friend', 'set to ECM it jams the enemy');
}

console.log('Angel ECM');
{
  clear();
  const me = mech({ probe: 'bloodhound' }, 'Me', 1, 0, 0), foe = mech({ ecm: 'guardian' }, 'Foe', -1, 5, 0), o = { pxPerHex: HEX };
  eq(!!E.probeReaching(me, foe, o), true, 'a Bloodhound looks through a Guardian');
  foe.actor.system.gear.ecm = 'angel';
  eq([!!E.probeReaching(me, foe, o), E.electronicWarfare(me, foe, o).angelECM], [false, 'Foe'], 'not through an Angel, which is reported');
  const w = G.unitGear(mech({ ecm: 'watchdog' }, 'Dog').actor);
  eq([w.probe.working, w.probe.range], [true, 5], 'a Watchdog is a probe too');
}

console.log('In ambush');
/** Drag a token as Foundry reports it. */
const go = async (t, x, y) => {
  const origin = { x: t.document.x, y: t.document.y };
  Object.assign(t.document, { x: x * HEX - 5, y: y * HEX - 5 });
  for (const f of hooks.moveToken) await f(t.document, { origin, passed: { waypoints: [{ x: t.document.x, y: t.document.y }] }, pending: { waypoints: [] } }, {}, game.user);
};
const hide = (t) => { Object.assign(t.document, { hidden: true, flags: { 'mech-foundry': { ambush: true } } }); return t; };
{
  clear();
  const a = hide(mech({}, 'Ambusher', -1, 5, 5)), b = mech({}, 'Scout', 1, 0, 5), friend = mech({}, 'Comrade', -1, 9, 5);
  await go(friend, 6, 5); await go(b, 3, 5);
  eq(H.inAmbush(a.document), true, 'its own side and distant enemies don’t give it away');
  combat(); game.combat.combatants = [{ actor: a.actor }, { actor: b.actor }];
  await go(b, 4, 5);
  eq([H.inAmbush(a.document), a.document.hidden], [false, false], 'an enemy that ends its move beside it does');
  ok(/Ambusher was hiding here: Scout runs into it/.test(JSON.stringify(messages.at(-1))), 'and everyone is told');
  const gm = game.user; game.user = { id: 'p', isGM: false };
  eq([Lock.phaseBlock(a.actor, 'Weapon Attack'), !!Lock.phaseBlock(b.actor, 'Weapon Attack')], [null, true], 'it may fire at once, the other not');
  ok(/can't move/.test(P.moveBlockReason(a.document)), 'but not move');
  game.user = gm;
  b.actor.flags = { 'mech-foundry': { moved: { key: 'C:1', hexes: 9, meters: 270, log: [] } } };
  const move = (from, to) => mv.autoAttackMods(from, null, to).find(m => m.key === 'targetMove')?.value;
  eq([move(a.actor, b.actor), move(friend.actor, b.actor)], [0, 3], 'and its target’s movement doesn’t count, for it alone');
  clear();
  const c = hide(mech({}, 'C', -1, 5, 5)), run = mech({}, 'Runner', 1, 0, 5); combat();
  await go(run, 12, 5);
  eq(H.inAmbush(c.document), false, 'walking through its hex finds it too');
  hide(c); run.document.x = -5; run.actor.flags = { 'mech-foundry': { moved: { key: 'C:1', mode: 'jumped', modeSet: true, hexes: 0, meters: 0, log: [] } } };
  await go(run, 12, 5);
  eq(H.inAmbush(c.document), true, 'jumping over it doesn’t');
}

console.log('Probes');
{
  clear();
  const scout = mech({ probe: 'beagle' }, 'Raven', 1, 0, 0), near = hide(mech({}, 'Near', -1, 4, 0)), far = hide(mech({}, 'Far', -1, 6, 0)), jam = hide(mech({}, 'Jammed', -1, 0, 4)); mech({ ecm: 'guardian' }, 'ECM', -1, 0, 9);
  const sweep = () => { combat(); return H.probeSweep({ combatants: [{ actor: scout.actor, token: scout.document }] }); };
  eq([await sweep(), H.inAmbush(near.document), H.inAmbush(far.document), H.inAmbush(jam.document)], [['Near'], false, true, true], 'a probe finds what is in range and not under enemy ECM');
  eq(Lock.ambushTarget(near.actor), '', 'and that gets no shot');
  const mines = (x, flags) => { const r = { id: `M${x}`, flags: { 'mech-foundry': { mines: { x: x * HEX, y: 0, ...flags } } }, polygonTree: { testPoint: p => Math.hypot(p.x - x * HEX, p.y) < 50 } };
    r.behaviors = [new MockDocument({ documentName: 'RegionBehavior', uuid: `MB${x}`, type: 'mech-foundry.minefield', system: { kind: 'conventional', density: 10 } })]; scene.regions.push(r); return r.behaviors[0].system; };
  const laid = mines(1), shot = mines(2, { delivered: true }), out = mines(7);
  dice.push(9, 7);
  const found = await sweep();
  eq([found, !!laid.revealed, !!shot.revealed, !!out.revealed, dice.length], [['a minefield'], false, true, false, 0], 'mines on 10+, those a weapon laid on 7+');
}
eq(warnings, [], 'no warnings on the way');
done('electronics');
