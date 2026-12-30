/** Personal (A Time of War) combat: attacks, damage, conditions, end-of-round damage and the card buttons. Run: node tests/personal-combat.test.mjs */
import { MockDocument, cards, checks, dice, templateData, warnings } from './support/foundry-mock.mjs';

const { MechFoundryActor } = await import('../module/documents/actor.mjs');
const { MechFoundryItem } = await import('../module/documents/item.mjs');
const { AOEHelper } = await import('../module/helpers/aoe-helper.mjs');
const { ok, eq, done } = checks();
/** Queue these dice only: an attack leaves some unused when it misses or no wound is rolled. */
const roll = (...d) => { dice.splice(0, dice.length, ...d); };

const set = foundry.utils.setProperty;
/** An actor whose updates run _preUpdate and re-derive, as in Foundry. */
class Person extends MechFoundryActor {
  async update(data) {
    const changed = {};
    for (const [k, v] of Object.entries(data)) set(changed, k, v);
    const before = { ...changed.system };
    await this._preUpdate(changed, {}, game.user);
    const extra = Object.fromEntries(Object.entries(changed.system ?? {}).filter(([k]) => !(k in before)).map(([k, v]) => [`system.${k}`, v]));
    await super.update({ ...data, ...extra });
    this.derive();
    return this;
  }
  derive() { this.prepareBaseData(); this.prepareDerivedData(); }
}
function person(name, { items = [], attributes = {}, type = 'character', ...system } = {}) {
  const a = new Person({ type, name, system: foundry.utils.mergeObject(templateData('Actor', 'character'), system) });
  a.items = new Map();
  for (const f of ['filter', 'find', 'some']) a.items[f] = (fn) => [...a.items.values()][f](fn);
  a.items[Symbol.iterator] = () => a.items.values();
  for (const d of items) {
    const system = foundry.utils.mergeObject(templateData('Item', d.type), d.system);
    const it = new MechFoundryItem({ ...d, documentName: 'Item', parent: a, actor: a, system });
    a.items.set(it.id, it);
  }
  for (const [k, v] of Object.entries(attributes)) a.system.attributes[k].value = v;
  a.derive();
  return a;
}
const token = (actor, o = {}) => ({ id: `t-${actor.id}`, name: actor.name, actor, document: { id: `t-${actor.id}`, hidden: false }, center: { x: 0, y: 0 }, ...o });
const weapon = (o = {}) => ({ id: 'w', type: 'weapon', name: 'Rifle', system: { weaponType: 'smallarms', skill: '', bd: 4, ap: 4, apFactor: 'B', ammoType: '', ammo: { value: 10, max: 10 }, ...o } });
const card = () => cards.at(-1).context;
const attack = async (a, t, o = {}) => { await a.rollWeaponAttack('w', { target: t ? token(t) : null, ...o }); return card(); };

console.log('Attacks');
let a = person('Ana', { items: [weapon({ recoil: -2, burstRating: 10, bdFactor: 'BS' })] });
let foe = person('Foe');
roll([4, 5], 9, 1);
let c = await attack(a, foe, { firingMode: 'burst', burstShots: 5 });
eq(c.results[0].rawTotal, 9 + 2 - 2 + c.skillMod, 'recoil listed as -2 is a penalty of 2, and a "BS" weapon gets its splash bonus in burst fire');
eq(a.items.get('w').system.ammo.value, 5, 'a self-contained weapon fires from its own magazine');
a = person('Ana', { items: [weapon({ ammoType: 'rifle' })] });
await a.rollWeaponAttack('w', { target: token(foe) });
ok(warnings.at(-1).includes('no ammo loaded'), 'a weapon with an ammunition family still needs ammunition loaded');
a = person('Ana', { items: [weapon({ bd: 3 })] });
roll([4, 5]);
const mech = new MockDocument({ type: 'mech', name: 'Atlas', system: {} });
await a.rollWeaponAttack('w', { target: token(mech) });
eq([card().unitTarget, card().results[0].hit], [true, null], "a hit on a 'Mech is rolled but resolves no personal damage");
roll([4, 5]);
a = person('Ana', { items: [weapon({ burstRating: 3, bdFactor: 'B' })] });
await a.rollWeaponAttack('w', { firingMode: 'suppression', suppressionTargets: [], target: token(foe) });
eq([card().noTargets, card().results.length, a.items.get('w').system.ammo.value], [true, 0, 4], 'suppressing empty ground attacks nobody, but uses its ammunition');

console.log('Hits and the damage applied');
a = person('Ana', { items: [weapon({ subduing: true })] });
roll([4, 5], 9, 1);
c = await attack(a, foe);
const hit = c.results[0].hit;
eq([hit.standard, hit.fatigue > 0], [0, true], 'a subduing hit does only fatigue');
const vest = { id: 'vest', type: 'armor', name: 'Vest', system: { carryStatus: 'equipped', bar: { m: 5, b: 5, e: 5, x: 5 }, coverage: { head: true, torso: true, arms: true, legs: true } } };
const worn = person('Vic', { items: [vest] });
const full = worn.getBAR('b', 'torso');
await worn.applyArmorDamageAtLocation(2, 'torso');
a = person('Ana', { items: [weapon({ ap: 0 })] });
roll([4, 5], 9, 1);
c = await attack(a, worn);
eq([full, c.results[0].hit.armorCalc.armorValue], [5, worn.getBAR('b', 'torso')], 'damaged armor protects with what is left of it');
ok(worn.getBAR('b', 'torso') < 5, '… which is less than new');

console.log('Skill bonuses');
const skill = { id: 's', type: 'skill', name: 'Small Arms', system: { xp: 30, targetNumber: 7 } };
const effect = { id: 'fx', type: 'activeEffect', name: 'Steady', system: { active: true, effectType: 'persistent', persistentModifiers: [{ targetType: 'skill', target: 'Small Arms', operation: 'add', value: 2 }] } };
const plain = person('Bo', { items: [skill, weapon({ skill: 'Small Arms' })] });
const steady = person('Bo', { items: [skill, effect, weapon({ skill: 'Small Arms' })] });
const total = async (x) => { roll([4, 5], 9, 1); return (await attack(x, foe)).results[0].rawTotal; };
const [p, q] = [await total(plain), await total(steady)];
eq(q - p, steady.getSkillModifiers(steady.items.get('s')).effectMod, 'an active effect on a skill counts in attacks with it');
ok(q - p === 2, '… by its value');

console.log('Damage and conditions');
let v = person('Val', { attributes: { bod: 4, wil: 4 } });
const cap = v.system.damageCapacity;
await v.update({ 'system.damage.value': cap });
eq([v.system.criticallyInjured, !!v.system.dying], [true, false], 'at capacity a character is critically injured, not yet dying');
await v.update({ 'system.damage.value': cap + 1 });
ok(v.system.dying, 'beyond capacity they are dying');
await v.update({ 'system.stabilized': true, 'system.dying': false });
ok(!v.system.dying, 'stabilizing stops it, even with damage still beyond capacity');
await v.update({ 'system.damage.value': cap + 2 });
eq([v.system.stabilized, v.system.dying], [false, true], 'new damage undoes the stabilizing');
await v.update({ 'system.damage.value': 1 });
eq(v.system.criticallyInjured, false, 'healing ends critical injury');
v = person('Val', { damage: { value: 0 } });
roll([1, 1], [6, 6]);
await v.takeRoundDamage({ standard: 50 });
eq(v.system.damage.value, 50, 'end-of-round damage is not cut off at capacity');
v = person('Val');
eq([await v.burnEdge(-3), await v.burnEdge('x'), v.system.attributes.edg.burned || 0], [0, 0, 0], 'only a positive number of Edge points can be burned');

console.log('Light, barriers and specialty rounds');
{
  const { barrierAP, hasGuidance, lightMod, sceneLight, throughBarrier } = await import('../module/helpers/personal-shots.mjs');
  const { SPECIALTY_AMMO } = await import('../module/data/ammo.mjs');
  eq([0, 0.3, 0.6, 0.8, 1].map(d => lightMod(sceneLight({ environment: { darknessLevel: d } }))), [0, -1, -2, -3, -4], "the light follows the scene's darkness");
  eq([lightMod('dim', true), lightMod('dark', true), lightMod('pitch', true)], [-1, 0, -2], 'within reach it matters 2 less, but in dim light');
  eq([barrierAP(5, ['half-ap-barriers']), barrierAP(4, ['no-ap-barriers']), barrierAP(3, [], 'Needler Rifle'), barrierAP(4)], [2, 0, 1, 4], 'AP against barriers: AET half, frangible none, needlers 2 less');
  const shot = { ap: 3, standardDamage: 7, fatigueDamage: 1 };
  eq([throughBarrier(shot, 1), throughBarrier(shot, 5)].map(d => [d.ap, d.standardDamage]), [[3, 7], [1, 5]], "the book's window lets a shot through whole; BAR 5 takes 2 off AP and damage (p. 188)");
  eq([throughBarrier(shot, 10).standardDamage, throughBarrier(shot, 10).fatigueDamage], [0, 0], 'and enough of it stops the shot');

  /** Fire a rifle (AP 4, BD 4) loaded with these rounds at Foe. */
  const load = async (name, dice, options = {}, o = {}) => {
    const { folder, notes, ar, ...round } = SPECIALTY_AMMO.find(r => r.name === name);
    const by = person('Ana', { items: [weapon({ ammoType: round.ammoType, loadedAmmo: 'r', ...o.weapon }), { id: 'r', type: 'ammo', name, system: { ...round, quantity: { value: 10, max: 10 } } }, ...o.items ?? []] });
    roll(...dice);
    return { by, card: await attack(by, person('Foe'), options) };
  };
  let t = await load('Tracer Rounds', [[3, 5], 9, 1]), base = t.card.results[0].rawTotal;
  eq([t.card.tracerMod, t.card.notes.length], [0, 1], 'tracers do nothing by day but show where the shots come from');
  t = await load('Tracer Rounds', [[3, 5], 9, 1], { light: 'dark' });
  eq(t.card.results[0].rawTotal - base, -2 + 1, 'in the dark they give +1');
  const module = { id: 'm', type: 'electronics', name: 'Guided Rifle Module', system: {} };
  t = await load('Guided Gyrojet Rounds', [[3, 5], 9, 1]);
  eq([t.card.guidedMod, /need a Guided Rifle Module/.test(t.card.notes[0])], [0, true], 'guided rounds need their module');
  t = await load('Guided Gyrojet Rounds', [[3, 5], 9, 1], {}, { items: [module] });
  eq([t.card.guidedMod, hasGuidance(t.by)], [2, true], 'and give +2 with it');
  t = await load('Air-Burst Rounds', [[4, 5], 9, 1], {}, { items: [module] });
  eq([t.card.guidedMod, /Complex Action/.test(t.card.notes[0])], [0, true], 'air-burst rounds take the Complex Action without the +2');
  t = await load('Radioactive Tracker Rounds', [[5, 5], 9, 1], { barrier: 10 });
  eq([t.card.results[0].hit, /tagged/.test(t.card.notes[0])], [null, true], 'a tracker round tags its target even when it does no damage');
  t = await load('Frangible Rounds', [[4, 5], 9, 1], { barrier: 2 });
  eq([t.card.results[0].damage.standardDamage, t.card.results[0].damage.ap], [2, 1], 'frangible rounds meet a BAR 2 door with AP 0: 2 off');
  t = await load('Explosive Rounds', [[1, 1], 9], {});
  const gun = t.by.items.get('w');
  eq([t.card.misfire.ap, t.card.misfire.bd, t.card.misfire.hit.actorId === t.by.id, gun.system.destroyed], [1, 2, true, true], 'explosive rounds blow the weapon up on a Fumble, with half AP 3 and BD 5 to the shooter');
  await t.by.rollWeaponAttack('w', { target: token(person('Foe')) });
  ok(/is destroyed/.test(warnings.at(-1)), 'a destroyed weapon does not fire');
  t = await load('AET Rounds', [[1, 1], 9], {});
  eq([t.card.misfire, t.by.items.get('w').system.destroyed], [null, false], 'other rounds only miss');
}

console.log('Opposed melee');
const { OpposedRollHelper } = await import('../module/helpers/opposed-rolls.mjs');
const { SocketHandler } = await import('../module/helpers/socket-handler.mjs');
const club = (o = {}) => weapon({ weaponType: 'melee', bd: 2, ap: 0, apFactor: 'M', ammo: { value: 0, max: 0 }, ...o });
OpposedRollHelper.showDefenderDialog = async () => ({ mos: 4, success: true, total: 11, diceResults: [5, 6], roll: null });
const brawler = person('Bea', { items: [club()] });
const mine = token(brawler);
brawler.token = { object: mine }; // this (unlinked) token's own actor
brawler.getActiveTokens = () => [token(brawler, { id: 'other' })];
const rival = person('Rio', { prone: true, personalData: { size: 'large' } });
rival.testUserPermission = () => true;
roll([4, 5], 9, 9, 9, 9);
let out = await brawler.rollOpposedMeleeAttack('w', token(rival), { aimedShot: true, aimedLocation: 'head' });
eq(card().attackerResult.modifier, 2 + 1 - 5, 'prone, size and aimed-shot modifiers count in opposed melee');
eq([!!out.templateData.attackerHit, out.templateData.defenderHit?.tokenId], [out.resolution.attackerDealsDefenderDamage || out.resolution.defenderChoice, mine.document.id], "a counterstrike hits the attacker's own token");
eq(OpposedRollHelper.calculateMeleeDamage(brawler, brawler.items.get('w'), 5).standardDamage,
  2 + Math.ceil(brawler.system.attributes.str.total / 4) + 2, 'melee damage is base + STR/4 + MoS/4');
const player = { id: 'p1', isGM: false, active: true }, watcher = { id: 'p2', isGM: false, active: true };
game.users.push(watcher, player);
eq(SocketHandler.responderFor({ testUserPermission: (u) => u === player })?.id, 'p1', "the defender's own player is asked");
eq(SocketHandler.responderFor({ testUserPermission: () => false })?.id, 'gm', '… or the GM when they have none');

console.log('Area attacks');
Object.assign(canvas, { ready: true, scene: { id: 'sc', grid: { units: 'm' }, createEmbeddedDocuments: async () => [{ id: 'region' }] }, grid: { size: 10, distance: 1 } });
const launcher = person('Gil', { items: [weapon({ bd: 0, bdFactor: '', ammoType: 'grenade', loadedAmmo: 'he', ammo: { value: 3, max: 3 } }),
  { id: 'he', type: 'ammo', name: 'HE', system: { ammoCategory: 'ordnance', ammoType: 'grenade', ap: 2, damageType: 'X', bd: 6, bdFactorOverride: 'A', quantity: { value: 3, max: 3 } } }] });
AOEHelper._placeRegionInteractive = async () => ({ x: 100, y: 100 });
const near = person('Nia'), hidden = person('Ned');
canvas.tokens.placeables = [token(near, { center: { x: 120, y: 100 } }), token(hidden, { center: { x: 100, y: 110 }, document: { id: 'h', hidden: true } }),
  token(mech, { center: { x: 100, y: 100 } }), token(person('Far'), { center: { x: 300, y: 100 } })];
roll([5, 5], 9, 9);
await launcher.rollWeaponAttack('w', {});
c = card();
eq([c.baseBD, c.blastRadius, c.targets.map(t => [t.tokenName, t.raw])], [6, 6, [['Someone unseen', 5], ['Nia', 4]]], 'a launcher explodes with its loaded round, 1 less per metre, and hidden tokens stay unnamed');
eq([c.unitNames, c.regionId], ['Atlas', 'region'], 'units in the blast are listed but not damaged, and the marker can be removed from the card');
eq([launcher.items.get('w').system.ammo.value, launcher.items.get('he').system.quantity.value], [2, 2], 'the shot is taken from the launcher and its round alike');
await launcher.items.get('w').update({ 'system.ammo.value': 0 });
const before = cards.length;
await launcher.rollWeaponAttack('w', {});
eq(cards.length, before, 'an empty launcher does not fire');
canvas.scene.grid.units = 'ft';
ok(Math.abs(AOEHelper._pixelsPerMeter() - 10 / 0.3048) < 0.01, "blast size follows the scene's units");

done('personal combat');
