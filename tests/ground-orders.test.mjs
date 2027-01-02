/** Units on the battle map that play themselves: where they can go, what they do in their turn, and when they ask. Run: node tests/ground-orders.test.mjs [maps] */
import { MockDocument, checks, dice, docs, messages, templateData, warnings } from './support/foundry-mock.mjs';

const { ok, eq, done } = checks(), MAPS = Number(process.argv[2]) || 40;
const hooks = new Map(); let hookId = 0;
globalThis.Hooks = { on: (n, f) => { hooks.set(++hookId, { n, f }); return hookId; }, off: (_n, id) => hooks.delete(id), once() {}, callAll: (n, ...a) => { for (const h of [...hooks.values()]) if (h.n === n) h.f(...a); } };
const fire = (n, ...a) => [...hooks.values()].filter(h => h.n === n).map(h => h.f(...a));
const settings = { tokenFacingOffset: 0, autoDisplace: true, weaponFires: false, turnOrder: 'on' };
game.settings.get = (_s, key) => settings[key] ?? true;
const PX = 300, measurePath = (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) / 10 });
const SIZE = 30 * PX, scene = { id: 's', grid: { size: 10, distance: 1, units: 'm' }, dimensions: { sceneRect: { x: 0, y: 0, width: SIZE, height: SIZE } }, regions: [], tokens: [] };
globalThis.canvas = { scene, ready: true, grid: { size: 10, distance: 1, units: 'm', measurePath }, tokens: { controlled: [], placeables: [] }, dimensions: { distancePixels: 10 } };
CONST.KEYBINDING_PRECEDENCE = { PRIORITY: 0, NORMAL: 1, DEFERRED: 2 }; CONFIG.statusEffects = []; game.users.activeGM.isSelf = true;
const fields = (html) => { const f = {}; for (const [, a] of html.matchAll(/<input([^>]*)>/g)) { const at = (k) => (new RegExp(`${k}="([^"]*)"`).exec(a) || [])[1]; f[at('name')] = { value: at('value') ?? '', checked: /\bchecked\b/.test(a) }; } for (const [, n, b] of html.matchAll(/<select name="([^"]+)"[^>]*>(.*?)<\/select>/gs)) f[n] = { value: (/value="([^"]*)"[^>]* selected/.exec(b) ?? /value="([^"]*)"/.exec(b))?.[1] ?? '' }; return f; };
globalThis.document = { createElement: () => ({ set innerHTML(h) { this.elements = fields(h); } }) };
let asked = []; foundry.applications.api.DialogV2.wait = async (o) => { asked.push(o.window?.title); return null; }; foundry.applications.api.DialogV2.confirm = async (o) => { asked.push(o.window?.title); return false; };

const mv = await import('../module/helpers/tw-movement.mjs'), ph = await import('../module/helpers/tw-phase.mjs');
mv.registerMovementTracking(); ph.registerPhaseEnforcement(); (await import('../module/helpers/tw-heading.mjs')).registerHeadingRule();
const G = await import('../module/helpers/tw-ground-orders.mjs'), N = await import('../module/helpers/tw-ground-plan.mjs'), T = await import('../module/helpers/tw-combat.mjs'), D = await import('../module/helpers/dice.mjs'), TU = await import('../module/helpers/tw-turn.mjs'), X = await import('../module/helpers/tw-status.mjs'), R = await import('../module/helpers/tw-terrain.mjs'), F = await import('../module/helpers/tw-facing.mjs');
G.pace.factor = 0;

const L = (v, max = v) => ({ value: v, max }), GUN = (id, name, damage, heat, s, m, l, location = 'RA', more = {}) => ({ id, name, damage, heat, rangeS: s, rangeM: m, rangeL: l, rangeMin: 0, location, ammoType: '', ...more });
const unit = (type, sys = {}, name = type) => {
  const base = templateData('Actor', type); if (type !== 'infantry') for (const k of Object.keys(base.armor ?? {})) base.armor[k] = L(30); if (type === 'mech') for (const k of Object.keys(base.structure)) base.structure[k] = L(15);
  const own = { mech: { tonnage: 55, movement: { walk: 5, jump: 0 }, heatSinks: { count: 12, type: 'single' }, weapons: [GUN('ll', 'Large Laser', 8, 8, 5, 10, 15), GUN('ml', 'Medium Laser', 5, 3, 3, 6, 9, 'LA'), GUN('srm', 'SRM 6', 2, 4, 3, 6, 9, 'CT', { clusterSize: 6, ammoType: 'SRM 6', ammo: 15 })] },
    ground_vehicle: { tonnage: 50, structure: L(5), movementType: 'tracked', movement: { cruise: 4, flank: 6 }, weapons: [GUN('ac', 'AC/10', 10, 3, 5, 10, 15, 'Turret', { ammoType: 'AC/10', ammo: 20 })] } }[type] ?? {};
  return new MockDocument({ name, type, statuses: new Set(), system: { ...base, ...own, ...sys } });
};
let n = 0; const refused = [];
const put = (actor, x, y, side = 1, facing = 0) => {
  const doc = new MockDocument({ documentName: 'Token', id: `T${++n}`, uuid: `Scene.s.Token.T${n}`, name: actor.name, actor, width: 1, height: 1, elevation: 0, x: x * PX, y: y * PX, rotation: facing * 60, disposition: side, hidden: false, parent: scene, flags: {} });
  doc._source = { x: doc.x, y: doc.y, rotation: doc.rotation, flags: {} };
  doc.update = async (data, options = {}) => {
    if (fire('preUpdateToken', doc, data, options, game.user.id).some(r => r === false)) return doc;
    const origin = { ...doc._source };
    for (const [k, v] of Object.entries(data)) { foundry.utils.setProperty(doc, k, v); foundry.utils.setProperty(doc._source, k, v); }
    fire('updateToken', doc, data, options, game.user.id);
    if ('x' in data || 'y' in data) fire('moveToken', doc, { id: `m${++n}`, chain: [], origin, passed: { waypoints: [{ x: doc.x, y: doc.y }] }, pending: { waypoints: [] }, method: options.method ?? 'api' }, options, game.user);
    return doc;
  };
  doc.move = async (to, options = {}) => fire('preMoveToken', doc, { origin: { ...doc._source }, method: 'dragging', passed: { waypoints: [to] }, pending: { waypoints: [] } }, options).some(r => r === false) ? (refused.push(`${doc.name} ${game.combat.round}`), doc) : doc.update({ x: to.x, y: to.y }, options);
  doc.object = { document: doc, actor, id: doc.id, name: actor.name, get center() { return { x: doc.x + 5, y: doc.y + 5 }; } };
  actor.getActiveTokens = () => [doc.object]; scene.tokens.push(doc); canvas.tokens.placeables.push(doc.object);
  return doc;
};
const PHASES = ['Initiative', 'Movement', 'Weapon Attack', 'Physical Attack', 'Heat', 'End'];
const battle = (list, phase = 'Movement', round = 1) => { game.combat = { id: `C${++n}`, round, started: true, phaseName: phase, scene, flags: { 'mech-foundry': {} }, combatants: list.map((t, i) => ({ id: `c${i}`, actor: t.actor, token: t, name: t.name, tokenId: t.id, sceneId: 's', initiative: 5 })), getFlag(_s, k) { return k === 'phase' ? PHASES.indexOf(this.phaseName) : undefined; } }; return game.combat; };
const clean = () => { scene.tokens.length = 0; scene.regions = []; canvas.tokens.placeables.length = 0; docs.clear(); dice.length = messages.length = warnings.length = 0; asked = []; game.user.targets = new Set(); };
const blob = (terrain, x, y, r, sys = {}) => scene.regions.push({ name: terrain, polygonTree: { testPoint: p => Math.hypot(p.x - x * PX, p.y - y * PX) <= r * PX }, behaviors: [{ type: 'mech-foundry.terrain', uuid: `R${++n}`, system: { terrain, ...sys } }] });
const order = (t, kind, more = {}) => G.orderGround([{ uuid: t.actor.uuid, auto: true, kind, ...more }]), at = (t) => R.tokenCenter(t), hexes = (a, b) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y) / PX;
const play = async (t, phase) => { game.combat.phaseName = phase; return G.playGround(game.combat.combatants.find(c => c.token === t), phase); }, luck = (seed, fn) => D.withDice(D.seeded(seed), fn), hull = (a) => Object.values(a.system.armor).reduce((s, x) => s + (x?.value ?? 0), 0) + (a.system.structure?.value ?? Object.values(a.system.structure ?? {}).reduce((s, x) => s + (x?.value ?? 0), 0));

console.log('Where it can get to');
{
  clean(); const m = put(unit('mech'), 15, 15); battle([m]); const r = N.reachOf(m); eq([r.walk, r.run, Math.max(...r.ends.map(e => e.mp)), Math.max(...r.ends.map(e => e.hexes))], [5, 8, 8, 8], 'a 5/8 \'Mech: 8 hexes straight ahead at most'); ok(r.ends.filter(e => e.back).every(e => e.mp <= 5), 'backing up no more than it walks');
  const side = r.ends.filter(e => e.hexes === 3 && e.turns === 1 && e.mp === 4); ok(side.length > 0 && side.every(e => e.mode === 'walked'), 'a turn costs one');
  const i = put(unit('infantry', { movement: { ground: 1, jump: 3 }, troopers: { value: 28, max: 28 } }), 5, 5); battle([m, i]); const q = N.reachOf(i); eq([q.ends.filter(e => e.mode === 'walked').length, Math.max(...q.ends.filter(e => e.mode === 'jumped').map(e => e.hexes))], [6, 3], 'infantry goes any way: a hex on foot, three in the air'); const wall = put(unit('mech', {}, 'Wall'), 15, 14, -1); const z = N.reachOf(m, { taken: [{ p: at(wall), foe: true, small: false }] }); ok(!z.ends.some(e => Math.hypot(e.p.x - at(wall).x, e.p.y - at(wall).y) < PX * 0.6), 'not where an enemy stands');
}
console.log('What it is charged');
{
  let worst = '', runs = 0, falls = 0, most = 0; const kinds = ['mech', 'ground_vehicle', 'infantry'], rnd = D.seeded(11), dieOf = (k) => Math.floor((rnd.random?.() ?? rnd()) * k);
  for (let k = 0; k < MAPS; k++) {
    clean(); const pick = (() => { let s = k * 7919 + 13; return (m) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % m; }; })();
    for (let j = 0; j < 12; j++) { const [t, o] = [['lightWoods', {}], ['heavyWoods', {}], ['rough', {}], ['water', { depth: 1 }], ['clear', { level: 1 }], ['clear', { level: 2 }], ['paved', {}], ['rubble', {}], ['water', { depth: 2 }], ['mud', {}], ['lightWoods', { level: 1 }], ['ultraWoods', {}]][pick(12)]; blob(t, 8 + pick(14), 8 + pick(14), 1 + pick(3), o); }
    const type = kinds[k % 3], a = unit(type, type === 'infantry' ? { movement: { ground: 2, jump: 0 }, troopers: { value: 28, max: 28 } } : {}), t = put(a, 15, 15, 1, pick(6)), e = put(unit('mech', {}, 'Foe'), 6 + pick(18), 4 + pick(5), -1, 3); battle([t, e]);
    await order(t, ['advance', 'assault', 'flank', 'support', 'fallback'][pick(5)]);
    const start = performance.now(), reach = N.reachOf(t), before = { ...at(t) }; await luck(k + 1, () => play(t, 'Movement')); most = Math.max(most, performance.now() - start); const now = mv.movedThisTurn(a), lim = ph.movementLimit(a, now.mode === 'jumped' ? 'jumped' : ''); runs++;
    if (a.system.conditions?.prone || messages.some(m => /Skid|Sideslip|Fall/i.test(m.flavor ?? ''))) { falls++; continue; }
    const end = reach.ends.filter(x => Math.hypot(x.p.x - at(t).x, x.p.y - at(t).y) < 4 && (type === 'infantry' || x.f === F.tokenFacing(t))).sort((x, y) => x.mp - y.mp)[0];
    if (now.mp > lim.limit && now.hexes > 1) worst ||= `map ${k}: ${type} ${now.mp} of ${lim.limit} ${ph.movementWarning(a)}`;
    else if (now.mp <= lim.limit && Math.hypot(at(t).x - before.x, at(t).y - before.y) > 1 && (!end || end.mp !== now.mp)) worst ||= `map ${k}: ${type} planned ${end?.mp}, charged ${now.mp} (${JSON.stringify(now.terrainParts)}, turns ${now.turns}, hexes ${now.hexes})`;
  }
  eq(refused, [], 'no step is one a player would be refused'); eq(worst, '', `as planned, and never more than it has: ${runs} moves over rough country, ${falls} of them with a fall on the way`); ok(most < 2500, `the longest took ${Math.round(most)} ms`); eq(asked, [], 'without a question');
}
console.log('Orders');
{
  const duel = (kind, more = {}, sys = {}) => { clean(); const a = put(unit('mech', sys, 'Own'), 15, 24), b = put(unit('mech', {}, 'Foe'), 15, 8, -1, 3); battle([a, b]); return [a, b, order(a, kind, more)]; }, turns = async (a, k, seed = 1) => { for (let i = 0; i < k; i++) { await luck(seed + i, () => play(a, 'Movement')); game.combat.round++; } };
  let [a, b, p] = duel('advance'); await p; eq([G.automated(a.actor), G.groundOrderText(G.orderOn(a.actor))], [true, 'Advance'], 'given'); await turns(a, 3); ok(hexes(a, b) < 11, 'it advances', hexes(a, b)); ok(hexes(a, b) > 1.5 || F.attackSide(b.actor, 3, at(b), at(a)) !== 'front', 'but not into its arms');
  [a, b, p] = duel('assault'); await p; await turns(a, 4); ok(hexes(a, b) <= 1.05, 'an assault goes right up to it', hexes(a, b)); ok(Math.abs(((F.relativeAngle(at(a), F.tokenFacing(a), at(b)) + 180) % 360) - 180) <= 60, 'facing it');
  [a, b, p] = duel('flank'); await p; await turns(a, 5); ok(F.attackSide(b.actor, 3, at(b), at(a)) !== 'front', 'a flanker comes at its side', F.attackSide(b.actor, 3, at(b), at(a)));
  [a, b, p] = duel('support'); await p; await turns(a, 4); ok(hexes(a, b) >= 7 && hexes(a, b) <= 16, 'support keeps its distance', hexes(a, b));
  [a, b, p] = duel('hold'); await p; const was = at(a); await turns(a, 3); ok(Math.hypot(at(a).x - was.x, at(a).y - was.y) <= 2.1 * PX, 'holding it stays about'); eq(at(a).y <= was.y + 2.1 * PX, true, '…');
  [a, b, p] = duel('fallback'); await p; const d0 = hexes(a, b); await turns(a, 2); ok(hexes(a, b) > d0, 'falling back it gives ground', [d0, hexes(a, b)]);
  [a, b, p] = duel('goto', { at: { x: 5 * PX, y: 24 * PX } }); await p; await turns(a, 4); ok(Math.hypot(at(a).x - 5 * PX, at(a).y - 24 * PX) <= 1.1 * PX, 'it goes where it is sent', [at(a).x / PX, at(a).y / PX]); eq(G.orderOn(a.actor).kind, 'hold', 'and holds there');
  clean(); a = put(unit('mech', {}, 'Own'), 15, 24); b = put(unit('mech', {}, 'Lead'), 10, 20); battle([a, b]); await order(a, 'escort', { to: b.uuid }); await turns(a, 2); ok(hexes(a, b) <= 3, 'an escort stays close', hexes(a, b)); eq(G.groundOrderText(G.orderOn(a.actor)), 'Escort: Lead', 'in words');
  // Round a lake.
  clean(); a = put(unit('ground_vehicle', {}, 'Tank'), 15, 22); blob('water', 15, 15, 4, { depth: 1 }); battle([a]); await order(a, 'goto', { at: { x: 15 * PX, y: 8 * PX } }); await turns(a, 7); ok(at(a).y < 11 * PX, 'a tank finds its way around a lake', [at(a).x / PX, at(a).y / PX]);
  // Across a river: wading takes a roll, and who falls in gets up again.
  let crossed = 0, fell = 0; for (let k = 0; k < 8; k++) { clean(); a = put(unit('mech', {}, 'Wader'), 15, 20); scene.regions.push({ name: 'river', polygonTree: { testPoint: q => q.y > 14 * PX && q.y < 16 * PX }, behaviors: [{ type: 'mech-foundry.terrain', uuid: 'Rr', system: { terrain: 'water', depth: 1 } }] }); battle([a]); await order(a, 'goto', { at: { x: 15 * PX, y: 10 * PX } }); for (let i = 0; i < 7; i++) { await luck(100 * k + i, () => play(a, 'Movement')); if (a.actor.system.conditions?.prone) fell++; game.combat.round++; } if (at(a).y < 12 * PX) crossed++; } ok(crossed >= 7 && fell > 0, 'a \'Mech wades a river, falls or not', [crossed, fell]);
  clean(); a = put(unit('ground_vehicle', {}, 'Tank'), 15, 15); scene.regions.push({ name: 'moat', polygonTree: { testPoint: q => { const r = Math.hypot(q.x - 15 * PX, q.y - 15 * PX) / PX; return r > 3 && r < 6; } }, behaviors: [{ type: 'mech-foundry.terrain', uuid: 'Rm', system: { terrain: 'water', depth: 2 } }] }); battle([a]); await order(a, 'goto', { at: { x: 15 * PX, y: 4 * PX } }); eq([await play(a, 'Movement'), /no way/.test(G.orderOn(a.actor).asks)], [false, true], 'and asks when there is none');
}
console.log('What it knows');
{
  clean(); const a = put(unit('mech', {}, 'Own'), 15, 24), b = put(unit('mech', {}, 'Foe'), 15, 6, -1, 3), c = put(unit('mech', {}, 'Scout'), 24, 7); blob('clear', 15, 15, 3, { level: 4 }); battle([a, b]); eq(G.inSight(a).length, 0, 'behind a hill nobody is seen'); await order(a, 'advance'); messages.length = 0; const y0 = at(a).y; await play(a, 'Movement'); ok(/looking for the enemy/.test(messages.at(-1)?.content) && at(a).y < y0, 'so it goes looking, across the map', messages.at(-1)?.content); for (let i = 0; i < 9 && !G.inSight(a).length; i++) { game.combat.round++; await play(a, 'Movement'); } eq(G.inSight(a).length, 1, 'until it finds them'); await a.update({ x: 15 * PX, y: 24 * PX }, { mfSystem: true }); game.combat.round++; messages.length = 0; await play(a, 'Movement'); ok(/seen last/.test(messages.at(-1)?.content), 'and it remembers where it saw them', messages.at(-1)?.content); await a.update({ x: 15 * PX, y: 24 * PX }, { mfSystem: true }); battle([a, b, c]); eq(G.inSight(a).map(t => t.name), ['Foe'], 'unless a friend sees it'); b.hidden = true; eq(G.inSight(a), [], 'never one in ambush');
}
console.log('Fire and blows');
{
  clean(); const a = put(unit('mech', {}, 'Own'), 15, 15), b = put(unit('mech', {}, 'Foe'), 15, 12, -1, 3); battle([a, b], 'Weapon Attack'); await order(a, 'advance'); const was = hull(b.actor); await luck(5, () => play(a, 'Weapon Attack')); const shot = Object.keys(T.firedThisTurn(a.actor)); ok(shot.length >= 2 && hull(b.actor) < was, 'it fires, and hits', [shot, was, hull(b.actor)]); const h = T.turnHeat(a.actor); ok(h.made <= h.sinks + 4, 'without overheating', h); eq(asked, [], 'no window opens');
  clean(); const k = put(unit('mech', {}, 'Own'), 15, 15), t = put(unit('mech', {}, 'Foe'), 15, 14.05, -1, 3); battle([k, t], 'Physical Attack'); await order(k, 'assault'); await luck(3, () => play(k, 'Physical Attack')); ok((k.actor.flags['mech-foundry'].physical?.list ?? []).length > 0, 'what is next to it gets a blow', k.actor.flags['mech-foundry'].physical);
  clean(); const m = put(unit('mech', { conditions: { prone: true } }, 'Down'), 15, 20), e = put(unit('mech', {}, 'Foe'), 15, 8, -1, 3); battle([m, e]); await order(m, 'advance'); await luck(2, () => play(m, 'Movement')); ok((m.actor.flags['mech-foundry'].stands?.count ?? 0) > 0, 'one that lies there tries to get up');
  clean(); const s = put(unit('battle_armor', { movement: { ground: 1, jump: 3 }, weightClass: 'medium', squadSize: 4, armorValue: 5, chassis: 'humanoid', equipment: {}, manipulators: { left: 'battleClaw', right: 'battleClaw' }, weapons: [GUN('sl', 'Small Laser', 3, 0, 1, 2, 3, 'arm')] }, 'Elementals'), 15, 17), v = put(unit('mech', {}, 'Foe'), 15.3, 14.2, -1, 3); battle([s, v]); await order(s, 'assault'); let on = ''; for (let i = 0; i < 6 && !on; i++) { await luck(40 + i, () => play(s, 'Movement')); await luck(60 + i, () => play(s, 'Weapon Attack')); on = s.actor.flags['mech-foundry'].antiMech?.type ?? ''; game.combat.round++; } ok(!!on, 'battle armor climbs on, or goes for the legs', [on, hexes(s, v), warnings.slice(-2)]);
}
console.log('Bringing them down');
{
  const K = await import('../module/helpers/tw-knockdown.mjs'), near = (a, b) => Math.abs(a - b) < 0.006, tell = (a) => a.actor.flags['mech-foundry'];
  ok(near(K.chanceOf([{ damage: 10, p: 0.5 }, { damage: 10, p: 0.5 }], 20), 0.25) && near(K.chanceOf([{ damage: 10, p: 0.5 }, { damage: 10, p: 0.5 }], 10), 0.75) && K.chanceOf([{ damage: 8, p: 1 }], 9) === 0, 'the odds of 20 points');
  const hurt = (t, points) => { t.actor.flags['mech-foundry'] = { ...tell(t), phaseDamage: { key: TU.currentPhaseKey(), total: points } }; };
  // Two alike, one of them a hex further off: the nearer, unless the other needs little more.
  const pair = async (change) => { clean(); const a = put(unit('mech', {}, 'Own'), 15, 15), b = put(unit('mech', {}, 'Near'), 13.5, 11.3, -1, 3), c = put(unit('mech', {}, 'Far'), 16.5, 11.2, -1, 3); battle([a, b, c], 'Weapon Attack'); change?.(b, c); await order(a, 'advance'); const was = [hull(b.actor), hull(c.actor)]; let at = ''; for (let i = 0; i < 9 && !at; i++) { const keep = game.combat.round; await luck(60 + i, () => play(a, 'Weapon Attack')); at = [b, c].filter((t, j) => hull(t.actor) < was[j]).map(t => t.name).join(); game.combat.round = keep + 1; change?.(b, c); } return at; };
  const [plain, left, right, warrior, prone] = [await pair(), await pair((b) => hurt(b, 13)), await pair((_b, c) => hurt(c, 13)), await pair((_b, c) => { c.actor.system.pilot = { ...c.actor.system.pilot, hits: 5 }; hurt(c, 8); hurt(_b, 8); }), await pair((b, c) => { hurt(b, 13); hurt(c, 13); b.actor.system.conditions = { ...b.actor.system.conditions, prone: true }; })];
  ok(['Near', 'Far'].includes(plain), 'one of them', plain); eq([left, right], ['Near', 'Far'], 'it goes for the one others have nearly brought down'); eq(warrior, 'Far', 'rather the one whose warrior is hurt'); eq(prone, 'Far', 'and not for one that lies there already');
  clean(); const m = unit('mech'), f = (more = {}) => K.footing({ ...m, type: 'mech', system: { ...m.system, ...more }, flags: m.flags }); battle([put(m, 15, 15)], 'Weapon Attack'); eq([f().need, f().stays, near(f().fails, 1 - 30 / 36)], [20, 1, true], 'piloting 5: one in six falls', f()); ok(f({ systemHits: { ...m.system.systemHits, gyro: 1 } }).fails20 > f().fails20 && f({ pilot: { ...m.system.pilot, hits: 4 } }).worth > f().worth, 'a hit gyro or a hurt warrior makes it a better one'); eq([K.footing(unit('ground_vehicle')), f({ conditions: { prone: true } })], [null, null], 'vehicles and those that are down don\'t fall');
  ok(K.knockWorth(f(), [{ damage: 11, p: 0.6 }], { roll: true }) > 0 && K.knockWorth(f(), [{ damage: 11, p: 0.6 }]) === 0, 'a kick calls for a roll by itself');
}
console.log('The weak and the dangerous');
{
  const Y = await import('../module/helpers/tw-prey.mjs'), worn = (k, more = {}) => { const s = unit('mech').system; const armor = Object.fromEntries(Object.entries(s.armor).map(([l, a]) => [l, L(Math.round(a.max * k), a.max)])); return { armor, ...more }; };
  const big = [GUN('g1', 'Gauss Rifle', 15, 1, 7, 15, 22, 'RA', { ammoType: 'Gauss', ammo: 16 }), GUN('g2', 'PPC', 10, 10, 6, 12, 18), GUN('g3', 'PPC', 10, 10, 6, 12, 18, 'LA')], small = [GUN('s', 'Small Laser', 3, 1, 1, 2, 3)];
  // Two alike but for what is said of them, as far off on either side; whom does it shoot at, in most of the shots?
  const choose = async (kind, left, right) => { const got = { L: 0, R: 0 }; for (const swap of [0, 1]) for (let i = 0; i < 3; i++) { clean(); const a = put(unit('mech', {}, 'Own'), 15, 15), l = put(unit('mech', structuredClone(swap ? right : left), 'L'), 12.6, 10.6, -1, 3), r = put(unit('mech', structuredClone(swap ? left : right), 'R'), 17.4, 10.6, -1, 3); battle([a, l, r], 'Weapon Attack'); await order(a, kind); messages.length = 0; await luck(700 + i, () => play(a, 'Weapon Attack')); const shot = [l, r].map(t => (T.firedAt?.(a.actor, t.actor)) ?? messages.some(m => JSON.stringify([m.flavor, m.content, m.flags]).includes(`"${t.name}"`) || new RegExp(`> ?${t.name}<|(at|vs\\.?|→) (<[^>]+>)?${t.name}\\b`).test(m.content ?? ''))); if (shot[0] !== shot[1]) got[(shot[0] ? 0 : 1) === swap ? 'L' : 'R']++; } return got; };
  const fresh = worn(1), hurt = worn(0.4);
  let g = await choose('advance', fresh, hurt); ok(g.R >= 5, 'the one with its armor shot away', g); g = await choose('hold', { ...fresh, weapons: small }, { ...fresh, weapons: big }); ok(g.R >= 5, 'of two alike, the dangerous one', g); g = await choose('advance', { ...fresh, weapons: small }, { ...fresh, weapons: big }); ok(g.R >= 5, 'whatever the order', g);
  const some = worn(0.5), def0 = await choose('advance', { ...some, weapons: small }, { ...fresh, weapons: big }); ok(def0.L >= 5, 'the weak first, as a rule', JSON.stringify(def0)); const atk = await choose('assault', { ...some, weapons: small }, { ...fresh, weapons: big }), def = await choose('hold', { ...some, weapons: small }, { ...fresh, weapons: big }); ok(atk.L >= 5 && def.R >= 5, 'a weak harmless one or a fresh dangerous one: the order decides', JSON.stringify([atk, def]));
  const m = unit('mech'); eq([Y.troopersHit({ name: 'AC/20', damage: 20 }, m, 20), Y.troopersHit({ name: 'Machine Gun', damage: 2 }, m, 2) > 2], [2, true], 'an autocannon does little to a platoon, a machine gun more');
  const list = Y.appeals([{ actor: unit('mech'), threat: 5 }], 'advance'); eq(list, [1], 'alone it is as good as any'); // Everybody it may meet.
  clean(); const a = put(unit('mech', {}, 'Own'), 15, 15), mix = [put(unit('infantry', { movement: { ground: 1, jump: 0 }, troopers: { value: 28, max: 28 } }, 'Platoon'), 14, 11, -1), put(unit('ground_vehicle', {}, 'Tank'), 17, 10, -1, 3), put(unit('battle_armor', { movement: { ground: 1, jump: 3 }, squadSize: 4, armorValue: 5, weapons: [GUN('sl', 'Small Laser', 3, 0, 1, 2, 3, 'arm')] }, 'Suits'), 16, 11, -1)]; battle([a, ...mix], 'Weapon Attack'); await order(a, 'advance'); const before = hull(mix[1].actor); for (let i = 0; i < 4; i++) { await luck(90 + i, () => play(a, 'Weapon Attack')); game.combat.round++; } ok(hull(mix[1].actor) < before, 'guns are for the tank, not the platoon', mix[0].actor.system.troopers);
}
console.log('By hand, and questions');
{
  clean(); const a = put(unit('mech', {}, 'Own'), 15, 24), b = put(unit('mech', {}, 'Foe'), 15, 8, -1, 3); battle([a, b]); await order(a, 'advance'); await G.orderGround([{ uuid: a.actor.uuid, auto: false }]); eq([G.automated(a.actor), G.orderOn(a.actor).kind, await play(a, 'Movement')], [false, 'advance', false], 'switched to manual it does nothing by itself, and remembers its order'); await G.orderGround([{ uuid: a.actor.uuid, auto: true }]); eq(G.automated(a.actor), true, 'and back');
  // Half its move made by hand.
  const g0 = at(a).y; await a.move({ x: a.x, y: a.y - 3 * PX }); await new Promise(r => setTimeout(r, 20)); await luck(1, () => play(a, 'Movement')); const now = mv.movedThisTurn(a.actor); ok(now.mp <= 8 && now.hexes >= 3 && at(a).y <= g0 - 3 * PX, 'what was moved by hand counts', [now.mp, now.hexes]);
  a.actor.system.systemHits = { ...a.actor.system.systemHits, engine: 2 }; game.combat.round++; messages.length = 0; eq([await play(a, 'Movement'), /crippled/.test(G.orderOn(a.actor).asks), messages.at(-1)?.whisper?.length > 0], [false, true, true], 'crippled it asks, in private'); await G.carryOnGround(a.actor); eq([G.orderOn(a.actor).asks, G.groundTrouble(a.actor)], ['', null], 'and carries on when told to'); game.combat.id = 'D'; eq(G.orderOn(a.actor), null, 'the orders of one battle are not those of the next');
}
console.log('In their turns');
{
  const O = await import('../module/helpers/tw-orders.mjs'); O.watch.pace = 0; const drain = () => new Promise(r => setTimeout(r, 30));
  clean(); const a = put(unit('mech', {}, 'A'), 10, 24), m = put(unit('mech', {}, 'M'), 14, 24), b = put(unit('ground_vehicle', {}, 'B'), 18, 24), e = put(unit('mech', {}, 'E'), 14, 6, -1, 3); battle([a, m, b, e]); let turn = 0; Object.defineProperty(game.combat, 'combatant', { get() { return this.combatants[turn]; } }); game.combat.nextTurn = async () => { turn++; }; await order(a, 'advance'); await order(b, 'support'); const y = [a, m, b].map(t => at(t).y), moved = () => [a, m, b].map((t, i) => at(t).y !== y[i]);
  await luck(9, async () => { await O.run(); await drain(); }); eq([turn, moved()], [1, [true, false, false]], 'the first plays and passes the turn on; one played by hand keeps it'); await O.run(); await drain(); eq(turn, 1, 'for as long as its player likes'); turn = 2; game.combat.flags['mech-foundry'].ordersHeld = true; await O.run(); await drain(); eq(moved()[2], false, 'held, nobody plays'); game.combat.flags['mech-foundry'].ordersHeld = false; await luck(10, async () => { await O.run(); await drain(); }); eq([turn, moved()], [3, [true, false, true]], 'then the next');
  turn = 1; await luck(11, async () => { await order(m, 'assault'); await O.run(); await drain(); }); eq([turn, moved()[1]], [2, true], 'switched in the middle of its turn it goes ahead at once'); turn = 3; eq(G.automated(e.actor), false, 'and the enemy is still the GM\'s');
  // Somebody else's unit.
  const relay = await import('../module/helpers/gm-relay.mjs'); m.actor.testUserPermission = (u) => u.isGM; const gm = game.user, user = { id: 'kai', isGM: false, name: 'Kai' }, get = game.users.get; game.users.get = (id) => id === 'kai' ? user : get?.call(game.users, id); await relay.onMessage({ eventType: 'gmRelayRequest', op: 'groundOrders', payload: { list: [{ uuid: m.actor.uuid, auto: true, kind: 'fallback' }] }, userId: 'kai', gmId: gm.id, requestId: 'x' }); eq(G.orderOn(m.actor).kind, 'assault', 'nobody orders a unit that isn\'t theirs'); game.users.get = get;
}
console.log('A fight by orders alone');
{
  clean(); for (const [t, x, y, r, o] of [['lightWoods', 9, 14, 2, {}], ['heavyWoods', 20, 16, 2, {}], ['clear', 14, 15, 2, { level: 1 }], ['rough', 17, 10, 2, {}]]) blob(t, x, y, r, o);
  const own = [put(unit('mech', {}, 'A1'), 11, 26), put(unit('mech', { movement: { walk: 4, jump: 4 } }, 'A2'), 14, 26), put(unit('ground_vehicle', {}, 'A3'), 17, 26)], foe = [put(unit('mech', {}, 'B1'), 11, 4, -1, 3), put(unit('mech', {}, 'B2'), 14, 4, -1, 3), put(unit('ground_vehicle', {}, 'B3'), 17, 4, -1, 3)], all = [...own, ...foe]; battle(all); for (const [i, t] of own.entries()) await order(t, ['advance', 'flank', 'support'][i]); for (const [i, t] of foe.entries()) await order(t, ['assault', 'advance', 'hold'][i]);
  const full = all.reduce((s, t) => s + hull(t.actor), 0), t0 = performance.now(); let over = '', plays = 0; warnings.length = 0;
  await luck(77, async () => { for (let r = 1; r <= 8; r++) { game.combat.round = r; for (const phase of ['Movement', 'Weapon Attack', 'Physical Attack']) { game.combat.phaseName = phase; for (const t of all) { if (X.unitDestroyed(t.actor)) continue; if (G.orderOn(t.actor).asks) await G.carryOnGround(t.actor); await play(t, phase); plays++; const w = phase === 'Movement' ? ph.movementWarning(t.actor) : ''; if (w) over ||= w; } await G.groundRollsOwed(game.combat); } } });
  eq(refused, [], 'every step is one a player could make'); const left = all.reduce((s, t) => s + hull(t.actor), 0); ok(left < full - 80, 'they fight', [full, left]); eq(over, '', 'nobody goes further than it may'); eq(asked, [], 'and nobody is asked anything'); eq([...new Set(warnings.filter(w => !/asks for orders/.test(w)))], [], 'nor does anything they weren\'t allowed to do'); console.log(`    ${plays} turns in ${Math.round(performance.now() - t0)} ms; ${own.filter(t => X.unitDestroyed(t.actor)).length} and ${foe.filter(t => X.unitDestroyed(t.actor)).length} destroyed`);
}
done('ground orders');
