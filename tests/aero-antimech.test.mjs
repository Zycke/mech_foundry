/** Aerospace turn state, Control Rolls and heat; swarming battle armor. Run: node tests/aero-antimech.test.mjs */
import { MockDocument, checks, dice, templateData, warnings } from './support/foundry-mock.mjs';

const A = await import('../module/helpers/tw-aero.mjs');
const F = await import('../module/helpers/tw-aero-flight.mjs');
const S = await import('../module/helpers/tw-antimech.mjs');
const T = await import('../module/helpers/tw-combat.mjs');
const { ok, eq, done } = checks();

const cards = [];
foundry.applications.handlebars.renderTemplate = async (path, ctx) => { cards.push(ctx); return ''; };
const L = (v, max = v) => ({ value: v, max });
const unit = (type, name, patch = {}) => new MockDocument({ type, name, system: Object.assign(templateData('Actor', type), patch) });
const fighter = (patch = {}) => unit('aerospace_fighter', 'Stuka', { thrust: { safe: 5, max: 0 }, structuralIntegrity: L(10), heatSinks: { count: 0, type: 'single' }, ...patch });
const cardText = () => JSON.stringify(cards.at(-1));

console.log('Thrust');
const f = fighter({ flight: { velocity: 3, altitude: 5, thrustSpent: 12, inAtmosphere: false } });
eq(A.aeroTurnState(f).thrust, 12, 'outside combat: the thrust on the sheet');
game.combat = { id: 'c', started: true, round: 3, combatants: [] };
eq(A.aeroTurnState(f).thrust, 0, "in combat: an earlier turn's thrust doesn't count");
eq(F.controlRollMods(f).filter(m => /Safe Thrust/.test(m.label)), [], '… and adds nothing to Control Rolls');
await A.setAeroTurn(f, { thrust: 7 });
eq([A.aeroTurnState(f).thrust, F.controlRollMods(f).filter(m => /Safe Thrust/.test(m.label)).length], [7, 1], 'thrust declared this turn does');

console.log('Fire control');
const fcs = fighter();
fcs.system.crits.fcs = 2;
eq(A.aeroFireBlock(fcs), null, 'two FCS hits: it can still fire');
fcs.system.crits.fcs = 3;
ok(/fire control/i.test(A.aeroFireBlock(fcs) ?? ''), 'three: it cannot');

console.log('Landing with an unconscious pilot');
const out = fighter({ flight: { velocity: 2, altitude: 1, thrustSpent: 0, inAtmosphere: true } });
Object.assign(out.system.crew, { unconscious: true, hits: 3 });
out.system.armor.nose = L(5);
await F.aeroLanding(out, { vertical: false, terrain: 'clear' });
ok(!/undefined|NaN/.test(cardText()) && /margin 10/.test(cardText()), 'fails by 10 (no "margin undefined")', cardText().slice(0, 300));
ok(out.system.armor.nose.value === 0 || out.system.structuralIntegrity.value < 10, 'and does the damage for that margin');

console.log('Heat ammunition explosion');
const hot = (weapons) => fighter({ heat: { value: 28 }, weapons });
const srm = { id: 's', name: 'SRM 6', damage: 2, clusterSize: 6, ammoType: 'SRM 6', ammo: 0, infernoAmmo: 5 };
let h = hot([srm]);
dice.push(12, 12, 2, 12, 12, 12, 12); // random movement and shutdown avoided, ammunition explodes
await F.resolveAeroHeat(h, { weapons: 0, engine: 0, external: 0, sinks: 0 });
eq([h.system.structuralIntegrity.value, h.system.weapons[0].infernoAmmo], [4, 0], 'special munitions explode: 5 × 12 / 10 = 6 to SI');
dice.length = 0;
h = hot([{ ...srm, ammo: 15, infernoAmmo: 5 }]);
dice.push(12, 12, 2, 12, 12, 12, 12);
await F.resolveAeroHeat(h, { weapons: 0, engine: 0, external: 0, sinks: 0 });
eq([h.system.weapons[0].ammo, h.system.weapons[0].infernoAmmo], [0, 5], 'one kind of ammunition at a time, the largest load first');
dice.length = 0;

console.log('Swarm damage');
const mech = (patch = {}) => {
  const m = unit('mech', 'Atlas', { tonnage: 100, critSlots: T.standardMechSlots() });
  for (const k of ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl']) { m.system.armor[k] = L(20); m.system.structure[k] = L(20); }
  for (const k of ['ctRear', 'ltRear', 'rtRear']) m.system.armor[k] = L(10);
  Object.assign(m.system.conditions, patch);
  return m;
};
const swarmers = (carrier, patch = {}) => unit('battle_armor', 'Elementals', {
  squadSize: 4, armorValue: 10, weapons: [], attached: { uuid: carrier.uuid, mode: 'swarm', key: 'c:1' }, ...patch
});
const m1 = mech();
const ba = swarmers(m1, { manipulators: { left: 'vibroClaw', right: 'vibroClaw' } });
eq(S.baSwarmDamage(ba).damage, 2, 'two vibro-claws add 2 even without an arm-mounted weapon');
eq(S.baSwarmDamage(swarmers(m1, { manipulators: { left: 'vibroClaw', right: 'none' }, weapons: [{ id: 'm', name: 'Machine Gun', location: 'arm', damage: 2 }] })).damage, 9, '4 troopers × 2, plus 1 for one vibro-claw');
const m2 = mech();
dice.push(7, 7, 8, 1, 1, 1, 1, 1, 1);
const r = await S.swarmAttack(swarmers(m2));
ok(r?.groups?.length === 1 && r.groups[0] === 0, "no damage: a 'Mech still takes the critical roll");
ok(dice.length < 9, '… which is rolled');
ok(Object.values(m2.system.armor).reduce((t, a) => t + a.value, 0) === 190, '… and its armor is untouched');
dice.length = 0;

console.log('Pulling swarmers off');
const prone = mech({ prone: true });
swarmers(prone);
warnings.length = 0;
eq(await S.removeSwarmers(prone, { arms: ['la'] }), null, "a prone 'Mech can't");
ok(warnings.some(w => /prone/.test(w)) && !dice.length, '… and is told why', warnings.join(' | '));

done('aerospace and swarm');
