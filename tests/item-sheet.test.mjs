/** Item sheet: what a form submission saves. Run: node tests/item-sheet.test.mjs */
import { readFileSync, readdirSync } from 'node:fs';
import { checks, templateData, warnings } from './support/foundry-mock.mjs';
import { attempt, item } from './support/sheet-mock.mjs';

const { MechFoundryItemSheet } = await import('../module/sheets/item-sheet.mjs');
const { ok, eq, done } = checks();
const ROOT = new URL('../', import.meta.url);
const file = (p) => readFileSync(new URL(p, ROOT), 'utf8');

const sheetFor = (type, system = {}) => new MechFoundryItemSheet({ document: item({ type, name: type, system: { ...templateData('Item', type), ...system } }) });

/** A form holding BD factor boxes with `letters` checked. */
const boxes = (path, letters, disabled = false) => ({
  elements: {},
  querySelectorAll: (q) => q !== '[data-bd-factor]' ? [] : [{
    dataset: { bdFactor: path },
    querySelectorAll: () => ['A', 'B', 'C', 'D', 'S'].map(value => ({ value, checked: letters.includes(value), disabled }))
  }]
});
const submit = (sheet, object, form = boxes('', '')) => attempt(() => sheet._processFormData(null, form, { object }));
const read = (data, path) => foundry.utils.getProperty(data, path);
const factor = (type, field, stored, checked, o = {}) => attempt(async () => {
  const path = `system.${field}`;
  const data = await submit(sheetFor(type, { [field]: stored, ...o.system }), {}, boxes(path, checked, o.disabled));
  return typeof data === 'string' ? data : read(data, path) ?? 'untouched';
});

console.log('BD factors');
eq(await factor('weapon', 'bdFactor', 'BS', 'BS'), 'untouched', 'a combined factor survives an edit elsewhere');
eq(await factor('weapon', 'bdFactor', 'BS', 'BCS'), 'BCS', 'a factor can be added to a combined one');
eq(await factor('weapon', 'bdFactor', 'B', ''), '', 'all factors can be removed');
eq(await factor('weapon', 'bdFactor', 'BX', 'BS'), 'BSX', "letters without a box aren't lost");
eq(await factor('weapon', 'bdFactor', 'B', 'S', { disabled: true }), 'untouched', 'boxes disabled by firing modes save nothing');
eq(await factor('ammo', 'bdFactorOverride', ['S', 'S'], 'S', { system: { ammoCategory: 'ballistics' } }), 'S', 'an override stored as a pair becomes a code again');
eq(await factor('ammo', 'bdFactorOverride', ['', 'AS'], 'AS', { system: { ammoCategory: 'ordnance' } }), 'AS', 'ordnance reads its half of the pair');
const pair = await attempt(async () => (await sheetFor('ammo', { ammoCategory: 'ballistics', bdFactorOverride: ['S', ''] })._prepareContext({})).bdFactorOptions.filter(o => o.checked).map(o => o.letter));
eq(pair, ['S'], 'a stored pair shows the right boxes');

console.log('Modifier targets');
const row = async (type, field, stored, sent) => {
  const s = sheetFor(type, { [field]: [stored] });
  const data = await submit(s, Object.fromEntries(Object.entries(sent).map(([k, v]) => [`system.${field}.0.${k}`, v])));
  return typeof data === 'string' ? data : read(data, `system.${field}`)?.[0];
};
const str = { targetType: 'attribute', target: 'str', operation: 'add', value: 1 };
eq((await row('activeEffect', 'persistentModifiers', str, { ...str, targetType: 'movement' })).target, 'walk', 'attribute → movement picks a movement');
eq((await row('activeEffect', 'persistentModifiers', str, { ...str, targetType: 'skill' })).target, '', 'attribute → skill clears the target');
eq((await row('activeEffect', 'persistentModifiers', str, { ...str, target: 'dex' })).target, 'dex', 'a target picked by hand stays');
eq((await row('armor', 'itemEffects', { effectType: 'ranged_attack_bonus', value: 1, target: '' }, { effectType: 'attribute_bonus', value: 1 })).target, 'str', 'an item effect that becomes an attribute bonus gets a target');
eq((await row('armor', 'itemEffects', { effectType: 'vision_light', value: 1, active: false, lightColor: '#ff0000' }, { effectType: 'vision_light', value: 2 })),
  { effectType: 'vision_light', value: 2, active: false, lightColor: '#ff0000' }, "fields the row doesn't show are kept");

console.log('Life module JSON');
const json = async (key, text) => {
  const s = sheetFor('lifeModule', { fixedXP: { attributes: { str: 10, bod: 5 }, skills: [], traits: [] } });
  const data = await submit(s, { [`system.${key}`]: text });
  return { s, data };
};
warnings.length = 0;
eq([read((await json('flexibleXP', '{"a":1}')).data, 'system.flexibleXP') ?? 'rejected', warnings.length], ['rejected', 1], 'an object where a list belongs is refused');
eq(read((await json('fixedXP', '[]')).data, 'system.fixedXP') ?? 'rejected', 'rejected', 'a list where an object belongs is refused');
eq(read((await json('fixedXP', 'null')).data, 'system.fixedXP') ?? 'rejected', 'rejected', 'null is refused');
const cut = await json('fixedXP', '{"attributes":{"str":10},"skills":[],"traits":[]}');
await cut.s._processSubmitData(null, null, cut.data, {});
eq(cut.s.submitted.system.fixedXP, { replace: { attributes: { str: 10 }, skills: [], traits: [] } }, 'an edited field is replaced whole, so a deleted key stays deleted');

console.log('Tabs and lists');
{
  const s = sheetFor('armor');
  const tab = (id, i) => {
    const el = { dataset: { tab: id }, active: !i, addEventListener: (_type, f) => { el.click = () => f({ preventDefault() {} }); } };
    el.classList = { toggle: (_c, on) => { el.active = on; } };
    return el;
  };
  const draw = () => { // fresh HTML, with the first tab marked active as in the templates
    const navs = ['details', 'effects'].map(tab), bodies = ['details', 'effects'].map(tab);
    const open = () => bodies.find(b => b.active);
    s.element = { querySelectorAll: (q) => q.startsWith('.sheet-tabs') ? navs : bodies, querySelector: open };
    s._activateTabs();
    return { navs, open };
  };
  const first = await attempt(() => {
    const view = draw();
    view.navs[1].click();
    return [view.open().dataset.tab, draw().open().dataset.tab];
  });
  eq(first, ['effects', 'effects'], 'the open tab stays open when the sheet redraws');
}
{
  const s = sheetFor('activeEffect', { persistentModifiers: [] });
  await MechFoundryItemSheet._onAddModifier.call(s);
  eq([s.saves, s.item.system.persistentModifiers.length], [1, 1], 'adding a modifier saves the form first');
}
{
  const options = ['hover', 'vtol'].map(value => ({ value }));
  const select = { name: 'system.vehicleType', options, value: 'hover', ownerDocument: { createElement: () => ({}) }, prepend: (o) => options.unshift(o) };
  const s = sheetFor('vehicle', { vehicleType: 'submarine' });
  s.element = { querySelectorAll: () => [select] };
  await attempt(() => s._keepStoredOptions());
  eq([select.value, options[0].value], ['submarine', 'submarine'], 'a stored value the list lacks is shown, not replaced');
}

console.log('Templates');
const { VEHICLE_SEED } = await import('../module/data/vehicles.mjs');
const vehicle = file('templates/item/item-vehicle-sheet.hbs');
const missing = (get) => [...new Set(VEHICLE_SEED.map(v => get((v.item ?? v).system)))].filter(v => v && !vehicle.includes(`<option value="${v}"`));
eq(missing(s => s.vehicleType), [], 'every seeded vehicle type can be selected');
eq(missing(s => s.fuel?.type), [], 'every seeded fuel type can be selected');
const names = readdirSync(new URL('templates/item', ROOT));
eq(Object.keys(JSON.parse(file('template.json')).Item).filter(t => !['types', 'templates'].includes(t) && !names.includes(`item-${t}-sheet.hbs`)), [], 'each item type has a template of exactly its name');
const listed = file('module/helpers/templates.mjs').match(/templates\/[\w/.-]+\.hbs/g);
eq(listed.filter(p => { const dir = p.split('/').slice(0, -1).join('/'); return !readdirSync(new URL(dir, ROOT)).includes(p.split('/').pop()); }), [], 'every preloaded template exists, letter case included');
ok(!/<select name="system\.bdFactor"/.test(file('templates/item/item-weapon-sheet.hbs')), 'the weapon sheet has no one-factor list, which would drop the others');
ok(!/name="system\.bdFactorOverride"/.test(file('templates/item/item-ammo-sheet.hbs')), 'the ammo sheet has no duplicate override fields');
done('item sheet');
