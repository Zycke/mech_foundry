/**
 * Make the actors infantry on the MTOE needs to be deployed: platoons with the number of its people and what is in its loadout, or
 * copies of a platoon or battle armor squad that is there already, or squads in one of the two common suits.
 */
import { catalogWeapons, weaponEntry } from "../helpers/megamek-import.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { blockTree, blockType, boxBase, living } from "../helpers/locations.mjs";
import { SKILLS, levelOf } from "../helpers/veterans.mjs";
import { updateRoster } from "../helpers/roster.mjs";
import { actorName, coverOf, gearOf, isTroops, roomIn, troopActors, unmustered } from "../helpers/ranks.mjs";
import { isClanShip } from "../helpers/ship-tonnage.mjs";
import { genericPlatoon, squadSize } from "../helpers/tw-infantry.mjs";

const esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));
const MOVES = [['foot', 'On foot'], ['motorized', 'Motorized'], ['jump', 'Jump packs'], ['mechanized', 'Mechanized']];
/** The suits everybody knows (Total Warfare record sheets): the Inner Sphere's Standard and the Clans' Elemental, each with its small laser and SRMs. */
const SUITS = { is: { label: 'Inner Sphere Standard suit, squads of 4', size: 4, clan: false }, clan: { label: 'Elemental suit, Points of 5', size: 5, clan: true } };
function suitOf(key) {
  const s = SUITS[key], arms = [['Small Laser', 'arm', {}], ['SRM 2', 'body', { ammo: 2, shotsPerTon: 0 }]].map(([name, location, more]) => {
    const w = catalogWeapons().find(x => x.ba && x.clan === s.clan && x.name === name && !x.oneShot) ?? catalogWeapons().find(x => x.ba && x.name === name && !x.oneShot);
    return w ? { ...weaponEntry(w, location), ...more, ...(more.ammo ? { ammoType: name, load: { ammo: more.ammo } } : {}) } : null;
  }).filter(Boolean);
  const system = { squadSize: s.size, techBase: s.clan ? 'clan' : 'is', weightClass: 'medium', chassis: 'humanoid', armorType: 'standard', armorValue: 10, movement: { ground: 1, jump: 3, vtol: 0, umu: 0 }, manipulators: { left: 'battleClaw', right: 'none' }, equipment: { stealth: 'none', mimetic: false, camo: false, fireResistant: false, magneticClamps: false, bodyMissiles: !s.clan, missilesJettisoned: false }, weapons: arms };
  return { type: 'battle_armor', name: s.label, system, toObject: () => ({ type: 'battle_armor', system: foundry.utils.deepClone(system) }) };
}
export const mayMuster = () => game.user.isGM || !!game.user.can?.('ACTOR_CREATE');

/** The units under a unit (itself too) whose people have no actor: [{ box, people }]. */
export const lacking = (company, boxId) => { const all = company.system.mtoe || []; return blockTree(all, boxId).map(box => ({ box, people: unmustered(all, box) })).filter(x => x.people > 0); };

/** Everything the units of a list carry, as one loadout: the commonest first. */
function together(boxes) {
  const count = new Map(), kits = new Map();
  for (const b of boxes) { for (const w of b.loadout?.weapons || []) if (w.name) count.set(w.name, [...(count.get(w.name) ?? []), w]); if (b.loadout?.armorType) kits.set(b.loadout.armorType, (kits.get(b.loadout.armorType) ?? 0) + 1); }
  return { armorType: [...kits].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '', weapons: [...count.values()].sort((a, b) => b.length - a.length).map(l => ({ ...l[0], id: foundry.utils.randomID() })) };
}
const gearText = (loadout) => { const g = gearOf(loadout); return `${[g.primary || `generic ${{ rifleBallistic: 'rifles', rifleEnergy: 'laser rifles', mg: 'machine guns', srm: 'SRMs', lrm: 'LRMs', flamer: 'flamers' }[g.weaponType]}`, g.secondary && `${g.perSquad} × ${g.secondary} a squad`, g.kit?.name].filter(Boolean).join(', ')}${g.unknown.length ? ` (not in the platoon lists: ${g.unknown.join(', ')})` : ''}`; };

/** The data of the actors for `people` of a unit: as many as it takes, full ones first. `like`: an actor to copy. */
export function troopData(company, boxes, box, people, { like = null, moves = 'foot', loadout = box.loadout } = {}) {
  const base = game.actors.get(boxBase(box)), clan = !!base && isClanShip(base.system), rank = levelOf(boxes, box), skills = { gunnery: SKILLS.gunnery[rank], antiMech: SKILLS.other[rank] }, g = gearOf(loadout), name = actorName(boxes, box);
  const system = like ? null : { techBase: clan ? 'clan' : 'is', platoonType: moves, mechanizedType: 'tracked', weaponType: g.weaponType }, kind = system && genericPlatoon({ ...system, weaponType: 'rifleBallistic' }), mp = system && genericPlatoon(system);
  const size = like ? (like.type === 'battle_armor' ? squadSize(like) : roomIn(like)) : kind.troopers, out = [], had = troopActors(box).length, all = Math.ceil(people / size);
  for (let left = people, i = 1; left > 0; left -= size, i++) {
    const n = Math.min(left, size), label = had + all > 1 ? `${name} ${had + i}` : name;
    const data = like ? foundry.utils.deepClone(like.toObject()) : { type: 'infantry', system: { ...system, movement: { ground: mp.ground, jump: mp.jump, vtol: 0, umu: 0 }, arms: { primary: g.primary, secondary: g.secondary, perSquad: g.perSquad, squadSize: Math.min(7, n) }, ...(g.kit ? { kit: { name: g.kit.name, divisor: g.kit.divisor, encumbering: g.kit.encumbering } } : {}) } };
    for (const k of ['_id', 'sort', 'flags', '_stats']) delete data[k];
    Object.assign(data.system, data.type === 'infantry' ? { troopers: { value: n, max: n, wound: 0 } } : { squadSize: n, troopers: Array.from({ length: n }, () => ({ damage: 0 })) });
    data.system.attached = { uuid: '', mode: '', key: '' };
    data.system.crew = { name: '', ...skills, actorId: '' };
    data.flags = { 'mech-foundry': { veterancy: { ...skills } } };
    out.push({ ...data, name: label, folder: company.folder?.id ?? null, ownership: foundry.utils.deepClone(company.ownership ?? {}), prototypeToken: { ...(data.prototypeToken ?? {}), name: label, actorLink: true } });
  }
  return out;
}

/** Ask how, and make them. Returns how many actors. */
export async function musterUnit(company, boxId) {
  const all = company.system.mtoe || [], top = all.find(b => b.id === boxId), list = top ? lacking(company, boxId) : [];
  if (!top) return 0;
  if (!list.length) return void ui.notifications.info("Everyone here has an actor already.");
  if (!mayMuster()) return void ui.notifications.warn("You may not create actors: ask the GM.");
  const total = list.reduce((t, x) => t + x.people, 0), one = blockType(top).troop === 'infantry' && list.some(x => x.box !== top) && (!coverOf(all, top) || coverOf(all, top) === top), unit = (b) => b.callsign || b.name || 'Unit';
  const models = [...game.actors].filter(a => isTroops(a) && a.testUserPermission?.(game.user, 'OBSERVER')).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  const pick = await askForm({
    title: `Make actors: ${unit(top)}`, label: 'Make them', icon: 'fa-solid fa-people-group',
    content: `<div class="mf-recover mf-deploy mf-muster"><p>${total} ${total === 1 ? 'person has' : 'people have'} no actor, so they can't go on a map. Afterwards the MTOE and the actors follow each other.</p>
      ${one ? `<div class="form-group"><label>Make</label><select name="how"><option value="one" ${total <= 30 ? 'selected' : ''}>One platoon or squad of all ${total} people</option><option value="each" ${total <= 30 ? '' : 'selected'}>One for each of the ${list.length} units below</option></select></div>` : ''}
      <div class="form-group"><label>Like</label><select name="like"><option value="">Their equipment on the MTOE</option>${Object.entries(SUITS).map(([k, x]) => `<option value="suit:${k}">${x.label}</option>`).join('')}${models.map(a => `<option value="${esc(a.id)}">A copy of ${esc(a.name)} (${a.type === 'infantry' ? 'platoon' : 'battle armor'})</option>`).join('')}</select></div>
      <div class="form-group"><label>They move</label><select name="moves">${MOVES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
      <div class="list">${list.map((x, i) => `<label class="row"><input type="checkbox" name="u_${i}" checked /><span><b>${esc(unit(x.box))}</b><small>${esc(gearText(x.box.loadout))}</small></span><span>${x.people} ${x.people === 1 ? 'person' : 'people'}</span></label>`).join('')}</div>
      <p class="hint">For another battle armor suit, bring in one squad of it first, with the importer or by hand: it can be copied then.</p></div>`,
    read: (f) => ({ how: f.how?.value ?? 'each', like: f.like.value.startsWith('suit:') ? suitOf(f.like.value.slice(5)) : game.actors.get(f.like.value) ?? null, moves: f.moves.value, list: list.filter((_x, i) => f[`u_${i}`].checked) })
  });
  if (!pick?.list.length) return 0;
  return makeTroops(company, top, pick);
}

export { suitOf };
/** Make the actors and put them in their units. */
export async function makeTroops(company, top, { how = 'each', like = null, moves = 'foot', list }) {
  const all = company.system.mtoe || [], jobs = how === 'one' ? [{ box: top, people: list.reduce((t, x) => t + x.people, 0), whole: true, loadout: together(list.map(x => x.box)) }] : list, made = [];
  for (const job of jobs) {
    const actors = [];
    for (const data of troopData(company, all, job.box, job.people, { like, moves, loadout: job.loadout ?? job.box.loadout })) actors.push(await Actor.implementation.create(data));
    made.push({ ...job, actors: actors.filter(Boolean) });
  }
  await updateRoster(company, ({ boxes }) => {
    for (const { box, actors, whole, loadout } of made) {
      const b = boxes.find(x => x.id === box.id);
      if (!b) continue;
      (b.units ??= []).push(...actors.map(a => ({ actorId: a.id, status: 'Undamaged', ...(whole ? { whole: true } : {}) })));
      // One for all of them stands for the others that are there, too.
      if (whole) for (const u of b.units) if (isTroops(game.actors.get(u.actorId))) u.whole = true;
      if (whole && !living({ personnel: b.personnel }).length && !b.loadout?.weapons?.length && !b.loadout?.armorType) b.loadout = loadout;
    }
  });
  const n = made.reduce((t, m) => t + m.actors.length, 0);
  ui.notifications.info(`${n} actor${n === 1 ? '' : 's'} made.`);
  return n;
}
