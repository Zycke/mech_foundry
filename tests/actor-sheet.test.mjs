/** Character and NPC sheet: form handling, items, ammunition and medical care. Run: node tests/actor-sheet.test.mjs */
import { checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';
import { answer, attempt, dialogs, formOf, item, itemsOf } from './support/sheet-mock.mjs';

const { MechFoundryActorSheet } = await import('../module/sheets/actor-sheet.mjs');
const { MechFoundryActor } = await import('../module/documents/actor.mjs');
const { ok, eq, done } = checks();

function actor(type = 'character', items = [], system = {}) {
  const a = new MechFoundryActor({ type, name: 'Kai', system: { ...templateData('Actor', type), ...system } });
  a.items = itemsOf(items.map(i => item({ ...i, system: { ...templateData('Item', i.type), ...foundry.utils.deepClone(i.system) } }, a)));
  a.toObject = () => ({ system: JSON.parse(JSON.stringify(a.system)) });
  a.getFlag = () => null;
  a.getRollData = () => ({});
  a.createEmbeddedDocuments = async (_t, list) => { a.created = list; return list; };
  a.prepareData();
  a.prepareDerivedData();
  return a;
}
const sheet = (a) => new MechFoundryActorSheet({ document: a });
/** Click a control on an item's row (jQuery's .parents().data() included, for handlers that use it). */
const on = (id, more = {}) => ({ preventDefault() {}, stopPropagation() {}, currentTarget: { dataset: { itemId: id }, closest: () => ({ dataset: { itemId: id } }), id, ...more } });
globalThis.$ = (el) => ({ parents: () => ({ data: () => el.id }), data: () => el.id });

console.log('Form submission');
const submit = (a, fields, object) => attempt(() => sheet(a)._processFormData(null, formOf(fields), { object }).system);
{
  const a = actor();
  eq((await submit(a, { 'system.cbills': { value: '1,250', before: '0' } }, { 'system.cbills': '1,250' })).cbills, 1250, 'C-Bills with separators are read');
  warnings.length = 0;
  const bad = await submit(a, { 'system.cbills': { value: 'lots', before: '900' } }, { 'system.cbills': 'lots' });
  eq([bad.cbills ?? 'kept', warnings.length], ['kept', 1], "text that isn't a number leaves the C-Bills alone");
  const damage = async (value) => (await submit(a, { 'system.damage.value': { value: value ?? '', before: 2, max: 10 } }, { 'system.damage.value': value })).damage?.value ?? 'kept';
  eq([await damage(12), await damage(7), await damage(-3), await damage(null)], ['kept', 7, 0, 0], 'damage: above the maximum is refused, below 0 or blank is 0');
  const status = await submit(a, { 'system.stun': { checked: true, before: false }, 'system.criticallyInjured': { checked: false, before: false } }, { 'system.stun': true, 'system.criticallyInjured': false });
  eq(status, { stun: true }, 'only the status box that was clicked is saved');
}

console.log('Ammunition and weight');
{
  const a = actor('character', [
    { id: 'gun', type: 'weapon', name: 'Gun', system: { mass: 2, bdFactor: 'B', loadedAmmo: 'rounds' } },
    { id: 'rounds', type: 'ammo', name: 'Rounds', system: { mass: 0.5, ammoCategory: 'ballistics', bdFactorOverride: ['', ''] } },
    { id: 'rations', type: 'supplies', name: 'Rations', system: { mass: 0.5, quantity: 6 } }
  ]);
  eq(a.getWeaponEffectiveStats('gun').bdFactor, 'B', 'an empty override pair from an old sheet leaves the weapon its factors');
  eq(a._calculateCarriedWeight(), 5.5, 'field gear weighs its quantity');
}

console.log('Limited permission');
{
  const a = actor('npc');
  a.limited = true;
  const s = sheet(a);
  ok(s._configureRenderParts({}).form.template.endsWith('actor-limited-sheet.hbs'), 'a limited viewer gets the limited sheet');
  eq(Object.keys(await attempt(() => s._prepareContext({}))), ['actor'], 'and none of the data');
}

console.log('Item lists');
{
  const bar = (n) => ({ bar: { m: n, b: n, e: n, x: n }, coverage: { torso: true }, carryStatus: 'equipped' });
  const a = actor('character', [
    { id: 'vest', type: 'armor', name: 'Vest', sort: 20, system: { ...bar(4) } },
    { id: 'suit', type: 'armor', name: 'Suit', sort: 10, system: { ...bar(3), armorDamage: 1 } },
    { id: 'mod', type: 'lifeModule', name: 'Module', system: {} }
  ]);
  const c = await attempt(() => sheet(a)._prepareContext({}));
  eq([c.totalArmor?.torso.m, c.totalArmor?.head.m], [4, 0], 'armor layers: the best one counts, not the sum');
  eq(c.armor?.map(i => i._id), ['suit', 'vest'], 'items keep the order they were dragged into');
  eq(c.inventory?.other?.map(i => i._id), ['mod'], 'an item without a list of its own is still shown');
  eq(typeof c.inventory?.encumbrance === 'object' && c.inventory.encumbrance === c.system.encumbrance, true, "encumbrance is the actor's own");
}
{
  const a = actor();
  warnings.length = 0;
  await sheet(a)._onDropItemCreate([{ name: 'Clerk', type: 'personnel', system: {} }, { name: 'Rope', type: 'supplies', system: {} }]);
  eq([a.created.map(i => i.name), warnings.length], [['Rope'], 1], 'items the sheet has no place for are refused with a warning');
}
{
  const a = actor('character', [{ id: 'rope', type: 'supplies', name: 'Rope' }]);
  answer(false);
  await attempt(() => sheet(a)._onItemDelete(on('rope')));
  const kept = a.items.has('rope');
  answer(true);
  await attempt(() => sheet(a)._onItemDelete(on('rope')));
  eq([kept, a.items.has('rope')], [true, false], 'deleting an item asks first');
}
{
  const a = actor('character', [{ id: 'nv', type: 'electronics', name: 'Night Vision', system: { carryStatus: 'stored' } }]);
  await sheet(a)._onCarryStatusToggle(on('nv'));
  eq(a.items.get('nv').system.carryStatus, 'equipped', 'electronics can be equipped');
}
{
  const a = actor('npc', [{ id: 'guns', type: 'skill', name: 'Small Arms', system: { xp: 0 } }]);
  const set = async (value) => { await sheet(a)._onSkillLevelChange(on('guns', { value })); return MechFoundryActor.getSkillLevelFromXP(a.items.get('guns').system.xp); };
  eq(await attempt(async () => [await set('4'), await set('99'), await set('abc'), await set('-1')]), [4, 10, 10, -1], "an NPC's skill level can be typed in");
}

console.log('Edge');
{
  const burn = async (points, timing) => {
    const a = actor();
    a.system.attributes.edg.total = 3;
    warnings.length = 0;
    messages.length = 0;
    answer({ points, timing });
    await sheet(a)._onBurnEdge(on(''));
    await new Promise(r => setTimeout(r));
    return [a.system.attributes.edg.burned || 0, messages.length];
  };
  eq([await attempt(() => burn(2, 'before')), await attempt(() => burn(3, 'reroll'))], [[2, 1], [1, 1]], 'burning spends the points; a reroll costs 1');
  eq([await attempt(() => burn(-2, 'before')), await attempt(() => burn(1.5, 'after')), await attempt(() => burn(9, 'after'))], [[0, 0], [0, 0], [0, 0]], 'negative, fractional and too many points are refused');
}

console.log('Ammunition');
{
  const a = actor('npc', [
    { id: 'bow', type: 'weapon', name: 'Bow', system: { ammoType: '', ammo: { value: 0, max: 1 } } },
    { id: 'gun', type: 'weapon', name: 'Pistol', system: { ammoType: 'pistol', ammo: { value: 0, max: 10 } } },
    { id: 'box', type: 'ammo', name: 'Standard', system: { ammoCategory: 'ballistics', ammoType: 'pistol', quantity: { value: 10, max: 10 } } }
  ]);
  const calls = [];
  a.reloadWeapon = async (...c) => { calls.push(c); };
  dialogs.length = 0;
  await attempt(() => sheet(a)._onWeaponReload(on('bow')));
  eq([calls.splice(0), dialogs.length], [[['bow']], 0], 'a weapon with its own ammunition reloads without asking');
  answer({ choice: 'box' });
  await attempt(() => sheet(a)._onWeaponReload(on('gun')));
  eq(calls.splice(0), [['gun', 'box']], 'other weapons reload from the chosen stack');
  answer(null);
  await attempt(() => sheet(a)._onWeaponReload(on('gun')));
  eq(calls.splice(0), [], 'cancelling loads nothing');
}

console.log('Weapon attack');
{
  const a = actor('character', [
    { id: 'gun', type: 'weapon', name: '<b>Gun', system: { bdFactor: 'BS', recoil: -2, burstRating: 5, weaponType: 'smallarms' } },
    { id: 'gl', type: 'weapon', name: 'Launcher', system: { bdFactor: 'AS' } }
  ]);
  await attempt(() => sheet(a)._onWeaponAttack(on('gun')));
  const shots = [];
  a.rollWeaponAttack = async (...x) => { shots.push(x); };
  ok(/Burst Fire/.test(dialogs.at(-1)?.content), 'a burst weapon with a second factor can fire bursts');
  ok(!dialogs.at(-1)?.content.includes('<b>Gun'), 'names are escaped');
  eq(shots.length, 0, 'closing the dialog fires nothing');
  answer({ modifier: 2, firingMode: 'burst', burstShots: 9, controlledShots: 3, suppressionArea: '', roundsPerSqm: 7, friendlyInLoF: true, aimedShot: true, aimedLocation: 'head' });
  await attempt(() => sheet(a)._onWeaponAttack(on('gun')));
  eq(shots.splice(0)[0]?.[1], { modifier: 2, firingMode: 'burst', burstShots: 5, controlledShots: 3, suppressionArea: 1, roundsPerSqm: 5, target: null, light: 'day', barrier: null, ignoreCover: false, friendlyInLoF: true, aimedShot: true, aimedLocation: 'head' },
    'a burst is fired as entered, within the limits');
  answer({ modifier: 1, indirectFire: true, spotter: true });
  await attempt(() => sheet(a)._onWeaponAttack(on('gl')));
  ok(/Area Effect/.test(dialogs.at(-1)?.window.title), 'a blast weapon with a second factor gets the area dialog');
  eq(shots[0]?.[1], { modifier: 1, light: 'day', indirectFire: true, spotter: true }, 'and goes off as entered');
}

console.log('Checks, wounds, items and XP');
{
  const a = actor('character', [{ id: 'guns', type: 'skill', name: 'Small Arms', system: { xp: 20 } }, { id: 'fit', type: 'trait', name: 'Fit', system: { xp: 0, cost: 2 } }]);
  const did = [];
  Object.assign(a, { rollSkill: async (...x) => did.push(x), rollAttribute: async (...x) => did.push(x), inflictWound: async (...x) => did.push(x), healWound: async (i) => did.push(i) });
  answer({ modifier: -2 });
  await attempt(() => sheet(a)._onSkillRoll(on('guns')));
  answer({ modifier: 1, doubleCheck: true, attr2: 'rfl' }, { modifier: 'x', doubleCheck: false, attr2: 'rfl' }, null);
  for (let i = 0; i < 3; i++) await attempt(() => sheet(a)._onAttributeRoll({ ...on(''), currentTarget: { dataset: { attribute: 'dex' } } }));
  eq(did.splice(0), [['guns', { modifier: -2 }], ['dex', 'rfl', { modifier: 1 }], ['dex', null, { modifier: 0 }]], 'Skill, double and single Attribute checks');
  game.user.isGM = true;
  answer({ woundType: 'dazed', location: '' });
  await attempt(() => sheet(a)._onAddWound(on('')));
  eq(did.splice(0), [['dazed', null, 'GM Added']], 'a wound is added');
  const made = [];
  globalThis.Item = { create: async (d) => made.push(d.name) };
  answer({ type: 'supplies' }, null);
  for (let i = 0; i < 2; i++) await attempt(() => sheet(a)._onAddInventoryItem(on('')));
  eq(made, ['New Field Gear'], 'an item is made, or none');

  a.system.xp = { value: 100, spent: 10 };
  const xp = () => [a.system.attributes.str.xp, a.items.get('guns').system.xp, a.system.xp.value, a.system.xp.spent];
  a.system.attributes.str.xp = 300;
  const s = sheet(a);
  answer({ freeXP: false });
  await attempt(() => s._confirmXPChange('attribute', 'str', null, 300, 350, 50));
  eq(xp(), [350, 20, 50, 60], 'XP is paid from the pool');
  answer({ freeXP: false }, { freeXP: true }, { freeXP: false }, null);
  await attempt(() => s._confirmXPChange('skill', null, 'guns', 20, 80, 60));
  eq(xp(), [350, 20, 50, 60], 'not without enough');
  await attempt(() => s._confirmXPChange('skill', null, 'guns', 20, 80, 60));
  eq(xp(), [350, 80, 50, 60], 'the GM can grant it for free');
  await attempt(() => s._confirmXPChange('skill', null, 'guns', 80, 30, -50));
  eq(xp(), [350, 30, 100, 10], 'taking XP away refunds it');
  await attempt(() => s._confirmXPChange('skill', null, 'guns', 30, 80, 50));
  eq(xp(), [350, 30, 100, 10], 'cancelling changes nothing');
  answer({ freeXP: false });
  await attempt(() => s._confirmXPChange('trait', null, 'fit', 0, 100, 100, 100));
  eq([a.items.get('fit').system.xp, a.items.get('fit').system.purchased, a.system.xp.value], [100, true, 0], 'a Trait paid in full is purchased');
}

console.log('Medical care');
{
  const kit = { id: 'kit', type: 'healthcare', name: 'Medkit', system: { carryStatus: 'carried', medTechBonus: 1, charges: { value: 3, max: 3 } } };
  const care = async (method, { total, system = {}, combat = null, owned = true, online = true }) => {
    const medic = actor('character', [kit]);
    const patient = actor('character', [], { damage: { value: 6, max: 10 }, ...system });
    patient.name = 'Rex';
    patient.isOwner = owned;
    game.user.targets = new Set([{ actor: patient, name: 'Rex' }]);
    game.combat = combat && { started: true, combatants: [{ actor: patient }] };
    const gm = game.users.activeGM;
    game.user.isGM = owned;
    if (!online) game.users.activeGM = null;
    warnings.length = 0;
    dialogs.length = 0;
    dice.splice(0, Infinity, total);
    answer({ kit: 'kit', modifier: 0 });
    const result = await attempt(() => sheet(medic)[method](on('')));
    game.users.activeGM = gm;
    game.user.isGM = true;
    game.combat = null;
    return { patient, charges: medic.items.get('kit').system.charges.value, warned: warnings.length, asked: dialogs.length, result };
  };
  let r = await care('_onFirstAid', { total: 12 });
  ok(r.patient.system.damage.value < 6 && r.charges === 2, 'First Aid heals and uses a charge');
  eq(r.patient.system.firstAidUsedThisCombat || false, false, 'outside combat it is not marked as used');
  r = await care('_onFirstAid', { total: 12, system: { firstAidUsedThisCombat: true } });
  ok(r.asked === 1 && r.patient.system.damage.value < 6, "a mark left over from a past combat doesn't block it");
  r = await care('_onFirstAid', { total: 12, combat: true });
  eq(r.patient.system.firstAidUsedThisCombat, true, 'in combat it is marked as used');
  r = await care('_onFirstAid', { total: 12, combat: true, system: { firstAidUsedThisCombat: true } });
  eq([r.asked, r.patient.system.damage.value], [0, 6], 'and refused a second time');
  r = await care('_onFirstAid', { total: 12, owned: false, online: false });
  eq([r.patient.system.damage.value, r.charges], [6, 3], "a result that can't be applied costs no charge");
  r = await care('_onStabilize', { total: 12, system: { bleeding: true, dying: true, stabilized: false } });
  eq([r.patient.system.bleeding, r.patient.system.dying, r.patient.system.stabilized, r.charges], [false, false, true, 2], 'Stabilize ends bleeding and dying');
}
done('actor sheet');
