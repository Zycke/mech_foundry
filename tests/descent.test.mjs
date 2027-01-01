/** A DropShip comes down from space: the air map of a battle in space, hanging on her drive, shots at her and from her, the place she shows, the landing. Run: node tests/descent.test.mjs */
import { MockDocument, cards, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';
import { L, clear, place, scene, unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
globalThis.Hooks = { on() {}, once() {}, callAll() {} }; globalThis.Combat ??= class {}; globalThis.Combatant ??= class {}; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true; game.user.isGM = true; game.user.targets = new Set(); CONST.REGION_VISIBILITY = { LAYER: 0, ALWAYS: 2 };
Object.assign(scene, { dimensions: { sceneX: -1000, sceneY: -1000, sceneWidth: 2000, sceneHeight: 2000, sceneRect: { x: -1000, y: -1000, width: 2000, height: 2000 } } }); Object.assign(canvas.dimensions, scene.dimensions);
const [A, P, R, G, F, T, AF, O, D] = await Promise.all(['helpers/tw-air', 'helpers/tw-planet', 'helpers/tw-air-runs', 'helpers/tw-landed', 'apps/ship-fire', 'helpers/tw-combat', 'helpers/tw-aero-flight', 'helpers/tw-overflight', 'helpers/tw-drop'].map(n => import(`../module/${n}.mjs`)));
let n = 0; const roster = []; class Doc extends MockDocument { testUserPermission() { return true; } getActiveTokens() { return []; } }
scene.createEmbeddedDocuments = async (type, list) => type !== 'Token' ? [] : list.map(d => { const actor = roster.find(a => a.id === d.actorId), doc = new MockDocument({ documentName: 'Token', ...d, id: `g${++n}`, uuid: `T.g${n}`, actor, parent: scene }); doc.delete = async () => { scene.tokens.splice(scene.tokens.indexOf(doc), 1); }; scene.tokens.push(doc); return doc; });
game.scenes = { get: () => scene, [Symbol.iterator]: () => [scene][Symbol.iterator]() }; game.actors = Object.assign(roster, { get: (id) => roster.find(a => a.id === id) });
const bay = (id, arc, more = {}) => ({ id, arc, name: '2× PPC', heat: '20', short: '20', medium: '20', long: '', ext: '', capital: false, ammo: '', ...more });
const make = (id, type, side, at, system) => { const a = new Doc({ id, type, name: id, uuid: `A.${id}`, items: [], statuses: new Set(), prototypeToken: { disposition: side, texture: { src: '' }, width: 1, height: 1 }, flags: { 'mech-foundry': at ? { air: { combat: 'C', q: 0, r: 0, head: 0, trail: [], done: '', ...at } } : {} }, system: { ...templateData('Actor', type), ...system } }); a.getTokenDocument = async (m) => ({ toObject: () => ({ name: a.name, ...m }) }); roster.push(a); return a; };
const ship = (id, side, at, more = {}) => make(id, 'naval_ship', side, at, { shipType: 'dropship_spheroid', tonnage: 3600, armor: { nose: L(200), left: L(180), right: L(180), aft: L(130) }, structuralIntegrity: L(20), movement: { safeThrust: 4, maxThrust: 6, heatSinks: 200 }, flight: { velocity: 2, altitude: 0, inAtmosphere: true }, weapons: [bay('n', 'nose'), bay('l', 'leftFront'), bay('r', 'rightFront'), bay('a', 'aft')], ...more });
const jet = (id, side, at, more = {}) => make(id, 'aerospace_fighter', side, at, { tonnage: 50, thrust: { safe: 6, max: 9 }, structuralIntegrity: L(8), armor: { nose: L(60), leftWing: L(40), rightWing: L(40), aft: L(30) }, heatSinks: { count: 10, type: 'single' }, flight: { velocity: 2, altitude: 3, inAtmosphere: true }, weapons: [{ id: 'l', name: 'Large Laser', location: 'Nose', damage: 8, heat: 8, aeroRange: 'medium' }], crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, ...more });
const battle = (units, { phase = 'Movement', round = 1, space = true, planet = 10 } = {}) => { game.combat = { id: 'C', started: true, round, phaseName: phase, scene, flags: { 'mech-foundry': { air: { on: true, mode: 'fly', space, planet } } }, getFlag: () => null, combatants: units.map((a, i) => ({ id: `c${i}`, actor: a, name: a.name, token: scene.tokens.find(t => t.actor === a) ?? null })), createEmbeddedDocuments: async (_t, l) => { for (const d of l) game.combat.combatants.push({ ...d, actor: roster.find(a => a.id === d.actorId) }); }, async update() {} }; };
const reset = () => { clear(); roster.length = 0; dice.length = cards.length = messages.length = warnings.length = 0; }, plan = (a, p) => A.flightPlan(a, A.airState(a), p, { space: A.inSpace(a), field: A.fieldHexes() }), said = () => JSON.stringify(cards.at(-1)), st = (a) => A.airState(a);

console.log('Off the space map');
reset(); const hope = ship('Hope', 1, { r: 14, head: 0 }), high = jet('High', -1, { q: 0, r: 3 }, { flight: { velocity: 2, altitude: 0 } }), low = jet('Low', -1, { q: 0, r: 3, head: 0, low: true });
{
  battle([hope, high, low]); hope.system.flight.velocity = 0; Object.assign(st(hope), { r: 15 }); await P.afterAir(hope);
  eq([A.inSpace(hope), st(hope).entering, hope.system.flight.altitude, hope.system.flight.velocity], [false, true, 10, 0], 'on the air map at altitude 10; a round ship has no velocity there');
  eq([A.inSpace(high), A.sameMap(hope, high), A.sameMap(hope, low)], [true, false, true], 'the others stay where they are'); Object.assign(st(hope), { entering: false }); hope.system.flight.altitude = 3;
  ok(/out in space|down in the air/.test(A.airShot(high, hope).why), 'no shots from one map to the other', A.airShot(high, hope).why); eq([A.airShot(low, hope).why, A.airShot(low, hope).range], ['', 3], 'but on the same one'); hope.system.flight.altitude = 10;
}

console.log('Coming down');
{
  eq([plan(hope, {}), plan(hope, { altitude: 8 }), plan(hope, { altitude: 8, moves: ['H2'] }), plan(hope, { altitude: 10, roll: true })].map(f => [f.error, f.thrust, f.end.q, f.end.head]), [['', 2, 0, 0], ['', 0, 0, 0], ['', 1, 1, 0], ['', 3, 0, 3]], 'staying up takes 2 thrust, coming down none, a hex to the side 1, turning her other side 1');
  ok(/down 3 altitudes, 3 harder/.test(plan(hope, { altitude: 7 }).warn.join()), 'three or more: a Control Roll'); ok(/fly into the ground/.test(plan(hope, { altitude: 0 }).error), 'not into the ground'); ok(/back onto the space map/.test(plan(hope, { altitude: 11 }).warn.join()), 'up again at altitude 10');
  eq(A.stepsTo(hope, st(hope), {}, { q: 1, r: 0 }, { space: false }), ['H2'], 'a click on the next hex'); eq(A.stepsTo(hope, st(hope), {}, { q: 2, r: 0 }, { space: false }), null, 'no further');
  await A.flyPlan(hope, { altitude: 8 }); eq([hope.system.flight.altitude, dice.length, st(hope).over, A.hasFlown(hope)], [8, 0, true, true], '10 to 8 without a roll, over the battle map');
  game.combat.round = 2; dice.push(11); await A.flyPlan(hope, { altitude: 4 }); const roll = cards.map(c => c.context?.results?.[0]).filter(Boolean).at(-1); eq([hope.system.flight.altitude, roll?.tn, roll?.success], [4, 11, true], '8 to 4: Piloting 5, 2 for the atmosphere, 4 for the altitudes');
  const wing = ship('Wing', 1, { r: 0, head: 0, low: true }, { shipType: 'dropship_aerodyne', flight: { velocity: 5, altitude: 5 } }); eq([AF.straightMinimum(wing, 5), plan(wing, { moves: ['F', 'L'] }).turns[0]?.cost, plan(wing, { moves: ['F', 'F', 'L'] }).turns[0]?.cost], [2, 3, 0], 'one with wings flies like a fighter, and turns more slowly');
}

console.log('Shots at her, and hers');
{
  const a = unit('mech', { tonnage: 75, weapons: [{ id: 'g', name: 'Gauss Rifle', location: 'RA', damage: 15, heat: 1, rangeMin: 0, rangeS: 7, rangeM: 15, rangeL: 22 }] }, 'Atlas'), t = place(a, 4, 0, { disposition: -1 }), foot = unit('infantry', {}, 'Rifles'); await R.settleToken(hope); eq([st(hope).line.a, st(hope).line.a.x === st(hope).line.b.x], [{ x: 0, y: 0 }, true], 'she hangs over the middle of the map');
  await O.syncGhost(hope); const g = R.ghostOf(hope), her = { document: g, actor: hope, name: 'Hope', center: { x: 0, y: 0 } }; eq([!!g, Math.round(g.width * 10), g.alpha], [true, 300, 0.6], 'a ghost of her, three hexes wide');
  let s = R.skyShot(t, her); eq([s.why, s.range, s.side], ['', 4 + 8, 'right'], '4 hexes away and at altitude 4: 12, and always in the side'); hope.system.flight.altitude = 9; ok(/sees no higher than 8/.test(R.skyShot(t, her).why), 'not above altitude 8'); hope.system.flight.altitude = 4;
  ok(/nothing that reaches what flies/.test(T.targetBlock(foot, hope)), 'a rifle platoon can\'t'); { const was = foot.system.weaponType; foot.system.weaponType = 'lrm'; eq(T.targetBlock(foot, hope), null, 'one with LRMs can'); foot.system.weaponType = was; } eq(T.targetBlock(a, hope), null, 'a \'Mech can'); ok(!R.skyShot(her, { ...t, document: t.document }), 'and her own shots at the ground are no fire from the ground');
  game.combat.phaseName = 'Weapon Attack'; const v = F.shipView(hope, { actor: low }), rows = Object.fromEntries(F.bayRows(hope, low, { range: v.range, angle: 100, side: v.side, atmo: 0, screen: false, other: 0 }).rows.map(x => [x.id, x.why])); eq([rows.n, rows.r, !!rows.l, !!rows.a], ['', '', true, true], 'at a fighter to her right: her nose, which points up, and her right side');
  eq(F.shipTargets(hope).map(x => x.name), ['Low'], 'only at those on her map'); eq([R.runBlock(hope, 'strike'), R.runBlock(hope, 'strafe')], ['', 'Round DropShips and small craft only strike.'], 'she can strike the ground');
  const target = { actor: a, name: 'Atlas', document: t.document, center: t.center }, k = G.groundRows(hope, target), by = Object.fromEntries(k.rows.map(x => [x.id, x])); ok(k.shared.some(m => m.label === 'Striking' && m.value === 2) && by.n.why && by.l.why && by.r.why && !by.a.why, 'only what points down, 2 harder (p. 243)', JSON.stringify([k.shared, k.rows.map(x => [x.id, x.why, x.tn])]));
  const whole = Object.values(a.system.armor).reduce((x, y) => x + y.value, 0); foundry.applications.api.DialogV2.wait = async () => ({ target: 0, other: 0, ids: k.rows.filter(x => !x.why).map(x => x.id) }); dice.push(...Array(30).fill(8)); const shots = await F.openStrike(hope, target); dice.length = 0;
  ok(shots?.length === 2 && Object.values(a.system.armor).reduce((x, y) => x + y.value, 0) < whole, 'two PPCs, each by itself', JSON.stringify(shots?.map(x => [x.tn, x.hit]))); eq([hope.system.flight.altitude, hope.flags['mech-foundry'].aeroTurn.airToGround], [3, true], 'she comes down an altitude, and is easier for fighters'); await F.openStrike(hope, target); ok(/has fired this turn/.test(warnings.at(-1)), 'once a turn');
  eq(D.dropPlace(hope).turns, 1, 'troops drop from her altitude');
}

console.log('Showing the place, and landing');
{
  const { AOEHelper } = await import('../module/helpers/aoe-helper.mjs'); game.combat.phaseName = 'Movement'; game.combat.round = 3; ok(/At altitude 1 \(she is at 3\)/.test(G.siteBlock(hope)), 'only at altitude 1'); await A.flyPlan(hope, { altitude: 1 }); eq([G.siteBlock(hope), hope.system.flight.altitude], ['', 1], 'down at 1');
  let asked = 0; AOEHelper._placeRegionInteractive = async () => { asked++; return { x: 300, y: -200 }; }; const site = await G.chooseSite(hope); eq([site.x, site.y, site.key, asked], [300, -200, 'C:3', 1], 'she shows where'); eq(st(hope).line.a, { x: 300, y: -200 }, 'and hangs over it'); ok(/In her exhaust as they stand: Atlas/.test(said()), 'everybody is told, and who is in reach', said().slice(0, 400));
  ok(/has flown this turn/.test(G.landingBlock(hope)), 'not this turn'); const pic = G.sitePicture(hope, scene, site); eq([pic.rings.length, pic.odds.lines], [6, ['Hope lands here', 'Next turn', 'Now at altitude 1: +2 hexes to shoot at her']], 'what everybody sees'); await A.airEndPhase(game.combat); ok(st(hope).site && st(hope).over && st(hope).line, 'it stays through the End Phase');
  game.combat.round = 4; eq(G.landingBlock(hope), '', 'the turn after she may'); const atlas = scene.tokens.find(t => t.actor?.name === 'Atlas'); Object.assign(atlas, { x: 295, y: -205 }); foundry.applications.api.DialogV2.wait = async (o) => { const f = { heading: { value: '0' }, velocity: { value: '0' }, field: { value: '' }, there: { checked: false } }; return o.buttons[0].callback({}, { form: { elements: f } }); };
  AOEHelper._placeRegionInteractive = async () => { asked++; return { x: -500, y: 500 }; }; dice.push(...Array(80).fill(12)); await G.landShip(hope); dice.length = 0; ok(asked === 2 && warnings.some(w => /can't come down where she meant to. Atlas is right there/.test(w)), 'somebody stands there: she picks another place in the same turn'); const t = scene.tokens.find(x => x.actor === hope);
  eq([!!hope.flags['mech-foundry'].landed?.scene, A.airState(hope), scene.tokens.filter(x => x.actor === hope).length, Math.round(t.x + t.width * 5), hope.system.flight.altitude], [true, null, 1, -500, 0], 'down: her ghost has become her token');
}

console.log('Up again');
{
  game.combat.round = 6; dice.push(...Array(60).fill(12)); await G.liftOff(hope); dice.length = 0; eq([A.inSpace(hope), hope.system.flight.altitude, st(hope).over, hope.system.flight.velocity], [false, 1, true, 0], 'on the air map at altitude 1, where the ground can fire at her'); game.combat.round = 7; await A.flyPlan(hope, { altitude: 4 }); eq(hope.system.flight.altitude, 4, 'three altitudes for 6 thrust'); hope.system.flight.altitude = 10; game.combat.round = 8; await A.flyPlan(hope, { altitude: 11 }); eq([A.inSpace(hope), A.zoneOf(st(hope)), hope.system.flight.altitude], [true, 'air', 0], 'and from altitude 10 back onto the space map');
}

console.log('A battle with only an air map');
{
  reset(); const s = ship('Solo', 1, null); battle([s], { space: false, planet: null }); await A.launch(s, { side: 1 }); eq([!!st(s), s.system.flight.altitude, s.system.flight.velocity], [true, 10, 0], 'a DropShip can fly there too'); const j = ship('J', 1, null, { shipType: 'jumpship' }); await A.launch(j, { side: 1 }); eq(!!st(j), false, 'a JumpShip can\'t');
}
done('descent');
