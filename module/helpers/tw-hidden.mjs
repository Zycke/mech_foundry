/**
 * Units in ambush (core rulebook pp. 230-231). The GM hides a unit with the button on
 * its token's HUD: the token is hidden from the players and marked as lying in wait
 * (a token that is only hidden isn't: it may be waiting to come on). It is found
 * - when an enemy ends its move next to it (30 m, one hex) or walks through its hex.
 *   It may then fire at once at whoever found it, ignoring that unit's movement, and
 *   can't move this phase;
 * - at the end of the Movement Phase, by an active probe in range that enemy ECM
 *   doesn't stop (stealth armor: a Bloodhound only). It gets no such shot;
 * - when an area-effect attack strikes it.
 * Probes find minefields then too: 2D6, 10+, or 7+ for mines a weapon delivered
 * (Tactical Operations; MegaMek ServerHelper.detectMinefields).
 * The GM's client does it.
 */
import { rolled } from "./dice.mjs";
import { enemyECM, ecmSources, sideOf } from "./tw-ecm.mjs";
import { unitGear } from "./tw-gear.mjs";
import { stealthActive } from "./tw-armor.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { regionHas, tokenCenter } from "./tw-terrain.mjs";
import { mineRegions, revealField } from "./tw-mines.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const UNITS = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry']);
const esc = (t) => foundry.utils.escapeHTML?.(String(t ?? '')) ?? String(t ?? '');
const mine = () => game.user?.isGM && (!game.users?.activeGM || game.users.activeGM === game.user);

/** Is this token lying in wait? */
export const inAmbush = (doc) => !!doc?.hidden && !!doc.flags?.['mech-foundry']?.ambush;

/** Lie in wait, or stop it (GM). */
export async function toggleAmbush(doc) {
  const on = !inAmbush(doc);
  await doc.update({ hidden: on, flags: { 'mech-foundry': { ambush: on } } });
  ui.notifications.info(on ? `${doc.name} lies in wait: hidden from the players until an enemy comes up to it or a probe finds it.` : `${doc.name} is in the open.`);
  return on;
}

/** Bring a hidden unit into the open. `by`: the enemy unit that found it; `shot`: it may fire on that unit at once. */
export async function reveal(doc, { by = null, how = '', shot = false } = {}) {
  await doc.update({ hidden: false, flags: { 'mech-foundry': { ambush: false } } });
  const key = currentTurnKey();
  if (key && doc.actor) await doc.actor.update({ 'flags.mech-foundry.found': { key, target: shot && by ? by.uuid : '' } });
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ token: doc }),
    content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-user-ninja"></i> ${esc(doc.name)} was hiding here: ${esc(how)}.${shot && by ? ` It may fire at ${esc(by.name)} now, before the other moves on; that is all it does this turn.` : ''}</div>` });
}

/** How near a path (points in pixels) comes to a point. */
function nearest(points, p) {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[Math.max(0, i - 1)], b = points[i], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** A unit has moved along `points` (centres): which enemies in ambush does it run into? Jumping and flying units only find them where they land. */
export function ambushersMet(doc, points, { over = false, last = true } = {}) {
  const scene = doc.parent, px = sceneHexPixels(scene), end = points.at(-1);
  return [...(scene?.tokens ?? [])].filter(d => d !== doc && inAmbush(d) && UNITS.has(d.actor?.type) && !unitDestroyed(d.actor) && sideOf(d) !== sideOf(doc)).filter(d => {
    const c = tokenCenter(d);
    return (last && Math.hypot(c.x - end.x, c.y - end.y) <= px * 1.01) || (!over && nearest(points, c) < px / 2);
  });
}

/** End of the Movement Phase: what the active probes find. Returns lines for the GM. */
export async function probeSweep(combat) {
  if (!mine()) return [];
  const out = [], seen = new Set(), tokens = globalThis.canvas?.tokens?.placeables ?? [], sources = ecmSources(tokens);
  for (const c of combat?.combatants ?? []) {
    const doc = c.token, actor = c.actor, probe = actor && doc?.parent && !seen.has(doc.id) ? unitGear(actor).probe : null;
    if (doc) seen.add(doc.id);
    if (!probe?.working || inAmbush(doc) || unitDestroyed(actor) || actor.system?.conditions?.shutdown || stealthActive(actor)) continue;
    const scene = doc.parent, px = sceneHexPixels(scene), at = tokenCenter(doc), side = sideOf(doc), blood = probe.kind === 'bloodhound';
    const jammed = (p) => !!enemyECM(side, p, p, { sources, pxPerHex: px, angel: blood });
    if (jammed(at)) continue;
    const reach = probe.range * px * 1.001;
    for (const d of [...(scene.tokens ?? [])]) {
      if (!inAmbush(d) || sideOf(d) === side || !d.actor || unitDestroyed(d.actor) || (!blood && stealthActive(d.actor))) continue;
      const p = tokenCenter(d);
      if (Math.hypot(p.x - at.x, p.y - at.y) > reach || jammed(p)) continue;
      await reveal(d, { by: actor, how: `${doc.name}'s ${probe.name || 'active probe'} finds it` });
      out.push(d.name);
    }
    for (const f of mineRegions(scene)) {
      if (f.revealed || !inReach(f, at, reach, px)) continue;
      const r = await rolled("2d6"), tn = f.region.flags?.['mech-foundry']?.mines?.delivered ? 7 : 10;
      if (r.total < tn) continue;
      await revealField(scene, f.uuid);
      out.push('a minefield');
      await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ token: doc }), content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-land-mine-on"></i> ${esc(doc.name)}'s ${esc(probe.name || 'active probe')} finds a minefield (${r.total}, ${tn}+).</div>` });
    }
  }
  return out;
}

/** Does a field reach into this circle? (its laid hex, or points around the circle) */
function inReach(f, at, reach, px) {
  if (f.patch) return Math.hypot(f.patch.x - at.x, f.patch.y - at.y) <= reach;
  for (let r = 0; r <= reach; r += px / 2) for (let a = 0; a < 360; a += r ? 15 : 360) if (regionHas(f.region, { x: at.x + r * Math.sin(a * Math.PI / 180), y: at.y - r * Math.cos(a * Math.PI / 180) })) return true;
  return false;
}

function hudButton(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0], doc = hud.object?.document;
  if (!root || !game.user.isGM || !UNITS.has(doc?.actor?.type) || root.querySelector('.mf-ambush')) return;
  const b = document.createElement('button'), text = inAmbush(doc) ? 'In ambush: bring it into the open' : 'Lie in ambush: hidden until an enemy comes up to it or a probe finds it';
  Object.assign(b, { type: 'button', className: `control-icon mf-ambush${inAmbush(doc) ? ' active' : ''}`, title: text, innerHTML: '<i class="fas fa-user-ninja"></i>' });
  b.setAttribute('aria-label', text);
  b.addEventListener('click', async (ev) => { ev.preventDefault(); ev.stopPropagation(); b.classList.toggle('active', await toggleAmbush(doc)); });
  (root.querySelector('.col.left') ?? root).append(b);
}

export function registerHiddenUnits() {
  Hooks.on("renderTokenHUD", hudButton);
  Hooks.on("moveToken", async (doc, movement, options = {}) => {
    if (!mine() || options.mfSystem || !game.combat?.started || !UNITS.has(doc.actor?.type) || inAmbush(doc)) return;
    const { moveRecord } = await import("./tw-movement.mjs"), { flies } = await import("./tw-displace.mjs");
    const from = movement?.origin ?? doc._source, way = [from, ...(movement?.passed?.waypoints ?? []), doc._source ?? doc];
    let at = { x: from.x, y: from.y };
    const points = way.map(w => tokenCenter(doc, at = { x: w.x ?? at.x, y: w.y ?? at.y }));
    const over = moveRecord(doc.actor)?.mode === 'jumped' || flies(doc.actor);
    for (const d of ambushersMet(doc, points, { over, last: !movement?.pending?.waypoints?.length })) {
      await reveal(d, { by: doc.actor, how: `${doc.name} runs into it`, shot: game.combat.phaseName === 'Movement' });
    }
  });
}
