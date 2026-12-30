/**
 * Indirect fire, artillery and minefields (tw-indirect.mjs, tw-artillery.mjs, tw-mines.mjs).
 * Run: node tests/artillery.test.mjs
 */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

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

const A = await import('../module/helpers/tw-artillery.mjs');
const M = await import('../module/helpers/tw-mines.mjs');
const IND = await import('../module/helpers/tw-indirect.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const mv = await import('../module/helpers/tw-movement.mjs');
const { groundTarget } = await import('../module/helpers/tw-fire.mjs');
const { parseUnitFile } = await import('../module/helpers/megamek-import.mjs');
mv.registerMovementTracking();

const L = (v, max = v) => ({ value: v, max });
const unit = (type, sys = {}, name = type) => {
  const base = templateData('Actor', type);
  if (type === 'mech' || type === 'ground_vehicle') for (const k of Object.keys(base.armor)) base.armor[k] = L(40);
  if (type === 'mech') for (const k of Object.keys(base.structure)) base.structure[k] = L(20);
  return new MockDocument({ type, name, system: { ...base, tonnage: 50, ...(type === 'mech' ? { movement: { walk: 5, jump: 0 } } : {}), ...(type === 'ground_vehicle' ? { movementType: 'tracked', structure: L(20), movement: { cruise: 4, flank: 6 } } : {}), ...sys } });
};
function place(actor, x, y = 0, disposition = 1) {
  const doc = new MockDocument({ documentName: 'Token', id: `t${++n}`, uuid: `Tok.${n}`, actor, name: actor.name, parent: scene, width: 1, height: 1, x: x * HEX - 5, y: y * HEX - 5, rotation: 90, elevation: 0, disposition });
  doc._source = { x: doc.x, y: doc.y, rotation: 90 };
  const update = doc.update.bind(doc);
  doc.update = async (d) => { await update(d); Object.assign(doc._source, d); return doc; };
  const t = { document: doc, actor, name: actor.name, get center() { return { x: doc.x + 5, y: doc.y + 5 }; } };
  actor.getActiveTokens = () => [t];
  scene.tokens.push(doc); canvas.tokens.placeables.push(t);
  return t;
}
const combat = (phaseName = 'Weapon Attack', round = 1) => { game.combat = { id: 'C', round, started: true, scene, phaseName, combatants: [], getFlag: () => null }; };
const clear = (phase) => { scene.tokens = []; scene.regions = []; canvas.tokens.placeables = []; dice.length = 0; messages.length = 0; warnings.length = 0; combat(phase); };
const armor = (a) => Object.values(a.system.armor).reduce((t, x) => t + x.value, 0);
const drain = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
async function move(t, x) {
  const doc = t.document, options = {}, origin = { ...doc._source }, changes = { x: x * HEX - 5 };
  for (const f of hooks.preUpdateToken ?? []) f(doc, changes, options, 'gm');
  Object.assign(doc._source, changes); Object.assign(doc, changes);
  for (const f of hooks.moveToken ?? []) f(doc, { origin, passed: { waypoints: [changes] }, pending: { waypoints: [] } }, options, game.user);
  await drain();
}
/** Answer a dialog by its form; `form` overrides fields. */
let html = '';
const answer = (form = {}) => {
  foundry.applications.api.DialogV2.wait = async (o) => {
    html = o.content;
    const f = {};
    for (const [, a] of o.content.matchAll(/<input([^>]*)>/g)) { const g = (k) => (new RegExp(`${k}="([^"]*)"`).exec(a) || [])[1]; f[g('name')] = { value: g('value') ?? '', checked: /\bchecked\b/.test(a) }; }
    for (const [, name, b] of o.content.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) f[name] = { value: (/value="([^"]*)"[^>]*selected/.exec(b) ?? /value="([^"]*)"/.exec(b))?.[1] ?? '' };
    for (const [k, v] of Object.entries(form)) { if (!f[k]) throw new Error(`no field ${k}`); Object.assign(f[k], v); }
    return o.buttons[0].callback({}, { form: { elements: f } });
  };
};
let cards = [];
foundry.applications.handlebars.renderTemplate = async (_p, d) => { cards.push(d); return ''; };

const LRM = { id: 'lrm', name: 'LRM 20', location: 'RT', damage: 1, heat: 6, clusterSize: 20, rangeMin: 6, rangeS: 7, rangeM: 14, rangeL: 21, ammoType: 'LRM 20', ammo: 6 };
const TOM = { id: 'tom', name: 'Long Tom', location: 'Turret', damage: 0, heat: 20, clusterSize: 0, rangeMin: 0, rangeS: 1, rangeM: 2, rangeL: 30, ammoType: 'Long Tom', ammo: 5 };

console.log('Indirect fire');
{
  clear();
  eq(['LRM 15', 'Streak LRM 10', 'MML 7', "'Mech Mortar 4", 'SRM 6', 'Medium Laser', 'Thunderbolt 10'].map(name => IND.firesIndirectly({ name })), [true, false, true, true, false, false, true], 'which weapons can');
  terrain(4, 6, { terrain: 'clear', level: 5 });
  const a = unit('mech', { weapons: [LRM] }, 'Archer'), s = unit('mech', {}, 'Scout'), foe = unit('mech', {}, 'Foe'), far = unit('mech', {}, 'Behind');
  const at = place(a, 0), sp = place(s, 11, 3), ft = place(foe, 10, 0, -1); place(far, 1, 0);
  eq(IND.spottersFor(at, ft).map(x => x.name), ['Scout'], 'only the unit past the hill can spot');
  s.flags = { 'mech-foundry': { moved: { key: 'C:1', hexes: 4, meters: 120, mode: 'walked', modeSet: true } } };
  const spot = IND.spottersFor(at, ft)[0], shot = IND.indirectShot(LRM, null, foe, { spotter: spot, map: null, terrain: 0 });
  eq(shot.mods.map(m => [m.label, m.value]), [['Indirect fire', 1], ['Spotter walked', 1]], 'indirect +1, the spotter’s walk +1');
  ok(/can't fire indirectly/.test(IND.indirectShot({ name: 'PPC' }, null, foe, { spotter: spot }).why), 'a PPC can’t');
  game.user.targets = new Set([ft]); answer({ w_lrm: { checked: true } }); cards = []; dice.push(11, 7, ...Array(20).fill(6));
  await T.fireWeapons(a, ['lrm']);
  const line = cards.find(c => c.lines)?.lines[0]?.ctx;
  ok(/value="[^"]+" selected>Scout/.test(html), 'out of sight, the dialog picks the spotter');
  ok(line?.hit && line.mods.some(m => m.label === 'Indirect fire') && line.notes.some(x => /Scout spots/.test(x)), 'the volley goes over the hill', JSON.stringify([line?.mods, line?.notes, warnings]));
  eq(mv.autoAttackMods(s, null, foe).find(m => m.key === 'spotting')?.value, 1, 'and the spotter pays for it');
  foe.flags = { 'mech-foundry': { tagged: { key: 'C:1', by: 'x' } } };
  eq(IND.indirectShot(LRM, 'semiguided', foe, { terrain: 2 }).mods.map(m => m.value), [-2], 'semi-guided at a TAGged target: no terrain, no indirect modifier');
  eq(IND.indirectShot({ name: "'Mech Mortar 8" }, null, unit('mech')).mods.map(m => m.value), [1, 2], 'a mortar without a spotter');
  void sp;
}

console.log('Artillery tables');
{
  const k = (w) => { const x = A.artilleryKind(w); return x && [x.damage, x.radius, x.hexes]; };
  eq([k(TOM), k({ name: 'Sniper', rangeL: 18 }), k({ name: 'Thumper', rangeL: 21 }), k({ name: 'Arrow IV', rangeL: 8 }), k({ name: 'Long Tom Cannon', rangeL: 20 }), k({ name: 'Sniper Rifle', ap: true })],
    [[25, 2, 510], [20, 1, 306], [15, 1, 357], [20, 1, 136], [20, 1, 20], null], 'damage, radius and range');
  eq([5, 17, 18, 136, 137, 255, 357, 442, 500].map(h => A.flightTurns(h)), [0, 0, 1, 1, 2, 2, 3, 4, 5], 'flight times');
  eq([A.artilleryMod(10, true), A.artilleryMod(10, false), A.artilleryMod(40, false)], [4, 4, 7], 'base modifiers');
}

const I_live = (a) => (a.system.troopers ?? []).filter(t => t.damage < 6).length;
console.log('A fire mission');
{
  clear();
  const gun = unit('ground_vehicle', { weapons: [TOM] }, 'Long Tom'), gt = place(gun, 0);
  const near = unit('mech', {}, 'Near'), next = unit('mech', {}, 'Next'), out = unit('mech', {}, 'Out'), sq = unit('battle_armor', { armorValue: 5, troopers: [] }, 'Squad');
  place(near, 50, 0, -1); place(next, 51, 0, -1); place(out, 53, 0, -1); place(sq, 50, 1, -1);
  answer({ a_tom: { checked: true } });
  await A.orderFire(gun, gt, { x: 50 * HEX, y: 0 });
  const m = gun.flags['mech-foundry'].fireMissions?.[0];
  eq([m?.lands, m?.mods.reduce((t, x) => t + x.value, 0), gun.system.weapons[0].ammo, /value="direct"/.test(html)], [2, 11, 4, false], 'fifty hexes away: Gunnery 4 + 7, lands next turn');
  ok(scene.regions.some(r => r.visibility === 1), 'the GM alone sees where');
  await A.landArtillery(game.combat);
  eq(armor(near), armor(unit('mech')), 'nothing lands this turn');
  combat('Weapon Attack', 2); dice.push(12, ...Array(80).fill(5)); cards = [];
  await A.landArtillery(game.combat);
  const whole = (a) => armor(a) + Object.values(a.system.structure).reduce((t, x) => t + x.value, 0), lost = (a) => whole(unit('mech')) - whole(a);
  eq([lost(near), lost(next), lost(out)], [25, 15, 0], '25 in its hex, 15 a hex away, none at three');
  eq(I_live(sq), 0, 'and every trooper of a squad takes it all');
  eq(gun.flags['mech-foundry'].fireMissions, [], 'the mission is spent');
  dice.length = 0; answer({ a_tom: { checked: true } });
  await A.orderFire(gun, gt, { x: 50 * HEX, y: 0 });
  combat('Weapon Attack', 3); dice.push(...Array(80).fill(5));
  await A.landArtillery(game.combat);
  eq(lost(near), 50, 'the same hex again: no roll needed');
}
{
  clear();
  const gun = unit('ground_vehicle', { weapons: [TOM] }, 'Long Tom'), gt = place(gun, 0), eye = unit('mech', {}, 'Eye'); place(eye, 45);
  answer({ a_tom: { checked: true } });
  await A.orderFire(gun, gt, { x: 60 * HEX, y: 0 });
  combat('Weapon Attack', 2); dice.push(9, 1);
  await A.landArtillery(game.combat);
  const mark = scene.regions.find(r => r.flags['mech-foundry']?.mark === 'blast');
  eq([mark?.shapes[0].x, mark?.shapes[0].y], [60 * HEX, -2 * HEX], 'missed by two: two hexes off');
  eq(gun.flags['mech-foundry'].artilleryLog[0].adjust, 1, 'watched by a friend, the next is 1 easier');
  await A.orderFire(gun, gt, { x: 60 * HEX, y: 0 });
  combat('Weapon Attack', 3); dice.length = 0; dice.push(10); cards = [];
  await A.landArtillery(game.combat);
  ok(gun.flags['mech-foundry'].artilleryLog[0].hit, 'and hits on a 10 instead of an 11');
  // In sight and close: direct fire lands at once.
  answer({ a_tom: { checked: true }, how: { value: 'direct' } }); dice.length = 0; dice.push(8);
  await A.orderFire(gun, gt, { x: 10 * HEX, y: 0 });
  eq([dice.length, gun.system.weapons[0].ammo], [0, 2], 'ten hexes off, directly: 8 needed, at once');
}

console.log('Homing');
{
  clear();
  const ARROW = { ...TOM, id: 'arrow', name: 'Arrow IV', rangeL: 8, ammoType: 'Arrow IV', ammo: 0, homingAmmo: 2 };
  const a = unit('mech', { weapons: [ARROW] }, 'Catapult'), at = place(a, 0), foe = unit('mech', {}, 'Foe'); place(foe, 14, 0, -1);
  answer({ a_arrow: { checked: true } });
  await A.orderFire(a, at, { x: 10 * HEX, y: 0 });
  eq([a.system.weapons[0].homingAmmo, a.flags['mech-foundry'].fireMissions.length], [1, 1], 'a homing round waits for the TAG');
  await A.landArtillery(game.combat);
  eq(a.flags['mech-foundry'].fireMissions.length, 1, 'not at the start of the phase');
  foe.flags = { 'mech-foundry': { tagged: { key: 'C:1', by: 'x' } } };
  combat('Physical Attack'); dice.push(4, 7, 7, 7);
  await A.landArtillery(game.combat, { homing: true });
  eq(armor(unit('mech')) - armor(foe), 20, 'then it strikes the designated unit for 20 in one place');

  // The splash is in the target's hex, not the one aimed at; a Nemesis pod next to it may draw the round.
  clear();
  const b = unit('mech', { weapons: [structuredClone(ARROW)] }, 'Catapult'), bt = place(b, 0), lit = unit('mech', {}, 'Lit'), beside = unit('mech', {}, 'Beside'), aimed = unit('mech', {}, 'Aimed at');
  place(lit, 14, 0, -1); place(beside, 14.1, 0, -1); place(aimed, 10, 0, -1);
  lit.flags = { 'mech-foundry': { tagged: { key: 'C:1', by: 'x' } } };
  answer({ a_arrow: { checked: true } });
  await A.orderFire(b, bt, { x: 10 * HEX, y: 0 }); combat('Physical Attack'); dice.push(4, 7, 7, 7, 7);
  await A.landArtillery(game.combat, { homing: true });
  const lost = (x) => armor(unit('mech')) - armor(x); dice.length = 0;
  eq([lost(lit), lost(beside), lost(aimed)], [20, 5, 0], 'and 5 to whatever shares its hex');
  clear();
  const c = unit('mech', { weapons: [structuredClone(ARROW)] }, 'Catapult'), ct = place(c, 0), lure = unit('mech', {}, 'Lure'), lit2 = unit('mech', {}, 'Lit');
  place(lit2, 14, 0, -1); place(lure, 15, 0, -1);
  lit2.flags = { 'mech-foundry': { tagged: { key: 'C:1', by: 'x' } } }; lure.flags = { 'mech-foundry': { narc: [{ by: 'y', kind: 'nemesis' }] } };
  answer({ a_arrow: { checked: true } });
  await A.orderFire(c, ct, { x: 10 * HEX, y: 0 }); combat('Physical Attack'); dice.push(2, 9, 7, 7);
  await A.landArtillery(game.combat, { homing: true }); dice.length = 0;
  eq([lost(lit2), lost(lure)], [0, 20], 'a Nemesis pod next to it draws the round on a 1–3');
}

console.log('Smoke and Inferno IV');
{
  const SM = await import('../module/helpers/tw-smoke.mjs'), { hexAt, terrainRegions } = await import('../module/helpers/tw-terrain.mjs');
  const at = (x, y = 0) => hexAt({ x: x * HEX, y: y * HEX }, terrainRegions(scene));
  clear();
  const gun = unit('mech', { weapons: [{ ...TOM, id: 'arrow', name: 'Arrow IV', rangeL: 8, ammoType: 'Arrow IV', ammo: 0, smokeAmmo: 2, inferno4Ammo: 1 }] }, 'Catapult'), gt = place(gun, 0);
  answer({ a_arrow: { checked: true }, r_arrow: { value: 'smoke' }, how: { value: 'direct' } }); dice.push(12);
  await A.orderFire(gun, gt, { x: 10 * HEX, y: 0 });
  eq([at(10).smoke, at(11).smoke, at(12).smoke, gun.system.weapons[0].smokeAmmo], ['heavy', 'heavy', null, 1], 'smoke over the hex and the six around it');
  const set = (o, d) => { for (const [k, v] of Object.entries(d)) { const ks = k.split('.'); let t = o; while (ks.length > 1) t = t[ks.shift()] ??= {}; t[ks[0]] = v; } };
  scene.regions.forEach(r => { r.update = async (d) => set(r, d); });
  const ages = []; for (const round of [1, 2, 3]) { combat('End', round); await SM.thinSmoke(game.combat); ages.push(at(10).smoke); }
  eq(ages, ['heavy', 'light', null], 'light at the end of the next turn, gone after the one that follows');
  combat(); const foe = unit('mech', {}, 'Foe'), tank = unit('ground_vehicle', {}, 'Tank'); place(foe, 11, 0, -1); place(tank, 14, 0, -1);
  answer({ a_arrow: { checked: true }, r_arrow: { value: 'inferno4' }, how: { value: 'direct' } }); dice.push(12);
  await A.orderFire(gun, gt, { x: 10 * HEX, y: 0 }); dice.length = 0;
  eq([!!at(10).fire, !!at(11).fire, !!at(12).fire, foe.flags['mech-foundry'].externalHeat.value], [true, true, false, 10], 'Inferno IV: seven hexes burn, 10 heat to a ’Mech in them');
  // Missiles: heavy smoke from a rack worth more than 5, light from a small one; 15 points sweep mines.
  clear(); const lrm = (n, o) => ({ id: 'l', name: `LRM ${n}`, location: 'LT', damage: 1, clusterSize: n, heat: 1, rangeMin: 0, rangeS: 7, rangeM: 14, rangeL: 21, ammoType: 'LRM', ammo: 5, ...o });
  const shoot = async (w, extra) => { const u = unit('mech', { weapons: [w] }, 'Launcher'); place(u, 0); answer({ w_l: { checked: true } }); dice.push(12); await T.fireWeapons(u, ['l'], { target: groundTarget(scene, { x: 5 * HEX, y: 0 }, 'x', extra) }); return u; };
  await shoot(lrm(5, { smokeAmmo: 2 }), { smoke: true }); eq(at(5).smoke, 'light', 'an LRM 5 lays light smoke');
  scene.regions = []; const u = await shoot(lrm(10, { smokeAmmo: 2 }), { smoke: true }); eq([at(5).smoke, u.system.weapons[0].smokeAmmo, u.system.weapons[0].ammo], ['heavy', 1, 5], 'an LRM 10 heavy, from its own rounds');
  scene.regions = []; await M.layField(scene, { x: 5 * HEX, y: 0 }, { density: 10 }); dice.length = 0; const u2 = unit('mech', { weapons: [lrm(15)] }, 'Sweeper'); place(u2, 0); answer({ w_l: { checked: true } }); dice.push(12, 5);
  await T.fireWeapons(u2, ['l'], { target: groundTarget(scene, { x: 5 * HEX, y: 0 }, 'x', { sweep: true }) }); eq(M.mineRegions(scene).length, 0, 'fifteen points of missiles clear a minefield on 5+');
  eq([SM.hexShots(unit('mech', { weapons: [lrm(10)] })), SM.hexShots(unit('mech', { weapons: [lrm(15, { smokeAmmo: 1 })] }))], [{ smoke: false, sweep: false }, { smoke: true, sweep: true }], 'the buttons show when a launcher can');
}

const field = (x0, x1, system) => box(x0, x1, 'mech-foundry.minefield', { kind: 'conventional', density: 10, setting: 50, revealed: false, ...system });
console.log('Minefields');
{
  clear('Movement');
  const f = field(1.6, 4.4, { density: 20 }), a = unit('mech'), t = place(a, 0);
  // Hex 2 holds, hex 3 (8+ at density 20) goes off: four hits, thinning on 8+ (no), hex 4 holds.
  dice.push(3, 8, 5, 5, 5, 5, 2, 3);
  await move(t, 6);
  eq([armor(unit('mech')) - armor(a), f.behaviors[0].system.revealed], [20, true], 'one of three hexes goes off: 20 to the legs, and the field shows', dice.length);
  eq([a.system.armor.ll.value + a.system.armor.rl.value], [60], 'all of it on the legs');
  ok(messages.some(x => x.whisper && /doesn't set it off/.test(x.content)), 'the GM alone hears of the near miss');
  const h = unit('ground_vehicle', { movementType: 'hover' }), inf = unit('infantry');
  eq([M.triggerNumber({ kind: 'conventional', density: 10 }, h), M.triggerNumber({ kind: 'conventional', density: 10 }, inf), M.triggerNumber({ kind: 'conventional', density: 30 }, a)], [12, 10, 7], 'hover 12, infantry one more, dense fields 7');
}
{
  clear('Movement');
  await M.layField(scene, { x: 3 * HEX, y: 0 }, { density: 20 }); await M.layField(scene, { x: 3 * HEX + 50, y: 0 }, { density: 20 });
  eq(M.mineRegions(scene).map(f => f.density), [30], 'fields in one hex add up to 30 at most');
  const j = unit('mech', { movement: { walk: 5, jump: 6 } }), t = place(j, 0);
  await mv.setMovement(j, { mode: 'jumped' });
  await move(t, 5);
  eq([armor(j), dice.length], [armor(unit('mech')), 0], 'jumping over it is safe');
  scene.regions = []; const vib = field(2.5, 3.5, { kind: 'vibrabomb', density: 10, setting: 50 });
  const light = unit('mech', { tonnage: 20 }), lt = place(light, 0), heavy = unit('mech', { tonnage: 50 }), ht = place(heavy, 0);
  await move(lt, 5);
  eq(armor(light), armor(heavy), 'a vibrabomb set to 50 lets a 20-ton ’Mech pass');
  dice.push(5, 5);
  await move(ht, 5);
  eq([armor(unit('mech')) - armor(heavy), vib.behaviors[0].system.density], [10, 5], 'and goes off under a 50-tonner');
}
{
  clear('Movement');
  const sq = unit('battle_armor', { armorValue: 5, troopers: [], movement: { ground: 1, jump: 3, vtol: 0, umu: 0 }, weapons: [{ id: 'md', name: 'Mine Dispenser', location: 'body', ammoType: 'Mines', ammo: 2 }] }, 'Layers'), t = place(sq, 2);
  await M.dispense(sq, scene, t.center, { kind: 'inferno' });
  eq([M.mineRegions(scene).map(f => [f.kind, f.density]), sq.system.weapons[0].ammo], [[['inferno', 10]], 1], 'a dispenser lays density 10');
  ok(/already laid/.test(M.dispenserBlock(sq)), 'once a turn');
  ok(/Lay mines/.test(T.weaponBlock(sq, sq.system.weapons[0])), 'and isn’t fired like a weapon');
  combat('Movement', 2); dice.push(11);
  await M.clearMines(sq);
  eq(M.mineRegions(scene).length, 0, 'infantry clears it on 10+');
}
{
  clear();
  const a = unit('mech', { weapons: [{ ...LRM, ammo: 0, thunderAmmo: 3 }] }, 'Archer'); place(a, 0);
  answer({ w_lrm: { checked: true } }); dice.push(9); cards = [];
  await T.fireWeapons(a, ['lrm'], { target: groundTarget(scene, { x: 10 * HEX, y: 0 }, 'the ground', { mines: { kind: 'conventional', setting: 50 } }) });
  eq([M.mineRegions(scene).map(f => f.density), a.system.weapons[0].thunderAmmo], [[20], 2], 'Thunder LRM 20: density 20', JSON.stringify(warnings));
  combat('Weapon Attack', 2); scene.regions = []; dice.push(9, 2);
  answer({ w_lrm: { checked: true }, other: { value: 10 } });
  await T.fireWeapons(a, ['lrm'], { target: groundTarget(scene, { x: 10 * HEX, y: 0 }, 'the ground', { mines: { kind: 'conventional', setting: 50 } }) });
  const f = M.mineRegions(scene)[0];
  eq([f?.density, Math.abs(f?.patch.x - 10 * HEX) > 1], [15, true], 'a miss scatters and lays 5 less');
}

console.log('Import');
{
  const blk = (tags) => Object.entries(tags).map(([k, v]) => `<${k}>\n${v}\n</${k}>\n`).join('\n');
  const v = parseUnitFile(blk({ UnitType: 'Tank', Name: 'Layer', tonnage: 60, cruiseMP: 3, motion_type: 'Tracked', type: 'IS Level 2', engine_type: 0, armor: '20\n20\n20\n20\n20', 'Body Equipment': 'ISArrowIVAmmo\nISArrowIVHomingAmmo', 'Turret Equipment': 'ISArrowIV', 'Front Equipment': '', 'Rear Equipment': 'ISVehicularMineDispenser' }), 'x.blk');
  const w = v.system.weapons;
  eq(w.map(x => [x.name, x.ammo, x.homingAmmo ?? null]), [['Arrow IV', 5, 5], ['Mine Dispenser', 2, null]].sort((x, y) => w.findIndex(z => z.name === x[0]) - w.findIndex(z => z.name === y[0])), 'homing rounds and dispensers come in');
}
{
  const blk = (tags) => Object.entries(tags).map(([k, v]) => `<${k}>\n${v}\n</${k}>\n`).join('\n'), each = Object.fromEntries([1, 2, 3, 4].map(i => [`Trooper ${i} Equipment`, 'ISBAMineDispenser:Body\nISBATaser:RA']));
  const u = parseUnitFile(blk({ UnitType: 'BattleArmor', Name: 'Minelayers', 'Trooper Count': 4, type: 'IS Level 3', motion_type: 'jump', cruiseMP: 1, jumpingMP: 3, armor: 5, weightclass: 2, 'Squad Equipment': '', ...each }), 'x.blk');
  eq(u.system.weapons.map(x => [x.name, x.ammo, !!x.support]), [['Battle Armor Taser', 0, false], ['Mine Dispenser', 8, false]], 'what each trooper carries comes in too', JSON.stringify(u.warnings));
}
console.log('Minesweepers and the brush');
{
  const { unitGear, gearFromNames } = await import('../module/helpers/tw-gear.mjs');
  eq(gearFromNames(['ISMineSweeper', 'Light Minesweeper']).gear.sweeper, true, 'the importer knows a minesweeper');
  clear('Movement'); field(3, 4, { density: 20 });
  const v = unit('ground_vehicle', { gear: { ...templateData('Actor', 'ground_vehicle').gear, sweeper: true } }, 'Sweeper'), full = armor(v), vt = place(v, 0);
  dice.push(6); await move(vt, 3.5);
  eq([M.mineRegions(scene).length, armor(v) - full, unitGear(v).sweeper.armor], [0, 0, 24], 'a 6 clears the field before it goes off, for 6 of the sweeper’s armor');
  v.system.gear.sweeperArmor = 6; field(6, 7, { density: 20 }); dice.push(9); await move(vt, 6.5); ok(!unitGear(v).sweeper.working, 'which wears it out in the end');
  const foot = (o) => unit('infantry', { troopers: L(28), ...o }, 'Foot'), clearWith = async (u, roll) => { clear('Movement'); field(-1, 1, { density: 10 }); place(u, 0); dice.push(roll, 7, 7, 7); await M.clearMines(u); dice.length = 0; return M.mineRegions(scene).length; };
  eq([await clearWith(foot(), 9), await clearWith(foot({ mineClearing: true }), 9)], [1, 0], 'engineers clear mines on a 9');
  clear(); const at = { x: 5 * HEX, y: 0 };
  eq([await M.setField(scene, at, { kind: 'conventional', density: 20, setting: 50 }), await M.setField(scene, at, { kind: 'conventional', density: 20, setting: 50 }), M.mineRegions(scene).length], [true, false, 1], 'the brush lays a field once');
  await M.setField(scene, at, { kind: 'vibrabomb', density: 10, setting: 60 }); eq(M.mineRegions(scene).map(f => [f.kind, f.density, f.setting]), [['vibrabomb', 10, 60]], 'painting over it changes it');
  await M.setField(scene, at, null); eq(M.mineRegions(scene).length, 0, 'and takes it away');
}
console.log('Under water');
{
  const WA = await import('../module/helpers/tw-water.mjs');
  const LASER = { id: 'ml', name: 'Medium Laser', location: 'RT', damage: 5, heat: 3, rangeMin: 0, rangeS: 3, rangeM: 6, rangeL: 9, ammoType: '', ammo: 0 }, AC = { ...LASER, id: 'ac', name: 'AC/5', ammoType: 'AC/5', ammo: 20 }, LEG = { ...LASER, id: 'leg', location: 'LL' };
  const pool = (depth) => { clear(); terrain(-2, 40, { terrain: 'water', depth }); };
  const pair = (weapons, x = 2, at = {}, foeAt = {}) => { const a = unit('mech', { weapons, ...at }, 'Diver'), b = unit('mech', foeAt, 'Foe'); place(a, 0); const t = place(b, x, 0, -1); game.user.targets = new Set([t]); return { a, b, t }; };
  const row = (a, id) => T.weaponToHitPreview(a)[id];
  pool(2); let { a, b } = pair([LASER, AC, LEG]);
  eq([row(a, 'ml').text, /only energy/.test(row(a, 'ac').title)], ['6+', true], 'submerged: a laser’s short range counts as medium, an autocannon can’t fire');
  pool(2); ({ a, b } = pair([LASER], 7)); eq(row(a, 'ml').text, 'OOR', 'and its long range is out of reach');
  pool(1); ({ a, b } = pair([LASER, LEG]));
  eq([row(a, 'ml').text, row(a, 'leg').text], ['5+', '6+'], 'standing in depth 1: the torso fires over the water at a target in cover, a leg under it at the legs');
  answer({ w_leg: { checked: true } }); dice.push(12, 1, 7); await T.fireWeapons(a, ['leg']);
  eq([b.system.armor.rl.value + b.system.armor.ll.value, dice.length], [75, 0], 'its shot strikes a leg'); dice.length = 0;
  // Breaches: a 4 or less floods the location.
  pool(2); b = unit('mech', { weapons: [structuredClone(AC)] }, 'Foe'); place(b, 0); b.system.weapons[0].location = 'RA'; b.system.critSlots = T.standardMechSlots();
  dice.push(3, 5); await T.resolveDamageAgainst(b, 'front', [5], [], 'Foe'); eq(b.flags['mech-foundry']?.breached ?? null, null, 'a 5 holds');
  dice.push(3, 4); let f = await T.resolveDamageAgainst(b, 'front', [5], [], 'Foe');
  eq([b.flags['mech-foundry'].breached, b.system.weapons[0].destroyed, b.system.structure.ra.value, f.explosionLines.some(l => /HULL BREACH/.test(l))], [['ra'], true, 20, true], 'a 4 floods the arm: its gun is out of action, the arm still there');
  dice.push(5, 2); await T.resolveDamageAgainst(b, 'front', [5], [], 'Foe'); ok(b.system.structure.rl.value === 0 && b.flags['mech-foundry'].psr, 'a flooded leg counts as destroyed');
  dice.push(7, 2); f = await T.resolveDamageAgainst(b, 'front', [5], [], 'Foe'); eq([f.destroyedByCrit, b.system.pilot.hits], [true, 0], 'a flooded center torso ends the ’Mech, not its warrior');
  pool(1); b = unit('mech', {}, 'Foe'); place(b, 0); dice.push(3); await T.resolveDamageAgainst(b, 'front', [5], [], 'Foe'); eq(dice.length, 0, 'standing in depth 1 only the legs are checked');
  b.system.armor.ll.value = 0; combat('End'); game.combat.combatants = [{ actor: b, token: canvas.tokens.placeables.at(-1).document }]; await WA.floodPhase(game.combat); eq(b.flags['mech-foundry'].breached, ['ll'], 'a leg without armor floods when it stands in water');
  pool(2); b = unit('mech', {}, 'Foe'); place(b, 0); b.system.systemHits = { lifeSupport: 1 }; game.combat.combatants = [{ actor: b, token: canvas.tokens.placeables.at(-1).document }]; dice.push(12); await WA.floodPhase(game.combat, { end: true }); eq(b.system.pilot.hits, 1, 'no life support under water: a hit each End Phase'); dice.length = 0;
  b.system.critSlots = T.standardMechSlots(); b.system.critSlots.la[8] = { type: 'equipment', name: 'HarJel', hit: false }; dice.push(11); await T.resolveDamageAgainst(b, 'front', [5], [], 'Foe'); eq([dice.length, b.flags['mech-foundry']?.breached ?? null], [0, null], 'HarJel keeps a location sealed');
  dice.push(11); const before = b.system.armor.la.value; await T.resolveDamageAgainst(b, 'front', [5], [], 'Foe', { kind: 'physical' }); eq(before - b.system.armor.la.value, 2, 'physical attacks do half');
  // Torpedoes.
  const SRT = { ...LASER, id: 'srt', name: 'SRT 4', damage: 2, clusterSize: 4 };
  pool(2); ({ a, b } = pair([SRT])); eq(row(a, 'srt').text, '4+', 'torpedoes keep their own ranges'); clear(); terrain(10, 12, { terrain: 'water', depth: 1 }); ({ a, b } = pair([SRT])); ok(/under water/.test(row(a, 'srt').title), 'and don’t fire on land');
}
done('artillery');
