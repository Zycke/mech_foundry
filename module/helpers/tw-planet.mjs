/**
 * A planet at the bottom of the space map (Total Warfare pp. 78-80, the high-altitude map). `air.planet`: the row of hexes where its atmosphere begins
 * (the interface); four rows of air below it, then the ground.
 *
 * - Within ten rows of the interface everybody falls a row in each End Phase. (Stations are in orbit: they don't.)
 * - Into the interface: a Control Roll, or 5 points of damage to the nose for each point it fails by, and it stops where it was. Out of control: 250 points
 *   for each point of velocity. JumpShips and stations break up. Back into space takes a thrust of 4.
 * - In the air: a point of velocity costs 2 thrust and one is lost every turn; too fast for the height does 5 points of damage a point. Round ships keep
 *   their nose up, or roll; standing still takes them 2 thrust a turn, and everybody else falls.
 * - The ground row is where the space map ends: from there it is the air map (state `low`), at altitude 10.
 */
import { rounded } from "./tw-ship.mjs";
import { CEILING, airBattle, airState, airUnits, drifter, inSpace, rowOf, safeSpeed, zoneOf } from "./tw-air.mjs";
import { controlRoll } from "./tw-aero-flight.mjs";
import { safeThrust } from "./tw-aero.mjs";
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { postCard } from "./tw-falls.mjs";
import { unitDestroyed } from "./tw-status.mjs";

const num = (v) => Number(v) || 0;
const speedOf = (a) => num(a.system.flight?.velocity);
const nose = (actor, points, rolls) => resolveDamageAgainst(actor, 'front', [points], rolls, actor.name, {});
/** What makes coming in harder: at most 6 in all, but for a WarShip's 10. */
export function reentryMods(actor) {
  const c = actor.system.crits ?? {}, hits = num(c.engine) + num(c.thrusterLeft) + num(c.thrusterRight) + num(c.doors) + (safeThrust(actor.system) <= 0 ? 6 : 0);
  return [{ label: 'Damage to engine, thrusters or doors', value: Math.min(6, hits) }, { label: 'A WarShip', value: actor.system.shipType === 'warship' ? 10 : 0 }].filter(m => m.value);
}
async function lose(actor, why, rolls = [], results = []) {
  await writeDoc(actor, { 'system.structuralIntegrity': { ...actor.system.structuralIntegrity, value: 0 } });
  await postCard(actor, 'Atmosphere', { results, notes: [why], icon: 'fa-meteor' }, rolls);
}
/** Into the interface hex. True: it is in. (`loose`: out of control.) */
export async function enterAir(actor, { loose = false } = {}) {
  beginRecording();
  if (drifter(actor)) { await lose(actor, `${actor.name} isn't built for an atmosphere: she breaks up.`); return false; }
  const rolls = [];
  if (loose) {
    const points = speedOf(actor) ? 250 * speedOf(actor) : 50, frag = await nose(actor, points, rolls);
    await postCard(actor, 'Atmosphere', { results: [], notes: [`${actor.name} hits the atmosphere out of control.`], frags: [{ title: `${points} damage`, ...frag }], icon: 'fa-meteor' }, rolls);
    return true;
  }
  const r = await controlRoll(actor, 'Into the atmosphere', reentryMods(actor), rolls), frags = r.success ? [] : [{ title: `${5 * r.mof} damage`, ...await nose(actor, 5 * r.mof, rolls) }];
  await postCard(actor, 'Atmosphere', { results: [r], notes: [r.success ? `${actor.name} is in.` : `${actor.name} bounces off: it stands still where it was.`], frags, icon: 'fa-meteor' }, rolls);
  return r.success;
}

/** Off the bottom of the space map: onto the air map around the battle, at its highest altitude (Total Warfare p. 80). It picks its hex there, and flies on next turn. */
async function goDown(actor) {
  const v = num(actor.system.flight?.velocity), hover = rounded(actor), at = airState(actor);
  await writeDoc(actor, { 'flags.mech-foundry.air': { combat: at.combat, low: true, q: 0, r: 0, head: at.head, done: at.done ?? '', trail: [], entering: true, run: false, over: false, rolled: false, late: '', site: null, line: null },
    'system.flight.inAtmosphere': true, 'system.flight.altitude': CEILING, 'system.flight.velocity': hover ? 0 : Math.max(1, v) });
  await postCard(actor, 'Atmosphere', { results: [], notes: [`${actor.name} is down among the clouds: on the air map, at altitude ${CEILING}. ${hover ? 'It hangs on its drive and' : 'It'} comes down as many altitudes a turn as it likes; three or more take a Control Roll, harder by as many.`], icon: 'fa-cloud' }, []);
}

/** After a flight in the air: too fast, nose down, or gone. */
export async function afterAir(actor) {
  const at = airState(actor);
  if (!at || at.low || unitDestroyed(actor)) return;
  const zone = zoneOf(at), v = speedOf(actor), over = zone === 'space' ? 0 : v - safeSpeed(at), rolls = [], results = [], notes = [], frags = [];
  if (!!actor.system.flight?.inAtmosphere !== ['air', 'ground'].includes(zone)) await writeDoc(actor, { 'system.flight.inAtmosphere': ['air', 'ground'].includes(zone) });
  if (over > 0 || (zone === 'air' && rounded(actor) && ![5, 0, 1].includes(at.head))) beginRecording();
  if (over > 0) { frags.push({ title: `${5 * over} damage`, ...await nose(actor, 5 * over, rolls) }); notes.push(`${over} faster than the air here allows (${safeSpeed(at)}).`); }
  if (zone === 'air' && rounded(actor) && ![5, 0, 1].includes(at.head)) {
    const r = await controlRoll(actor, 'A round ship with her nose down', [], rolls);
    results.push(r);
    if (!r.success) { await writeDoc(actor, { 'system.conditions': { ...actor.system.conditions, outOfControl: true }, 'flags.mech-foundry.tumble': r.mof >= 5 }); notes.push('She is out of control.'); }
  }
  if (notes.length || results.length) await postCard(actor, 'Atmosphere', { results, notes, frags, icon: 'fa-meteor' }, rolls);
  if (zone === 'ground' && !unitDestroyed(actor)) { if (actor.system.shipType === 'warship') await lose(actor, `${actor.name} comes down like a mountain, and is lost.`); else if (actor.system.conditions?.outOfControl) await (await import("./tw-crash.mjs")).crash(actor); else await goDown(actor); }
}

/** End Phase (GM): gravity, and the air slows everybody down. */
export async function gravityEndPhase(combat) {
  const { planet, space, mode } = airBattle(combat);
  if (!game.user.isGM || !space || planet === null || mode !== 'fly') return;
  const fell = [];
  for (const { actor, state, name, lost } of airUnits(combat)) {
    if (!state || lost || state.docked || state.entering || !inSpace(actor, combat)) continue;
    const zone = zoneOf(state), v = speedOf(actor), away = planet - rowOf(state), warship = actor.system.shipType === 'warship';
    if (zone === 'air' && v) await writeDoc(actor, { 'system.flight.velocity': v - 1 });
    const falls = zone === 'space' ? away <= 10 && drifter(actor) !== 'station' : warship || (zone === 'air' && v === 0 && !(rounded(actor) && [5, 0, 1].includes(state.head) && safeThrust(actor.system) >= 2 && !actor.system.conditions?.outOfControl));
    if (!falls) continue;
    const down = { ...state, r: state.r + 1 };
    if (zone === 'space' && zoneOf(down) === 'interface' && !await enterAir(actor, { loose: !!actor.system.conditions?.outOfControl })) { if (!unitDestroyed(actor)) await writeDoc(actor, { 'system.flight.velocity': 0 }); continue; }
    await writeDoc(actor, { 'flags.mech-foundry.air': { ...down, trail: [[state.q, state.r], [down.q, down.r]] } });
    fell.push(name);
    if (airUnits(combat).some(u => u.state?.docked?.to === actor.uuid)) await (await import("./tw-contact.mjs")).takeAlong(actor);
    await afterAir(actor);
  }
  if (fell.length) await ChatMessage.create({ content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-arrow-down-long"></i> The planet pulls a hex closer: ${fell.map(n => foundry.utils.escapeHTML?.(n) ?? n).join(', ')}.</div>` });
}

/** What the panel says about a hex: where it is, and what that means. */
export function placeText(actor, at) {
  const { planet } = airBattle();
  if (planet === null || airState(actor)?.low) return '';
  const zone = zoneOf(at), away = planet - rowOf(at);
  if (zone === 'space') return away > 10 ? '' : `${away} hex${away === 1 ? '' : 'es'} above the atmosphere: it falls one every turn.`;
  if (zone === 'interface') return `At the edge of the atmosphere. Safe up to velocity ${safeSpeed(at)}; back into space takes a thrust of 4.`;
  return zone === 'air' ? `In the air, ${5 - (rowOf(at) - planet)} hexes up. Safe up to velocity ${safeSpeed(at)}, loses 1 a turn${rounded(actor) ? '. She keeps her nose up' : '. At 0 it falls'}.` : 'At ground level: it goes on to the air map around the battle, at altitude 10.';
}
