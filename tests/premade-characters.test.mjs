/** The ready-made characters: legal by the wizard's strict rules, gear by the book, weapons loaded. Run: node tests/premade-characters.test.mjs */
import { readFileSync, existsSync } from 'node:fs';
import { checks, MockDocument, templateData } from './support/foundry-mock.mjs';
import { env, Player, seedPack, settings, TestActor } from './support/wizard.mjs';
import { RECIPES } from '../tools/premade-recipes.mjs';
import { play } from '../tools/play-recipe.mjs';
import { record, useCatalog } from '../tools/build-premade.mjs';

const { PREMADE_CHARACTERS } = await import('../module/data/premade-characters.mjs');
const { catalogItem, characterData } = await import('../module/helpers/premade-characters.mjs');
const { MechFoundryActor } = await import('../module/documents/actor.mjs');
const { actorSkillRating, ...conversion } = await import('../module/helpers/atow-conversion.mjs');
const XP = await import('../module/helpers/xp-math.mjs');
const { ok, eq, done } = checks();
useCatalog(catalogItem);

const LETTERS = 'ABCDEF';
/** 'D/B-C-B/C' → tech, availability (the last era's, in which play begins) and legality, one step worse from another realm. */
const ratingOf = (sys, codes) => {
  const [tech, avail, legal] = sys.equipmentRating.split('/'), foreign = sys.affiliation && !sys.affiliation.split('/').some(c => codes.includes(c));
  return [LETTERS.indexOf(tech), ...[avail.split('-').at(-1), legal].map(l => l === 'X' ? 9 : LETTERS.indexOf(l) + (foreign ? 1 : 0))];
};
const within = (rating, limit) => rating.every((n, i) => n <= LETTERS.indexOf(limit.split('/')[i]));
const CODES = { 'mech-davion': ['FS'], 'aero-steiner': ['LA'], 'ba-kurita': ['DC'], 'inf-liao': ['CC'], 'inf-taurian': ['TC', 'PER'] };

eq(PREMADE_CHARACTERS.map(p => p.role).reduce((o, r) => ({ ...o, [r]: (o[r] ?? 0) + 1 }), {}), { MechWarrior: 2, 'Aerospace pilot': 2, 'Battle armor': 2, Infantry: 2 }, 'two of each trade');

for (const r of RECIPES) {
  console.log(`${r.name} (${r.role})`);
  const p = PREMADE_CHARACTERS.find(x => x.key === r.key), clan = r.origin[0].includes('Clan');
  const { context } = await play(r);
  eq(context.issues, [], 'the wizard finds nothing wrong, with the strict rules on');
  ok(context.remaining >= 0, 'no XP is overspent');
  eq(JSON.parse(JSON.stringify(await record(r))), JSON.parse(JSON.stringify(p)), 'the data is what the recipe makes (else run tools/build-premade.mjs)');
  const scores = Object.values(p.system.attributes);
  ok(scores.every(a => a.value >= 1 && a.value === Math.floor(a.xp / 100)), 'no Attribute is 0, and each is paid for');
  ok((p.traits['Slow Learner'] ?? 0) > -300, 'no Slow Learner, whose Skills would cost more');
  ok(XP.getTraitTP(p.traits.Rank) >= 2, 'has a Rank');

  // Gear.
  const codes = clan ? ['CLAN'] : CODES[r.key], unrated = [];
  for (const [kind, limit] of [['issued', clan ? 'F/D/D' : 'E/D/D'], ['bought', p.creation.equipmentRating]]) {
    const names = p.gear[kind].flatMap(([name, , o]) => o?.load ? [name, o.load] : [name]);
    const bad = names.filter(n => { const s = catalogItem(n).system; if (!s.equipmentRating) { unrated.push(n); return false; } return !within(ratingOf(s, codes), limit); });
    eq(bad.map(n => `${n} ${catalogItem(n).system.equipmentRating}`), [], `${kind} gear is within ${limit}`);
  }
  ok(p.system.cbills >= 0, `the rest is paid for, with ${p.system.cbills} C-bills left`);

  // The Actor.
  const data = characterData(p), ids = data.items.map(i => i._id).filter(Boolean);
  ok(new Set(ids).size === ids.length, 'its items have ids of their own');
  ok(existsSync(new URL(`../${p.img.replace('systems/mech-foundry/', '')}`, import.meta.url)), 'its token exists');
  const actor = new MechFoundryActor({ type: 'character', name: data.name, system: foundry.utils.mergeObject(templateData('Actor', 'character'), data.system) });
  actor.items = new Map(data.items.map((d, n) => [d._id ?? `x${n}`, new MockDocument({ ...d, id: d._id ?? `x${n}`, documentName: 'Item', parent: actor })]));
  actor.items.filter = (f) => [...actor.items.values()].filter(f); actor.items.find = (f) => [...actor.items.values()].find(f); actor.items.some = (f) => [...actor.items.values()].some(f);
  const guns = actor.items.filter(i => i.type === 'weapon' && i.system.ammoType);
  ok(guns.length > 0 && guns.every(g => actor._ammoFor(g, 1)?.loaded), 'every gun is loaded and fires', guns.map(g => g.name).join(', '));
  const weight = data.items.filter(i => i.system.carryStatus !== 'stored').reduce((t, i) => t + (parseFloat(i.system.mass) || 0) * (i.type === 'supplies' ? i.system.quantity : 1), 0), str = p.system.attributes.str.value + p.system.attributes.str.modifier;
  ok(['unencumbered', 'encumbered'].includes(actor._calculateEncumbrance(str, weight).level), 'can walk with what they carry');
  console.log(`    carries ${weight.toFixed(1)} kg, STR ${str}: ${actor._calculateEncumbrance(str, weight).level}; without a rating: ${[...new Set(unrated)].join(', ')}`);
  const pair = r.role === 'MechWarrior' ? [conversion.MECH_GUNNERY_SKILLS, conversion.MECH_PILOTING_SKILLS] : r.role === 'Aerospace pilot' ? [conversion.AERO_GUNNERY_SKILLS, conversion.AERO_PILOTING_SKILLS]
    : r.role === 'Battle armor' ? [conversion.BATTLESUIT_GUNNERY_SKILLS, conversion.BATTLESUIT_ANTIMECH_SKILLS] : [conversion.INFANTRY_GUNNERY_SKILLS];
  ok(pair.every(names => names.some(n => p.skills[n] >= 80)), 'has the Skills a unit takes from its pilot or trooper');
}

console.log('Rebuild');
env.pack = seedPack('other-'); settings.creationStrictness = 'strict';
for (const p of PREMADE_CHARACTERS) {
  const data = characterData(p), actor = new TestActor({ name: data.name, system: data.system, flags: data.flags });
  actor.add(...data.items);
  const c = await (await new Player(actor).open()).review(), made = (list, key) => Object.fromEntries(list.filter(x => x.xp).map(x => [x[key], x.xp]).sort());
  eq([made(c.preview.skillRows, 'key'), made(c.preview.traitRows, 'name'), c.issues.length], [Object.fromEntries(Object.entries(p.skills).sort()), Object.fromEntries(Object.entries(p.traits).sort()), 0], `${p.name} reopens in the wizard as built, from a compendium with other ids`);
}

console.log('The compendium');
const manifest = JSON.parse(readFileSync(new URL('../system.json', import.meta.url)));
eq(manifest.packs.find(x => x.name === 'characters')?.type, 'Actor', 'is in the manifest');
const made = [];
globalThis.Folder = { createDocuments: async (list, o) => { pack.folders.push(...list.map(f => ({ ...f, id: f.name }))); made.push([list.map(f => f.type), o.pack]); } };
globalThis.Actor.createDocuments = async (list, o) => { made.push([list, o]); };
const pack = { documentName: 'Actor', locked: true, folders: [], getIndex: async () => Object.assign([], { size: 0 }), configure: async ({ locked }) => { pack.locked = locked; } };
game.packs = new Map([['mech-foundry.characters', pack]]);
const { seedCharacters } = await import('../module/helpers/premade-characters.mjs');
eq([await seedCharacters({ quiet: true }), made[0], made[1][0].length, made[1][1], pack.locked], [8, [['Actor', 'Actor', 'Actor', 'Actor'], 'mech-foundry.characters'], 8, { pack: 'mech-foundry.characters', keepEmbeddedIds: true }, true], 'gets a folder for each trade and eight Actors that keep their item ids');
ok(made[1][0].every(a => a.folder && a.prototypeToken.actorLink), 'each in its folder, with a linked token');
done('premade-characters');
