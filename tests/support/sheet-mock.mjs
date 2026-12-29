/** Sheet base classes, dialogs and forms on top of foundry-mock.mjs. Import it before a sheet module. */
import { MockDocument } from './foundry-mock.mjs';

const { utils, applications } = foundry;

export const dialogs = []; // the options of every dialog shown
let answers = [];
/** Queue what the user does in the next dialogs: field values to submit with the default button, or null to cancel. */
export const answer = (...list) => { answers = list; };

class SheetBase {
  static DEFAULT_OPTIONS = {};
  constructor({ document, editable = true, ...options } = {}) {
    this.document = this.item = this.actor = document;
    this.isEditable = editable;
    this.options = { dragDrop: [], ...options };
  }
  _configureRenderParts() { return { ...this.constructor.PARTS }; }
  _getHeaderControls() { return []; }
  _onRender() {}
  _processFormData(_event, _form, formData) {
    const data = {};
    for (const [k, v] of Object.entries(formData.object)) utils.setProperty(data, k, v);
    return data;
  }
  async _processSubmitData(_event, _form, data) { this.submitted = data; await this.document.update(data); }
  async submit() { this.saves = (this.saves ?? 0) + 1; }
  render() {}
}

applications.api.HandlebarsApplicationMixin = (Base) => Base;
applications.api.ApplicationV2 = SheetBase;
applications.api.DialogV2 = {
  confirm: async (o) => { dialogs.push(o); return answers.shift() ?? false; },
  wait: async (o) => {
    dialogs.push(o);
    const values = answers.shift();
    if (!values) return null;
    const elements = Object.fromEntries(Object.entries(values).map(([k, value]) => [k, typeof value === 'boolean' ? { checked: value } : { value: String(value) }]));
    return o.buttons.find(b => b.default).callback(null, { form: { elements } });
  }
};
applications.sheets = { ActorSheetV2: SheetBase, ItemSheetV2: SheetBase };
applications.ux = { TextEditor: { implementation: { enrichHTML: async (s) => s ?? '' } } };
utils.cleanHTML = (s) => s;
utils.escapeHTML = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
String.prototype.capitalize ??= function() { return this.charAt(0).toUpperCase() + this.slice(1); };
globalThis._replace = (value) => ({ replace: value });
game.user.targets = new Set();

/** Form fields by name, as form.elements: { value, before } (before = what was rendered), checkboxes as booleans. */
export const formOf = (fields = {}) => ({
  elements: Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, 'checked' in f
    ? { checked: f.checked, defaultChecked: f.before }
    : { value: String(f.value), defaultValue: String(f.before), max: String(f.max ?? '') }])),
  querySelectorAll: () => []
});

/** An embedded-item collection (iterates its values, with the array methods the system uses). */
export function itemsOf(list) {
  const map = new Map(list.map(d => [d.id, d]));
  const items = { get: (id) => map.get(id), has: (id) => map.has(id), delete: (id) => map.delete(id), [Symbol.iterator]: () => map.values() };
  for (const f of ['filter', 'map', 'find', 'some', 'reduce']) items[f] = (...a) => [...map.values()][f](...a);
  return items;
}

/** An item document on `parent`. */
export function item(data, parent = null) {
  const it = new MockDocument({ sort: 0, img: '', ...data, documentName: 'Item', parent });
  it.toObject = () => JSON.parse(JSON.stringify({ _id: it.id, name: it.name, type: it.type, img: it.img, sort: it.sort, system: it.system }));
  it.delete = async () => { parent?.items.delete(it.id); };
  return it;
}

/** Run a check that may throw (on broken code) as one that fails. */
export const attempt = async (fn) => { try { return await fn(); } catch (e) { return `threw: ${e.message}`; } };
