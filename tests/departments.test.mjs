/** Departments of ships and installations, their veterancy and that of the whole crew. Run: node tests/departments.test.mjs */
import { MockDocument, checks, dice, docs, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
game.settings = { get: () => true, set: async () => {} }; game.time = { worldTime: 0, serverTime: 0 }; game.users.activeGM.isSelf = true;
class Doc extends MockDocument { testUserPermission() { return true; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
const [{ MechFoundryInstallationSheet: Base }, { MechFoundryNavalShipSheet: Ship }, M, P, D, W, V] = await Promise.all(['sheets/installation-sheet', 'sheets/naval-ship-sheet', 'helpers/mtoe', 'helpers/spirit', 'apps/debrief', 'helpers/tw-workshop', 'helpers/veterans'].map(n => import(`../module/${n}.mjs`)));
const make = (id, type, system = {}, flags = {}) => new Doc({ id, type, name: id, statuses: new Set(), flags, system: { ...templateData('Actor', type), ...system } });
const sheet = (S, actor) => { const s = new S({ document: actor }); s.render = () => {}; if (s.isEditable === undefined) Object.defineProperty(s, 'isEditable', { value: true }); return s; };
const ev = (dataset, value = '') => ({ preventDefault() {}, currentTarget: { dataset, value } }), dept = (id, type, n, xp, officers = 0) => ({ id, type, requiredPrimary: 0, requiredOfficers: 0, assignedPrimary: n, assignedOfficers: officers, xp });
const DV = foundry.applications.api.DialogV2;

console.log('The whole crew');
{
  docs.clear(); const s = make('S', 'naval_ship', { departments: [dept('g', 'gunnery', 10, 300), dept('e', 'engineering', 25, 100, 5), dept('m', 'medical', 0, 900)] }), r = M.crewRating(s);
  eq([r.xp, r.label, r.people], [150, 'Regular', 40], 'by the people in each; an empty department doesn\'t count'); ok(/Gunnery Elite \(10\), Engineering Regular \(30\)$/.test(r.title), 'and says how', r.title);
  eq([M.crewRating(make('B', 'installation')), M.crewRating(make('C', 'small_craft')), M.crewRating(null)], [null, null, null], 'nobody at work: not rated');
}

console.log('An installation has departments');
{
  docs.clear(); warnings.length = 0; const b = make('B', 'installation', { personnel: { gunners: 6, enlisted: 0, officers: 3, bayTechs: 14, installationCrew: 40 } }, { 'mech-foundry': { workshop: { rank: 2, techXP: 40 } } }), s = sheet(Base, b), rows = () => b.system.departments.map(d => [d.type, d.assignedPrimary, d.assignedOfficers, d.xp]);
  ok(Array.isArray(b.system.departments), 'also in the template'); let c = s._departments(); eq([c.rows.length, c.setUp, c.types.map(t => t.key).includes('operations'), c.types.map(t => t.key).includes('boatswain')], [0, true, true, false], 'its own kinds');
  await s._onSetUpDepts(ev({})); eq(rows(), [['operations', 40, 3, 0], ['gunnery', 6, 0, 0], ['bayMaintenance', 14, 0, 240]], 'set up from the crew; the technicians are as good as they were');
  eq(W.teamsAt(b).map(t => t.rank), [2, 2], 'also in the workshop'); await s._onSetUpDepts(ev({})); eq(rows().length, 3, 'once only');
  const d = b.system.departments[1]; await s._onDeptAssignChange(ev({ deptId: d.id, field: 'assignedPrimary' }, '9')); eq([b.system.departments[1].assignedPrimary, warnings.length], [6, 1], 'no more than are there');
  await s._onDeptReqChange(ev({ deptId: d.id, field: 'xp' }, '210')); await s._onAddDept(ev({}, 'medical')); await s._onAddDept(ev({}, '')); c = s._departments(); eq(c.rows.map(r => [r.types.find(t => t.selected).label, r.vet.label, r.next]), [['Base Operations', 'Green', '100 XP to Regular'], ['Gunnery', 'Veteran', '90 XP to Elite'], ['Bay Maintenance', 'Veteran', '60 XP to Elite'], ['Medical', 'Green', '100 XP to Regular']], 'a grade each, and how far to the next');
  const wait = DV.wait; DV.wait = async (o) => o.buttons[0].callback({}, { form: { elements: { xp: { value: '30' }, to: [0, 1].map(i => ({ checked: true, value: b.system.departments[i].id })) } } }); await s._onAwardDepts(ev({})); DV.wait = wait;
  eq(rows().map(r => r[3]), [30, 240, 240, 0], 'the same XP for several');
  const v = sheet(Ship, make('S', 'naval_ship', { departments: [dept('g', 'gunnery', 2, 0)] })); eq([v._departments().types.map(t => t.key).includes('operations'), v._departments().types.map(t => t.key).includes('boatswain')], [false, true], 'a ship\'s kinds');
}

console.log('On the MTOE, and after a battle');
{
  docs.clear(); const s = make('S', 'naval_ship', { departments: [dept('g', 'gunnery', 10, 190), dept('b', 'boatswain', 10, 0), dept('m', 'medical', 10, 100)] }), other = make('T', 'naval_ship', { departments: [dept('g', 'gunnery', 5, 50), dept('e', 'engineering', 5, 50)] }), mech = make('A', 'mech');
  const box = { id: 'n', type: 'naval', name: 'Ship', xp: 5, units: [{ actorId: 'S' }], personnel: [] }, lance = { id: 'l', type: 'mech', name: 'Lance', xp: 10, parentId: 'h', units: [{ actorId: 'A' }], personnel: [] }, all = [{ id: 'h', type: 'command', units: [], personnel: [] }, { ...box, parentId: 'h' }, lance];
  eq([M.unitXP(all, all[1]), M.unitXP(all, all[0]), M.unitXP(all, lance)], [96, 53, 10], 'a ship\'s unit has its crew\'s XP, and a headquarters the average of both');
  const co = make('Co', 'company', { locations: [{ actorId: 'S' }, { actorId: 'T' }], mtoe: all }, { 'mech-foundry': { spirit: { on: false } } }), xp = (a) => a.system.departments.map(d => d.xp);
  await D.applyDebrief(co, { held: true, losses: 0, xp: 15, support: true, boxes: ['n', 'l'] }); eq([xp(s), xp(other), co.system.mtoe.map(b => b.xp)], [[205, 15, 110], [50, 70], [undefined, 5, 25]], 'who fought gets the XP, doctors and engineers theirs; a ship that wasn\'t there only the latter');
  await D.applyDebrief(co, { held: true, losses: 0, xp: 15, support: false, boxes: ['n'] }); eq([xp(s), xp(other)], [[220, 30, 125], [50, 70]], 'without the support rule everybody aboard gets the same');
  const small = make('K', 'small_craft'); eq(M.unitXP([], { ...box, units: [{ actorId: 'S' }, { actorId: small.id }] }), 5, 'with a small craft beside it, what was entered'); eq(V.levelOf([], { ...box }), 1, 'veterancy follows');
}
dice.length = 0; done('departments');
