/** Drives the real character-creation wizard, for the tests and for tools/build-premade.mjs. */
import { MockDocument } from './foundry-mock.mjs';

/* ---- Foundry pieces only the wizard needs ------------------------------- */
/** `answer`: what every confirmation dialog returns; `pack`: the Life Modules compendium. */
export const env = { answer: true, pack: [] };
export const asked = [];
/** v14's operator that stops an update from merging into the stored object. */
class ForcedReplacement { constructor(v) { this.v = v; } static create(v) { return new this(v); } }
foundry.data = { operators: { ForcedReplacement } };
foundry.applications.instances = new Map();
foundry.applications.api.DialogV2.confirm = async (o) => { asked.push(o.content); return env.answer; };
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
export const values = (o) => JSON.parse(JSON.stringify(o, (k, v) => v instanceof ForcedReplacement ? v.v : v));
export class TestActor extends MockDocument {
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

const { LIFE_MODULE_SEED } = await import('../../module/data/life-modules.mjs');
export const lists = await import('../../module/data/atow-lists.mjs');
export const settings = { creationStartingXP: 5000, creationStrictness: 'permissive' };
game.settings.get = (_scope, key) => settings[key];
/** The Life Modules compendium; `prefix` makes a reseeded one with other ids. */
export const seedPack = (prefix) => LIFE_MODULE_SEED.map((m, i) => ({ id: `${prefix}${String(i).padStart(12, '0')}`, uuid: 'x', name: m.name, type: m.type, img: m.img, system: JSON.parse(JSON.stringify(m.system)) }));
env.pack = seedPack('mod-');
game.packs = { get: () => ({ getDocuments: async () => env.pack }) };
const zero = { str: 0, bod: 0, dex: 0, rfl: 0, int: 0, wil: 0, cha: 0, edg: 0 };
game.mechfoundry = { config: { skillsList: lists.ATOW_SKILLS, traitsList: lists.ATOW_TRAITS, traitDescriptions: lists.ATOW_TRAIT_DESCRIPTIONS, phenotypes: {
  normal: { label: 'Normal Human', modifiers: zero, maxValues: { str: 8, bod: 8, dex: 8, rfl: 8, int: 8, wil: 8, cha: 9, edg: 9 }, bonusTraits: [] },
  aerospace: { label: 'Aerospace', clanOnly: true, modifiers: { ...zero, str: -1, bod: -1, dex: 2, rfl: 2 }, maxValues: { str: 7, bod: 7, dex: 9, rfl: 9, int: 8, wil: 8, cha: 9, edg: 8 }, bonusTraits: ['G-Tolerance', 'Glass Jaw', 'Field Aptitude: Clan Fighter Pilot'] },
  elemental: { label: 'Elemental', clanOnly: true, modifiers: { ...zero, str: 2, bod: 1, dex: -1, int: 1 }, maxValues: { str: 9, bod: 9, dex: 7, rfl: 8, int: 9, wil: 8, cha: 9, edg: 8 }, bonusTraits: ['Toughness', 'Field Aptitude: Elemental'] },
  mechwarrior: { label: 'MechWarrior', clanOnly: true, modifiers: { ...zero, dex: 1, rfl: 1 }, maxValues: { str: 8, bod: 8, dex: 9, rfl: 9, int: 8, wil: 8, cha: 9, edg: 8 }, bonusTraits: ['Field Aptitude: Clan MechWarrior'] }
} } };

const { CharacterWizard } = await import('../../module/apps/character-wizard.mjs');
const { actions, form } = CharacterWizard.DEFAULT_OPTIONS;
export const idOf = (name, stage) => {
  const d = env.pack.find(m => m.name === name && (stage == null || m.system.stage === stage));
  if (!d) throw new Error(`No module ${name}`);
  return d.id;
};

/** One open wizard, operated the way the template's buttons and inputs do. */
export class Player {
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
export const start = async (affiliation, sub, { caste, s1 = 'Blue Collar', s2 = 'High School', v1, v2, phenotype = 'normal', actor } = {}) => {
  const p = await new Player(actor).open();
  await p.origin(affiliation, sub, caste);
  if (phenotype) await p.click('selectPhenotype', { key: phenotype });
  await p.stage(1, s1, v1);
  await p.stage(2, s2, v2);
  return p;
};
