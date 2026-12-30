/**
 * Units on legs, wheels and tracks go forward or backward, never sideways (TW:
 * a 'Mech enters the hex in front of it or the one behind; lateral shifts are
 * for four-legged 'Mechs, which aren't in yet). A hexside covers 60°, so on a
 * gridless map every leg of a move has to run within 30° of straight ahead or
 * straight back. Infantry and battle armor go where they like, and so does
 * anything that jumps, is pushed, or is put back with an undo. Backing up, a
 * 'Mech can change one level at a time, with a Piloting roll, and other units none; a prone 'Mech only turns or tries to stand; and in
 * its Movement Phase no unit goes further than its MP (tw-range.mjs).
 *
 * Foundry asks before a move (preMoveToken) and only takes a yes or no at once.
 * So such a drag is refused, and whoever made it is then offered what may be
 * done instead: a jump, going as far as it can, or for the GM, to put the unit
 * there regardless.
 */
import { HEXSIDE, facingAfter, hexsideTurns, relativeAngle, tokenFacing, turnsCostMP } from "./tw-facing.mjs";
import { TRACKED_TYPES, mayMoveOutOfPhase, moveCounts, moveRecord, movedThisTurn, setMovement, turnsFree } from "./tw-movement.mjs";
import { moveBlockReason, movementLimit } from "./tw-phase.mjs";
import { costText, movePreview, pathInReach } from "./tw-range.mjs";
import { GROUND_HEX_M, measureMeters, metersToHexes } from "./tw-scale.mjs";
import { tokenCenter } from "./tw-terrain.mjs";
import { submarineDepth } from "./tw-water.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
const SLACK = 1; // degrees: token positions are whole pixels
const JITTER = 4; // px: shorter legs have no direction to speak of

/** World setting: are units held to these rules? (on by default) */
export function headingRuleOn() {
  try { return game.settings.get("mech-foundry", "noSidewaysMoves") !== false; } catch { return true; }
}

/** Does a path (points in canvas px) leave the 60° ahead of or behind a facing anywhere? */
export function goesSideways(facing, points) {
  const side = HEXSIDE / 2 + SLACK;
  return points.some((b, i) => {
    const a = points[i - 1];
    if (!a || b.free || Math.hypot(b.x - a.x, b.y - a.y) < JITTER) return false;
    const fa = relativeAngle(a, facing, b);
    return Math.min(fa, 360 - fa) > side && Math.abs(fa - 180) > side;
  });
}

/** The whole of a move, centre to centre from where the token stands. Legs it is lifted over (Foundry's "displace") are free. */
function wholePath(doc, movement) {
  const from = movement.origin ?? doc._source, path = [{ x: num(from.x), y: num(from.y) }], centre = tokenCenter(doc, path[0]);
  const dx = centre.x - path[0].x, dy = centre.y - path[0].y;
  for (const w of [...(movement.passed?.waypoints ?? []), ...(movement.pending?.waypoints ?? [])]) {
    const last = path.at(-1);
    path.push({ x: num(w.x ?? last.x), y: num(w.y ?? last.y), free: w.action === 'displace' });
  }
  return path.map(p => ({ ...p, x: p.x + dx, y: p.y + dy }));
}

/**
 * Why a unit can't follow this path (centre to centre), or null: { key, why }.
 * - 'prone': a 'Mech on the ground can only turn or try to stand;
 * - 'sideways': it goes neither forward nor backward;
 * - 'level': it changes levels while backing up (a 'Mech with sound legs may, one level at a time);
 * - 'bottom': a submarine lies on the sea floor;
 * - 'range': it hasn't the MP (only while its movement is counted).
 */
export function pathRefusal(doc, path) {
  const actor = doc?.actor;
  if (!TRACKED_TYPES.has(actor?.type) || path.slice(1).every(p => p.free)) return null;
  if (actor.type === 'mech' && actor.system?.conditions?.prone) return { key: 'prone', why: "is prone: it can only turn, or stand up first" };
  const facing = tokenFacing(doc._source ?? doc), rec = currentTurnKey() ? moveRecord(actor) : null, jumped = !!rec?.modeSet && rec.mode === 'jumped';
  if (turnsCostMP(actor) && !jumped && goesSideways(facing, path)) return { key: 'sideways', why: "can only move forward or backward. Turn first (Q / E), then move" };
  if (path.some(p => p.free)) return null;
  // On the sea floor a submarine can only go up (TW p. 56).
  const sub = submarineDepth(actor);
  if (sub?.depth && sub.depth === sub.bottom) return { key: 'bottom', why: "lies on the bottom: it has to come up a level before it can move" };
  const p = movePreview(actor, path, { scene: doc.parent ?? globalThis.canvas?.scene, facing });
  if (p?.backedLevels && !jumped && turnsCostMP(actor)) return { key: 'level', why: actor.type === 'mech' ? "can't back up or down more than one level (none with a damaged hip or leg). Turn around first" : "can't change levels while moving backward. Turn around first" };
  if (p?.over && p.counts) return { key: 'range', preview: p, why: `has ${p.limit} ${p.limitLabel} MP${p.backs && p.limit === p.walk ? ' (no running while backing up)' : ''}, and that would take ${p.mp}: ${costText(p)}${p.before ? `, after ${p.before} already used` : ''}` };
  return null;
}

/** The same for a move Foundry is about to make; moves that aren't the unit's own are never refused. */
export function moveRefusal(doc, movement, options = {}) {
  if (!headingRuleOn() || options.mfSystem || !['dragging', 'keyboard'].includes(movement?.method)) return null;
  // Pushed, or displaced by an attack: moved by someone else, whichever way it goes.
  if (currentTurnKey() && game.combat?.phaseName !== 'Movement' && mayMoveOutOfPhase(doc?.actor)) return null;
  return pathRefusal(doc, wholePath(doc, movement));
}

/** Why a unit can't turn in place as this update has it, or null: it hasn't the MP (only while its movement is counted). */
export function turnRefusal(doc, changes) {
  const actor = doc?.actor;
  if (!headingRuleOn() || !moveCounts(actor)) return null;
  const rec = moveRecord(actor), set = rec?.modeSet ? rec.mode : '';
  if (!rec || !turnsCostMP(actor, set) || turnsFree(actor)) return null;
  const turns = hexsideTurns(tokenFacing(doc._source ?? doc), facingAfter(doc, changes));
  const mp = movedThisTurn(actor).mp, lim = movementLimit(actor, '') ?? {}, walks = set === 'walked' || rec.backward > 0;
  const limit = num(walks ? lim.walk : lim.run), label = walks ? lim.walkLabel : lim.limitLabel;
  return !turns || mp + turns <= limit ? null : `${doc.name || actor.name} has ${Math.max(0, limit - mp) || 'no'} MP left to turn with: ${mp} of ${limit} ${label} MP are used, and that takes ${turns}.`;
}

/** Could it jump there instead? Only in its Movement Phase, before it has moved or declared how, and as far as its jets carry it. */
function mayJump(actor, path) {
  if (!currentTurnKey() || game.combat?.phaseName !== 'Movement' || !(actor.isOwner || game.user.isGM)) return false;
  const rec = moveRecord(actor);
  const far = metersToHexes(measureMeters(path).meters ?? 0, GROUND_HEX_M, { sameHex: false });
  return !!rec && !rec.modeSet && !rec.meters && !rec.turns && num(movementLimit(actor, 'jumped')?.limit) >= Math.max(1, far);
}

/** "Atlas can only move …. Locust is prone …." */
function why(list) {
  const by = new Map();
  for (const { doc, no } of list) by.set(no.why, [...(by.get(no.why) ?? []), doc.name || doc.actor.name]);
  return [...by].map(([text, names]) => `${names.join(', ')} ${text}.`).join(' ');
}

/** Offer what can be done instead of the moves just refused. */
async function offer(list) {
  const jump = list.every(r => !['prone', 'bottom'].includes(r.no.key) && mayJump(r.doc.actor, r.path)), gm = game.user.isGM;
  // As far as each can get, when MP is all that is missing.
  const reach = list.every(r => r.no.key === 'range') ? list.map(r => pathInReach(r.doc.actor, r.path, { scene: r.doc.parent, facing: tokenFacing(r.doc._source ?? r.doc) })) : [];
  const near = reach.length > 0 && reach.some(Boolean);
  if (!jump && !gm && !near) { ui.notifications.warn(why(list)); return; }
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: "It can't move there", icon: 'fa-solid fa-arrows-up-down' },
    content: `<p>${foundry.utils.escapeHTML(why(list))}</p>`,
    buttons: [
      { action: 'stay', label: 'Stay', icon: 'fa-solid fa-ban', default: true },
      ...(near ? [{ action: 'reach', label: 'Go as far as it can', icon: 'fa-solid fa-shoe-prints' }] : []),
      ...(jump ? [{ action: 'jump', label: 'Jump there', icon: 'fa-solid fa-jet-fighter-up' }] : []),
      ...(gm ? [{ action: 'place', label: 'Place it there (no MP)', icon: 'fa-solid fa-hand' }] : [])
    ],
    rejectClose: false
  });
  for (const [i, { doc, path }] of list.entries()) {
    // Back from centres to the token's corner.
    const at = place(doc), to = path.slice(1).map(at);
    if (answer === 'place') await doc.update(to.at(-1), { mfSystem: true });
    else if (answer === 'reach' && reach[i]) await doc.move(reach[i].slice(1).map(at), { method: 'dragging', autoRotate: false });
    else if (answer === 'jump' && mayJump(doc.actor, path)) {
      await setMovement(doc.actor, { mode: 'jumped' });
      await doc.move(to, { method: 'dragging', autoRotate: false });
    }
  }
}
const place = (doc) => { const c = tokenCenter(doc, { x: 0, y: 0 }); return (p) => ({ x: Math.round(p.x - c.x), y: Math.round(p.y - c.y) }); };

export function registerHeadingRule() {
  let refused = [], asking = false, told = 0;
  Hooks.on("preUpdateToken", (doc, changes, options, userId) => {
    if (userId !== game.user.id || options.mfSystem || options.isUndo || !('rotation' in changes) || 'x' in changes || 'y' in changes || moveBlockReason(doc)) return;
    const why = turnRefusal(doc, changes), { rotation } = changes;
    if (!why) return;
    if (!game.user.isGM) ui.notifications.warn(why);
    else if (!asking) {
      asking = true;
      foundry.applications.api.DialogV2.confirm({ window: { title: 'No MP left to turn' }, content: `<p>${foundry.utils.escapeHTML(why)}</p><p>Turn it anyway, at no cost?</p>`, rejectClose: false })
        .then(ok => ok ? doc.update({ rotation }, { mfSystem: true }) : null).finally(() => { asking = false; });
    }
    return false;
  });
  Hooks.on("preMoveToken", (doc, movement, options = {}) => {
    const no = moveRefusal(doc, movement, options);
    if (!no || moveBlockReason(doc)) return;
    if (movement.method === 'keyboard') { // a held key asks many times a second
      if (Date.now() - told > 3000) { told = Date.now(); ui.notifications.warn(why([{ doc, no }])); }
      return false;
    }
    refused.push({ doc, no, path: wholePath(doc, movement) });
    // Several tokens dragged together are asked about once.
    if (refused.length === 1) setTimeout(async () => {
      const list = refused;
      refused = [];
      if (asking) return;
      asking = true;
      try { await offer(list); } catch (err) { console.error("mech-foundry | sideways move", err); } finally { asking = false; }
    }, 0);
    return false;
  });
}
