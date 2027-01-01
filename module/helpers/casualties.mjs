/**
 * The casualties of a battle, told in the chat when its encounter is deleted ("End Combat").
 *
 * What everyone was like when they joined is kept on the encounter (`flags.mech-foundry.roll`, a list of [uuid, state]), so that
 * only what happened in this battle is told. A company's own people are named, with their jobs; of others only what
 * everyone could see: machines and people lost. Hidden tokens are left out.
 */
import { crewState, fallenJob } from "./roster.mjs";
import { liveTroopers } from "./tw-infantry.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { membersOf } from "./tw-wings.mjs";
import { isLocation } from "./locations.mjs";
import { crewsSurvive, wrecked } from "./tw-upkeep.mjs";

const num = (v) => Number(v) || 0, some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TROOPS = ['infantry', 'battle_armor'], PEOPLE = ['character', 'npc'];

/** Everyone in a battle: [{ actor, side, hidden }], company fighters who fly in a squadron too. */
function fighters(combat) {
  const out = new Map(), add = (actor, side, hidden = false) => { if (actor && !out.has(actor.uuid)) out.set(actor.uuid, { actor, side, hidden }); };
  for (const c of combat?.combatants ?? []) add(c.actor, num(c.token?.disposition), !!(c.hidden || (c.token?.hidden && !c.token.flags?.['mech-foundry']?.aboard)));
  for (const w of Object.values(combat?.flags?.['mech-foundry']?.air?.wings ?? {})) for (const a of membersOf(w)) add(a, num(w.side) < 0 ? -1 : 1);
  return [...out.values()];
}

/** How a unit or person is: { crew, hits, up, lost }. */
export function stateOf(actor) {
  if (PEOPLE.includes(actor.type)) return { crew: actor.system.dying && !actor.system.stabilized ? 'dying' : 'up', hits: num(actor.system.damage?.value), up: 0, lost: false };
  const crew = crewState(actor);
  return { crew: crew?.status ?? '', hits: crew?.hits ?? 0, up: TROOPS.includes(actor.type) ? liveTroopers(actor) : 0, lost: isLocation(actor) && actor.type !== 'small_craft' ? false : TROOPS.includes(actor.type) ? unitDestroyed(actor) : wrecked(actor) };
}

/** Remember how those are who are new to a battle that is going on (on one GM's client). */
export async function takeRoll(combat) {
  if (!game.users?.activeGM?.isSelf || !combat?.started) return;
  const had = combat.flags?.['mech-foundry']?.roll ?? [], known = new Set(had.map(r => r[0])), fresh = fighters(combat).filter(f => !known.has(f.actor.uuid));
  if (fresh.length) await combat.update({ 'flags.mech-foundry.roll': [...had, ...fresh.map(f => [f.actor.uuid, stateOf(f.actor)])] });
}

/** What a battle cost: [{ name, own, units: [text], people: [{ name, job, unit, status, note }], troops: [text] }], a company or side each. */
export function casualtiesOf(combat) {
  const before = new Map(combat.flags?.['mech-foundry']?.roll ?? []), sides = new Map(), companies = [...game.actors].filter(c => c.type === 'company');
  for (const { actor, side, hidden } of fighters(combat)) {
    const was = before.get(actor.uuid) ?? { crew: 'Healthy', hits: 0, up: Infinity, lost: false }, now = stateOf(actor);
    let box = null;
    const company = companies.find(c => (box = (c.system.mtoe ?? []).find(b => (b.units ?? []).some(u => u.actorId === actor.id)) ?? null) || (c.system.locations ?? []).some(l => l.actorId === actor.id));
    const own = !!company && !actor.isToken;
    if (hidden && !own) continue;
    const key = own ? company.id : `side${Math.sign(side)}`, group = sides.get(key) ?? { name: own ? company.name : side < 0 ? 'Enemy' : side > 0 ? 'Allies' : 'Neutral', own, order: own ? 0 : 2 - Math.sign(side), units: [], people: [], troops: [], ...(own ? { company, fought: new Map() } : {}) };
    const had = { units: group.units.length, people: group.people.length, troops: group.troops.length };
    if (PEOPLE.includes(actor.type)) {
      if (now.crew === 'dying' && was.crew !== 'dying') group.people.push({ name: actor.name, job: '', unit: '', status: 'Dying', kia: true });
      else if (now.hits > was.hits && (own || side > 0)) group.people.push({ name: actor.name, job: '', unit: '', status: 'Wounded', note: `${now.hits - was.hits} damage` });
    } else {
      if (own) { const full = Number.isFinite(was.up) && was.up > 0 ? was.up : 1; group.fought.set(actor.uuid, { box: box?.id ?? '', gone: (now.lost && !was.lost) || (now.crew === 'KIA' && was.crew !== 'KIA') ? 1 : TROOPS.includes(actor.type) ? Math.min(1, Math.max(0, (full - now.up) / full)) : 0 }); }
      if (now.lost && !was.lost) group.units.push(actor.name);
      const crew = crewState(actor);
      if (crew && now.crew === 'KIA' && was.crew !== 'KIA') group.people.push({ name: crew.name || (actor.type === 'ground_vehicle' ? 'The crew' : 'The pilot'), job: fallenJob(box, actor), unit: actor.name, ...(own && actor.type === 'ground_vehicle' && crewsSurvive() ? { status: 'Down', open: true } : { status: 'KIA' }), kia: true });
      else if (crew && now.crew === 'Wounded' && (was.crew === 'Healthy' || now.hits > was.hits) && (own || side > 0)) group.people.push({ name: crew.name || (actor.type === 'ground_vehicle' ? 'The crew' : 'The pilot'), job: fallenJob(box, actor), unit: actor.name, status: 'Wounded', note: now.hits > was.hits ? some(now.hits - was.hits, 'hit') : '' });
      const down = TROOPS.includes(actor.type) ? Math.min(was.up, num(actor.type === 'infantry' ? actor.system.troopers?.max : actor.system.squadSize) || was.up) - now.up : 0;
      if (down > 0 && Number.isFinite(down)) group.troops.push(`${actor.name}: ${some(down, 'trooper')} down${now.up ? `, ${now.up} left` : ', none left'}`);
    }
    if (group.units.length > had.units || group.people.length > had.people || group.troops.length > had.troops) sides.set(key, group);
    else if (own && !sides.has(key)) sides.set(key, group);
  }
  return [...sides.values()].map(g => ({ ...g, people: g.people.sort((a, b) => !a.kia - !b.kia), none: !g.units.length && !g.people.length && !g.troops.length })).sort((a, b) => a.order - b.order);
}

/** Tell the casualties of a battle that is over; then `ask` how it ended for the companies in it. */
export async function tellCasualties(combat, { ask = true } = {}) {
  if (!game.users?.activeGM?.isSelf || !((Number(combat?.round) || 0) >= 1)) return null;
  const sides = casualtiesOf(combat), search = sides.some(s => s.own && (s.troops.length || s.people.some(p => p.open)));
  const content = await foundry.applications.handlebars.renderTemplate("systems/mech-foundry/templates/chat/casualties.hbs", { sides, none: !sides.some(s => !s.none), search, rounds: some(num(combat.round), 'round') });
  await ChatMessage.create({ speaker: { alias: 'After the battle' }, content });
  if (!ask) return sides;
  // How it ended for the companies that fought.
  const { debrief } = await import("../apps/debrief.mjs");
  for (const s of sides.filter(x => x.company && x.fought.size)) { const list = [...s.fought.values()]; await debrief(s.company, { losses: list.reduce((t, x) => t + x.gone, 0) / list.length, boxes: [...new Set(list.map(x => x.box).filter(Boolean))], rounds: num(combat.round) }); }
  return sides;
}

/** Fighters still out in space come home first: those written off count as lost. */
const homeFirst = async (combat) => { if (game.users?.activeGM?.isSelf) await (await import("./tw-homecoming.mjs")).askHome(combat).catch(e => console.error("Mech Foundry | fighters come home", e)); };

export function registerCasualties() {
  const roll = (combat) => { rolling = rolling.then(() => takeRoll(combat)).catch(e => console.error("Mech Foundry | casualties", e)); };
  let rolling = Promise.resolve();
  Hooks.on('updateCombat', (combat) => roll(combat));
  Hooks.on('createCombatant', (combatant) => roll(combatant.combat ?? combatant.parent));
  Hooks.on('deleteCombat', (combat) => homeFirst(combat).then(() => tellCasualties(combat)).catch(e => console.error("Mech Foundry | casualties", e)));
}
