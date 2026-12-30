/** Putting MTOE units on the map. Run: node tests/deploy.test.mjs */
import { MockDocument, checks, templateData, warnings } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { ok, eq, done } = checks();
const D = await import('../module/apps/deploy.mjs');
const C = await import('../module/helpers/tw-combat.mjs');
const world = {}, L = (v, max = v) => ({ value: v, max });
Object.assign(game.actors, { get: (id) => world[id], filter: (f) => Object.values(world).filter(f), [Symbol.iterator]: () => Object.values(world)[Symbol.iterator]() });

console.log('Where they go');
{
  const rect = { x: 500, y: 300, w: 4000, h: 3000 }, rnd = (n) => Math.floor(Math.random() * n), cross = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  let overlap = 0, outside = 0, on = 0;
  for (let n = 0; n < 4000; n++) {
    const list = Array.from({ length: 1 + rnd(16) }, () => { const s = 100 * (1 + rnd(2)); return { unit: `u${rnd(4)}`, w: s, h: s }; }).sort((a, b) => a.unit.localeCompare(b.unit));
    const taken = Array.from({ length: rnd(4) }, () => ({ x: 500 + rnd(3900), y: 300 + rnd(2900), w: 100, h: 100 })), at = D.formation(list, { middle: { x: rnd(6000), y: rnd(4000) }, rect, gap: 100, taken }).map((p, i) => ({ ...p, ...list[i] }));
    for (const [i, a] of at.entries()) { if (at.some((b, j) => j > i && cross(a, b))) overlap++; if (a.x < rect.x || a.y < rect.y || a.x + a.w > rect.x + rect.w || a.y + a.h > rect.y + rect.h) outside++; if (taken.some(b => cross(a, b))) on++; }
  }
  eq([overlap, outside], [0, 0], 'never on each other, never off the map'); ok(on < 400, `hardly ever on somebody who stands there (${on} of about 34,000)`);
  const lance = D.formation(Array.from({ length: 4 }, () => ({ unit: 'a', w: 100, h: 100 })).concat({ unit: 'b', w: 100, h: 100 }), { middle: { x: 2500, y: 1800 }, rect, gap: 100 });
  eq(lance, [[2150, 1650], [2350, 1650], [2550, 1650], [2750, 1650], [2450, 1850]].map(([x, y]) => ({ x, y })), 'a lance in a row around the middle of the view, the next unit behind it');
}

console.log('Who goes');
const add = (id, type, system = {}, o = {}) => world[id] = Object.assign(new MockDocument({ id, type, name: id, statuses: new Set(), system: { ...templateData('Actor', type), ...system }, ...o }), {
  testUserPermission: () => true, prototypeToken: { width: 1, height: 1 },
  async getTokenDocument(d) { return { toObject: () => ({ _id: 'old', name: id, texture: { src: `${id}.png` }, actorLink: false, disposition: -1, ...d }), getSnappedPosition: (p) => ({ x: Math.round(p.x / 50) * 50, y: Math.round(p.y / 50) * 50 }) }; }
});
const mech = (id) => add(id, 'mech', { tonnage: 50, structure: { ct: L(16), head: L(3) }, armor: { ct: L(20), head: L(9) } });
const person = (id, vehicleId = '', status = 'Healthy') => ({ id, name: id, status, hits: status === 'KIA' ? 6 : 0, vehicleId });
for (const id of ['M1', 'M2', 'M3', 'M4']) mech(id);
world.M3.system.structure.ct.value = 0; world.M4.system.pilot.hits = 6;
add('P', 'infantry', { troopers: L(28) }); add('Ship', 'naval_ship', {}); mech('Spare');
const co = add('Co', 'company', { mtoe: [
  { id: 'hq', type: 'command', name: 'Alpha Company' },
  { id: 'l', parentId: 'hq', type: 'mech', name: 'Lance', callsign: 'Talon', units: ['M1', 'M2', 'M3', 'M4', 'Spare'].map(actorId => ({ actorId })), personnel: [person('a', 'M1'), person('b', 'M2'), person('c', 'M3'), person('d', 'M4', 'KIA')] },
  { id: 'i', parentId: 'hq', type: 'infantry', name: 'Foot', units: [{ actorId: 'P' }], personnel: [person('e')] },
  { id: 'n', parentId: 'hq', type: 'infantry', name: 'Recruits', units: [], personnel: [person('f')] },
  { id: 's', parentId: 'hq', type: 'naval', name: 'Ship', units: [{ actorId: 'Ship' }] }
] }, { hasPlayerOwner: true });
const scene = { id: 'map', name: 'Kilo Ridge', grid: { size: 100 }, width: 4000, height: 3000, dimensions: { sceneRect: { x: 0, y: 0, width: 4000, height: 3000 } }, tokens: [], async createEmbeddedDocuments(kind, list) { const made = list.map((d, i) => ({ id: `t${this.tokens.length + i}`, ...d, actor: world[d.actorId] })); this.tokens.push(...made); return made; } };
{
  const { rows, empty } = D.deployable(co, 'hq', scene), at = Object.fromEntries(rows.map(r => [r.actor.id, [r.pick, r.note]]));
  eq(at, { M1: [true, ''], M2: [true, ''], M3: [false, 'Destroyed'], M4: [false, 'Its crew is dead'], Spare: [false, 'No crew'], P: [true, ''], Ship: [false, ''] }, 'a whole company: the fit are ticked, not the lost, the unmanned or its ship');
  eq(empty, ['Recruits'], 'people without an actor are pointed out'); eq(D.deployable(co, 'l', scene).rows.length, 5, 'or one lance');
}

console.log('On the map');
{
  Object.assign(canvas, { scene, ready: true, stage: { pivot: { x: 2000, y: 1500 } }, tokens: { placeables: [], releaseAll() {} } });
  const made = []; let combats = 0; globalThis.Combat = { implementation: { create: async (d) => { combats++; return game.combat = { ...d, combatants: [], async createEmbeddedDocuments(_k, l) { made.push(...l); this.combatants.push(...l); return l; } }; } } };
  const answer = (over = {}) => { foundry.applications.api.DialogV2.wait = async (o) => { answer.content = o.content; return o.buttons[0].callback({}, { form: { elements: new Proxy({}, { get: (_t, k) => k === 'side' ? { value: over.side ?? '1' } : k === 'fight' ? { checked: over.fight ?? true } : { checked: new RegExp(`name="${String(k)}" checked`).test(o.content) } }) } }); }; };
  answer(); const tokens = await D.deployUnit(co, 'hq');
  eq(tokens.map(t => [t.actorId, t.actorLink, t.disposition, '_id' in t]), [['M1', true, 1, false], ['M2', true, 1, false], ['P', true, 1, false]], 'linked and on our side, whatever the actor\'s own token says');
  eq([combats, made.map(c => [c.tokenId, c.sceneId, c.actorId])], [1, [['t0', 'map', 'M1'], ['t1', 'map', 'M2'], ['t2', 'map', 'P']]], 'and in a new encounter');
  ok(/M1[\s\S]*Talon[\s\S]*Recruits: people without an actor/.test(answer.content), 'the window says what goes and what can\'t');
  // A hit on the map is a hit on the unit.
  const was = world.M1.system.armor.ct.value + world.M1.system.structure.ct.value; dice7(); await C.resolveDamageAgainst(tokens[0].actor, 'front', [5], []); eq(was - world.M1.system.armor.ct.value - world.M1.system.structure.ct.value, 5, 'damage there is on the company\'s own sheet');
  eq(D.deployable(co, 'l', scene).rows.filter(r => r.there).map(r => r.actor.id), ['M1', 'M2'], 'who is there can\'t be placed twice');
  world.M4.system.pilot.hits = 0; co.system.mtoe[1].personnel[3].status = 'Healthy'; answer({ side: '-1', fight: false }); const more = await D.deployUnit(co, 'l');
  eq([more.map(t => [t.actorId, t.disposition]), combats, made.length], [[['M4', -1]], 1, 3], 'later ones follow, as the enemy and without the encounter if wanted');
  canvas.ready = false; eq([await D.deployUnit(co, 'l') ?? null, warnings.at(-1)], [null, 'Open the map they go to first.'], 'not without a map');
}
function dice7() { globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 7; this.dice = [{ results: [{ result: 3 }, { result: 4 }] }]; return this; } }; }
done('deploy');
