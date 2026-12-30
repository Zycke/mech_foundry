/** Token status icons follow the unit. Run: node tests/unit-status.test.mjs */
import { MockDocument, checks } from './support/foundry-mock.mjs';
const { eq, done } = checks();
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f), callAll() {} };
CONFIG.statusEffects = [{ id: 'dead' }];
let renders = 0; ui.combat = { render: () => renders++ };
const S = await import('../module/helpers/tw-status.mjs');
S.registerUnitStatuses(); hooks.init.forEach(f => f());
const wait = (ms = 120) => new Promise(r => setTimeout(r, ms));

/** A 'Mech whose icons are documents of their own, as in Foundry. */
let n = 0;
const mech = () => {
  const a = new MockDocument({ type: 'mech', name: 'Mech', system: { conditions: {}, structure: {}, systemHits: {}, critSlots: {}, pilot: {} } });
  a.statuses = new Set();
  const effect = (id) => ({ id: `E${++n}`, statuses: new Set([id]), parent: a });
  const settle = () => { a.statuses = new Set(a.effects.flatMap(e => [...e.statuses])); };
  a.toggleStatusEffect = async (id, { active }) => { if (active) { const e = effect(id); a.effects.push(e); settle(); hooks.createActiveEffect.forEach(f => f(e)); } else await a.deleteEmbeddedDocuments('x', a.effects.filter(e => e.statuses.has(id)).map(e => e.id)); };
  a.deleteEmbeddedDocuments = async (_t, ids) => { const gone = a.effects.filter(e => ids.includes(e.id)); a.effects = a.effects.filter(e => !ids.includes(e.id)); settle(); gone.forEach(e => hooks.deleteActiveEffect.forEach(f => f(e))); };
  a.icons = () => a.effects.flatMap(e => [...e.statuses]).sort();
  a.effect = effect;
  return a;
};
const changed = (a) => hooks.updateActor.forEach(f => f(a, {}, {}, 'gm'));

{
  game.combat = { started: true, id: 'c', round: 1, combatants: [] };
  const a = mech();
  a.system.conditions.prone = true; a.flags = { 'mech-foundry': { psr: { reasons: [{ key: 'x', label: 'x' }] } } };
  changed(a); await wait();
  eq(a.icons(), ['mfPSR', 'mfProne'], 'down, with a roll to make');
  renders = 0;
  a.flags['mech-foundry'].psr = { reasons: [], round: 1 }; changed(a); await wait(250);
  eq([a.icons(), renders > 0], [['mfProne'], true], 'rolled: that icon goes, and the encounter tracker is redrawn');
  a.system.conditions.prone = false; changed(a); await wait();
  eq(a.icons(), [], 'stood up: so does the other');
}
{
  // The hook hands over a token's actor from before the change.
  const now = mech(), before = mech();
  before.system.conditions.prone = true;
  Object.assign(before, { isToken: true, token: { actor: now } });
  now.effects.push(now.effect('mfProne')); // its set of statuses doesn't know of it
  changed(before); await wait();
  eq(now.icons(), [], 'an old copy in the hook doesn’t keep the icon');
  const twice = mech(); twice.effects.push(twice.effect('mfProne'), twice.effect('mfProne')); twice.system.conditions.prone = true;
  changed(twice); await wait();
  eq(twice.icons(), ['mfProne'], 'one there twice is cut to one');
  const missed = mech(); missed.effects.push(missed.effect('mfPSR'));
  hooks.updateCombat.forEach(f => f({ combatants: [{ actor: missed }] }, { flags: { 'mech-foundry': { phase: 2 } } })); await wait(550);
  eq(missed.icons(), [], 'and the next phase puts right what was missed');
}
done('unit status');
