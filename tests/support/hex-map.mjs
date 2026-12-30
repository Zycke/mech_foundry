/**
 * A map to fight on in tests: a gridless metric scene of 100 px hexes (30 m), terrain
 * regions laid on it in hex columns and rows, and units with tokens.
 * Import foundry-mock.mjs first.
 */
import { MockDocument, dice, messages, templateData, warnings } from './foundry-mock.mjs';

export const HEX = 100;
export const L = (v, max = v) => ({ value: v, max });
export const scene = { id: 's', grid: { units: 'm', size: 10, distance: 3 }, regions: [], tokens: [] };
const measurePath = (p) => ({ distance: p.slice(1).reduce((t, b, i) => t + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0) * 0.3 });
globalThis.canvas = { scene, ready: true, grid: { size: 10, distance: 3, units: 'm', measurePath }, dimensions: { distancePixels: 10 / 3 }, tokens: { controlled: [], placeables: [] } };
CONFIG.statusEffects = [];
let n = 0;

/** Lay terrain over columns x0–x1 and rows y0–y1 (hexes). */
export function region(x0, y0, x1, y1, system) {
  const has = (p) => p.x >= x0 * HEX - HEX / 2 && p.x < x1 * HEX + HEX / 2 && p.y >= y0 * HEX - HEX / 2 && p.y < y1 * HEX + HEX / 2;
  const r = { name: system.terrain, polygonTree: { testPoint: has }, behaviors: [{ type: 'mech-foundry.terrain', uuid: `R${++n}`, system }] };
  scene.regions.push(r);
  return r;
}
export function unit(type, system = {}, name = type) {
  const base = templateData('Actor', type);
  if (type === 'mech' || type === 'ground_vehicle') for (const k of Object.keys(base.armor)) base.armor[k] = L(40);
  if (type === 'mech') for (const k of Object.keys(base.structure)) base.structure[k] = L(20);
  if (type === 'ground_vehicle') base.structure = L(30);
  return new MockDocument({ type, name, statuses: new Set(), system: { ...base, tonnage: 50, ...system } });
}
/** Put a unit's token on a hex; `rotation` 0 faces up the map. */
export function place(actor, x, y, { elevation = 0, rotation = 0, disposition = 1 } = {}) {
  const doc = new MockDocument({ documentName: 'Token', id: `t${++n}`, uuid: `Scene.s.Token.t${n}`, actor, name: actor.name, parent: scene, width: 1, height: 1, x: x * HEX - 5, y: y * HEX - 5, rotation, elevation, disposition });
  const token = { document: doc, actor, name: actor.name, get center() { return { x: doc.x + 5, y: doc.y + 5 }; } };
  actor.getActiveTokens = () => [token];
  scene.tokens.push(doc);
  canvas.tokens.placeables.push(token);
  return token;
}
/** A running combat in a phase; without one, none. */
export function combat(phaseName = 'Movement', { round = 1, phase = 0 } = {}) {
  game.combat = phaseName ? { id: 'C', round, started: true, scene, phaseName, combatants: [], getFlag: (_s, k) => k === 'phase' ? phase : null } : null;
}
export function clear(phaseName = 'Movement') {
  scene.tokens = []; scene.regions = []; canvas.tokens.placeables.length = 0;
  dice.length = 0; messages.length = 0; warnings.length = 0;
  combat(phaseName);
}
