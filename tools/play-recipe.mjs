/** Plays one recipe through the wizard, filling every open choice from what the recipe aims for. */
import { env, idOf, Player, settings, TestActor } from '../tests/support/wizard.mjs';
import { CharacterBuilder } from '../module/helpers/character-builder.mjs';
import * as XP from '../module/helpers/xp-math.mjs';

/** The totals so far: the wizard derives them for every step it shows. */
let now = null;
const derive = CharacterBuilder.derive;
CharacterBuilder.derive = (...a) => (now = derive.apply(CharacterBuilder, a));

export async function play(r, { log = () => {} } = {}) {
  settings.creationStrictness = 'strict';
  const actor = new TestActor({ name: r.name });
  const p = await new Player(actor).open();
  const must = (x, what) => { if (!x) throw new Error(`${r.key}: ${what}`); };
  const [aff, sub, caste] = r.origin;
  must(env.pack.find(m => m.name === aff)?.system.subAffiliations.some(s => s.key === sub), `no ${sub}`);
  await p.origin(aff, sub, caste);
  await p.click('selectPhenotype', { key: r.phenotype ?? 'normal' });
  await p.stage(1, r.s1, r.v1); await p.stage(2, r.s2, r.v2);
  if (r.school) {
    const [name, basic, advanced = [], special = []] = r.school;
    await p.school(name, basic, ...advanced);
    for (const field of special) await p.click('toggleFieldSpecial', { module: idOf(name, 3), field, kind: 'special' });
  }
  for (const name of r.s4) await p.click('addStageModule', { id: idOf(name, 4) });

  /** What is still short of its target, in XP: Attributes first, then Traits, then Skills. */
  const lacks = () => {
    const out = [], add = (kind, key, xp) => { if (xp > 0) out.push({ kind, key, xp }); };
    for (const [k, v] of Object.entries(r.attrs)) add('attribute', k, (v - now.attributes[k].modifier) * 100 - now.attributes[k].xp);
    for (const [k, v] of Object.entries(r.traits)) add('trait', k, v * 100 - (now.traits.find(t => t.name === k)?.xp ?? 0));
    for (const [k, v] of Object.entries(r.skills)) add('skill', k, XP.SKILL_XP_COSTS[v] - (now.skills.find(x => x.key === k)?.xp ?? 0));
    return out;
  };
  const best = (list, options) => list.find(x => options.some(o => o.value === x.key));

  for (let round = 0; ; round++) {
    must(round < 120, 'could not fill the flexible step');
    const c = await p.go('flexible');
    if (c.canAdvance) break;
    const o = {}, want = lacks();
    for (const s of c.subskills) o[`subskill::${s.sourceKey}`] = s.value || pickSub(r, s);
    const open = c.pools.flatMap(q => q.slots.filter(s => !s.key).map(s => [q, s]))[0];
    if (open) {
      const [q, s] = open;
      const kind = s.isAny ? want[0]?.kind ?? 'attribute' : null;
      if (s.isAny && s.kind !== kind) {
        for (const x of q.slots) { o[`flex::${q.sourceKey}::${x.idx}::kind`] = x === s ? kind : x.kind; o[`flex::${q.sourceKey}::${x.idx}::key`] = x === s ? '' : x.key; }
        await p.type(o); continue;
      }
      const named = s.options.filter(x => !/any/i.test(x.value));
      const prefer = [...Object.keys(r.prefer ?? {}), ...Object.keys(r.traits), ...Object.keys(r.skills)].find(k => named.some(x => x.value === k));
      const pick = best(want.sort((a, b) => (b.kind === 'attribute') - (a.kind === 'attribute')), s.options)?.key ?? prefer ?? (named[0] ?? s.options[0]).value;
      log(`  ${q.moduleName}: ${q.note} -> ${pick}`);
      for (const x of q.slots) { o[`flex::${q.sourceKey}::${x.idx}::key`] = x === s ? pick : x.key; if (s.isAny) o[`flex::${q.sourceKey}::${x.idx}::kind`] = x.kind; }
      await p.type(o); continue;
    }
    const q = c.lumpPools.find(x => x.remaining);
    if (q) {
      const last = q.rows.at(-1);
      const w = want.find(x => (last.isAny || last.kind === x.kind) && !q.rows.some(y => y.key === x.key)) ?? { kind: 'skill', key: 'Perception', xp: q.remaining };
      const amount = Math.min(w.xp, q.remaining);
      for (const x of q.rows) if (x !== last) { o[`lump::${q.sourceKey}::${x.idx}::key`] = x.key; o[`lump::${q.sourceKey}::${x.idx}::amount`] = x.amount; if (x.isAny) o[`lump::${q.sourceKey}::${x.idx}::kind`] = x.kind; }
      const at = `lump::${q.sourceKey}::${last.idx}`;
      Object.assign(o, { [`${at}::key`]: w.key, [`${at}::amount`]: amount }); if (last.isAny) o[`${at}::kind`] = w.kind;
      log(`  ${q.moduleName}: ${q.note} -> ${w.key} +${amount}`);
    }
    await p.type(o);
  }

  // Finalize: reclaim what no level uses, then spend the rest on what is still short.
  let c = await p.go('spend');
  for (const kind of ['attributes', 'traits', 'skills']) await p.click('toggleOptimize', { cat: kind });
  if (r.buy) await p.type(Object.fromEntries(r.buy.flatMap(([name, tp], n) => [[`buytrait::${n}::name`, name], [`buytrait::${n}::tp`, tp]])));
  await p.ctx();
  const rows = { skill: [], trait: [] };
  const left = async () => (await p.ctx()).spend.remaining;
  const spend = async (kind, key, xp) => {
    if (await left() < xp) return false;
    if (kind === 'attribute') { await p.click('spendAttr', { key, dir: 'inc' }); return true; }
    const row = rows[kind].find(x => x.key === key);
    if (row) row.xp += xp; else rows[kind].push({ key, xp });
    await p.type(Object.fromEntries(rows[kind].flatMap((x, n) => [[`spend${kind}::${n}::key`, x.key], [`spend${kind}::${n}::xp`, x.xp]])));
    return true;
  };
  // Fast Learner cancels the Slow Learner of a Trueborn upbringing (A Time of War p. 96).
  if (now.traits.some(t => t.name === 'Slow Learner')) must(await spend('trait', 'Fast Learner', 300), 'cannot pay off Slow Learner');
  // No Attribute may be 0 (p. 95); then the trade's two Skills, the Traits it can't do without, the other Attributes and Traits, and the Skills.
  for (const k of Object.keys(r.attrs)) while (now.attributes[k].value < 1) must(await spend('attribute', k, 100), `${k} stays at 0`);
  const trade = Object.keys(r.skills).slice(0, 2);
  const skillUp = async (key) => {
    for (let level = r.skills[key]; level >= 0; level--) {
      const xp = XP.SKILL_XP_COSTS[level] - (now.skills.find(x => x.key === key)?.xp ?? 0);
      if (xp <= 0 || await spend('skill', key, xp)) return;
    }
  };
  for (const key of trade) await skillUp(key);
  for (const [k, tp] of Object.entries(r.first ?? {})) {
    const xp = tp * 100 - (now.traits.find(t => t.name === k)?.xp ?? 0);
    if (xp > 0) must(await spend('trait', k, xp), `cannot pay for ${k} ${tp}`);
  }
  for (const w of lacks().filter(x => x.kind === 'attribute')) for (let n = Math.ceil(w.xp / 100); n > 0 && await spend('attribute', w.key, 100); n--);
  for (const w of lacks().filter(x => x.kind === 'trait')) await spend('trait', w.key, w.xp); // (all or nothing: most Traits have one level)
  for (const key of Object.keys(r.skills)) await skillUp(key);
  c = await p.review();
  return { actor, player: p, context: c, short: lacks() };
}

function pickSub(r, s) {
  const list = [].concat(r.sub?.[s.name] ?? []);
  const known = list.find(x => !s.hasOptions || s.options.includes(x));
  if (known) return known;
  const skill = Object.keys(r.skills).find(k => k.startsWith(`${s.name}/`))?.split('/')[1];
  return skill && (!s.hasOptions || s.options.includes(skill)) ? skill : s.hasOptions ? s.options[0] : 'Reading';
}
