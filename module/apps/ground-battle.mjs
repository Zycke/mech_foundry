/**
 * The window of a ground battle that is worked out (helpers/ground-battle.mjs). On top the three sectors with who stands where; under them a panel each for space, the air and the
 * ground with a card for every unit: a line with its order, and the rest when it is opened. What happened is on a page of its own. Players see all of it and order what they command.
 */
import { EDGE, ORDERS, RETREAT, SECTORS, TERRAIN, cripples, endGround, entries, fightFile, groundBattle, groundCombat, groundUnits, health, idealRange, joinActors, joinCompany, joinNumbers, leaveBattle, lookAt, makeWrecks, marksOf, mayOrder, nameOf, orderUnit, paceTogether, resolveGround, setGround, startGround, tallyUp, unfit } from "../helpers/ground-battle.mjs";
import { GROUND, QUALITY, crippled } from "../helpers/ground-sheets.mjs";
import { JOBS, cardLines, jobTargets, orderWing, quickEntries, setFire, setJob, withdraw } from "../helpers/tw-air-quick.mjs";
import { RUNS, mayLead, squadrons, withAir } from "../helpers/ground-air.mjs";
import { DEPTHS, FALL, canDo, dropWhy, joinShip, needsPack, orbitalPick, orderShip, shipsAbove, shipsReady, waits } from "../helpers/ground-space.mjs";
import { aboardUnits } from "../helpers/ground-places.mjs";
import { reachesUp } from "../helpers/tw-infantry.mjs";
import { gunsOf } from "../helpers/ground-sheets.mjs";
import { setLayer } from "../helpers/tw-air-quick.mjs";
import { addLayer, layerWhy } from "../helpers/tw-layers.mjs";
import { airBattle } from "../helpers/tw-air.mjs";
import { askForm, showIf } from "../helpers/form-dialog.mjs";
import { bombsOf } from "../helpers/tw-wing-runs.mjs";
import { askSquadron, openAirMap } from "./air-map.mjs";
import { cripples as airCripples, standIns } from "../helpers/tw-air-detail.mjs";
import { commands } from "../helpers/command.mjs";
import { tellCasualties } from "../helpers/casualties.mjs";
import { gunneryFor } from "../helpers/tw-combat.mjs";
import { onUnitUpdate } from "../helpers/unit-updates.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const num = (v) => Number(v) || 0, esc = (t) => foundry.utils.escapeHTML(String(t ?? '')), plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const ICONS = { advance: 'fa-angles-up', assault: 'fa-hand-fist', flank: 'fa-share', hold: 'fa-shield-halved', support: 'fa-crosshairs', fallback: 'fa-angles-down', reserve: 'fa-campground', withdraw: 'fa-person-running' };
const options = (list, now) => list.map(([value, label, title = '']) => ({ value, label, title, selected: value === now }));

/** The size this user gave the window last, kept in a setting of their own. */
const SIZE = "groundWindow";
function remembered() { try { const s = game.settings.get("mech-foundry", SIZE); return s?.width >= 480 && s.height >= 360 ? { width: s.width, height: s.height } : {}; } catch { return {}; } }

export class GroundWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static #instance = null;
  static get instance() { return this.#instance ??= new GroundWindow({ position: remembered() }); }
  static get open() { return !!this.#instance?.rendered; }

  /** @override */
  static DEFAULT_OPTIONS = {
    id: "mf-ground-battle", classes: ["mech-foundry", "mf-air-window", "mf-ground-window"], tag: "div",
    window: { title: "Ground Battle", icon: "fa-solid fa-chess-rook", resizable: true },
    position: { width: 1120, height: 760 },
    actions: {
      start: async function () { await startGround(); this.render(); },
      company: function () { return this.#addCompany(); },
      forces: function () { return this.#addForces(); },
      fight: function (_e, el) { return this.#fight(num(el.dataset.rounds) || 1); },
      detail: function (_e, el) { return setGround({ detail: el.dataset.detail === '1' }); },
      leave: async function (_e, el) { await leaveBattle(el.dataset.id); this.render(); },
      lame: async function (_e, el) { await leaveBattle(el.dataset.id, { lame: true }); this.render(); },
      runaway: function (_e, el) { return orderUnit(el.dataset.id, { order: 'withdraw' }); },
      sheet: function (_e, el) { return globalThis.fromUuidSync?.(el.dataset.uuid)?.sheet?.render(true); },
      find: function (_e, el) { this.#mark = this.#mark === el.dataset.id ? null : el.dataset.id; if (this.#mark) { this.#cards.set(this.#mark, true); this.#panels.set('ground', true); } this.render(); },
      air: async function () { if (await this.#sky()) openAirMap(); },
      squadron: async function (_e, el) { if (!await this.#sky()) return; const deep = el.dataset.deep === '1'; if (deep && !airBattle().space && !await addLayer(true)) return; await askSquadron({ low: !deep }); this.render(); },
      view: function (_e, el) { this.#report = el.dataset.view === 'report'; if (this.#report) this.#read = groundBattle()?.round ?? 0; this.render(); },
      keep: function () { const f = fightFile(); if (f) saveFile(f); },
      field: function () { this.#field0 = !this.#field0; this.render(); },
      fold: function (_e, el) { const id = el.dataset.id; this.#cards.set(id, el.getAttribute('aria-expanded') !== 'true'); this.render(); },
      foldall: function (_e, el) { const open = el.dataset.open === '1'; for (const c of this.element.querySelectorAll(`[data-panel="${el.dataset.key}"] [data-action="fold"]`)) this.#cards.set(c.dataset.id, open); this.render(); },
      panel: function (_e, el) { const k = el.dataset.key; this.#panels.set(k, el.getAttribute('aria-expanded') !== 'true'); this.render(); },
      home: async function (_e, el) { const w = squadrons(groundCombat(), true).find(x => x.id === el.dataset.id); if (w) await withdraw(w, { only: el.dataset.only === '1' }); this.render(); },
      ship: function () { return this.#addShip(); },
      out: async function (_e, el) { const e = entries().find(x => x.id === el.dataset.id), u = e && aboardUnits(e.list[0]?.actor).find(x => x.box.id === el.dataset.box); if (u) { await joinCompany(u.company, u.box.id, { from: e, side: e.side, alone: true }); this.render(); } },
      layer: async function (_e, el) { const e = quickEntries(groundCombat()).find(x => x.id === el.dataset.id); if (e) await setLayer(e, !e.goes); this.render(); },
      finish: function () { return this.#end(); }
    }
  };
  /** @override */
  static PARTS = { main: { template: "systems/mech-foundry/templates/apps/ground-battle.hbs", scrollable: [".mf-air-side", ".mfg-cards"] } };

  #busy = false; #timer = 0; #mark = null; #cards = new Map(); #panels = new Map(); #field0 = true; #report = false; #read = 0; #keep = 0;

  /** @override */
  _onPosition(position) {
    super._onPosition?.(position);
    clearTimeout(this.#keep);
    this.#keep = setTimeout(() => { const { width, height } = this.position ?? {}, was = remembered(); if (this.rendered && !this.minimized && Number(width) && Number(height) && (was.width !== width || was.height !== height)) Promise.resolve(game.settings.set("mech-foundry", SIZE, { width, height })).catch(() => {}); }, 400);
  }

  /** @override */
  async _prepareContext() {
    const gm = game.user.isGM, b = groundBattle();
    if (!b) return { on: false, gm };
    const combat = groundCombat(), flying = squadrons(combat, true), above = shipsAbove(combat), all = entries(b), before = !b.round, live = all.filter(e => e.list.length), marked = this.#mark, names = new Map(all.map(e => [e.id, e.name]));
    const opened = (id, own) => this.#cards.get(id) ?? (own && !gm), mean = (l) => l.length ? Math.round(l.reduce((t, v) => t + v, 0) / l.length) : 0;
    const card = (e) => {
      const own = mayOrder(e), pace = e.list.length ? paceTogether(e, b.terrain) : null, lame = own && e.list.length ? cripples(e).length : 0, up = e.list.length > 0;
      const skill = !up ? 0 : e.real ? Math.round(e.list.reduce((t, x) => t + num(gunneryFor(x.actor)), 0) / e.list.length) : QUALITY[e.quality]?.[1] ?? 4;
      const pct = mean(e.list.map(x => { const h = health(lookAt(x, e)); return h.now / h.full * 100; }));
      return {
        unit: true, pct: up ? `${pct}%` : '', hurt: up && pct < 100, weak: up && pct < 50, tag: own && e.advice ? 'should withdraw' : '', open: up && opened(e.id, own),
        ship: !!e.ship, falls: up && e.falls ? `${e.ship ? 'lands' : 'down'} in ${plural(e.falls, 'round')}` : '', aboard: e.ship && up && !e.falls && own ? aboardUnits(e.list[0].actor).filter(x => groundUnits(x.company, x.box.id).some(y => y.box.id === x.box.id && y.ready.length)).map(x => ({ box: x.box.id, name: nameOf(x.box, x.company) })) : [],
        id: e.id, name: e.name, own, up, on: marked === e.id, count: `${e.list.length} of ${num(e.count)}`, where: SECTORS[e.sector], icon: e.ship ? 'fa-shuttle-space' : e.falls ? 'fa-parachute-box' : ICONS[e.order], state: up ? '' : e.gone ? 'off the field' : 'destroyed',
        line: up ? [`Gunnery ${skill}`, e.ship ? '' : pace.run ? `${pace.walk}/${pace.run} hexes a round` : 'can\'t move', e.ship ? '' : `best at ${plural(idealRange(e), 'hex')}`.replace('hexs', 'hexes'), e.reach ? `last fired at ${e.reach}` : ''].filter(Boolean).join(' · ') : '',
        lost: [e.lost && `${e.lost} lost`, e.gone && `${e.gone} left`].filter(Boolean).join(', '),
        members: (e.real ? e.names : e.list).map(m => { const x = e.real ? e.list.find(y => y.actor === m) ?? null : m, c = x ? lookAt(x, e) : null, h = c ? health(c) : null, pct = h ? Math.round(h.now / h.full * 100) : 0, bad = !!c && (own || gm) && crippled(c); return { uuid: e.real && (m.isOwner || gm) ? m.uuid : '', name: e.real ? m.name : `#${m.name.split(' ').at(-1)}`, text: x ? `${pct}%` : 'lost', gone: !x, hurt: !!x && pct < 100, bad, marks: c ? marksOf(c).filter(k => k.key !== 'crippled' || own) : [], tip: x ? `${pct}% of its armor and structure${bad ? ', crippled' : ''}` : 'Destroyed, or off the field' }; }),
        orders: options(e.ship ? [['hold', 'Stand and fire'], ['withdraw', 'Lift off']] : Object.entries(ORDERS).map(([k, [l, t]]) => [k, l, t]), e.order), hint: e.ship ? 'Half her bays point at the enemy, or those ahead. She can\'t move' : ORDERS[e.order]?.[1] ?? '', orderText: ORDERS[e.order]?.[0],
        sectors: options(Object.entries(SECTORS).map(([k, l]) => [k, k === e.sector ? `${l} sector` : `Go to the ${l.toLowerCase()}`]), e.to || e.sector), moving: e.to ? `on the way to the ${SECTORS[e.to].toLowerCase()}` : '',
        targets: options([['', 'Nearest enemy'], ...live.filter(t => (t.side < 0) !== (e.side < 0)).map(t => [t.id, t.name])], names.has(e.target) ? e.target : ''),
        fires: options([['', 'Mind the heat'], ['all', 'Fire it all']], e.fire || ''), focuses: options([['', 'Spread fire'], ['1', 'All at one']], e.focus ? '1' : ''),
        skies: up && !e.falls && (flying.some(w => (w.side < 0) !== (e.side < 0) && w.planes) || above.some(w => (w.side < 0) !== (e.side < 0)) || live.some(t => t.falls && (t.side < 0) !== (e.side < 0))) && (e.ship || e.list.some(x => { const c = lookAt(x, e); return gunsOf(c).some(g => reachesUp(c, g)); })) ? options([['', 'Ignore aircraft'], ['1', 'Fire at aircraft']], e.aa ? '1' : '') : null,
        advice: own && up ? e.advice : '', lame, remove: gm || (own && before), withdraw: own && up && !e.falls && !e.ship && !before && e.order !== 'withdraw'
      };
    };
    const lanes = Object.entries(SECTORS).map(([key, label]) => {
      const here = live.filter(e => e.sector === key), rows = [], chips = [];
      for (const e of here.sort((p, q) => p.at - q.at)) { const at = (e.at + EDGE) / (2 * EDGE) * 100; let r = rows.findIndex(end => end <= at - 1); if (r < 0) r = rows.push(0) - 1; rows[r] = at + 24; chips.push({ id: e.id, name: e.name, n: e.falls ? `↓${e.falls}` : e.list.length, icon: e.ship ? 'fa-shuttle-space' : e.falls ? 'fa-parachute-box' : ICONS[e.order], cls: `${e.side < 0 ? 'foe' : 'friend'}${e.falls ? ' down' : ''}`, on: marked === e.id, left: Math.round(Math.min(77, Math.max(0, at - 11.5)) * 10) / 10, top: r * 28 + 6, tip: `${e.name}: ${ORDERS[e.order]?.[0]}` }); }
      const front = (foe) => { const l = here.filter(e => (e.side < 0) === foe && e.order !== 'reserve' && !e.falls).map(e => e.at); return l.length ? foe ? Math.min(...l) : Math.max(...l) : null; }, a = front(false), z = front(true), gap = a !== null && z !== null ? Math.max(1, Math.abs(z - a)) : null;
      return { key, label, terrain: options(Object.entries(TERRAIN).map(([k, t]) => [k, t.label]), b.terrain[key]), ground: TERRAIN[b.terrain[key]]?.label, tip: TERRAIN[b.terrain[key]]?.tip, cls: b.terrain[key], chips, height: Math.max(1, rows.length) * 28 + 26,
        gap: gap !== null ? { text: plural(gap, 'hex').replace('hexs', 'hexes'), left: Math.round((Math.min(a, z) + EDGE) / (2 * EDGE) * 1000) / 10, width: Math.round(gap / (2 * EDGE) * 1000) / 10 } : null,
        held: here.length && gap === null && !here.every(e => e.order === 'reserve') ? `The ${here[0].side < 0 ? 'hostile' : 'friendly'} side holds it` : '' };
    });
    const everybody = combat ? quickEntries(combat) : [];
    const wing = (w) => {
      const own = mayLead(w), up = w.planes > 0 && !w.home, run = w.job === 'support' && !w.deep, bombs = w.list.reduce((t, x) => t + bombsOf(w, x), 0), aims = live.filter(t => !t.falls && (t.side < 0) !== (w.side < 0)), aim = aims.find(t => t.id === w.mission.target), who = jobTargets(w, everybody), ships = everybody.some(x => x.deep === w.deep && !x.wing);
      const full = (x) => { const all = Object.values(x.actor.system.armor ?? {}), max = all.reduce((t, k) => t + num(k?.max), 0); return max ? all.reduce((t, k) => t + num(k?.value), 0) / max * 100 : 100; }, each = w.real ? w.list.map(x => ({ uuid: x.actor.isOwner || gm ? x.actor.uuid : '', name: x.name, pct: Math.round(full(x)) })) : standIns(w).map(m => ({ uuid: '', name: m.name, pct: Math.round(m.pct ?? 100), marks: m.marks }));
      const pct = mean(each.map(m => m.pct)), lame = own && up ? airCripples(w).length : 0;
      return { wing: true, id: w.id, name: w.name, own, up, open: up && opened(w.id, own), on: false, icon: 'fa-jet-fighter', count: `${w.planes} of ${w.count}`, pct: up ? `${pct}%` : '', hurt: pct < 100, weak: pct < 50, state: w.home ? 'gone home' : up ? '' : 'out of the battle', tag: w.goes ? w.goes === 'air' ? 'on its way down' : 'on its way up' : own && w.advice ? 'should withdraw' : '',
        members: each.map(m => ({ ...m, text: `${m.pct}%`, hurt: m.pct < 100, tip: `${m.pct}% of its armor` })), line: up ? [cardLines(w.list), w.fuel !== null && w.fuel !== undefined ? `fuel for ${plural(w.fuel, w.deep ? 'turn' : 'round')}` : ''].filter(Boolean).join(' · ') : '', advice: own && up ? w.advice : '', lame, home: own && up && b.round > 0,
        jobs: options(Object.entries(JOBS).filter(([k]) => w.deep ? k === 'intercept' || k === 'escort' || (k === 'strike' && ships) : ['intercept', 'support', 'escort'].includes(k)), w.job), jobText: JOBS[w.job], run, guns: own ? options([['', 'Mind the heat'], ['all', 'Fire it all']], w.fire || '') : null,
        who: !run && ['intercept', 'escort', 'strike'].includes(w.job) ? options([['', w.job === 'escort' ? 'Any attack run' : w.job === 'strike' ? 'Any enemy ship' : 'Whoever is there'], ...who.map(t => [t.id, t.name])], who.some(t => t.id === w.target) ? w.target : '') : null,
        types: options(Object.entries(RUNS).filter(([k]) => !['bomb', 'dive'].includes(k) || bombs).map(([k, l]) => [k, ['bomb', 'dive'].includes(k) ? `${l} (${bombs})` : l]), w.mission.type), aims: options([['', 'Any enemy in front'], ...aims.map(t => [t.id, t.name])], aim ? aim.id : ''), what: run ? `${RUNS[w.mission.type]}: ${aim?.name ?? 'any enemy in front'}` : '',
        layer: own && up && airBattle(combat).space && !layerWhy(w.actor, !w.deep) ? w.goes ? 'Stay there' : w.deep ? 'Down to the air' : 'Up to space' : '' };
    };
    const vessel = (v) => {
      const m = v.mission, own = v.actor.isOwner, can = canDo(v), aims = live.filter(t => !t.falls && (t.side < 0) !== (v.side < 0)), wait = waits(b), bays = m?.type === 'bombard' ? orbitalPick(v.actor) : [], carried = can.includes('drop') ? aboardUnits(v.actor) : [], going = m?.type === 'drop' ? carried.filter(x => !m.box || x.box.id === m.box).flatMap(x => x.actors) : [], stuck = going.filter(a => dropWhy(a, v.deep)), packs = going.filter(a => !dropWhy(a, v.deep) && needsPack(a));
      const h = health(v.actor), pct = Math.round(h.now / h.full * 100), when = v.deep ? wait ? `in round ${b.round + wait + 1}` : 'this round' : 'this round';
      return { vessel: true, id: v.id, name: v.name, own, up: true, open: opened(v.id, own), icon: 'fa-shuttle-space', count: '', pct: `${pct}%`, hurt: pct < 100, weak: pct < 50, tag: v.goes ? v.goes === 'air' ? 'on her way down' : 'on her way up' : '', jobText: m ? { bombard: 'Bombards', drop: 'Drops troops', land: 'Lands' }[m.type] : 'Fights up there',
        tasks: options([['', 'Fight up there'], ...can.map(k => [k, { bombard: 'Bombard', drop: 'Drop troops', land: 'Land' }[k]])], m?.type ?? ''), task: m?.type ?? '', bombard: m?.type === 'bombard', drop: m?.type === 'drop', land: m?.type === 'land',
        aims: options([['', 'Any enemy in front'], ...aims.map(t => [t.id, t.name])], m?.target ?? ''), sectors: options(Object.entries(SECTORS).map(([k, l]) => [k, `${l} sector`]), m?.sector ?? 'center'), depths: options(Object.entries(DEPTHS).map(([k, [l]]) => [k, l]), m?.depth ?? 'middle'),
        boxes: options([['', 'Everybody aboard'], ...carried.map(x => [x.box.id, nameOf(x.box, x.company)])], m?.box ?? ''),
        note: m?.type === 'bombard' ? bays.length ? `Fires ${when}, then every sixth: ${bays.length === 1 ? bays[0].name : `${bays.length} bays`}, best ${Math.max(2, Math.min(...bays.map(r => r.tn)))}+. Hits everybody within 4 hexes of where it lands` : 'None of her capital bays can hit the ground'
          : m?.type === 'drop' ? [`Out ${when}, then they fall for ${plural(v.deep ? FALL.space : FALL.air, 'round')}`, stuck.length ? `staying aboard: ${stuck.map(a => a.name).join(', ')}` : '', packs.length ? `needing drop packs or chutes: ${packs.map(a => a.name).join(', ')}` : ''].filter(Boolean).join('; ') : m?.type === 'land' ? 'Down in 2 rounds, at her own side of the sector, with a Control Roll' : '',
        layer: own && airBattle(combat).space && !layerWhy(v.actor, !v.deep) ? v.goes ? 'Stay there' : v.deep ? 'Down to the air' : 'Up to space' : '' };
    };
    const sides = (list) => [false, true].map(foe => ({ cls: foe ? 'foe' : 'friend', title: foe ? 'Hostile' : 'Friendly', list: list(foe) })), on = withAir(combat), here = combat === game.combat, next = waits(b), rank = (l) => l.sort((p, q) => q.up - p.up);
    const sky = (deep) => sides(foe => rank([...above.filter(v => v.deep === deep && (v.side < 0) === foe).map(vessel), ...flying.filter(w => w.deep === deep && (w.side < 0) === foe).map(wing)]));
    const made = { space: sky(true), air: sky(false), ground: sides(foe => rank(all.filter(e => (e.side < 0) === foe).map(card))) }, add = (action, label, icon, tip, deep = '') => ({ action, label, icon, tip, deep });
    const panel = (key, title, icon, note, adds) => { const list = made[key], n = list.reduce((t, x) => t + x.list.filter(c => c.up).length, 0), cards = list.flatMap(x => x.list).filter(c => c.up); return { key, title, icon, note, n, sides: list, adds: gm && (key === 'ground' || here) ? adds : [], open: this.#panels.get(key) ?? (key === 'ground' || n > 0), cards: cards.length, all: cards.length > 0 && cards.every(c => c.open) }; };
    const panels = [
      panel('space', 'Space', 'fa-globe', made.space.some(x => x.list.length) ? `A turn here is a minute, 6 rounds below: ${next ? `the next in round ${b.round + next + 1}` : 'one comes with this round'}` : '', [add('ship', 'Ship', 'fa-shuttle-space', 'For orbital fire, troops dropped, a DropShip to land'), add('squadron', 'Squadron', 'fa-jet-fighter', 'A squadron in space', '1')]),
      panel('air', 'Air', 'fa-jet-fighter', made.air.some(x => x.list.length) ? 'Fought first each round; attack runs that get through hit the ground in the same round' : '', [add('squadron', 'Squadron', 'fa-jet-fighter', 'A company squadron, or any number of a fighter'), add('ship', 'DropShip', 'fa-shuttle-space', 'To drop troops or to land')]),
      panel('ground', 'Ground', 'fa-mountain', '', [add('company', 'Company unit', 'fa-sitemap', 'An MTOE unit, each of its lances and platoons with orders of its own'), add('forces', 'Forces', 'fa-plus', 'Any number of a unit, or a single one')])
    ].filter(x => gm || x.key === 'ground' || x.n);
    const kept = fightFile(), log = (b.log ?? []).map((l, i) => ({ seed: l.seed === undefined ? '' : String(l.seed), keep: gm && !i && kept?.seed === l.seed, title: l.from === l.to ? `Round ${l.to}` : `Rounds ${l.from} to ${l.to}`, lines: (l.notes ?? []).map(text => ({ text, head: /^Round \d+$|^(In the air|In space|On the ground|From above)[^.]*:$/.test(text), bad: /destroyed|shot down|crash|[Ll]ost: |is lost|blows up/.test(text), dim: /side spent: |^Damaged: /.test(text) })) })), last = b.log?.[0];
    return { on: true, gm, report: this.#report, field: this.#field0, fresh: !this.#report && b.round > this.#read && log.length > 0, lanes, panels, log, air: here && on && gm, round: b.round, before, now: before ? 'Before the first round' : `After round ${b.round}`, detail: b.detail !== false,
      brief: last ? `${last.from === last.to ? `Round ${last.to}` : `Rounds ${last.from} to ${last.to}`}: ${last.lost?.some(Boolean) ? [last.lost[0] && `${last.lost[0]} friendly`, last.lost[1] && `${last.lost[1]} hostile`].filter(Boolean).join(' and ') + ` unit${last.lost[0] + last.lost[1] === 1 ? '' : 's'} lost` : 'nobody lost'}` : '',
      mine: !gm && this.#choices().length > 0, ready: (live.some(e => e.side < 0) && live.some(e => e.side >= 0)) || above.some(v => v.mission),
      gaps: before ? options([['24', 'Start 24 hexes apart'], ['20', 'Start 20 hexes apart'], ['14', 'Start 14 hexes apart'], ['8', 'Start 8 hexes apart']], String(b.gap)) : null, retreats: options(Object.entries(RETREAT), b.retreat ?? 'ask') };
  }

  /* ---- Joining ---- */

  /** The MTOE units this user can send in: [{ company, box, n, of }]. */
  #choices() {
    const out = [];
    for (const company of game.actors ?? []) {
      if (company.type !== 'company') continue;
      for (const box of company.system.mtoe ?? []) {
        if (!game.user.isGM && !commands(game.user, company, box.id)) continue;
        const l = groundUnits(company, box.id), n = l.reduce((t, x) => t + x.ready.length, 0), of = l.reduce((t, x) => t + x.all.length, 0);
        if (n) out.push({ company, box, n, of, units: l.length });
      }
    }
    return out;
  }
  async #addCompany() {
    const list = this.#choices(), gm = game.user.isGM;
    if (!list.length) { ui.notifications.warn(gm ? 'No company unit with ground units is ready.' : 'You command no unit that is ready.'); return; }
    const hostile = (c) => { const a = groundUnits(c.company, c.box.id)[0]?.all[0]; return num(a?.prototypeToken?.disposition) < 0; };
    const r = await askForm({ title: 'Send in a unit', label: 'Send in', icon: 'fa-solid fa-plus', content: `<div class="tw-attack-dialog"><div class="form-group"><label>Unit</label><select name="unit">
        ${[...new Set(list.map(c => c.company))].map(c => `<optgroup label="${esc(c.name)}">${list.map((x, i) => x.company === c ? `<option value="${i}">${esc(nameOf(x.box, c))} (${x.n === x.of ? plural(x.of, 'unit') : `${x.n} of ${x.of} ready`}${x.units > 1 ? `, in ${x.units} groups` : ''})</option>` : '').join('')}</optgroup>`).join('')}</select></div>
        <div class="form-group"><label>Where</label><select name="sector">${Object.entries(SECTORS).map(([k, l]) => `<option value="${k}" ${k === 'center' ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${gm ? `<div class="form-group"><label>How</label><select name="depth"><option value="">From the edge of the field</option>${Object.entries(DEPTHS).map(([k, [l]]) => `<option value="${k}">Dropped: ${l.toLowerCase()}</option>`).join('')}</select></div>` : ''}
        ${gm ? '<div class="form-group"><label>Side</label><select name="side"><option value="1">Friendly</option><option value="-1">Hostile</option></select></div>' : ''}
        <p class="tw-hint">Each lance and platoon in it gets its own orders. What happens to them is on their sheets.</p></div>`,
      wire: (root) => { const u = root.querySelector('[name=unit]'), s = root.querySelector('[name=side]'), sync = () => { if (s) s.value = hostile(list[num(u.value)]) ? '-1' : '1'; }; u?.addEventListener('change', sync); sync(); },
      read: (f) => ({ unit: num(f.unit.value), sector: f.sector.value, depth: f.depth?.value ?? '', side: num(f.side?.value) || 1 }) });
    const c = r && list[r.unit];
    if (c) { await joinCompany(c.company, c.box.id, r); this.render(); }
  }
  async #addForces() {
    const list = [...game.actors].filter(a => GROUND.includes(a.type)).sort((a, b) => a.name.localeCompare(b.name)), kinds = [['\'Mechs', ['mech', 'protomech']], ['Vehicles', ['ground_vehicle']], ['Battle armor', ['battle_armor']], ['Infantry', ['infantry']]];
    if (!list.length) { ui.notifications.warn('There are no ground units among the actors: import one first.'); return; }
    const r = await askForm({ title: 'Add forces', label: 'Add', icon: 'fa-solid fa-plus', content: `<div class="tw-attack-dialog"><div class="form-group"><label>Unit</label><select name="id">
        ${kinds.map(([l, t]) => { const o = list.filter(a => t.includes(a.type)); return o.length ? `<optgroup label="${l}">${o.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</optgroup>` : ''; }).join('')}</select></div>
        <div class="form-group"><label>As</label><select name="how"><option value="many">So many like it</option><option value="self">This one itself</option></select></div>
        <div class="form-group many"><label>How many</label><input type="number" name="count" value="4" min="1" max="48" /></div>
        <div class="form-group many"><label>Quality</label><select name="quality">${Object.entries(QUALITY).map(([k, [l, g, p]]) => `<option value="${k}" ${k === 'regular' ? 'selected' : ''}>${l} (${g}/${p})</option>`).join('')}</select></div>
        <p class="tw-hint many">Undamaged ones, made for this battle: the sheet they are copied from doesn't change.</p>
        <p class="tw-hint self">What happens to it is on its sheet.</p>
        <div class="form-group"><label>Side</label><select name="side"><option value="-1">Hostile</option><option value="1">Friendly</option></select></div>
        <div class="form-group"><label>Where</label><select name="sector">${Object.entries(SECTORS).map(([k, l]) => `<option value="${k}" ${k === 'center' ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="form-group many"><label>How</label><select name="depth"><option value="">From the edge of the field</option>${Object.entries(DEPTHS).map(([k, [l]]) => `<option value="${k}">Dropped: ${l.toLowerCase()}</option>`).join('')}</select></div>
        <div class="form-group"><label>Name <span class="tw-hint">blank: after the unit</span></label><input type="text" name="name" value="" /></div></div>`,
      wire: (root) => { const h = root.querySelector('[name=how]'), sync = () => { showIf(root, '.many', h.value === 'many'); showIf(root, '.self', h.value !== 'many'); }; h?.addEventListener('change', sync); sync(); },
      read: (f) => ({ id: f.id.value, how: f.how.value, count: num(f.count.value), quality: f.quality.value, depth: f.depth.value, side: num(f.side.value), sector: f.sector.value, name: f.name.value.trim() }) });
    const a = r && game.actors.get(r.id);
    if (!a) return;
    if (r.how === 'self') { const why = unfit(a); if (why) { ui.notifications.warn(`${a.name}: ${why}.`); return; } await joinActors([a], r); } else await joinNumbers(a, r);
    this.render();
  }

  /* ---- Fighting ---- */

  async #fight(rounds) {
    if (!game.user.isGM || this.#busy) return;
    this.#busy = true;
    try { await resolveGround({ rounds }); } finally { this.#busy = false; this.render(); }
  }
  /** See to it that there is an air battle in this encounter, a quick one. False if not. */
  async #sky() {
    const combat = groundCombat(), b = airBattle(combat);
    if (!game.user.isGM || combat !== game.combat) return false;
    if (!b.on) await combat.update({ 'flags.mech-foundry.air': { ...(combat.flags['mech-foundry'].air ?? {}), on: true, mode: 'quick', space: false, planet: null, clock: 0, screens: [], missiles: [], upshots: [] } });
    else if (b.mode !== 'quick') {
      if (!await foundry.applications.api.DialogV2.confirm({ window: { title: 'The air battle' }, content: '<p>The air battle of this encounter is flown hex by hex. Go on with it in Quick, as part of the ground battle?</p>', rejectClose: false })) return false;
      await combat.update({ 'flags.mech-foundry.air.mode': 'quick' });
    }
    return true;
  }
  async #addShip() {
    if (!await this.#sky()) return;
    const list = shipsReady();
    if (!list.length) { ui.notifications.warn('There is no ship among the actors that could come.'); return; }
    const r = await askForm({ title: 'A ship over the battle', label: 'Bring her in', icon: 'fa-solid fa-shuttle-space', content: `<div class="tw-attack-dialog"><div class="form-group"><label>Ship</label><select name="ship">${list.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>
        <div class="form-group"><label>Where</label><select name="deep"><option value="1">In space, over the battle</option><option value="">In the air (DropShips)</option></select></div>
        <div class="form-group"><label>Side</label><select name="side"><option value="1">Friendly</option><option value="-1">Hostile</option></select></div>
        <p class="tw-hint">From space she can fire capital weapons at the ground and drop troops in cocoons; from the air a DropShip can drop troops or land. Her troops are the company's units based aboard her.</p></div>`,
      wire: (root) => { const a = root.querySelector('[name=ship]'), s = root.querySelector('[name=side]'), sync = () => { s.value = num(game.actors.get(a.value)?.prototypeToken?.disposition) < 0 ? '-1' : '1'; }; a?.addEventListener('change', sync); sync(); },
      read: (f) => ({ ship: f.ship.value, deep: !!f.deep.value, side: num(f.side.value) }) });
    const a = r && game.actors.get(r.ship), why = a ? await joinShip(a, r) : '';
    if (why) ui.notifications.warn(`${a.name}: ${why}`);
    this.render();
  }
  async #end() {
    if (!game.user.isGM) return;
    const t = tallyUp(), row = (l) => l.map(x => `<li><b>${esc(x.e.name)}</b>: ${x.left} of ${x.count} left${x.lost ? `, ${x.lost} destroyed` : ''}${x.gone ? `, ${x.gone} withdrew` : ''}</li>`).join('') || '<li>Nobody</li>', wrecks = t.wrecks.filter(w => w.e.side < 0);
    const r = await askForm({ title: 'End the battle', label: 'End the battle', icon: 'fa-solid fa-flag-checkered', content: `<div class="tw-attack-dialog mfg-end"><p>${t.rounds ? `After ${plural(t.rounds, 'round')}:` : 'Nothing has happened yet.'}</p><h4>Friendly</h4><ul>${row(t.friends)}</ul><h4>Hostile</h4><ul>${row(t.enemies)}</ul>${groundBattle().made && withAir(groundCombat()) ? '<p class="tw-hint">The air battle ends with it.</p>' : ''}
        ${wrecks.length ? `<label class="chk"><input type="checkbox" name="wrecks" checked /> Keep the ${plural(wrecks.length, 'enemy wreck')} as actors, for a base to recover</label>` : ''}
        ${t.companies.size ? `<label class="chk"><input type="checkbox" name="after" checked /> Then go through what it means for ${esc([...t.companies.keys()].map(c => c.name).join(' and '))}: morale, fatigue and XP</label>` : ''}</div>`,
      read: (f) => ({ ok: true, wrecks: !!f.wrecks?.checked, after: !!f.after?.checked }) });
    if (!r) return;
    const squads = squadrons(groundCombat(), true).some(w => w.real);
    if (r.wrecks) { const made = await makeWrecks(wrecks); if (made?.length) ui.notifications.info(`${plural(made.length, 'wreck')} in the Actors list: recover them from a base's sheet.`); }
    await endGround();
    this.render();
    if (t.combat.combatants.length || squads) await tellCasualties(t.combat, { ask: r.after });
  }

  /* ---- Drawing ---- */

  refresh() { if (!this.rendered) return; clearTimeout(this.#timer); this.#timer = setTimeout(() => { if (this.rendered && !this.#busy) this.render(); }, 80); }
  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    for (const el of this.element.querySelectorAll('[data-ground]')) el.addEventListener('change', () => this.#field(el));
    if (this.#mark) this.element.querySelector('.mf-air-entry.on')?.scrollIntoView?.({ block: 'nearest' });
  }
  async #field(el) {
    const { ground: what, id } = el.dataset, v = el.value;
    if (what === 'terrain') return setGround({ [`terrain.${el.dataset.sector}`]: v });
    if (what === 'gap') return setGround({ gap: num(v) });
    if (['job', 'type', 'aim', 'who', 'guns'].includes(what)) {
      const w = squadrons(groundCombat(), true).find(x => x.id === id);
      if (!w || !mayLead(w)) return;
      if (what === 'job') await setJob(w, v); else if (what === 'who') await setJob(w, w.job, v); else if (what === 'guns') await setFire(w, v); else await orderWing(id, { mission: { ...w.mission, [what === 'type' ? 'type' : 'target']: v } });
      return this.render();
    }
    if (['task', 'box', 'depth', 'zone', 'mark'].includes(what)) {
      const v2 = shipsAbove(groundCombat()).find(x => x.id === id), m = v2?.mission;
      if (v2) await orderShip(v2, what === 'task' ? v ? { type: v, target: '', box: '', sector: m?.sector ?? 'center', depth: 'middle' } : null : { ...m, [{ box: 'box', depth: 'depth', zone: 'sector', mark: 'target' }[what]]: v });
      return this.render();
    }
    if (what === 'retreat') return setGround({ retreat: v });
    if (!await orderUnit(id, { [what]: ['focus', 'aa'].includes(what) ? v === '1' : v })) this.render();
  }
}

/** Give the user a file to keep. */
function saveFile(data) {
  const write = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile, b = data.ground, name = `battle-round-${num(b.round) + 1}.json`;
  if (write) write(JSON.stringify(data), "application/json", name); else ui.notifications.warn("This version of Foundry can't save it from here.");
}

/** Open the window. */
export function openGround() { const app = GroundWindow.instance; if (!app.rendered) app.render({ force: true }); else app.bringToFront?.(); return app; }

export function registerGroundBattle() {
  Hooks.once("init", () => game.settings.register("mech-foundry", SIZE, { scope: "client", config: false, type: Object, default: {} }));
  const refresh = () => { if (GroundWindow.open) GroundWindow.instance.refresh(); };
  for (const name of ["createCombat", "updateCombat", "deleteCombat", "createActor", "deleteActor"]) Hooks.on(name, refresh);
  onUnitUpdate(refresh);
  // It opens for players who command a unit that could join, or is in it.
  Hooks.on("updateCombat", (combat, changed) => {
    if (game.user.isGM || GroundWindow.open || foundry.utils.getProperty(changed, 'flags.mech-foundry.ground.on') !== true || combat !== groundCombat()) return;
    if ([...(game.actors ?? [])].some(c => c.type === 'company' && (c.system.mtoe ?? []).some(b => commands(game.user, c, b.id)))) openGround();
  });
  Hooks.on("getSceneControlButtons", (controls) => {
    const tools = controls?.tokens?.tools;
    if (tools) tools.mfGround = { name: "mfGround", title: "MECHFOUNDRY.GroundBattle", icon: "fa-solid fa-chess-rook", order: Object.keys(tools).length, button: true, onChange: () => openGround() };
  });
}
