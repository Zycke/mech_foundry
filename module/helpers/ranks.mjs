/**
 * Infantry on the MTOE and its actors (platoons, battle armor squads), kept the same from both sides.
 *
 * An actor stands for the people of the MTOE unit it is in, or, if its entry there is marked `whole`, for those of all the
 * sub-units too that have no actor of their own. Then:
 *  - every place in its ranks is somebody up, somebody down whom nobody has looked for yet (still "Healthy" by name), a wounded
 *    or a dead one (recorded on the actor, tw-workshop.mjs `lost`);
 *  - people who come, go or change their condition on the MTOE change its troopers (syncRanks);
 *  - troopers changed on its sheet by hand change the people: more come from the reserves, fewer go back there, and who is up
 *    again is healthy again (followRanks). What a battle does shows by numbers until the wounded are looked for;
 *  - a unit's loadout is a platoon's weapons and armor kit; its name and veterancy (Gunnery, Anti-'Mech) follow as well.
 * Writes from the MTOE carry the option `mfRoster`, those back skip syncRanks, so that neither answers the other.
 */
import { blockTree, blockType, living } from "./locations.mjs";
import { veterancy } from "./mtoe.mjs";
import { addPeople, dischargePeople, updateRoster } from "./roster.mjs";
import { ARMOR_KIT_ROWS, INFANTRY_WEAPON_ROWS } from "../data/infantry-weapons.mjs";
import { armorKit, baTroopers, genericPlatoon, infantryWeapon, squadSize } from "./tw-infantry.mjs";
import { recordOf, storeRecord } from "./tw-workshop.mjs";

const num = (v) => Number(v) || 0;
export const TROOPS = ['infantry', 'battle_armor'];
export const isTroops = (actor) => TROOPS.includes(actor?.type);

/* ---------------- Who stands for whom ---------------- */

/** The platoons and squads in an MTOE unit. */
export const troopActors = (box) => (box?.units || []).map(u => game.actors.get(u.actorId)).filter(isTroops);
const wholeUnit = (box) => (box.units || []).some(u => u.whole && isTroops(game.actors.get(u.actorId)));

/** The unit whose actors stand for an infantry unit's people: itself, one above it, or null. */
export function coverOf(boxes, box) {
  if (blockType(box).troop !== 'infantry') return null;
  if (troopActors(box).length) return box;
  const seen = new Set([box.id]);
  for (let up = boxes.find(b => b.id === box.parentId); up && !seen.has(up.id); up = boxes.find(b => b.id === up.parentId)) {
    seen.add(up.id);
    if (troopActors(up).length) return wholeUnit(up) ? up : null;
  }
  return null;
}
/** The units whose people a unit's actors stand for: itself, and those under it if they do for all. */
export const ranksOf = (boxes, box) => !troopActors(box).length ? [] : wholeUnit(box) ? blockTree(boxes, box.id).filter(b => coverOf(boxes, b) === box) : [box];
/** Those people. */
export const peopleOf = (boxes, box) => ranksOf(boxes, box).flatMap(b => b.personnel || []);

/** A platoon's or squad's places, and how many of them are up. */
export const strength = (actor) => actor.type === 'infantry' ? { max: Math.max(0, num(actor.system.troopers?.max)), up: Math.max(0, num(actor.system.troopers?.value)) } : { max: squadSize(actor), up: baTroopers(actor).filter(t => t.alive).length };
/** The most people one can hold: a full platoon of its kind, a squad of six. */
export const roomIn = (actor) => actor.type === 'battle_armor' ? 6 : Math.max(strength(actor).max, genericPlatoon({ ...actor.system, weaponType: 'rifleBallistic' })?.troopers ?? 28);

/** An actor's ranks as a draft to change and then write. */
function draft(actor) {
  const { max, up } = strength(actor), { lost } = recordOf(actor), suits = actor.type === 'battle_armor' ? baTroopers(actor).map(t => ({ damage: t.damage, alive: t.alive, capacity: t.capacity })) : null;
  const d = { actor, max, up, wounded: num(lost.wounded), dead: num(lost.dead), who: [...lost.who], named: [...lost.named], suits, was: '' };
  // (A record of more losses than there are gaps is out of date.)
  d.dead = Math.min(d.dead, max - up); d.wounded = Math.min(d.wounded, max - up - d.dead);
  d.was = JSON.stringify([max, up, lost.wounded, lost.dead, lost.who, lost.named]);
  return d;
}
const open = (d) => d.max - d.up - d.wounded - d.dead;
/** Somebody is up again, in a suit without armor left. */
function rise(d) { d.up++; const s = d.suits?.find(x => !x.alive); if (s) Object.assign(s, { alive: true, damage: s.capacity - 1 }); }
function drop(d) { d.up--; const s = d.suits?.findLast(x => x.alive); if (s) Object.assign(s, { alive: false, damage: s.capacity }); }
/** One place more or fewer: of somebody up, or an empty one. */
function widen(d) { d.max++; d.up++; d.suits?.push({ alive: true, damage: 0, capacity: d.suits[0]?.capacity ?? 1 }); }
function narrow(d, up) {
  // (A squad's size can't be 0: its last place stays, empty.)
  if (d.suits && d.max <= 1) { if (up) drop(d); d.dead++; return; }
  d.max--; if (up) d.up--; const i = d.suits?.findLastIndex(x => x.alive === up) ?? -1; if (i >= 0) d.suits.splice(i, 1); }
async function write(d) {
  if (JSON.stringify([d.max, d.up, d.wounded, d.dead, d.who, d.named]) === d.was) return;
  if (!d.actor.isOwner) return void ui.notifications.warn(`You can't change the troopers on the sheet of ${d.actor.name}.`);
  const record = recordOf(d.actor);
  record.lost = { wounded: d.wounded, dead: d.dead, who: d.who, named: d.named };
  await d.actor.update({ 'flags.mech-foundry.workshop': storeRecord(record), ...(d.suits ? { 'system.squadSize': d.max, 'system.troopers': d.suits.map(s => ({ damage: s.damage })) } : { 'system.troopers.max': d.max, 'system.troopers.value': d.up }) }, { mfRoster: true });
}

/* ---------------- From the MTOE to the actors ---------------- */

const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
const without = (list, id) => { const i = list.indexOf(id); if (i >= 0) list.splice(i, 1); return i >= 0; };

/** Somebody's condition on the MTOE went from `from` to `to`. */
function turn(drafts, id, from, to) {
  if (from === 'Healthy') {
    // Perhaps one of those who are down already.
    const d = drafts.find(x => open(x) > 0) ?? drafts.find(x => x.up > 0);
    if (!d) return;
    if (open(d) <= 0) drop(d);
    if (to === 'Wounded') { d.wounded++; d.who.push(id); } else { d.dead++; d.named.push(id); }
    return;
  }
  let d = drafts.find(x => (from === 'Wounded' ? x.who : x.named).includes(id));
  if (from === 'KIA') {
    if (d) without(d.named, id);
    if (to === 'KIA') return;
    if (d?.dead) d.dead--; else {
      // Not dead after all, but somebody has their place: one more.
      d = drafts.find(x => x.max < roomIn(x.actor));
      if (!d) return;
      widen(d);
      if (to === 'Wounded') { drop(d); d.wounded++; d.who.push(id); }
      return;
    }
  } else if (!d) return; else { without(d.who, id); d.wounded--; }
  if (to === 'Healthy') rise(d); else if (to === 'Wounded') { d.wounded++; d.who.push(id); } else { d.dead++; d.named.push(id); }
}

/** Bring the platoons and squads of a roster in line with what was changed on it. `before`, `after`: the lists of units. */
export async function syncRanks(before, after) {
  for (const box of after) {
    const actors = troopActors(box);
    if (!actors.length) continue;
    const old = before.find(b => b.id === box.id), had = new Set(troopActors(old).map(a => a.id)), fresh = actors.filter(a => !had.has(a.id));
    if (fresh.length) { await enlist(after, box, fresh); continue; }
    const was = new Map(peopleOf(before, old).map(p => [p.id, p.status || 'Healthy'])), is = new Map(peopleOf(after, box).map(p => [p.id, p.status || 'Healthy']));
    const alive = (map) => [...map.values()].filter(s => s !== 'KIA').length;
    if (was.size || is.size) {
      const drafts = actors.map(draft), places = () => sum(drafts, d => d.max), dead = () => sum(drafts, d => d.dead);
      let named = alive(was);
      const full = was.size > 0 && named + dead() >= places(); // everybody in the ranks has a name
      for (const [id, status] of was) {
        const now = is.get(id);
        if (now === status) continue;
        if (now) { turn(drafts, id, status, now); continue; }
        if (status === 'KIA') { for (const d of drafts) without(d.named, id); continue; } // to the memorial: the place stays empty
        named--;
        // One of those without a place, if there are any, takes theirs.
        const hurt = status === 'Wounded' && drafts.find(d => d.who.includes(id)), next = named + dead() >= places();
        if (hurt) { without(hurt.who, id); hurt.wounded--; if (next) rise(hurt); else if (full) narrow(hurt, false); else hurt.dead++; } else if (full && !next) { const d = drafts.findLast(x => x.up > 0 && x.max > 1) ?? drafts.findLast(x => x.up > 0) ?? drafts.findLast(x => open(x) > 0); if (d) narrow(d, d.up > 0); }
      }
      for (const [id, status] of is) {
        if (was.has(id)) continue;
        if (status === 'KIA') { drafts[0].named.push(id); continue; }
        named++;
        const gap = drafts.find(d => d.dead > 0), empty = !gap && named <= places() && drafts.find(d => open(d) > 0), more = !gap && !empty && named + dead() > places() && drafts.find(d => d.max < roomIn(d.actor));
        const d = gap || empty || more;
        if (gap) { gap.dead--; rise(gap); } else if (empty) rise(empty); else if (more) widen(more);
        if (d && status === 'Wounded') turn([d], id, 'Healthy', 'Wounded');
      }
      for (const d of drafts) await write(d);
    }
    await syncNames(before, after, old, box, actors);
  }
}

/** Platoons or squads that were just put in a unit take the number of its people (if it has any), and its equipment or it theirs. */
async function enlist(boxes, box, fresh) {
  const people = peopleOf(boxes, box).filter(p => p.status !== 'KIA');
  if (people.length) {
    const others = troopActors(box).filter(a => !fresh.includes(a)).map(draft);
    let left = people.length + sum(others, d => d.dead) - sum(others, d => d.max);
    const hurt = people.filter(p => p.status === 'Wounded' && !others.some(d => d.who.includes(p.id))).map(p => p.id);
    // Each keeps its size as far as there are people; more than that join the first with room.
    const list = fresh.map(draft), size = list.map(d => { const n = Math.max(0, Math.min(d.max, left)); left -= n; return n; });
    list.forEach((d, i) => { const more = Math.max(0, Math.min(left, roomIn(d.actor) - size[i])); if (size[i]) { size[i] += more; left -= more; } });
    for (const [i, d] of list.entries()) {
      const n = size[i], down = d.max - d.up;
      if (!n) { ui.notifications.warn(`${d.actor.name} has troopers, but its unit has no people left for it: add some from the reserves.`); continue; }
      if (d.max !== n) ui.notifications.info(`${d.actor.name} now has ${n} trooper${n === 1 ? '' : 's'}, like its unit on the MTOE.`);
      Object.assign(d, { wounded: 0, dead: 0, who: [], named: [] });
      while (d.max > n) narrow(d, d.up > 0 && d.max - d.up <= Math.min(down, n));
      while (d.max < n) widen(d);
      while (hurt.length && (open(d) > 0 || d.up > 0)) turn([d], hurt.shift(), 'Healthy', 'Wounded');
      await write(d);
    }
  }
  for (const actor of fresh) if (actor.type === 'infantry' && actor.isOwner && hasGear(box.loadout) && !String(actor.system.arms?.primary ?? '').trim()) await actor.update(gearWrites(actor, box.loadout), { mfRoster: true });
}

/** Name, veterancy and equipment of a unit's actors. */
async function syncNames(before, after, old, box, actors) {
  const from = actorName(before, old), to = actorName(after, box), was = veterancy(old.xp).index, is = veterancy(box.xp).index, gear = JSON.stringify(old.loadout ?? null) !== JSON.stringify(box.loadout ?? null);
  if (from === to && was === is && !gear) return;
  for (const [i, actor] of actors.entries()) {
    if (!actor.isOwner) continue;
    const data = {}, nth = actors.length > 1 ? ` ${i + 1}` : '', crew = actor.system.crew ?? {};
    if (from !== to && actor.name === from + nth) Object.assign(data, { name: to + nth, 'prototypeToken.name': to + nth });
    if (was !== is && !crew.actorId) for (const k of ['gunnery', 'antiMech']) if (num(crew[k]) === SKILL[k][was]) data[`system.crew.${k}`] = SKILL[k][is];
    if (gear && actor.type === 'infantry') Object.assign(data, gearWrites(actor, box.loadout));
    if (Object.keys(data).length) await actor.update(data, { mfRoster: true });
  }
}
/** Gunnery and Anti-'Mech of Green, Regular, Veteran and Elite infantry (Total Warfare p. 40). */
export const SKILL = { gunnery: [5, 4, 3, 2], antiMech: [6, 5, 4, 3] };

/** What a unit's actor is called: its callsign or name, with that of the unit above where several have it. */
export function actorName(boxes, box) {
  const label = (b) => b?.callsign || b?.name || 'Unit', mine = label(box), twins = boxes.filter(b => label(b) === mine);
  if (twins.length < 2) return mine;
  const up = boxes.find(b => b.id === box.parentId), beside = twins.filter(b => (b.parentId || '') === (box.parentId || ''));
  return `${mine}${beside.length > 1 ? ` ${beside.indexOf(box) + 1}` : ''}${up ? `, ${twins.length > beside.length ? actorName(boxes, up) : label(up)}` : ''}`;
}

/* ---------------- Equipment ---------------- */

const words = (t) => String(t ?? '').toLowerCase().replace(/^(is|cl)(?=[a-z]*(flak|ablat|ballist))/, '').split(/[^a-z0-9]+/).filter(w => w && !['the', 'of', 'a', 'infantry', 'armor', 'armour'].includes(w));
const plain = (r) => /\b(std|standard|generic)\b/i.test(r[0]) ? 0 : 1;
/** The row that has all the words of `text`: the standard one, else the shortest. */
const closest = (rows, text) => { const want = words(text); return want.length ? rows.filter(r => { const has = new Set(words(`${r[0]} ${r[1]}`)); return want.every(w => has.has(w) || has.has(w.replace(/s$/, ''))); }).sort((a, b) => plain(a) - plain(b) || a[0].length - b[0].length)[0]?.[0] : null; };
/** A platoon weapon by what somebody wrote, or null. */
export const weaponLike = (text) => infantryWeapon(text) ?? infantryWeapon(closest(INFANTRY_WEAPON_ROWS, text));
/** An armor kit by what somebody wrote ("flak vest"), or null. */
export function kitLike(text) {
  const found = armorKit(text) ?? armorKit(closest(ARMOR_KIT_ROWS, text));
  if (found) return found;
  const has = words(text), rows = ARMOR_KIT_ROWS.filter(r => has.includes(words(r[0])[0]) && !['clothing', 'generic', 'clan', 'free'].includes(words(r[0])[0]));
  return armorKit((rows.find(r => /standard/i.test(r[0])) ?? rows[0])?.[0]);
}
const hasGear = (loadout) => !!String(loadout?.armorType ?? '').trim() || (loadout?.weapons || []).some(w => String(w.name ?? '').trim());
/** What a loadout makes of a platoon: { primary, secondary, perSquad, kit (or null), weaponType, unknown: [names] }. Without a known rifle or the like it is the generic kind closest to it. */
export function gearOf(loadout) {
  const names = (loadout?.weapons || []).map(w => String(w.name ?? '').trim()).filter(Boolean), known = names.map(n => ({ n, w: weaponLike(n) })), support = known.filter(k => k.w?.flags.includes('s')), first = known.find(k => k.w && !k.w.flags.includes('s'))?.w, second = support[0]?.w, all = names.join(' ');
  const weaponType = /\blrm/i.test(all) ? 'lrm' : /\bsrm/i.test(all) ? 'srm' : /flamer/i.test(all) ? 'flamer' : /machine ?gun|\bmg\b/i.test(all) ? 'mg' : /laser|pulse|energy|blazer|needler/i.test(all) ? 'rifleEnergy' : 'rifleBallistic';
  const kit = String(loadout?.armorType ?? '').trim() ? kitLike(loadout.armorType) : null;
  return { primary: first?.name ?? '', secondary: first ? second?.name ?? '' : '', perSquad: first && second ? Math.min(2, support.filter(k => k.w === second).length) : 0, kit, weaponType: first ? 'rifleBallistic' : weaponType,
    unknown: [...known.filter(k => !k.w).map(k => k.n), ...(!kit && String(loadout?.armorType ?? '').trim() ? [loadout.armorType.trim()] : [])] };
}
/** The writes that give a platoon a unit's loadout: only what is really different. */
function gearWrites(actor, loadout) {
  const g = gearOf(loadout), arms = actor.system.arms ?? {}, data = {};
  if ((infantryWeapon(arms.primary)?.name ?? '') !== g.primary) data['system.arms.primary'] = g.primary;
  if ((infantryWeapon(arms.secondary)?.name ?? '') !== g.secondary) Object.assign(data, { 'system.arms.secondary': g.secondary, 'system.arms.perSquad': g.perSquad });
  if (!g.primary && (actor.system.weaponType || 'rifleBallistic') !== g.weaponType) data['system.weaponType'] = g.weaponType;
  if ((armorKit(actor.system.kit?.name)?.name ?? '') !== (g.kit?.name ?? '')) data['system.kit'] = g.kit ? { name: g.kit.name, divisor: g.kit.divisor, encumbering: g.kit.encumbering } : { name: '', divisor: 1, encumbering: false };
  return data;
}

/* ---------------- From the actors to the MTOE ---------------- */

/** Where a platoon or squad is on an MTOE: { company, box }, or null. */
export function unitOf(actor) {
  for (const company of game.actors) if (company.type === 'company') { const box = (company.system.mtoe || []).find(b => (b.units || []).some(u => u.actorId === actor.id)); if (box) return { company, box }; }
  return null;
}
/** What is remembered of an actor before a change of it, for followRanks. */
const snapshot = (actor) => ({ ...strength(actor), name: actor.name, primary: actor.system.arms?.primary ?? '', secondary: num(actor.system.arms?.perSquad) ? actor.system.arms?.secondary ?? '' : '', kit: actor.system.kit?.name ?? '' });

/** A platoon's or squad's sheet was changed: the same on its MTOE unit. `was`: how it was (snapshot). */
export async function followRanks(actor, was) {
  const at = unitOf(actor);
  if (!at?.company.isOwner) return;
  const { company } = at, now = snapshot(actor);
  let short = 0, back = 0, changed = null;
  await updateRoster(company, (roster) => {
    const box = roster.boxes.find(b => b.id === at.box.id), single = troopActors(box).length === 1;
    let touched = false;
    const people = () => peopleOf(roster.boxes, box);
    // (Not for a unit that never had people of its own.)
    const { lost: gone } = recordOf(actor);
    if ((people().length || num(gone.dead)) && (now.max !== was.max || now.up > was.up)) {
      const drafts = troopActors(box).map(draft), mine = drafts.find(d => d.actor === actor), lost = recordOf(actor).lost, named = () => people().filter(p => p.status !== 'KIA').length;
      // Up again: the wounded first, then those who were taken for dead, or others in their place.
      let again = Math.max(0, num(lost.wounded) + num(lost.dead) - (now.max - now.up));
      const cut = now.max < was.max ? was.max - now.max : 0;
      Object.assign(mine, { wounded: num(lost.wounded), dead: num(lost.dead) });
      while (again > 0 && (mine.wounded || mine.dead)) {
        again--;
        const id = mine.wounded ? mine.who.shift() : mine.named.shift(), p = id && people().find(x => x.id === id);
        if (mine.wounded) mine.wounded--; else mine.dead--;
        if (p) Object.assign(p, { status: 'Healthy', hits: 0 });
        else if (now.up > was.up && !cut && !addPeople(roster, box, 1)) short++;
        touched = true;
      }
      const places = sum(drafts, d => d.max), dead = sum(drafts, d => d.dead), over = named() + dead - places;
      if (now.max > was.max && over < 0) { const want = Math.min(now.max - was.max, -over), got = addPeople(roster, box, want); short += want - got; touched ||= got > 0; }
      if (cut && over > 0) {
        const kept = new Set(drafts.flatMap(d => [...d.who, ...d.named])), go = people().filter(p => p.status === 'Healthy' && !kept.has(p.id)).slice(-Math.min(cut, over)).map(p => p.id);
        for (const b of ranksOf(roster.boxes, box)) dischargePeople(roster, b, go);
        back = go.length; touched ||= back > 0;
      }
      changed = mine;
    }
    if (single && now.name !== was.name && now.name !== actorName(roster.boxes, box)) { box.callsign = now.name; touched = true; }
    if (actor.type === 'infantry' && (now.primary !== was.primary || now.secondary !== was.secondary || now.kit !== was.kit)) touched = gearBack(box, was, now) || touched;
    return touched;
  }, { ranks: false });
  if (changed) await write(changed);
  if (short) ui.notifications.warn(`${actor.name} has ${short} more trooper${short === 1 ? '' : 's'} than people on the MTOE: there are no more in the reserves.`);
  if (back) ui.notifications.info(`${back} ${back === 1 ? 'person' : 'people'} of ${actor.name} went back to the reserves.`);
}
/** A platoon's new weapons and kit in its unit's loadout. Whatever else is listed there stays. */
function gearBack(box, was, now) {
  const load = box.loadout ??= { armorType: '', weapons: [] }, before = JSON.stringify(load), same = (a, b) => (weaponLike(a)?.name ?? a) === (weaponLike(b)?.name ?? b);
  load.weapons ??= [];
  for (const k of ['primary', 'secondary']) {
    if (now[k] === was[k]) continue;
    const i = was[k] ? load.weapons.findIndex(w => same(w.name, was[k])) : -1, there = now[k] && load.weapons.some(w => same(w.name, now[k]));
    if (i >= 0 && now[k] && !there) Object.assign(load.weapons[i], { name: now[k], ammoType: '' });
    else if (i >= 0) load.weapons = load.weapons.filter(w => !same(w.name, was[k]));
    else if (now[k] && !there) load.weapons.push({ id: foundry.utils.randomID(), name: now[k], ammoType: '' });
  }
  if (now.kit !== was.kit && (kitLike(load.armorType)?.name ?? '') !== now.kit) load.armorType = now.kit;
  return JSON.stringify(load) !== before;
}

/** Keep MTOE units in step with their platoons' and squads' sheets. The active GM's client does it, else that of whoever made the change. */
export function registerRanks() {
  Hooks.on('preUpdateActor', (actor, _changes, options) => { if (isTroops(actor) && !options.mfRoster && unitOf(actor)) options.mfRanks = snapshot(actor); });
  Hooks.on('updateActor', (actor, _changes, options, userId) => {
    if (!isTroops(actor)) return;
    const gm = game.users.activeGM;
    if (options?.mfRanks && (gm ? gm.id === game.user.id : userId === game.user.id)) followRanks(actor, options.mfRanks);
    // How many are up shows on the MTOE.
    const at = unitOf(actor);
    if (at?.company.sheet?.rendered) at.company.sheet.render(false);
  });
}

/* ---------------- For the MTOE ---------------- */

/** How many of a unit's own people (or of all its actors stand for) no actor stands for yet. */
export function unmustered(boxes, box) {
  if (blockType(box).troop !== 'infantry') return 0;
  const cover = coverOf(boxes, box);
  if (cover && cover !== box) return 0;
  if (!cover) return living(box).length;
  const drafts = troopActors(box).map(draft);
  return Math.max(0, peopleOf(boxes, box).filter(p => p.status !== 'KIA').length + sum(drafts, d => d.dead) - sum(drafts, d => d.max));
}
/** "22 of 28 up, 6 down" of a platoon or squad, for its unit's details. */
export function strengthText(actor) {
  const d = draft(actor), parts = [open(d) && `${open(d)} down, not looked for yet`, d.wounded && `${d.wounded} wounded`, d.dead && `${d.dead} dead`].filter(Boolean);
  return `${d.up} of ${d.max} up${parts.length ? `: ${parts.join(', ')}` : ''}`;
}
