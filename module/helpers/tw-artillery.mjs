/**
 * Artillery (Tactical Operations; MegaMek ComputeToHit, ArtilleryAttackAction,
 * ArtilleryWeapon…FireHandler, AreaEffectHelper):
 * - A piece fires at a hex, up to its range in mapsheets (17 hexes each).
 *   Gunnery +4 (core rulebook p. 182). Directly, within 17 hexes and in sight: the
 *   unit's movement and heat and the terrain between too, and the shell lands at
 *   once. Indirectly it is on its way for 0–5 turns.
 * - Shells on their way land at the start of the Weapon Attack Phase; a miss
 *   scatters as many hexes as it missed by; one that lands at once, or an artillery
 *   cannon's, half that.
 * - While a friendly unit sees the hex, each miss makes the next shot of that
 *   unit at the same hex 1 easier, and once it has hit there it can't miss.
 * - The blast does the shell's full damage in its hex and 10 less for every hex
 *   further out (cruise missiles 25, battle armor tubes 2 a trooper), in
 *   5-point groups, coming from where it landed.
 * - Homing rounds land at the end of the Weapon Attack Phase, after TAG: on a
 *   4+ they strike a designated unit within 8 hexes, all in one place, and do
 *   5 damage to whatever else is in that unit's hex; on less, 5 to everything
 *   there (core rulebook p. 190). A unit next to it with a Nemesis pod draws
 *   the round on a 1–3.
 * - An artillery cannon is fired like any other weapon, without the −4 against an
 *   immobile target (core rulebook p. 182).
 * - FASCAM rounds lay a minefield where they land (tw-mines.mjs), smoke rounds
 *   heavy smoke over the hexes the blast would cover (tw-smoke.mjs), and Inferno
 *   IV missiles set their hex and the six around it on fire: 10 heat to whoever
 *   is there.
 */
import { animateBlast } from "./tw-animate.mjs";
import { rolled } from "./dice.mjs";
import { isShip, landed } from "./tw-ship.mjs";
import { autoAttackMods, terrainMods } from "./tw-movement.mjs";
import { actorToken, facingContext, firedThisTurn, gunneryFor, heatToHitMod, resolveDamageAgainst, unitWeapons, weaponBlock } from "./tw-combat.mjs";
import { MUNITIONS, ammoField, isArtillery, isArtilleryCannon, narcPods, shotsLeft, taggedThisTurn } from "./tw-weapons.mjs";
import { attachment, liveTroopers, resolvePlatoonHit } from "./tw-infantry.mjs";
import { skillMod } from "./tw-skills.mjs";
import { fiveGroups, postCard } from "./tw-falls.mjs";
import { arcCheck, attackSide, tokenFacing } from "./tw-facing.mjs";
import { beginRecording, registerRelayHandler, relayRequest, writeDoc } from "./gm-relay.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { sideOf } from "./tw-ecm.mjs";
import { inAmbush, reveal } from "./tw-hidden.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { flies, onMap, stepPoint } from "./tw-displace.mjs";
import { GROUND_HEX_M, metersToHexes, sceneHexPixels } from "./tw-scale.mjs";
import { collapseBuilding, currentCF, damageBuilding } from "./tw-buildings.mjs";
import { hexAt, inTheOpen, mapAttackTerrain, regionHas, terrainRegions, tokenCenter, unitElevation } from "./tw-terrain.mjs";
import { askForm } from "./form-dialog.mjs";

const num = (v) => Number(v) || 0;
const sum = (mods) => mods.reduce((t, m) => t + num(m.value), 0);
const esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);
const inHexes = (n) => `${n} hex${n === 1 ? '' : 'es'}`;
const MAPSHEET = 17, HOMING_HEXES = 8;

/** What a piece fires: { label, damage, falloff, radius (hexes around the one hit), hexes (range), cruise }, or null. */
export function artilleryKind(w, actor = null) {
  if (!isArtillery(w) && !isArtilleryCannon(w)) return null;
  const n = String(w.name), cannon = isArtilleryCannon(w), sheets = (usual) => num(w.rangeL) > 2 ? num(w.rangeL) : usual;
  const row = (label, damage, range, falloff = 10) => ({ label, damage, falloff, radius: Math.max(0, Math.ceil(damage / falloff) - 1), hexes: cannon ? num(w.rangeL) : range * MAPSHEET, cannon });
  if (cannon) return /long/i.test(n) ? row('Long Tom Cannon', 20) : /sniper/i.test(n) ? row('Sniper Cannon', 10) : row('Thumper Cannon', 5);
  if (/tube/i.test(n)) { const t = Math.max(1, actor ? liveTroopers(actor) : 4); return { label: 'Tube Artillery', damage: 3 * t, falloff: 2 * t, radius: 1, hexes: 2 * MAPSHEET, cannon }; }
  if (/cruise/i.test(n)) return { ...row(n, num(n.match(/\/\s*(\d+)/)?.[1]) || 50, sheets(50), 25), cruise: true };
  if (/arrow/i.test(n)) return row('Arrow IV', 20, sheets(8));
  if (/long/i.test(n)) return row('Long Tom', 25, sheets(30));
  return /sniper/i.test(n) ? row('Sniper', 20, sheets(18)) : row('Thumper', 15, sheets(21));
}

/** Turns a shell is on its way, by hexes (Indirect Flight Times; a cruise missile takes longer). */
export function flightTurns(hexes, cruise = false) {
  const h = num(hexes);
  if (cruise) return 1 + Math.floor(h / MAPSHEET / 5);
  const i = [1, 8, 15, 21, 26].findIndex(sheets => h <= sheets * MAPSHEET);
  return i < 0 ? 5 : i;
}

/** The base modifier, near or far. */
export const ARTILLERY_MOD = 4;

/** Where a shot that missed lands: that many hexes off in a random direction. */
export async function scatter(scene, p, hexes, rolls) {
  const n = Math.max(0, Math.round(num(hexes)));
  if (!n) return { p, n, onMap: true };
  const r = await rolled("1d6");
  rolls.push(r);
  const at = stepPoint(p, (r.total - 1) * 60, n, sceneHexPixels(scene));
  return { p: at, n, onMap: onMap(at, scene) };
}

/* -------------------------------------------- */
/*  Marks on the map                            */
/* -------------------------------------------- */

const MARKS = { aim: { color: "#ff4d4d", name: "Incoming" }, blast: { color: "#f2a53a", name: "Blast" } };
async function createMark(scene, { x, y, hexes, kind, id, label }) {
  const visibility = kind === 'aim' ? CONST.REGION_VISIBILITY?.GAMEMASTER ?? 1 : CONST.REGION_VISIBILITY?.ALWAYS ?? 2;
  await scene.createEmbeddedDocuments("Region", [{ name: `${MARKS[kind].name}: ${label}`, color: MARKS[kind].color, visibility,
    flags: { 'mech-foundry': { blast: true, mark: kind, markId: id, round: game.combat?.round ?? null } },
    shapes: [{ type: "circle", x: Math.round(x), y: Math.round(y), radius: Math.round((num(hexes) + 0.5) * sceneHexPixels(scene)), hole: false }] }]);
  return true;
}
/** Draw where a shell is headed (GMs only) or where it went off (removed with the next round's shells). */
async function mark(scene, data) {
  if (!scene) return;
  try { await (game.user.isGM ? createMark(scene, data) : relayRequest('artilleryMark', { sceneId: scene.id, ...data })); }
  catch (e) { console.warn("mech-foundry | could not mark the map", e); }
}
registerRelayHandler('artilleryMark', async ({ sceneId, x, y, hexes, kind, id, label } = {}) => {
  const scene = game.scenes?.get(sceneId);
  if (!scene || !MARKS[kind] || !Number.isFinite(x) || !Number.isFinite(y) || !(hexes >= 0 && hexes <= 10)) throw new Error("Not an artillery mark");
  return createMark(scene, { x, y, hexes, kind, id: String(id ?? '').slice(0, 32), label: String(label ?? '').slice(0, 60) });
});
async function clearMarks(scene, test) {
  const ids = [...(scene?.regions ?? [])].filter(r => r.flags?.['mech-foundry']?.mark && test(r.flags['mech-foundry'])).map(r => r.id).filter(Boolean);
  if (ids.length) await scene.deleteEmbeddedDocuments("Region", ids);
}

/** Mark where a shot is headed, for the GM. */
export const markShot = (scene, m) => mark(scene, { x: m.x, y: m.y, hexes: m.kind.radius, kind: 'aim', id: m.id, label: `${m.weapon}, round ${m.lands}` });
/** How much easier a ship's next orbital shot at that point is, by those seen from the ground before. */
export const spotted = (actor, scene, p) => num((actor.flags?.['mech-foundry']?.orbitalLog ?? []).find(e => e.scene === scene.id && near(e, p, sceneHexPixels(scene)))?.adjust);

/* -------------------------------------------- */
/*  Blast                                       */
/* -------------------------------------------- */

const BLASTED = new Set(['mech', 'protomech', 'ground_vehicle', 'battle_armor', 'infantry', 'aerospace_fighter', 'small_craft', 'naval_ship']);
/** A shot from above: the special 'Mech hit location table (Total Warfare p. 175). */
const FROM_ABOVE = [['la', 'Left Arm'], ['lt', 'Left Torso'], ['ct', 'Center Torso'], ['rt', 'Right Torso'], ['ra', 'Right Arm'], ['head', 'Head']];
const aboveRoller = async () => { const roll = await rolled("1d6"), [loc, label] = FROM_ABOVE[roll.total - 1]; return { roll, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], loc, label, crit: false, rear: false }; };
/** Is it in the air, out of reach of a blast on the ground? */
const airborne = (actor, doc) => !!doc?.flags?.['mech-foundry']?.falling || !landed(actor) && (actor.type === 'naval_ship' || num(actor.system?.flight?.altitude) > 0) || (flies(actor) && unitElevation(actor, doc) > 0);

/**
 * A shell goes off at `p`: everyone within its radius is hit, and buildings.
 * Returns { hit (units struck), collapses } and fills the card's lists.
 * @param {object} kind       { damage, falloff, radius }
 * @param {string} [o.skip]   uuid of a unit already dealt with
 */
export async function blast(scene, p, kind, { rolls, notes, frags, skip = '' }) {
  void animateBlast(scene, p, num(kind.radius));
  const px = sceneHexPixels(scene), regions = terrainRegions(scene), collapses = [], hit = [];
  const at = (d) => { const ring = Math.max(0, Math.ceil(d / px - 0.5)); if (kind.table) return kind.table[ring] ?? 0; return ring > kind.radius ? 0 : Math.max(0, Math.round(kind.damage - kind.falloff * ring)); };
  // Buildings first: they shelter whoever is inside with the CF they had.
  const cover = new Map();
  for (const rec of regions.filter(r => r.terrain === 'building' && currentCF(r) > 0)) {
    let dmg = 0;
    for (let deg = 0; deg < 360 && (kind.table || dmg < at(0)); deg += 30) for (let k = 0; k <= kind.radius; k++) if (regionHas(rec.region, k ? stepPoint(p, deg, k, px) : p)) dmg = Math.max(dmg, at(k * px));
    if (!dmg) continue;
    const cf = currentCF(rec);
    if (!kind.noShelter) cover.set(rec.behavior?.uuid, Math.ceil(cf / 10));
    const b = await damageBuilding(rec, dmg);
    notes.push(`${rec.region?.name || 'A building'} takes ${b.dealt} (CF ${b.before} → ${b.after}).`);
    if (b.collapsed) collapses.push({ uuid: rec.behavior?.uuid, cfBefore: b.before });
  }
  for (const doc of [...(scene?.tokens ?? [])]) {
    const actor = doc.actor;
    if (!actor || !BLASTED.has(actor.type) || actor.uuid === skip || attachment(actor) || airborne(actor, doc) || hit.some(h => h.actor === actor)) continue;
    // (A landed DropShip is struck wherever one of her hexes is.)
    const c = tokenCenter(doc), d = Math.max(0, Math.hypot(c.x - p.x, c.y - p.y) - (isShip(actor) && landed(actor) ? px : 0));
    if (kind.only && !kind.only(c)) continue;
    let dmg = at(d);
    if (!dmg) continue;
    const name = doc.name || actor.name, hex = hexAt(c, regions), inside = hex.buildingRec && unitElevation(actor, doc) < hex.buildingRec.height ? cover.get(hex.buildingRec.behavior?.uuid) ?? 0 : 0;
    let frag;
    if (actor.type === 'infantry') {
      dmg = Math.max(0, dmg - inside);
      frag = dmg ? await resolvePlatoonHit(actor, { dv: dmg, cls: 'ae', clear: inTheOpen(hex) }, rolls) : null;
    } else if (actor.type === 'battle_armor') {
      dmg = Math.max(0, dmg - inside);
      frag = dmg ? await resolveDamageAgainst(actor, 'front', [dmg], rolls, name, { areaEffect: true }) : null;
    } else {
      const groups = fiveGroups(dmg).map(g => g - inside).filter(g => g > 0);
      const side = d < px / 2 ? 'front' : attackSide(actor, tokenFacing(doc), c, p);
      frag = groups.length ? await resolveDamageAgainst(actor, side, groups, rolls, name, { areaEffect: true, noIntercept: false, ...(kind.fromAbove && d < px / 2 && actor.type === 'mech' ? { locationRoller: aboveRoller } : {}) }) : null;
    }
    hit.push({ actor, name, damage: dmg });
    if (inAmbush(doc) && game.user.isGM) await reveal(doc, { how: 'the blast lays it bare' });
    if (frag) frags.push({ ...frag, title: `${name}: ${dmg} damage` });
    else notes.push(`${name} is sheltered by the building.`);
  }
  if (!hit.length) notes.push('Nobody is caught in the blast.');
  return { hit, collapses };
}

/* -------------------------------------------- */
/*  A shell lands                               */
/* -------------------------------------------- */

const near = (a, b, px) => Math.hypot(a.x - b.x, a.y - b.y) <= px / 2;

/** The best friendly eyes on a hex: { name, gunnery } or null. */
export function artillerySpotter(scene, side, p) {
  let best = null;
  for (const doc of scene?.tokens ?? []) {
    const a = doc.actor;
    if (!a || !BLASTED.has(a.type) || sideOf(doc) !== side || unitDestroyed(a) || a.system?.conditions?.shutdown || num(a.system?.flight?.altitude) > 0) continue;
    const map = mapAttackTerrain(a, null, tokenCenter(doc), p, { regions: terrainRegions(scene), attackerElevation: unitElevation(a, doc) });
    if (map && (map.line.heightBlocked || map.line.woodsBlocked)) continue;
    const gunnery = num(gunneryFor(a));
    if (!best || gunnery < best.gunnery) best = { name: doc.name || a.name, gunnery };
  }
  return best;
}

const CRATER_POINTS = 200, WOODS_POINTS = 50;
/**
 * What an orbital shot does to the ground (Strategic Operations pp. 93-96): a level lower for every 200 points, and no woods where it does 50 or more.
 * Standing 'Mechs fall with it. Returns the falls.
 */
async function crater(scene, p, kind, { notes, rolls }) {
  const { digCrater, grownOver } = await import("./tw-ground.mjs"), px = sceneHexPixels(scene), dmg = (ring) => Math.max(0, Math.round(kind.damage - kind.falloff * ring)), drop = (ring) => ring > kind.radius ? 0 : Math.floor(dmg(ring) / CRATER_POINTS), falls = [];
  const burnt = [...Array(kind.radius + 1).keys()].filter(r => dmg(r) >= WOODS_POINTS).at(-1) ?? -1, trees = burnt >= 0 && grownOver(scene, p, burnt);
  if (trees) await digCrater(scene, p, { radius: burnt, rough: false });
  for (let r = kind.radius; r >= 0; r--) if (drop(r) > drop(r + 1)) await digCrater(scene, p, { radius: r, sink: drop(r) - drop(r + 1) });
  if (trees) notes.push('The woods are gone where it did 50 points or more.');
  if (!drop(0)) return falls;
  notes.push(`It digs a crater ${drop(0)} level${drop(0) === 1 ? '' : 's'} deep.`);
  const { resolveFall } = await import("./tw-falls.mjs");
  for (const doc of [...(scene.tokens ?? [])]) {
    const a = doc.actor, c = tokenCenter(doc), sink = a?.type === 'mech' && !a.system.conditions?.prone && !unitDestroyed(a) ? drop(Math.max(0, Math.ceil(Math.hypot(c.x - p.x, c.y - p.y) / px - 0.5))) : 0;
    if (sink) falls.push({ actor: a, fall: await resolveFall(a, { levels: sink, rolls }) });
  }
  return falls;
}

/** Resolve a fire mission: roll, scatter, and what the round does. Posts the card. */
export async function landMission(actor, m, scene = game.scenes?.get?.(m.sceneId) ?? canvas.scene) {
  if (m.munition === 'homing') return landHoming(actor, m, scene);
  beginRecording();
  const rolls = [], notes = [], frags = [], px = sceneHexPixels(scene), aim = { x: m.x, y: m.y };
  const LOG = m.orbital ? 'orbitalLog' : 'artilleryLog', log = [...(actor.flags?.['mech-foundry']?.[LOG] ?? [])], known = m.direct ? null : log.find(e => e.scene === scene.id && near(e, aim, px));
  const mods = [...m.mods], eyes = m.direct ? null : artillerySpotter(scene, m.side, aim);
  if (known?.adjust && !m.orbital) {
    mods.push({ label: 'Adjusted fire', value: -known.adjust });
    const g = eyes ? Math.trunc((eyes.gunnery - 4) / 2) : 0;
    if (g) mods.push({ label: `Spotter's Gunnery (${eyes.name})`, value: g });
  }
  const res = { label: `${m.weapon} at its hex`, mods, tn: sum(mods) };
  if (known?.hit && !m.orbital) Object.assign(res, { auto: 'this unit has hit that hex before — automatic hit', success: true });
  else {
    const roll = await rolled("2d6");
    rolls.push(roll);
    Object.assign(res, { total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success: roll.total >= res.tn });
  }
  let at = { p: aim, n: 0, onMap: true };
  if (!res.success) {
    const off = res.tn - res.total;
    at = await scatter(scene, aim, m.spread ? off * m.spread : m.near ? Math.ceil(off / 2) : off, rolls);
    notes.push(at.onMap ? `It scatters ${inHexes(at.n)}.` : 'It scatters off the map.');
  }
  if (!m.direct) {
    const entry = known ?? { scene: scene.id, x: aim.x, y: aim.y, adjust: 0, hit: false };
    if (!known) log.push(entry);
    const i = log.indexOf(entry), next = { ...entry };
    if (res.success && !m.orbital) next.hit = true;
    else if (eyes) { next.adjust += 1; notes.push(`${eyes.name} reports where it fell: ${actor.name}'s next shot at that hex is ${next.adjust} easier.`); }
    log[i] = next;
    await writeDoc(actor, { [`flags.mech-foundry.${LOG}`]: log.slice(-20) });
  }
  let collapses = [];
  if (at.onMap) {
    if (m.munition === 'fascam') {
      const { layField } = await import("./tw-mines.mjs");
      await layField(scene, at.p, { kind: 'conventional', density: m.density, delivered: true });
      notes.push(`It lays a minefield (density ${m.density}).`);
    } else if (m.munition === 'smoke') {
      const { laySmoke } = await import("./tw-smoke.mjs"), radius = smokeRadius(m.weapon);
      const laid = await laySmoke(scene, at.p, { heavy: true, radius });
      notes.push(`Heavy smoke covers ${radius ? `the hex and ${radius === 1 ? 'the six around it' : `those within ${radius} hexes`}` : 'the hex'}${laid ? '' : ' (draw a smoke region there: no GM online)'}.`);
    } else if (m.munition === 'inferno4') {
      const { firestorm } = await import("./tw-ground.mjs");
      await mark(scene, { ...at.p, hexes: 1, kind: 'blast', id: m.id, label: m.weapon });
      await firestorm(scene, at.p, { rolls, notes, frags });
    } else {
      await mark(scene, { ...at.p, hexes: m.kind.radius, kind: 'blast', id: m.id, label: m.weapon });
      ({ collapses } = await blast(scene, at.p, m.kind, { rolls, notes, frags }));
      if (res.success) { const { sweepFields } = await import("./tw-mines.mjs"); notes.push(...await sweepFields(scene, at.p, 5, rolls)); }
    }
  }
  const falls = at.onMap && m.orbital ? await crater(scene, at.p, m.kind, { notes, rolls }) : [];
  await postCard(actor, `${m.weapon}: ${{ fascam: 'Mines Away', smoke: 'Smoke', inferno4: 'Firestorm' }[m.munition] ?? 'Impact'}`, { results: [res], notes, frags, icon: 'fa-burst' }, rolls);
  for (const c of collapses) await collapseBuilding(c.uuid, { cfBefore: c.cfBefore, scene });
  if (falls.length) { const { displacementCards } = await import("./tw-displace.mjs"); await displacementCards({ falls }); }
  return { res, at, frags };
}

/** A homing round: it needs a unit TAG-designated this turn within 8 hexes of its hex. */
async function landHoming(actor, m, scene) {
  beginRecording();
  const rolls = [], notes = [], frags = [], results = [], px = sceneHexPixels(scene), aim = { x: m.x, y: m.y }, key = currentTurnKey();
  const lit = [...(scene.tokens ?? [])].filter(d => d.actor && taggedThisTurn(d.actor, key) && sideOf(d) !== m.side)
    .map(d => ({ doc: d, c: tokenCenter(d) })).map(x => ({ ...x, hexes: metersToHexes(Math.hypot(x.c.x - aim.x, x.c.y - aim.y) / px * GROUND_HEX_M, GROUND_HEX_M) }))
    .filter(x => x.hexes <= HOMING_HEXES).sort((a, b) => a.hexes - b.hexes);
  if (!lit.length) notes.push(`No unit within ${HOMING_HEXES} hexes was TAG-designated this turn: the round is wasted.`);
  else {
    // A Nemesis pod on a unit next to the designated one may draw the round.
    const lures = [...(scene.tokens ?? [])].filter(d => d.actor && d !== lit[0].doc && narcPods(d.actor, 'nemesis').length).map(d => ({ doc: d, c: tokenCenter(d) })).filter(x => Math.hypot(x.c.x - lit[0].c.x, x.c.y - lit[0].c.y) <= px * 1.5);
    let mark = lit[0];
    if (lures.length) {
      const l = await rolled("1d6");
      rolls.push(l);
      if (l.total <= 3) { mark = lures[(l.total - 1) % lures.length]; notes.push(`${mark.doc.name || mark.doc.actor.name}'s Nemesis pod draws the round (${l.total}, 1–3).`); }
    }
    const { doc, c } = mark, name = doc.name || doc.actor.name, roll = await rolled("2d6");
    rolls.push(roll);
    const res = { label: `Homes in on ${name}`, mods: [{ label: 'Homing round', value: 4 }], tn: 4, total: roll.total, dice: roll.dice[0]?.results?.map(r => r.result) ?? [], success: roll.total >= 4 };
    results.push(res);
    if (lit.length > 1) notes.push(`Several units are designated: it takes the one nearest its hex.`);
    if (res.success) {
      const damage = m.kind.damage - (/arrow/i.test(m.weapon) ? 0 : 10);
      frags.push({ ...await resolveDamageAgainst(doc.actor, attackSide(doc.actor, tokenFacing(doc), c, m.from), [damage], rolls, name), title: `${name}: ${damage} damage` });
    }
    await blast(scene, c, { damage: 5, falloff: 5, radius: 0 }, { rolls, notes, frags, skip: res.success ? doc.actor.uuid : '' });
  }
  await postCard(actor, `${m.weapon}: Homing Round`, { results, notes, frags, icon: 'fa-satellite-dish' }, rolls);
  return { results, frags };
}

/** Everything due lands (GM's client): shells at the start of the Weapon Attack Phase, homing rounds when it ends. */
export async function landArtillery(combat, { homing = false } = {}) {
  if (!game.user.isGM || !combat) return;
  const scene = combat.scene ?? canvas.scene, seen = new Set(), due = [];
  if (!homing) await clearMarks(scene, f => f.mark === 'blast');
  for (const a of [...[...(combat.combatants ?? [])].map(c => c.actor), ...[...(scene?.tokens ?? [])].map(d => d.actor), ...(game.actors?.filter?.(a => a.type === 'naval_ship' && a.flags?.['mech-foundry']?.fireMissions?.length) ?? [])]) {
    if (!a || seen.has(a.uuid)) continue;
    seen.add(a.uuid);
    const list = a.flags?.['mech-foundry']?.fireMissions ?? [], now = list.filter(m => m.combat === combat.id && num(m.lands) <= combat.round && (m.munition === 'homing') === homing);
    // Missions of a fight that is over are dropped with them.
    if (now.length || list.some(m => m.combat !== combat.id)) await writeDoc(a, { 'flags.mech-foundry.fireMissions': list.filter(m => m.combat === combat.id && !now.includes(m)) });
    due.push(...now.map(m => [a, m]));
  }
  for (const [a, m] of due) {
    await clearMarks(scene, f => f.markId === m.id && f.mark === 'aim');
    await landMission(a, m);
  }
}

/** A unit's rounds still in the air in this fight. */
export const roundsInTheAir = (actor) => (actor?.flags?.['mech-foundry']?.fireMissions ?? []).filter(m => m.combat === game.combat?.id);

/* -------------------------------------------- */
/*  Firing                                      */
/* -------------------------------------------- */

const MUNITION_LABEL = { '': 'Standard', homing: 'Homing (needs TAG)', fascam: 'FASCAM (mines)', smoke: 'Smoke', inferno4: 'Inferno IV' };
const ROUNDS = ['homing', 'fascam', 'smoke', 'inferno4'];
/** Hexes around the one hit that a smoke round covers. */
const smokeRadius = (name) => /long/i.test(name) ? 2 : /thumper/i.test(name) ? 0 : 1;
/** The rounds a piece has: [{ value, label }]. */
function roundsFor(w, kind) {
  return ['', ...ROUNDS].filter(k => k === '' ? shotsLeft(w, '') > 0 || !String(w.ammoType ?? '').trim() : MUNITIONS[k].applies(w) && num(w[MUNITIONS[k].field]) > 0)
    .filter(k => !(k && kind.cruise)).map(k => ({ value: k, label: `${MUNITION_LABEL[k]}${String(w.ammoType ?? '').trim() ? ` (${shotsLeft(w, k)})` : ''}` }));
}

/** Pick a hex and fire a unit's artillery at it. */
export async function fireArtillery(actor) {
  const { token, ambiguous } = actorToken(actor);
  if (ambiguous) { ui.notifications.warn(`${actor.name} has several tokens on this scene: select the one that is firing.`); return null; }
  if (!token?.center) { ui.notifications.warn(`${actor.name} needs a token on this scene.`); return null; }
  const pieces = unitWeapons(actor).filter(isArtillery), ready = pieces.filter(w => !weaponBlock(actor, w)).map(w => ({ w, kind: artilleryKind(w, actor) })).map(x => ({ ...x, rounds: roundsFor(x.w, x.kind) }));
  if (!ready.length) { ui.notifications.warn(pieces.length ? weaponBlock(actor, pieces[0]) : `${actor.name} has no artillery.`); return null; }
  if (ready.every(x => !x.rounds.length)) { ui.notifications.warn(`${actor.name} has no artillery ammunition left.`); return null; }
  const { AOEHelper } = await import("./aoe-helper.mjs"), scene = token.document?.parent ?? canvas.scene, px = sceneHexPixels(scene);
  const p = await AOEHelper._placeRegionInteractive({ name: 'Fire mission', color: '#ff4d4d', shape: { type: 'circle', x: 0, y: 0, radius: (ready[0].kind.radius + 0.5) * px },
    hint: 'Place the blast on the hex to fire at: click to confirm, right-click or Escape to cancel.' });
  return p ? orderFire(actor, token, { x: p.x, y: p.y }, ready, scene) : null;
}

/** The fire mission dialog for a hex; fires what is checked. */
export async function orderFire(actor, token, aim, ready = unitWeapons(actor).filter(isArtillery).map(w => { const kind = artilleryKind(w, actor); return { w, kind, rounds: roundsFor(w, kind) }; }), scene = token.document?.parent ?? canvas.scene) {
  const px = sceneHexPixels(scene), from = token.center, hexes = metersToHexes(Math.hypot(aim.x - from.x, aim.y - from.y) / px * GROUND_HEX_M, GROUND_HEX_M);
  const map = mapAttackTerrain(actor, null, from, aim, { regions: terrainRegions(scene), attackerElevation: unitElevation(actor, token.document) });
  const inSight = hexes <= MAPSHEET && !(map && (map.line.heightBlocked || map.line.woodsBlocked)), facing = facingContext(actor, token, { center: aim, document: { rotation: 0 } }, null);
  const gun = skillMod(actor, 'gunnery'), heat = heatToHitMod(actor);
  const modsFor = (w, direct, other = 0) => [gun, { label: direct ? 'Direct artillery fire' : 'Indirect artillery fire', value: ARTILLERY_MOD },
    ...(direct ? [...autoAttackMods(actor, w, null).map(m => ({ label: m.label, value: m.value })), { label: 'Heat', value: heat }, ...(map ? terrainMods({ ...map, partialCover: false }) : [])] : []),
    { label: 'Other', value: other }].filter((m, i) => !i || m.value);
  const why = ({ w, kind, rounds }) => {
    if (hexes > kind.hexes) return `out of range (${kind.hexes} hexes)`;
    if (/arrow/i.test(w.name) && hexes <= 6) return 'out of range (an Arrow IV needs 7 hexes or more)';
    if (!rounds.length) return 'no ammunition';
    const arc = facing ? arcCheck({ actor, weapon: w, from: facing.from, facing: facing.attackerFacing, twist: facing.twist, to: facing.to }) : null;
    return arc && !arc.ok ? `out of arc: ${arc.why}` : '';
  };
  const rows = ready.map(x => { const no = why(x), t = flightTurns(hexes, x.kind.cruise); return `<tr><td><input type="checkbox" name="a_${x.w.id}"${no ? '' : ' checked'}${/range|ammunition/.test(no) ? ' disabled' : ''} /></td>
      <td class="tw-fw-name">${esc(x.w.name)}<span class="tw-hint">${x.kind.damage} damage, ${inHexes(x.kind.radius)} blast radius${no ? ` · ${esc(no)}` : ''}</span></td>
      <td><select name="r_${x.w.id}">${x.rounds.map(r => `<option value="${r.value}">${esc(r.label)}</option>`).join('')}</select></td>
      <td>${sum(modsFor(x.w, inSight))}+</td><td>${t ? `${t} turn${t === 1 ? '' : 's'}` : 'this turn'}</td></tr>`; }).join('');
  const r = await askForm({ title: `Fire Mission — ${actor.name}`, label: 'Fire', icon: 'fa-solid fa-burst', content: `<div class="tw-attack-dialog tw-fire-dialog">
      <p class="tw-atk-target">Range: <strong>${inHexes(hexes)}</strong>${map ? ` <span class="tw-hint">${esc(map.summary.filter(s => !/^target in/.test(s)).join(' · '))}</span>` : ''}</p>
      <table class="tw-fire-weapons"><thead><tr><th></th><th>Piece</th><th>Round</th><th>${inSight ? 'Direct' : 'To-hit'}</th><th>${inSight ? 'Indirect lands' : 'Lands'}</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="form-group"><label>How <span class="tw-hint">${inSight ? 'in sight and within 17 hexes' : hexes > MAPSHEET ? 'more than 17 hexes away' : 'out of sight'}</span></label><select name="how">${inSight ? '<option value="direct">Directly: lands at once</option>' : ''}<option value="indirect">Indirectly (+${ARTILLERY_MOD}; no movement, heat or terrain modifiers)</option></select></div>
      <div class="form-group"><label>Other modifier</label><input type="number" name="other" value="0" /></div></div>`,
    read: (f) => ({ direct: f.how.value === 'direct', other: num(f.other.value), pieces: ready.filter(x => f[`a_${x.w.id}`]?.checked && !/range|ammunition/.test(why(x))).map(x => ({ ...x, round: f[`r_${x.w.id}`]?.value ?? '' })) }) });
  if (!r?.pieces.length) return null;

  const combat = game.combat?.started ? game.combat : null, now = [], later = [], weapons = foundry.utils.deepClone(actor.system.weapons ?? []);
  const fired = Object.entries(firedThisTurn(actor)).map(([id, h]) => ({ id, heat: h }));
  for (const { w, kind, round } of r.pieces) {
    const own = weapons.find(x => x.id === w.id), field = ammoField(own ?? w, round);
    if (own && String(own.ammoType ?? '').trim()) { if (num(own[field]) <= 0) continue; own[field] = num(own[field]) - 1; }
    fired.push({ id: w.id, heat: num(w.heat) });
    const direct = r.direct && round !== 'homing', turns = direct ? 0 : flightTurns(hexes, kind.cruise);
    const m = { id: foundry.utils.randomID(), combat: combat?.id ?? '', weapon: w.name, kind, munition: round, density: /arrow/i.test(w.name) ? (/clan/i.test(actor.system.techBase || '') ? 30 : 20) : kind.damage, sceneId: scene.id,
      x: Math.round(aim.x), y: Math.round(aim.y), from: { x: from.x, y: from.y }, side: sideOf(token), direct, near: turns === 0, mods: modsFor(w, direct, r.other).map(({ label, value }) => ({ label, value })), lands: (combat?.round ?? 0) + turns };
    // Before the Weapon Attack Phase a shell waits for it; a homing round waits for the TAG.
    const waits = !!combat && !direct && (turns > 0 || round === 'homing' || ['Initiative', 'Movement'].includes(combat.phaseName));
    (waits ? later : now).push(m);
  }
  if (!now.length && !later.length) return null;
  await writeDoc(actor, { 'system.weapons': weapons, 'flags.mech-foundry.fired': { key: currentTurnKey(), list: fired },
    ...(later.length ? { 'flags.mech-foundry.fireMissions': [...roundsInTheAir(actor), ...later] } : {}) });
  if (later.length) {
    for (const m of later) await mark(scene, { x: m.x, y: m.y, hexes: m.kind.radius, kind: 'aim', id: m.id, label: `${m.weapon}, round ${m.lands}` });
    const text = later.map(m => `${m.weapon}${m.munition === 'homing' ? ' (homing)' : ''}: ${m.lands > combat.round ? `lands in round ${m.lands}` : m.munition === 'homing' ? 'lands at the end of this Weapon Attack Phase' : 'lands at the start of the Weapon Attack Phase'}`);
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="mech-foundry tw-phase-psr"><i class="fas fa-burst"></i> <strong>${esc(actor.name)} fires artillery.</strong> ${text.map(esc).join('; ')}.</div>` });
  }
  for (const m of now) await landMission(actor, m, scene);
  return { now, later };
}


/** An artillery cannon's shell (fired from the fire dialog): it scatters half as far, and its blast gets a card of its own. */
export async function cannonShell(actor, weapon, target, { hit, margin }, _rolls, notes) {
  const kind = artilleryKind(weapon, actor), scene = target.document?.parent ?? canvas.scene, rolls = [];
  const at = hit ? { p: target.center, n: 0, onMap: true } : await scatter(scene, target.center, Math.ceil(Math.abs(margin) / 2), rolls);
  if (!hit) notes.push(at.onMap ? `The shell scatters ${inHexes(at.n)}.` : 'The shell scatters off the map.');
  if (!at.onMap) return null;
  afterCard.push(async () => {
    beginRecording();
    const lines = [], frags = [];
    await mark(scene, { ...at.p, hexes: kind.radius, kind: 'blast', id: foundry.utils.randomID(), label: weapon.name });
    const { collapses } = await blast(scene, at.p, kind, { rolls, notes: lines, frags });
    await postCard(actor, `${weapon.name}: Impact`, { results: [], notes: lines, frags, icon: 'fa-burst' }, rolls);
    for (const c of collapses) await collapseBuilding(c.uuid, { cfBefore: c.cfBefore, scene });
  });
  return hit ? { special: 'blast', hasTarget: false, targetName: target.name, applied: true, groups: [], note: `${weapon.name}: ${kind.damage} damage where it lands (own card).` } : null;
}
const afterCard = [];
/** Blasts wait until the volley's card is up (tw-combat.mjs). */
export async function settleBlasts() {
  while (afterCard.length) await afterCard.shift()();
}
