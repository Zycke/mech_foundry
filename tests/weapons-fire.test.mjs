/** The unit weapons-fire engine: damage rules, ammunition, fire dialog to chat card. Run: node tests/weapons-fire.test.mjs */
import { MockDocument, checks, dice, docs, messages, templateData } from './support/foundry-mock.mjs';

const T = await import('../module/helpers/tw-combat.mjs');
const W = await import('../module/helpers/tw-weapons.mjs');
const I = await import('../module/helpers/tw-infantry.mjs');
const { rollCard } = await import('../module/helpers/tw-cards.mjs');
const { animateVolley } = await import('../module/helpers/tw-animate.mjs');
const { applyCard, cardActionsHTML, undoCard } = await import('../module/helpers/tw-chat.mjs');
const { activeBuildingTarget, activeShield } = await import('../module/helpers/tw-shield.mjs');
const { endRecording } = await import('../module/helpers/gm-relay.mjs');
const { ok, eq, done } = checks();

const L = (v, max = v) => ({ value: v, max });
const slot = (type, name, o = {}) => ({ type, name, hit: false, ...o });
const unit = (type, sys = {}, o = {}) => new MockDocument({ type, name: o.name ?? type, statuses: new Set(), system: Object.assign(templateData('Actor', type), sys), ...o });
const mech = (sys = {}, o = {}) => unit('mech', {
  tonnage: 75, heat: { value: 0 }, critSlots: T.standardMechSlots(), pilot: { name: 'Kai', gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false },
  armor: { head: L(9), ct: L(30), ctRear: L(10), lt: L(20), ltRear: L(8), rt: L(20), rtRear: L(8), la: L(20), ra: L(20), ll: L(20), rl: L(20) },
  structure: { head: L(3), ct: L(23), lt: L(16), rt: L(16), la: L(12), ra: L(12), ll: L(16), rl: L(16) }, ...sys
}, o);
const tank = (sys = {}, o = {}) => unit('ground_vehicle', { movementType: 'tracked', armor: { front: L(20), left: L(20), right: L(20), rear: L(20), turret: L(20), rotor: L(2) },
  structure: L(50), ...sys }, o);
const fighter = (nose, threshold) => unit('aerospace_fighter', { armor: { nose: { ...L(nose, 30), threshold }, leftWing: L(20), rightWing: L(20), aft: L(20) }, structuralIntegrity: L(8) });
const squad = (weapons, n = 4) => unit('battle_armor', { troopers: Array.from({ length: n }, () => ({ armor: L(10), alive: true })), weapons });
const hit = (a, damage, rolls, opts) => { dice.push(...rolls); return T.resolveDamageAgainst(a, 'front', [].concat(damage), [], a.name, opts); };
/** Run a section with an empty dice queue; dice left over or missing are failures. */
const section = async (title, fn) => {
  console.log(title);
  dice.length = 0;
  canvas.scene.regions = [];
  try { await fn(); } catch (e) { ok(false, `${title}: no error`, e.message); }
  if (dice.length) { ok(false, `${title}: every die is used`, `${dice.length} left`); dice.length = 0; }
};

/** Fire every weapon through the real dialog (`form` overrides its fields). Returns the card's context, the dialog's HTML and the message. */
let card = null;
foundry.applications.handlebars.renderTemplate = async (path, data) => { if (/tw-volley/.test(path)) card = data; return ''; };
function parseForm(html) {
  const f = {};
  for (const [, a] of html.matchAll(/<input([^>]*)>/g)) {
    const at = (k) => (new RegExp(`${k}="([^"]*)"`).exec(a) || [])[1];
    f[at('name')] = { value: at('value') ?? '', checked: /\bchecked\b/.test(a) };
  }
  for (const [, name, body] of html.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) {
    const options = [...body.matchAll(/<option value="([^"]*)"([^>]*)>/g)].map(x => ({ v: x[1], s: /selected/.test(x[2]) }));
    f[name] = { value: (options.find(x => x.s) ?? options[0])?.v ?? '', options: options.map(x => x.v) };
  }
  return f;
}
async function fire(attacker, target, { form = {}, distance = 90, rolls = [] } = {}) {
  const at = { center: { x: 0, y: 0 }, document: { rotation: 90, elevation: 0, disposition: 1 }, actor: attacker };
  const tt = target && { center: { x: distance, y: 0 }, name: target.name, document: { rotation: 0, elevation: 0, disposition: -1 }, actor: target };
  attacker.getActiveTokens = () => [at];
  canvas.tokens.placeables = [at, tt].filter(Boolean);
  game.user.targets = new Set([tt].filter(Boolean));
  let fields = null, html = '';
  foundry.applications.api.DialogV2.wait = async (o) => {
    html = o.content;
    fields = parseForm(html);
    for (const [k, v] of Object.entries(form)) if (fields[k]) Object.assign(fields[k], v);
    return o.buttons[0].callback({}, { form: { elements: fields } });
  };
  card = null;
  messages.length = 0;
  dice.push(...rolls);
  await T.fireWeapons(attacker, attacker.system.weapons.map(w => w.id));
  return { card, html, message: messages[0], shots: card?.lines?.map(l => l.ctx) ?? [] };
}
canvas.scene = { grid: { units: 'm', distance: 1, size: 1 }, regions: [], tokens: [] };
canvas.dimensions = { size: 1, distance: 1 };
canvas.grid = { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) };
const RANGES = { rangeMin: 0, rangeS: 6, rangeM: 12, rangeL: 18 };
const LASER = { id: 'ml', name: 'Medium Laser', location: 'RA', damage: 5, heat: 3, ...RANGES };
const inCombat = (o = {}) => { game.combat = { started: true, id: 'c1', round: 3, getFlag: () => null, ...o }; };

await section('Head destroyed', async () => {
  const m = mech();
  const f = await hit(m, 12, [12]);
  eq([m.system.structure.head.value, f.destroyedByCrit, m.system.pilot.hits], [0, true, 6], "a destroyed head destroys the 'Mech and kills its pilot");
  ok(f.warriorLines.some(l => /Head destroyed/.test(l)), 'the card says so', f.warriorLines.join(' | '));
  const kai = new MockDocument({ type: 'character', name: 'Kai', system: { unconscious: false }, applyDamage: async () => ({}) });
  const linked = mech({ pilot: { name: 'Kai', gunnery: 4, piloting: 5, hits: 0, actorId: kai.id, unconscious: false } });
  await hit(linked, 12, [12]);
  eq([kai.system.unconscious, linked.system.pilot.hits], [true, 1], 'a linked pilot is knocked unconscious instead (house rule)');
});

await section('Center torso destroyed', async () => {
  const m2 = mech();
  const f2 = await hit(m2, 60, [7]);
  eq([m2.system.structure.ct.value, f2.destroyedByCrit, m2.system.pilot.hits], [0, true, 0], "a destroyed center torso destroys the 'Mech, not the pilot");
  eq(f2.psrReasons, [], 'and it no longer rolls to stay standing');
});

await section('CASE', async () => {
  const explode = async (caseIn, sys = {}) => {
    const m = mech({ weapons: [{ id: 'ac', name: 'AC/20', location: 'RT', damage: 20, ammoType: 'AC/20', ammo: 5, shotsPerTon: 5 }], ...sys });
    m.system.critSlots.la = [slot('ammo', 'AC/20 Ammo', { weaponId: 'ac' }), ...Array.from({ length: 11 }, () => slot('empty', ''))];
    if (caseIn) m.system.critSlots[caseIn] = [slot('case', 'CASE'), ...Array.from({ length: 11 }, () => slot('empty', ''))];
    // 21 to the left arm's armor and structure; one critical, on the bin; the explosion's own critical rolls: none.
    dice.push(10, 8, 1, 1, 2, 2, 2, 2, 2, 2);
    await T.resolveDamageAgainst(m, 'front', [21], [], m.name);
    dice.length = 0;
    return m.system.structure;
  };
  const none = await explode(null);
  eq([none.la.value, none.lt.value, none.ct.value], [0, 7, 23], '5 rounds of 20 do 20 at most: the arm goes, 7 more in the torso');
  const slotted = await explode('lt');
  eq([slotted.la.value, slotted.lt.value, slotted.ct.value], [0, 7, 23], 'CASE in the next torso takes the rest of an explosion that began in the arm');
  // What the explosion does, by itself: [structure of the arm and both torsos, the rear armor of the side torso].
  const blast = (base, at, cases = {}, lt = 14) => {
    const st = { armor: { la: L(20), lt: L(20), ltRear: L(8), ct: L(30), ctRear: L(10) }, structure: { la: L(10), lt: L(lt), ct: L(23) } };
    const r = T.explosionToState(st, at, base, (l) => cases[l] ?? 0);
    return [st.structure.la.value, st.structure.lt.value, st.structure.ct.value, st.armor.ltRear.value, st.armor.ctRear.value, r.structureHits.length];
  };
  eq(blast(15, 'lt'), [10, 0, 22, 8, 10, 2], '15 in a torso: it goes on into the center');
  eq(blast(400, 'lt'), [10, 0, 17, 8, 0, 2], '400 is 20 at most, and blows the rear armor off where it ends');
  eq(blast(400, 'lt', { lt: 1 }), [10, 4, 23, 0, 10, 1], 'CASE: 10 inside, up to 10 off the rear armor, nothing further');
  eq(blast(14, 'lt', { lt: 1 }), [10, 4, 23, 4, 10, 1], '14 with CASE: 10 inside and 4 off the armor');
  eq(blast(400, 'lt', { lt: 1 }, 8), [10, 0, 23, 8, 10, 1], 'CASE stops it even when the torso goes');
  eq(blast(400, 'lt', { lt: 2 }), [10, 13, 23, 0, 10, 1], 'CASE II: 1 inside');
  const clan = await explode(null, { caseLocations: ['la'] });
  eq([clan.la.value, clan.lt.value], [clan.la.max - 11, clan.lt.max], 'CASE without a critical slot (system.caseLocations) works too');
});

await section('Special munitions explode too', async () => {
  const srm = { id: 'srm', name: 'SRM 6', location: 'LT', damage: 2, clusterSize: 6, ammoType: 'SRM 6', ammo: 0, infernoAmmo: 15, shotsPerTon: 15 };
  const ex = T.ammoExplosionDamage(slot('ammo', 'SRM 6 Inferno Ammo', { weaponId: 'srm' }), [srm]);
  eq([ex.shots, ex.damage], [15, 180], "an inferno bin's own count");
  eq(T.ammoExplosionDamage(slot('ammo', 'SRM 6 Ammo', { weaponId: 'srm' }), [srm]).shots, 15, "a bin named as standard rounds holds what's left");
  const both = [slot('ammo', 'LB 10-X AC Ammo', { weaponId: 'lb' }), slot('ammo', 'LB 10-X Cluster Ammo', { weaponId: 'lb' })];
  const lb = { id: 'lb', name: 'LB 10-X AC', damage: 10, ammoType: 'LB 10-X AC', ammo: 0, clusterAmmo: 7, shotsPerTon: 10 };
  eq([T.ammoExplosionDamage(both[0], [lb], { lt: both }).shots, T.ammoExplosionDamage(both[1], [lb], { lt: both }).shots], [0, 7], "cluster rounds aren't counted in the slug bin when they have their own");
  const v = tank({ weapons: [{ ...srm }], armor: { ...tank().system.armor, rear: L(0, 20) } });
  dice.push(7, 11); // rear, critical: Ammunition
  await T.resolveDamageAgainst(v, 'rear', [1], [], 'tank');
  eq([v.system.structure.value, v.system.weapons[0].infernoAmmo], [0, 0], "a vehicle's Ammunition critical sets off its infernos");
});

await section('Aerospace damage', async () => {
  const f = fighter(2, 0);
  await hit(f, 9, [7, 2, 2]);
  dice.length = 0;
  eq(f.system.structuralIntegrity.value, 5, 'damage past the armor is halved, rounded down (7 → 3), against Structural Integrity');
  const f1 = fighter(2, 0);
  await hit(f1, 3, [7, 2, 2]);
  dice.length = 0;
  eq(f1.system.structuralIntegrity.value, 8, 'one point left does nothing');
  const f2 = fighter(30, 5);
  eq((await hit(f2, 5, [7])).critResults.length, 0, 'damage equal to the threshold is no critical');
  const f3 = await hit(fighter(30, 5), 6, [7, 7]);
  dice.length = 0;
  eq(f3.critResults.length, 0, 'more than it is one on a further 8+ (Total Warfare p. 238): not on a 7');
  const f4 = await hit(fighter(30, 5), 6, [7, 8, 7, 7]);
  dice.length = 0;
  eq(f4.critResults.length, 1, 'on an 8 it is');
});

await section('Crew Stunned', async () => {
  const at = (o, round, id = 'c1') => { game.combat = round ? { started: true, id, round } : null; return T.crewStunnedNow(tank({ conditions: o })); };
  const now = { stunned: true, stunFrom: 3, stunnedThrough: 4, stunCombat: 'c1' };
  eq([at(now, 3), at(now, 4), at(now, 5)], [false, true, false], 'the turn after, and only that');
  eq([at(now, 0), at(now, 4, 'c2')], [false, false], 'not after the combat, nor in another');
  const old = { stunned: true, stunFrom: 3, stunnedThrough: 4 };
  eq([at(old, 4), at(old, 5), at(old, 0)], [true, false, false], 'a stun recorded by an older version expires as well');
  eq([at({ stunned: true }, 4), at({ stunned: true }, 0)], [false, false], 'also one recorded with no round, which never ended');
  game.combat = null;
});

await section('LB-X ammunition', async () => {
  const lb = { id: 'lb', name: 'LB 10-X AC', location: 'RA', damage: 10, ammoType: 'LB 10-X AC', ammo: 0, clusterAmmo: 5, ...RANGES };
  const modes = (w) => W.fireModes(w).map(m => m.value);
  eq([modes(lb), modes({ ...lb, ammo: 3, clusterAmmo: 0 }), modes({ ...lb, ammo: 3 })], [['cluster'], ['slug'], ['slug', 'cluster']], 'the dialog offers only the rounds it has');
  const a = mech({ weapons: [lb] });
  await fire(a, mech(), { rolls: [2] });
  eq([a.system.weapons[0].ammo, a.system.weapons[0].clusterAmmo], [0, 4], 'cluster rounds are fired when the slugs are gone');
});

await section('Hyper-Assault Gauss, Artemis and special munitions', async () => {
  eq([W.isMissileAttack({ name: 'HAG/30', clusterSize: 30, damage: 1 }), W.isMissileAttack({ name: 'Big Gun', clusterSize: 30, infClass: 'clusterBallistic' }), W.isMissileAttack({ name: 'LRM 15', clusterSize: 15 })],
    [false, false, true], "an anti-missile system can't engage Gauss slugs");
  const srm = { name: 'SRM 6', clusterSize: 6, guidance: 'artemis4' };
  const tagged = { type: 'mech', flags: {} };
  eq([W.guidanceMods(srm, tagged).length, W.guidanceMods(srm, tagged, null, 'inferno').length, W.guidanceLost(srm, tagged, { artemisECM: true }, 'inferno')], [1, 0, ''], 'infernos get no Artemis IV bonus');
});

await section('Infernos on a vehicle', async () => {
  const inferno = { specialCrit: { mod: -2, always: true, label: 'Inferno' }, noIntercept: true };
  const v = tank({ movementType: 'vtol' });
  await hit(v, [0], [3, 2], inferno);
  eq([v.system.crits.motiveHits || 0, v.system.structure.value], [0, 50], "an inferno on the rotor doesn't slow it");
  const f = await hit(tank(), [0], [2, 7], inferno); // a location roll of 2 is a critical by itself
  eq([f.critResults[0]?.roll, f.critResults[0]?.effect], [5, 'No Critical Hit'], 'the −2 applies on a critical location roll too');
});

await section('Battle armor infernos and flamers', async () => {
  inCombat();
  const srm = { id: 's', name: 'SRM 2', damage: 2, clusterSize: 2, ammoType: 'SRM 2', ammo: 0, infernoAmmo: 5, ...RANGES };
  const target = mech();
  const r = await fire(squad([srm]), target, { form: { m_s: { value: 'inferno' } }, rolls: [12, 7] });
  eq([r.shots[0]?.hitResult?.clusterInfo?.size, target.flags['mech-foundry']?.externalHeat?.value], [8, 10], 'four troopers fire 8 infernos: 5 hit for 10 heat');
  const t2 = mech();
  const f = await fire(squad([{ id: 'f', name: 'Flamer', damage: 2, ...RANGES }]), t2, { form: {}, rolls: [12, 7, 7, 7, 7] });
  eq([f.shots[0]?.hitResult?.baFire?.hits, t2.flags['mech-foundry']?.externalHeat?.value], [3, 6], 'flamers burn and heat for each trooper that hits');
  eq(t2.system.armor.ct.value, 24, 'both at once');
  game.combat = null;
});

/** A medium building (CF 40, 3 levels) over every point with x ≥ `from`. */
function building(from) {
  const b = new MockDocument({ documentName: 'RegionBehavior', type: 'mech-foundry.terrain', uuid: 'Scene.s.Region.b.RegionBehavior.t', system: { terrain: 'building', cf: 40, damage: 0, height: 3, buildingClass: 'medium' } });
  canvas.scene.regions = [{ name: 'Depot', uuid: 'Scene.s.Region.b', behaviors: [b], testPoint: (p) => p.x >= from, shapes: [{ type: 'rectangle', x: from, y: -50, width: 100, height: 100 }], parent: canvas.scene }];
  return b;
}
await section('Buildings', async () => {
  const depot = building(25);
  const at = (w) => fire(mech({ weapons: [w] }), mech(), { distance: 30, rolls: [2] });
  await at(LASER);
  eq(depot.system.damage, 5, 'a laser that misses the unit inside hits the building');
  await at({ id: 'k', name: 'Streak SRM 2', location: 'RA', damage: 2, clusterSize: 2, streak: true, ammoType: 'Streak SRM 2', ammo: 50, ...RANGES });
  eq(depot.system.damage, 5, "a Streak without a lock never fired, so it doesn't");
  const a = mech({ weapons: [LASER] });
  const r = await fire(a, null, { rolls: [2] });
  ok(/auto <span class="tw-hint">hits/.test(r.html) && r.shots[0]?.automatic && r.shots[0]?.hit, 'the dialog says that every shot at the adjacent building itself hits', String(r.html).slice(0, 80));
});

await section('Damage that could not be saved', async () => {
  const gm = game.user, users = game.users;
  const target = mech({}, { isOwner: false });
  const attacker = mech({ weapons: [{ ...LASER }, { ...LASER, id: 'ml2' }, { ...LASER, id: 'ml3' }] });
  game.user = { id: 'player', isGM: false, active: true, targets: new Set() };
  game.users = Object.assign([game.user], { activeGM: null });
  const { message, shots } = await fire(attacker, target, { rolls: [12, 7, 12, 7, 12, 10] });
  game.user = gm;
  game.users = users;
  eq([shots.length, target.system.armor.ct.value], [3, 30], 'a player without a GM fires three lasers; nothing is written');
  await applyCard(new MockDocument({ documentName: 'ChatMessage', uuid: 'ChatMessage.a', flags: message.flags }));
  eq([target.system.armor.ct.value, target.system.armor.la.value], [20, 15], '"Apply damage" writes all three hits');
});

await section('Undoing an attack', async () => {
  inCombat();
  const ac = { id: 'ac', name: 'AC/5', location: 'RA', damage: 5, heat: 1, ammoType: 'AC/5', ammo: 20, ...RANGES };
  const target = mech(), attacker = mech({ weapons: [ac, { ...LASER }] });
  const { message } = await fire(attacker, target, { rolls: [12, 7, 12, 7] });
  eq([attacker.system.weapons[0].ammo, Object.keys(T.firedThisTurn(attacker)).sort(), target.system.armor.ct.value], [19, ['ac', 'ml'], 20], 'two weapons fired');
  const card = new MockDocument({ documentName: 'ChatMessage', uuid: 'ChatMessage.u', flags: message.flags });
  ok(await undoCard(card), 'Undo goes through');
  eq([attacker.system.weapons[0].ammo, Object.keys(T.firedThisTurn(attacker)), target.system.armor.ct.value, card.deleted], [20, [], 30, true], 'the round is back, both can fire again, the damage is gone and so is the card');
  game.combat = null;
});

await section('A shot that fails', async () => {
  const err = console.error;
  console.error = () => {};
  const target = mech();
  const attacker = mech({ weapons: [{ ...LASER }, { ...LASER, id: 'ml2' }] });
  // The second weapon's to-hit roll has no die: the engine throws there.
  let r = null;
  try { r = await fire(attacker, target, { rolls: [12, 7] }); } catch { /* the old engine let it through */ }
  console.error = err;
  eq([target.system.armor.ct.value, messages.length, r?.shots.length], [25, 1, 1], 'the shots before it still get their card');
  ok(!!messages[0]?.flags['mech-foundry'].undo?.length, 'with its Undo');
  eq([activeShield() ?? null, activeBuildingTarget() ?? null, endRecording()], [null, null, {}], 'and nothing of the volley is left over for the next one');
});

await section('Unlinked units with several tokens', async () => {
  const a = mech({ weapons: [{ ...LASER }] });
  const [t1, t2] = [{ controlled: false }, { controlled: false }];
  a.getActiveTokens = () => [t1, t2];
  eq(T.actorToken?.(a), { token: { controlled: false }, ambiguous: true }, 'none selected: it must be asked');
  t2.controlled = true;
  ok(T.actorToken?.(a).token === t2 && !T.actorToken(a).ambiguous, 'the selected token fires');
  a.getActiveTokens = () => [t1];
  ok(T.actorToken?.(a).token === t1 && !T.actorToken(a).ambiguous, 'a single one needs no selecting');
});

await section('Units that share a name', async () => {
  const [a, b] = [mech({}, { name: 'Atlas' }), mech({}, { name: 'Atlas' })];
  const frags = [await hit(a, 5, [7]), await hit(b, 10, [7]), await hit(a, 5, [7])];
  eq(rollCard({ frags }).units.map(u => [u.name, u.total]), [['Atlas', 10], ['Atlas (2)', 10]], 'are separate on the card');
});

await section('Area attack', async () => {
  const m = mech({}, { name: 'Atlas' });
  const token = { name: 'Atlas', actor: m, center: { x: 0, y: 0 } };
  canvas.tokens.placeables = [token];
  game.user.targets = new Set([token]);
  let deleted = 0;
  const region = new MockDocument({ documentName: 'Region', uuid: 'Scene.s.Region.blast' });
  region.delete = async () => { deleted++; docs.delete(region.uuid); };
  canvas.scene.createEmbeddedDocuments = async (_t, [d]) => { Object.assign(region, { flags: d.flags ?? {} }); return [region]; };
  foundry.applications.api.DialogV2.wait = async () => ({ damage: 10, radius: 1, cluster: 0 });
  messages.length = 0;
  dice.push(7);
  await T.areaAttack(); // direct damage: one location roll
  eq(m.system.armor.ct.value, 20, 'it does its damage');
  const msg = new MockDocument({ documentName: 'ChatMessage', uuid: 'ChatMessage.blast', flags: messages[0].flags ?? {} });
  ok(/data-mf-action="blast"/.test(cardActionsHTML(msg)) && /data-mf-action="undo"/.test(cardActionsHTML(msg)), 'the card can undo it and remove the blast area');
  await undoCard(msg);
  eq([m.system.armor.ct.value, deleted, /"blast"/.test(cardActionsHTML(msg))], [30, 1, false], 'Undo restores the unit and removes the region');
  const forged = new MockDocument({ documentName: 'ChatMessage', uuid: 'ChatMessage.f', flags: { 'mech-foundry': { blast: 'Scene.s.Region.other' } } });
  const other = new MockDocument({ documentName: 'Region', uuid: 'Scene.s.Region.other', flags: {} });
  other.delete = async () => { deleted++; };
  ok(!/"blast"/.test(cardActionsHTML(forged)), "a card can't point it at any other region");
});

await section('Animations', async () => {
  const chain = new Proxy({}, { get: (_t, _k, self) => () => self });
  globalThis.Sequence = class { effect() { return chain; } play() { return new Promise(() => {}); } };
  game.modules.set('sequencer', { active: true });
  const volley = animateVolley({ center: { x: 0, y: 0 } }, { center: { x: 500, y: 0 }, w: 100, h: 100 },
    [{ weapon: { name: 'PPC', animation: 'x' }, shot: { hit: true, hitResult: {} } }], { limit: 20 });
  const first = await Promise.race([volley.then(() => 'card'), new Promise(r => setTimeout(() => r('stuck'), 1000))]);
  eq(first, 'card', "one that never ends doesn't hold back the chat card");
  game.modules.clear();
});

await section('Weapons against infantry', async () => {
  const ba = { type: 'battle_armor', system: {} }, m = { type: 'mech', system: {} };
  const cls = (name, attacker, o = {}) => I.infantryDamageClass({ name, damage: 2, ...o }, attacker);
  eq(cls('HAG/30', m, { clusterSize: 30, damage: 1 }), 'clusterBallistic', 'Hyper-Assault Gauss');
  eq([I.burstDice({ name: 'BA Recoilless Rifle (Heavy)' }, ba), I.burstDice({ name: 'Machine Gun (Heavy)' }, ba), I.burstDice({ name: 'Heavy Flamer' }, m), cls('Medium Re-engineered Laser', m)],
    ['2d6', '2d6', '6d6', 'pulse'], 'the equipment catalog decides before the name does');
  eq(I.burstDice({ name: 'Mystery Machine Gun' }, m), '2d6', 'an unknown weapon is still guessed from its name');
  eq(I.burstDice({ name: 'Machine Gun', burst: '3d6' }, ba), '3d6', "the weapon's own setting wins");
});

await section('ProtoMechs', async () => {
  inCombat();
  const st = { head: L(2), torso: L(7), ra: L(2), la: L(2), legs: L(4), mainGun: L(1) };
  const proto = (weapons) => unit('protomech', { tonnage: 7, armor: { head: L(3), torso: L(8), ra: L(3), la: L(3), legs: L(6), mainGun: L(3) }, structure: structuredClone(st), weapons }, { name: 'Roc' });
  const laser = { ...LASER, id: 'g', location: 'Main Gun' };
  const p = proto([laser, { ...LASER, id: 't', location: 'Torso' }]), target = mech();
  const r = await fire(p, target, { form: { w_t: { checked: true } }, rolls: [12, 7, 2] }); // main gun hits the center torso; the torso laser (out of arc, ticked anyway) misses
  eq([r.card?.lines?.length, target.system.armor.ct.value, p.flags['mech-foundry']?.fired?.list?.length], [2, 25, 2], 'one fires at a \'Mech');
  const both = proto([laser, { ...LASER, id: 'r', location: 'Right Arm' }]);
  eq((await fire(both, mech())).card, null, 'not its main gun together with an arm weapon');
  const foe = proto([]);
  const back = await fire(mech({ weapons: [LASER] }), foe, { rolls: [12, 7] });
  eq([foe.system.armor.torso.value, back.shots[0]?.hitResult?.proto], [3, true], 'and is hit in its own locations');
  await undoCard({ ...back.message, id: 'proto', update: async () => {}, delete: async () => {} });
  eq(foe.system.armor.torso.value, 8, 'which Undo takes back');
  const inferno = proto([]);
  const srm = { id: 's', name: 'SRM 6', location: 'RA', damage: 2, clusterSize: 6, heat: 4, ammoType: 'SRM 6', ammo: 0, infernoAmmo: 5, ...RANGES };
  const burnt = await fire(mech({ weapons: [srm] }), inferno, { form: { m_s: { value: 'inferno' } }, rolls: [12, 7, 5, 12] }); // hits; 4 of 6 missiles: one location, the legs
  eq([burnt.shots[0]?.hitResult?.clusterInfo?.missiles, inferno.system.structure.legs.value], [4, 0], 'infernos burn away a location per 3 missiles');
});

await section('Special armor through the fire dialog', async () => {
  const FRONT = { direction: { value: 'front' } };
  const reactive = mech({ armorType: 'reactive' });
  const lrm = { id: 'l', name: 'LRM 10', location: 'RA', damage: 1, clusterSize: 10, clusterGroup: 5, heat: 4, ammoType: 'LRM 10', ammo: 12, ...RANGES };
  const r = await fire(mech({ weapons: [lrm] }), reactive, { form: FRONT, rolls: [12, 12, 7, 7] }); // hits; all 10 missiles; both groups on the center torso
  eq(reactive.system.armor.ct.value, 24, 'each 5-missile group takes 3 off reactive armor');
  ok(/tw-fire-armor.*Reactive armor/s.test(r.html), 'the dialog says what armor the target has');
  ok(r.card.alerts.some(a => a.tag === 'ARMOR' && /10 missile damage takes off 6 armor/.test(a.text)), 'and the card what it did', JSON.stringify(r.card.alerts));
  await undoCard({ ...r.message, id: 'reactive', update: async () => {}, delete: async () => {} });
  eq(reactive.system.armor.ct.value, 30, 'Undo puts it back');
  const hard = mech({ armorType: 'hardened' });
  for (const x of Object.values(hard.system.armor)) x.half = false; // as template.json fills it in
  const one = await fire(mech({ weapons: [LASER] }), hard, { form: FRONT, rolls: [12, 7] });
  eq([hard.system.armor.ct.value, hard.system.armor.ct.half], [28, true], 'a laser on hardened armor');
  await undoCard({ ...one.message, id: 'hard', update: async () => {}, delete: async () => {} });
  eq([hard.system.armor.ct.value, !!hard.system.armor.ct.half], [30, false], 'the half point too');
  inCombat();
  const cool = mech({ armorType: 'heatDissipating' });
  const flamer = { id: 'f', name: 'Flamer', location: 'RA', damage: 2, heat: 3, ...RANGES };
  await fire(mech({ weapons: [flamer] }), cool, { form: FRONT, rolls: [12, 7] });
  eq([cool.system.armor.ct.value, cool.flags['mech-foundry']?.externalHeat], [29, undefined], 'a flamer on heat-dissipating armor: half damage and no heat');
  const srm = { id: 's', name: 'SRM 6', location: 'RA', damage: 2, clusterSize: 6, heat: 4, ammoType: 'SRM 6', ammo: 0, infernoAmmo: 5, ...RANGES };
  const cool2 = mech({ armorType: 'heatDissipating' });
  await fire(mech({ weapons: [srm] }), cool2, { form: { ...FRONT, m_s: { value: 'inferno' } }, rolls: [12, 7] });
  eq(cool2.flags['mech-foundry']?.externalHeat, undefined, 'nor from infernos');
  game.combat = null;
  const ghost = mech({ armorType: 'stealth', stealthOn: true, gear: { ...templateData('Actor', 'mech').gear, ecm: 'guardian' } });
  const far = await fire(mech({ weapons: [LASER] }), ghost, { distance: 450, rolls: [9] }); // range 15, long
  eq([far.shots[0].tn, far.shots[0].mods.find(m => m.label === 'Stealth armor')?.value], [10, 2], 'stealth armor at long range');
  eq((await fire(mech({ weapons: [LASER] }), ghost, { form: { secondary: { value: 'front' } } })).card, null, 'and it can\'t be a secondary target');
});

await section('Damage that falls with range', async () => {
  const FRONT = { direction: { value: 'front' } };
  const at = (name, bracket) => { const w = W.weaponAtRange({ name, damage: 0 }, bracket); return [w.damage, w.toHit]; };
  eq(['Short', 'Medium', 'Long', 'Extreme'].map(b => at('Heavy Gauss Rifle', b)[0]), [25, 20, 10, 10], 'Heavy Gauss, even on a unit imported with 0');
  eq(['Short', 'Medium', 'Long'].map(b => at('Large VSP Laser', b)), [[11, -3], [9, -2], [7, -1]], 'variable-speed pulse lasers: damage and to-hit');
  eq([at('Snub-Nose PPC', 'Medium')[0], W.damageByRange({ name: 'Improved Heavy Gauss Rifle', damage: 22 }), W.damageByRange({ name: 'Homebrew', damage: 12, damageM: 9, damageL: '' })], [8, null, [12, 9, 9]], 'by weapon, or as entered on the sheet');
  const vsp = { id: 'v', name: 'Medium VSP Laser', location: 'RA', damage: 0, heat: 7, rangeS: 2, rangeM: 5, rangeL: 9 };
  const foe = mech();
  const r = await fire(mech({ weapons: [vsp] }), foe, { form: FRONT, distance: 240, rolls: [12, 7] }); // range 8: long
  eq([foe.system.armor.ct.value, r.shots[0].tn], [25, 7], 'fired at long range: 5 damage, needing 4 + 4 − 1');
  ok(/data-wid="v">7\+/.test(r.html), 'as the dialog said');
});

await section('Heavy Gauss rifles and Gauss ammunition', async () => {
  const hgr = { id: 'h', name: 'Heavy Gauss Rifle', location: 'RA', damage: 25, damageM: 20, damageL: 10, heat: 2, ammoType: 'Heavy Gauss', ammo: 4, ...RANGES };
  inCombat();
  const me = mech({ weapons: [hgr] });
  me.flags = { 'mech-foundry': { moved: { key: 'c1:3', meters: 60, hexes: 2 } } };
  await fire(me, mech(), { form: { direction: { value: 'front' } }, rolls: [2] }); // a miss; walked: needs more than 2
  eq(me.flags['mech-foundry'].psr, undefined, 'firing one on the move no longer calls for a Piloting roll');
  game.combat = null;
  const loaded = mech({ weapons: [hgr], armor: { ...mech().system.armor, lt: L(0, 20) } });
  loaded.system.critSlots.lt = Array.from({ length: 12 }, () => slot('ammo', 'Heavy Gauss Ammo', { weaponId: 'h' }));
  const f = await hit(loaded, 1, [8, 8, 1, 1]);
  ok(f.explosionLines.some(l => /doesn't explode/.test(l)) && loaded.system.structure.lt.value === 15, 'Gauss ammunition hit by a critical does nothing', f.explosionLines.join('|'));
});

await section('Plasma weapons', async () => {
  const FRONT = { direction: { value: 'front' } };
  const rifle = { id: 'p', name: 'Plasma Rifle', location: 'RA', damage: 10, heat: 10, ammoType: 'Plasma Rifle', ammo: 10, ...RANGES };
  const cannon = { ...rifle, name: 'Plasma Cannon', damage: 0 };
  inCombat();
  const foe = mech();
  await fire(mech({ weapons: [rifle] }), foe, { form: FRONT, rolls: [12, 7, 4] });
  eq([foe.system.armor.ct.value, foe.flags['mech-foundry'].externalHeat.value], [20, 4], 'a rifle does 10 and 1D6 heat to a \'Mech');
  const foe2 = mech();
  await fire(mech({ weapons: [cannon] }), foe2, { form: FRONT, rolls: [12, 9] });
  eq([foe2.system.armor.ct.value, foe2.flags['mech-foundry'].externalHeat.value], [30, 9], 'a cannon only 2D6 heat');
  const v = tank();
  const r = await fire(mech({ weapons: [cannon] }), v, { form: FRONT, rolls: [12, 11, 7, 7, 7] });
  eq([v.system.armor.front.value, r.shots[0].hitResult.groups.map(g => g.damage)], [9, [5, 5, 1]], 'and 3D6 damage in 5-point groups to a tank');
  game.combat = null;
});

await section('Targeting computers and aimed shots', async () => {
  const tc = { gear: { ...templateData('Actor', 'mech').gear, tc: true } };
  const PULSE = { ...LASER, id: 'p', name: 'Medium Pulse Laser' };
  const mg = { ...LASER, id: 'm', name: 'Machine Gun', heat: 0 };
  eq([LASER, mg, { name: 'LRM 20', clusterSize: 20 }, { name: 'Flamer' }, { name: 'Gauss Rifle' }].map(w => W.targetingMods(w, '', { computer: true })[0]?.value ?? 0), [-1, 0, 0, 0, -1], '−1 with direct-fire weapons');
  eq([W.targetingMods({ name: 'LB 10-X AC', damage: 10 }, 'cluster', { computer: true }), W.targetingMods({ name: 'LB 10-X AC', damage: 10 }, 'slug', { computer: true }).length], [[], 1], 'not with cluster rounds');
  const plain = await fire(mech({ weapons: [LASER], ...tc }), mech(), { form: { direction: { value: 'front' } }, rolls: [2] });
  eq(plain.shots[0].tn, 3, 'on the shot');
  ok(/data-wid="ml">3\+/.test(plain.html) && /name="aim"/.test(plain.html) && !/value="head"/.test(plain.html.split('name="aim"')[1].split('</select>')[0]), 'and in the dialog, which offers an aimed shot (never the head)');
  const foe = mech();
  const aimed = await fire(mech({ weapons: [LASER, PULSE], ...tc }), foe, { form: { direction: { value: 'front' }, aim: { value: 'll' }, w_ml: { checked: true }, w_p: { checked: true } }, rolls: [12, 4, 12, 7] });
  eq([aimed.shots[0].tn, foe.system.armor.ll.value, foe.system.armor.ct.value], [7, 15, 25], 'aimed: +3, and a 4 strikes the leg; a pulse laser fires as usual');
  ok(aimed.shots[1].notes.some(n => /can't make an aimed shot/.test(n)), 'and says so');
  const off = mech();
  await fire(mech({ weapons: [LASER], ...tc }), off, { form: { direction: { value: 'front' }, aim: { value: 'll' } }, rolls: [12, 3, 7] });
  eq([off.system.armor.ll.value, off.system.armor.ct.value], [20, 25], 'a 3 misses the mark: the usual hit location');
  const down = mech({ conditions: { shutdown: true, prone: false } });
  const head = await fire(mech({ weapons: [LASER] }), down, { form: { direction: { value: 'front' }, aim: { value: 'head' } }, rolls: [12, 6, 12] });
  eq([head.shots[0].tn, down.system.armor.head.value], [7, 4], 'at an immobile \'Mech anyone may aim, even at the head (+3 instead of −4)');
  const v = tank();
  v.system.conditions.immobile = true;
  await fire(mech({ weapons: [LASER] }), v, { form: { direction: { value: 'front' }, aim: { value: 'left' } }, rolls: [12, 4] });
  eq([v.system.armor.left.value, v.system.armor.front.value], [15, 20], 'and at a vehicle');
});

await section('Autocannon rounds', async () => {
  const ac = (o) => ({ id: 'a', name: 'AC/10', location: 'RT', heat: 3, damage: 10, rangeMin: 0, rangeS: 5, rangeM: 10, rangeL: 15, ammoType: 'AC/10', ammo: 5, ...o });
  const by = (f, n) => mech({ weapons: [ac({ [f]: n })] }, { name: 'Gunner' }), who = () => mech({}, { name: 'Target' });
  const shoot = (a, b, mode, rolls, o = {}) => fire(a, b, { form: { w_a: { checked: true }, m_a: { value: mode } }, rolls, ...o });
  let t = who(), r = await shoot(by('flakAmmo', 4), t, 'flak', [10, 7, 7, 7]);
  eq([r.shots[0]?.hitResult?.clusterInfo?.size, t.system.armor.ct.value], [10, 24], 'flak: the cannon’s size on the cluster table, a point each'); 
  eq(W.munitionToHit(ac(), 'flak', { flying: true })[0]?.value, -2, '−2 at a flier'); eq(W.munitionToHit(ac(), 'flak', {}).length, 0, 'none at a unit on the ground');
  t = who(); const a = by('caselessAmmo', 10); await shoot(a, t, 'caseless', [2, 9]);
  eq([a.system.weapons[0].jammed, a.system.weapons[0].destroyed, a.system.weapons[0].caselessAmmo], [true, true, 9], 'caseless: a natural 2 ruins the feed, 8+ the gun');
  ok(t.system.armor.ct.value === 30, 'and nothing is hit');
  t = who(); await shoot(by('flechetteAmmo', 5), t, 'flechette', [10, 7]); eq(t.system.armor.ct.value, 25, 'fléchettes: half damage to a ’Mech');
  const foot = unit('infantry', { troopers: { value: 28, max: 28 } }, { name: 'Foot' }); await shoot(by('flechetteAmmo', 5), foot, 'flechette', [10]); eq(foot.system.troopers.value, 8, 'all of it to a platoon, twice in the open');
});

await section('Missiles', async () => {
  const srm = (o) => ({ id: 's', name: 'SRM 6', location: 'RT', heat: 4, damage: 2, clusterSize: 6, rangeMin: 0, rangeS: 3, rangeM: 6, rangeL: 9, ammoType: 'SRM 6', ammo: 15, ...o });
  const lrm = (o) => ({ id: 'l', name: 'LRM 10', location: 'RT', heat: 4, damage: 1, clusterSize: 10, rangeMin: 6, rangeS: 7, rangeM: 14, rangeL: 21, ammoType: 'LRM 10', ammo: 12, ...o });
  const shoot = (w, b, mode, rolls, o = {}) => fire(mech({ weapons: [w] }, { name: 'Gunner' }), b, { form: { [`w_${w.id}`]: { checked: true }, [`m_${w.id}`]: { value: mode } }, rolls, ...o });
  const { hitArmor } = await import('../module/helpers/tw-armor.mjs');
  const acid = (key, value) => { const s = { value }; hitArmor(key, s, 2, 'acid'); return s.value; };
  eq([acid('reactive', 10), acid('ferroLamellor', 10), acid('ballistic', 2), acid('standard', 10)], [7, 7, 0, 8], 'acid: 3 a missile off special armor, 2 off anything else');
  let t = mech({}, { name: 'Target' }), r = await shoot(srm({ fragAmmo: 10 }), t, 'frag', [10]); eq(t.system.armor.ct.value, 30, 'fragmentation: nothing to a ’Mech');
  const foot = unit('infantry', { troopers: { value: 28, max: 28 } }, { name: 'Foot' }); await shoot(srm({ fragAmmo: 10 }), foot, 'frag', [10]); eq(foot.system.troopers.value, 4, 'every missile’s damage to a platoon');
  // Tandem: 2 missiles on a 2 (SRM 6), each a location and a critical roll at −2.
  t = mech({}, { name: 'Target' }); r = await shoot(srm({ tandemAmmo: 10 }), t, 'tandem', [10, 2, 7, 9, 7, 7]);
  eq(t.system.armor.ct.value, 26, 'tandem-charge: 2 a missile, each with its own roll to pierce');
  // Swarm: 6 of 10 hit the target, the other 4 roll against the unit beside it.
  const own = mech({ weapons: [lrm({ swarmAmmo: 6 })] }, { name: 'Gunner' }), a = mech({}, { name: 'First' }), b = mech({}, { name: 'Second' });
  const at = (actor, x, y, d) => ({ center: { x, y }, name: actor.name, document: { rotation: 0, elevation: 0, disposition: d }, actor });
  const near = at(b, 270, 25, -1), back = b.system.armor.ctRear.value, wait = foundry.applications.api.DialogV2.wait;
  near.document.rotation = 90; // it looks away from the gunner
  dice.push(11, 7, 7, 7, 12, 7, 7);
  const from = at(own, 0, 0, 1), tt = at(a, 270, 0, -1); own.getActiveTokens = () => [from]; canvas.tokens.placeables = [from, tt, near]; game.user.targets = new Set([tt]);
  foundry.applications.api.DialogV2.wait = async (o) => { const f = parseForm(o.content); f.w_l.checked = true; f.m_l.value = 'swarm'; let out; await Promise.resolve(); out = o.buttons[0].callback(null, { form: { elements: f } }); return out; };
  await T.fireWeapons(own); foundry.applications.api.DialogV2.wait = wait;
  eq([a.system.armor.ct.value, back - b.system.armor.ctRear.value, own.system.weapons[0].swarmAmmo], [24, 3, 5], 'swarm: what misses the first unit strikes the next (in the back it turns), for one round of ammunition');
  eq(card.lines.length, 2, 'a line each on the card');
});

await section('Streaks and Angel ECM', async () => {
  const streak = { id: 'k', name: 'Streak SRM 6', location: 'RT', heat: 4, damage: 2, clusterSize: 6, streak: true, rangeMin: 0, rangeS: 4, rangeM: 8, rangeL: 12, ammoType: 'Streak SRM 6', ammo: 15 };
  const shoot = async (gear, ...rolls) => { const t = mech({}, { name: 'Target' }); t.system.gear = { ...t.system.gear, ...gear }; await fire(mech({ weapons: [structuredClone(streak)] }, { name: 'Gunner' }), t, { rolls }); return 30 - t.system.armor.ct.value; };
  eq(await shoot({ ecm: 'guardian' }, 10, 7, 7, 7, 7, 7, 7), 12, 'every missile hits, ECM or not');
  eq(await shoot({ ecm: 'angel' }, 10, 7, 7, 7, 7, 7), 8, 'an Angel makes them roll: 4 of 6 on a 7');
});

await section('Narc pods', async () => {
  const inarc = { id: 'n', name: 'iNarc', location: 'LA', heat: 0, damage: 0, rangeMin: 0, rangeS: 4, rangeM: 9, rangeL: 15, ammoType: 'iNarc', ammo: 4 };
  eq(W.fireModes(inarc).map(m => m.value), ['homing', 'explosive', 'ecm', 'haywire', 'nemesis'], 'an iNarc launcher has five kinds'); eq(W.fireModes({ name: 'Narc Missile Beacon' }).map(m => m.value), ['homing', 'explosive'], 'a Narc two');
  const t = mech({}, { name: 'Target' }), put = (kind, rolls) => fire(mech({ weapons: [structuredClone(inarc)] }, { name: 'Gunner' }), t, { form: { w_n: { checked: true }, m_n: { value: kind } }, rolls });
  await put('haywire', [10, 3]);
  const mv = await import('../module/helpers/tw-movement.mjs');
  eq(mv.autoAttackMods(t, null, null).find(m => m.key === 'haywire')?.value, 1, 'haywire: +1 on its own attacks'); eq(W.narcPods(t).length, 0, 'and no help to Narc missiles');
  eq(t.flags['mech-foundry'].narc[0].loc, 'ra', 'the pod sits on a location'); t.system.structure.ra.value = 0; eq(W.narcPods(t, 'haywire').length, 0, 'and goes with it'); t.system.structure.ra.value = 12;
  const before = t.system.armor.ct.value; await put('explosive', [10, 7]); eq(t.system.armor.ct.value, before - 6, 'explosive: 6 from an iNarc');
  await put('ecm', [10, 7]);
  const { enemyECM } = await import('../module/helpers/tw-ecm.mjs'), tok = { center: { x: 0, y: 0 }, document: { disposition: 1 }, actor: t }, src = (await import('../module/helpers/tw-ecm.mjs')).ecmSources([tok]);
  ok(enemyECM(1, tok.center, { x: 900, y: 0 }, { sources: src, pxPerHex: 30 }) && !enemyECM(-1, { x: 900, y: 0 }, tok.center, { sources: src, pxPerHex: 30 }) && !enemyECM(1, { x: -90, y: 0 }, { x: 90, y: 0 }, { sources: src, pxPerHex: 30 }), 'ECM pod: jams the unit it sits on, nobody else');
});

await section('Tasers', async () => {
  const TA = await import('../module/helpers/tw-taser.mjs'), M = await import('../module/helpers/tw-movement.mjs');
  const TASER = { id: 't', name: "'Mech Taser", location: 'RT', heat: 6, damage: 1, rangeMin: 0, rangeS: 1, rangeM: 2, rangeL: 4, ammoType: 'Taser', ammo: 5 };
  inCombat(); const zap = async (t, ...rolls) => { game.combat = { started: true, id: 'c1', round: 3, getFlag: () => null }; await fire(mech({ weapons: [structuredClone(TASER)] }, { name: 'Gunner' }), t, { rolls, distance: 25 }); return t; };
  let t = await zap(mech({}, { name: 'Target' }), 10, 7, 11);
  eq([t.system.conditions.shutdown, TA.taserDown(t), t.flags['mech-foundry'].taser.until, t.system.armor.ct.value], [true, true, 6, 29], 'an 11 shuts a ’Mech down for three turns, after a point of damage');
  ok(!!T.weaponBlock(t, LASER) && M.isImmobile(t), 'it can’t act and is an immobile target');
  t = await zap(mech({}, { name: 'Target' }), 10, 7, 6);
  eq([!!t.system.conditions.shutdown, M.autoAttackMods(t, null, null).find(m => m.key === 'taser')?.value, TA.taserState(t).heat], [false, 2, 5], 'less scrambles it: +2 on its attacks and 5 heat a turn');
  game.combat.round = 7; eq(TA.taserState(t), null, 'until it wears off');
  t = await zap(tank({}, { name: 'Tank' }), 10, 7, 8); ok(TA.taserDown(t), 'a vehicle shuts down on an 8');
  t = await zap(mech({ armorType: 'reactive' }, { name: 'Target' }), 10, 7); eq(TA.taserState(t), null, 'reactive armor keeps the charge out');
  const ba = squad([]); await zap(ba, 10, 2, 5); eq(I.baTroopers(ba).filter(x => x.alive).length, 3, 'and a suit it hits is lost');
  game.combat = null;
});

done('weapons fire');
