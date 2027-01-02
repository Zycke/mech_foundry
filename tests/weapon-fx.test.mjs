/** Weapon fire as it is seen: which animation each weapon gets, where hits and misses go, and what is played on a scene and on the air and space map. Run: node tests/weapon-fx.test.mjs */
import { checks } from './support/foundry-mock.mjs';
import { WEAPON_ROWS } from '../module/data/tw-equipment.mjs';

const { ok, eq, done } = checks();
foundry.applications.api.ApplicationV2 ??= class {}; foundry.applications.api.HandlebarsApplicationMixin ??= (c) => c;
const F = await import('../module/helpers/fx-library.mjs'), A = await import('../module/helpers/tw-animate.mjs'), D = await import('../module/helpers/dice.mjs');
const was = { get: game.settings.get, modules: game.modules }; let how = 'builtin', active = ['sequencer'];
game.settings.get = (_s, k) => k === 'weaponFx' ? how : true; game.modules = { get: (k) => active.includes(k) ? { active: true } : null };

console.log('What each weapon looks like');
{
  const of = (name) => F.lookOf({ name });
  eq(['Small Laser', 'Medium Laser', 'ER Large Laser', 'Medium Pulse Laser', 'PPC', 'LRM 20', 'Streak SRM 6', 'AC/20', 'Ultra AC/5', 'LB 10-X AC', 'Machine Gun', 'Gauss Rifle', 'Heavy Gauss Rifle', 'Flamer', 'Plasma Rifle', 'Long Tom', 'Thunderbolt 10'].map(of),
    ['laserSmall', 'laserMedium', 'laserLarge', 'pulseMedium', 'ppc', 'missile', 'missile', 'cannonHeavy', 'cannon', 'pellets', 'machineGun', 'gauss', 'gaussHeavy', 'flamer', 'plasma', 'shell', 'missileLarge'], 'by its name');
  eq(['Naval Laser 45', 'Naval PPC (Heavy)', 'Naval Autocannon (NAC/20)', 'Naval Gauss (Light)', 'Capital Missile Launcher (Killer Whale)', 'Sub-Capital Laser /2'].map(of), ['laserNaval', 'ppcNaval', 'cannonNaval', 'gaussNaval', 'missileNaval', 'laserNaval'], 'those of ships');
  eq([F.lookOf({ name: 'Rifle platoon' }), F.lookOf({ name: 'Laser Rifle platoon' }), F.lookOf({ name: 'SRM platoon' }), F.lookOf({ name: 'Flamer platoon', flame: true })], ['smallArms', 'pulseSmall', 'missile', 'flamer'], 'foot soldiers');
  const lost = WEAPON_ROWS.filter(([n]) => /laser/i.test(n) !== /^(laser|pulse)/.test(of(n)) && !/AMS|blazer|TAG/i.test(n) || (/\b[ls]rm\b|rocket/i.test(n) && of(n) !== 'missile') || !F.LOOKS[of(n)]).map(r => r[0]); eq([...new Set(lost)], [], 'every laser a laser, every missile a missile, in the whole catalog');
}
console.log('Where the shots go');
{
  const from = { x: 0, y: 0 }, to = { x: 600, y: 80 }, dist = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))); return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy); };
  let crossed = 0, past = 0; for (let i = 0; i < 3000; i++) { const b = { x: 40 + Math.random() * 900, y: Math.random() * 500 - 250 }, p = A.strayPoint(from, b, 40); if (dist(b, from, p) < 40) crossed++; if (Math.hypot(p.x, p.y) > Math.hypot(b.x, b.y)) past++; } ok(crossed === 0 && past > 1500, 'a miss never touches the target, and mostly goes by it', [crossed, past]);
  // A library as Sequencer keeps it.
  const five = (n) => ({ '05ft': `${n}_05.webm`, '15ft': `${n}_15.webm`, '30ft': `${n}_30.webm`, '60ft': `${n}_60.webm`, '90ft': `${n}_90.webm` }), entries = { 'jb2a.lasershot.green': { file: five('laser'), template: [200, 200, 200] }, 'jb2a.throwable.launch.missile.01.blue': { file: five('missile'), template: [200, 200, 200] }, 'jb2a.impact.007.orange': { file: 'hit.webm', template: [100, 0, 0] }, 'jb2a.explosion.01.orange': { file: 'boom.webm' }, 'jb2a.fireball.explosion.orange': { file: 'ball.webm' } };
  eq([F.libraryThere(), A.planShots({ from, to, radius: 40, hex: 100 }, [{ weapon: { name: 'Medium Laser' }, shot: { hit: true } }]).shots.length], [false, 0], 'without a library nothing');
  globalThis.Sequencer = { Database: { entryExists: (p) => Object.keys(entries).some(k => k === p || k.startsWith(`${p}.`)), getEntry: (p) => entries[p] ?? Object.entries(entries).filter(([k]) => k.startsWith(p)).map(x => x[1]) } };
  eq([1, 2, 4, 9, 20].map(h => F.flightClip('jb2a.lasershot.green', h).url), ['laser_05.webm', 'laser_15.webm', 'laser_30.webm', 'laser_60.webm', 'laser_90.webm'], 'the clip by the hexes it flies, whatever the map measures in'); eq(F.clipOf('jb2a.nothing'), null, 'none that isn\'t there');
  const plan = (weapon, shot, o = {}) => D.withDice ? A.planShots({ from, to, radius: 40, hex: 100, ...o }, [{ weapon, shot }]) : null, on = (s) => Math.hypot(s.b.x - to.x, s.b.y - to.y) <= 40;
  let p = plan({ name: 'Medium Laser' }, { hit: true }); eq([p.shots.length, on(p.shots[0]), p.shots[0].hit.url, p.shots[0].hit.at > 300], [1, true, 'hit.webm', true], 'a hit strikes, and is seen when it arrives'); p = plan({ name: 'Medium Laser' }, { hit: false }); eq([on(p.shots[0]), p.shots[0].hit], [false, null], 'a miss does neither');
  p = plan({ name: 'LRM 20', clusterSize: 20 }, { hit: true, hitResult: { clusterInfo: { size: 20, missiles: 12 } } }); eq([p.shots.length, p.shots.filter(s => s.hit && on(s)).length, p.shots.filter(s => !s.hit && !on(s)).length], [20, 12, 8], 'of twenty missiles the twelve that hit'); p = plan({ name: 'LRM 20', clusterSize: 20 }, { hit: false }); eq(p.shots.filter(s => s.hit || on(s)).length, 0, 'of a salvo that misses none');
  const rack = (name, size, missiles, more = {}) => ({ weapon: { name, clusterSize: size, ...more }, shot: { hit: missiles > 0, hitResult: missiles ? { clusterInfo: { size, missiles } } : null } }), drawn = (...l) => A.drawnVolley(l).map(x => x && [x.count, x.hits]);
  eq([['LRM 20', 20, 20], ['LRM 15', 15, 15], ['LRM 5', 5, 5], ['SRM 6', 6, 4], ['SRM 2', 2, 1], ['Streak SRM 4', 4, 4], ['ATM 9', 9, 3], ['Rocket Launcher 15', 15, 5], ['MRM 40', 40, 24], ['MRM 40', 40, 0]].map(r => drawn(rack(...r))[0]), [[10, 10], [8, 8], [3, 3], [3, 2], [1, 1], [2, 2], [5, 2], [8, 3], [10, 6], [10, 0]], 'of any launcher half its missiles, rounded up, and ten at most');
  eq(drawn(rack('MRM 40', 40, 24), rack('MRM 40', 40, 0)), [[5, 3], [5, 0]], 'of two together ten as well'); const many = drawn(rack('LRM 20', 20, 12), rack('LRM 20', 20, 9), rack('SRM 6', 6, 4), rack('SRM 6', 6, 4), { weapon: { name: 'Medium Laser' }, shot: { hit: true } }, { weapon: { name: 'LRM 5' }, shot: { outOfRange: true } }); eq([many.slice(0, 4).reduce((t, x) => t + x[0], 0), many.slice(0, 4).every(x => x[0] >= 1 && x[1] >= 1), many[4], many[5]], [10, true, [1, 1], null], 'shared out, each launcher with one that hits if any did; other weapons as ever');
  eq(drawn(rack('LRM 20', 20, 10, { animationShots: 20 }), rack('LB 10-X AC', 10, 6)), [[20, 10], [10, 6]], 'a number set on the sheet stands, and pellets aren\'t missiles'); eq(drawn(...Array.from({ length: 14 }, () => rack('SRM 2', 2, 2))).length, 14, 'never fewer than one for each');
  eq([plan({ name: 'LRM 5' }, { outOfRange: true }).shots.length, plan({ name: 'Streak SRM 2', streak: true }, { hit: false }).shots.length], [0, 0], 'what wasn\'t fired isn\'t seen'); ok(plan({ name: 'PPC' }, { hit: true }).shots.length === 0, 'a clip this library lacks is left out'); const near = plan({ name: 'Medium Laser' }, { hit: true }, { to: { x: 3, y: 0 } }); eq([near.shots.length, near.shots[0].url], [1, null], 'in the same hex: only the hit');
  ok(A.planShots({ from, to, radius: 40, hex: 100 }, Array.from({ length: 30 }, () => ({ weapon: { name: 'Medium Laser' }, shot: { hit: true } }))).over < 4500, 'many weapons don\'t take for ever');
}
const played = [];
console.log('On a scene');
{
  globalThis.Sequence = class { constructor() { this.l = []; } effect() { const e = {}; this.l.push(e); const px = new Proxy({}, { get: (_t, k) => (v) => { e[k] = v; return px; } }); return px; } async play() { played.push(...this.l); } };
  const own = { center: { x: 0, y: 0 }, w: 100, h: 100, document: { documentName: 'Token' } }, foe = { center: { x: 900, y: 0 }, w: 100, h: 100, document: { documentName: 'Token' } }, fire = async (fired) => { played.length = 0; aa.length = 0; await A.animateVolley(own, foe, fired, { limit: 30 }); return played.length; }, aa = [];
  eq(await fire([{ weapon: { name: 'Medium Laser' }, shot: { hit: true } }]), 2, 'a shot and its hit'); ok(played[0].file.startsWith('laser_') && played[0].template.startPoint === 200 && played[0].atLocation === own, 'from the one who fires');
  eq([await fire([{ weapon: { name: 'Medium Laser', animation: 'my.own.path' }, shot: { hit: true } }]), played[0].file], [1, 'my.own.path'], 'an animation named on the sheet comes first');
  active = ['sequencer', 'autoanimations']; globalThis.AutomatedAnimations = { playAnimation: (...a) => aa.push(a) }; eq([await fire([{ weapon: { name: 'Medium Laser' }, shot: { hit: true } }]), aa.length], [2, 0], 'JB2A by weapon type, though Automated Animations is there'); how = 'aa'; await fire([{ weapon: { name: 'Medium Laser' }, shot: { hit: true } }]); await new Promise(r => setTimeout(r, 20)); eq([played.length, aa.length], [0, 1], 'unless that is to go first');
  how = 'off'; aa.length = 0; eq([await fire([{ weapon: { name: 'Medium Laser' }, shot: { hit: true } }]), aa.length], [0, 0], 'or nothing at all'); how = 'builtin';
  canvas.scene = { id: 's' }; played.length = 0; await A.animateBlast(canvas.scene, { x: 5, y: 5 }, 1); await A.animateBlast({ id: 'other' }, { x: 5, y: 5 }, 1); eq(played.map(e => e.file), ['ball.webm'], 'an explosion, on the scene in view');
}
console.log('When a unit is destroyed');
{
  const { MockDocument, templateData } = await import('./support/foundry-mock.mjs'), hooks = {}, on0 = Hooks.on; Hooks.on = (n, f) => { (hooks[n] ??= []).push(f); }; const W = await import('../module/apps/wrecks.mjs'), wait = (ms) => new Promise(r => setTimeout(r, ms)), fire = (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a));
  const L = (v, max = v) => ({ value: v, max }), mech = (id, more = {}) => { const b = templateData('Actor', 'mech'); for (const k of Object.keys(b.structure)) b.structure[k] = L(10); return Object.assign(new MockDocument({ type: 'mech', name: id, system: { ...b, tonnage: 75, ...more } }), { id, uuid: `Actor.${id}` }); }, tank = (sys) => ({ type: 'ground_vehicle', system: { structure: L(5), conditions: {}, ...sys } });
  const ct = (v) => ({ ...mech('x').system.structure, ct: L(v, 10) }); eq([W.blownUp(mech('a')), W.blownUp(mech('b', { structure: ct(0) })), W.blownUp(mech('c', { systemHits: { engine: 3 } })), W.blownUp(mech('d', { pilot: { hits: 6 } })), W.blownUp(tank({ structure: L(0, 5) })), W.blownUp(tank({ conditions: { crewKilled: true } }))], [false, true, true, false, true, false], 'the machine, not only its warrior or crew');
  const own = mech('own'), old = mech('old', { structure: ct(0) }), list = [own, old], all0 = game.actors; game.actors = Object.assign([...list], { get: (id) => list.find(a => a.id === id) }); played.length = 0; let opts; const play0 = Sequence.prototype.play; Sequence.prototype.play = async function (o) { opts = o; return play0.call(this); };
  canvas.tokens.placeables = list.map((actor, i) => ({ actor, center: { x: 500 * i, y: 0 }, w: 100, h: 100, document: { documentName: 'Token', hidden: false } })); W.patience.wait = 150; W.patience.after = 5; W.registerWrecks();
  fire('updateActor', old, {}); await wait(200); eq(played.length, 0, 'one that lay there before doesn\'t go off'); own.system.structure = ct(4); fire('updateActor', own, {}); own.system.structure = ct(0); fire('updateActor', own, {}); fire('updateActor', own, {}); await wait(40); eq(played.length, 0, 'it waits for the shots'); fire('createChatMessage', { flags: {} }); await wait(20); eq(played.length, 0, 'not for talk'); fire('createChatMessage', { flags: { 'mech-foundry': { summary: {} } } }); await wait(40);
  const n = played.length; ok(n >= 6 && played.some(e => e.file === 'ball.webm') && opts.local === true, 'then it blows up, on everybody\'s own screen', [n, opts]); await wait(200); eq(played.length, n, 'once'); own.system.structure = ct(10); fire('updateActor', own, {}); own.system.structure = ct(0); fire('updateActor', own, {}); await wait(260); eq(played.length, 2 * n, 'repaired and destroyed again: again, with no card after a while');
  own.system.structure = ct(10); fire('updateActor', own, {}); own.system.structure = ct(0); canvas.tokens.placeables[0].document.hidden = true; fire('updateActor', own, {}); await wait(260); eq(played.length, 2 * n, 'nobody is told of a hidden one'); const boom = A.planBoom({ x: 0, y: 0 }, { type: 'infantry' }, 100).shots.length; ok(boom < n && boom > 0, 'less for foot soldiers', boom);
  game.actors = all0; Hooks.on = on0; Sequence.prototype.play = play0; canvas.tokens.placeables = [];
}
console.log('On the air and space map');
{
  const sent = []; game.socket = { emit: (_c, d) => sent.push(d) }; const a = { uuid: 'Actor.a' }, b = { uuid: 'Actor.b' };
  await A.animateAir(a, b, [{ weapon: { name: 'LRM 10', clusterSize: 10 }, shot: { hit: true, hitResult: { clusterInfo: { size: 10, missiles: 6 } } } }, { weapon: { name: 'PPC' }, shot: { outOfRange: true } }]); eq(sent, [{ eventType: 'airFx', from: 'Actor.a', to: 'Actor.b', fired: [{ look: 'missile', fx: { count: 5, hits: 3 } }] }], 'the others are told what flew and what hit, and no more');
  await A.animateAir(a, null, [{ weapon: { name: 'PPC' }, shot: { hit: true } }]); how = 'off'; await A.animateAir(a, b, [{ weapon: { name: 'PPC' }, shot: { hit: true } }]); eq(sent.length, 1, 'nothing at nobody, or when it is off');
}
game.settings.get = was.get; game.modules = was.modules; delete globalThis.Sequencer; delete globalThis.Sequence;
done('weapon animation');
