/**
 * Units on legs, wheels and tracks go forward or backward, never sideways (TW:
 * a 'Mech enters the hex in front of it or the one behind; lateral shifts are
 * for four-legged 'Mechs, which aren't in yet). A hexside covers 60°, so on a
 * gridless map every leg of a move has to run within 30° of straight ahead or
 * straight back. Infantry and battle armor go where they like, and so does
 * anything that jumps, is pushed, or is put back with an undo.
 *
 * Foundry asks before a move (preMoveToken) and only takes a yes or no at once.
 * So a sideways drag is refused, and whoever made it is then offered what may be
 * done instead: a jump, or for the GM, to put the unit there regardless.
 */
import { HEXSIDE, tokenFacing, relativeAngle, turnsCostMP } from "./tw-facing.mjs";
import { mayMoveOutOfPhase, moveRecord, setMovement } from "./tw-movement.mjs";
import { moveBlockReason, movementLimit } from "./tw-phase.mjs";
import { currentTurnKey } from "./tw-turn.mjs";

const num = (v) => Number(v) || 0;
const SLACK = 1; // degrees: token positions are whole pixels
const JITTER = 4; // px: shorter legs have no direction to speak of

/** World setting: are units held to forward and backward? (on by default) */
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

/** The whole of a move, from where the token stands. Legs it is lifted over (Foundry's "displace") are free. */
function wholePath(doc, movement) {
  const from = movement.origin ?? doc._source, path = [{ x: num(from.x), y: num(from.y) }];
  for (const w of [...(movement.passed?.waypoints ?? []), ...(movement.pending?.waypoints ?? [])]) {
    const last = path.at(-1);
    path.push({ x: num(w.x ?? last.x), y: num(w.y ?? last.y), free: w.action === 'displace' });
  }
  return path;
}

/** Is this a move by hand that the unit can't make because it goes sideways? */
export function sidewaysMove(doc, movement, options = {}) {
  const actor = doc?.actor;
  if (!headingRuleOn() || options.mfSystem || !['dragging', 'keyboard'].includes(movement?.method) || !turnsCostMP(actor)) return false;
  const rec = currentTurnKey() ? moveRecord(actor) : null;
  if (rec?.modeSet && rec.mode === 'jumped') return false;
  // Pushed, or displaced by an attack: moved by someone else, whichever way it goes.
  if (currentTurnKey() && game.combat?.phaseName !== 'Movement' && mayMoveOutOfPhase(actor)) return false;
  return goesSideways(tokenFacing(doc._source ?? doc), wholePath(doc, movement));
}

/** Could it jump there instead? Only in its Movement Phase, before it has moved or declared how. */
function mayJump(actor) {
  if (!currentTurnKey() || game.combat?.phaseName !== 'Movement' || !(actor.isOwner || game.user.isGM)) return false;
  const rec = moveRecord(actor);
  return !!rec && !rec.modeSet && !rec.meters && !rec.turns && num(movementLimit(actor, 'jumped')?.limit) > 0;
}

const why = (list) => `${list.map(r => r.doc.name || r.doc.actor.name).join(', ')} can only move forward or backward. Turn first (Q / E), then move.`;

/** Offer what can be done instead of the moves just refused. */
async function offer(list) {
  const jump = list.every(r => mayJump(r.doc.actor)), gm = game.user.isGM;
  if (!jump && !gm) { ui.notifications.warn(why(list)); return; }
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: 'No sideways movement', icon: 'fa-solid fa-arrows-up-down' },
    content: `<p>${foundry.utils.escapeHTML(why(list))}</p>`,
    buttons: [
      { action: 'stay', label: 'Stay', icon: 'fa-solid fa-ban', default: true },
      ...(jump ? [{ action: 'jump', label: 'Jump there', icon: 'fa-solid fa-jet-fighter-up' }] : []),
      ...(gm ? [{ action: 'place', label: 'Place it there (no MP)', icon: 'fa-solid fa-hand' }] : [])
    ],
    rejectClose: false
  });
  for (const { doc, waypoints } of list) {
    if (answer === 'place') await doc.update({ x: waypoints.at(-1).x, y: waypoints.at(-1).y }, { mfSystem: true });
    else if (answer === 'jump' && mayJump(doc.actor)) {
      await setMovement(doc.actor, { mode: 'jumped' });
      await doc.move(waypoints, { method: 'dragging', autoRotate: false });
    }
  }
}

export function registerHeadingRule() {
  let refused = [], asking = false, told = 0;
  Hooks.on("preMoveToken", (doc, movement, options = {}) => {
    if (!sidewaysMove(doc, movement, options) || moveBlockReason(doc)) return;
    if (movement.method === 'keyboard') { // a held key asks many times a second
      if (Date.now() - told > 3000) { told = Date.now(); ui.notifications.warn(why([{ doc }])); }
      return false;
    }
    refused.push({ doc, waypoints: wholePath(doc, movement).slice(1).map(({ x, y }) => ({ x, y })) });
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
