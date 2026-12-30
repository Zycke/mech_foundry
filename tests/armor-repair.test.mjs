/** Repairing personal armor: patches, checks, price. Run: node tests/armor-repair.test.mjs */
import { MockDocument, cards, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { MechFoundryActor } = await import('../module/documents/actor.mjs');
const { MechFoundryItem } = await import('../module/documents/item.mjs');
const R = await import('../module/helpers/armor-repair.mjs');
const { eq, ok, done } = checks();
MockDocument.prototype.testUserPermission = () => true;

const bar = { m: 3, b: 1, e: 6, x: 1 };
const vest = (o = {}) => { const v = new MechFoundryItem({ type: 'armor', name: 'Ablative Vest', documentName: 'Item' }); v.system = { cost: 400, patchCost: 20, armorDamage: 2, bar: { ...bar }, ...o }; return v; };
const gear = (name, o = {}) => ({ type: 'supplies', name, system: { quantity: 1, ...o } });
const skill = (name, xp) => ({ id: name, type: 'skill', name, system: { xp, targetNumber: 9 } });
const person = (cbills, items = [], type = 'character') => {
  const a = new MechFoundryActor({ type, name: 'Kai', system: { ...templateData('Actor', type), cbills } });
  a.items = Object.assign([...items], { get: (id) => items.find(i => i.id === id) });
  return a;
};
const tech = skill('Technician/Mechanical', 120); // level 4

console.log('Patches');
eq([R.patchPrice(vest()), R.patchPrice(vest({ patchCost: 0 }))], [20, 40], 'the listed patch cost, or a tenth of the price');
eq([vest().armorDamageLevels, vest({ armorDamage: 9 }).armorDamageLevels], [2, 6], 'damage past the best BAR needs no patches');
eq([R.repairMinutes(vest(), 2), R.timeText(110), R.timeText(45), R.timeText(120)], [110, '1 h 50 min', '45 min', '2 h'], '5 minutes × total BAR × patches');
const v = vest();
await v.repairArmor(1);
eq(v.getCurrentBAR(), { m: 2, b: 0, e: 5, x: 0 }, "the book's example: 1/0/4/0 patched once is 2/0/5/0");

console.log('Tools and skill');
eq([[], [gear('Basic Toolkit')], [gear('Basic Toolkit'), gear('Deluxe Toolkit')], [gear('Deluxe Toolkit'), gear('Cutting/Joining Kit')], [gear('Deluxe Toolkit', { quantity: 0 })], [gear('Deluxe Toolkit', { carryStatus: 'stored' })]].map(i => R.ownedTools(person(0, i))),
  ['none', 'basic', 'deluxe', 'both', 'none', 'none'], 'the best tools at hand are found');
const found = R.technician(person(0, [skill('Technician/Myomer', 570), tech]));
eq([found.name, found.level, found.tn], ['Technician/Mechanical', 4, 9], 'only Technician/Mechanical counts');
eq([R.technician(person(0, [skill('Technician/Myomer', 570)])), R.technician(person(0, [skill('Technician/Mechanical', 5)]))], [null, null], 'other Technician skills, and one below level 0, are untrained');

console.log('Repairing');
game.actors.filter = () => [];
let answer, asked = 0;
foundry.applications.api.DialogV2.wait = async () => { asked++; return answer; };
const repair = async (actor, plan, armor = vest(), ...rolls) => {
  answer = plan && { patches: 2, worker: 0, mod: 0, free: false, roll: true, ...plan };
  warnings.length = asked = dice.length = cards.length = messages.length = 0;
  dice.push(...rolls);
  return [await R.repairArmorDialog(actor, armor), actor.system.cbills, armor.system.armorDamage];
};
const mod = found.mod;
const hits = [6, 6 - 1], misses = [1, 2];
ok(11 + mod >= 9 && 3 + mod < 9, 'the dice below decide the checks', `modifier ${mod}`);
eq(await repair(person(100, [tech]), {}, vest(), hits, hits), [2, 60, 0], 'two patches, two successes: whole again');
eq(cards.length, 2, 'one check per patch');
eq(await repair(person(100, [tech]), {}, vest(), hits, misses), [1, 60, 1], 'a failed check wastes its patch');
eq(await repair(person(100, [tech]), { patches: 1 }, vest(), hits), [1, 80, 1], 'one patch at a time');
eq(await repair(person(100, [tech]), { mod: -3, patches: 1 }, vest(), [3, 9 - mod - 3]), [0, 80, 2], 'the modifiers count');
// Two BAR down is -2 on the first patch; -1 on the second once the first has held (p. 259).
const just = (short) => { const sum = 9 - mod + short; return [sum - Math.floor(sum / 2), Math.floor(sum / 2)]; };
eq(await repair(person(100, [tech]), {}, vest(), just(2), just(1)), [2, 60, 0], 'each level lost makes the check 1 harder, fewer as patches hold');
eq(await repair(person(100, [tech]), {}, vest(), just(1), just(1)), [0, 60, 2], 'a failed patch leaves the penalty where it was');
const fumbled = vest();
eq([...await repair(person(100, [tech]), {}, fumbled, [1, 1], hits), fumbled.system.bar], [1, 60, 1, { m: 2, b: 0, e: 5, x: 0 }], 'a fumble costs the armor 1 BAR for good');
ok(/1 lower for good/.test(JSON.stringify(messages)), 'and the card says so');
const wreck = vest({ armorDamage: 6 });
eq([(await repair(person(200, [tech]), { patches: 6 }, wreck, ...Array(6).fill([1, 1])))[0], wreck.system.bar], [0, { m: 0, b: 0, e: 0, x: 0 }], 'and can ruin it altogether');
eq(await repair(person(39, [tech]), {}), [0, 39, 2], 'too few C-bills: nothing happens');
ok(warnings[0]?.includes('Not enough'), 'and the user is told why');
eq(await repair(person(100, [tech]), { free: true }, vest(), hits, hits), [2, 100, 0], 'the GM can waive the price');
eq(await repair(person(100), { roll: false }), [2, 60, 0], 'or skip the roll');
eq(await repair(person(100, [tech]), null), [0, 100, 2], 'cancelling changes nothing');
eq((await repair(person(undefined, [tech], 'npc'), {}, vest(), hits, hits))[0], 2, 'NPCs repair without paying');
game.user = { id: 'p', isGM: false };
eq([...await repair(person(100), {}), asked], [0, 100, 2, 0], "a player's character without the skill can't try");
ok(/untrained/.test(warnings[0] ?? ''), 'and is told why');
done('Armor repair');
