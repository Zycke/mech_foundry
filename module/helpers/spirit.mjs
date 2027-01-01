/**
 * Morale and fatigue of a company (Campaign Operations pp. 216-221), and what a battle does for its people's experience (p. 212).
 *
 * On the company: flag `spirit` { on, morale (1 Unbreakable … 7 Broken), fatigue (points), allegiance: 'merc' | 'house' | 'clan', loyalty: 'fanatical' |
 * 'reliable' | 'questionable', police, kitchen, fought (time of its last battle), next (time of the next weekly check), quiet (weeks without a
 * battle), deserted / mutinied (time of the last), leaving: [{ id, name, why: 'desert' | 'mutiny', gear, boxId, actorId, place, staff, n }], log: [{ t, text }] }.
 *
 * A company actor counts as one company. The modifiers go to dice in the book; here they change the number to roll the other way.
 * Whoever wants to leave is only listed: the GM lets them go, or has them stay.
 */
import { rolled } from "./dice.mjs";
import { kitchensOf } from "./support-gear.mjs";
import { skillSource } from "./tw-skills.mjs";
import { STAFF_TYPES, blockType, companiesOf, companyLocations, departmentType, living } from "./locations.mjs";

const num = (v) => Number(v) || 0, WEEK = 7 * 86400;
/** Morale Ratings (p. 218): dice modifiers in battle and at work, and the numbers for desertion and mutiny. */
export const MORALE = [null, ['Unbreakable', 1, 2, 0, 0], ['Very high', 1, 1, 0, 0], ['High', 0, 1, 0, 0], ['Normal', 0, 0, 2, 0], ['Low', 0, -1, 5, 4], ['Very low', -1, -1, 5, 4], ['Broken', -2, -2, 8, 7]].map(r => r && { label: r[0], combat: r[1], work: r[2], desert: r[3], mutiny: r[4] });
/** Fatigue Ratings (p. 219) by points. */
export const fatigueOf = (points) => { const p = num(points), [label, combat, work, check] = p <= 0 ? ['Rested', 0, 1, false] : p <= 4 ? ['Fresh enough', 0, 0, false] : p <= 8 ? ['Tired', -1, 0, true] : p <= 12 ? ['Worn out', -2, -1, true] : p <= 16 ? ['Exhausted', -3, -2, true] : ['Spent', -4, -3, true]; return { label, combat, work, check }; };
export const ALLEGIANCE = { merc: ['Mercenary', -1], house: ['House or Periphery', 0], clan: ['Clan', 1] }, LOYALTY = { fanatical: ['Fanatical', 1], reliable: ['Reliable', 0], questionable: ['Questionable', -1] };
export const QUALITIES = ['Green', 'Regular', 'Veteran', 'Elite'];
const TYPE = { mech: 1, protomech: 1, ground_vehicle: 0, infantry: -1, battle_armor: 0, aerospace_fighter: 1, small_craft: -1 };

/** A company's record, complete. */
export function spiritOf(company) {
  const f = company?.flags?.["mech-foundry"]?.spirit ?? {};
  return { on: f.on !== false, morale: Math.min(7, Math.max(1, Math.trunc(num(f.morale)) || 4)), fatigue: Math.max(0, Math.trunc(num(f.fatigue))), allegiance: f.allegiance in ALLEGIANCE ? f.allegiance : 'merc', loyalty: f.loyalty in LOYALTY ? f.loyalty : 'reliable', police: !!f.police, kitchen: !!f.kitchen,
    fought: Number.isFinite(f.fought) ? f.fought : null, next: Number.isFinite(f.next) ? f.next : null, quiet: Math.max(0, num(f.quiet)), deserted: Number.isFinite(f.deserted) ? f.deserted : null, mutinied: Number.isFinite(f.mutinied) ? f.mutinied : null, leaving: [...(f.leaving ?? [])], log: [...(f.log ?? [])] };
}
/** What it does to dice: { combat, work }. */
export const spiritMods = (company) => { const s = spiritOf(company); if (!company || !s.on) return { combat: 0, work: 0 }; const m = MORALE[s.morale], f = fatigueOf(s.fatigue); return { combat: m.combat + f.combat, work: m.work + f.work }; };
/** The company a unit fights for, or null. */
export function companyOf(actor) { for (const c of globalThis.game?.actors ?? []) if (c.type === 'company' && ((c.system.mtoe ?? []).some(b => (b.units ?? []).some(u => u.actorId === actor?.id)))) return c; return null; }
/** For a unit's to-hit, Piloting and Control Rolls: [{ key, label, value, hint }], none when it makes no difference. */
export function spiritRolls(actor) {
  const c = actor?.id && !actor.isToken ? companyOf(actor) : null, v = c ? spiritMods(c).combat : 0;
  return v ? [{ key: 'spirit', label: v > 0 ? 'High morale' : 'Morale and fatigue', value: -v, hint: `${c.name}: ${MORALE[spiritOf(c).morale].label.toLowerCase()} morale, ${fatigueOf(spiritOf(c).fatigue).label.toLowerCase()}` }] : [];
}
/** What work at a place gets from the company it belongs to (to the dice). */
export const spiritAt = (location) => { const c = location ? companiesOf(location)[0] : null; return c ? spiritMods(c).work : 0; };

/**
 * How good a company is: { index (0 Green … 3 Elite), label, average, count (units it counts), grades: how many units of each }. The average of all
 * Gunnery and Piloting (Driving, Anti-'Mech) skills on the Force Experience Rating Table (p. 34; .5 rounds down), as a character has them if one is
 * linked. That table fits the MTOE's grades; the one of the morale rules (p. 216) would call a force of Veterans Regular. Below Green counts as
 * Green, above Elite as Elite. Without units: Regular, count 0.
 */
export function qualityOf(company) {
  const list = (company.system.mtoe ?? []).flatMap(b => b.units ?? []).map(u => game.actors.get(u.actorId)).filter(a => a && a.type in TYPE).map(a => (skillSource(a, 'gunnery').rating + skillSource(a, FOOT.includes(a.type) ? 'antiMech' : 'piloting').rating) / 2);
  const gradeOf = (avg) => Math.min(3, Math.max(0, 5 - Math.ceil(avg - 0.5))), average = list.length ? list.reduce((t, n) => t + n, 0) / list.length : 4, index = gradeOf(average);
  return { index, label: QUALITIES[index], average, count: list.length, grades: QUALITIES.map((_q, i) => list.filter(n => gradeOf(n) === i).length) };
}
const FOOT = ['infantry', 'battle_armor'];
export const forceQuality = (company) => qualityOf(company).index;
/** What counts for everybody when it is asked who stays. */
export function standing(company, now) {
  const s = spiritOf(company), q = forceQuality(company), since = (t) => t !== null && now - t <= [4, 3, 2, 1][q] * WEEK;
  return [{ label: `${QUALITIES[q]} force`, value: q - 1 }, { label: ALLEGIANCE[s.allegiance][0], value: ALLEGIANCE[s.allegiance][1] }, { label: `${LOYALTY[s.loyalty][0]} loyalty`, value: LOYALTY[s.loyalty][1] }, { label: 'Military police', value: s.police ? 1 : 0 }, { label: 'Others have deserted', value: since(s.deserted) ? -1 : 0 }, { label: 'Others have mutinied', value: since(s.mutinied) ? -3 : 0 }].filter(m => m.value);
}

const die = async (f, rolls) => { const r = await rolled(f); rolls.push(r); return { total: r.total, dice: r.dice?.[0]?.results?.map(x => x.result) ?? [] }; };
const shift = (s, by) => { s.morale = Math.min(7, Math.max(1, s.morale + by)); };
const said = (s, was) => was === s.morale ? '' : `Morale ${MORALE[was].label.toLowerCase()} → ${MORALE[s.morale].label.toLowerCase()}.`;
const note = (s, t, text) => { if (text) s.log = [{ t, text }, ...s.log].slice(0, 30); };

/**
 * After a battle: `o` { held (the field is theirs), losses (0-1, of what fought), leader: '' | 'force' | 'sub', campaign }. Changes and returns
 * { spirit, results, notes }.
 */
export async function afterBattle(company, o, now, rolls = []) {
  const s = spiritOf(company), results = [], notes = [], was = s.morale;
  if (s.on) {
    const r = await die('1d6', rolls), turn = o.held ? r.total < s.morale : r.total > s.morale;
    results.push({ label: o.held ? 'The field is held: does morale rise?' : 'The field is lost: does morale fall?', mods: [], tn: s.morale, compare: o.held ? `under ${s.morale}` : `over ${s.morale}`, total: r.total, dice: r.dice, success: o.held ? turn : !turn });
    if (turn) shift(s, o.held ? -1 : 1);
    const lost = o.losses >= 0.75 ? 3 : o.losses >= 0.5 ? 2 : o.losses >= 0.25 ? 1 : 0;
    if (lost) { shift(s, lost); notes.push(`${Math.round(o.losses * 100)}% of those who fought are lost: morale ${lost} lower.`); }
    if (o.leader === 'force') { shift(s, 1); notes.push('Their commander is dead: morale 1 lower.'); }
    if (o.leader === 'sub') { const l = await die('1d6', rolls), falls = l.total > s.morale; results.push({ label: 'A leader is dead: does morale fall?', mods: [], tn: s.morale, compare: `over ${s.morale}`, total: l.total, dice: l.dice, success: !falls }); if (falls) shift(s, 1); }
    if (o.campaign) { shift(s, -1); notes.push('The campaign is won: morale 1 higher.'); }
    s.fatigue++;
    notes.push(said(s, was) || `Morale stays ${MORALE[was].label.toLowerCase()}.`, `Fatigue ${s.fatigue - 1} → ${s.fatigue}: ${fatigueOf(s.fatigue).label.toLowerCase()}.`);
  }
  s.fought = now;
  note(s, now, [o.held ? 'Held the field.' : 'Lost the field.', said(s, was)].filter(Boolean).join(' '));
  return { spirit: s, results, notes };
}

/** The weekly check: rest, tired troops' morale, mutiny and desertion. { spirit, results, notes, told (is there anything to say) }. */
export async function weekly(company, now, rolls = []) {
  const s = spiritOf(company), results = [], notes = [], was = s.morale, q = forceQuality(company), sum = (l) => l.reduce((t, m) => t + m.value, 0);
  const calm = s.fought === null || now - s.fought > WEEK;
  s.quiet = calm ? s.quiet + 1 : 0;
  // Who is tired may lose heart, before they have rested.
  if (fatigueOf(s.fatigue).check) {
    const mods = [{ label: `${QUALITIES[q]} force`, value: Math.max(0, q - 1) }, { label: 'Clan', value: s.allegiance === 'clan' ? 2 : 0 }].filter(m => m.value), r = await die('2d6', rolls), good = r.total + sum(mods) >= s.fatigue;
    results.push({ label: 'Tired troops: does morale hold?', mods: mods.map(m => ({ ...m, value: -m.value })), tn: s.fatigue - sum(mods), total: r.total, dice: r.dice, success: good });
    if (!good) shift(s, 1);
  }
  if (calm) s.fatigue -= 1 + (s.quiet >= 3 && s.quiet % 2 ? 1 : 0);
  if (s.kitchen || kitchensOf(company).enough) s.fatigue -= 1;
  s.fatigue = Math.max(0, s.fatigue);
  if (calm && s.quiet % 4 === 0 && s.morale !== 4) shift(s, s.morale > 4 ? -1 : 1);
  const all = standing(company, now), m = MORALE[s.morale], boxes = (company.system.mtoe ?? []).filter(b => !blockType(b).command && ((b.units ?? []).length || living(b).length)), typeOf = (b) => TYPE[game.actors.get(b.units?.[0]?.actorId)?.type] ?? (blockType(b).troop === 'infantry' ? -1 : 0);
  const ask = async (label, tn, mods) => { const r = await die('2d6', rolls), goes = r.total + sum(mods) <= tn; return { r, goes, line: { label, mods: mods.map(x => ({ ...x, value: -x.value })), tn: tn - sum(mods) + 1, total: r.total, dice: r.dice, success: !goes } }; };
  const unit = (b) => b.callsign || b.name || 'Unit', leave = (x) => { if (!s.leaving.some(l => l.boxId === x.boxId && l.actorId === x.actorId && l.staff === x.staff && l.place === x.place)) s.leaving.push({ id: foundry.utils.randomID(), boxId: '', actorId: '', place: '', staff: '', n: 0, gear: false, ...x }); };
  const mutineers = new Set();
  if (m.mutiny) for (const b of boxes) {
    const a = await ask(`${unit(b)}: mutiny?`, m.mutiny, all);
    if (!a.goes) continue;
    results.push(a.line); mutineers.add(b.id); leave({ name: unit(b), why: 'mutiny', gear: true, boxId: b.id });
  }
  if (mutineers.size) { s.mutinied = now; const r = await die('1d6', rolls); if (r.total > s.morale) shift(s, 1); }
  if (m.desert) {
    const first = await ask('Rumors of desertion', m.desert, all), gone = s.leaving.length;
    if (first.goes) {
      results.push(first.line);
      const test = async (name, more, x) => { const mods = [...all, ...(more ? [{ label: 'Kind of unit', value: more }] : [])], a = await ask(`${name}: do they desert?`, m.desert, mods); if (a.goes) { results.push(a.line); leave({ name, why: 'desert', gear: a.r.total + sum(mods) <= s.morale - 3, ...x }); } };
      for (const b of boxes) {
        if (mutineers.has(b.id)) continue;
        if (blockType(b).paired) for (const u of b.units ?? []) { const a = game.actors.get(u.actorId), who = (b.personnel ?? []).find(p => p.vehicleId === u.actorId && p.status !== 'KIA'); if (a && who) await test(`${who.name} (${a.name})`, TYPE[a.type] ?? 0, { boxId: b.id, actorId: a.id }); }
        else if (living(b).length) await test(unit(b), typeOf(b), { boxId: b.id });
      }
      for (const place of companyLocations(company)) for (const t of STAFF_TYPES) for (let left = Math.max(0, Math.trunc(num(place.system.personnel?.[t.key]))); left > 0; left -= 10) await test(`${Math.min(10, left)} ${t.label.toLowerCase()} at ${place.name}`, t.key === 'bayTechs' ? -1 : -2, { place: place.id, staff: t.key, n: Math.min(10, left) });
      if (s.leaving.length > gone) { s.deserted = now; const r = await die('1d6', rolls); if (r.total === 6) shift(s, 1); } else notes.push('It was nothing but rumors.');
    }
  }
  if (s.leaving.length) notes.push(`Wants to leave: ${s.leaving.map(l => l.name).join(', ')}. The GM decides, on the company's Status page.`);
  if (said(s, was)) notes.unshift(said(s, was));
  note(s, now, [said(s, was), results.some(r => /desert/.test(r.label)) ? 'Desertion.' : '', mutineers.size ? 'Mutiny!' : ''].filter(Boolean).join(' '));
  return { spirit: s, results, notes, told: results.length > 0 || notes.length > 0 };
}
/** The weekly checks due up to a time: [time]; the first is a week after they begin. */
export function weeksDue(company, from, to) { const s = spiritOf(company); if (!s.on) return { list: [], next: null }; let t = s.next ?? from + WEEK; const list = []; while (t <= to && list.length < 200) { list.push(t); t += WEEK; } return { list, next: t }; }

/* ---------------- Experience of technicians and doctors ---------------- */

/** XP for a battle, on the 100 to the next grade: 5, 10 and 20 of them (p. 212). */
export const SCENARIO_XP = [20, 10, 5, 0];
/**
 * The writes that give the crew at a place a battle's experience: { data, up: [who is a grade better] }. `level(xp)`: veterancy. Those who support
 * (technicians, engineers, doctors) by the table above, unless `support` is false; every other department `extra`, when their ship fought.
 */
export function supportXP(place, level, { support = true, extra = 0 } = {}) {
  const data = {}, up = [], names = ['Green', 'Regular', 'Veteran', 'Elite'], ws = place.flags?.["mech-foundry"]?.workshop ?? {};
  const depts = foundry.utils.deepClone(place.system.departments ?? []);
  let any = false;
  for (const d of depts) {
    const type = departmentType(d.type);
    if (!(num(d.assignedPrimary) + num(d.assignedOfficers))) continue;
    const was = level(d.xp).index, gain = support && (type.primary === 'bayTechs' || ['medical', 'engineering'].includes(type.key)) ? SCENARIO_XP[was] : extra;
    if (!gain) continue;
    d.xp = num(d.xp) + gain; any = true;
    if (level(d.xp).index > was) up.push(`${type.label ?? 'A department'} at ${place.name}: ${names[level(d.xp).index]}`);
  }
  if (any) data['system.departments'] = depts;
  const loose = (n, key, rank, label) => { if (!support || !n || !SCENARIO_XP[rank]) return; const xp = num(ws[`${key}XP`]) + SCENARIO_XP[rank]; if (xp >= 100) { up.push(`${label} at ${place.name}: ${names[rank + 1]}`); data[`flags.mech-foundry.workshop.${key}XP`] = 0; if (key === 'tech') data['flags.mech-foundry.workshop.rank'] = rank + 1; else data['flags.mech-foundry.workshop.medics'] = { ...ws.medics, rank: rank + 1 }; } else data[`flags.mech-foundry.workshop.${key}XP`] = xp; };
  loose(num(place.system.personnel?.bayTechs) - depts.filter(d => departmentType(d.type).primary === 'bayTechs').reduce((t, d) => t + num(d.assignedPrimary), 0) > 0, 'tech', Number.isInteger(ws.rank) ? ws.rank : 1, 'Technicians');
  loose(num(ws.medics?.n) > 0, 'medic', Number.isInteger(ws.medics?.rank) ? ws.medics.rank : 1, 'Doctors');
  return { data, up };
}

/* ---------------- Those who leave ---------------- */

/** Let somebody go who is on the list, or have them stay. With their machine or without. */
export async function settle(company, id, go) {
  const s = spiritOf(company), l = s.leaving.find(x => x.id === id);
  if (!l) return;
  if (go) {
    if (l.staff) { const place = game.actors.get(l.place), n = Math.min(l.n, Math.max(0, Math.trunc(num(place?.system.personnel?.[l.staff])))); if (n) await place.update({ [`system.personnel.${l.staff}`]: num(place.system.personnel[l.staff]) - n }); }
    else {
      const { updateRoster } = await import("./roster.mjs");
      await updateRoster(company, ({ boxes }) => {
        const b = boxes.find(x => x.id === l.boxId);
        if (!b) return false;
        b.personnel = (b.personnel ?? []).filter(p => p.status === 'KIA' || (l.actorId && p.vehicleId !== l.actorId));
        if (l.gear) b.units = (b.units ?? []).filter(u => l.actorId && u.actorId !== l.actorId);
      });
    }
  }
  const now = spiritOf(company);
  await company.update({ 'flags.mech-foundry.spirit.leaving': now.leaving.filter(x => x.id !== id), 'flags.mech-foundry.spirit.log': [{ t: num(game.time?.worldTime), text: `${l.name}: ${go ? l.gear ? 'gone, with their equipment' : 'gone' : 'stay after all'}.` }, ...now.log].slice(0, 30) });
}
