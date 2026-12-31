/**
 * Writes module/data/premade-characters.mjs and their tokens from tools/premade-recipes.mjs.
 * Run: node tools/build-premade.mjs   (tests/premade-characters.test.mjs fails when the two no longer match)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { RECIPES } from './premade-recipes.mjs';
import { play } from './play-recipe.mjs';

const LOOK = { MechWarrior: ['#8c3b2e', 'M'], 'Aerospace pilot': ['#2c6a94', 'A'], 'Battle armor': ['#6b5a91', 'B'], Infantry: ['#55713a', 'I'] };

/** What the compendium needs of a character the wizard has finished. */
export async function record(r) {
  const { actor, player } = await play(r);
  await player.click('finish');
  if (!player.app.closed) throw new Error(`${r.key}: the wizard refused to finish`);
  const { creation } = actor.flags['mech-foundry'], of = (type) => actor.items.filter(i => i.type === type);
  const inborn = (i) => i.flags['mech-foundry'].phenotype;
  // The same names every time: the languages' ids are random.
  const names = Object.fromEntries(Object.keys(actor.system.languages).map((id, n) => [id, `premadeLanguage${n}`]));
  const spent = r.gear.bought.reduce((t, g) => t + costOf(g), 0);
  return {
    key: r.key, name: r.name, role: r.role, blurb: r.blurb, img: `systems/mech-foundry/assets/characters/${r.key}.svg`,
    system: {
      attributes: actor.system.attributes, xp: actor.system.xp, cbills: actor.system.cbills - spent, affiliation: actor.system.affiliation, phenotype: actor.system.phenotype,
      rank: r.rank, languages: Object.fromEntries(Object.entries(actor.system.languages).map(([id, l]) => [names[id], l])),
      personalData: { player: '', extra: '', size: 'medium', ...r.look }
    },
    skills: Object.fromEntries(of('skill').map(i => [i.name, i.system.xp])),
    traits: Object.fromEntries(of('trait').filter(i => !inborn(i)).map(i => [i.name, i.system.xp])),
    phenotypeLabel: r.phenotype ? r.phenotype[0].toUpperCase() + r.phenotype.slice(1) : '', phenotypeTraits: Object.fromEntries(of('trait').filter(inborn).map(i => [i.name, i.system.cost])),
    gear: r.gear, creation: steady({ ...creation, languageIds: creation.languageIds.map(id => names[id]) })
  };
}

/** The wizard gives the rows of a build random ids: number them instead, so a build comes out the same every time. */
function steady(creation) {
  let json = JSON.stringify(creation);
  const ids = [...new Set([...json.matchAll(/"i?id":"([^"]+)"/g)].map(m => m[1]).filter(id => !id.startsWith('mod-')))];
  ids.forEach((id, n) => { json = json.replace(new RegExp(`\\b${id}\\b`, 'g'), `row${String(n).padStart(3, '0')}`); });
  return JSON.parse(json);
}

let catalog = null;
const costOf = ([name, count = 1, { load } = {}]) => catalog(name).system.cost * count + (load ? catalog(load).system.cost : 0);
/** `item(name)`: how to look up the equipment catalogue. */
export const useCatalog = (item) => { catalog = item; };

const token = ({ role, name }) => {
  const [color, letter] = LOOK[role], initials = name.split(' ').map(w => w[0]).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><circle cx="100" cy="100" r="94" fill="${color}" stroke="#1b1f24" stroke-width="8"/><circle cx="100" cy="100" r="84" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>`
    + `<text x="100" y="126" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="76" fill="#fff">${initials}</text><circle cx="160" cy="160" r="26" fill="#1b1f24" stroke="#fff" stroke-width="4"/><text x="160" y="171" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="30" fill="#fff">${letter}</text></svg>\n`;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = new URL('../', import.meta.url), file = new URL('module/data/premade-characters.mjs', root);
  const lists = await Promise.all(['weapons', 'armor', 'ammo', 'electronics', 'field-gear', 'medical'].map(f => import(new URL(`module/data/${f}.mjs`, root))));
  const entries = lists.flatMap(m => Object.values(m).filter(v => Array.isArray(v) && v[0]?.item).flat());
  useCatalog(name => { const e = entries.find(x => x.item.name === name); if (!e) throw new Error(`No ${name} in the catalogue`); return e.item; });
  mkdirSync(new URL('assets/characters/', root), { recursive: true });
  const out = [];
  for (const r of RECIPES) {
    out.push(await record(r));
    writeFileSync(new URL(`assets/characters/${r.key}.svg`, root), token(r));
    console.log(`${r.role}: ${r.name}`);
  }
  writeFileSync(file, `/** Ready-made characters, played through the character wizard. Written by tools/build-premade.mjs: change tools/premade-recipes.mjs instead. */\nexport const PREMADE_CHARACTERS = [\n${out.map(c => `  ${JSON.stringify(c)}`).join(',\n')}\n];\n`);
}
