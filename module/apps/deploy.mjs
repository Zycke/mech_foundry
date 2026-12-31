/**
 * Put an MTOE unit, with all its sub-units, on the map being viewed: a linked token for each of its actors, in rows by
 * unit around the middle of the view, and into the encounter if wanted.
 */
import { askForm } from "../helpers/form-dialog.mjs";
import { blockTree, blockType } from "../helpers/locations.mjs";
import { crewState } from "../helpers/roster.mjs";
import { unitDestroyed } from "../helpers/tw-status.mjs";
import { wrecked } from "../helpers/tw-upkeep.mjs";
import { unitDamageStatus } from "../helpers/cargo.mjs";
import { unmustered } from "../helpers/ranks.mjs";
import { applyVeterancy, levelOf, skillText } from "../helpers/veterans.mjs";
import { lacking, mayMuster, musterUnit } from "./muster.mjs";

const num = (v) => Number(v) || 0, PER_ROW = 6;
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));
const TROOPS = ['infantry', 'battle_armor'], PLACES = ['naval_ship', 'installation', 'small_craft'];

/**
 * What a unit has to put on a map: { rows: [{ actor, unit, note, pick, there }], empty: [names of units with people but no actor] }.
 * `pick`: ticked at first; `there`: it is on this map already.
 */
export function deployable(company, boxId, scene) {
  const rows = [], empty = [], here = new Set([...(scene?.tokens ?? [])].filter(t => t.actorLink).map(t => t.actorId));
  const all = company.system.mtoe || [];
  for (const box of blockTree(all, boxId)) {
    const def = blockType(box), actors = (box.units || []).map(u => game.actors.get(u.actorId)).filter(Boolean), unit = box.callsign || box.name || 'Unit';
    if (def.troop === 'infantry' ? unmustered(all, box) > 0 : !actors.length && !def.anchored && (box.personnel || []).some(p => p.status !== 'KIA')) empty.push(unit);
    for (const actor of actors) {
      const crew = crewState(actor), alone = def.paired && !crew?.linked && !(box.personnel || []).some(p => p.vehicleId === actor.id && p.status !== 'KIA');
      const lost = TROOPS.includes(actor.type) ? unitDestroyed(actor) : !PLACES.includes(actor.type) && wrecked(actor), there = here.has(actor.id), aside = PLACES.includes(actor.type) && box.id !== boxId;
      const note = there ? 'On this map already' : lost ? 'Destroyed' : crew?.status === 'KIA' ? 'Its crew is dead' : alone ? 'No crew' : unitDamageStatus(actor) === 'Damaged' ? 'Damaged' : '';
      rows.push({ actor, box, unit, skills: skillText(actor, levelOf(all, box)), note, there, pick: !there && !lost && !alone && crew?.status !== 'KIA' && !aside });
    }
  }
  return { rows, empty };
}

/**
 * Where tokens go: a row for each unit (longer ones wrap), centered on `middle`, a space apart, inside the scene and off the
 * tokens in `taken` if there is room. `list`: [{ unit, w, h }] in pixels; `rect`, `taken`: { x, y, w, h }. Returns [{ x, y }], one for each.
 */
export function formation(list, { middle, rect, gap, taken = [] }) {
  const rows = [];
  for (const [i, t] of list.entries()) {
    const last = rows.at(-1);
    if (last && last.unit === t.unit && last.items.length < PER_ROW) last.items.push({ ...t, i }); else rows.push({ unit: t.unit, items: [{ ...t, i }] });
  }
  const wide = (row) => row.items.reduce((s, t) => s + t.w + gap, -gap), tall = (row) => Math.max(...row.items.map(t => t.h));
  const w = Math.max(...rows.map(wide)), h = rows.reduce((s, r) => s + tall(r) + gap, -gap), at = [];
  let y = 0;
  for (const row of rows) {
    let x = (w - wide(row)) / 2;
    for (const t of row.items) { at[t.i] = { x, y, w: t.w, h: t.h }; x += t.w + gap; }
    y += tall(row) + gap;
  }
  // All of it together goes to the nearest place that is free, or else to the middle.
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi))), put = (dx, dy) => ({ x: clamp(middle.x - w / 2 + dx, rect.x, rect.x + rect.w - w), y: clamp(middle.y - h / 2 + dy, rect.y, rect.y + rect.h - h) });
  const free = (o) => at.every(t => !taken.some(k => o.x + t.x < k.x + k.w && k.x < o.x + t.x + t.w && o.y + t.y < k.y + k.h && k.y < o.y + t.y + t.h));
  let from = put(0, 0);
  search: for (let ring = 0; ring <= 12; ring++) for (let a = -ring; a <= ring; a++) for (const [dx, dy] of [[a, ring], [a, -ring], [ring, a], [-ring, a]]) {
    const o = put(dx * gap, dy * gap);
    if (free(o)) { from = o; break search; }
  }
  return at.map(t => ({ x: Math.round(from.x + t.x), y: Math.round(from.y + t.y) }));
}

/** Ask what goes on the map, and place it. Returns the tokens. */
export async function deployUnit(company, boxId) {
  const scene = canvas.scene, box = (company.system.mtoe || []).find(b => b.id === boxId);
  if (!box) return null;
  if (!scene || !canvas.ready) return void ui.notifications.warn("Open the map they go to first.");
  let { rows, empty } = deployable(company, boxId, scene);
  // Nobody there has an actor: make them first.
  if (!rows.length && lacking(company, boxId).length && mayMuster()) { if (!await musterUnit(company, boxId)) return null; ({ rows, empty } = deployable(company, boxId, scene)); }
  const name = box.callsign || box.name || 'Unit';
  const hint = empty.length ? `<p class="hint">${esc(empty.slice(0, 6).join(', '))}${empty.length > 6 ? ` and ${empty.length - 6} more` : ''}: people without an actor. "Make actors" in the unit's details on the MTOE makes them for infantry.</p>` : '';
  if (!rows.length) return void ui.notifications.warn(empty.length ? `${name} has people but no actors: drag a 'Mech, vehicle, fighter, platoon or squad into it on the MTOE first.` : `${name} has nothing to put on a map.`);
  const mine = (a) => a.isOwner, combat = game.combat, may = game.user.isGM || !!combat, enemy = !company.hasPlayerOwner && game.user.isGM;
  const pick = await askForm({
    title: `Deploy: ${name}`, label: 'Deploy', icon: 'fa-solid fa-location-dot',
    content: `<div class="mf-recover mf-deploy"><p>To ${esc(scene.name)}, around the middle of your view. Their tokens are the units themselves: what happens to them there is on their sheets.</p>
      ${rows.map((r, i) => `<label class="row"><input type="checkbox" name="u_${i}" ${r.pick && mine(r.actor) ? 'checked' : ''} ${r.there || !mine(r.actor) ? 'disabled' : ''} /><span><b>${esc(r.actor.name)}</b><small>${esc([r.unit, r.skills].filter(Boolean).join(' · '))}</small></span><span>${esc(mine(r.actor) ? r.note : 'Not yours')}</span></label>`).join('')}
      ${hint}
      <div class="form-group"><label>Side</label><select name="side">${[[1, 'Friendly'], [0, 'Neutral'], [-1, 'Enemy']].map(([v, l]) => `<option value="${v}" ${v === (enemy ? -1 : 1) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${may ? `<div class="form-group"><label>Add them to the encounter${combat ? '' : ' (a new one)'}</label><input type="checkbox" name="fight" checked /></div>` : '<p class="hint">There is no encounter to add them to: the GM starts one.</p>'}</div>`,
    read: (f) => ({ list: rows.filter((_r, i) => f[`u_${i}`].checked), side: num(f.side.value), fight: !!f.fight?.checked })
  });
  if (!pick?.list.length) return null;
  // Pilots and crews without a character fight as well as their unit.
  for (const r of pick.list) await applyVeterancy(company.system.mtoe, r.box, [r.actor]);
  return placeTokens(scene, pick.list, { side: pick.side, fight: pick.fight });
}

/** Make the tokens: `list` as from deployable. */
export async function placeTokens(scene, list, { side = 1, fight = false, spots: given = null, quiet = false } = {}) {
  const px = num(scene.grid?.size) || 100, d = scene.dimensions ?? {}, r = d.sceneRect ?? { x: 0, y: 0, width: num(scene.width), height: num(scene.height) }, rect = { x: r.x, y: r.y, w: r.width, h: r.height };
  const others = [...(scene.tokens ?? [])], level = canvas.level?.id ?? others.find(t => t.level !== undefined)?.level, view = canvas.stage?.pivot;
  // Where the user looks, if that is on the map.
  const middle = view && view.x >= rect.x && view.x <= rect.x + rect.w && view.y >= rect.y && view.y <= rect.y + rect.h ? { x: view.x, y: view.y } : { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const sized = list.map(({ actor, unit }) => ({ unit, w: (num(actor.prototypeToken?.width) || 1) * px, h: (num(actor.prototypeToken?.height) || 1) * px }));
  const spots = given ?? formation(sized, { middle, rect, gap: px, taken: others.map(t => ({ x: t.x, y: t.y, w: (num(t.width) || 1) * px, h: (num(t.height) || 1) * px })) });
  const data = [];
  for (const [i, { actor }] of list.entries()) {
    const more = { ...spots[i], actorLink: true, disposition: side, hidden: false, ...(level !== undefined ? { level } : {}) }, doc = await actor.getTokenDocument(more, { parent: scene }), at = doc.getSnappedPosition?.(spots[i]);
    const token = doc.toObject();
    delete token._id;
    data.push({ ...token, ...more, actorId: actor.id, ...(Number.isFinite(at?.x) && Number.isFinite(at?.y) ? { x: at.x, y: at.y } : {}) });
  }
  const tokens = await scene.createEmbeddedDocuments('Token', data);
  if (fight && tokens.length) {
    const combat = game.combat ?? (game.user.isGM ? await Combat.implementation.create({ scene: scene.id, active: true }) : null), known = new Set([...(combat?.combatants ?? [])].map(c => c.tokenId));
    await combat?.createEmbeddedDocuments('Combatant', tokens.filter(t => !known.has(t.id)).map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId, hidden: !!t.hidden })));
  }
  if (quiet) return tokens;
  // Picked, so that they can be dragged into place together.
  canvas.tokens?.releaseAll?.();
  for (const t of tokens) t.object?.control?.({ releaseOthers: false });
  ui.notifications.info(`${tokens.length} token${tokens.length === 1 ? '' : 's'} placed and selected: drag them to where they belong.`);
  return tokens;
}
