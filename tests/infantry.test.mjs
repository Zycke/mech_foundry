/**
 * Infantry details: platoons with their own weapons and armor, field guns, flame weapons,
 * squad support weapons, weapon packs, pop-up mines, vibro-claws and tokens carried along.
 * Run: node tests/infantry.test.mjs
 */
import { MockDocument, checks, dice, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {}, callAll() {} };
const I = await import('../module/helpers/tw-infantry.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const W = await import('../module/helpers/tw-weapons.mjs');
const B = await import('../module/helpers/tw-battlesuit.mjs');
const Carry = await import('../module/helpers/tw-carry.mjs');
const phase = await import('../module/helpers/tw-phase.mjs');
const { antiMechCapability } = await import('../module/helpers/tw-antimech.mjs');
const { parseUnitFile } = await import('../module/helpers/megamek-import.mjs');

const L = (v, max = v) => ({ value: v, max });
const unit = (type, sys = {}, o = {}) => new MockDocument({ type, name: o.name ?? type, statuses: new Set(), system: Object.assign(templateData('Actor', type), sys), ...o });
const mech = () => unit('mech', { tonnage: 50, heat: L(0), critSlots: T.standardMechSlots(),
  armor: { head: L(9), ct: L(30), ctRear: L(10), lt: L(20), ltRear: L(8), rt: L(20), rtRear: L(8), la: L(20), ra: L(20), ll: L(20), rl: L(20) },
  structure: { head: L(3), ct: L(23), lt: L(16), rt: L(16), la: L(12), ra: L(12), ll: L(16), rl: L(16) } });
const platoon = (sys = {}) => unit('infantry', sys);
const suits = (sys = {}) => unit('battle_armor', { armorValue: 5, troopers: [], ...sys });
canvas.scene = { id: 's', grid: { units: 'm', distance: 1, size: 1 }, dimensions: { sceneRect: { x: 0, y: 0, width: 9999, height: 9999 } }, regions: [], tokens: [] };
canvas.dimensions = { size: 1, distance: 1 };
canvas.grid = { size: 1, distance: 1, measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) }) };
const inCombat = (phaseName = 'Weapon Attack', combatants = []) => { game.combat = { started: true, id: 'c1', round: 3, phaseName, combatants, getFlag: () => null }; };

let card = null;
foundry.applications.handlebars.renderTemplate = async (path, data) => { card = data; return ''; };
function parseForm(html) {
  const f = {};
  for (const [, a] of html.matchAll(/<input([^>]*)>/g)) {
    const at = (k) => (new RegExp(`${k}="([^"]*)"`).exec(a) || [])[1];
    f[at('name')] = { value: at('value') ?? '', checked: /\bchecked\b/.test(a) };
  }
  for (const [, name, body] of html.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) f[name] = { value: (/value="([^"]*)"[^>]*selected/.exec(body) ?? /value="([^"]*)"/.exec(body))?.[1] ?? '' };
  return f;
}
const token = (actor, x) => { const t = { center: { x, y: 0 }, name: actor.name, document: { x, y: 0, rotation: 0, elevation: 0, disposition: 1 }, actor }; actor.getActiveTokens = () => [t]; return t; };
async function fire(attacker, target, ids, { form = {}, distance = 60, rolls = [] } = {}) {
  const at = token(attacker, 0), tt = token(target, distance);
  canvas.tokens.placeables = [at, tt];
  game.user.targets = new Set([tt]);
  foundry.applications.api.DialogV2.wait = async (o) => {
    const fields = parseForm(o.content);
    for (const [k, v] of Object.entries(form)) { if (!fields[k]) throw new Error(`no field ${k}`); Object.assign(fields[k], v); }
    return o.buttons[0].callback({}, { form: { elements: fields } });
  };
  card = null; dice.length = 0; warnings.length = 0;
  dice.push(...rolls);
  await T.fireWeapons(attacker, ids);
  return card?.lines?.map(l => l.ctx) ?? [];
}

console.log('A platoon with its own weapons');
{
  const arms = { primary: 'InfantryAssaultRifle', secondary: 'Gauss Rifle, Light (King David)', perSquad: 2, squadSize: 7 };
  const p = I.platoonProfile({ arms });
  eq([Math.round(p.per * 1000) / 1000, p.rows.slice(0, 6), p.burst], [0.566, [-1, 0, 0, 0, 2, 2], false], 'damage per trooper and the support weapon’s range');
  eq(I.platoonProfile({ arms: { ...arms, perSquad: 1 } }).rows, [-1, 0, 2, 4], 'one a squad: the rifle’s range, encumbered in the same hex');
  eq(I.platoonProfile({ arms: { primary: '' } }), null, 'no primary weapon: the generic tables');
  eq(I.platoonProfile({ arms: { primary: 'Home-made Gun', squadSize: 7, damage: 0.3, range: 2 } }).per, 0.3, 'an unlisted weapon takes the figures entered');
  eq(I.ciDamage(p, 20), 11, '20 troopers hitting do 11');
  inCombat();
  const a = platoon({ arms, troopers: { value: 21, max: 21, wound: 0 } }), m = mech();
  const [shot] = await fire(a, m, ['platoon'], { rolls: [9, 7, ...Array(12).fill(7)] });
  eq(shot?.hitResult?.total, I.ciDamage(p, T.clusterHits(21, 7)), 'and it fires with them');
}

console.log('Armor kits');
{
  const p = platoon({ kit: { name: 'Clan kit', divisor: 2, encumbering: true } });
  const r = await I.resolvePlatoonHit(p, { infantryDamage: 7 }, []);
  eq([r.killed, p.system.troopers.value], [4, 24], '7 damage at a divisor of 2 is 4');
  ok(/encumbering/.test(antiMechCapability(p)), 'no anti-’Mech attacks in encumbering armor');
}

console.log('Field guns');
{
  inCombat();
  const gun = (id, crew) => ({ id, name: 'Autocannon/5', location: 'Field gun', crew, damage: 5, heat: 1, rangeMin: 3, rangeS: 6, rangeM: 12, rangeL: 18, ammoType: 'AC/5', ammo: 20 });
  const a = platoon({ weapons: [gun('g1', 8), gun('g2', 8)], troopers: { value: 15, max: 28, wound: 0 } }), m = mech();
  eq([...I.crewedGuns(a)], ['g1'], '15 troopers crew one of two AC/5s');
  ok(/crew of 8/.test(T.weaponBlock(a, T.unitWeapons(a).find(w => w.id === 'g2'))), 'the other can’t fire');
  const [shot] = await fire(a, m, ['g1'], { distance: 150, rolls: [11, 7] });
  eq([shot?.hitResult?.total, a.system.weapons[0].ammo], [5, 19], 'it fires like any autocannon and spends a round');
  ok(/field guns this turn/.test(T.weaponBlock(a, T.unitWeapons(a)[0])), 'then the platoon’s own weapons stay silent');
  inCombat(); game.combat.round = 4;
  a.flags['mech-foundry'].moved = { key: 'c1:4', hexes: 1, meters: 30, mode: 'walked' };
  ok(/moved this turn/.test(T.weaponBlock(a, T.unitWeapons(a).find(w => w.id === 'g1')) || ''), 'and not after moving', T.weaponBlock(a, T.unitWeapons(a).find(w => w.id === 'g1')));
}

console.log('Flame weapons');
{
  inCombat();
  const a = platoon({ weaponType: 'flamer' }), m = mech();
  const [shot] = await fire(a, m, ['platoon'], { distance: 30, form: { m_platoon: { value: 'heat' } }, rolls: [10, 7] });
  const n = I.ciDamage('flamer', T.clusterHits(28, 7));
  eq([shot?.hitResult?.heat, W.externalHeat(m, 'c1:3')], [n, Math.min(15, n)], 'a flamer platoon heats a ’Mech instead');
  const b = platoon({ weaponType: 'rifleBallistic' });
  eq(W.fireModes(T.unitWeapons(b)[0], m), [], 'a rifle platoon has no such choice');
}

console.log('Battle armor weapons');
{
  inCombat();
  const w = (o) => ({ id: 'w1', name: 'Medium Laser', location: 'arm', damage: 5, clusterSize: 0, rangeMin: 0, rangeS: 3, rangeM: 6, rangeL: 9, ...o });
  const a = suits({ weapons: [w({ support: true })] }), m = mech();
  const [one] = await fire(a, m, ['w1'], { rolls: [12, 7] });
  eq(one?.hitResult?.total, 5, 'one squad support laser, not four');
  a.system.troopers = [{ damage: 6 }];
  ok(/trooper 1/.test(T.weaponBlock(a, a.system.weapons[0]) || ''), 'lost with trooper 1');
  const c = suits({ weightClass: 'medium', movement: { ground: 3, jump: 3, vtol: 0, umu: 0 }, weapons: [w({ dwp: true })] });
  eq([I.infantryMP(c).ground, I.infantryMP(c).jump], [1, 0], 'a weapon pack slows a medium suit to 1 MP, no jumping');
  await B.jettison(c);
  eq([I.infantryMP(c).ground, I.infantryMP(c).jump], [3, 3], 'jettisoned, it is quick again');
  ok(/jettisoned|destroyed/.test(T.weaponBlock(c, c.system.weapons[0])), 'but the pack is gone');
  const d = suits({ weapons: [w({ name: 'Pop-up Mine', damage: 0 })] }), n = mech();
  const [mines] = await fire(d, n, ['w1'], { distance: 0, rolls: [12, 7, ...Array(20).fill(3)] });
  eq([mines?.hitResult?.baFire?.hits * 4, 30 - n.system.armor.ct.value], [mines?.hitResult?.total, mines?.hitResult?.total], 'pop-up mines: 4 each to the center torso', n.system.armor.ct.value);
}

console.log('Vibro-claws');
{
  inCombat('Physical Attack');
  const a = suits({ manipulators: { left: 'vibroClaw', right: 'vibroClaw' } }), p = platoon();
  token(a, 0); const t = token(p, 0);
  dice.length = 0; dice.push(10, 7);
  await B.vibroAttack(a, t);
  eq(28 - p.system.troopers.value, T.clusterHits(4, 7) * 2, 'two claws a trooper', JSON.stringify(warnings));
  ok(/already/.test(B.vibroBlock(a, p, 0)), 'once a turn');
  ok(/infantry/.test(B.vibroBlock(suits({ manipulators: { left: 'vibroClaw', right: 'none' } }), mech(), 0)), 'only against infantry');
}

console.log('On another unit');
{
  const m = mech(), a = suits(), mt = token(m, 100), doc = (actor, x) => new MockDocument({ documentName: 'Token', uuid: `Tok.${x}`, id: `tk${x}`, actor, x, y: 0, parent: canvas.scene });
  const carrier = doc(m, 100), rider = doc(a, 104), other = doc(platoon(), 300);
  canvas.scene.tokens = [carrier, rider, other];
  a.system.attached = { uuid: m.uuid, mode: 'ride', key: '' };
  Carry.registerCarriedTokens();
  carrier.x = 160; carrier.y = 20;
  for (const f of hooks.moveToken) await f(carrier, { origin: { x: 100, y: 0 } }, {}, { id: 'gm' });
  eq([rider.x, rider.y, other.x], [164, 20, 300], 'the rider’s token keeps its place on the carrier');
  inCombat('Movement', [{ actor: a }]);
  ok(/moves with it/.test(phase.moveBlockReason({ actor: a }, { isGM: false })), 'and can’t walk off by itself');
  a.system.attached = { uuid: '', mode: '', key: '' };
  a.flags['mech-foundry'] = { dismounted: { key: 'c1:3' } };
  ok(/came off/.test(phase.moveBlockReason({ actor: a }, { isGM: false }) || '') && /came off/.test(T.weaponBlock(a, { name: 'x' }) || ''), 'nor move or fire the turn it gets off');
  mt.document = Object.assign(carrier, {});
  canvas.scene.regions = [{ polygonTree: { testPoint: () => true }, behaviors: [{ type: 'mech-foundry.terrain', system: { terrain: 'magma' } }] }];
  ok(/magma/.test(Carry.strandedIn(m, a)), 'a carrier destroyed in magma takes its riders with it');
}

console.log('Import');
{
  const blk = (tags) => Object.entries(tags).map(([k, v]) => `<${k}>\n${v}\n</${k}>\n`).join('\n');
  const u = parseUnitFile(blk({ UnitType: 'Infantry', Name: 'Field Gun Platoon', Model: '(AC5)', year: 3025, type: 'IS Level 1', motion_type: 'Motorized', squad_size: 7, squadn: 4,
    Primary: 'InfantryAssaultRifle', 'Troopers Equipment': 'Clan Armor Kit (All)', 'Field Guns Equipment': 'Autocannon/5\nIS Ammo AC/5' }), 'x.blk').system;
  eq([u.weapons.map(w => [w.name, w.crew, w.ammo]), u.arms.primary, u.kit.divisor > 0], [[['AC/5', 8, 20]], 'Auto-Rifle (Modern, Generic)', true], 'field guns, weapons and armor come in');
}
done('infantry');
