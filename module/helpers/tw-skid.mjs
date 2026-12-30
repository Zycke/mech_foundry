/**
 * Skidding, sideslipping and VTOL / WiGE crashes (Total Warfare pp. 62–63, 67;
 * Skid modifiers from the Piloting/Driving Skill Roll Table, p. 60).
 *
 * The controlling player starts these checks from the unit sheet when the
 * situation arises (a running 'Mech / flanking vehicle turning on pavement, or a
 * flanking hover / VTOL / WiGE turning), with the hexes moved so far and the
 * direction of travel taken from the turn's movement record. A failure moves the
 * token 30 m at a time until something along the way stops it (MegaMek processSkid): the edge of
 * the map, higher ground, a drop, water, a building, terrain it can't enter or
 * another unit, which it may strike as if charging.
 */
import { beginRecording, writeDoc } from "./gm-relay.mjs";
import { currentTurnKey } from "./tw-turn.mjs";
import { autoAttackMods, lastHeading, movedThisTurn, pilotUnconscious, setMovement, vehicleDrivingMods } from "./tw-movement.mjs";
import { ANYWHERE, carryOut, compass, displaceOn, displacement, displacementCards, flies, groundAlong, mapOf, onMap, restIn, stepPoint, unitsBetween } from "./tw-displace.mjs";
import { attackSide, HEXSIDE, tokenFacing } from "./tw-facing.mjs";
import { bogMod, bogName, foliageHeight, groundMods, hexAt, hexCost, infantryRide, motiveOf, stretchHexes, tokenCenter, unitBase, unitElevation, unitHeight } from "./tw-terrain.mjs";
import { chargeDamage } from "./tw-physical.mjs";
import { collapseBuilding, currentCF, damageBuilding } from "./tw-buildings.mjs";
import { unitDestroyed } from "./tw-status.mjs";
import { phaseDamageSoFar, psrDamageMods } from "./tw-psr.mjs";
import { fiveGroups, pilotingFor, postCard, resolveFall } from "./tw-falls.mjs";
import { actorToken, resolveDamageAgainst } from "./tw-combat.mjs";
import { pilotingMods } from "./tw-skills.mjs";
import { unitNow } from "./tw-shield.mjs";

const { DialogV2 } = foundry.applications.api;
const num = (v) => Number(v) || 0;
const sum = (mods) => mods.reduce((t, m) => t + num(m.value), 0);
const diceOf = (roll) => roll?.dice?.[0]?.results?.map(r => r.result) ?? [];

/** Skid modifier by hexes moved in the turn so far. */
export function skidModifier(hexes) {
  const h = num(hexes);
  if (h <= 2) return -1;
  if (h <= 4) return 0;
  if (h <= 7) return 1;
  if (h <= 10) return 2;
  if (h <= 17) return 4;
  if (h <= 24) return 5;
  return 6;
}

/** Vehicle movement types that sideslip instead of skidding. */
export function sideslips(actor) {
  return actor?.type === 'ground_vehicle' && ['hover', 'vtol', 'wige'].includes(actor.system?.movementType);
}

const drivingMods = (actor) => vehicleDrivingMods(actor);

/** The token to move, unless that is left to the players: { doc, map }. */
function mover(actor) {
  const { token, ambiguous } = actorToken(actor), doc = token?.document;
  return displaceOn() && doc?.uuid && !ambiguous ? { doc, map: mapOf(doc) } : null;
}

/** Hexes moved, other modifiers and the direction of travel (a bearing, or null when the map doesn't know). */
async function askHexes(actor, title, hint) {
  const token = mover(actor), heading = lastHeading(actor);
  const ahead = token ? tokenFacing(token.doc) * HEXSIDE : 0;
  const ways = token ? [...(heading === null ? [] : [[heading, `Its last move (${compass(heading)})`]]),
    ...['Straight ahead', 'Ahead, right', 'Behind, right', 'Straight back', 'Behind, left', 'Ahead, left'].map((l, i) => [(ahead + i * HEXSIDE) % 360, `${l} (${compass(ahead + i * HEXSIDE)})`])] : [];
  const r = await DialogV2.wait({
    window: { title, icon: "fa-solid fa-road" },
    content: `
      <div class="tw-attack-dialog">
        <div class="form-group"><label>${hint}</label><input type="number" name="hexes" value="${movedThisTurn(actor).hexes}" min="0" /></div>
        <div class="form-group"><label>Other modifier <span class="tw-hint">+ makes the roll harder, − easier</span></label><input type="number" name="other" value="0" /></div>
        ${ways.length ? `<div class="form-group"><label>Direction of travel <span class="tw-hint">before the turn; the token moves this way if it fails</span></label><select name="heading">${ways.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>` : ''}
      </div>`,
    buttons: [
      { action: "roll", label: "Roll", icon: "fa-solid fa-dice", default: true, callback: (e, b) => {
        const f = b.form.elements;
        return { hexes: Math.max(0, num(f.hexes.value)), other: num(f.other.value), heading: f.heading ? num(f.heading.value) : null };
      } },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
    ],
    rejectClose: false
  });
  return !r || r === "cancel" ? null : r;
}

/**
 * Slide a unit up to `hexes` (of 30 m) along a bearing, resolving what it runs
 * into anywhere along the way. It comes to rest against what it can't get past.
 * Terrain MP shortens the slide as it does a move. Returns
 * { hexes (entered), notes, frags, fall, crash, after (cards to post) }.
 */
async function slide(actor, { doc, map }, heading, hexes, { moved, rolls }) {
  const out = { hexes: 0, notes: [], frags: [], fall: null, crash: null, after: { falls: [], walls: [] }, collapse: null };
  const motive = motiveOf(actor), who = infantryRide(actor), elev = unitElevation(actor, doc), air = flies(actor) && elev > 0, tons = num(actor.system.tonnage);
  const start = tokenCenter(doc);
  let at = start, hex = hexAt(at, map.regions), left = hexes;
  const say = (t) => out.notes.push(t);
  const strike = async (side, damage) => { if (damage > 0) out.frags.push(await resolveDamageAgainst(actor, side, fiveGroups(damage), rolls, actor.name, { noIntercept: true, kind: 'fall' })); };
  const sideOf = (p) => attackSide(actor, tokenFacing(doc), at, p);
  const moves = [], met = new Set([doc]);
  const enter = (p, h) => { at = p; hex = h; out.hexes++; };
  // Up against something: as far as the token's own edge allows.
  const upTo = (p) => {
    const d = Math.hypot(p.x - at.x, p.y - at.y) - num(doc.width || 1) * num(map.scene?.grid?.size) / 2;
    if (d > 0) at = stepPoint(at, heading, d / map.px, map.px);
  };
  const wet = (h) => h.water && h.depth > 0 && !h.ice && !['hover', 'wige'].includes(motive);
  const most = actor.type === 'mech' ? 2 : 1, level = (h) => unitBase(actor, h, elev);
  /** What stops it at this point of the ground, coming from `prev`. */
  const obstacle = (h, prev) => {
    if (air) {
      const top = h.level + (h.buildingRec ? h.buildingHeight : h.woods ? foliageHeight(h) : 0), altitude = prev.level + elev;
      return h.level >= altitude || ((h.buildingRec || h.woods) && top >= altitude) || (h.woods && motive === 'wige') ? 'crash' : '';
    }
    if (h.buildingRec && h.buildingRec.behavior !== prev.buildingRec?.behavior) return 'building';
    if (level(h) > level(prev)) return 'higher';
    if (level(prev) - level(h) > most) return 'drop';
    if (hexCost(motive, h, who).prohibited) return 'ban';
    if (!air && bogMod(motive, h) !== null && bogMod(motive, prev) === null) return 'bog';
    return wet(h) ? 'water' : '';
  };

  while (left > 0) {
    const next = stepPoint(at, heading, 1, map.px);
    if (!onMap(next, map.scene)) { say('Stops at the edge of the map.'); break; }
    const ground = groundAlong(at, next, map), end = ground.at(-1).hex;
    left -= 1 + (air ? 0 : hexCost(motive, end, who).mp);
    const i = ground.findIndex((g, k) => obstacle(g.hex, k ? ground[k - 1].hex : hex));
    const g = ground[i], clear = i > 0 ? ground[i - 1].p : at, before = i > 0 ? ground[i - 1].hex : hex, what = g ? obstacle(g.hex, before) : '';
    const reach = g ? Math.hypot(g.p.x - at.x, g.p.y - at.y) : Infinity;

    // Units met before that: struck as by a charge.
    const inWay = unitsBetween(at, next, map, [...met]).filter(o => {
      const h = hexAt(tokenCenter(o.doc), map.regions), b = unitBase(o.doc.actor, h, unitElevation(o.doc.actor, o.doc)), mine = level(h);
      return o.ahead < reach && b <= mine + unitHeight(actor) && b + unitHeight(o.doc.actor) >= mine;
    }).map(o => o.doc);
    for (const d of inWay) met.add(d);
    const hit = await runInto(actor, inWay, { from: at, moved, rolls, out });
    if (hit && !unitDestroyed(hit.actor)) {
      const d = displacement(hit.actor, hit, heading, map, { offsets: ANYWHERE, leaving: [doc] });
      if (d.moves) {
        say(`${hit.name || hit.actor.name} is knocked one hex ${compass(heading)}; ${actor.name} stops in its place.`);
        enter({ ...tokenCenter(hit) }, hexAt(tokenCenter(hit), map.regions));
        moves.push(...d.moves);
      } else { say(`${hit.name || hit.actor.name} has nowhere to go (${d.why}): both stop there.`); upTo(tokenCenter(hit)); }
      break;
    }

    if (!what) { enter(next, end); continue; }
    if (what === 'crash') {
      say(`Runs into ${g.hex.buildingRec ? 'a building' : g.hex.woods ? 'the trees' : 'higher ground'} and crashes.`);
      out.crash = { hexes: moved + out.hexes + 1, side: sideOf(g.p) };
      upTo(clear);
    } else if (what === 'higher') {
      const damage = Math.ceil(tons / 20);
      say(`Runs into higher ground and stops: ${damage} damage.`);
      await strike(sideOf(g.p), damage);
      upTo(clear);
    } else if (what === 'building') {
      // Into a wall: charge damage to the building, a tenth of its CF back.
      const rec = g.hex.buildingRec, cf = currentCF(rec);
      await strike(sideOf(g.p), Math.ceil(cf / 10));
      const b = await damageBuilding(rec, Math.ceil(tons / 10 * moved));
      say(`Crashes into ${rec.region?.name || 'a building'}: ${Math.ceil(cf / 10)} damage, the building takes ${b.dealt} (CF ${b.before} → ${b.after}).`);
      if (b.collapsed) out.collapse = { uuid: rec.behavior?.uuid, cfBefore: b.before };
      const r = restIn(ground, i, x => x.hex.buildingRec?.behavior === rec.behavior);
      enter(r.p, r.hex);
    } else if (what === 'drop') {
      const drop = level(before) - level(g.hex), side = sideOf(g.p), r = restIn(ground, i, x => level(before) - level(x.hex) > most);
      enter(r.p, r.hex);
      say(`Goes over the edge: a fall of ${drop} levels.`);
      if (actor.type === 'mech') out.fall = await resolveFall(actor, { levels: drop, rolls });
      else await strike(side, Math.ceil(tons / 10) * (drop + 1));
    } else if (what === 'ban') {
      const ban = hexCost(motive, g.hex, who).prohibited, damage = Math.ceil(tons / 5), r = restIn(ground, i, x => !!hexCost(motive, x.hex, who).prohibited);
      enter(r.p, r.hex);
      say(`Ends in terrain it can't enter (${ban}): ${damage} damage${actor.type === 'ground_vehicle' ? ' and it is immobilized' : ''}.`);
      await strike('front', damage);
      if (actor.type === 'ground_vehicle') await writeDoc(actor, { 'system.conditions': { ...(unitNow(actor).system.conditions || {}), immobile: true } });
      if (wet(g.hex) && actor.type === 'ground_vehicle') say('It is in water: by the rules a vehicle that skids into water is destroyed.');
    } else if (what === 'bog') {
      const r = restIn(ground, i, x => bogMod(motive, x.hex) !== null);
      enter(r.p, r.hex);
      say(`The ${bogName(g.hex)} ends the skid.`);
    } else {
      const r = restIn(ground, i, x => wet(x.hex));
      enter(r.p, r.hex);
      say(`The water (depth ${g.hex.depth}) ends the skid.`);
    }
    break;
  }

  // Half a hex or more counts as one.
  out.hexes = stretchHexes(Math.hypot(at.x - start.x, at.y - start.y), map.px);
  if (at !== start) moves.unshift({ actor, doc, from: start, to: at, drop: 0, hex: null, slid: true });
  if (moves.length) {
    const after = await carryOut(moves, { notes: out.notes, rolls });
    out.after = after;
  }
  return out;
}

/** Does the slide strike one of the units in the way? Returns its token, or null. */
async function runInto(actor, tokens, { from, moved, rolls, out }) {
  for (const d of tokens) {
    const target = d.actor;
    if (!['mech', 'ground_vehicle'].includes(target.type)) { out.notes.push(`${d.name || target.name} is in its path (infantry and ProtoMechs get out of the way).`); continue; }
    const mods = [...pilotingMods(actor), { label: 'Relative Piloting', value: pilotingFor(actor) - pilotingFor(target) },
      ...autoAttackMods(actor, null, target).filter(m => ['attackerMove', 'attackerSkid', 'targetMove', 'immobile', 'targetSkid'].includes(m.key))].filter(m => m.value || m.key);
    const tn = sum(mods), roll = await new Roll("2d6").evaluate();
    rolls.push(roll);
    const hit = roll.total >= tn;
    (out.results ??= []).push({ label: `Runs into ${d.name || target.name}`, mods, tn, total: roll.total, dice: diceOf(roll), success: hit });
    if (!hit) { out.notes.push(`Slides past ${d.name || target.name}.`); continue; }
    const { hitResult, selfResult } = await chargeDamage(actor, target, { hexes: moved, rolls, direction: attackSide(target, tokenFacing(d), tokenCenter(d), from), targetName: d.name || target.name, kind: 'skid' });
    if (hitResult) out.frags.push({ ...hitResult, title: `Damage to ${d.name || target.name}` });
    if (selfResult) out.frags.push({ ...selfResult, title: `Damage to ${actor.name}` });
    return d;
  }
  return null;
}

/** Put what a slide did on the check's card. */
function take(ctx, s) {
  ctx.notes.push(...s.notes);
  if (s.results) ctx.results.push(...s.results);
  if (s.frags.length) ctx.frags = s.frags;
  if (s.fall) ctx.after = { ...s.after, falls: [...s.after.falls, { fall: s.fall }] };
  else ctx.after = s.after;
  Object.assign(ctx, { crash: s.crash, collapse: s.collapse });
}

/** What follows a slide on cards of its own: falls, a crash, a building coming down. */
async function aftermath(actor, { after, crash, collapse }) {
  if (after) await displacementCards({ ...after, falls: after.falls.map(f => ({ actor, ...f })) });
  if (crash) await vehicleCrash(actor, crash);
  if (collapse?.uuid) await collapseBuilding(collapse.uuid, { cfBefore: collapse.cfBefore });
}

/**
 * Skid check: a running 'Mech or flanking ground vehicle (not hover / VTOL /
 * WiGE) turned on pavement and is entering a new hex. Piloting / Driving roll
 * + the skid modifier; a failure skids ⌈hexes / 2⌉ hexes in the old direction
 * of travel and ends its movement. A 'Mech falls first (normal falling damage),
 * then takes half its falling damage per hex skidded, in 5-point groups on the
 * fall's column. A vehicle rolls once on the Motive System Damage Table.
 * `at`: where it turned; `onFail`: runs before it slides (tw-movement.mjs puts the token back there).
 */
export async function skidCheck(actor, { hexes = null, other = 0, heading = null, at = null, onFail = null } = {}) {
  if (!actor) return null;
  if (sideslips(actor)) { ui.notifications.warn(`${actor.name} sideslips rather than skids — use Sideslip.`); return null; }
  if (hexes === null) {
    const r = await askHexes(actor, `Skid Check — ${actor.name}`, 'Hexes moved this turn so far');
    if (!r) return null;
    ({ hexes, other, heading } = r);
  }
  beginRecording();
  const rolls = [];
  const isMech = actor.type === 'mech';
  const plus20 = isMech && phaseDamageSoFar(actor) >= 20;
  const mods = [...pilotingMods(actor)];
  if (isMech) mods.push(...psrDamageMods(actor.system).filter(m => !m.gyroDestroyed));
  else mods.push(...drivingMods(actor));
  mods.push(...groundMods(actor, at));
  mods.push({ label: `Skid (${hexes} hex${hexes === 1 ? '' : 'es'})`, value: skidModifier(hexes) });
  if (plus20) mods.push({ label: '20+ damage this phase', value: 1 });
  if (other) mods.push({ label: 'Other', value: other });
  const res = { label: 'Avoid skidding', mods, tn: sum(mods) };
  if (pilotUnconscious(actor)) { res.auto = 'warrior unconscious — automatic failure'; res.success = false; }
  else {
    const roll = await new Roll("2d6").evaluate();
    rolls.push(roll);
    Object.assign(res, { total: roll.total, dice: diceOf(roll), success: roll.total >= res.tn });
  }

  const ctx = { results: [res] };
  if (res.success) {
    ctx.notes = [`${actor.name} holds the turn and may continue moving.`];
  } else {
    await onFail?.();
    let skid = Math.ceil(hexes / 2);
    await writeDoc(actor, { 'flags.mech-foundry.skid': { key: currentTurnKey() } });
    ctx.notes = ['Its movement ends. This turn: +1 to its attacks, +2 to attacks against it.'];
    // A 'Mech goes down first.
    const fall = isMech ? await resolveFall(actor, { levels: 0, rolls, plus20 }) : null;
    if (fall) ctx.fall = fall;
    const token = mover(actor), way = heading ?? lastHeading(actor) ?? (token ? tokenFacing(token.doc) * HEXSIDE : 0);
    if (token) {
      ctx.notes.unshift(`${actor.name} skids ${compass(way)}, up to ${skid} hex${skid === 1 ? '' : 'es'}.`);
      const s = await slide(actor, token, way, skid, { moved: hexes, rolls });
      take(ctx, s);
      skid = s.hexes;
    } else ctx.notes.unshift(`${actor.name} SKIDS ${skid} hex${skid === 1 ? '' : 'es'} in its direction of travel before the turn — move the token.`);
    if (isMech) {
      const perHex = Math.ceil(fall.damage / 2);
      const total = perHex * skid;
      if (total > 0) {
        ctx.skidFrag = await resolveDamageAgainst(actor, fall.dir, fiveGroups(total), rolls, actor.name, { noPSR: true, noIntercept: true, kind: 'fall' });
        ctx.notes.push(`Skid damage: ${skid} hex${skid === 1 ? '' : 'es'} × ${perHex} = ${total}, on the ${fall.location} column`);
      }
    } else {
      ctx.skidFrag = await resolveDamageAgainst(actor, 'front', [], rolls, actor.name, { forceMotive: true, noIntercept: true });
      ctx.notes.push(`Loses control: one roll on the Motive System Damage Table.${token ? '' : ' No other damage unless it hits something or drops more than one level.'}`);
    }
  }
  await postCard(actor, 'Skid Check', ctx, rolls);
  await aftermath(actor, ctx);
  return { res, ...ctx };
}

/**
 * Sideslip check: a flanking hover vehicle, VTOL or WiGE changed facing and is
 * entering a new hex. Driving roll; on a failure it sideslips hexes equal to
 * the Margin of Failure (at most one less than the hexes entered this turn)
 * toward the hex it would have entered without the turn. No damage unless it
 * runs into something; the slipped hexes count toward its target movement.
 */
export async function sideslipCheck(actor, { hexes = null, other = 0, heading = null, at = null, onFail = null } = {}) {
  if (!actor) return null;
  if (!sideslips(actor)) { ui.notifications.warn(`Only hover vehicles, VTOLs and WiGEs sideslip — use Skid.`); return null; }
  if (hexes === null) {
    const r = await askHexes(actor, `Sideslip Check — ${actor.name}`, 'Hexes entered this turn before the turn');
    if (!r) return null;
    ({ hexes, other, heading } = r);
  }
  beginRecording();
  const rolls = [];
  const mods = [...pilotingMods(actor), ...drivingMods(actor), ...groundMods(actor, at)];
  if (other) mods.push({ label: 'Other', value: other });
  const res = { label: 'Avoid sideslipping', mods, tn: sum(mods) };
  if (pilotUnconscious(actor)) { res.auto = 'crew unconscious — automatic failure'; res.success = false; res.total = 0; }
  else {
    const roll = await new Roll("2d6").evaluate();
    rolls.push(roll);
    Object.assign(res, { total: roll.total, dice: diceOf(roll), success: roll.total >= res.tn });
  }
  const ctx = { results: [res] };
  if (res.success) ctx.notes = [`${actor.name} follows its course.`];
  else {
    await onFail?.();
    const mof = res.tn - num(res.total);
    let slip = Math.max(0, Math.min(mof, hexes - 1));
    const token = slip ? mover(actor) : null, way = heading ?? lastHeading(actor) ?? (token ? tokenFacing(token.doc) * HEXSIDE : 0);
    if (!slip) ctx.notes = [`${actor.name} fails but has no room to sideslip (only ${hexes} hex${hexes === 1 ? '' : 'es'} entered).`];
    else if (token) {
      ctx.notes = [`${actor.name} sideslips ${compass(way)}, ${slip} hex${slip === 1 ? '' : 'es'} (margin of failure ${mof}). No MP cost; the hexes count for its target movement modifier.`];
      const s = await slide(actor, token, way, slip, { moved: hexes, rolls });
      take(ctx, s);
      slip = s.hexes;
      if (!s.crash) ctx.notes.push('It may continue in its new facing.');
    } else {
      ctx.notes = [`${actor.name} SIDESLIPS ${slip} hex${slip === 1 ? '' : 'es'} (margin of failure ${mof}) toward the hex it would have entered without turning — move the token. No MP cost; the hexes count for its target movement modifier. It may then continue in its new facing.`];
      if (actor.system.movementType !== 'hover') ctx.notes.push('If the slip runs into terrain or a unit at or above its elevation it crashes — use Crash on the sheet.');
    }
    if (slip > 0 && currentTurnKey()) await setMovement(actor, { hexes: movedThisTurn(actor).hexes + slip });
  }
  await postCard(actor, 'Sideslip Check', ctx, rolls);
  await aftermath(actor, ctx);
  return { res, ...ctx };
}

/**
 * A sideslipping VTOL or WiGE crashes: damage = hexes moved this turn × tonnage
 * / 10 (round up) in 5-point groups on the side that struck, via the VTOL
 * (or ground vehicle, for WiGE) hit-location table. It can't attack this turn.
 */
export async function vehicleCrash(actor, { hexes = null, side = null } = {}) {
  if (!actor || actor.type !== 'ground_vehicle' || !['vtol', 'wige'].includes(actor.system?.movementType)) {
    ui.notifications.warn('Only VTOLs and WiGEs crash this way.');
    return null;
  }
  if (hexes === null || side === null) {
    const r = await DialogV2.wait({
      window: { title: `Crash — ${actor.name}`, icon: "fa-solid fa-helicopter" },
      content: `
        <div class="tw-attack-dialog">
          <div class="form-group"><label>Hexes moved this turn</label><input type="number" name="hexes" value="${movedThisTurn(actor).hexes}" min="0" /></div>
          <div class="form-group"><label>Side that hit the terrain</label><select name="side"><option value="front">Front</option><option value="left">Left</option><option value="right">Right</option><option value="rear">Rear</option></select></div>
        </div>`,
      buttons: [
        { action: "crash", label: "Crash", icon: "fa-solid fa-burst", default: true, callback: (e, b) => ({ hexes: Math.max(0, num(b.form.elements.hexes.value)), side: b.form.elements.side.value }) },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ],
      rejectClose: false
    });
    if (!r || r === "cancel") return null;
    ({ hexes, side } = r);
  }
  beginRecording();
  const rolls = [];
  const damage = Math.ceil((hexes * num(actor.system.tonnage)) / 10);
  if (currentTurnKey()) await writeDoc(actor, { 'flags.mech-foundry.crashed': { key: currentTurnKey() } });
  const frag = damage > 0 ? await resolveDamageAgainst(actor, side, fiveGroups(damage), rolls, actor.name, { noIntercept: true, kind: 'fall' }) : null;
  // VTOL Explosions (TW p. 198): any crash damage to internal structure blows it up.
  let exploded = false;
  if (actor.system.movementType === 'vtol' && frag?.groups?.some(g => g.structureHit) && num(actor.system.structure?.value) > 0) {
    await writeDoc(actor, { 'system.structure': { ...actor.system.structure, value: 0 } });
    exploded = true;
  }
  await postCard(actor, 'Crash', {
    results: [],
    skidFrag: frag,
    notes: [`${actor.name} crashes: ${hexes} hexes × ${num(actor.system.tonnage)} t / 10 = ${damage} damage on its ${side} side.`,
      exploded ? 'Crash damage reached its internal structure: the VTOL EXPLODES and is destroyed.' : 'It may not attack this turn. If it survives and could land in this hex it has landed; otherwise it is destroyed.']
  }, rolls);
  return { damage, frag };
}
