/**
 * The combat HUD: a command bar along the bottom of the screen for one of this
 * user's units (paper doll, MP, heat, weapons with Fire and Physical) and the
 * unit they are targeting; and, when switched on in the bar, small cards over
 * the tokens they select, for reference.
 *
 * What it shows of units that aren't the user's is their condition by colour,
 * never a number (world setting `hudCondition`: or not even that).
 *
 * It is plain HTML over the page rather than a Foundry window, so that it can
 * stay put, follow tokens and give way to the sidebar and the players' list.
 */
import { dollSVG, unitDoll, worstOf } from "../helpers/unit-doll.mjs";
import { aeroTurnState, flies, safeThrust, taxiMP } from "../helpers/tw-aero.mjs";
import { aimsAt, fireWeapons, measureHexes, turnHeat, unitWeapons, usesAmmo, weaponBlock, weaponToHitPreview } from "../helpers/tw-combat.mjs";
import { physicalAttack } from "../helpers/tw-physical.mjs";
import { MOVE_MODES, movedThisTurn, moveCounts } from "../helpers/tw-movement.mjs";
import { movementLimit } from "../helpers/tw-phase.mjs";
import { phaseBlock } from "../helpers/tw-phase-lock.mjs";
import { measureMeters } from "../helpers/tw-scale.mjs";
import { describeHex, hexAt, terrainRegions, tokenCenter } from "../helpers/tw-terrain.mjs";
import { aeroTurnHeat } from "../helpers/tw-aero-flight.mjs";
import { panelsLeft } from "./side-panels.mjs";
import { orderRow, orderAct, askGroundOrders } from "./ground-orders.mjs";
import { barActions } from "./bar-actions.mjs";
import { ranges, registerOverlayKeys, registerOverlays, terrainView } from "./map-overlays.mjs";
import { onUnitUpdate } from "../helpers/unit-updates.mjs";
import { UNIT_STATUSES, desiredStatuses } from "../helpers/tw-status.mjs";
import { isArtillery } from "../helpers/tw-weapons.mjs";
import { airBattle, airShot, airState, airTarget, airToken, airUnits, altitudeOf, inSpace } from "../helpers/tw-air.mjs";
import { arcLabel, attackValue, bayBlock, isShip, landed, reachOf, rounded, shipSinks, shipTurn, volleyOf } from "../helpers/tw-ship.mjs";
import { runBlock } from "../helpers/tw-air-runs.mjs";
import { bayHits, openShipFire } from "./ship-fire.mjs";
import { AirMap, openAirMap, shots } from "./air-map.mjs";

const T = "systems/mech-foundry/templates/hud";
const OWN = new Set(['mech', 'protomech', 'ground_vehicle', 'aerospace_fighter', 'small_craft', 'battle_armor', 'infantry', 'naval_ship']);
const num = (v) => Number(v) || 0;
const get = (key, fallback) => { try { return game.settings.get("mech-foundry", key); } catch { return fallback; } };
const set = (key, value) => game.settings.set("mech-foundry", key, value);
const render = (name, data) => foundry.applications.handlebars.renderTemplate(`${T}/${name}.hbs`, data);
const controlled = () => globalThis.canvas?.tokens?.controlled ?? [];
const isUnit = (t) => OWN.has(t?.actor?.type);
/** One on the air or space map without a token on this scene, as the bar takes it: like a token, but for a place on the map. */
const pieceOf = (u) => ({ air: true, actor: u.actor, name: u.name, center: null, document: { id: `air:${u.actor.uuid}`, name: u.name, actor: u.actor, parent: null } });
/** Whose choice of weapons it is: a craft keeps its own when a token of it comes over the battle map. */
const keyOf = (t) => flies(t.actor) ? t.actor.uuid : t.document.id;
const pct = (v, max) => `${Math.round(Math.max(0, Math.min(1, max > 0 ? v / max : 0)) * 1000) / 10}%`;

/** May this user see how a unit is doing? */
const mayRead = (actor) => !!actor?.isOwner || get("hudCondition", true) !== false;

/* ------------------------------------------------------------------ */
/*  What the bar and the cards show                                     */
/* ------------------------------------------------------------------ */

/** Short names for where a weapon is, like a 'Mech's LA and RT: "Left Wing" → LW. */
const PLACES = { nose: 'N', aft: 'AFT', leftwing: 'LW', rightwing: 'RW', front: 'F', rear: 'R', left: 'L', right: 'R', leftside: 'LS', rightside: 'RS', turret: 'T', rotor: 'ROT', body: 'BD', fuselage: 'FUS' };
const placeOf = (p) => { const t = String(p ?? '').trim(); return t.length <= 3 ? t : PLACES[t.toLowerCase().replace(/[^a-z]/g, '')] ?? t.split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 3); };

/** The movement gauge: MP spent against Walking and Running MP (aerospace units: thrust, safe and maximum). Null for units without. */
export function moveGauge(actor) {
  if (landed(actor) && !taxiMP(actor)) return null;
  if (flies(actor) && !landed(actor)) {
    const safe = safeThrust(actor.system), max = Math.ceil(safe * 1.5), spent = num(aeroTurnState(actor).thrust), most = Math.max(safe, max), full = Math.max(most, spent, 1);
    return {
      title: `Thrust · velocity ${num(actor.system?.flight?.velocity)}`, mp: spent, max: most, unit: '', over: spent > most, mode: '',
      green: pct(Math.min(spent, safe), full), amberAt: pct(safe, full), amber: pct(Math.max(0, Math.min(spent, most) - safe), full), jump: '0%', red: pct(Math.max(0, spent - most), full), redAt: pct(most, full),
      walk: safe && safe < most ? { at: pct(safe, full), label: `safe ${safe}` } : null, run: { at: pct(most, full), label: `max ${most}` }
    };
  }
  const mv = movedThisTurn(actor), lim = movementLimit(actor, mv.mode === 'jumped' ? 'jumped' : '');
  if (!lim) return null;
  const jumped = mv.mode === 'jumped', most = jumped ? num(lim.jump) : num(lim.run), walk = jumped ? 0 : Math.min(num(lim.walk), most), full = Math.max(most, mv.mp, 1);
  const vehicle = actor.type === 'ground_vehicle', name = MOVE_MODES.find(m => m.key === mv.mode);
  return {
    title: 'Movement', unit: 'MP', mp: mv.mp, max: most, over: mv.mp > most, mode: moveCounts(actor) || mv.mp ? (vehicle ? name?.vlabel : name?.label) ?? '' : '',
    green: pct(jumped ? 0 : Math.min(mv.mp, walk), full), amberAt: pct(walk, full), amber: pct(jumped ? 0 : Math.max(0, Math.min(mv.mp, most) - walk), full), jump: pct(jumped ? mv.mp : 0, full), red: pct(Math.max(0, mv.mp - most), full), redAt: pct(most, full),
    walk: walk && walk < most ? { at: pct(walk, full), label: `${vehicle ? 'cruise' : 'walk'} ${walk}` } : null, run: { at: pct(most, full), label: `${jumped ? 'jump' : walk < most ? vehicle ? 'flank' : 'run' : ''} ${most}`.trim() }
  };
}

/** The heat gauge (30 points), with what the chosen weapons would add. Null for units that don't track heat. */
export function heatGauge(actor, adding = 0) {
  // A ship's sinks take so much a turn, and her bays can't make more.
  if (isShip(actor)) { const heat = shipTurn(actor).heat, sinks = shipSinks(actor); return { ship: true, heat, sinks, adding, at: pct(heat, sinks), add: pct(Math.min(adding, Math.max(0, sinks - heat)), sinks), level: heat + adding > sinks ? 'red' : 'green', over: heat + adding > sinks }; }
  if (!['mech', 'aerospace_fighter', 'small_craft'].includes(actor?.type)) return null;
  // Now, what this turn has made so far, what the chosen weapons would add; and what is left once the sinks have done their part.
  const t = actor.type === 'mech' ? turnHeat(actor) : aeroTurnHeat(actor), heat = num(actor.system?.heat?.value), sinks = t.sinks + num(t.water), made = t.made, gross = heat + made + adding, net = Math.max(0, gross - sinks), part = (v) => Math.max(0, Math.min(30, v));
  return {
    heat, sinks, adding, made, gross, net, busy: made + adding > 0, over: net >= 14, at: pct(heat, 30), move: made ? t.move : 0, rest: made - (made ? t.move : 0) + adding, move_w: pct(part(heat + (made ? t.move : 0)) - part(heat), 30), made_at: pct(part(heat + (made ? t.move : 0)), 30), made_w: pct(part(heat + made) - part(heat + (made ? t.move : 0)), 30), add_at: pct(part(heat + made), 30), add: pct(part(gross) - part(heat + made), 30), netAt: pct(part(net), 30),
    level: heat >= 19 ? 'red' : heat >= 14 ? 'orange' : heat >= 5 ? 'amber' : 'green', shutdown: pct(14, 30), why: [t.move && `moving ${t.move}`, t.weapons && `weapons fired ${t.weapons}`, t.engine && `engine and faults ${t.engine}`, t.external && `enemy fire ${t.external}`, t.stealth && `stealth ${t.stealth}`].filter(made ? Boolean : () => false).join(', ')
  };
}

/** The weapon rows: name, place, range, heat, rounds, and the number needed against the target. */
export function weaponRows(actor, chosen = new Set()) {
  if (isShip(actor)) return shipRows(actor, chosen);
  const toHit = weaponToHitPreview(actor);
  return unitWeapons(actor).map(w => {
    const why = isArtillery(w) ? 'Use Artillery… on the sheet' : weaponBlock(actor, w), hit = toHit[w.id];
    const r = [w.rangeS ?? w.short, w.rangeM ?? w.medium, w.rangeL ?? w.long].map(num);
    return { id: w.id, name: w.name || 'Weapon', place: placeOf(w.location || w.arc), where: w.location || w.arc || '', range: r.some(Boolean) ? r.join('/') : '', heat: num(w.heat), rounds: usesAmmo(w) ? num(w.ammo) : null,
      hit: why ? '' : hit?.text ?? '', bad: !!hit?.oor, title: `${[r.some(Boolean) ? `Range ${r.join('/')}` : '', num(w.heat) ? `heat ${num(w.heat)}` : '', usesAmmo(w) ? `${num(w.ammo)} rounds` : ''].filter(Boolean).join(', ')}. ${why || hit?.title || 'Target a unit (T) to see what it needs to hit'}`, off: !!why, on: !why && chosen.has(w.id) };
  });
}

/** A ship's weapon bays: the same, with the bracket they reach for a range. */
function shipRows(actor, chosen) {
  const toHit = bayHits(actor);
  return (actor.system.weapons ?? []).map(b => {
    const why = bayBlock(actor, b), hit = toHit[b.id], reach = reachOf(b), { volleys } = volleyOf(b), most = reach ? attackValue(b, 'short') * (b.capital ? 10 : 1) : 0, where = arcLabel(actor, b.arc);
    return { id: b.id, name: b.name || 'Weapon bay', place: where.split(/[\s-]+/).map(w => w[0]).join('').toUpperCase().slice(0, 3), where, range: reach, heat: num(b.heat), rounds: volleys === Infinity ? null : volleys, hit: why ? '' : hit?.text ?? '', bad: !!hit?.oor,
      title: `${b.name}. ${[where, most ? `${most} damage at short range` : '', reach ? `reaches ${reach} range` : ''].filter(Boolean).join(', ')}. ${why ? `${why[0].toUpperCase()}${why.slice(1)}` : hit?.title || 'Target a craft to see what it needs to hit'}`, off: !!why, on: !why && chosen.has(b.id) };
  }).sort((a, b) => rank(a) - rank(b));
}
/** Those that can hit the target first, those that can't fire last. */
const rank = (w) => w.off ? 2 : w.hit && !w.bad ? 0 : 1;

/** Condition words for a unit: Prone, Shut Down … (its owner also sees pending rolls). */
const states = (actor) => {
  const on = desiredStatuses(actor);
  return [...(on.dead ? ['Destroyed'] : []), ...UNIT_STATUSES.filter(s => on[s.id] && (s.id !== 'mfPSR' || actor.isOwner)).map(s => s.name)];
};

/** How it flies. (There is no altitude in space.) */
const flightOf = (actor) => `${airBattle().on && inSpace(actor) ? 'Velocity' : `Altitude ${altitudeOf(actor)}, velocity`} ${num(actor.system.flight?.velocity)}`;

/** What a player may see of a token's unit. */
export function readout(token) {
  const actor = token.actor, own = !!actor.isOwner, read = mayRead(actor), doll = read ? unitDoll(actor) : null, mv = OWN.has(actor.type) ? movedThisTurn(actor) : null;
  const up = flies(actor) && !landed(actor), scene = token.document.parent ?? canvas.scene, regions = up || token.air ? [] : terrainRegions(scene), hex = regions.length ? hexAt(tokenCenter(token.document), regions) : null;
  const name = mv && MOVE_MODES.find(m => m.key === mv.mode);
  return {
    name: token.document.name || actor.name, own, unread: !read,
    front: dollSVG(doll, { numbers: own }), rear: doll?.rear ? dollSVG(doll, { numbers: own, rear: true }) : '',
    worst: worstOf(doll, 3, { numbers: own }), sound: !!doll && !worstOf(doll, 1).length, states: read ? states(actor) : [],
    moved: up ? flightOf(actor) : mv ? mv.mp || mv.modeSet ? `${actor.type === 'ground_vehicle' ? name?.vlabel : name?.label} ${mv.hexes} hex${mv.hexes === 1 ? '' : 'es'}` : 'Hasn\'t moved' : '',
    ground: hex ? describeHex(hex) : ''
  };
}

const ROW = 26, LEAST = { w: 640, h: 146 }, NARROW = 950, USUAL = 1290; // px: a weapon's line, the smallest size, where the weapons get a row of their own, the usual width
const FOOT = 8, isMoved = (size) => size?.t !== undefined || size?.b !== undefined; // px: how far it usually is from the window's foot

/* ------------------------------------------------------------------ */
/*  The bar                                                             */
/* ------------------------------------------------------------------ */

/** Out of phase a player is told no and the GM asked. */
async function inPhase(actor, phase) {
  const why = phaseBlock(actor, phase);
  if (!why) return true;
  if (!game.user.isGM) { ui.notifications.warn(why); return false; }
  return !!await foundry.applications.api.DialogV2.confirm({ window: { title: 'Out of phase' }, content: `<p>${foundry.utils.escapeHTML(why)}</p><p>Do it anyway?</p>`, rejectClose: false });
}

class CombatHud {
  #el = null; #body = null; #drag = null; #count = 0; #most = Infinity; #unit = null; #who = ''; #seen = ''; #forced = null; #timer = 0; #run = 0; #choices = new Map(); #waiting = false; #aim = null; #point = '';

  /** The units on the scene that this user owns (for a GM: all of them), and those they fly on the air map without a token here; those in the encounter first. */
  units() {
    const fighting = new Set([...(game.combat?.combatants ?? [])].map(c => c.tokenId)), name = (t) => t.document.name || t.actor.name, first = (t) => !!t.air || fighting.has(t.document.id);
    const here = (canvas?.tokens?.placeables ?? []).filter(t => isUnit(t) && t.actor.isOwner), known = new Set(here.map(t => t.actor.uuid));
    const away = game.combat ? airUnits(game.combat).filter(u => u.actor.isOwner && isUnit(u) && !known.has(u.actor.uuid)).map(pieceOf) : [];
    return [...here, ...away].sort((a, b) => first(b) - first(a) || name(a).localeCompare(name(b)));
  }
  /** Bring one up, unless the bar is pinned: whoever is being flown on the air map. */
  show(actor) {
    if (get("hudPinned", false)) return;
    const t = this.units().find(x => x.actor.uuid === actor?.uuid);
    if (t) { this.#unit = t.document.id; this.#who = t.actor.uuid; this.refresh(); }
  }

  /** The Fire window has these weapons ticked, for so much heat (null: it is closed). */
  aim(actor, ids, heat) { this.#aim = ids ? { uuid: actor.uuid, ids: new Set(ids), heat } : null; this.refresh(); }

  /** Shown: while an encounter runs, unless this user has switched it on or off. */
  get wanted() {
    const mode = get("combatHud", "auto");
    return this.#forced ?? (mode === "always" || (mode === "auto" && !!game.combat?.started));
  }
  get shown() { return !!this.#el; }

  toggle() {
    this.#forced = !this.shown;
    if (this.#forced && !this.units().length) { ui.notifications.info(game.user.isGM ? "The command bar has no unit to show: select one, or start an encounter." : "None of your units is on this scene."); this.#forced = null; return; }
    this.refresh();
  }

  /** The unit in the bar: the one selected last, unless the bar is pinned to one. */
  token() {
    const units = this.units(), pinned = get("hudPinned", false), selected = controlled().filter(t => units.includes(t));
    // A token counts when it is newly selected: one that has been all along doesn't take the bar from a craft picked on the air map.
    const one = selected.length === 1 ? selected[0].document.id : '';
    if (!pinned && one && one !== this.#seen) this.#unit = one;
    this.#seen = one;
    // (a craft's token over the battle map comes and goes)
    const t = units.find(x => x.document.id === this.#unit) ?? units.find(x => x.actor.uuid === this.#who && flies(x.actor)) ?? selected[0] ?? units[0] ?? null;
    this.#unit = t?.document.id ?? null;
    this.#who = t?.actor.uuid ?? '';
    return t;
  }

  refresh() { clearTimeout(this.#timer); this.#timer = setTimeout(() => this.draw().catch(err => console.error("mech-foundry | command bar", err)), 60); }

  async draw() {
    const token = canvas?.ready && this.wanted ? this.token() : null;
    if (!token) { this.#remove(); ranges.clear(); return; }
    // Not while a list is open in it: that would close it.
    if (this.#drag || (this.#el?.contains(document.activeElement) && document.activeElement.tagName === 'SELECT')) { this.#waiting = true; return; }
    const context = this.context(token), run = ++this.#run, html = await render('command-bar', context);
    if (this.#drag) this.#waiting = true;
    if (run !== this.#run || !this.wanted || this.#drag) return;
    const scroll = this.#el?.querySelector('.mf-hud-weapons')?.scrollTop ?? 0;
    if (!this.#el) {
      this.#el = Object.assign(document.createElement('section'), { id: 'mf-hud', className: 'mf-hud' });
      this.#el.setAttribute('aria-label', 'Command bar');
      this.#body = Object.assign(document.createElement('div'), { className: 'mf-hud-body' });
      this.#el.append(this.#body, ...['w', 'e', 'n', 'nw', 'ne'].map(edge => Object.assign(document.createElement('div'), { className: `mf-hud-edge ${edge}`, title: 'Drag to resize; double-click for the usual size' })));
      document.body.append(this.#el);
      this.#listen(this.#el);
      this.#dragging(this.#el);
    }
    this.#el.classList.toggle('folded', get("hudFolded", false));
    this.#body.innerHTML = html;
    this.#count = context.weapons.length;
    this.#reach();
    this.#most = isShip(token.actor) ? 8 : Infinity; // (a ship's many bays take a second column, or scroll, before they take half the screen)
    this.place();
    const list = this.#el.querySelector('.mf-hud-weapons');
    if (list) list.scrollTop = scroll;
  }

  context(token) {
    const actor = token.actor, key = token.document.id, chosen = this.#choices.get(keyOf(token)) ?? new Set(), weapons = weaponRows(actor, chosen);
    const aim = this.#aim?.uuid === actor.uuid ? this.#aim : null, picked = weapons.filter(w => w.on), heat = aim ? aim.heat : picked.reduce((t, w) => t + w.heat, 0), prey = airTarget(actor), target = prey ? airToken(prey) : [...(game.user.targets ?? [])][0] ?? null, units = this.units(), inAir = !!airState(actor);
    let foe = null;
    if (prey) {
      const seen = readout(target), shot = airShot(actor, prey);
      foe = { ...seen, worst: seen.worst.slice(0, 2), ground: '', moved: flightOf(prey), far: shot ? `${shot.range} hexes, its ${{ front: 'nose', rear: 'tail', left: 'left side', right: 'right side' }[shot.side]}` : '' };
    } else if (target?.actor && target !== token) {
      const m = token.center && target.center ? measureMeters([token.center, target.center])?.meters : 0;
      const seen = readout(target);
      foe = { ...seen, worst: seen.worst.slice(0, 2), far: [m ? `${Math.round(m)} m` : '', token.center && target.center ? `${measureHexes(token, target)} hexes` : ''].filter(Boolean).join(' · '), aim: aimsAt(actor, target.actor) };
    }
    // Over the battle map in the Weapon Attack Phase: its attacks on the ground.
    const over = airBattle().mode === 'fly' && airState(actor)?.over && game.combat?.phaseName === 'Weapon Attack', runs = over ? [...(rounded(actor) ? [] : [['strafe', 'Strafe']]), ['strike', 'Strike'], ...(isShip(actor) ? [] : [['bomb', 'Bomb'], ['dive', 'Dive']])].map(([type, label]) => ({ type, label, why: runBlock(actor, type) })) : null;
    return {
      runs, craft: flies(actor) && !landed(actor), space: airBattle().on && inSpace(actor),
      unit: { ...readout(token), id: key }, units: units.map(t => ({ id: t.document.id, name: t.document.name || t.actor.name, on: t.document.id === key })),
      move: moveGauge(actor), heat: heatGauge(actor, heat), weapons, picked: picked.length, adding: heat, physical: ['mech', 'ground_vehicle', 'protomech'].includes(actor.type), foe, air: inAir || (flies(actor) && !landed(actor)),
      // Held to the phases like the buttons on the sheet: players can't, the GM is asked.
      fireWhy: phaseBlock(actor, 'Weapon Attack'), hitWhy: phaseBlock(actor, 'Physical Attack'), held: !game.user.isGM,
      acts: barActions(actor, token), order: orderRow(actor, token), ranges: ranges.on, terrain: terrainView.on,
      more: Math.max(0, (game.user.targets?.size ?? 0) - 1), cards: cardMode() === 'on', cardTip: game.user.isGM ? 'Cards over the units you select, and over the one you point at' : cardMode() === 'on' ? 'Cards over your own units: on. Click to see them only while pointing at a unit' : 'Cards over your own units: only while you point at them. Click to keep them up', pinned: get("hudPinned", false), folded: get("hudFolded", false)
    };
  }

  #listen(el) {
    const choices = () => { const t = this.token(), id = keyOf(t); if (!this.#choices.has(id)) this.#choices.set(id, new Set()); return this.#choices.get(id); };
    el.addEventListener('change', (ev) => {
      const { hud, id } = ev.target.dataset;
      if (hud === 'unit') { this.#unit = ev.target.value; ev.target.blur(); const t = this.units().find(x => x.document.id === this.#unit); if (t?.air) { if (AirMap.open) AirMap.instance.pick(t.actor); } else if (!get("hudPinned", false)) t?.control?.({ releaseOthers: true }); this.refresh(); }
      if (hud === 'order' || hud === 'whom') { ev.target.blur(); const t = this.token(); if (t) orderAct(t, hud, ev.target.value).then(() => this.refresh()); return; }
      if (hud === 'weapon') { choices()[ev.target.checked ? 'add' : 'delete'](id); this.refresh(); }
    });
    // The weapon the mouse is over, for its range on the map.
    for (const type of ['mouseover', 'mouseleave']) el.addEventListener(type, (ev) => { const id = type === 'mouseleave' ? '' : ev.target.closest('.mf-hud-weapons label')?.querySelector('[data-id]')?.dataset.id ?? ''; if (id !== this.#point) { this.#point = id; this.#reach(); } });
    el.addEventListener('focusout', () => { if (this.#waiting) { this.#waiting = false; this.refresh(); } });
    el.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-hud]');
      if (!b || b.disabled) return;
      const token = this.token(), actor = token?.actor;
      switch (b.dataset.hud) {
        case 'cards': await set("hudTokenCards", cardMode() !== 'on' ? 'on' : game.user.isGM ? 'off' : 'hover'); cards.refresh(); break;
        case 'ranges': ranges.toggle(); break;
        case 'terrain': terrainView.toggle(); break;
        case 'act': { const act = barActions(actor, token).find(x => x.key === b.dataset.act); if (!act || (act.phase && !await inPhase(actor, act.phase))) break; if (act.why) { ui.notifications.warn(act.why); break; } await act.run(); break; }
        case 'manual': case 'automated': case 'place': case 'carryon': await orderAct(token, b.dataset.hud); break;
        case 'orders': await askGroundOrders(); break;
        case 'pin': await set("hudPinned", !get("hudPinned", false)); break;
        case 'fold': await set("hudFolded", !get("hudFolded", false)); break;
        case 'close': this.toggle(); ui.notifications.info("Command bar off. Bring it back with the gauge button in the token controls, or Shift+B."); return;
        case 'all': { const c = choices(), open = weaponRows(actor).filter(w => !w.off), sure = isShip(actor) ? open.filter(w => w.hit && !w.bad) : [], free = sure.length ? sure : open; if (isShip(actor) ? c.size : free.every(w => c.has(w.id))) { c.clear(); break; } let room = isShip(actor) ? shipSinks(actor) - shipTurn(actor).heat : Infinity; for (const w of free) if (w.heat <= room) { c.add(w.id); room -= w.heat; } break; } // (a ship's: those that can hit, as many as her sinks take)
        case 'sheet': actor.sheet.render(true); return;
        case 'find': if (token.air) { openAirMap(actor); return; } globalThis.canvas.animatePan?.({ x: token.center.x, y: token.center.y, duration: 250 }); return;
        case 'fire': {
          // The Fire window opens with them checked; weapons that can no longer fire are left out.
          if (!await inPhase(actor, 'Weapon Attack')) return;
          const ids = weaponRows(actor, choices()).filter(w => w.on).map(w => w.id), before = shots(actor);
          if (isShip(actor)) { await openShipFire(actor, ids); break; }
          await fireWeapons(actor, ids);
          if (airState(actor)) await AirMap.instance.fired(actor, before);
          break;
        }
        case 'run': await AirMap.instance.attack(actor, b.dataset.type, weaponRows(actor, choices()).filter(w => w.on).map(w => w.id)); break;
        case 'air': openAirMap(actor); return;
        case 'physical': if (await inPhase(actor, 'Physical Attack')) await physicalAttack(actor); break;
      }
      this.refresh();
    });
  }

  /** How far the unit in the bar can fire, on the map. */
  #reach() { const token = this.shown ? this.token() : null, aim = this.#aim?.uuid === token?.actor?.uuid ? this.#aim?.ids : null; ranges.draw(token?.air ? null : token, this.#point ? new Set([this.#point]) : aim ?? (token ? this.#choices.get(keyOf(token)) : null) ?? null); }

  /** The room it has: from the players' list to the sidebar; once moved, from the window's edge to the sidebar. */
  #room(moved = false) {
    const box = (id) => { const r = document.getElementById(id)?.getBoundingClientRect(); return r && r.width && r.height ? r : null; }, W = window.innerWidth, H = window.innerHeight;
    const players = box('players'), side = box('sidebar');
    return { left: moved ? 4 : players && players.right < W * 0.4 && players.bottom > H - 260 ? players.right + 8 : 10, right: Math.min(side && side.left > W * 0.5 ? side.left - 8 : W - 10, (panelsLeft() ?? W) - 8) };
  }

  /**
   * Size and place it, between the players' list and the sidebar. Unless this
   * user has dragged it to a size of their own it is as wide as its panels need
   * and high enough for every weapon in one column. What room there is less, or
   * more, the weapon panel takes: it hides details, then takes a second column
   * if it is too low for one, and scrolls when neither helps.
   */
  place() {
    if (!this.#el) return;
    const own = this.#drag ?? get("hudSize", {}) ?? {}, H = window.innerHeight, { left: L, right: R } = this.#room(isMoved(own)), room = Math.max(300, R - L), folded = this.#el.classList.contains('folded');
    const limit = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));
    const list = Math.min(this.#count, this.#most) * ROW + 16, most = Math.max(150, H * 0.5), width = Math.round(own.w ? limit(own.w, Math.min(LEAST.w, room), room) : Math.min(room, USUAL));
    const narrow = width < NARROW, least = narrow ? 252 : LEAST.h, high = Math.round(limit(own.h ?? (narrow ? 140 + Math.min(list, 160) : Math.min(list, most)), least, H - 110));
    const x = Math.round(limit(own.x ?? (L + R - width) / 2, L, R - width));
    // The weapons give way first. The gauges help a little, and the dolls, which can't get much smaller, come last.
    const gauge = narrow ? 0 : Math.round(limit(200 - (USUAL - width) / 2, 150, 200)), doll = narrow ? 96 : Math.round(limit((width - gauge - 278 - 200) / 3.24, 98, 116));
    Object.assign(this.#el.style, { left: `${x}px`, width: `${width}px` });
    this.#el.style.setProperty('--mf-hud-high', `${high}px`);
    this.#el.style.setProperty('--mf-hud-doll', `${doll}px`);
    this.#el.style.setProperty('--mf-hud-gauge', `${gauge}px`);
    this.#el.classList.toggle('narrow', narrow);
    this.#el.classList.toggle('snug', narrow ? width < 730 : gauge < 192);
    // In the upper half of the window its header keeps its place, in the lower half its foot does: so it folds towards the nearer side.
    const tall = this.#el.offsetHeight, foot = Math.round(limit(own.t !== undefined ? H - own.t - tall : own.b ?? FOOT, 4, H - tall - 4));
    this.#el.style.bottom = `${foot}px`;
    document.body.classList.toggle('mf-hud-on', foot < 90); // it takes the hotbar's place only while it is there
    const weapons = this.#el.querySelector('.mf-hud-weapons');
    if (folded || !weapons || !this.#count) return;
    const wide = weapons.clientWidth - 12, rows = Math.max(1, Math.floor((weapons.clientHeight - 12) / ROW)), columns = Math.min(Math.ceil(this.#count / rows), Math.max(1, Math.floor(wide / 285)));
    weapons.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    weapons.style.gridTemplateRows = `repeat(${Math.ceil(this.#count / columns)}, ${ROW - 1}px)`;
    const each = wide / columns;
    weapons.classList.toggle('slim', each < 360);
    weapons.classList.toggle('bare', each < 270);
  }

  /** Its header moves it, its edges and upper corners size it; place and size are this user's own. */
  #dragging(el) {
    const GRIP = '.mf-hud-top', keep = (size) => set("hudSize", Object.fromEntries(Object.entries(size).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => [k, Math.round(v)])));
    const grip = (ev) => ev.target.closest(GRIP) && !ev.target.closest('button, select, a, input');
    el.addEventListener('pointerdown', (ev) => {
      const edge = ev.target.closest('.mf-hud-edge');
      if (ev.button !== 0 || !(edge || grip(ev))) return;
      ev.preventDefault();
      if (document.activeElement?.tagName === 'SELECT' && el.contains(document.activeElement)) document.activeElement.blur();
      const r = el.getBoundingClientRect(), high = el.querySelector('.mf-hud-row')?.getBoundingClientRect().height, stored = get("hudSize", {}) ?? {}, H = window.innerHeight;
      const at = edge?.className.split(' ').pop() ?? '', is = (d) => at.includes(d), room = this.#room(!edge || isMoved(stored));
      const limit = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));
      const move = (e) => {
        const dx = e.clientX - ev.clientX, dy = e.clientY - ev.clientY, size = { ...stored, ...this.#drag };
        if (Math.abs(dx) + Math.abs(dy) < 4 && !this.#drag) return;
        if (!edge) {
          const top = limit(r.top + dy, 4, H - r.height - 4), foot = H - top - r.height;
          delete size.t; delete size.b;
          size.x = limit(r.left + dx, room.left, room.right - r.width);
          if (top + r.height / 2 < H / 2) size.t = top;
          else size.b = foot < 24 ? FOOT : foot; // near the foot of the window it snaps to its usual height
        }
        // A dragged edge stops where the room does; the others stay put.
        if (is('e')) Object.assign(size, { x: r.left, w: Math.max(LEAST.w, Math.min(room.right - r.left, r.width + dx)) });
        if (is('w')) { const w = Math.max(LEAST.w, Math.min(r.right - room.left, r.width - dx)); Object.assign(size, { x: r.right - w, w }); }
        if (is('n') && high) {
          size.h = limit(high - dy, LEAST.h, high + r.top - 4);
          if (size.t !== undefined) size.t = r.top + high - size.h;
        }
        this.#drag = size;
        el.classList.toggle('moving', !edge);
        this.place();
      };
      const up = async () => {
        for (const type of ['pointermove', 'pointerup', 'pointercancel']) window.removeEventListener(type, type === 'pointermove' ? move : up);
        const size = this.#drag;
        this.#drag = null;
        el.classList.remove('moving');
        if (size) await keep(size);
        if (this.#waiting) { this.#waiting = false; this.refresh(); }
      };
      window.addEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, up);
    });
    // A double click undoes it: on an edge the size, on the header the place.
    el.addEventListener('dblclick', (ev) => {
      const { x, t, b, w, h } = get("hudSize", {}) ?? {};
      if (ev.target.closest('.mf-hud-edge')) keep(isMoved({ t, b }) ? { x, t, b } : {});
      else if (grip(ev)) keep({ w, h });
    });
  }

  #remove() {
    this.#run++;
    this.#el?.remove();
    this.#el = this.#body = this.#drag = null;
    document.body.classList.remove('mf-hud-on');
  }
}
export const hud = new CombatHud();

/* ------------------------------------------------------------------ */
/*  Reference cards over tokens                                         */
/* ------------------------------------------------------------------ */

/** on: a player's own units always (a GM's selected ones), and the one pointed at; hover: only the one pointed at; off: none. Left to itself: on for players, off for a GM. */
const cardMode = () => { const how = get("hudTokenCards", "auto"); return ["on", "hover", "off"].includes(how) ? how : game.user.isGM ? "off" : "on"; };

class ReferenceCards {
  #cards = new Map(); #frame = 0; #timer = 0; #hover = null;

  #kept = new Set(); // ids of other units' tokens whose cards this player keeps up
  /**
   * The one under the mouse, the other side's units this player keeps up (a click on them, or Shift+C), and their own, if they want these always. For a GM, whose they all are:
   * those selected, and the one under the mouse.
   */
  tokens() {
    const how = cardMode(), all = canvas?.tokens?.placeables ?? [];
    if (how === "off" || !(hud.shown || (!game.user.isGM && game.combat?.started))) return [];
    const seen = (t) => t && !t.destroyed && t.visible !== false && unitDoll(t.actor);
    const own = how !== "on" ? [] : game.user.isGM ? controlled() : all.filter(t => t.actor?.isOwner && isUnit(t));
    return [...new Set([...(this.#hover ? [this.#hover] : []), ...all.filter(t => this.kept(t)), ...own])].filter(seen).slice(0, 16);
  }
  /** Is this card kept up? */
  kept(token) { return this.#kept.has(token?.document?.id) && !token.actor?.isOwner; }
  /** Keep the card of the unit under the mouse, or let it go again. Their own are there or not by the button. */
  keep(token = this.#hover) {
    if (!token?.actor || token.actor.isOwner || cardMode() === "off" || !unitDoll(token.actor)) return false;
    const id = token.document.id;
    if (!this.#kept.delete(id)) this.#kept.add(id);
    this.refresh();
    return true;
  }
  letGo() { this.#kept.clear(); this.refresh(); }
  /** A plain click on a unit that isn't the player's, which Foundry itself has no use for. */
  watchClicks() {
    let down = null;
    const plain = (ev) => ev.button === 0 && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey && ev.target?.tagName === 'CANVAS' && canvas?.tokens?.active !== false && ["select", undefined].includes(game.activeTool);
    window.addEventListener("pointerdown", (ev) => { down = plain(ev) && this.#hover ? { token: this.#hover, x: ev.clientX, y: ev.clientY } : null; }, { capture: true });
    window.addEventListener("pointerup", (ev) => { const d = down; down = null; if (d && plain(ev) && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6 && this.#hover === d.token) this.keep(d.token); }, { capture: true });
  }

  hover(token, over) { this.#hover = over ? token : this.#hover === token ? null : this.#hover; this.refresh(); }
  refresh() { clearTimeout(this.#timer); this.#timer = setTimeout(() => this.draw().catch(err => console.error("mech-foundry | reference cards", err)), 60); }

  async draw() {
    const now = this.tokens(), ids = new Set(now.map(t => t.document.id));
    for (const [id, c] of this.#cards) if (!ids.has(id)) { c.el.remove(); this.#cards.delete(id); }
    for (const token of now) {
      const id = token.document.id, own = token.actor.isOwner;
      const html = await render('token-card', { ...readout(token), kept: this.kept(token), move: own ? moveGauge(token.actor) : null, heat: own ? heatGauge(token.actor) : null });
      if (!this.tokens().includes(token)) continue;
      let c = this.#cards.get(id);
      if (!c) {
        c = { el: Object.assign(document.createElement('div'), { className: 'mf-token-card' }) };
        document.body.append(c.el);
        this.#cards.set(id, c);
      }
      c.token = token;
      c.el.innerHTML = html;
    }
    if (this.#cards.size && !this.#frame) this.#follow();
  }

  /** Keep each card over its token while the map or the token moves. */
  #follow() {
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      const placed = [];
      for (const [id, { el, token }] of this.#cards) {
        if (token.destroyed || !canvas?.ready) { el.remove(); this.#cards.delete(id); continue; }
        const top = canvas.clientCoordinatesFromCanvas({ x: token.center.x, y: token.center.y - token.h / 2 }), low = canvas.clientCoordinatesFromCanvas({ x: token.center.x, y: token.center.y + token.h / 2 });
        const w = el.offsetWidth, h = el.offsetHeight, x = Math.max(4, Math.min(window.innerWidth - w - 4, Math.round(top.x - w / 2)));
        // Over the token, or under it at the top of the screen; past the cards already there.
        const clash = (y) => placed.find(p => x < p.x + p.w + 4 && p.x < x + w + 4 && y < p.y + p.h + 4 && p.y < y + h + 4);
        let y = Math.round(top.y - h - 12), hit;
        for (let i = 0; i < 12 && y >= 4 && (hit = clash(y)); i++) y = hit.y - h - 4;
        if (y < 4) { y = Math.round(low.y + 12); for (let i = 0; i < 12 && (hit = clash(y)); i++) y = hit.y + hit.h + 4; }
        placed.push({ x, y, w, h });
        const pos = `translate(${x}px, ${y}px)`;
        if (el.style.transform !== pos) el.style.transform = pos;
      }
      if (this.#cards.size) this.#follow();
    });
  }
}
export const cards = new ReferenceCards();

/* ------------------------------------------------------------------ */
/*  Settings, keys and hooks                                            */
/* ------------------------------------------------------------------ */

const refresh = () => { hud.refresh(); cards.refresh(); };

/** During init. */
export function registerHudSettings() {
  const reg = (key, o) => game.settings.register("mech-foundry", key, { ...o, onChange: refresh });
  reg("combatHud", { name: "MECHFOUNDRY.SettingHud", hint: "MECHFOUNDRY.SettingHudHint", scope: "client", config: true, type: String, default: "auto",
    choices: { auto: "MECHFOUNDRY.SettingHudAuto", always: "MECHFOUNDRY.SettingHudAlways", off: "MECHFOUNDRY.SettingHudOff" } });
  reg("hudCondition", { name: "MECHFOUNDRY.SettingHudCondition", hint: "MECHFOUNDRY.SettingHudConditionHint", scope: "world", config: true, type: Boolean, default: true });
  reg("hudTokenCards", { name: "MECHFOUNDRY.SettingCards", hint: "MECHFOUNDRY.SettingCardsHint", scope: "client", config: true, type: String, default: "auto",
    choices: { auto: "MECHFOUNDRY.SettingCardsAuto", on: "MECHFOUNDRY.SettingCardsOn", hover: "MECHFOUNDRY.SettingCardsHover", off: "MECHFOUNDRY.SettingCardsOff" } });
  for (const key of ["hudPinned", "hudFolded"]) reg(key, { scope: "client", config: false, type: Boolean, default: false });
  reg("hudSize", { scope: "client", config: false, type: Object, default: {} });
  registerOverlayKeys(refresh);
  game.keybindings.register("mech-foundry", "keepCard", { name: "MECHFOUNDRY.KeyKeepCard", hint: "MECHFOUNDRY.KeyKeepCardHint", editable: [{ key: "KeyC", modifiers: ["Shift"] }], onDown: () => cards.keep(), precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY });
  game.keybindings.register("mech-foundry", "toggleHud", { name: "MECHFOUNDRY.SettingHud", editable: [{ key: "KeyB", modifiers: ["Shift"] }], onDown: () => { hud.toggle(); cards.refresh(); return true; }, precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL });
}

export function registerCombatHud() {
  registerOverlays(refresh);
  Hooks.on("mechFoundryAim", (actor, ids, heat) => hud.aim(actor, ids, heat));
  Hooks.on("updateCombatant", refresh);
  Hooks.on("mechFoundryPanels", () => hud.place());
  for (const name of ["controlToken", "canvasReady", "createToken", "deleteToken", "updateToken", "createCombat", "updateCombat", "deleteCombat", "createCombatant", "deleteCombatant"]) Hooks.on(name, refresh);
  Hooks.on("targetToken", (user) => { if (user === game.user) refresh(); });
  Hooks.on("canvasTearDown", () => { cards.letGo(); refresh(); });
  Hooks.on("deleteCombat", () => cards.letGo());
  Hooks.on("hoverToken", (token, over) => cards.hover(token, over));
  onUnitUpdate(refresh);
  for (const name of ["collapseSidebar", "renderPlayers", "renderSidebar"]) Hooks.on(name, () => { hud.place(); setTimeout(() => hud.place(), 400); }); // (they slide)
  Hooks.once("ready", () => { cards.watchClicks(); window.addEventListener("resize", () => hud.place()); refresh(); });
  Hooks.on("getSceneControlButtons", (controls) => {
    const tools = controls?.tokens?.tools;
    if (!tools) return;
    tools.mfHud = { name: "mfHud", title: "MECHFOUNDRY.HudToggle", icon: "fa-solid fa-gauge-high", order: Object.keys(tools).length, button: true, onChange: () => { hud.toggle(); cards.refresh(); } };
  });
}
