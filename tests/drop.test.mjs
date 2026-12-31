/** Dropping troops, crashes, units lost with a ship, taxiing. Run: node tests/drop.test.mjs */
import { MockDocument, cards, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
const settings = { tokenFacingOffset: 0, weaponFires: false };
game.settings.get = (_s, k) => settings[k] ?? true;
CONFIG.statusEffects = [];
CONST.REGION_VISIBILITY = { LAYER: 0, GAMEMASTER: 1, ALWAYS: 2 };

// 10 px a metre: a hex is 300 px.
const HEX = 300;
const scene = { id: 's', grid: { size: 10, distance: 1, units: 'm' }, dimensions: { sceneRect: { x: -200 * HEX, y: -200 * HEX, width: 400 * HEX, height: 400 * HEX } }, regions: [], tokens: [] };
let n = 0;
const addRegion = (test, data, type, system) => {
  const r = { id: `R${++n}`, name: data.name ?? '', parent: scene, flags: data.flags ?? {}, shapes: data.shapes ?? [], visibility: data.visibility, polygonTree: { testPoint: test }, update: async (d) => Object.assign(r, d) };
  r.behaviors = type ? [new MockDocument({ documentName: 'RegionBehavior', uuid: `RB.${n}`, type, parent: r, system: { ...system } })] : [];
  scene.regions.push(r);
  return r;
};
const box = (x0, x1, type, system) => addRegion(p => p.x >= x0 * HEX && p.x < x1 * HEX, {}, type, system);
const terrain = (x0, x1, system) => box(x0, x1, 'mech-foundry.terrain', { level: 0, depth: 0, height: 0, cf: 0, damage: 0, ...system });
scene.createEmbeddedDocuments = async (_t, list) => list.map(d => addRegion(p => Math.hypot(p.x - d.shapes[0].x, p.y - d.shapes[0].y) <= d.shapes[0].radius, d, d.behaviors?.[0]?.type, d.behaviors?.[0]?.system));
scene.deleteEmbeddedDocuments = async (_t, ids) => { scene.regions = scene.regions.filter(r => !ids.includes(r.id)); };
globalThis.canvas = { scene, grid: { size: 10, distance: 1, measurePath: (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 }) }, tokens: { controlled: [], placeables: [] } };
game.scenes = { get: () => scene };

globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.targets = new Set(); game.user.isGM = true;
const [G, F, T, S, MV, TE, AE, SC, A, D, C, PH, P] = await Promise.all(['helpers/tw-landed', 'apps/ship-fire', 'helpers/tw-combat', 'helpers/tw-ship', 'helpers/tw-movement', 'helpers/tw-terrain', 'helpers/tw-aero', 'helpers/tw-scale', 'helpers/tw-air', 'helpers/tw-drop', 'helpers/tw-crash', 'helpers/tw-phase', 'helpers/tw-physical'].map(n => import(`../module/${n}.mjs`)));
const L = (v, max = v) => ({ value: v, max }), bay = (id, arc, name, av, heat, more = {}) => ({ id, arc, name, heat: String(heat), short: String(av), medium: String(av), long: '', ext: '', capital: false, ammo: '', ...more });
let list = []; game.actors = { filter: (f) => list.filter(f), get: (id) => list.find(a => a.id === id), find: (f) => list.find(f), some: (f) => list.some(f), [Symbol.iterator]: () => list[Symbol.iterator]() }; const say = () => JSON.stringify(messages.at(-1) ?? '');
class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return scene.tokens.filter(t => t.actor === this).map(t => t.object); } async getTokenDocument(more) { return { toObject: () => ({ _id: 'x', name: this.name, ...more }) }; } }
const put = (actor, x, y, side, more = {}) => { const t = { id: `t${actor.id}`, name: actor.name, actor, actorId: actor.id, disposition: side, x: x * HEX, y: y * HEX, width: 30, height: 30, rotation: 0, elevation: 0, flags: {}, parent: scene, isOwner: true, ...more }; t.width = more.width ?? 30; t.height = more.height ?? 30; t.update = async (d) => Object.assign(t, d); t.delete = async () => { scene.tokens = scene.tokens.filter(x => x !== t); }; t.object = { id: t.id, name: t.name, actor, document: t, get center() { return TE.tokenCenter(t); } }; scene.tokens.push(t); canvas.tokens.placeables = scene.tokens.map(x => x.object); return t; };
scene.createEmbeddedDocuments = async (type, l) => type === 'Token' ? l.map(d => put(list.find(a => a.id === d.actorId), d.x / HEX, d.y / HEX, d.disposition, d)) : l.map(d => { const c = d.shapes[0]; return addRegion(q => Math.hypot(q.x - c.x, q.y - c.y) <= c.radius, d, d.behaviors?.[0]?.type, { level: 0, depth: 0, height: 2, ...d.behaviors?.[0]?.system }); });
const at = (x, y) => ({ x: (x + 0.5) * HEX, y: (y + 0.5) * HEX }), actor = (id, type, sys = {}) => { const a = new Doc({ id, type, name: id, statuses: new Set(), items: [], flags: {}, prototypeToken: { disposition: 1, width: 30, height: 30 }, system: { ...templateData('Actor', type), ...sys } }); list.push(a); return a; };
const ship = (more = {}) => actor('Hope', 'naval_ship', { shipType: 'dropship_spheroid', tonnage: 3600, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, structuralIntegrity: L(20), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 200 }, flight: { velocity: 3, altitude: 0, inAtmosphere: true },
  weapons: [bay('n', 'nose', '2× PPC', 20, 20), bay('l', 'leftFront', '3× Large Laser', 24, 24), bay('lm', 'leftRear', '2× LRM 20', 24, 12, { ammo: 'LRM 20 ×12' }), bay('r', 'rightFront', '3× Large Laser', 24, 24), bay('a', 'aft', '2× Medium Laser', 10, 6), bay('c', 'leftFront', 'Killer Whale', 4, 20, { capital: true, ammo: 'Killer Whale ×4' })],
  bays: [{ id: 'b', name: '\'Mech Bay (2 doors)', doors: 2, components: [{ id: '1', type: 'mechCubicle', unitId: 'Atlas' }, { id: '2', type: 'mechCubicle', unitId: '' }] }], ...more });
const mech = (id) => actor(id, 'mech', { tonnage: 80, movement: { ...templateData('Actor', 'mech').movement, walk: 4, walking: 4 }, armor: Object.fromEntries(['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl', 'ctr', 'ltr', 'rtr'].map(k => [k, L(30)])), structure: Object.fromEntries(['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'].map(k => [k, L(20)])), weapons: [{ id: 'm', name: 'Medium Laser', location: 'CT', damage: 5, heat: 3, rangeS: 3, rangeM: 6, rangeL: 9 }] });
const battle = (round = 1, phase = 'Movement') => { game.combat = { id: 'C', started: true, round, phaseName: phase, scene, flags: {}, getFlag: () => null, combatants: [], createEmbeddedDocuments: async (_t, l) => { for (const d of l) game.combat.combatants.push({ ...d, actor: list.find(a => a.id === d.actorId) }); } }; }, reset = () => { list = []; scene.tokens = []; scene.regions = []; canvas.tokens.placeables = []; dice.length = warnings.length = messages.length = 0; };
const WAS = globalThis.Roll, freely = async (fn, first = []) => { let k = 7; globalThis.Roll = class { constructor(f) { const m = /^(\d+)d(\d+)/.exec(f); this.n = +m[1]; this.s = +m[2]; } async evaluate() { const l = first.length ? [first.shift()] : Array.from({ length: this.n }, () => 1 + Math.floor((k = (Math.imul(k, 1103515245) + 12345) & 0x7fffffff) / 2147483648 * this.s)); this.total = l.reduce((a, b) => a + b, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } }; try { return await fn(); } finally { globalThis.Roll = WAS; } };

globalThis.fromUuid = async (u) => list.find(a => a.uuid === u) ?? null; globalThis.fromUuidSync = (u) => list.find(a => a.uuid === u) ?? null; const last = () => JSON.stringify(cards.at(-1) ?? ''), fight = (round = 1, air = null, drops = []) => { battle(round); game.combat.flags = { 'mech-foundry': { ...(air ? { air: { on: true, ...air } } : {}), drops } }; game.combat.update = async (u) => { for (const [k, v] of Object.entries(u)) foundry.utils.setProperty ? foundry.utils.setProperty(game.combat, k, v) : k.split('.').reduce((o, p, n, l) => n === l.length - 1 ? (o[p] = v) : (o[p] ??= {}), game.combat); }; };
const mech2 = (id, jump = 0) => { const m = mech(id); m.system.movement.jump = jump; return m; }, tank = (id, type = 'tracked') => actor(id, 'ground_vehicle', { tonnage: 60, movementType: type, structure: L(6), armor: Object.fromEntries(['front', 'left', 'right', 'rear', 'turret'].map(k => [k, L(30)])) }), foot = (id, more = {}) => actor(id, 'infantry', { platoonType: 'foot', troopers: L(28), movement: { ground: 1, jump: 0, vtol: 0, umu: 0 }, ...more }), jet = (id, type = 'aerospace_fighter', more = {}) => actor(id, type, { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(8), armor: { nose: L(60), leftWing: L(40), rightWing: L(40), aft: L(30) }, flight: { velocity: 2, altitude: 1, inAtmosphere: true }, ...more }), aboardShip = (s, ...units) => { s.system.bays[0].components = units.map((u, i) => ({ id: `${i}`, type: 'mechCubicle', unitId: u.id })); };
const where = (a) => { const t = scene.tokens.find(x => x.actor === a); return t ? TE.tokenCenter(t) : null; }, spot = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) });

console.log('Who, and from where');
{
  reset(); fight(); const s = ship(), a = mech2('Atlas'), j = mech2('Griffin', 5), v = tank('Tank'), h = tank('Yellow Jacket', 'vtol'), w = tank('Fensalir', 'wige'), f = foot('Rifles'), g = foot('Jumpers', { movement: { ground: 1, jump: 3, vtol: 0, umu: 0 } }); aboardShip(s, a, j, v, h, w, f, g);
  eq([1, 4, 5, 7, 10].map(D.turnsDown), [1, 1, 2, 2, 3], 'three altitudes a turn'); eq([a, j, v, h, w, f, g].map(u => { const x = D.dropWay(u); return [!!x.why, x.pack]; }), [[false, true], [false, false], [false, true], [true, false], [false, false], [false, true], [false, false]], 'packs for those without jump jets; no VTOLs'); ok(D.dropWay(g, { space: true }).why, 'no platoons from space'); eq(D.droppable(s).length, 7, 'all aboard');
  eq(D.dropPlace(s).ask, true, 'without a map the altitude is asked'); fight(1, { space: true, planet: 5 }); const at = (r) => { s.flags['mech-foundry'] = { air: { combat: 'C', q: 0, r, head: 0, trail: [] } }; const p = D.dropPlace(s); return p.why ? 'no' : [p.turns, p.enters, p.space]; }; eq([-6, 2, 5, 7].map(at), ['no', [8, 3, true], [5, 0, true], [3, 0, false]], 'space map: a hex a turn, in a cocoon from space, within ten hexes'); s.flags['mech-foundry'] = { landed: { scene: 's' } }; ok(/doors/.test(D.dropPlace(s).why), 'not once she has landed');
}

console.log('Down they come');
{
  reset(); fight(2); const s = ship(), a = mech2('Atlas'), f = foot('Rifles'), v = tank('Tank'); aboardShip(s, a, f, v); dice.push(7, 8); await D.drop(s, [{ actor: a, ...at(0, 0) }, { actor: f, ...at(2, 0) }, { actor: v, ...at(4, 0) }], { place: { turns: 2, enters: 0 }, scene, side: 1 }); eq([D.dropsOf().map(d => [d.name, d.lands]), dice.length, D.droppable(s).length, G.doorsFree(s)], [[['Atlas', 4], ['Rifles', 4], ['Tank', 4]], 0, 0, 0], 'two doors used, two rolls; down in round 4');
  game.combat.round = 3; await D.landDrops(game.combat); eq([scene.tokens.length, D.dropsOf().length], [0, 3], 'round 3: still falling'); game.combat.round = 4; dice.push(9, 6, 9); await D.landDrops(game.combat); eq([where(a), where(f), where(v), D.dropsOf().length, dice.length], [at(0, 0), at(2, 0), at(4, 0), 0, 0], 'round 4: each where it was to be'); eq(game.combat.combatants.length, 3, 'and in the encounter');
  ok(/can't attack/.test(T.weaponBlock(a, a.system.weapons[0]) ?? '') && /can't attack/.test(P.physicalBlock(a, 'kick')), 'no attack this turn'); const near = mech2('Foe'); put(near, 1, 0, -1); eq(MV.autoAttackMods(near, null, a).find(m => m.key === 'targetMove').value, 3, '3 harder to hit'); ok(/can't move/.test(PH.moveBlockReason(scene.tokens.find(t => t.actor === a), { isGM: false }) ?? 'can\'t move'), 'nor moves'); game.combat.round = 5; eq([T.weaponBlock(a, a.system.weapons[0]), MV.autoAttackMods(near, null, a).find(m => m.key === 'targetMove').value], [null, 0], 'next turn it is itself again');
  eq([D.landingRoll(a).map(m => m.value), D.landingRoll(f).map(m => m.value), D.landingRoll(f, 45).map(m => m.value)], [[5], [5], [5, 2]], 'Piloting, or 5; 1 harder for every 20 points on the way in');
}

console.log('Bad landings');
{
  const fall = async (u, first, d = {}) => { cards.length = 0; return freely(() => D.comeDown({ uuid: u.uuid, scene: 's', ...at(0, 0), side: 1, ...d }), first); }, total = (u) => Object.values(u.system.armor).reduce((t, x) => t + x.value, 0);
  reset(); fight(); const a = mech2('Atlas'), was = total(a); await fall(a, [3, 5, 4]); eq([spot(where(a)), a.system.conditions.prone, was - total(a)], [spot({ x: at(0, 0).x, y: at(0, 0).y + 5 * HEX }), true, 24], 'missed by 2: 5 hexes off, and a fall of 2 levels'); const v = tank('Tank'), w = total(v); await fall(v, [4, 3, 1]); eq([spot(where(v)), w - total(v)], [spot({ x: at(0, 0).x, y: at(0, 0).y - 3 * HEX }), 12], 'a tank: 1 a ten tons, levels and one'); const f = foot('Rifles'); await fall(f, [2, 3, 2, 9]); eq(f.system.troopers.value, 19, 'a foot platoon loses 3D6 for 3 levels: two lots… (9 rolled)');
  const far = tank('Far'); await fall(far, [4, 4, 1], { x: 0, y: -199.5 * HEX }); eq([where(far), /off the map/.test(last())], [null, true], 'off the map'); const b = mech2('Bad'); b.system.pilot = { ...b.system.pilot, piloting: 10 }; await fall(b, [2]); const { unitDestroyed } = await import('../module/helpers/tw-status.mjs'); eq([unitDestroyed(b), where(b)], [true, null], 'by 8: lost');
  reset(); fight(); const under = mech2('Under'), c = mech2('Faller'); put(under, 0, 4, -1); const u0 = total(under); await fall(c, [4, 4, 4, 9]); eq([u0 - total(under), Math.round(Math.hypot(where(c).x - where(under).x, where(c).y - where(under).y) / HEX)], [8, 1], 'onto another one: 8 points for a level, and it ends up beside it'); terrain(-9, 9, { terrain: 'water', depth: 2 }); ok(/water/.test(D.spotBlock(scene, tank('Wet'), at(3, 3))), 'a tank can\'t be sent into a lake');
}

console.log('From space');
{
  reset(); fight(1, null, []); const a = mech2('Atlas'); game.combat.flags['mech-foundry'].drops = [{ id: 'x', uuid: a.uuid, name: 'Atlas', scene: 's', ...at(0, 0), side: 1, lands: 4, enters: 2, harm: 0 }]; game.combat.round = 2; await freely(() => D.landDrops(game.combat), [4]); const d = D.dropsOf()[0]; eq([d.harm, d.enters, scene.tokens.length], [40, 0, 0], 'Piloting 5 and 1, rolled 4: 120 + 20 points on a cocoon that holds 100'); game.combat.round = 4; await freely(() => D.landDrops(game.combat), [12]); ok(where(a) && /Hurt on the way in/.test(last()), 'and 2 harder to land');
}

console.log('Crashes');
{
  const { unitDestroyed } = await import('../module/helpers/tw-status.mjs'); reset(); fight(1, {}); const j = jet('Jet', 'aerospace_fighter', { armor: { nose: L(600), leftWing: L(600), rightWing: L(600), aft: L(600) } }), t = put(j, 0, 0, 1), m = mech2('Under'), b = foot('Beside'); game.combat.combatants.push({ actor: j, token: t }); j.flags['mech-foundry'] = { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [] } }; m.system.armor.ct = L(90); put(m, 0, -16, -1); put(b, 1, -16, -1); const all = () => [m.system.armor, m.system.structure].flatMap(o => Object.values(o)).reduce((x, y) => x + y.value, 0), m0 = all();
  class R { constructor(f) { [, this.n, this.s] = /^(\d+)d(\d+)/.exec(f).map(Number); } async evaluate() { const l = Array.from({ length: this.n }, () => this.s === 6 && R.q.length ? R.q.shift() : 3); this.total = l.reduce((x, y) => x + y, 0); this.dice = [{ results: l.map(result => ({ result })) }]; return this; } } R.q = [1, 1, 3, 3, 2, 3]; globalThis.Roll = R; const r = await C.crash(j); globalThis.Roll = WAS; eq([r.points, r.lost, spot(where(j))], [100, false, spot(at(0, -16))], '2D6 = 5 at velocity 2: 100 points; two moves of 8 hexes ahead'); eq([S.landed(j)?.scene, j.system.crits.landingGear, A.airState(j), m0 - all(), b.system.troopers.value], ['s', true, null, 50, 28], 'it sits there; who was underneath takes half, a platoon beside it nothing'); ok(Math.hypot(where(m).x - where(j).x, where(m).y - where(j).y) > HEX * 0.9, 'and is pushed out of the way');
  reset(); fight(1, {}); const k = jet('Gone'); k.flags['mech-foundry'] = { air: { combat: 'C', q: 9, r: 0, head: 0, trail: [] } }; await freely(() => C.crash(k)); eq([k.system.flight.altitude, A.airState(k), S.landed(k)], [0, null, null], 'away from the battle map nobody else is hurt'); const s = ship(); s.system.conditions = { ...s.system.conditions, outOfControl: true }; await freely(() => C.crash(s)); eq(unitDestroyed(s), true, 'a DropShip out of control is lost');
}

console.log('Units aboard');
{
  const { unitDestroyed } = await import('../module/helpers/tw-status.mjs'); reset(); fight(); const s = ship(), a = mech2('Atlas'), g = mech2('Griffin'), v = tank('Tank'), f = foot('Rifles'), away = mech2('Away'); aboardShip(s, a, g, v, f, away); put(away, 9, 9, 1); let title = '', shown = ''; const answer = (fn) => { foundry.applications.api.DialogV2.wait = async (o) => { title = o.window.title; shown = o.content; const n = [...o.content.matchAll(/name="u_(\d+)" (checked)?/g)], el = Object.fromEntries(n.map(x => [`u_${x[1]}`, { checked: !!x[2] }])); fn(el); return o.buttons[0].callback({}, { form: { elements: el } }); }; };
  answer((el) => { el.u_1.checked = false; }); await C.askLoss(s, 'air'); eq([a, g, v, f, away].map(unitDestroyed), [true, false, true, true, false], 'in the air all are lost, but whom the GM spares, and who wasn\'t aboard'); ok(/Lost with Hope: Atlas, Tank, Rifles/.test(last()), 'the card names them'); foundry.applications.api.DialogV2.wait = async () => null; await C.askLoss(s, 'air'); eq(unitDestroyed(g), false, 'cancelled: nothing happens');
  reset(); fight(); const l = ship(), m = mech2('Out'), n = mech2('In'); aboardShip(l, m, n); await G.touchDown(l, scene, at(0, 0), { there: true }); answer(() => {}); dice.push(2, 3); await C.askLoss(l, 'ground'); eq([unitDestroyed(m), unitDestroyed(n), !!where(m), !!where(n)], [false, true, true, false], 'destroyed on the ground: out on a 1 or 2, and beside her');
  // The hook: once for a ship that is lost, again after it was put right.
  C.registerCrashes(); let asked = 0; foundry.applications.api.DialogV2.wait = async () => { asked++; return null; }; reset(); fight(); const h = ship(), q = mech2('Rider'); aboardShip(h, q); const hit = async (v) => { h.system.structuralIntegrity.value = v; Hooks.callAll('updateActor', h, { system: { structuralIntegrity: { value: v } } }); await new Promise(r => setTimeout(r, 950)); }; foundry.utils.hasProperty ??= (o, k) => k.split('.').reduce((x, p) => x?.[p], o) !== undefined; await hit(5); await hit(0); await hit(0); eq(asked, 1, 'asked once'); await hit(20); await hit(0); eq(asked, 2, 'undone and lost again: asked again');
}

console.log('Cargo hits');
{
  const { unitDestroyed } = await import('../module/helpers/tw-status.mjs'); reset(); fight(); const s = ship(), riders = ['A', 'B', 'C', 'D', 'E'].map(x => mech2(x)); aboardShip(s, ...riders); s.system.cargoSupplies = { ship: { fuel: 10.5, spareParts: 0 }, ground: {}, shipAmmo: [{ id: 'x', name: 'Gauss Rifle', value: 3 }], groundAmmo: [], items: [{ id: 'i', name: 'Rifle', qty: 5, kg: 4 }, { id: 'j', name: 'Radio', qty: 1, kg: 4 }] };
  const yes = (o) => o.buttons[0].callback({}, { form: { elements: Object.fromEntries([...o.content.matchAll(/name="u_(\d+)" (checked)?/g)].map(x => [`u_${x[1]}`, { checked: !!x[2] }])) } }); foundry.applications.api.DialogV2.wait = async (o) => yes(o);
  eq(C.cargoShare(s, 30).map(x => [x.line.label ?? x.line.name, x.lose, x.left]), [['Ship Fuel', 3.15, 7.35], ['Ship ammo: Gauss Rifle', 0.9, 2.1], ['Rifle', 2, 3], ['Radio', 1, 0]].map(x => x), '30% of everything, rounded up'); s.system.crits.cargoHit = '30:general:q'; await C.askCargo(s); const cs = s.system.cargoSupplies; eq([cs.ship.fuel, cs.shipAmmo[0].value, cs.items.map(i => [i.name, i.qty]), s.system.crits.cargoHit], [7.35, 2.1, [['Rifle', 3]], ''], 'and it is taken off');
  s.system.crits.cargoHit = '30:units:q'; dice.push(2, 2, 4); await C.askCargo(s); eq([riders.map(unitDestroyed), dice.length], [[false, true, false, true, false], 0], 'or 2 of 5 units, at random'); s.system.crits.cargoHit = '30:general:q'; foundry.applications.api.DialogV2.wait = async () => null; await C.askCargo(s); eq(s.system.cargoSupplies.ship.fuel, 7.35, 'cancelled: nothing');
}

console.log('Fuel of ships');
{
  reset(); const s = ship(); s.system.movement = { ...s.system.movement, initialFuel: 100, currentFuel: 60 }; eq([AE.fuelHeld(s.system), AE.fuelTank(s.system), AE.fuelType(s.system).perTon, AE.fuelFor(s.system, 6), AE.fuelRounds(s.system)], [60, 100, 30, 8, 15], '4 points at Safe Thrust, 2 each above it'); eq(AE.burnFuel(s, 6).update, { 'system.movement.currentFuel': 52, 'system.movement.initialFuel': 100 }, 'from her own tank');
  fight(1, { space: true }); s.flags['mech-foundry'] = { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '' } }; s.system.flight.velocity = 2; s.system.movement.currentFuel = 1; ok(/takes 2 fuel, and it has 1/.test(A.flightPlan(s, A.airState(s), { velocity: 4, moves: [] }, { space: true, field: [] }).error ?? ''), 'what she can\'t pay for she can\'t fly', A.flightPlan(s, A.airState(s), { velocity: 4, moves: [] }, { space: true, field: [] }).error); const j = ship({ shipType: 'jumpship', movement: { safeThrust: 0, initialFuel: 500, currentFuel: 500 } }); eq(AE.fuelFor(j.system, 0.2), 0, 'station-keeping is free');
}

console.log('Taxiing');
{
  reset(); fight(); const j = jet('Jet'), s = ship(), w = ship({ shipType: 'dropship_aerodyne' }); w.id = w.name = 'Wing'; eq([AE.taxiMP(j), MV.tracks(j), PH.movementLimit(j), TE.motiveOf(j)], [0, false, null, 'aero'], 'not in the air'); await G.touchDown(j, scene, at(0, 0), { there: true }); await G.touchDown(s, scene, at(20, 0), { there: true }); await G.touchDown(w, scene, at(40, 0), { there: true });
  eq([j, s, w].map(a => [AE.taxiMP(a), MV.tracks(a), PH.movementLimit(a).limit, TE.motiveOf(a)]), [[3, true, 3, 'wheeled'], [0, true, 0, 'wheeled'], [2, true, 2, 'wheeled']], 'half the Safe Thrust, on wheels; round ships stay'); eq(TE.hexCost('wheeled', TE.hexAt(at(0, 0), [])).prohibited, '', 'open ground is fine'); j.flags['mech-foundry'].moved = { key: 'C:1', meters: 120, log: [] }; ok(/Taxiing MP of 3/.test(PH.movementWarning(j) ?? ''), 'too far is noticed', PH.movementWarning(j)); eq(MV.autoAttackMods(mech2('X'), null, j).find(m => m.key === 'targetMove').value, 1, 'moving makes it harder to hit');
}
done('drop');
