/** Clubs, and which physical attacks are offered. Run: node tests/club.test.mjs */
import { MockDocument, checks, warnings, messages } from './support/foundry-mock.mjs';
const { eq, ok, done } = checks();
let dialog = null, answer = null;
foundry.applications.api.DialogV2.wait = async (o) => { dialog = o; return typeof answer === 'function' ? answer(o) : answer; };
const C = await import('../module/helpers/tw-club.mjs'), P = await import('../module/helpers/tw-physical.mjs'), T = await import('../module/helpers/tw-combat.mjs');
canvas.grid = { size: 10, distance: 1 };
const scene = canvas.scene = { grid: { units: 'm', size: 10, distance: 1 }, tokens: [], regions: [] };
const region = (terrain) => ({ name: terrain, polygonTree: { testPoint: () => true }, behaviors: [{ type: 'mech-foundry.terrain', uuid: `R.${terrain}`, system: { terrain } }] });
const slot = (name) => ({ type: 'actuator', name, hit: false });
const arm = () => [slot('Shoulder'), slot('Upper Arm Actuator'), slot('Lower Arm Actuator'), slot('Hand Actuator')];
const mech = (more = {}) => {
  const a = new MockDocument({ type: 'mech', name: 'Mech', system: { tonnage: 50, movement: { walk: 5 }, heat: { value: 0 }, systemHits: {}, conditions: {}, pilot: { gunnery: 4, piloting: 5 }, critSlots: { la: arm(), ra: arm() },
    structure: Object.fromEntries(['la', 'ra', 'll', 'rl', 'ct', 'lt', 'rt', 'head'].map(k => [k, { value: 8, max: 8 }])), armor: {}, weapons: [{ id: 'ml', name: 'Medium Laser', location: 'CT', damage: 5, heat: 3 }], ...more } });
  a.getActiveTokens = () => [{ document: { x: 0, y: 0, width: 1, height: 1, parent: scene } }];
  return a;
};
const phase = (phaseName) => { game.combat = { id: 'c', started: true, round: 1, phaseName, combatants: [], getFlag: () => null }; };
const offered = async (a) => { answer = null; dialog = null; await P.physicalAttack(a); return [...dialog.content.match(/name="type">(.*?)<\/select>/s)[1].matchAll(/value="([^"]+)"[^>]*>/g)].map(m => m[1]); };

phase('Physical Attack');
const player = { id: 'p', isGM: false, active: true, targets: new Set() }, gm = game.user;
gm.targets = new Set(); game.user = player;
eq(await offered(mech()), ['punchL', 'punchR', 'kick', 'push', 'charge', 'dfa'], 'without a club or a physical weapon, neither is offered');
const axe = mech(); axe.system.critSlots.ra.push({ type: 'equipment', name: 'Hatchet', hit: false });
eq((await offered(axe)).filter(v => /weapon|club/.test(v)), ['weapon:hatchet:ra'], 'the hatchet it carries is');
ok(/holds no club/.test(P.physicalBlock(mech(), 'club')), 'and the rule says why');
game.user = gm;
ok((await offered(mech())).includes('weapon'), 'the GM can still allow a weapon that isn’t on the sheet');

game.user = player; phase('Weapon Attack');
warnings.length = 0; await C.findClub(mech());
ok(/only the GM/.test(warnings[0]), 'a map without terrain: only the GM hands one out');
scene.regions = [region('rough')]; warnings.length = 0; await C.findClub(mech());
ok(/nothing to use as a club/.test(warnings[0]), 'open ground has none');
scene.regions = [region('heavyWoods')];
answer = (o) => o.buttons[0].callback({}, { form: { elements: {} } });
const a = mech(); messages.length = 0; await C.findClub(a);
eq([C.clubHeld(a), messages.length], ['tree', 1], 'in woods it takes a tree');
ok(/picking up a club/.test(T.weaponBlock(a, a.system.weapons[0])), 'which takes its Weapon Attack Phase');
phase('Physical Attack');
ok((await offered(a)).includes('club') && !P.physicalBlock(a, 'club'), 'now it can club');
const fired = mech(); fired.flags = { 'mech-foundry': { fired: { key: 'c:1', list: [{ id: 'ml', heat: 3 }] } } };
game.combat.round = 1;
const { currentTurnKey } = await import('../module/helpers/tw-turn.mjs'); fired.flags['mech-foundry'].fired.key = currentTurnKey();
ok(/has fired this turn/.test(C.findClubBlock(fired)), 'not after firing');
const oneArm = mech(); oneArm.system.critSlots.la[3].hit = true;
ok(/two working/.test(C.findClubBlock(oneArm)), 'nor without two hands');
done('club');
