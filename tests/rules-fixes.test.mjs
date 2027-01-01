/** Small things the rules had wrong, found while they were written down. Run: node tests/rules-fixes.test.mjs */
import { readFileSync } from 'node:fs';
import { MockDocument, checks, dice, templateData } from './support/foundry-mock.mjs';
import { unit } from './support/hex-map.mjs';

const { ok, eq, done } = checks();
const F = await import('../module/helpers/tw-facing.mjs'), A = await import('../module/helpers/tw-aero.mjs'), Fl = await import('../module/helpers/tw-aero-flight.mjs'), C = await import('../module/helpers/tw-combat.mjs'), G = await import('../module/helpers/ground-battle.mjs'), S = await import('../module/helpers/ground-sheets.mjs'), W = await import('../module/helpers/tw-workshop.mjs'), K = await import('../module/helpers/tw-skills.mjs'), T = await import('../module/helpers/tw-turn.mjs'), D = await import('../module/helpers/dice.mjs');
const L = (value, max = value) => ({ value, max }), world = []; globalThis.fromUuidSync = (u) => world.find(a => a.uuid === u) ?? null; Object.assign(game.actors, { get: (id) => world.find(a => a.id === id) ?? null, filter: (f) => world.filter(f), [Symbol.iterator]: () => world[Symbol.iterator]() });
const put = (a, id) => { Object.assign(a, { id, uuid: `Actor.${id}`, documentName: 'Actor', items: [], ownership: {}, prototypeToken: { disposition: 1 }, getActiveTokens: () => [] }); a.flags ??= {}; world.push(a); return a; };
const gun = (id, damage, heat, r, o = {}) => ({ id, name: id, location: 'RA', damage, heat, rangeS: r[0], rangeM: r[1], rangeL: r[2], ...o });

console.log('Turrets (Total Warfare p. 195)');
{
  const v = unit('ground_vehicle', {}, 'Tank'), t = { location: 'Turret' }, arc = () => F.weaponArc(v, t).arc; eq(arc(), 'all', 'a turret fires all round'); v.system.conditions.turretJammed = true; eq(arc(), 'forward', 'jammed it points one way'); v.system.conditions.turretJammed = false; eq(arc(), 'all', 'until the crew has cleared it');
}
console.log('Fighters (p. 240)');
{
  const jet = (id, type = 'aerospace_fighter', crits = {}) => put(unit(type, { tonnage: 50, thrust: { safe: 9, max: 14 }, structuralIntegrity: L(8), heatSinks: { count: 10, type: 'double' }, heat: L(0, 30), armor: { nose: { ...L(60), threshold: 6 }, leftWing: { ...L(44), threshold: 5 }, rightWing: { ...L(44), threshold: 5 }, aft: { ...L(36), threshold: 4 } }, crew: { gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false }, weapons: [], crits: { ...templateData('Actor', type).crits, ...crits }, conditions: { shutdown: true, outOfControl: false } }, id), id);
  const gone = jet('Gone', undefined, { engine: 3 }), hot = jet('Hot', undefined, { engine: 2 }), boat = jet('Boat', 'small_craft', { engine: 5 }), sunk = jet('Sunk', 'small_craft', { engine: 6 });
  for (const a of [gone, hot, boat, sunk]) await Fl.resolveAeroHeat(a, true, { quiet: true });
  eq([gone, hot, boat, sunk].map(a => a.system.conditions.shutdown), [true, false, false, true], 'without an engine it never starts again; with a damaged one it does'); eq([A.aeroSinks(hot.system), A.aeroSinks({ heatSinks: { count: 10, type: 'double' }, crits: { heatSinks: 3 } })], [20, 14], 'sinks that were shot out don\'t cool');
  const hit = async (a, side, loc) => { dice.length = 0; dice.push(loc, 12, 1, 1, 1, 1); await C.resolveDamageAgainst(a, side, [20], [], a.name); dice.length = 0; }; const f = jet('F'), s = jet('S', 'small_craft'); for (const x of [f, s]) x.system.conditions.shutdown = false;
  await hit(f, 'front', 4); eq(f.system.crits.heatSinks, 1, 'a hit on a heat sink takes one'); await hit(s, 'front', 5); await hit(s, 'rear', 5); eq([s.system.crits.thrusterLeft, s.system.crits.thrusterRight, s.system.crits.doors], [0, 1, 1], 'thrusters and the door of a small craft are damaged');
  const keys = W.jobsOf(s).map(j => j.key); ok(['thrusterRight', 'doors'].every(k => keys.includes(k)) && W.jobsOf(f).some(j => j.key === 'heatSinks'), 'and all of it can be repaired', keys);
}
console.log('Worked-out battles');
{
  const thin = (a) => { for (const [part, v] of [[a.system.armor, 20], [a.system.structure, 10]]) for (const k of Object.keys(part)) part[k] = L(v); return a; }, type = put(thin(unit('mech', { tonnage: 50, movement: { walk: 5, run: 8, jump: 0 }, heatSinks: { count: 12, type: 'single' }, weapons: [gun('AC/10', 10, 3, [5, 10, 15], { ammoType: 'AC/10', ammo: 10 }), gun('Large Laser', 8, 8, [5, 10, 15])] }, 'Type')), 'Type');
  const e = { count: 8, list: Array(6).fill({}), gone: 0, left: Array(2).fill({}), tested: 0, side: 1, quality: 'regular', type, real: false }; eq(G.stayNumber({ ...e }, [e]), null, 'who went home in this round is no loss'); ok(G.stayNumber({ ...e, left: [] }, [e]) > 3, 'who fell is');
  for (const detail of [true, false]) {
    game.combat = new MockDocument({ id: 'C', documentName: 'Combat', started: false, round: 0, combatants: [], flags: {}, getFlag: () => null }); game.combats = [game.combat]; const Was = globalThis.Roll;
    await G.startGround({ detail }); await G.setGround({ retreat: 'never' }); await G.joinNumbers(type, { count: 4, side: -1, name: 'Reds', order: 'hold' }); await G.joinNumbers(type, { count: 4, side: 1, name: 'Drop', depth: 'middle' });
    let fell = null, next = null; for (let i = 0; i < 5 && !next; i++) { const b = G.entries().find(x => x.name === 'Drop').falls, r = await G.resolveGround({ seed: 20 + i }), line = r.notes.find(n => /^Reds hit by/.test(n)) ?? ''; if (b === 1) fell = line; else if (fell !== null) next = line || 'nothing'; }
    eq(fell, '', `${detail ? 'detailed' : 'simple'}: dropped troops don't fire in the round they land`); ok(/Drop/.test(next), 'but in the next', next); globalThis.Roll = Was;
  }
  const volley = async (heat) => { const x = S.ready({ actor: null, name: 'x', state: null }, type, 'regular'), t = S.ready({ actor: null, name: 't', state: null }, type, 'regular'), tally = { shots: 0, hits: 0, damage: 0 }; x.copy.system.heat.value = heat; for (const y of [x, t]) { S.moved(y, { hexes: 0, mode: 'stationary' }); S.begin(y); } await D.withDice(D.seeded(3), () => S.volley(x, t, { range: 14, side: 'front', lob: false, terrain: {} }, { all: true }, tally)); return tally.shots; };
  eq([await volley(0), await volley(13), await volley(24)], [2, 2, 0], 'a hot \'Mech counts its heat before it wastes a shot');
}
console.log('At the base');
{
  const ship = put(new MockDocument({ type: 'naval_ship', system: { ...templateData('Actor', 'naval_ship'), departments: [{ id: 'a', type: 'engineering', assignedPrimary: 0, assignedOfficers: 0, xp: 9999 }, { id: 'b', type: 'engineering', assignedPrimary: 6, assignedOfficers: 1, xp: 0 }] }, flags: {} }), 'Ship');
  eq(W.crewTeam(ship).rank, 0, 'only engineers who are there repair a ship'); ok(/do: 'maintain', units: list\.map\(a => a\.uuid\), options: \{ clan: true \}/.test(readFileSync(new URL('../module/helpers/shared-writes.mjs', import.meta.url), 'utf8')), 'maintenance that is ordered by itself counts Clan technology as well');
  game.combat = { id: 'c', started: true, round: 2, combatants: [], flags: {}, getFlag: () => 2 }; const key = T.currentTurnKey(), m = put(unit('mech', {}, 'Rig'), 'Rig'), mods = (mode) => { m.flags = { 'mech-foundry': { moved: { key, hexes: 3, mode, modeSet: true }, workshop: { faults: [{ key: 'jj', effect: '+2 on Piloting Skill Rolls when it jumps' }] } } }; return K.pilotingMods(m).filter(x => x.key === 'fault').map(x => x.value); }; eq([mods('jumped'), mods('ran')], [[2], []], 'rigged jump jets make Piloting Skill Rolls harder after a jump');
}
done('rules fixes');
