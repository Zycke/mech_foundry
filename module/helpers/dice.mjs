/**
 * Where the rules get their dice. (No imports, nothing of Foundry's needed: a battle can be worked out without it, see tools/fight.mjs.)
 *
 * - `rolled("2d6")` is a roll as Foundry makes them: { formula, total, dice: [{ results: [{ result }] }] }. On the battle map it is Foundry's own.
 * - While something is worked out inside `withDice(seeded(n), …)` every roll and every `chance()` comes from that source instead: the same number and the same start give the same
 *   battle, here and outside of Foundry.
 */
let source = null;

/** A source of dice that always gives the same ones for the same seed (sfc32). `used` counts them. */
export function seeded(seed) {
  let h = seed >>> 0;
  const mix = () => { h = (h + 0x9e3779b9) | 0; let t = h ^ (h >>> 16); t = Math.imul(t, 0x21f0aaad); t ^= t >>> 15; t = Math.imul(t, 0x735a2d97); return (t ^ (t >>> 15)) >>> 0; };
  let a = mix(), b = mix(), c = mix(), d = 1;
  const src = { seed: seed >>> 0, used: 0, next() { src.used++; const t = (((a + b) | 0) + d) | 0; d = (d + 1) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = ((c << 21) | (c >>> 11)) + t | 0; return (t >>> 0) / 4294967296; } };
  for (let i = 0; i < 12; i++) src.next();
  src.used = 0;
  return src;
}
/** A seed nobody chose. */
export const newSeed = () => Math.floor(Math.random() * 4294967296);

/** Roll a formula of dice and whole numbers ("2d6", "1d6 + 3") with a source. */
export function roll(formula, src) {
  const dice = [], text = String(formula).replace(/\s+/g, ''), terms = text.match(/[+-]*(?:\d*d\d+|\d+)/gi) ?? [];
  if (!terms.length || terms.join('').length !== text.length) throw new Error(`Can't roll "${formula}"`);
  let total = 0;
  for (const term of terms) {
    const sign = (term.match(/-/g) ?? []).length % 2 ? -1 : 1, m = /(\d*)d(\d+)$/i.exec(term);
    if (!m) { total += sign * Number(/\d+$/.exec(term)[0]); continue; }
    const results = Array.from({ length: m[1] === '' ? 1 : Number(m[1]) }, () => ({ result: 1 + Math.floor(src.next() * Number(m[2])), active: true }));
    dice.push({ number: results.length, faces: Number(m[2]), results });
    total += sign * results.reduce((t, r) => t + r.result, 0);
  }
  return { formula: String(formula), total, dice };
}

let plain = null;
/** Roll these dice: from the source at work, else Foundry's. */
export async function rolled(formula) { return source ? roll(formula, source) : globalThis.Roll ? new Roll(formula).evaluate() : roll(formula, plain ??= seeded(newSeed())); }
/** A number from 0 up to 1, where the rules leave something to chance without dice. */
export const chance = () => source ? source.next() : Math.random();
/** One of a list. */
export const anyOf = (list) => list[Math.floor(chance() * list.length)];
/** Work something out with the dice of `src`. (One at a time: what else rolls meanwhile on this client would take from it too.) */
export async function withDice(src, fn) { const was = source; source = src; try { return await fn(); } finally { source = was; } }
