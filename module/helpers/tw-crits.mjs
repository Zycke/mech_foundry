/**
 * A 'Mech's critical slots by hand, and what its damage does: ticking a slot on
 * the Crits tab changes the 'Mech as the same critical hit in combat would
 * (without explosions or injuries), and unticking it takes that back.
 */
import { actuatorsInSlots, mechEffectiveMP } from "./tw-movement.mjs";
import { locationGone, mechWeaponLocation } from "./tw-mech-locations.mjs";
import { gyroState } from "./tw-psr.mjs";
import { isAutocannon } from "./tw-weapons.mjs";
import { structureKind } from "./tw-mech-gear.mjs";

const num = (v) => Number(v) || 0;
const clone = (o) => foundry.utils.deepClone(o);
const SYSTEM_MAX = { engine: 3, gyro: 2, sensors: 2, lifeSupport: 2 };
const weaponOf = (slot, weapons) => slot.weaponId ? weapons.find(w => w.id === slot.weaponId) : weapons.find(w => slot.name && w.name === slot.name);

/** The update for ticking (`hit`) or unticking one critical slot, or null when nothing changes. */
export function slotToggleUpdate(sys, loc, index, hit) {
  const critSlots = clone(sys.critSlots ?? {}), slot = critSlots[loc]?.[index];
  if (!slot || !!slot.hit === !!hit) return null;
  slot.hit = !!hit;
  const update = { 'system.critSlots': critSlots };
  const step = hit ? 1 : -1;
  if (slot.type in SYSTEM_MAX) {
    update[`system.systemHits.${slot.type}`] = Math.max(0, Math.min(slot.type === 'gyro' && /heavy[\s-]*duty/i.test(sys.gyroType ?? '') ? 4 : SYSTEM_MAX[slot.type], num(sys.systemHits?.[slot.type]) + step));
  } else if (slot.type === 'weapon') {
    const weapons = clone(sys.weapons ?? []), w = weaponOf(slot, weapons);
    // A weapon filling several slots works again once none of them is hit.
    // An autocannon takes two hits, unless it has only one slot to tick.
    const own = Object.values(critSlots).flat().filter(s => s?.type === 'weapon' && weaponOf(s, weapons) === w), hits = own.filter(s => s.hit).length;
    const down = hits >= (w && isAutocannon(w) ? Math.min(2, own.length) : 1), hurt = !!w && isAutocannon(w) && hits > 0;
    if (w && (!!w.destroyed !== down || !!w.acHit !== hurt)) { w.destroyed = down; w.acHit = hurt; update['system.weapons'] = weapons; }
  } else if (slot.type === 'heatSink') {
    // One sink, however many slots it fills.
    const same = (critSlots[loc] ?? []).some(s => s !== slot && s?.hit && s.type === 'heatSink' && slot.name && s.name === slot.name);
    if (!same) update['system.heatSinks.count'] = Math.max(0, num(sys.heatSinks?.count) - step);
  }
  return update;
}

const ARMS = [['la', 'Left arm'], ['ra', 'Right arm']];

/** What a 'Mech's damage does to it now, in words, for the Crits tab. */
export function mechDamageEffects(actor) {
  const sys = actor.system, h = sys.systemHits ?? {}, out = [];
  const ice = /\bice\b|internal combustion|fuel[\s-]?cell/i.test(sys.engineType || '');
  if (num(h.engine) >= 3) out.push('Engine destroyed: the \'Mech is out of action');
  else if (num(h.engine) && !ice) out.push(`Engine: +${num(h.engine) === 1 ? 5 : 10} heat every turn`);
  const g = gyroState(sys);
  if (g.destroyed) out.push('Gyro destroyed: it falls and can\'t stand up');
  else if (g.hits) out.push(g.heavy ? `Heavy-duty gyro: +${g.hits} to Piloting rolls, and one is needed after jumping` : 'Gyro: +2 to Piloting rolls, and one is needed after running or jumping');
  if (num(h.sensors) >= (structureKind(sys) === 'industrial' ? 1 : 2)) out.push('Sensors destroyed: it can\'t fire weapons');
  else if (num(h.sensors)) out.push('Sensors: +2 to hit with weapons');
  if (num(h.lifeSupport)) out.push('Life support: the warrior is hurt at 15 heat or more');
  if ((sys.critSlots?.head ?? []).some(s => s?.type === 'cockpit' && s.hit)) out.push('Cockpit destroyed: the \'Mech is out of action');
  for (const [arm, label] of ARMS) {
    if (locationGone(actor, arm)) { out.push(`${label} gone, with everything in it`); continue; }
    const a = actuatorsInSlots(sys.critSlots?.[arm]);
    if (a.shoulder) out.push(`${label} shoulder: +4 to hit with its weapons, no punching`);
    else if (a.upperArm + a.lowerArm) out.push(`${label} actuators: ${a.upperArm ? '+1 to hit with its weapons, ' : ''}harder and weaker punches`);
    if (a.hand && !a.shoulder) out.push(`${label} hand: +1 to punch, no physical weapons`);
  }
  const mp = mechEffectiveMP(actor);
  if (mp.reduced) out.push(`Movement: Walk ${mp.walk}, Run ${mp.run}, Jump ${mp.jump} (${mp.notes.join(', ')})`);
  const lost = (sys.weapons ?? []).filter(w => w.destroyed || locationGone(actor, mechWeaponLocation(w))).map(w => w.name || 'Weapon');
  if (lost.length) out.push(`Weapons lost: ${lost.join(', ')}`);
  return out;
}
