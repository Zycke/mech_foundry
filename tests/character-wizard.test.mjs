/** The character-creation wizard driven step by step, and what Finish writes. Run: node tests/character-wizard.test.mjs */
import { MockDocument, checks, warnings } from './support/foundry-mock.mjs';

/* ---- Foundry pieces only the wizard needs ------------------------------- */
let answer = true;                       // what every confirmation dialog returns
const asked = [];
/** v14's operator that stops an update from merging into the stored object. */
class ForcedReplacement { constructor(v) { this.v = v; } static create(v) { return new this(v); } }
foundry.data = { operators: { ForcedReplacement } };
foundry.applications.instances = new Map();
foundry.applications.api.DialogV2.confirm = async (o) => { asked.push(o.content); return answer; };
foundry.applications.api.HandlebarsApplicationMixin = (B) => class extends B {};
foundry.applications.api.ApplicationV2 = class {
  constructor(options) { this.options = this._initializeApplicationOptions({ ...this.constructor.DEFAULT_OPTIONS, ...options }); }
  _initializeApplicationOptions(o) { return o; }
  get id() { return this.options.id.replace('{id}', this.options.uniqueId); }
  get rendered() { return !!this.shown; }
  bringToFront() { this.front = true; }
  async render() { this.shown = true; foundry.applications.instances.set(this.id, this); return this; }
  async close() { this.closed = true; this.shown = false; foundry.applications.instances.delete(this.id); return this; }
};
const values = (o) => JSON.parse(JSON.stringify(o, (k, v) => v instanceof ForcedReplacement ? v.v : v));
class TestActor extends MockDocument {
  constructor(d = {}) { super({ type: 'character', name: 'New Actor', system: { languages: {}, personalData: {}, attributes: {}, xp: {}, cbills: 0 }, sheet: { render() {} }, ...d }); }
  getFlag(s, k) { return this.flags[s]?.[k]; }
  async setFlag(s, k, v) { return this.update({ [`flags.${s}.${k}`]: v }); }
  async update(data) {
    // Whatever is force-replaced goes first, so the merge below starts from nothing.
    if (data.system?.languages instanceof ForcedReplacement) this.system.languages = {};
    if (data['flags.mech-foundry.creation'] instanceof ForcedReplacement) delete this.flags['mech-foundry']?.creation;
    this.flags['mech-foundry'] ??= {};
    return super.update(values(data));
  }
  add(...items) {
    for (const d of items) this.items.push({ ...values(d), id: foundry.utils.randomID(), getFlag(s, k) { return this.flags?.[s]?.[k]; } });
  }
  async createEmbeddedDocuments(_t, list) { (this.log ??= []).push('create'); this.add(...list); }
  async deleteEmbeddedDocuments(_t, ids) { (this.log ??= []).push('delete'); this.items = this.items.filter(i => !ids.includes(i.id)); }
}
globalThis.Actor = TestActor;
TestActor.create = async (d) => new TestActor(d);

const { LIFE_MODULE_SEED } = await import('../module/data/life-modules.mjs');
const lists = await import('../module/data/atow-lists.mjs');
const settings = { creationStartingXP: 5000, creationStrictness: 'permissive' };
game.settings.get = (_scope, key) => settings[key];
/** The Life Modules compendium; `prefix` makes a reseeded one with other ids. */
const seedPack = (prefix) => LIFE_MODULE_SEED.map((m, i) => ({ id: `${prefix}${String(i).padStart(12, '0')}`, uuid: 'x', name: m.name, type: m.type, img: m.img, system: JSON.parse(JSON.stringify(m.system)) }));
let pack = seedPack('mod-');
game.packs = { get: () => ({ getDocuments: async () => pack }) };
const zero = { str: 0, bod: 0, dex: 0, rfl: 0, int: 0, wil: 0, cha: 0, edg: 0 };
game.mechfoundry = { config: { skillsList: lists.ATOW_SKILLS, traitsList: lists.ATOW_TRAITS, traitDescriptions: lists.ATOW_TRAIT_DESCRIPTIONS, phenotypes: {
  normal: { label: 'Normal Human', modifiers: zero, maxValues: { str: 8, bod: 8, dex: 8, rfl: 8, int: 8, wil: 8, cha: 9, edg: 9 }, bonusTraits: [] },
  elemental: { label: 'Elemental', clanOnly: true, modifiers: { ...zero, str: 2, bod: 1, dex: -1, int: 1 }, maxValues: { str: 9, bod: 9, dex: 7, rfl: 8, int: 9, wil: 8, cha: 9, edg: 8 }, bonusTraits: ['Toughness', 'Field Aptitude: Elemental'] },
  mechwarrior: { label: 'MechWarrior', clanOnly: true, modifiers: { ...zero, dex: 1, rfl: 1 }, maxValues: { str: 8, bod: 8, dex: 9, rfl: 9, int: 8, wil: 8, cha: 9, edg: 8 }, bonusTraits: ['Field Aptitude: Clan MechWarrior'] }
} } };

const { CharacterWizard } = await import('../module/apps/character-wizard.mjs');
const { grantCharacter } = await import('../module/helpers/character-grant.mjs');
const { CharacterBuilder: CB } = await import('../module/helpers/character-builder.mjs');
const { ok, eq, done } = checks();
const { actions, form } = CharacterWizard.DEFAULT_OPTIONS;
const idOf = (name, stage) => {
  const d = pack.find(m => m.name === name && (stage == null || m.system.stage === stage));
  if (!d) throw new Error(`No module ${name}`);
  return d.id;
};

/** One open wizard, operated the way the template's buttons and inputs do. */
class Player {
  constructor(actor) { this.actor = actor; this.app = new CharacterWizard({ actor }); }
  async open() { await this.app.render(true); await this.ctx(); return this; }
  ctx() { return this.app._prepareContext({}); }
  click(name, dataset = {}) { const h = actions[name]; return (h.handler ?? h).call(this.app, { type: 'click', preventDefault() {} }, { dataset }); }
  type(object) { return form.handler.call(this.app, {}, {}, { object }); }
  async go(step) {
    for (let i = 0; i < 10; i++) await this.click('back');
    for (let i = 0; i < 10; i++) {
      const c = await this.ctx();
      if (c.stepId === step) return c;
      await this.click('next');
    }
    const c = await this.ctx();
    if (c.stepId !== step) throw new Error(`stuck on ${c.stepId}: ${c.advanceHint}`);
    return c;
  }
  async origin(name, sub, caste) {
    await this.click('selectAffiliation', { id: idOf(name, 0) });
    if (sub) await this.click('selectSubAffiliation', { key: sub });
    if (caste) await this.click('selectVariant', { module: idOf(name, 0), key: caste });
  }
  async stage(n, name, variant) {
    await this.click('selectStageModule', { stage: n, id: idOf(name, n) });
    if (variant) await this.click('selectVariant', { module: idOf(name, n), key: variant });
  }
  async school(name, basic, ...advanced) {
    const module = idOf(name, 3);
    await this.click('toggleStageModule', { stage: 3, id: module });
    if (basic) await this.click('selectFieldBasic', { module, field: basic });
    for (const field of advanced) await this.click('toggleFieldAdvanced', { module, field, kind: 'advanced' });
  }
  /** Fill every open choice with the first thing on offer (`prefer`: by Skill name). */
  async fill(prefer = {}) {
    for (let round = 0; round < 60; round++) {
      const c = await this.go('flexible');
      if (c.canAdvance) return c;
      const o = {};
      for (const s of c.subskills) o[`subskill::${s.sourceKey}`] = s.value || prefer[s.name] || (s.hasOptions ? s.options[0] : 'Something');
      // One new slot at a time: the options depend on what the others took.
      const open = c.pools.flatMap(p => p.slots.filter(s => !s.key).map(s => [p, s]))[0];
      if (open) {
        const [p, s] = open;
        for (const x of p.slots) o[`flex::${p.sourceKey}::${x.idx}::key`] = x === s ? s.options.find(q => !/any/i.test(q.value)).value : x.key;
        if (s.isAny) for (const x of p.slots) o[`flex::${p.sourceKey}::${x.idx}::kind`] = x.kind;
      }
      for (const p of c.lumpPools) if (p.remaining) {
        Object.assign(o, { [`lump::${p.sourceKey}::0::key`]: p.rows[0].options.find(q => !/any/i.test(q.value)).value, [`lump::${p.sourceKey}::0::amount`]: p.amount });
        if (p.rows[0].isAny) o[`lump::${p.sourceKey}::0::kind`] = p.rows[0].kind;
      }
      await this.type(o);
    }
    throw new Error('could not fill the flexible step');
  }
  /** The issues Review lists, by code. */
  async issues() { return (await this.go('review')).issues.map(i => i.code); }
  async review() { return this.go('review'); }
}
const start = async (affiliation, sub, { caste, s1 = 'Blue Collar', s2 = 'High School', v1, v2, phenotype = 'normal', actor } = {}) => {
  const p = await new Player(actor).open();
  await p.origin(affiliation, sub, caste);
  if (phenotype) await p.click('selectPhenotype', { key: phenotype });
  await p.stage(1, s1, v1);
  await p.stage(2, s2, v2);
  return p;
};
const KURITA = 'Draconis Combine (House Kurita)', kuritaSub = pack.find(m => m.name === KURITA).system.subAffiliations[0].key;
const DAVION = 'Federated Suns (House Davion)', davionSub = pack.find(m => m.name === DAVION)?.system.subAffiliations?.[0]?.key;
const skill = (c, key) => c.preview.skillRows.find(s => s.key === key)?.xp;
const test = async (title, fn) => {
  console.log(title);
  try { await fn(); } catch (e) { ok(false, 'runs to the end', e.stack.split('\n').slice(0, 3).join(' ')); }
};

await test('"/Affiliation" subskills', async () => {
  const p = await start(KURITA, kuritaSub);
  await p.school('Military Academy', 'Basic Training');
  await p.fill();
  const c = await p.review();
  ok(!c.preview.skillRows.some(s => /\/(Kurita|Affiliation)$/.test(s.key)), 'no Skill is called after the machine key', c.preview.skillRows.map(s => s.key).join(', '));
  ok(skill(c, 'Language/Japanese') > 0 && skill(c, 'Protocol/Combine') > 0, 'the XP lands on Japanese and Protocol/Combine');
});

await test('Sibko Fields open what needs them', async () => {
  const p = await start('Homeworld Clan', 'blood-spirit', { caste: 'mechwarrior', s1: 'Trueborn Crèche', s2: 'Trueborn Sibko', v2: 'mechwarrior', phenotype: 'mechwarrior' });
  let c = await p.go('flexible').catch(() => null);
  await p.fill();
  c = await p.go('stage4');
  const tour = c.modules.find(m => m.name === 'Tour of Duty');
  ok(!tour.locked, 'a warrior trained in a Sibko may take a Tour of Duty', tour.lockReason);
  eq(tour.cost, 1000, 'its card shows the Clan price');
  ok(/at least one Military Field/.test(tour.reqNote || ''), 'and what it requires');
  await p.click('addStageModule', { id: tour.id });
  c = await p.go('flexible');
  const pool = c.pools.find(x => x.slots[0].options.some(o => o.value === "Gunnery/'Mech"));
  ok(!!pool && pool.slots[0].options.every(o => !/Affiliation|Any/.test(o.value)), 'its Field Skill pool offers the Sibko Skills by their real names');
  await p.fill();
  ok(!(await p.issues()).includes('prereq-phenotype'), 'the MechWarrior phenotype is accepted');
});

await test('ComStar', async () => {
  const p = await new Player().open();
  await p.origin('ComStar / Word of Blake', 'comstar');
  await p.click('selectBirthAffiliation', { id: idOf('Lyran Alliance (House Steiner)', 0) });
  await p.click('selectBirthSubAffiliation', { key: pack.find(m => /Steiner/.test(m.name)).system.subAffiliations[0].key });
  await p.click('selectPhenotype', { key: 'normal' });
  await p.stage(1, 'White Collar'); await p.stage(2, 'High School');
  let c = await p.go('stage4');
  ok(c.modules.find(m => m.name === 'ComStar / Word of Blake Service').legal, 'ComStar Service is open to a ComStar character');
  await p.click('addStageModule', { id: idOf('ComStar / Word of Blake Service') });
  await p.fill();
  c = await p.review();
  ok(!c.issues.some(i => i.code === 'affiliation-illegal'), 'and raises no error');
});

await test('What the rules rule out', async () => {
  const p = await start('Homeworld Clan', 'blood-spirit', { caste: 'mechwarrior', s1: 'Nobility', phenotype: '' });
  await p.fill();
  let codes = await p.issues();
  eq(codes.filter(c => c === 'category-forbidden').length, 2, 'Nobility and High School are reported for a Clan character');
  ok(codes.includes('phenotype-missing'), 'so is a missing phenotype');
  ok((await p.go('stage1')).modules.find(m => m.name === 'Nobility').legal === false, 'the card says so too');

  const q = await start(DAVION, davionSub, { phenotype: 'elemental' });
  await q.school('Military Academy', 'Basic Training', 'MechWarrior');
  await q.fill();
  let c = await q.review();
  ok(c.issues.some(i => i.code === 'phenotype-clan-only' && i.severity === 'warning'), 'an Elemental from the Federated Suns is a warning');
  ok(c.issues.some(i => i.code === 'prereq-field' && /MechWarrior: requires/.test(i.message)), 'a Field whose attribute minimums are not met is listed');
  settings.creationStrictness = 'strict';
  c = await q.review();
  ok(c.issues.some(i => i.code === 'phenotype-clan-only' && i.severity === 'error'), 'in strict mode it is an error');
  const before = asked.length;
  await q.click('finish');
  eq([asked.length, !!q.app.closed], [before, false], 'and Finish refuses');
  settings.creationStrictness = 'permissive';
});

await test('Counting modules', async () => {
  const p = await start(DAVION, davionSub);
  await p.school('Military Academy', 'Basic Training', 'Infantry', 'Scout');
  await p.fill();
  const c = await p.review();
  ok(!c.issues.some(i => i.code === 'too-many-stage3'), 'one school with three Fields is one Stage 3 module');
  eq(c.moduleCount, 4, 'and the build has four modules');
});

await test('Picks that need a name', async () => {
  const p = await start(DAVION, davionSub, { s1: 'Back Woods' });
  let c = await p.go('flexible');
  let pool = c.pools.find(x => x.slots.some(s => s.isAny || s.options.some(o => /^Survival/.test(o.value))));
  if (!pool) { c.pools.forEach(x => console.log(x.note)); throw new Error('no pool'); }
  const set = (slot, key, kind = 'skill') => {
    const o = {};
    for (const s of pool.slots) { o[`flex::${pool.sourceKey}::${s.idx}::key`] = s.idx === slot ? key : s.key; if (s.isAny) o[`flex::${pool.sourceKey}::${s.idx}::kind`] = s.idx === slot ? kind : s.kind; }
    return p.type(o);
  };
  const values = pool.slots[0].options.map(o => o.value);
  if (pool.slots[0].isAny) { await set(0, ''); c = await p.ctx(); pool = c.pools.find(x => x.sourceKey === pool.sourceKey); }
  const pick = 'Survival/Any';
  ok(pool.slots[0].options.some(o => o.value === pick), 'Survival is offered by subskill, or as another one to name', values.slice(0, 8).join(', '));
  ok(!pool.slots[0].options.some(o => o.value === 'Survival'), 'but not bare');
  await set(0, pick);
  c = await p.ctx();
  const row = c.subskills.find(s => s.name === 'Survival' && s.sourceKey.includes('~'));
  ok(!!row, 'picking the open one asks which');
  await p.type({ [`subskill::${row.sourceKey}`]: '__other__' });
  await p.type({ [`subskill::${row.sourceKey}`]: '__other__', [`subskillother::${row.sourceKey}`]: 'Tundra' });
  await p.fill();
  c = await p.review();
  ok(skill(c, 'Survival/Tundra') > 0 && !c.preview.skillRows.some(s => s.key === 'Survival/Any'), 'and the XP goes to the named Skill');
});

await test('The same pick twice', async () => {
  const p = await start(DAVION, davionSub);
  await p.school('Military Academy', 'Basic Training');
  await p.click('addStageModule', { id: idOf('Tour of Duty') });
  await p.fill();
  const c = await p.go('flexible');
  const pool = c.pools.find(x => /Field/.test(x.note) && x.count > 1);
  const o = {};
  pool.slots.forEach((s, i) => { o[`flex::${pool.sourceKey}::${i}::key`] = 'Small Arms'; });
  await p.type(o);
  const now = (await p.ctx()).pools.find(x => x.sourceKey === pool.sourceKey);
  eq(now.slots.filter(s => s.key === 'Small Arms').length, 1, 'Small Arms counts for one of the slots only');
  ok(!now.slots[1].options.some(x => x.value === 'Small Arms'), 'and is not offered in the others');
});

await test('An open primary language', async () => {
  const p = await new Player().open();
  await p.origin('Independent', 'pirate');
  await p.click('selectPhenotype', { key: 'normal' });
  await p.stage(1, 'Blue Collar'); await p.stage(2, 'High School');
  await p.fill({ Language: 'Urdu' });
  const c = await p.review();
  ok(skill(c, 'Language/Urdu') >= 20 && !c.preview.skillRows.some(s => /Language\/(Any|Independent)/.test(s.key)), 'is the player\'s choice', c.preview.skillRows.map(s => s.key).filter(k => /Lang/.test(k)).join(', '));
});

await test('Finalize', async () => {
  const p = await start(DAVION, davionSub);
  await p.fill();
  let c = await p.go('spend');
  const before = c.remaining;
  await p.type({ 'spendtrait::0::key': 'Toughness', 'spendtrait::0::xp': '500' });
  c = await p.review();
  const tough = c.preview.traitRows.find(t => t.name === 'Toughness');
  ok(tough.xp <= 300 && before - c.remaining <= 300, 'a Trait takes no more XP than its maximum');
  c = await p.go('spend');
  ok(c.spend.limited?.[0]?.key === 'Toughness', 'and the row says so');
  await p.type({ 'spendskill::0::key': 'Art/Any', 'spendskill::0::xp': '30' });
  c = await p.ctx();
  eq(c.subskills?.map(s => s.name), ['Art'], 'an "other" Skill bought here asks for its name here');
  ok(!c.canAdvance, 'before going on');
  await p.type({ [`subskill::${c.subskills?.[0]?.sourceKey}`]: 'Music' });
  eq(skill(await p.review(), 'Art/Music'), 30, 'and then has the XP');

  await p.go('spend');
  await p.type({ 'buytrait::0::name': 'Poor Vision', 'buytrait::0::tp': '', 'buytrait::1::name': 'Enemy', 'buytrait::1::tp': '-3', 'buytrait::2::name': 'Unlucky', 'buytrait::2::tp': '-4' });
  c = await p.ctx();
  eq(c.spend.boughtRows.map(r => r.xp), [0, 300, 0, 0], 'bought Traits show their own amounts after an incomplete row');
  ok(/10% cap/.test(c.spend.boughtRows[2].note || ''), 'and why one was not applied');
});

await test('Lump sums', async () => {
  const p = await start(DAVION, davionSub);
  await p.click('addStageModule', { id: idOf('Civilian Job') });
  let c = await p.go('flexible');
  let pool = c.lumpPools[0];
  if (!pool) throw new Error('no lump pool');
  const key = pool.rows[0].options[3].value;
  await p.type({ [`lump::${pool.sourceKey}::0::key`]: key, [`lump::${pool.sourceKey}::0::amount`]: pool.amount + 1, ...(pool.rows[0].isAny ? { [`lump::${pool.sourceKey}::0::kind`]: pool.rows[0].kind } : {}) });
  pool = (await p.ctx()).lumpPools[0];
  eq([pool.allocated, pool.over, pool.requested], [0, true, pool.amount + 1], 'a row past the total is flagged, not silently dropped');
});

await test('Finish writes the character', async () => {
  const actor = new TestActor();
  actor.system.languages = { mine: { name: 'Swedish', type: 'secondary' } };
  const p = await start(KURITA, kuritaSub, { actor });
  await p.type({ name: 'Aiko' });
  await p.fill();
  const c = await p.review();
  await p.click('finish');
  ok(p.app.closed, 'the wizard closes');
  eq(actor.name, 'Aiko', 'the actor is named');
  const langs = () => Object.values(actor.system.languages).map(l => `${l.name}:${l.type}`).sort();
  ok(langs().includes('Swedish:secondary') && langs().includes('Japanese:primary') && langs().includes('English:secondary'), 'languages: the affiliation\'s is primary, English is not, one added by hand stays', langs().join());
  eq(langs().filter(l => /primary/.test(l)).length, 1, 'only one is primary');
  const xp0 = { ...actor.system.xp }, cash0 = actor.system.cbills, items0 = actor.items.length, langs0 = langs();
  eq(xp0.value, c.remaining, 'the XP left over is on the sheet');

  // In play: +100 XP earned, 50 of it spent; half the cash spent; a Skill added by hand with the 50.
  actor.system.xp = { value: xp0.value + 50, spent: xp0.spent + 50 };
  actor.system.cbills = cash0 - 400;
  actor.add({ name: 'Cooking', type: 'skill', system: { xp: 50 }, flags: {} });

  const again = await new Player(actor).open();
  const d = await again.ctx();
  eq(d.choices.affiliationId, idOf(KURITA, 0), 'a rebuild opens with the saved choices');
  ok(d.steps.find(s => s.id === 'review').reachable, 'and every step can be opened at once');
  actor.log = [];
  await again.go('review');
  await again.click('finish');
  eq(langs(), langs0, 'rebuilding does not duplicate languages');
  eq(actor.items.length, items0 + 1, 'nor items, and keeps the one added by hand');
  eq(actor.log, ['create', 'delete'], 'the old items go only after the new ones exist');
  eq(actor.system.cbills, cash0 - 400, 'C-bills are not refilled');
  eq(actor.system.xp, { value: xp0.value + 50, spent: xp0.spent + 50 }, 'XP earned in play stays, and XP spent on the kept Skill stays spent');

  // The compendium was reseeded: other ids, same modules.
  pack = seedPack('new-');
  const third = await new Player(actor).open();
  eq((await third.ctx()).choices.modules[1], idOf('Blue Collar', 1), 'saved choices survive a reseeded compendium');
  ok((await third.go('review')).errorCount === 0, 'with every flexible choice intact');
  pack = pack.filter(m => m.name !== 'Blue Collar');
  warnings.length = 0;
  const fourth = await new Player(actor).open();
  eq((await fourth.ctx()).choices.modules[1], '', 'a module that is gone is left open');
  ok(warnings.some(w => /no longer in the Life Modules/.test(w)), 'with a warning');
  pack = seedPack('mod-');
});

await test('A rebuild after fewer purchases', async () => {
  const actor = new TestActor();
  const p = await start(DAVION, davionSub, { actor });
  await p.fill();
  await p.go('spend');
  await p.click('spendAttr', { key: 'str', dir: 'inc' });
  await p.go('review'); await p.click('finish');
  const q = await start(DAVION, davionSub, { actor: Object.assign(actor, { name: 'New Actor' }) });
  await q.click('startOver');
  await q.origin(DAVION, davionSub);
  await q.click('selectPhenotype', { key: 'normal' });
  await q.stage(1, 'Blue Collar'); await q.stage(2, 'High School');
  await q.fill(); await q.go('review'); await q.click('finish');
  eq(actor.getFlag('mech-foundry', 'creation').choices.freeSpend.attributes, {}, 'the saved choices are the last ones, not merged with the first');
});

await test('Writing a second build', async () => {
  const state = CB.createState(), actor = new TestActor(), phenotype = game.mechfoundry.config.phenotypes.normal;
  state.affiliation = KURITA;
  state.affiliationLanguages = { primary: 'Japanese', secondary: [] };
  Object.assign(state.skills, { 'Language/Japanese': 40, 'Language/English': 20, 'Language/Russian': 10 });
  const build = (choices) => grantCharacter(actor, { state, derived: CB.derive(state, phenotype), choices, phenotypeKey: 'normal', phenotype });
  await build({ flexible: { a: 1 } });
  actor.system.cbills = 40;
  await build({ flexible: { b: 1 } });
  eq(Object.values(actor.system.languages).map(l => `${l.name}:${l.type}`).sort(), ['English:secondary', 'Japanese:primary'], 'lists each trained language once');
  eq(actor.system.cbills, 40, 'does not refill the C-bills');
  eq(actor.getFlag('mech-foundry', 'creation').choices, { flexible: { b: 1 } }, 'and forgets the choices of the first');
});

await test('Phenotype Traits', async () => {
  const actor = new TestActor();
  const p = await start('Homeworld Clan', 'blood-spirit', { caste: 'elemental', s1: 'Trueborn Crèche', s2: 'Trueborn Sibko', v2: 'elemental', phenotype: 'elemental', actor });
  await p.fill();
  ok(/Toughness/.test((await p.review()).preview.phenotypeTraits || ''), 'Review lists them');
  await p.click('finish');
  const t = actor.items.filter(i => /^(Toughness|Field Aptitude)/.test(i.name));
  eq(t.map(i => i.name).sort(), ['Field Aptitude: Elemental', 'Toughness'], 'an Elemental gets them, once each');
  ok(t.find(i => i.name === 'Toughness').system.cost === 3, 'at their level');
});

await test('Attribute XP above the maximum', async () => {
  const state = CB.createState(), actor = new TestActor();
  state.attributes.str = 1050;
  const phenotype = game.mechfoundry.config.phenotypes.normal;
  await grantCharacter(actor, { state, derived: CB.derive(state, phenotype), choices: {}, phenotypeKey: 'normal', phenotype });
  eq([actor.system.attributes.str.value, actor.system.attributes.str.xp], [8, 800], 'the actor gets the maximum, with the XP it costs');
});

await test('Paired Traits and limits', async () => {
  const p = await start('Invading Clan', 'wolf', { caste: 'scientist', s2: 'Clan Apprenticeship', v2: 'scientist' });
  await p.click('addStageModule', { id: idOf('Scientist Caste Service') });
  let c = await p.go('flexible');
  const pool = c.pools.find(x => /one pair/.test(x.note));
  ok(pool.slots[0].options.some(o => o.label === 'Fast Learner (with Combat Paralysis -75)'), 'a paired Trait names its partner');
  await p.type({ [`flex::${pool.sourceKey}::0::key`]: 'Fast Learner' });
  await p.fill();
  c = await p.review();
  const trait = (n) => c.preview.traitRows.find(t => t.name === n)?.xp ?? 0;
  eq(trait('Combat Paralysis'), -75, 'which comes with it');

  const q = await start(DAVION, davionSub);
  await q.click('addStageModule', { id: idOf('Agitator') });
  c = await q.go('flexible');
  const lump = c.lumpPools.find(x => /one Attribute/.test(x.note)), k = `lump::${lump.sourceKey}`;
  await q.type({ [`${k}::0::kind`]: 'attribute', [`${k}::0::key`]: 'str', [`${k}::0::amount`]: 50, [`${k}::1::kind`]: 'attribute', [`${k}::1::key`]: 'str', [`${k}::1::amount`]: 50, [`${k}::2::kind`]: 'attribute', [`${k}::2::key`]: 'bod', [`${k}::2::amount`]: 25 });
  const now = (await q.ctx()).lumpPools.find(x => x.sourceKey === lump.sourceKey);
  eq([now.allocated, now.blocked], [75, 'STR +50'], "Agitator: at most 50 of it to any one Attribute");
});

await test("The affiliations' restrictions", async () => {
  const said = async (p, re) => (await p.review()).issues.some(i => re.test(i.message));
  const LIAO = 'Capellan Confederation (House Liao)';
  const p = await start(LIAO, 'victoria-commonality', { s2: 'Military School' });
  await p.fill();
  ok(await said(p, /Military School: not open to your affiliation without the Citizenship Trait/), 'a Capellan needs Citizenship for Military School');
  await p.go('spend');
  await p.type({ 'spendtrait::0::key': 'Citizenship', 'spendtrait::0::xp': '200' });
  ok(!await said(p, /Military School: not open/), 'and may go with it');

  const work = await new Player().open();
  await work.origin(LIAO, 'victoria-commonality');
  await work.click('selectPhenotype', { key: 'normal' });
  await work.stage(1, 'Farm');
  ok((await work.go('stage2')).modules.some(m => m.name === 'Civilian Job'), 'or go to work at once');
  await work.click('selectStageModule', { stage: 2, id: idOf('Civilian Job', 4) });
  await work.fill();
  let c = await work.review();
  eq([c.age, c.issues.some(i => i.code === 'missing-stage')], [18, false], 'which takes the place of Stage 2 and ends at age 18');
  await work.click('selectAffiliation', { id: idOf(DAVION, 0) });
  eq((await work.ctx()).choices.modules[2], '', 'but not in the Federated Suns');
  const davion = await start(DAVION, davionSub);
  ok(!(await davion.go('stage2')).modules.some(m => m.name === 'Civilian Job'), 'where it is not on offer');

  const rim = await start('Minor Periphery State', 'rim-collection', { s1: 'Nobility', s2: 'Preparatory School' });
  await rim.fill();
  eq((await rim.review()).issues.filter(i => i.code === 'affiliation-ban').map(i => i.message.split(':')[0]), ['Nobility', 'Preparatory School'], 'the Rim Collection has no nobility and no preparatory schools');

  const bear = await start('Free Rasalhague Republic', 'ghost-bear-dominion');
  c = await bear.go('stage2');
  const legal = (n) => c.modules.find(m => m.name === n).legal;
  eq([legal('High School'), legal('Freeborn Sibko'), legal('Trueborn Sibko'), legal('Farm')], [false, true, false, true], 'the Ghost Bear Dominion raises its Rasalhagians as Clan freeborns');

  const wolf = await start('Invading Clan', 'wolf', { caste: 'aerospace-naval', s1: 'Trueborn Crèche', s2: 'Farm', phenotype: 'mechwarrior' });
  await wolf.fill();
  await wolf.go('spend');
  await wolf.type({ 'spendtrait::0::key': 'Property', 'spendtrait::0::xp': '100' });
  ok(await said(wolf, /Aerospace-Naval is not trained by your Clan/) && await said(wolf, /Property Trait isn't open/), 'a Wolf is no naval pilot, and no Clansman owns Property');

  const marik = await start('Free Worlds League (House Marik)', 'oriente');
  await marik.fill();
  const rep = (x) => x.preview.traitRows.find(t => t.name === 'Reputation')?.xp ?? 0;
  const had = rep(await marik.review());
  await marik.go('spend');
  await marik.type({ 'spendtrait::0::key': 'Prosthetic', 'spendtrait::0::xp': '100' });
  c = await marik.review();
  eq([rep(c) - had, c.ruleEffects.length], [-100, 1], 'an implant costs a League citizen 100 XP of Reputation');
});

await test("The modules' written requirements", async () => {
  const messages = async (p) => (await p.review()).issues.filter(i => i.code === 'module-rule').map(i => i.message);
  const p = await start(DAVION, davionSub, { s1: 'White Collar', s2: 'Adolescent Warfare' });
  await p.click('addStageModule', { id: idOf('Explorer') });
  await p.click('addStageModule', { id: idOf('Merchant') });
  let picker = (await p.go('stage4')).variantPickers.find(v => v.moduleName === 'Merchant');
  ok(!(await p.ctx()).canAdvance && picker.required && picker.variants.length === 4, 'a Merchant must choose one of four trader types');
  ok(/Diamond Shark/.test(picker.variants.find(v => v.key === 'warrior-merchant').banned) && !picker.variants.find(v => v.key === 'merchant-master').banned, 'the Clan one is closed to a Davion');
  const paid = 5000 - (await p.ctx()).remaining;
  await p.click('selectVariant', { module: idOf('Merchant'), key: 'merchant-master' });
  eq(5000 - (await p.ctx()).remaining, paid, 'the type comes with the module price');
  await p.fill();
  ok(skill(await p.review(), 'Career/Merchant') >= 20 && skill(await p.review(), 'Interest/Antiques') === 10, 'and its Skills reach the character');
  let m = await messages(p);
  ok(m.some(x => /^Explorer: requires 150 XP in Connections/.test(x)), 'Explorer: 150 XP in Connections', m.join('|'));
  ok(m.some(x => /^White Collar: requires 3 TP in all across Wealth and Property/.test(x)), 'White Collar: 3 TP of Wealth and Property');
  await p.go('spend');
  await p.type({ 'spendtrait::0::key': 'Connections', 'spendtrait::0::xp': '200', 'spendskill::0::key': 'Negotiation', 'spendskill::0::xp': '50', 'spendskill::1::key': 'Administration', 'spendskill::1::xp': '50' });
  m = await messages(p);
  ok(!m.some(x => /^(Explorer|Merchant)/.test(x)), 'both are met once the XP is there; a Merchant may do with Skills instead of the Field', m.join('|'));

  const q = await start('Invading Clan', 'wolf', { caste: 'laborer', s1: 'Nobility', s2: 'Clan Apprenticeship', v2: 'laborer' });
  const c = await q.go('stage4');
  ok(c.modules.find(x => x.name === 'Organized Crime').locked && c.modules.find(x => x.name === 'Explorer').locked, 'Clan laborers can be neither explorers nor, before Dark Caste, criminals');
  const r = await start(DAVION, davionSub, { s1: 'Nobility', s2: 'Adolescent Warfare' });
  await r.fill();
  ok((await messages(r)).includes('Adolescent Warfare: not open after Nobility.'), 'no Adolescent Warfare after Nobility');
});

await test('Changing affiliation', async () => {
  const p = await start(DAVION, davionSub);
  await p.go('affiliation');
  const spent = 5000 - (await p.ctx()).remaining;
  await p.click('toggleChangedAffiliation');
  let c = await p.ctx();
  ok(!c.canAdvance && /born into/.test(c.advanceHint), 'asks where the character was born');
  await p.click('selectBirthAffiliation', { id: idOf('Capellan Confederation (House Liao)', 0) });
  await p.click('selectBirthSubAffiliation', { key: 'sian-commonality' });
  c = await p.ctx();
  eq(5000 - c.remaining, spent, 'two halves cost as much as one whole');
  await p.fill();
  c = await p.review();
  eq(c.preview.traitRows.find(t => t.name === 'Citizenship')?.xp, 25, 'and grant half: 25 of the 50 XP in Citizenship');
  eq(c.preview.affiliation, `${DAVION} (born: Capellan Confederation (House Liao))`, 'both are named');
  await p.school('Military Academy', 'Basic Training');
  await p.fill();
  ok(!(await p.issues()).includes('affiliation-ban'), "only the final affiliation's restrictions apply");

  // Taken by a rival Clan of the same affiliation.
  const q = await start('Invading Clan', 'wolf', { caste: 'mechwarrior', s1: 'Trueborn Crèche', s2: 'Trueborn Sibko', v2: 'mechwarrior', phenotype: 'mechwarrior' });
  const before = 5000 - (await q.ctx()).remaining;
  await q.click('toggleChangedAffiliation');
  await q.click('selectBirthAffiliation', { id: idOf('Invading Clan', 0) });
  await q.click('selectBirthSubAffiliation', { key: 'jade-falcon' });
  c = await q.go('affiliation');
  eq([c.hasBirthVariantPickers, c.canAdvance, before - (5000 - c.remaining)], [false, true, 1], 'a rival Clan: one caste, the same cost (75 halves to 37 twice)');
  await q.fill();
  c = await q.review();
  eq([skill(c, 'Protocol/Wolf'), skill(c, 'Protocol/Jade Falcon')], [5, 7], 'Protocol of both, halved and rounded down');
  await q.click('toggleChangedAffiliation');
  eq((await q.ctx()).choices.variants[idOf('Invading Clan', 0)], 'mechwarrior', 'turning it off again keeps the caste');
});

await test('The window', async () => {
  const actor = new TestActor({ name: 'Rook' });
  const a = await new Player(actor).open();
  const b = new CharacterWizard({ actor });
  const shown = await b.render(true);
  ok(shown === a.app && a.app.front, 'opening the wizard again for a character brings its window back');
  ok(new CharacterWizard({ actor: new TestActor() }).id !== a.app.id, 'another character has a window of its own');
  answer = false;
  await a.app.close();
  ok(a.app.closed, 'an untouched wizard just closes');
  const p = await start(DAVION, davionSub, { actor });
  await p.app.close();
  ok(!p.app.closed, 'one with choices made asks first');
  answer = true;
  await p.app.close();
  ok(p.app.closed, 'and closes on yes');
});

done('character-wizard');
