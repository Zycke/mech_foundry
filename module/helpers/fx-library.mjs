/**
 * Which of JB2A's animations each weapon gets, and how they are laid out: lasers as laser shots, missiles as missiles, autocannon as tracers … (tw-animate.mjs plays them on a scene, apps/air-fx.mjs on
 * the air and space map).
 *
 * - The names are those of JB2A's free library ("JB2A - Free Content"); the Patreon library has them too. Nothing of it is in this system: a look with no clip to be found is skipped.
 * - JB2A has most of them in five lengths, made for squares of five feet. Ours are picked by hexes, so that a shot looks the same on any scale of map: Sequencer alone would go by the grid, and on a map
 *   in metres always stretch the longest, as thin as a hair.
 * - `land`: when the shot arrives in each of those lengths, in ms. The hit is shown then.
 */
const num = (v) => Number(v) || 0;

/** The lengths: their key, and how many squares of 200 pixels lie between the two ends. */
const LENGTHS = [["05ft", 1], ["15ft", 3], ["30ft", 6], ["60ft", 12], ["90ft", 18]];
/** Squares to a hex: how large everything is drawn. */
const SQUARES = 1.5;

const LASER = [240, 300, 350, 520, 700], TRACER = [290, 350, 450, 600, 790], SHELL = [400, 430, 460, 460, 460], ROCKET = [500, 640, 900, 1350, 1800], BALL = [500, 720, 1100, 1700, 2350], BOLT = [700, 750, 780, 900, 1050];
const laser = (color, more = {}) => ({ fly: [`jb2a.lasershot.${color}`, "jb2a.lasershot"], hit: ["jb2a.impact.007.orange", "jb2a.impact.orange"], land: LASER, hitSize: 0.8, ...more });
/**
 * The looks. `fly`, `hit`: clips, the first there is counts. `thick`: how large the shot is drawn. `burst`: shots drawn for one; `gap`: ms between them. `cut`: ms after which a long clip ends. `pad`: pixels before and after
 * the shot in the clip, where the library doesn't say. `hitSize`: of the hit, in hexes.
 */
export const LOOKS = {
  laserSmall: laser("red", { thick: 0.8, hitSize: 0.6 }),
  laserMedium: laser("green"),
  laserLarge: laser("blue", { thick: 1.5, hitSize: 1 }),
  laserHeavy: laser("orange", { thick: 1.6, hitSize: 1.1 }),
  pulseSmall: laser("red", { thick: 0.7, burst: 3, gap: 90, hitSize: 0.5 }),
  pulseMedium: laser("green", { thick: 0.9, burst: 3, gap: 90, hitSize: 0.6 }),
  pulseLarge: laser("blue", { thick: 1.3, burst: 3, gap: 90, hitSize: 0.8 }),
  laserNaval: laser("red", { thick: 2.6, burst: 2, gap: 140, hit: ["jb2a.explosion.01.orange"], hitSize: 1.6 }),
  ppc: { fly: ["jb2a.chain_lightning.primary.blue", "jb2a.chain_lightning.primary"], hit: ["jb2a.impact.011.blue", "jb2a.impact.blue"], land: 550, thick: 1.1, hitSize: 1.2 },
  ppcNaval: { fly: ["jb2a.chain_lightning.primary.blue", "jb2a.chain_lightning.primary"], hit: ["jb2a.explosion.02.blue", "jb2a.impact.011.blue"], land: 550, thick: 2.4, hitSize: 2 },
  taser: { fly: ["jb2a.witch_bolt.blue", "jb2a.witch_bolt"], hit: ["jb2a.static_electricity.03.blue", "jb2a.static_electricity"], land: 250, cut: 1300, thick: 0.8, hitSize: 1 },
  flamer: { fly: ["jb2a.fire_jet.orange", "jb2a.fire_jet"], hit: ["jb2a.impact.fire.01.orange", "jb2a.impact.fire.01"], land: 650, cut: 1900, pad: [20, 130], thick: 0.9, hitSize: 1 },
  plasma: { fly: ["jb2a.fire_bolt.orange", "jb2a.fire_bolt"], hit: ["jb2a.explosion.01.orange"], land: BOLT, thick: 1.2, hitSize: 1 },
  machineGun: { fly: ["jb2a.bullet.01.orange", "jb2a.bullet.01"], hit: ["jb2a.impact.005.orange"], land: TRACER, thick: 0.6, burst: 6, gap: 70, hitSize: 0.35 },
  smallArms: { fly: ["jb2a.bullet.01.orange", "jb2a.bullet.01"], hit: ["jb2a.impact.005.orange"], land: TRACER, thick: 0.4, burst: 8, gap: 60, hitSize: 0.25 },
  cannonLight: { fly: ["jb2a.bullet.01.orange", "jb2a.bullet.01"], hit: ["jb2a.impact.005.orange"], land: TRACER, thick: 0.9, burst: 4, gap: 90, hitSize: 0.5 },
  cannon: { fly: ["jb2a.bullet.02.orange", "jb2a.bullet.02"], hit: ["jb2a.impact.005.orange"], land: SHELL, thick: 1, burst: 3, gap: 110, hitSize: 0.7 },
  cannonHeavy: { fly: ["jb2a.bullet.02.orange", "jb2a.bullet.02"], hit: ["jb2a.explosion.01.orange"], land: SHELL, thick: 1.6, burst: 3, gap: 130, hitSize: 1 },
  pellets: { fly: ["jb2a.bullet.01.orange", "jb2a.bullet.01"], hit: ["jb2a.impact.005.orange"], land: TRACER, thick: 0.6, gap: 15, hitSize: 0.35 },
  cannonNaval: { fly: ["jb2a.bullet.02.orange", "jb2a.bullet.02"], hit: ["jb2a.explosion.01.orange"], land: SHELL, thick: 2.4, burst: 4, gap: 130, hitSize: 1.5 },
  gauss: { fly: ["jb2a.bullet.Snipe.blue", "jb2a.bullet.Snipe"], hit: ["jb2a.impact.010.orange", "jb2a.impact.orange"], land: 220, thick: 1, hitSize: 1 },
  gaussSmall: { fly: ["jb2a.bullet.03.blue", "jb2a.bullet.03"], hit: ["jb2a.impact.005.orange"], land: [500, 560, 620, 700, 760], thick: 0.7, hitSize: 0.4 },
  gaussHeavy: { fly: ["jb2a.bullet.Snipe.blue", "jb2a.bullet.Snipe"], hit: ["jb2a.explosion.01.orange"], land: 220, thick: 1.7, hitSize: 1.3 },
  gaussNaval: { fly: ["jb2a.bullet.Snipe.blue", "jb2a.bullet.Snipe"], hit: ["jb2a.explosion.03.blueyellow", "jb2a.explosion.01.orange"], land: 220, thick: 2.6, hitSize: 2 },
  missile: { fly: ["jb2a.throwable.launch.missile.01.blue", "jb2a.throwable.launch.missile"], hit: ["jb2a.explosion.01.orange"], land: ROCKET, thick: 0.6, gap: 45, hitSize: 0.55 },
  missileLarge: { fly: ["jb2a.throwable.launch.missile.01.blue", "jb2a.throwable.launch.missile"], hit: ["jb2a.explosion.01.orange"], land: ROCKET, thick: 1.3, hitSize: 1.3 },
  missileNaval: { fly: ["jb2a.throwable.launch.missile.01.blue", "jb2a.throwable.launch.missile"], hit: ["jb2a.fireball.explosion.orange", "jb2a.explosion.01.orange"], land: ROCKET, thick: 2.2, hitSize: 2.2 },
  shell: { fly: ["jb2a.throwable.launch.cannon_ball.01.black", "jb2a.throwable.launch.cannon_ball"], hit: ["jb2a.explosion.01.orange"], land: BALL, thick: 1, hitSize: 1.3 },
  blast: { fly: [], hit: ["jb2a.fireball.explosion.orange", "jb2a.explosion.01.orange"], land: 0, hitSize: 1.6 },
  blow: { fly: ["jb2a.unarmed_strike.physical.01.blue", "jb2a.unarmed_strike.physical"], hit: ["jb2a.impact.005.orange"], land: 700, pad: [300, 300], thick: 1, hitSize: 0.9 },
  blade: { fly: ["jb2a.melee_generic.slash.01.orange", "jb2a.melee_generic.slash"], hit: ["jb2a.impact.005.orange"], land: 300, pad: [300, 300], thick: 1, hitSize: 0.9 },
  ram: { fly: [], hit: ["jb2a.explosion.01.orange"], land: 0, hitSize: 1.6 }
};

/** What a weapon is, by its name: the first that fits. */
const KINDS = [
  // Aboard ships.
  [/naval laser|\bnl ?\d|sub-?capital laser|\bscl\b/i, "laserNaval"], [/naval ppc|\bnppc/i, "ppcNaval"], [/naval gauss|\bn-?gauss|mass driver/i, "gaussNaval"], [/naval auto|\bnac\b|sub-?capital cannon|\bscc\b/i, "cannonNaval"],
  [/capital missile|tele-?op|barracuda|killer ?whale|white ?shark|kraken|manta ?ray|piranha|stingray|swordfish|\bar ?10\b|cruise missile|screen launch/i, "missileNaval"],
  // What its name could be mistaken for comes before the rest.
  [/arrow iv|thunderbolt|\bthb\b|i?narc|fusillade|sensor launch/i, "missileLarge"],
  [/taser|tsemp/i, "taser"], [/plasma/i, "plasma"], [/\bppc\b|particle/i, "ppc"], [/flamer|fire extinguisher|fluid gun|inferno/i, "flamer"],
  [/\bhag\b|hyper-?assault/i, "gaussSmall"], [/ap gauss|anti-?personnel|magshot|king david|\bdavid\b|tsunami|grand mauler/i, "gaussSmall"], [/heavy gauss/i, "gaussHeavy"], [/gauss/i, "gauss"],
  [/laser ams|\btag\b/i, "laserSmall"],
  [/(x-?)?pulse.*laser|laser.*pulse|\bvsp\b/i, (n) => /large/i.test(n) ? "pulseLarge" : /medium/i.test(n) ? "pulseMedium" : "pulseSmall"],
  [/laser|blazer/i, (n) => /heavy|bombast|hyper|binary|blazer/i.test(n) ? "laserHeavy" : /large/i.test(n) ? "laserLarge" : /small|micro/i.test(n) ? "laserSmall" : "laserMedium"],
  [/thumper|sniper|long tom|mortar|grenade|artillery|pop-?up mine|bomb rack|\bbomb/i, "shell"],
  [/machine gun|\bmg\b|bearhunter|needler|nail|rivet|anti-?missile|\bams\b|point defense|[bm]-?pod/i, "machineGun"],
  [/\b[ls]r[mt]|\bmrm|\bmml|\batm|rocket|missile|torpedo/i, "missile"],
  [/\blb ?\d+|lb-?x/i, "pellets"],
  [/\b(ac|hvac|uac|rac)\/?|auto-?cannon|recoilless|rifle \(cannon|^(light|medium|heavy) rifle$/i, (n) => { const size = num(/(\d+)/.exec(n.replace(/^\d+\s*[×x]\s*/, ""))?.[1]); return /rotary|\brac/i.test(n) ? "cannonLight" : size >= 10 || /heavy/i.test(n) ? "cannonHeavy" : size >= 5 || /medium/i.test(n) ? "cannon" : "cannonLight"; }],
  [/platoon|rifle|small arms|support/i, "smallArms"]
];
/** The look of a weapon: a key of LOOKS. What has no name that says anything fires like an autocannon. */
export function lookOf(weapon) {
  const name = String(weapon?.name ?? "");
  if (weapon?.flame) return "flamer";
  // (an LB-X fires slugs too: a single shell)
  if (/^platoon|platoon$/i.test(name)) { const t = `${name} ${weapon.ciType?.type ?? weapon.ciType ?? ""}`; return /laser/i.test(t) ? "pulseSmall" : /[sl]rm/i.test(t) ? "missile" : "smallArms"; }
  for (const [re, kind] of KINDS) if (re.test(name)) return typeof kind === "function" ? kind(name) : kind;
  return "cannon";
}
/** What the system shows for it, in words (for the unit sheets). */
export const LOOK_NAMES = { laser: "laser", pulse: "pulse laser", ppc: "lightning", taser: "arc", flamer: "fire", plasma: "plasma bolt", machineGun: "tracers", smallArms: "small arms", cannon: "tracers", pellets: "pellets", gauss: "slug", missile: "missiles", shell: "shell" };
export const lookName = (weapon) => { const k = lookOf(weapon); return LOOK_NAMES[k] ?? LOOK_NAMES[k.replace(/(Small|Medium|Large|Heavy|Light|Naval)$/, "")] ?? "tracers"; };

/* ---------------- The clips themselves ---------------- */

const database = () => globalThis.Sequencer?.Database;
/** A clip of a library by its path: { file (a url, or one for each length), template }, or null when nobody has it. With several under the path one at random. */
export function clipOf(path) {
  const db = database();
  if (!db?.entryExists || !path) return null;
  try {
    if (!db.entryExists(path)) return null;
    const found = db.getEntry(path, { softFail: true }), one = Array.isArray(found) ? found[Math.floor(Math.random() * found.length)] : found;
    return one?.file ? { file: one.file, template: one.template ?? null } : null;
  } catch { return null; }
}
const firstOf = (paths) => { for (const p of paths ?? []) { const c = clipOf(p); if (c) return c; } return null; };
const any = (v) => Array.isArray(v) ? v[Math.floor(Math.random() * v.length)] : v;
/** The first of these clips there is, as a url, or null. */
export const clipUrl = (paths) => { const c = firstOf(paths); return c ? any(typeof c.file === "string" || Array.isArray(c.file) ? c.file : Object.values(c.file)[0]) : null; };
/** Is there a library to play from? */
export const libraryThere = () => !!firstOf(LOOKS.laserMedium.fly) || !!firstOf(LOOKS.missile.fly);

/** One clip of a shot over so many hexes: { url, start, end (pixels before and after the shot), at (the length it has, 0–4) }, or null. */
export function flightClip(source, hexes, { thick = 1, pad = null } = {}) {
  const clip = typeof source === "string" ? clipOf(source) : source;
  if (!clip) return null;
  const [start, end] = pad ?? [clip.template?.[1] ?? 0, clip.template?.[2] ?? 0];
  if (typeof clip.file === "string" || Array.isArray(clip.file)) return { url: any(clip.file), start, end, at: 2 };
  const want = Math.log(Math.max(0.2, hexes * SQUARES / thick)), best = LENGTHS.map(([key, n], i) => ({ i, url: any(clip.file[key]), off: Math.abs(Math.log(n) - want) })).filter(x => x.url).sort((a, b) => a.off - b.off)[0];
  return best ? { url: best.url, start, end, at: best.i } : null;
}
/** Everything about a weapon's shot over so many hexes: { kind, url, start, end, land, cut, hitUrl, hitSize, burst, gap }. `url` is null for what has no flight; null when the library has nothing of it. */
export function shotLook(weapon, hexes, kind = lookOf(weapon)) {
  const look = LOOKS[kind] ?? LOOKS.cannon, clip = look.fly.length ? flightClip(firstOf(look.fly), hexes, look) : null, hitUrl = clipUrl(look.hit);
  if (!clip && (look.fly.length || !hitUrl)) return null;
  return { kind, url: clip?.url ?? null, start: clip?.start ?? 0, end: clip?.end ?? 0, land: Array.isArray(look.land) ? look.land[clip?.at ?? 2] : look.land, cut: look.cut ?? 0, hitUrl, hitSize: look.hitSize ?? 1, burst: look.burst ?? 1, gap: look.gap ?? 60 };
}
