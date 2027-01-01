/**
 * Damage to a ProtoMech (MegaMek damageProtoMek / applyProtoMekCritical): the
 * hit location table with its near misses, armor then structure, the excess
 * going on to the torso, critical hits by location, and what they do to the pilot.
 */
import { rolled } from "./dice.mjs";
import { CREW_DAMAGE, applyCrewDamage } from "./atow-conversion.mjs";
import { warriorDamage } from "./tw-psr.mjs";
import { PROTO_LOCATION, PROTO_LOCATIONS, isGlider, protoDestroyed, protoGone, protoHitLocation, protoWeaponLocation } from "./tw-proto.mjs";
import { unitNow, writeUnit } from "./tw-shield.mjs";

const num = (v) => Number(v) || 0;

/**
 * Apply damage groups to a ProtoMech; returns a chat-card fragment.
 * @param {number} [o.burn]  locations inferno missiles burn away outright, instead of damage
 * @param {number} [o.pierce]  armor-piercing rounds: a hit the armor stopped still rolls for a critical, with this modifier
 */
export async function resolveProtoDamage(target, groupSizes, rolls, { burn = 0, pierce = null } = {}) {
  target = unitNow(target);
  const clone = foundry.utils.deepClone;
  const before = target.system;
  const sys = {
    armor: clone(before.armor ?? {}), structure: clone(before.structure ?? {}), crits: clone(before.crits ?? {}), pilotDamage: clone(before.pilotDamage ?? {}),
    pilot: clone(before.pilot ?? {}), weapons: clone(before.weapons ?? []), gear: before.gear ?? {}, wingHits: num(before.wingHits)
  };
  const linked = sys.pilot.actorId ? game.actors.get(sys.pilot.actorId) : null;
  const groups = [], critResults = [], warriorLines = [];
  let crewHits = 0, clampLost = false;

  const roll = async (formula) => { const r = await rolled(formula); rolls.push(r); return r; };
  const hurtPilot = async (points, source) => {
    if (points <= 0) return;
    crewHits += points;
    warriorLines.push(...await warriorDamage(sys.pilot, points, { linked: !!linked, rolls, source }));
  };
  const loseLocation = async (key) => {
    const loc = PROTO_LOCATION[key];
    sys.armor[key].value = 0;
    sys.structure[key].value = 0;
    sys.crits[key] = loc.crits;
    for (const w of sys.weapons) if (protoWeaponLocation(w) === key) w.destroyed = true;
    const points = loc.pilot - num(sys.pilotDamage[key]);
    sys.pilotDamage[key] = loc.pilot;
    await hurtPilot(points, `${loc.label.toLowerCase()} destroyed`);
  };
  /** A torso critical also hits a torso weapon: 1D6, by the weapons' order. */
  const torsoWeapon = async () => {
    const r = (await roll('1d6')).total;
    const heavy = num(before.tonnage) > 9, quad = before.chassis === 'quad';
    const index = quad ? (r <= 4 || heavy ? r - 1 : -1) : r <= 4 ? Math.ceil(r / 2) - 1 : heavy ? 2 : -1;
    const w = index < 0 ? null : sys.weapons.filter(x => protoWeaponLocation(x) === 'torso')[index];
    if (!w || w.destroyed) return '';
    w.destroyed = true;
    return `; ${w.name || 'torso weapon'} destroyed`;
  };
  const rollCrits = async (key, mod = 0) => {
    const loc = PROTO_LOCATION[key];
    const r = (await roll('2d6')).total + mod;
    let hits = r >= 12 ? 3 : r >= 10 ? 2 : r >= 8 ? 1 : 0;
    if (!hits || !loc.crits) { critResults.push({ facingLabel: loc.label, roll: r, effect: 'No critical hit' }); return; }
    for (; hits > 0 && num(sys.crits[key]) < loc.crits; hits--) {
      const n = sys.crits[key] = num(sys.crits[key]) + 1;
      let effect = `${loc.label} critical ${n} of ${loc.crits}`;
      if (key === 'torso' && n < 3) {
        effect += await torsoWeapon();
        if (sys.gear.magneticClamp) clampLost = true;
      }
      if (n === loc.crits) effect += key === 'torso' ? '; ProtoMech destroyed' : '; location destroyed';
      critResults.push({ facingLabel: loc.label, roll: r, effect });
      if (loc.shaded.includes(n) && num(sys.pilotDamage[key]) < loc.pilot) {
        sys.pilotDamage[key] = num(sys.pilotDamage[key]) + 1;
        await hurtPilot(1, `${loc.label.toLowerCase()} critical`);
      }
      if (n === loc.crits && !protoGone(sys, key)) await loseLocation(key);
    }
  };
  const strike = async () => {
    const r = await roll('2d6');
    return { key: protoHitLocation(r.total, sys), dice: r.dice[0]?.results?.map(x => x.result) ?? [] };
  };
  const nearMiss = (g, dice) => {
    if (isGlider(target)) sys.wingHits += 1;
    groups.push({ damage: 0, facingLabel: `Near miss${isGlider(target) ? ' (wings: −1 MP)' : ''}`, dice, missed: g });
  };

  for (const g of groupSizes) {
    let { key, dice } = await strike();
    if (!key) { nearMiss(g, dice); continue; }
    if (protoGone(sys, key)) key = 'torso';
    const struck = [];
    let left = num(g), structureHit = false;
    while (left > 0 && key && !protoGone(sys, key)) {
      struck.push(PROTO_LOCATION[key].label);
      const armor = sys.armor[key] ??= { value: 0, max: 0 }, structure = sys.structure[key] ??= { value: 0, max: 0 };
      const a = Math.min(num(armor.value), left);
      armor.value = num(armor.value) - a;
      left -= a;
      if (left <= 0) break;
      structureHit = true;
      const s = Math.min(num(structure.value), left);
      left -= s;
      if (s >= num(structure.value)) { await loseLocation(key); critResults.push({ facingLabel: PROTO_LOCATION[key].label, roll: '—', effect: 'Location destroyed' }); }
      else { structure.value = num(structure.value) - s; await rollCrits(key); }
      key = key === 'torso' ? null : 'torso';
    }
    if (pierce !== null && !structureHit && struck.length && key && !protoGone(sys, key)) await rollCrits(key, pierce);
    groups.push({ damage: g, facingLabel: struck.join(' → ') || 'Torso', dice, structureHit });
  }
  for (let i = 0; i < burn; i++) {
    let { key, dice } = await strike();
    if (!key) { nearMiss(0, dice); continue; }
    if (protoGone(sys, key)) key = 'torso';
    if (protoGone(sys, key)) break;
    await loseLocation(key);
    groups.push({ damage: 0, facingLabel: PROTO_LOCATION[key].label, dice, structureHit: true });
    critResults.push({ facingLabel: PROTO_LOCATION[key].label, roll: '—', effect: 'Burned away: location destroyed' });
  }

  // (read before the write below changes the unit)
  const pair = (kind, key) => [num(before[kind]?.[key]?.value), num(sys[kind]?.[key]?.value)];
  const locChanges = PROTO_LOCATIONS.map(({ key, code }) => ({ code, armor: pair('armor', key), rear: null, is: pair('structure', key) }))
    .filter(c => c.armor[0] !== c.armor[1] || c.is[0] !== c.is[1]).map(c => ({ ...c, destroyed: c.is[0] > 0 && c.is[1] <= 0 }));

  const applied = await writeUnit(target, {
    'system.armor': sys.armor, 'system.structure': sys.structure, 'system.crits': sys.crits, 'system.pilotDamage': sys.pilotDamage,
    'system.pilot': sys.pilot, 'system.weapons': sys.weapons, 'system.wingHits': sys.wingHits,
    ...(clampLost ? { 'system.gear.destroyed.magneticClamp': true } : {})
  });
  if (applied && linked) for (let i = 0; i < crewHits; i++) await applyCrewDamage(linked, CREW_DAMAGE.pilotHit);

  return {
    proto: true, applied, hasTarget: true, targetId: target.uuid, targetName: target.name,
    groups, critResults, warriorLines, destroyed: protoDestroyed(sys),
    locChanges
  };
}
