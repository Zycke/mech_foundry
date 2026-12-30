/** Paper dolls and the command bar's gauges. Run: node tests/unit-doll.test.mjs */
import { MockDocument, checks, templateData } from './support/foundry-mock.mjs';
const { eq, ok, done } = checks();
foundry.applications.api = { DialogV2: {}, ApplicationV2: class {}, HandlebarsApplicationMixin: (C) => C };
const D = await import('../module/helpers/unit-doll.mjs'), H = await import('../module/apps/combat-hud.mjs');
const { currentTurnKey } = await import('../module/helpers/tw-turn.mjs');
const p = (value, max) => ({ value, max });

console.log('How worn');
eq([p(20, 20), p(19, 20), p(6, 20), p(0, 20)].map(a => D.levelOf(a, p(10, 10))), ['sound', 'worn', 'thin', 'breached'], 'by armor');
eq([D.levelOf(p(20, 20), p(9, 10)), D.levelOf(p(20, 20), p(0, 10)), D.levelOf(p(0, 0), p(10, 10))], ['breached', 'gone', 'sound'], 'structure counts for more, and no armor at all is no damage');

console.log('The dolls');
const unit = (type, sys = {}) => new MockDocument({ type, name: type, system: { ...templateData('Actor', type), ...sys } });
const locs = ['head', 'ct', 'lt', 'rt', 'la', 'ra', 'll', 'rl'];
const mech = unit('mech', { armor: Object.fromEntries([...locs, 'ctRear', 'ltRear', 'rtRear'].map(k => [k, p(10, 10)])), structure: Object.fromEntries(locs.map(k => [k, p(8, 8)])), movement: { walk: 4, jump: 0 } });
mech.system.structure.lt.value = 0; mech.system.armor.rtRear.value = 0; mech.system.armor.ll.value = 2;
const doll = D.unitDoll(mech), level = (k) => [...doll.parts, ...doll.rear].find(x => x.key === k).level;
eq([level('lt'), level('la'), level('ltRear'), level('rtRear'), level('rt')], ['gone', 'gone', 'gone', 'breached', 'sound'], 'a lost side torso takes the arm; the back is its own');
eq(D.worstOf(doll), ['Left torso gone', 'Left arm gone', 'Right torso (rear) breached'], 'the worst first');
ok(!/\d+\/\d+/.test(D.dollSVG(doll).replace(/points="[^"]*"/g, '')) && /armor 2\/10, structure 8\/8/.test(D.dollSVG(doll, { numbers: true })), 'numbers only for those who may see them');
eq(['ground_vehicle', 'aerospace_fighter', 'small_craft', 'protomech', 'naval_ship', 'battle_armor', 'infantry'].map(t => { const d = D.unitDoll(unit(t, t === 'battle_armor' ? { squadSize: 4 } : t === 'infantry' ? { troopers: p(21, 28) } : {})); return d.troopers ? d.troopers.length : d.parts.length > 0; }), [true, true, true, true, true, 4, 28], 'every unit type has one');
eq([D.unitDoll(unit('ground_vehicle', { hasTurret: true })).parts.some(x => x.key === 'turret'), D.unitDoll(unit('ground_vehicle', { movementType: 'vtol' })).parts.some(x => x.key === 'rotor'), D.unitDoll({ type: 'character' })], [true, true, null], 'turrets and rotors where there are any; people have none');

const part = (k) => [...doll.parts, ...doll.rear].find(x => x.key === k);
eq([part('ll').band.level, part('ll').inside, part('rtRear').band.level, part('rtRear').inside, part('la').inside], ['thin', 'sound', 'none', 'sound', 'gone'], 'armor and structure are told apart');
mech.system.structure.ct.value = 5; eq(D.unitDoll(mech).parts.find(x => x.key === 'ct').inside, 'damaged', 'structure: damaged'); mech.system.structure.ct.value = 4; eq(D.unitDoll(mech).rear.find(x => x.key === 'ctRear').inside, 'critical', 'then critical, seen from behind as well'); mech.system.structure.ct.value = 8;
const width = (svg, label) => Number(svg.split('<g><clipPath').find(g => g.includes(`<title>${label}:`))?.match(/mf-a-\w+"[^>]*stroke-width="([\d.]+)"/)?.[1] ?? 0);
mech.system.armor.ll.value = 7; mech.system.armor.rl.value = 9; const d2 = D.unitDoll(mech), own = D.dollSVG(d2, { numbers: true }), other = D.dollSVG(d2);
ok(width(own, 'Right leg') > width(own, 'Left leg') && width(own, 'Left leg') > 0, 'to scale for its owner');
eq(width(other, 'Right leg'), width(other, 'Left leg'), 'others can’t read 7 from 9 off the width');
const clips = (own + D.dollSVG(d2, { rear: true })).match(/clipPath id="([^"]+)"/g); eq(new Set(clips).size, clips.length, 'every location is clipped to its own outline');

console.log('The gauges');
game.combat = { id: 'c', started: true, round: 1, phaseName: 'Movement', combatants: [], getFlag: () => null };
mech.flags = { 'mech-foundry': { moved: { key: currentTurnKey(), meters: 150, turns: 0, backward: 0, terrain: 0, log: [] } } };
const m = H.moveGauge(mech);
eq([m.mp, m.max, m.green, m.amber, m.red, m.over], [5, 6, '66.7%', '16.7%', '0%', false], 'five of six MP: green as far as walking goes, amber beyond');
mech.flags['mech-foundry'].moved.meters = 240;
eq([H.moveGauge(mech).over, H.moveGauge(mech).red], [true, '25%'], 'red past the last');
mech.system.heat.value = 15; mech.system.heatSinks = { count: 10, type: 'double' };
const h = H.heatGauge(mech, 8);
eq([h.at, h.add, h.sinks, h.level], ['50%', '26.7%', 20, 'orange'], 'heat, and what the chosen weapons add');
eq(H.heatGauge(unit('ground_vehicle')), null, 'vehicles have none');
done('unit doll');
