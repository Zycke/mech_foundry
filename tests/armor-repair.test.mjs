/** The price of repairing personal armor. Run: node tests/armor-repair.test.mjs */
import { MockDocument, checks, templateData, warnings } from './support/foundry-mock.mjs';

const { MechFoundryActor } = await import('../module/documents/actor.mjs');
const { MechFoundryItem } = await import('../module/documents/item.mjs');
const R = await import('../module/helpers/armor-repair.mjs');
const { eq, ok, done } = checks();
MockDocument.prototype.testUserPermission = () => true;
Actor.prototype.testUserPermission = () => true;

const vest = (o = {}) => Object.assign(new MechFoundryItem({ type: 'armor', name: 'Flak Vest', documentName: 'Item' }), { system: { cost: 500, patchCost: 100, armorDamage: 2, ...o } });
const gear = (name, quantity = 1) => ({ type: 'supplies', name, system: { quantity } });
const skill = (name, xp) => ({ type: 'skill', name, system: { xp } });
const person = (cbills, items = [], type = 'character') => new MechFoundryActor({ type, name: 'Kai', items, system: { ...templateData('Actor', type), cbills } });
const cost = (o, armor) => R.repairCost(vest(armor), o).total;

console.log('Price');
eq(cost({ tools: 'basic', place: 'bench', level: 0 }), 100, 'a basic toolkit at a workbench costs the patch cost');
eq([cost({ tools: 'none', place: 'field', level: null }), cost({ tools: 'deluxe', place: 'shop', level: 4 })], [225, 60], 'poor conditions cost more; good ones less');
eq(cost({ tools: 'both', place: 'shop', level: 10 }), 25, 'never less than a quarter');
eq(cost({}, { patchCost: 0 }), 50, 'armor without a patch cost uses a tenth of its price');

console.log('Tools and skill');
eq([[], [gear('Basic Toolkit')], [gear('Basic Toolkit'), gear('Deluxe Toolkit')], [gear('Deluxe Toolkit'), gear('Cutting/Joining Kit')], [gear('Deluxe Toolkit', 0)]].map(i => R.ownedTools(person(0, i))),
  ['none', 'basic', 'deluxe', 'both', 'none'], 'the best owned tools are found');
eq(R.technician(person(0, [skill('Technician/Myomer', 30), skill('Technician/Mechanical', 120), skill('Small Arms', 570)])).name, 'Technician/Mechanical', 'the best Technician skill is used');
eq(R.technician(person(0, [skill('Small Arms', 570)])), null, 'none: untrained');

console.log('Paying');
game.actors.filter = () => [];
let answer;
const { DialogV2 } = foundry.applications.api;
DialogV2.wait = async () => answer;
const repair = async (actor, a, armor = vest()) => { answer = a; warnings.length = 0; return [await R.repairArmorDialog(actor, armor), actor.system.cbills, armor.system.armorDamage]; };
eq(await repair(person(150), { total: 100, free: false }), [true, 50, 0], 'the price is taken and the armor repaired');
eq(await repair(person(99), { total: 100, free: false }), [false, 99, 2], 'too few C-bills: nothing happens');
ok(warnings[0]?.includes('Not enough'), 'and the user is told why');
eq(await repair(person(0), { total: 100, free: true }), [true, 0, 0], 'the GM can waive it');
eq(await repair(person(150), 'cancel'), [false, 150, 2], 'cancelling changes nothing');
eq((await repair(person(undefined, [], 'npc'), { total: 100, free: false }))[0], true, "an NPC's armor is repaired without paying");
done('Armor repair');
