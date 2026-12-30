import { cargoCapacity, cargoStock, cargoUsed, spaceLacking } from "../helpers/cargo.mjs";
import {
  STAFF_TYPES, blockTree, blockType, boxAnchor, boxBase, companiesOf, companyLocations, isLocation, lackingText, living, staffPosted
} from "../helpers/locations.mjs";
import { transfer } from "../helpers/shared-writes.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TABS = [
  { id: 'supplies', label: 'Supplies', icon: 'fa-boxes-stacked' },
  { id: 'personnel', label: 'Crew', icon: 'fa-users' },
  { id: 'units', label: 'Units', icon: 'fa-sitemap' }
];

/**
 * Open the transfer window for a company, or for one of its locations.
 * @param {object} o
 * @param {Actor} [o.company]  default: the company `from` belongs to
 * @param {Actor} [o.from]     the place to move from: a location, or the company (its reserves)
 * @param {string} [o.tab]     'supplies' | 'personnel' | 'units'
 * @param {string[]} [o.units] MTOE units picked to begin with
 */
export function openTransfer({ company, from, tab = 'supplies', units = [] } = {}) {
  const companies = company ? [company] : companiesOf(from).filter(c => c.isOwner);
  if (!companies.length) {
    ui.notifications.warn(`${from.name} isn't a location of a company you own. Drop it on the company's Locations tab first.`);
    return null;
  }
  const app = new TransferApplication({ companies, from, tab, units });
  app.render({ force: true });
  return app;
}

/**
 * Move supplies, staff and MTOE units from one place of a company to another.
 * Everything picked, on all three tabs, moves together.
 */
export class TransferApplication extends HandlebarsApplicationMixin(ApplicationV2) {
  #companies;
  #company;
  #from;
  #to = null;
  #tab;
  /** What is picked: supply line key / staff type → amount, and unit ids. */
  #cargo = new Map();
  #people = new Map();
  #units = new Set();
  #busy = false;

  constructor({ companies = [], from, tab, units = [], ...options } = {}) {
    super(options);
    this.#companies = companies;
    this.#company = companies[0];
    this.#from = from ?? this.#places()[0];
    this.#tab = tab ?? 'supplies';
    this.#pickDestination();
    const here = new Set(this.#unitsHere().map(u => u.id));
    for (const id of units) if (here.has(id)) this.#units.add(id);
  }

  static DEFAULT_OPTIONS = {
    classes: ['mech-foundry', 'mf-transfer'],
    position: { width: 520, height: 620 },
    window: { title: 'Transfer', icon: 'fa-solid fa-right-left', resizable: true },
    actions: {
      selectTab: TransferApplication.#onSelectTab,
      takeAll: TransferApplication.#onTakeAll,
      swap: TransferApplication.#onSwap,
      transfer: TransferApplication.#onTransfer
    }
  };

  static PARTS = { body: { template: 'systems/mech-foundry/templates/apps/transfer.hbs', scrollable: ['.tr-list'] } };

  /** The places this user can move things between. The company itself stands for its reserves. */
  #places() {
    return [...companyLocations(this.#company).filter(a => a.isOwner), this.#company];
  }

  #pickDestination() {
    const others = this.#places().filter(p => p !== this.#from);
    if (!others.includes(this.#to)) this.#to = others[0] ?? null;
  }

  #clear() { this.#cargo.clear(); this.#people.clear(); this.#units.clear(); }

  /** Supply lines at the source, each with a key for the form. */
  #stock() {
    return isLocation(this.#from) ? cargoStock(this.#from).map(o => ({ ...o, id: `${o.group}|${o.key ?? o.name}` })) : [];
  }

  /** Free tons at the destination. */
  #room() {
    return this.#to && isLocation(this.#to) ? Math.max(0, cargoCapacity(this.#to) - cargoUsed(this.#to)) : 0;
  }

  /** MTOE units based at the source, sub-units under their parent. */
  #unitsHere() {
    const all = this.#company.system.mtoe || [], base = this.#from === this.#company ? '' : this.#from.id;
    const here = all.filter(b => !boxAnchor(b) && boxBase(b) === base), ids = new Set(here.map(b => b.id)), rows = [], done = new Set();
    const add = (box, depth) => {
      if (done.has(box.id)) return;
      done.add(box.id);
      rows.push({
        id: box.id, name: box.name || 'Unit', type: blockType(box).label, depth,
        crew: living(box).length, vehicles: (box.units || []).length, picked: this.#units.has(box.id)
      });
      for (const c of here) if (c.parentId === box.id) add(c, depth + 1);
    };
    for (const b of here) if (!ids.has(b.parentId)) add(b, 0);
    for (const b of here) add(b, 0); // a loop in old data
    return rows;
  }

  /** @override */
  async _prepareContext() {
    const here = (key) => Math.max(0, Number(this.#from.system.personnel?.[key]) || 0), posted = staffPosted(this.#from);
    const option = (a, chosen) => ({ id: a.id, name: a === this.#company ? `${a.name} — reserves (no location)` : a.name, selected: a === chosen });
    const cargoHere = isLocation(this.#from), cargoThere = !!this.#to && isLocation(this.#to);
    return {
      companies: this.#companies.length > 1 ? this.#companies.map(c => ({ id: c.id, name: c.name, selected: c === this.#company })) : null,
      from: this.#places().map(p => option(p, this.#from)),
      to: this.#places().filter(p => p !== this.#from).map(p => option(p, this.#to)),
      tabs: TABS.map(t => ({ ...t, active: t.id === this.#tab, picked: { supplies: this.#cargo.size, personnel: this.#people.size, units: this.#units.size }[t.id] })),
      tab: this.#tab,
      supplies: this.#stock().map(o => ({ ...o, unit: o.pieces ? `× (${o.kg ? `${o.kg} kg each` : 'weight not given'})` : 't', picked: this.#cargo.get(o.id) || '' })),
      suppliesNote: !cargoHere || !cargoThere ? 'Supplies move between two locations. The reserves hold people and units only.' : '',
      room: this.#room() === Infinity ? 'no limit' : `${Math.round(this.#room() * 100) / 100} t free`,
      personnel: STAFF_TYPES.map(t => ({
        key: t.key, label: t.label, here: here(t.key), posted: posted[t.key], free: Math.max(0, here(t.key) - posted[t.key]), picked: this.#people.get(t.key) || ''
      })).filter(t => t.here || t.posted),
      units: this.#unitsHere()
    };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const root = this.element;
    const on = (sel, type, fn) => root.querySelectorAll(sel).forEach(el => el.addEventListener(type, () => fn(el)));
    on('[name="company"]', 'change', (el) => {
      this.#company = this.#companies.find(c => c.id === el.value);
      if (!this.#places().includes(this.#from)) this.#from = this.#places()[0];
      this.#clear(); this.#pickDestination(); this.render();
    });
    on('[name="from"]', 'change', (el) => {
      this.#from = this.#places().find(p => p.id === el.value);
      this.#clear(); this.#pickDestination(); this.render();
    });
    on('[name="to"]', 'change', (el) => {
      this.#to = this.#places().find(p => p.id === el.value);
      if (!isLocation(this.#to)) this.#cargo.clear();
      this.render();
    });
    on('.tr-amount', 'input', (el) => { this.#pick(el); this.#summarize(); });
    on('.tr-amount', 'change', (el) => { el.value = this.#pick(el) || ''; this.#summarize(); });
    on('.tr-unit', 'change', (el) => { // a unit takes its sub-units along; they can be left out one by one
      const here = new Set(this.#unitsHere().map(u => u.id));
      for (const b of blockTree(this.#company.system.mtoe || [], el.dataset.unitId)) {
        if (!here.has(b.id)) continue;
        if (el.checked) this.#units.add(b.id); else this.#units.delete(b.id);
      }
      root.querySelectorAll('.tr-unit').forEach(u => { u.checked = this.#units.has(u.dataset.unitId); });
      this.#summarize();
    });
    this.#summarize();
  }

  /** Store a typed amount, clamped to what is there. */
  #pick(el) {
    const n = Math.min(Math.max(0, parseInt(el.value) || 0), Number(el.max) || 0);
    const map = el.dataset.kind === 'cargo' ? this.#cargo : this.#people;
    if (n) map.set(el.dataset.key, n); else map.delete(el.dataset.key);
    return n;
  }

  /** The line above the button: what will move, and whether it fits. */
  #summarize() {
    const stock = new Map(this.#stock().map(o => [o.id, o])), tons = Math.round([...this.#cargo].reduce((s, [id, n]) => s + (stock.get(id)?.pieces ? n * stock.get(id).kg / 1000 : n), 0) * 1000) / 1000, pieces = [...this.#cargo].reduce((s, [id, n]) => s + (stock.get(id)?.pieces ? n : 0), 0), people = [...this.#people.values()].reduce((s, n) => s + n, 0);
    const units = (this.#company.system.mtoe || []).filter(b => this.#units.has(b.id));
    const lacking = units.length && this.#to && isLocation(this.#to) ? spaceLacking(this.#to, units) : [];
    const over = tons > this.#room() + 1e-6, problem = over ? `${tons} t picked, but only ${this.#room()} t fit` : lacking.length ? `No space at ${this.#to.name}: it ${lackingText(lacking)}` : '';
    const parts = [pieces && `${pieces} item${pieces === 1 ? '' : 's'}`, tons && `${tons} t`, people && `${people} people`, this.#units.size && `${this.#units.size} unit${this.#units.size === 1 ? '' : 's'}`].filter(Boolean);
    const line = this.element.querySelector('.tr-summary'), button = this.element.querySelector('[data-action="transfer"]');
    if (line) {
      line.textContent = problem || (parts.length ? `Moving ${parts.join(', ')}` : 'Nothing picked yet');
      line.classList.toggle('over', !!problem);
    }
    if (button) button.disabled = !parts.length || !!problem || !this.#to || this.#busy;
  }

  static #onSelectTab(_event, target) { this.#tab = target.dataset.tab; this.render(); }

  static #onTakeAll(_event, target) {
    const input = target.closest('.tr-row')?.querySelector('.tr-amount');
    if (!input) return;
    input.value = input.max;
    this.#pick(input);
    this.#summarize();
  }

  static #onSwap() {
    if (!this.#to) return;
    [this.#from, this.#to] = [this.#to, this.#from];
    this.#clear();
    this.render();
  }

  static async #onTransfer() {
    if (this.#busy || !this.#to) return;
    this.#busy = true;
    this.#summarize();
    try {
      if (await transfer(this.#company, this.#from, this.#to, this.picked)) await this.close();
    } finally {
      this.#busy = false;
      if (this.rendered) this.render();
    }
  }

  /** What is picked, as transferPlan takes it. */
  get picked() {
    const stock = this.#stock();
    return {
      cargo: [...this.#cargo].map(([id, amount]) => { const { group, key, name } = stock.find(o => o.id === id) ?? {}; return { group, key, name, amount }; }).filter(l => l.group),
      personnel: Object.fromEntries(this.#people),
      units: [...this.#units]
    };
  }
}
