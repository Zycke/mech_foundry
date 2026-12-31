/**
 * A squadron of the quick air battle attacks the ground (core rulebook, BFS: Aerospace, pp. 160-177, with the attacks of Total Warfare pp. 242-246).
 *
 * - Every fighter that got through makes one attack a round: it strafes (energy weapons at everyone, friend or foe, in five hexes in a row; 2 harder
 *   than a strike; its heat counts once), strikes (all its forward guns at one unit) or drops up to four bombs on a hex (10 damage each to all in it, as hard as its
 *   altitude is high; a miss falls short or long), or dives with as many as it has (no harder for the altitude, but the squadron is at altitude 1 then).
 * - They are set up first, one fighter after the other or several at a time (`planRuns`: { type, keys, p, head, uuid }), and then made together
 *   (`wingAttacks`): what hits one unit from one side is resolved in one go.
 * - Shots are the damage groupings of the quick battle, on Skill, the target's movement and terrain. Heat: tw-air-quick.mjs.
 */
import { damageKind } from "./tw-armor.mjs";
import { attackSide, tokenFacing } from "./tw-facing.mjs";
import { resolveDamageAgainst } from "./tw-combat.mjs";
import { autoAttackMods, terrainMods } from "./tw-movement.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { hexAt, terrainRegions, tokenCenter } from "./tw-terrain.mjs";
import { sceneHexPixels } from "./tw-scale.mjs";
import { postCard } from "./tw-falls.mjs";
import { isAero } from "./tw-aero.mjs";
import { placeWing, wingHead } from "./tw-wings.mjs";
import { standInSystem } from "./tw-air-detail.mjs";
import { spentText } from "./tw-supplies.mjs";
import { MOST_BOMBS, STRIP, along, battleScene, inStrip, scatterBombs, unitAt } from "./tw-air-runs.mjs";
import { addHeat, ammoWrite, d6s, forward, heatOf, ledWing, mayLead, punch, quickEntries, spendShots, volleyAt, wingRecord, wings } from "./tw-air-quick.mjs";

const num = (v) => Number(v) || 0, sum = (list) => list.reduce((t, x) => t + num(x), 0), signed = (v) => `${v > 0 ? '+' : '−'}${Math.abs(v)}`;
/** How high they come in, and what strafing and bombs from there add to a strike's number. */
const ALTITUDE = 3, HARDER = { strike: 0, strafe: 2, bomb: ALTITUDE, dive: 0 };
export const RUNS = { strafe: 'Strafe', strike: 'Strike', bomb: 'Bomb', dive: 'Dive bomb' };
const BOMBS = ['bomb', 'dive'], most = (type) => type === 'dive' ? Infinity : MOST_BOMBS;

/* ---------------- Who, and with what ---------------- */

/** A fighter of an entry by name, whatever becomes of the others: its actor, or its place in the list. */
export const keyOf = (e, x) => x.actor?.id ?? `#${e.list.indexOf(x)}`;
const systemOf = (e, x) => x.actor ? x.actor.system : standInSystem(e.actor, x.state);
/** The fighters that can still attack this round, but for those planned already. */
export function readyFor(e, planned = []) {
  if (!e?.through || e.struck === true) return [];
  const gone = new Set([...(Array.isArray(e.struck) ? e.struck : []), ...planned.flatMap(a => a.keys)]);
  return e.list.filter(x => !gone.has(keyOf(e, x)) && !x.state?.shut);
}
export const bombsOf = (e, x) => Math.max(0, num((x.actor ?? e.actor).system.bombs) - (x.actor ? 0 : num(x.state?.bombs)));
const strafes = (w) => ['energy', 'reengineered', 'flame', 'plasma'].includes(damageKind(w));
/** What a fighter fires in this attack, as hot as it is: { groups, damage, heat }. */
export function gunsFor(e, x, type) {
  if (type === 'strike') return { groups: x.card.groups, damage: x.card.damage, heat: num(x.card.heat) };
  const sys = systemOf(e, x), guns = (sys.weapons ?? []).filter(w => !w.destroyed && punch(w) > 0 && forward(w) && strafes(w)), sinks = x.card.base?.sinks ?? 0;
  return volleyAt(sum(guns.map(punch)), sys.conventional ? 0 : sum(guns.map(w => w.heat)), sinks, heatOf(x), e.fire === 'all');
}
/** Why nobody left can make this attack, or ''. */
export function runWhy(e, type, planned = []) {
  const list = readyFor(e, planned);
  if (!list.length) return planned.length ? 'Everybody has an attack planned.' : 'Everybody has attacked this round, or is shut down.';
  if (BOMBS.includes(type)) return list.some(x => bombsOf(e, x) > 0) ? '' : 'They carry no bombs (set them on the sheet).';
  return list.some(x => gunsFor(e, x, type).groups > 0) ? '' : type === 'strafe' ? 'No energy weapon to strafe with, or too hot to fire it.' : 'No gun left, or too hot to fire.';
}

/* ---------------- Setting them up ---------------- */

/**
 * Let the user place attacks on the map, `each` fighters at a time, until nobody is left or they stop (right-click). `add` hears of each as it is placed.
 * `placeAt(shape, hint)`: { x, y, rotation } or null (tests).
 */
export async function planRuns(e, type, { each = 1, planned = [], add = null, placeAt = null } = {}) {
  const scene = battleScene(), px = sceneHexPixels(scene), { AOEHelper } = placeAt ? {} : await import("./aoe-helper.mjs"), { AirMap } = placeAt ? {} : await import("../apps/air-map.mjs"), app = AirMap?.open ? AirMap.instance : null, out = [];
  const place = placeAt ?? ((shape, hint) => AOEHelper._placeRegionInteractive({ name: 'Attack run', color: '#ffa62b', shape, hint })), can = (x) => BOMBS.includes(type) ? bombsOf(e, x) > 0 : gunsFor(e, x, type).groups > 0;
  let head = wingHead(wings()[e.id]);
  await app?.minimize?.();
  try {
    for (;;) {
      const left = readyFor(e, [...planned, ...out]).filter(can), who = left.slice(0, Math.max(1, each));
      if (!who.length) break;
      const names = e.real ? who.map(x => x.name).join(', ') : `${who.length} of ${e.name}`, more = left.length - who.length, stop = `${more ? ` ${more} more to place.` : ''} Right-click or Escape to stop.`;
      const p = type === 'strafe' ? await place({ type: 'line', x: 0, y: 0, length: STRIP * px, width: px, rotation: ((head * 60 - 90) % 360 + 360) % 360 }, `${names}: place the strip to strafe, 5 hexes from where you click, the way the squadron flies.${stop}`)
        : await place({ type: 'circle', x: 0, y: 0, radius: px / 2 }, `${names}: ${BOMBS.includes(type) ? 'place the hex to bomb' : 'click the unit to strike'}.${stop}`);
      if (!p) break;
      // A strip that was turned while it was placed stays that way for those after it.
      if (type === 'strafe' && Number.isFinite(p.rotation)) head = (((p.rotation + 90) / 60) % 6 + 6) % 6;
      const at = { x: p.x, y: p.y }, doc = type === 'strike' ? unitAt(scene, at) : null, met = type === 'strafe' ? inStrip(scene, at, head) : [];
      if (type === 'strike' && !doc) { ui.notifications.warn('Nobody is there.'); continue; }
      if (type === 'strafe' && !met.length) { ui.notifications.warn('Nobody is in that strip.'); continue; }
      const run = { type, keys: who.map(x => keyOf(e, x)), names, p: doc ? tokenCenter(doc) : at, head, ...(doc ? { uuid: doc.uuid } : {}), what: BOMBS.includes(type) ? `up to ${sum(who.map(x => Math.min(most(type), bombsOf(e, x))))} bombs` : doc ? doc.name : met.map(t => t.name).join(', ') };
      out.push(run);
      add?.(run);
    }
  } finally { await app?.maximize?.(); }
  return out;
}

/* ---------------- Making them ---------------- */

/** The numbers against a ground unit, before Skill: { mods, more }. */
function against(e, doc) {
  const hex = hexAt(tokenCenter(doc), terrainRegions(doc.parent)), woods = hex.woods ? (hex.woods === 'light' ? 'light' : hex.woods) : 'none';
  const mods = [...autoAttackMods(e.actor, null, doc.actor), ...terrainMods({ targetWoods: woods })].filter(m => m.value);
  return { mods, more: sum(mods.map(m => m.value)) };
}

/**
 * Make the attacks that were set up (the GM's client does it for a player who leads the squadron). A `strike` may give its target as `doc`. Returns { hits, notes }, or null.
 */
export async function wingAttacks(entry, attacks) {
  if (!game.user.isGM) return mayLead(entry) && await relayRequest('wingRuns', { combat: game.combat?.id, id: entry.id, attacks: attacks.map(({ type, keys, p, head, uuid = '' }) => ({ type, keys, p, head, uuid })) }) ? { hits: null, notes: [] } : null;
  const e = quickEntries().find(x => x.id === entry?.id), ready = e?.wing ? new Map(readyFor(e).map(x => [keyOf(e, x), x])) : new Map(), scene = attacks.find(a => a.doc)?.doc.parent ?? battleScene(), px = sceneHexPixels(scene);
  if (!game.user.isGM || !ready.size) { ui.notifications.warn(e?.through ? `${e.name} has made its attacks this round.` : 'It didn\'t get through this round.'); return null; }
  const rolls = [], notes = [], frags = [], falls = [], used = new Map(), tally = new Map(), done = [], lost = [];
  let hits = 0;
  beginRecording();
  for (const a of attacks) {
    const list = a.keys.map(k => ready.get(k)).filter(Boolean), docs = a.type === 'strafe' ? inStrip(scene, a.p, a.head).map(t => t.doc) : a.type === 'strike' ? [a.doc ?? [...(scene?.tokens ?? [])].find(t => t.uuid === a.uuid)].filter(Boolean) : [];
    if (!list.length) continue;
    const who = e.real ? list.map(x => x.name).join(', ') : `${list.length} fighter${list.length === 1 ? '' : 's'}`, span = (v) => { const l = Math.min(...v), h = Math.max(...v); return l === h ? `${l}` : `${l}–${h}`; };
    if (BOMBS.includes(a.type)) {
      const results = [];
      for (const x of list) {
        const n = Math.min(most(a.type), bombsOf(e, x));
        if (!n) continue;
        for (let i = 0; i < n; i++) { const total = await d6s(2, rolls), tn = Math.max(2, x.card.skill + HARDER[a.type]); results.push({ label: `${e.real ? x.name : 'A fighter'}'s bomb${n > 1 ? ` ${i + 1}` : ''}`, tn, total, success: total >= tn }); }
        x.bombed = n;
        if (!x.actor) x.state = { ...(x.state ?? {}), bombs: num(x.state?.bombs) + n };
      }
      const good = results.filter(r => r.success).length;
      hits += good;
      if (results.length) notes.push(`${who} ${a.type === 'dive' ? 'dive' : 'bomb'}${list.length === 1 && e.real ? 's' : ''}: ${good} of ${results.length} on the hex, on ${span(results.map(r => r.tn))}+.`);
      falls.push(...await scatterBombs(scene, a.p, a.head, results, { rolls, notes, frags, dive: a.type === 'dive' }));
    } else {
      if (!docs.length) notes.push(`${who}: nobody is there any more.`);
      const guns = new Map(list.map(x => [x, gunsFor(e, x, a.type)]));
      for (const doc of docs) {
        const { mods, more } = against(e, doc), c = tokenCenter(doc), d = along(a.head), side = a.side ?? attackSide(doc.actor, tokenFacing(doc), c, { x: c.x - d.x * 10 * px, y: c.y - d.y * 10 * px }), key = `${doc.uuid ?? doc.name}|${side}`, tns = [], groups = [];
        let shots = 0;
        for (const x of list) { const g = guns.get(x), tn = Math.max(2, x.card.skill + more + HARDER[a.type]); if (g.groups) tns.push(tn); for (let i = 0; i < g.groups; i++, shots++) if (await d6s(2, rolls) >= tn) groups.push(g.damage); }
        hits += groups.length;
        const what = [{ label: 'Skill' }, ...(HARDER[a.type] ? [{ label: 'Strafing', value: HARDER[a.type] }] : []), ...mods].map(m => m.value ? `${m.label} ${signed(m.value)}` : m.label).join(', ');
        notes.push(shots ? `${who} ${a.type === 'strafe' ? 'strafing' : 'at'} ${doc.name || doc.actor.name} on ${span(tns)}+ (${what}): ${groups.length} of ${shots} hit, ${sum(groups)} damage.` : `${who}: too hot to fire, or nothing to fire with.`);
        if (groups.length) { const t = tally.get(key) ?? { doc, side, groups: [] }; t.groups.push(...groups); tally.set(key, t); }
      }
      for (const x of list) { const g = guns.get(x); x.shot = a.type === 'strike' && !!g.groups; spendShots(x, e, used); x.made = docs.length ? g.heat : 0; }
    }
    for (const x of list) { done.push(keyOf(e, x)); ready.delete(keyOf(e, x)); }
    for (const x of list) if (x.made) { const what = await addHeat(x, e, x.made, rolls); if (what) { notes.push(`${e.real ? x.name : 'A fighter'} ${what} from the heat.`); if (what === 'blows up') lost.push(x); } }
  }
  if (!done.length) return null;
  for (const { doc, side, groups } of tally.values()) frags.push({ title: `${doc.name || doc.actor.name}: ${sum(groups)} damage`, ...await resolveDamageAgainst(doc.actor, side, groups, rolls, doc.name || doc.actor.name) });
  // (what is noted by place in the list goes with the list)
  const struck = [...(Array.isArray(e.struck) ? e.struck : []), ...done], keep = e.list.filter(x => !lost.includes(x)), marks = e.real ? struck : keep.map((x, i) => struck.includes(keyOf(e, x)) ? `#${i}` : '').filter(Boolean);
  for (const x of e.list) if (x.actor) { const data = { ...ammoWrite(x), ...(x.bombed ? { 'system.bombs': Math.max(0, num(x.actor.system.bombs) - x.bombed), 'system.bombLoad': Math.max(num(x.actor.system.bombLoad), num(x.actor.system.bombs)) } : {}), ...(lost.includes(x) ? { 'system.structuralIntegrity': { ...x.actor.system.structuralIntegrity, value: 0 } } : {}) }; if (Object.keys(data).length) await writeDoc(x.actor, data); }
  e.list = keep; e.planes = keep.length;
  await game.combat.update({ [`flags.mech-foundry.air.wings.${e.id}`]: { ...wingRecord(e, wings()[e.id]), struck: marks, ...(e.planes ? {} : { through: false }) } });
  if (e.planes) await placeWing(game.combat, e.id, attacks[0].p ?? tokenCenter(attacks[0].doc), attacks.some(a => a.type === 'dive') ? { altitude: 1 } : {});
  if (used.size) notes.push(`Spent: ${spentText({ fuel: 0, ammo: used })}.`);
  await postCard(e.actor, `${e.name}: ground attack`, { results: [], notes, frags, icon: 'fa-jet-fighter' }, rolls);
  const { collapseBuilding } = falls.length ? await import("./tw-buildings.mjs") : {};
  for (const c of falls) await collapseBuilding(c.uuid, { cfBefore: c.cfBefore });
  return { hits, notes };
}

registerRelayHandler('wingRuns', async (payload, userId) => {
  const e = ledWing(payload, userId), at = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y), list = payload.attacks;
  if (!Array.isArray(list) || !list.length || list.length > 60 || (game.combat.started && game.combat.phaseName !== 'Weapon Attack')) throw new Error('Not attacks they can make now');
  if (list.some(a => !(a.type in RUNS) || !Array.isArray(a.keys) || !at(a.p) || !Number.isFinite(a.head))) throw new Error('Not an attack');
  return !!await wingAttacks(e, list.map(a => ({ type: a.type, keys: a.keys.map(String), p: { x: a.p.x, y: a.p.y }, head: a.head, uuid: String(a.uuid ?? '') })));
});

/** The whole squadron, or what is left of it, at one unit. Returns the hits, or null. */
export async function wingStrike(entry, target) {
  const actor = target?.actor, e = quickEntries().find(x => x.id === entry?.id);
  if (!e?.wing || !actor || isAero(actor)) { ui.notifications.warn('Target the ground unit it strikes first.'); return null; }
  return (await wingAttacks(e, [{ type: 'strike', keys: readyFor(e).map(x => keyOf(e, x)), head: wingHead(wings()[e.id]), doc: target.document.actor ? target.document : Object.create(target.document, { actor: { value: actor }, name: { value: target.name } }) }]))?.hits ?? null;
}

/* ---------------- On the map ---------------- */

let root = null;
/** Draw the attacks that are set up (this user's): strips, hexes and the units aimed at. */
export function drawRuns(runs = []) {
  if (root && !root.destroyed) root.destroy({ children: true });
  root = null;
  const layer = globalThis.canvas?.ready ? canvas.interface ?? canvas.stage : null;
  if (!runs.length || !layer || !globalThis.PIXI?.Container) return;
  const px = sceneHexPixels(canvas.scene), thin = px / 26, AMBER = 0xffa62b, DARK = 0x11151a, g = new PIXI.Graphics();
  root = new PIXI.Container();
  root.eventMode = "none"; root.interactiveChildren = false; root.zIndex = 5200;
  root.addChild(g);
  const taken = new Map();
  for (const r of runs) {
    const d = along(r.head), s = { x: -d.y, y: d.x }, at = (f, w = 0) => [r.p.x + d.x * f * px + s.x * w * px, r.p.y + d.y * f * px + s.y * w * px];
    g.lineStyle(thin * 1.4, AMBER, 0.95).beginFill(AMBER, 0.16);
    if (r.type === 'strafe') {
      g.drawPolygon([...at(0, -0.5), ...at(STRIP, -0.5), ...at(STRIP, 0.5), ...at(0, 0.5)]).endFill();
      g.lineStyle(thin * 0.6, DARK, 0.8).beginFill(AMBER, 0.95).drawPolygon([...at(STRIP + 0.5), ...at(STRIP + 0.05, -0.25), ...at(STRIP + 0.05, 0.25)]).endFill();
    } else {
      g.drawCircle(r.p.x, r.p.y, px * (BOMBS.includes(r.type) ? 0.5 : 0.62)).endFill();
      if (r.type === 'strike') for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.lineStyle(thin * 1.6, AMBER, 1).moveTo(r.p.x + x * px * 0.45, r.p.y + y * px * 0.45).lineTo(r.p.x + x * px * 0.8, r.p.y + y * px * 0.8);
      else g.lineStyle(0).beginFill(AMBER, 1).drawCircle(r.p.x, r.p.y, px * 0.13).endFill();
    }
    // Several at one place: their names one under the other.
    const where = r.type === 'strafe' ? at(STRIP / 2) : [r.p.x, r.p.y - px * 0.95], spot = `${Math.round(where[0] / px)},${Math.round(where[1] / px)}`, row = taken.get(spot) ?? 0;
    taken.set(spot, row + 1);
    const t = root.addChild(new PIXI.Text(r.names, { fontFamily: "Signika, Roboto, sans-serif", fontSize: px * 0.32, fontWeight: "700", fill: 0xffe0b0, stroke: DARK, strokeThickness: px * 0.08, lineJoin: "round" }));
    t.anchor.set(0.5); t.position.set(where[0], where[1] - row * px * 0.36);
  }
  layer.addChild(root);
}
