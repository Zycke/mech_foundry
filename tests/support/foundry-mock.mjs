/**
 * Just enough of Foundry's globals to run the system's modules under node.
 * Import this before any module under module/. Dice come from the `dice` queue:
 * each evaluated Roll takes the next entry, and an empty queue is an error, so a
 * test states every roll it expects. A number is the roll's total; an array is
 * the dice as rolled, and the formula's modifiers are added to them.
 */
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const clone = (o) => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
const isObject = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const get = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
const set = (o, path, v) => {
  const keys = path.split('.'), last = keys.pop();
  for (const k of keys) o = isObject(o[k]) || Array.isArray(o[k]) ? o[k] : (o[k] = {});
  o[last] = v;
};
const merge = (a, b) => {
  for (const [k, v] of Object.entries(b ?? {})) a[k] = isObject(v) && isObject(a[k]) ? merge(a[k], v) : clone(v);
  return a;
};

export const dice = [];
export const warnings = [];
export const messages = [];
export const cards = []; // templates rendered: { path, context }
export const docs = new Map(); // uuid → document
let ids = 0;

/** A document with Foundry's update semantics (dotted keys, objects merged). */
export class MockDocument {
  constructor(data = {}) {
    const id = data.id ?? `id${++ids}`;
    Object.assign(this, { id, documentName: 'Actor', uuid: `Actor.${id}`, flags: {}, isOwner: true, items: [], effects: [] }, data);
    docs.set(this.uuid, this);
  }
  prepareData() {}
  prepareBaseData() {}
  prepareDerivedData() {}
  async _preUpdate() {}
  getActiveTokens() { return []; }
  async delete() { docs.delete(this.uuid); this.deleted = true; return this; }
  async update(data) {
    for (const [k, v] of Object.entries(data)) {
      const old = get(this, k);
      set(this, k, isObject(v) && isObject(old) ? merge(old, v) : clone(v));
    }
    (this.updates ??= []).push(clone(data));
    return this;
  }
}

globalThis.foundry = {
  utils: {
    deepClone: clone, randomID: () => `r${++ids}`, escapeHTML: (s) => String(s), debounce: (f) => f, mergeObject: merge,
    getProperty: get, setProperty: set, hasProperty: (o, p) => get(o, p) !== undefined
  },
  applications: {
    api: { DialogV2: { confirm: async () => true, wait: async () => null } },
    handlebars: { renderTemplate: async (path, context) => { cards.push({ path, context }); return ''; } }
  }
};
globalThis.Actor = class extends MockDocument {};
globalThis.Item = class extends MockDocument {};
globalThis.Roll = class {
  constructor(formula) { this.formula = formula; }
  async evaluate() {
    if (!dice.length) throw new Error(`No die queued for ${this.formula}`);
    const next = dice.shift();
    const faces = Array.isArray(next) ? next : [next];
    this.total = faces.reduce((t, n) => t + n, 0);
    if (Array.isArray(next)) for (const [, sign, n] of this.formula.matchAll(/([+-])\s*(-?\d+)(?!d)/g)) this.total += sign === '-' ? -n : +n;
    this.dice = [{ results: faces.map(result => ({ result })) }];
    return this;
  }
};
/** Dotted keys become nested objects, in arrays too: Foundry does this to whatever a document is created with. */
export const expand = (v) => {
  if (Array.isArray(v)) return v.map(expand);
  if (!isObject(v) || Object.getPrototypeOf(v) !== Object.prototype) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) set(out, k, expand(x));
  return out;
};
globalThis.ChatMessage = { create: async (m) => { m = expand(m); messages.push(m); return m; }, getSpeaker: () => ({}) };
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.CONFIG = {};
globalThis.CONST = { REGION_VISIBILITY: { ALWAYS: 2 } };
globalThis.canvas = { ready: false, tokens: { placeables: [] }, scene: null };
globalThis.fromUuid = async (uuid) => docs.get(uuid) ?? null;
globalThis.fromUuidSync = (uuid) => docs.get(uuid) ?? null;
globalThis.ui = { notifications: { info() {}, warn: (m) => warnings.push(m), error: (m) => warnings.push(m) } };
const gm = { id: 'gm', isGM: true, active: true, role: 4 };
globalThis.game = {
  user: gm, users: Object.assign([gm], { activeGM: gm }), combat: null, modules: new Map(),
  actors: { get: (id) => docs.get(`Actor.${id}`) ?? null, [Symbol.iterator]: () => [...docs.values()].filter(d => d.documentName === 'Actor')[Symbol.iterator]() },
  settings: { get: () => true }, socket: { on() {}, emit() {} }, i18n: { localize: (k) => k }
};

/** A new document's system data from template.json, merged the way Foundry does (each listed template flat into the root). */
export function templateData(kind, type) {
  const defs = JSON.parse(readFileSync(new URL('template.json', ROOT), 'utf8'))[kind];
  const { templates = [], ...own } = defs[type];
  return merge(templates.reduce((sys, t) => merge(sys, defs.templates[t]), {}), own);
}

/** Checks for one test file: `ok(condition, name)`, `eq(actual, expected, name)`, then `done(title)`. */
export function checks() {
  let failed = 0;
  const ok = (cond, name, detail = '') => {
    if (!cond) failed++;
    console.log(`  ${cond ? '✓' : '✗'} ${name}${cond || !detail ? '' : ` — ${detail}`}`);
  };
  const eq = (a, b, name) => {
    const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
    ok(x === y, name, `got ${x}, expected ${y}`);
  };
  const done = (title) => {
    console.log(failed ? `\n${failed} ${title} check(s) FAILED.` : `\nAll ${title} checks passed.`);
    process.exit(failed ? 1 : 0);
  };
  return { ok, eq, done };
}
