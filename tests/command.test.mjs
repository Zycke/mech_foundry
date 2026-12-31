/** Players in command of company units. Run: node tests/command.test.mjs */
import { MockDocument, checks } from './support/foundry-mock.mjs';

const { eq, done } = checks(), hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f), callAll() {} };
const C = await import('../module/helpers/command.mjs');
const list = [], unit = (id, ownership = { default: 0 }) => { const a = new MockDocument({ id, type: 'mech', name: id, ownership, flags: {}, system: {} }); list.push(a); return a; };
const users = [{ id: 'gm', name: 'GM', isGM: true }, { id: 'kai', name: 'Kai' }, { id: 'ana', name: 'Ana' }]; game.users = Object.assign(users, { get: (id) => users.find(u => u.id === id), activeGM: { isSelf: true } });
const m1 = unit('m1'), m2 = unit('m2', { default: 0, ana: 2 }), m3 = unit('m3', { default: 0, kai: 3 }), jet = unit('jet'), loose = unit('loose', { default: 0, kai: 1 });
const box = (id, parentId, units, commander = '') => ({ id, parentId, name: id, commander, units: units.map(actorId => ({ actorId })) });
const co = new MockDocument({ id: 'co', type: 'company', name: 'Co', flags: {}, system: { mtoe: [box('company', '', []), box('lance', 'company', ['m1', 'm2', 'm3']), box('air', 'company', ['jet'])] } }); list.push(co); game.actors = list;
globalThis.Actor.updateDocuments = async (l) => { for (const { _id, ...d } of l) await list.find(a => a.id === _id).update(d); };
const lead = (id, who) => { co.system.mtoe.find(b => b.id === id).commander = who; }, own = () => [m1, m2, m3, jet].map(a => [a.ownership.kai ?? '-', a.ownership.ana ?? '-']);

console.log('Command');
eq(C.candidates().map(u => u.name), ['Ana', 'Kai'], 'players can be appointed');
lead('lance', 'kai'); await C.syncCommand(); eq(own(), [[3, '-'], [3, 2], [3, '-'], ['-', '-']], 'whoever commands a lance controls its units, and only those');
eq([C.commands(users[1], co, 'lance'), C.commands(users[1], co, 'company'), C.commands(users[0], co, 'air')], [true, false, true], 'they lead the lance, not the company; the GM leads all');
lead('company', 'ana'); await C.syncCommand(); eq(own(), [[3, 3], [3, 3], [3, 3], ['-', 3]], 'whoever commands the company controls everything under it too'); eq(C.commandersOf(co, 'lance'), ['kai', 'ana'], 'both are in the chain of command');
eq(await C.syncCommand(), 0, 'nothing to do the second time');
co.system.mtoe[1].units.pop(); await C.syncCommand(); eq(m3.ownership.kai, 3, 'what a player owned before stays theirs when it leaves'); eq(m3.ownership.ana, -1, 'the rest is taken back');
lead('lance', ''); lead('company', ''); await C.syncCommand(); eq(own(), [[-1, -1], [-1, 2], [3, -1], ['-', -1]], 'relieved: as it was before'); eq(loose.ownership, { default: 0, kai: 1 }, 'other units are never touched');
lead('lance', 'kai'); await C.syncCommand(); eq(m1.ownership.kai, 3, 'and can be put back in command'); game.users.activeGM = { isSelf: false }; lead('lance', ''); eq([await C.syncCommand(), m1.ownership.kai], [0, 3], 'only the GM\'s client does it');
done('command');
