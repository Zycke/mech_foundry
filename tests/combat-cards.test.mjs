/** What a GM's Undo / Apply click on a chat card may write. Run: node tests/combat-cards.test.mjs */
import { readdirSync, readFileSync } from 'node:fs';
import { MockDocument, checks, warnings } from './support/foundry-mock.mjs';

const { applyCard, undoCard } = await import('../module/helpers/tw-chat.mjs');
const { cardWriteBlock } = await import('../module/helpers/gm-relay.mjs');
const { ok, eq, done } = checks();
const card = (o) => new MockDocument({ documentName: 'ChatMessage', uuid: `ChatMessage.${Math.random()}`, flags: { 'mech-foundry': o } });
const mech = (o = {}) => new MockDocument({ type: 'mech', name: 'Atlas', system: { armor: { ct: { value: 47, max: 47 } }, biography: '' }, ...o });

console.log('Combat changes go through');
const m = mech();
const good = card({ failed: [{ uuid: m.uuid, data: { 'system.armor': { ct: { value: 30, max: 47 } }, 'flags.mech-foundry.psr': { reasons: [] } } }] });
eq([await applyCard(good), m.system.armor.ct.value, good.flags['mech-foundry'].applied], [true, 30, true], 'Apply writes damage to a unit');
eq(await applyCard(good), false, 'and only once');
const undo = card({ undo: [{ uuid: m.uuid, data: { 'system.armor': { ct: { value: 47, max: 47 } }, 'system.heat.value': 4 } }] });
eq([await undoCard(undo), m.system.armor.ct.value, m.system.heat.value], [true, 47, 4], 'Undo restores it');
const pilot = new MockDocument({ type: 'character', system: { unconscious: true, cbills: 5 } });
eq([await undoCard(card({ undo: [{ uuid: pilot.uuid, data: { 'system.unconscious': false } }] })), pilot.system.unconscious], [true, false], 'Undo wakes a linked pilot');
const wall = new MockDocument({ documentName: 'RegionBehavior', type: 'mech-foundry.terrain', uuid: 'Scene.s.Region.r.RegionBehavior.b', system: { terrain: 'rubble', cf: 40, damage: 40 } });
eq([await undoCard(card({ undo: [{ uuid: wall.uuid, data: { 'system.damage': 10, 'system.terrain': 'building' } }] })), wall.system.terrain], [true, 'building'], 'Undo restores a collapsed building');

console.log('Anything else is refused');
const user = new MockDocument({ documentName: 'User', uuid: 'User.player', role: 1 });
for (const [name, run, key] of [['Apply', applyCard, 'failed'], ['Undo', undoCard, 'undo']]) {
  const m2 = mech();
  const forged = card({ [key]: [{ uuid: m2.uuid, data: { 'system.armor': { ct: { value: 0, max: 47 } } } }, { uuid: user.uuid, data: { role: 4 } }] });
  eq([await run(forged), user.role, m2.system.armor.ct.value], [false, 1, 47], `${name}: a card that would make a player GM writes nothing at all`);
}
ok(warnings.some(w => /aren't combat damage/.test(w)), 'the GM is told why');
const blocked = (doc, data) => !!cardWriteBlock(doc, data);
ok(blocked(m, { ownership: { default: 3 } }), 'ownership of a unit');
ok(blocked(m, { 'system.biography': '<img onerror=…>' }), 'a non-combat field');
ok(blocked(m, { 'system.armor.-=ct': null }), 'deletion keys');
ok(blocked(m, { 'flags.core.sheetClass': 'x' }) && blocked(m, { 'flags.mech-foundry': {} }), "other packages' flags");
ok(blocked(pilot, { 'system.cbills': 1e9 }) && blocked(pilot, { 'system.unconscious': false, 'system.cbills': 1 }), 'anything but unconscious on a character');
ok(blocked(new MockDocument({ type: 'company', system: {} }), { 'system.crew': {} }), 'a company');
ok(blocked(wall, { 'system.damage': 999 }), 'building damage out of range');

console.log('Every field the combat code records can be undone');
const fields = new Set();
for (const f of readdirSync(new URL('../module/helpers/', import.meta.url)).filter(f => f.startsWith('tw-'))) {
  const src = readFileSync(new URL(`../module/helpers/${f}`, import.meta.url), 'utf8');
  // Keys of update objects: 'system.x': … / update['system.x'] = …
  for (const [, k] of src.matchAll(/'((?:system|flags\.mech-foundry)\.[\w.]+)'(?:\]\s*=[^=]|\s*:)/g)) fields.add(k);
}
const buildingOrCharacter = ['system.damage', 'system.terrain', 'system.level', 'system.density', 'system.revealed', 'system.equipment.missilesJettisoned', 'system.unconscious', 'system.cargoSupplies', 'flags.mech-foundry.applied', 'flags.mech-foundry.undone'];
const refused = [...fields].filter(k => !buildingOrCharacter.includes(k) && blocked(m, { [k]: 1 }));
ok(fields.size > 20, `found the recorded fields (${fields.size})`);
eq(refused, [], 'none of them is refused on a unit');
done('combat card');
