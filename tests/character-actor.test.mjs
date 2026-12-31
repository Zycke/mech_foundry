/** New characters / NPCs, and token sight and light from equipped items. Run: node tests/character-actor.test.mjs */
import { MockDocument, checks, templateData } from './support/foundry-mock.mjs';

const { MechFoundryActor } = await import('../module/documents/actor.mjs');
const { ItemEffectsHelper } = await import('../module/helpers/effects-helper.mjs');
const { eq, done } = checks();
const KEYS = ['str', 'bod', 'rfl', 'dex', 'int', 'wil', 'cha', 'edg'];

const prepared = (type, system) => {
  const a = new MechFoundryActor({ type, name: type, system });
  a.prepareBaseData();
  a.prepareDerivedData();
  return a;
};

console.log('New characters and NPCs');
for (const type of ['character', 'npc']) {
  const sys = templateData('Actor', type);
  eq(Object.keys(sys.attributes ?? {}), KEYS, `template.json: a new ${type} stores its attributes under system.attributes`);
  const a = prepared(type, sys);
  eq(KEYS.map(k => a.system.attributes[k].total), KEYS.map(() => 5), `a new ${type} has every attribute at 5`);
  eq([a.system.damageCapacity, a.system.fatigueCapacity, a.system.movement.walk], [10, 10, 10], `a new ${type} derives capacities and movement`);
}
const { attributes, ...old } = templateData('Actor', 'npc');
eq(prepared('npc', { ...old, str: attributes.str }).system.attributes.wil.total, 5, 'an actor saved without system.attributes still prepares');
const kept = prepared('character', { ...templateData('Actor', 'character'), attributes: { str: { value: 8, xp: 800, modifier: 1 } } });
eq([kept.system.attributes.str.total, kept.system.attributes.bod.total], [9, 5], 'stored attributes are kept, missing ones filled in');

console.log('Fast and Slow Learner');
{
  const { actorSkillRating } = await import('../module/helpers/atow-conversion.mjs');
  const with_ = (...traits) => { const a = prepared('character', templateData('Actor', 'character')); a.items = [{ type: 'skill', name: "Gunnery/'Mech", system: { xp: 170, linkedAttribute1: '', linkedAttribute2: '' } }, ...traits.map(([name, xp]) => ({ type: 'trait', name, system: { xp } }))]; return a; };
  const level = (a) => [a.getSkillModifiers(a.items[0]).level, actorSkillRating(a, ["Gunnery/'Mech"]).level];
  eq([level(with_()), level(with_(['Slow Learner', -300])), level(with_(['Fast Learner', 300]))], [[5, 5], [4, 4], [5, 5]], '170 XP are level 5, for a slow learner 4: in rolls, and in the rating of the unit they pilot');
  eq([level(with_(['Slow Learner', -50])), level(with_(['Slow Learner', 0])), level(with_(['Slow Learner', -300], ['Fast Learner', 300]))], [[5, 5], [4, 4], [5, 5]], 'not while it is only partly there; dropped on the sheet it counts; both cancel out');
}
console.log('Token sight and light');
const token = (o = {}) => new MockDocument({ documentName: 'Token', sight: { enabled: true, range: 0, visionMode: 'basic' }, light: { bright: 0, dim: 0, angle: 360, color: null }, ...o });
const none = { vision: { visionMode: null, visionRange: 0 }, light: { brightRadius: 0, dimRadius: 0, lightColor: null } };
const goggles = { ...none, vision: { visionMode: 'lightAmplification', visionRange: 40 } };
const torch = { ...none, light: { brightRadius: 5, dimRadius: 10, lightColor: '#ff9900' } };
const sync = async (t, fx) => { const u = ItemEffectsHelper.tokenVisionUpdate(t, fx); if (u) await t.update(u); return u; };

const lit = token({ sight: { enabled: true, range: 60, visionMode: 'darkvision' }, light: { bright: 6, dim: 12, angle: 60, color: '#ffffff' } });
eq(await sync(lit, none), null, "with no item effect, a token's own darkvision and light are left alone");
await sync(lit, goggles);
eq([lit.sight.visionMode, lit.sight.range, lit.light.bright], ['lightAmplification', 40, 6], 'goggles change the sight only');
eq(await sync(lit, goggles), null, 'nothing is written again while the effect stays the same');
await sync(lit, none);
eq([lit.sight.visionMode, lit.sight.range], ['darkvision', 60], "taking them off restores the token's own darkvision");
await sync(lit, torch);
eq([lit.light.bright, lit.light.angle, lit.light.color], [5, 360, '#ff9900'], 'a torch replaces the light');
await sync(lit, none);
eq(lit.light, { bright: 6, dim: 12, angle: 60, color: '#ffffff' }, "putting it out restores the token's own light");
eq(await sync(lit, none), null, 'and then nothing more is written');

const plain = token();
await sync(plain, goggles);
await sync(plain, none);
eq([plain.sight.visionMode, plain.sight.range], ['basic', 0], 'a plain token returns to basic sight');
const upgraded = token({ sight: { enabled: true, range: 40, visionMode: 'lightAmplification' } });
await sync(upgraded, goggles);
await sync(upgraded, none);
eq(upgraded.sight.visionMode, 'basic', 'goggles worn since before this version still come off');
done('character actor');
