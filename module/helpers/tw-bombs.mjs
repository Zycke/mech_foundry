/** Bombs under the wings of fighters and small craft. (No imports: everything may use it.) */
const num = (v) => Number(v) || 0;

/** The kinds of bombs (Total Warfare p. 246): the sheet's fields for those it carries and those it is loaded with, and what they are called in the stores. */
export const BOMB_KINDS = [
  { key: 'he', field: 'bombs', load: 'bombLoad', label: 'High explosive', short: 'bomb', item: 'Bomb', tip: '10 damage to all in the hex' },
  { key: 'cluster', field: 'clusterBombs', load: 'clusterLoad', label: 'Cluster', short: 'cluster bomb', item: 'Cluster Bomb', tip: '5 damage to all in the hex and in the six around it' },
  { key: 'laser', field: 'laserBombs', load: 'laserLoad', label: 'Laser-guided', short: 'laser-guided bomb', item: 'Laser-Guided Bomb', tip: '10 damage to all in the hex; 2 easier to hit with if somebody in it is marked by TAG this turn' }
];
/** The bombs of a sheet: { he, cluster, laser }, and how many in all. */
export const bombsHeld = (sys) => Object.fromEntries(BOMB_KINDS.map(k => [k.key, Math.max(0, num(sys?.[k.field]))]));
export const bombCount = (sys) => BOMB_KINDS.reduce((t, k) => t + Math.max(0, num(sys?.[k.field])), 0);
/** Of those held, the ones that go: `want` is a number (high explosive first) or { he, cluster, laser }; no more than `most` in all. */
export function takeBombs(held, want, most = Infinity) {
  const out = { he: 0, cluster: 0, laser: 0 };
  let left = Math.min(most, typeof want === 'object' && want ? Infinity : num(want));
  for (const { key } of BOMB_KINDS) { const n = Math.max(0, Math.min(left, num(held[key]), typeof want === 'object' && want ? Math.trunc(num(want[key])) : Infinity)); out[key] = n; left -= n; }
  return out;
}
/** What to write once these are gone; they are what it is re-armed with. */
export const bombWrite = (sys, gone) => Object.assign({}, ...BOMB_KINDS.filter(k => num(gone[k.key]) > 0).map(k => ({ [`system.${k.field}`]: Math.max(0, num(sys[k.field]) - num(gone[k.key])), [`system.${k.load}`]: Math.max(num(sys[k.load]), num(sys[k.field])) })));
/** "2 bombs, 1 cluster bomb", or ''. */
export const bombText = (n) => BOMB_KINDS.filter(k => num(n[k.key]) > 0).map(k => `${num(n[k.key])} ${k.short}${num(n[k.key]) === 1 ? '' : 's'}`).join(', ');
