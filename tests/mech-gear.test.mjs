/** Structure types, capacitors, machine gun arrays, shields, spikes, IndustrialMechs (tw-mech-gear.mjs). Run: node tests/mech-gear.test.mjs */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const T = await import('../module/helpers/tw-combat.mjs');
const G = await import('../module/helpers/tw-mech-gear.mjs');
const P = await import('../module/helpers/tw-physical.mjs');
const { autoAttackMods, mechEffectiveMP } = await import('../module/helpers/tw-movement.mjs');
const { psrDamageMods } = await import('../module/helpers/tw-psr.mjs');
const { readyAMS } = await import('../module/helpers/tw-weapons.mjs');
const { repairOptions, repairUpdate } = await import('../module/helpers/tw-repair.mjs');
const { industrialEndPhase } = await import('../module/helpers/tw-industrial.mjs');
const { resolveFall } = await import('../module/helpers/tw-falls.mjs');
const { antiMechMods } = await import('../module/helpers/tw-antimech.mjs');
const { parseMtf } = await import('../module/helpers/megamek-import.mjs');
const { ok, eq, done } = checks();

const L = (v, max = v) => ({ value: v, max });
const eqp = (name, o = {}) => ({ type: 'equipment', name, hit: false, ...o });
/** A 'Mech with these things put in the empty slots of a location. */
const mech = (sys = {}, put = {}, name = 'Mech') => {
  const critSlots = T.standardMechSlots();
  for (const [loc, list] of Object.entries(put)) for (const s of list) critSlots[loc][critSlots[loc].findIndex(x => x.type === 'empty')] = s;
  return new MockDocument({ type: 'mech', name, statuses: new Set(), system: Object.assign(templateData('Actor', 'mech'), {
    tonnage: 50, movement: { walk: 5, jump: 5 }, critSlots, pilot: { name: 'Kai', gunnery: 4, piloting: 5, hits: 0, actorId: '', unconscious: false },
    armor: { head: L(9), ct: L(20), ctRear: L(5), lt: L(10), ltRear: L(5), rt: L(10), rtRear: L(5), la: L(10), ra: L(10), ll: L(10), rl: L(10) },
    structure: { head: L(3), ct: L(16), lt: L(12), rt: L(12), la: L(8), ra: L(8), ll: L(12), rl: L(12) }, ...sys }) });
};
const hit = async (a, damage, rolls, o = {}) => { dice.length = 0; dice.push(...rolls); const f = await T.resolveDamageAgainst(a, o.direction ?? 'front', [].concat(damage), [], a.name, o); eq(dice.length, 0, '  every die used'); return f; };
const inCombat = (phase = 2, round = 1) => { game.combat = { started: true, id: 'C', round, phaseName: ['Initiative', 'Movement', 'Weapon Attack', 'Physical Attack', 'Heat', 'End'][phase], getFlag: (_s, k) => k === 'phase' ? phase : null, combatants: [] }; };
const outOfCombat = () => { game.combat = null; };
outOfCombat();
const LA = 10, RA = 4, CT = 7, NONE = 2 + 2; // hit locations from the front; a critical roll that finds nothing

console.log('Structure');
{
  const thin = (kind) => mech({ structureType: kind, armor: { ...mech().system.armor, la: L(0, 10), lt: L(0, 10) } });
  let m = thin('Composite'); await hit(m, 3, [LA, NONE]);
  eq(m.system.structure.la.value, 2, 'composite: 3 damage takes 6 points');
  await hit(m, 3, [LA, NONE]);
  eq([m.system.structure.la.value, m.system.structure.lt.value], [0, 8], '1 more takes the last 2, and the other 2 take 4 of the torso');
  m = thin('Composite'); m.system.structure.la = L(1, 8); await hit(m, 1, [LA, NONE]);
  eq([m.system.structure.la.value, m.system.structure.lt.value], [0, 11], 'a last single point: the other half goes on inward');
  m = thin('Composite'); m.system.structure.la = L(1, 8); m.system.armor.lt = L(4, 10); await hit(m, 1, [LA]);
  eq([m.system.structure.lt.value, m.system.armor.lt.value], [12, 4], 'but not through armor');
  m = thin('Reinforced'); await hit(m, 3, [LA, 8]);
  eq([m.system.structure.la.value, m.system.structure.la.half, m.system.critSlots.la.some(s => s.hit)], [7, true, false], 'reinforced: 3 damage takes one point and a half, and an 8 finds no critical');
  await m.update(repairUpdate(m, repairOptions(m).map(o => o.key)));
  eq([m.system.structure.la.value, m.system.structure.la.half], [8, false], 'repairs put the half point back');
  m = thin('Industrial'); const f = await hit(m, 1, [LA, 6, 1, 1]);
  eq([f.critChecks[0].text.includes('IndustrialMech +2'), m.system.critSlots.la[0].hit], [true, true], 'an IndustrialMech has a critical on a 6');
  const st = { armor: {}, structure: { rt: L(10), ct: L(16) }, kind: 'composite' };
  T.explosionToState(st, 'rt', 30, () => 1);
  eq(st.structure.rt.value, 0, 'an explosion held to 10 by CASE takes 20 of composite structure');
  const re = { armor: {}, structure: { rt: L(12), ct: L(16) }, kind: 'reinforced' };
  T.explosionToState(re, 'rt', 30);
  eq(re.structure.rt.value, 2, 'and one held to 20 only 10 of reinforced structure');
  eq(G.structureKind({ structureType: 'IS Endo-Composite' }), '', 'endo-composite is neither');
}

const RANGES = { rangeMin: 0, rangeS: 6, rangeM: 12, rangeL: 18 };
const PPC = (o = {}) => ({ id: 'p', name: 'ER PPC', location: 'RA', damage: 10, heat: 15, ...RANGES, ...o });
/** Fire these weapons of `a` at `t` through the real dialog. */
const fire = async (a, t, ids, rolls, distance = 60) => {
  const at = { center: { x: 0, y: 0 }, document: { rotation: 90, elevation: 0, disposition: 1 }, actor: a }, tt = { center: { x: distance, y: 0 }, name: t.name, document: { rotation: 0, elevation: 0, disposition: -1 }, actor: t };
  a.getActiveTokens = () => [at]; canvas.tokens.placeables = [at, tt]; game.user.targets = new Set([tt]);
  foundry.applications.api.DialogV2.wait = async (o) => {
    const f = {};
    for (const [, x] of o.content.matchAll(/<input([^>]*)>/g)) { const g = (k) => (new RegExp(`${k}="([^"]*)"`).exec(x) || [])[1]; f[g('name')] = { value: g('value') ?? '', checked: /\bchecked\b/.test(x) }; }
    for (const [, n, b] of o.content.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) f[n] = { value: (/value="([^"]*)" selected/.exec(b) ?? /value="([^"]*)"/.exec(b))?.[1] ?? '' };
    for (const w of a.system.weapons) if (f[`w_${w.id}`]) f[`w_${w.id}`].checked = ids.includes(w.id);
    return o.buttons[0].callback({}, { form: { elements: f } });
  };
  dice.length = 0; dice.push(...rolls);
  await T.fireWeapons(a, ids);
  eq(dice.length, 0, '  every die used');
};
Object.assign(canvas, { scene: { grid: { units: 'm', distance: 1, size: 1 }, regions: [], tokens: [] }, dimensions: { size: 1, distance: 1 }, grid: { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) } });

console.log('PPC capacitors');
{
  const armed = () => mech({ weapons: [PPC()] }, { ra: [{ type: 'weapon', name: 'ER PPC', weaponId: 'p', hit: false }, { type: 'weapon', name: 'ER PPC', weaponId: 'p', hit: false }, eqp('PPC Capacitor')] });
  let m = armed(), t = mech({}, {}, 'Target');
  eq([G.capacitor(m, m.system.weapons[0]), G.capacitor(mech({ weapons: [PPC()] }), PPC())], [{ works: true, state: '', locked: false }, null], 'found in the location of its PPC');
  inCombat();
  await G.chargeCapacitor(m, 'p');
  ok(/is charging/.test(T.weaponBlock(m, m.system.weapons[0])), 'charging, the PPC does not fire');
  eq(G.capacitorHeat(m), 5, 'and it makes 5 heat');
  inCombat(2, 2);
  eq([T.weaponBlock(m, m.system.weapons[0]), G.capacitorHeat(m), T.unitWeapons(m)[0].damage, T.unitWeapons(m)[0].heat], [null, 5, 15, 20], 'next turn it is charged: 15 damage for 20 heat, 5 a turn while it waits');
  await fire(m, t, ['p'], [10, CT]);
  eq([t.system.armor.ct.value, m.system.weapons[0].capCharge, T.firedThisTurn(m).p, G.capacitorHeat(m)], [5, '', 20, 0], 'the shot lets the charge go');
  await G.chargeCapacitor(m, 'p', { fired: true });
  ok(/has fired this turn/.test(warnings.at(-1)), 'and it can not charge in the same turn');
  outOfCombat();
  m = armed(); await G.chargeCapacitor(m, 'p');
  eq(G.capacitor(m, m.system.weapons[0]).state, 'charged', 'before the battle it is charged at once');
  m.system.armor.ra = L(0, 10);
  const f = await hit(m, 1, [RA, 8, 5, 1, NONE, 12]); // the second half's first slot: the capacitor
  eq([m.system.weapons[0].destroyed, m.system.critSlots.ra.filter(s => s.hit).length, m.system.structure.ra.value], [true, 3, 1], 'a critical on the charged capacitor: 3 slots × 2 damage, PPC and all');
  ok(/WEAPON EXPLOSION/.test(f.explosionLines.join()), 'as an explosion');
  m = armed(); m.system.armor.ra = L(0, 10); await hit(m, 1, [RA, 8, 5, 1]);
  eq([m.system.weapons[0].destroyed ?? false, G.capacitor(m, m.system.weapons[0]).works], [false, false], 'uncharged, only the capacitor is lost');
}

console.log('Machine gun arrays');
{
  const mg = (id, o = {}) => ({ id, name: 'Machine Gun', location: 'LT', damage: 2, heat: 0, ammoType: 'MG', ammo: 50, infClass: 'burst', burst: '2d6', rangeMin: 0, rangeS: 1, rangeM: 2, rangeL: 3, ...o });
  const a = mech({ weapons: [mg('1'), mg('2'), mg('3', { ammo: 0 }), mg('4'), mg('5', { location: 'RT' }), mg('A', { name: 'Machine Gun Array', ammoType: '', ammo: 0 })] }), t = mech({}, {}, 'Target');
  eq(G.arrayGuns(a, a.system.weapons[5]).map(w => w.id), ['1', '2', '3', '4'], 'it fires the machine guns of its location');
  inCombat();
  await fire(a, t, ['A'], [10, 5, LA], 25);
  // 5 + 2 on the 3 column: 2 hits, both in the left arm.
  eq([t.system.armor.la.value, a.system.weapons.map(w => w.ammo)], [6, [49, 49, 0, 49, 50, 0]], '+2 on the cluster table, all hits in one place, a round from each');
  ok(/already fired/.test(T.weaponBlock(a, a.system.weapons[0])) && !T.weaponBlock(a, a.system.weapons[4]), 'its machine guns have fired with it; another has not');
  ok(/None of the machine guns/.test(T.weaponBlock(a, a.system.weapons[5])), 'and it is done');
  outOfCombat();
}

console.log('Shields');
{
  const held = (n = 5, name = 'ISMediumShield', sys = {}, more = {}) => mech(sys, { la: Array.from({ length: n }, () => eqp(name)), ...more });
  let m = held();
  let f = await hit(m, [8, 4], [LA, LA]);
  eq([m.system.armor.la.value, G.shieldsOf(m)[0].dc, m.system.shields.la.used], [7, 16, 2], 'a medium shield takes 5 off each hit on its arm');
  ok(/shield takes 4/.test(JSON.stringify(f.groups[1].events)), 'and says so');
  await hit(m, 8, [CT]); eq(m.system.armor.ct.value, 12, 'not on the torso');
  await hit(m, 5, [LA], { direction: 'rear' }); eq(m.system.armor.la.value, 2, 'nor from behind');
  m = held(); inCombat();
  m.system.weapons = [PPC({ location: 'LT' }), PPC({ id: 'r' }), { id: 'ams', name: 'Laser Anti-Missile System', location: 'LT' }];
  ok(readyAMS(m, 'x'), 'its anti-missile system is ready');
  await G.raiseShield(m, 'la');
  await hit(m, 8, [CT]); eq(m.system.armor.ct.value, 17, 'raised, it covers the center torso');
  await hit(m, 8, [RA]); eq(m.system.armor.ra.value, 2, 'but not the other side');
  eq([/behind the raised shield/.test(T.weaponBlock(m, m.system.weapons[0])), T.weaponBlock(m, m.system.weapons[1]), readyAMS(m, 'x')], [true, null, null], 'and what is behind it can not fire');
  ok(/holds up its shield/.test(P.physicalBlock(m, 'punchL', {})), 'nor punch');
  inCombat(3); eq(G.raisedShield(m), '', 'it comes down at the end of the phase');
  outOfCombat();
  m = held(); await m.update({ 'flags.mech-foundry.shieldUp': { key: null, loc: 'la' } });
  f = await hit(m, 8, [2]);
  eq([m.system.shields.la.floating, f.critChecks.length, G.shieldsOf(m)[0].da], [1, 0, 4], 'a floating critical strikes the raised shield instead');
  m = held(); m.system.armor.la = L(1, 10); await hit(m, 8, [LA, 8, 4, 1]);
  eq([G.shieldsOf(m)[0].da, G.shieldsOf(m)[0].dc], [4, 12], 'a critical on one of its slots: −1 and −5');
  m = held(7, 'ISLargeShield');
  eq([mechEffectiveMP(m).walk, mechEffectiveMP(m).jump], [4, 0], 'a large one costs a MP and all jumping');
  m.system.shields = { la: { used: 25, floating: 0 } };
  eq([mechEffectiveMP(m).walk, mechEffectiveMP(m).jump, G.shieldsOf(m)[0].works], [5, 5, false], 'until it is finished');
  await m.update(repairUpdate(m, repairOptions(m).map(o => o.key)));
  eq(G.shieldsOf(m)[0].works, true, 'and repaired');
  eq([P.physicalDamage(m, 'punchL'), P.physicalDamage(m, 'punchR')], [8, 5], 'a punch with it does 3 more');
}

console.log('Spikes');
{
  const token = (a, x) => { const t = { name: a.name, actor: a, center: { x, y: 0 }, document: { rotation: 0, elevation: 0 } }; a.getActiveTokens = () => [t]; return t; };
  const base = { piloting: 5, auto: [], terrain: {}, other: 0, direction: 'front', hexes: 4 };
  const strike = async (a, t, r, rolls) => { dice.length = 0; dice.push(...rolls); token(a, 0); const x = await P.resolvePhysicalAttack(a, token(t, 30), { ...base, ...r }); eq(dice.length, 0, '  every die used'); return x; };
  const spiky = () => mech({}, { ct: [eqp('Spikes')], rt: [eqp('Spikes')] }, 'Spiky');
  let a = mech({}, {}, 'Puncher'), t = spiky();
  await strike(a, t, { type: 'punchR' }, [12, 3]);
  eq([t.system.armor.ct.value, a.system.armor.ra.value], [19, 8], 'a punch does 4 less, and the fist takes 2');
  a = mech({}, {}, 'Swordsman'); t = spiky(); a.system.critSlots.ra[4] = eqp('Sword');
  await strike(a, t, { type: 'weapon', weaponKey: 'sword', arm: 'ra', table: 'punch' }, [12, 3]);
  eq([t.system.armor.ct.value, a.system.armor.ra.value], [18, 10], 'a sword does not feel them');
  a = spiky(); t = mech({}, {}, 'Rammed');
  // Charge: 30 damage + 4 in 5-point groups, then 5 back on the spiked center torso (4 less) and 1D6 for the spikes.
  const c = await strike(a, t, { type: 'charge', spikes: true, hexes: 4 }, [12, 5, 9, 6, 8, 10, 4, CT, CT, 1]);
  eq([c.hitResult.total, a.system.armor.ct.value, G.torsoSpikes(a)], [34, 19, 1], 'leading a charge: +2 for each, and one struck may break off');
}

console.log('IndustrialMechs');
{
  const digger = (sys = {}, put = {}) => mech({ structureType: 'Industrial', cockpitType: 'Industrial Cockpit', engineType: 'ICE', weapons: [PPC()], ...sys }, put, 'Digger');
  let m = digger();
  eq(autoAttackMods(m, null, null).find(x => x.key === 'cockpit')?.value, 1, 'no advanced fire control: +1 to hit');
  eq([G.cockpitMod({ cockpitType: 'Industrial Cockpit (Adv. FCS)' }), G.cockpitMod({ cockpitType: 'Primitive Industrial Cockpit' })], [0, 2], 'none with it, +2 for a primitive one');
  eq([T.movementHeat(m.system, 'ran'), T.movementHeat(m.system, 'jumped', 2), T.movementHeat(mech().system, 'ran')], [0, 3, 2], 'no heat from moving');
  m.system.systemHits.sensors = 1; ok(/sensors are out/.test(T.weaponBlock(m, m.system.weapons[0])), 'one sensor hit blinds it');
  m = digger({}, { rt: [eqp('Industrial Triple Strength Myomer')] });
  eq([P.physicalDamage(m, 'punchR'), psrDamageMods(m.system).at(-1).value, P.physicalMods(m, mech(), { type: 'kick', piloting: 5, auto: [], terrain: {} }).mods.at(-1).value], [10, 1, 2], 'industrial myomer: double damage, +1 to Piloting rolls, +2 to hit');
  const squad = new MockDocument({ type: 'battle_armor', name: 'Squad', system: Object.assign(templateData('Actor', 'battle_armor'), { troopers: [{ alive: true, armor: L(5) }] }) });
  ok(antiMechMods(squad, 'leg', m).some(x => x.label === 'IndustrialMech' && x.value === -1), 'easier for infantry');
  // A fall of 1 level: 10 damage, then a critical check in the End Phase at +2 and +1.
  inCombat(3); m = digger();
  dice.length = 0; dice.push(3, CT, CT, 9);
  await resolveFall(m, { levels: 1 });
  eq(m.flags['mech-foundry'].shaken, { key: 'C:1', levels: 1 }, 'a fall is remembered');
  inCombat(5); game.combat.combatants = [{ actor: m }];
  dice.length = 0; dice.push(CT, 5, 1, 1, 7); // (the last for its combustion engine)
  await industrialEndPhase(game.combat);
  eq([m.system.systemHits.engine, dice.length], [1, 0], 'and a 5 is a critical in the End Phase');
  const was = messages.length; await industrialEndPhase(game.combat);
  eq(messages.length, was, 'once');
  eq([G.canSubmerge(m), G.canSubmerge(digger({ engineType: 'Fusion' }, { lt: [eqp('Environmental Sealing (Mech)')] })), G.canSubmerge(mech())], [false, true, true], 'only a sealed one with a fusion engine can dive');
  outOfCombat();
}

console.log('From a unit file');
{
  const text = ['chassis:Test', 'model:T-1', 'Config:Biped', 'techbase:Inner Sphere', 'mass:50', 'engine:200 Fusion Engine(IS)', 'structure:IS Reinforced', 'walk mp:4', 'jump mp:0', 'armor:Standard(Inner Sphere)',
    '', 'Left Torso:', 'Machine Gun', 'Machine Gun', 'ISMGA', 'IS Ammo MG - Full', '', 'Right Torso:', 'ISERPPC', 'ISERPPC', 'ISERPPC', 'PPC Capacitor', '', 'Left Arm:', 'Shoulder', 'ISSmallShield', 'ISSmallShield', 'ISSmallShield', 'Spikes', ''].join('\n');
  const u = parseMtf(text), a = { type: 'mech', system: { ...u.system, shields: {} } }, w = u.system.weapons, arr = w.find(G.isArray), ppc = w.find(x => /PPC/.test(x.name));
  eq([u.system.structureType, G.arrayGuns(a, arr).length, w.filter(x => x.ammo > 0).length, arr.ammo], ['Reinforced', 2, 2, 0], 'structure, and an array whose machine guns hold the ammunition');
  eq([!!G.capacitor(a, ppc), G.shieldsOf(a)[0]?.size, u.warnings.some(x => /no automated effect/.test(x))], [true, 'small', false], 'capacitor, shield and spikes are all known');
}
done('mech equipment');
