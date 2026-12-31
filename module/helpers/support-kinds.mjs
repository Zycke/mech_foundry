/** The kinds of equipment that serve a whole force, and reading them from unit files (see support-gear.mjs). Imports nothing: the importer uses it. */
const num = (v) => Math.max(0, Math.trunc(Number(v) || 0));
/** Each kind: `label` / `plural`, what it is called in files, and what it does in a few words. */
export const SUPPORT = [
  { key: 'kitchen', label: 'Field kitchen', plural: 'Field kitchens', match: /field\s*kitchen/i, does: 'Feeds 150 troops: 1 fatigue less a week' },
  { key: 'theaters', label: 'MASH theater', plural: 'MASH theaters', match: /\bmash\b|^(is|cl)?mash/i, does: 'A medical team each, where it is based' },
  { key: 'fieldBase', label: 'Mobile field base', plural: 'Mobile field bases', match: /mobile\s*field\s*base/i, does: 'A field workshop where it is based, and salvage 2 easier' },
  { key: 'paramedic', label: 'Paramedic equipment', plural: 'Paramedic equipment', match: /paramedic/i, does: 'Finding the wounded is 1 easier, for 10 people' },
  { key: 'arm', label: 'Salvage arm or lift hoist', plural: 'Salvage arms or lift hoists', match: /^(is|cl)?\s*salvage\s*arm|lift\s*hoist/i, does: 'Salvage 1 easier' }
];
const none = () => Object.fromEntries(SUPPORT.map(s => [s.key, 0]));
export const isSupport = (name) => SUPPORT.some(s => s.match.test(String(name ?? '')));

/** From the equipment lines of a unit file ("MASH Equipment:SIZE:5.0"). */
export function readSupport(lines) {
  const out = none();
  for (const line of lines ?? []) { const s = SUPPORT.find(x => x.match.test(String(line).replace(/^(\([RB]\)\s*)+/, ''))); if (s) out[s.key] += s.key === 'theaters' ? num(/SIZE:([\d.]+)/i.exec(line)?.[1]) || 1 : 1; }
  return out;
}
/** All equipment lines of a parsed file. */
export const equipmentLines = (blocks) => Object.entries(blocks).filter(([k]) => /Equipment$/.test(k)).flatMap(([, v]) => v ?? []);
