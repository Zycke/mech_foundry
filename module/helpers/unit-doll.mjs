/**
 * Paper dolls: a unit's condition by location, as an SVG. Around the inside edge
 * of each location runs a band, its armor, which gets thinner and changes colour
 * as it is shot away; what the band encloses is the structure. Each location is
 * clipped to its own outline, so nothing runs into its neighbours. The numbers
 * only go to whoever may see them; for others the band has three widths.
 *
 * Levels (in words): sound (all its armor), worn, thin (under a third), breached (no armor
 * left, or structure damaged) and gone. A 'Mech is drawn from the front, its
 * right on the left; everything else from above.
 */
import { baTroopers } from "./tw-infantry.mjs";
import { locationGone } from "./tw-mech-locations.mjs";

const num = (v) => Number(v) || 0;
export const LEVELS = ['sound', 'worn', 'thin', 'breached', 'gone'];
export const LEVEL_LABEL = { sound: 'sound', worn: 'worn', thin: 'thin', breached: 'breached', gone: 'gone' };

/** How worn a location is, from its armor and structure ({ value, max }). */
export function levelOf(armor, structure = null, gone = false) {
  const a = num(armor?.value), am = num(armor?.max), s = num(structure?.value), sm = num(structure?.max);
  if (gone || (sm > 0 && s <= 0)) return 'gone';
  if (sm > 0 && s < sm) return 'breached';
  if (am <= 0) return 'sound'; // nothing to lose there
  return a <= 0 ? 'breached' : a / am < 1 / 3 ? 'thin' : a < am ? 'worn' : 'sound';
}

/** Armor alone: { level: 'full' | 'worn' | 'thin' | 'none', share } or null where there never was any. */
export function armorOf(armor) {
  const v = num(armor?.value), max = num(armor?.max);
  if (max <= 0) return null;
  const share = Math.max(0, Math.min(1, v / max));
  return { share, level: share <= 0 ? 'none' : share < 1 / 3 ? 'thin' : share < 1 ? 'worn' : 'full' };
}
/** Structure alone: 'sound' | 'damaged' | 'critical' (half or less) | 'gone'. */
export function structureOf(structure, gone = false) {
  const v = num(structure?.value), max = num(structure?.max);
  return gone || (max > 0 && v <= 0) ? 'gone' : max > 0 && v < max ? (v * 2 <= max ? 'critical' : 'damaged') : 'sound';
}

/* ------------------------------------------------------------------ */
/*  Shapes                                                              */
/* ------------------------------------------------------------------ */

const flip = (points, w = 200) => points.split(' ').map(p => { const [x, y] = p.split(','); return `${w - x},${y}`; }).join(' ');
const MECH = {
  head: '86,5 114,5 121,20 113,36 87,36 79,20', ct: '83,40 117,40 123,62 116,111 84,111 77,62', rt: '43,33 79,40 73,62 80,107 54,99 39,64',
  ra: '12,41 38,35 35,66 42,94 38,150 10,150 7,94 3,66', rl: '56,104 97,116 95,155 92,193 97,223 43,223 50,193 43,155'
};
Object.assign(MECH, { lt: flip(MECH.rt), la: flip(MECH.ra), ll: flip(MECH.rl) });
const PROTO = {
  head: '86,16 114,16 118,36 82,36', torso: '66,42 134,42 126,112 74,112', ra: '38,48 60,44 66,104 52,140 34,136', la: '162,48 140,44 134,104 148,140 166,136',
  legs: '74,118 126,118 142,218 112,218 100,150 88,218 58,218', mainGun: '150,8 164,8 164,44 150,44'
};
const VEHICLE = {
  front: '52,14 148,14 136,58 64,58', left: '46,20 58,64 58,166 46,210 30,196 30,34', right: '154,20 142,64 142,166 154,210 170,196 170,34', rear: '64,172 136,172 148,216 52,216',
  turret: '84,78 116,78 126,92 126,124 114,136 86,136 74,124 74,92', rotor: '96,30 104,30 104,108 182,108 182,116 104,116 104,194 96,194 96,116 18,116 18,108 96,108', core: '64,64 136,64 136,166 64,166'
};
const FIGHTER = {
  nose: '100,6 114,34 118,78 82,78 86,34', leftWing: '78,84 78,150 16,176 10,152 58,104', rightWing: '122,84 122,150 184,176 190,152 142,104',
  aft: '82,160 118,160 132,218 68,218', core: '84,84 116,84 116,154 84,154'
};
const SHIP = {
  nose: '100,8 138,24 150,58 50,58 62,24', left: '46,64 62,64 62,134 38,134 34,98', right: '154,64 138,64 138,134 162,134 166,98', aftLeft: '38,140 62,140 74,192 56,200', aftRight: '162,140 138,140 126,192 144,200',
  aft: '80,176 120,176 134,218 66,218', core: '68,64 132,64 132,134 120,170 80,170 68,134'
};
const LABELS = {
  mech: { head: 'Head', ct: 'Center torso', lt: 'Left torso', rt: 'Right torso', la: 'Left arm', ra: 'Right arm', ll: 'Left leg', rl: 'Right leg', ctRear: 'Center torso (rear)', ltRear: 'Left torso (rear)', rtRear: 'Right torso (rear)' },
  proto: { head: 'Head', torso: 'Torso', ra: 'Right arm', la: 'Left arm', legs: 'Legs', mainGun: 'Main gun' },
  vehicle: { front: 'Front', left: 'Left side', right: 'Right side', rear: 'Rear', turret: 'Turret', rotor: 'Rotor', core: 'Structure' },
  aero: { nose: 'Nose', leftWing: 'Left wing', rightWing: 'Right wing', aft: 'Aft', core: 'Structural integrity' },
  ship: { nose: 'Nose', left: 'Left side', right: 'Right side', aftLeft: 'Aft left', aftRight: 'Aft right', aft: 'Aft', core: 'Structural integrity' }
};

/**
 * A unit's doll: { kind, parts: [{ key, label, level, points, armor, structure }], rear: [parts] or null,
 * troopers: [level] or null }; null for an actor that has none.
 */
export function unitDoll(actor) {
  const s = actor?.system ?? {};
  const make = (kind, shape, keys, st = () => null, gone = () => false) => keys.map(key => {
    const armor = key === 'core' ? null : s.armor?.[key] ?? null, structure = st(key);
    return { key, label: LABELS[kind][key], points: shape[key], armor, structure, level: levelOf(armor, structure, gone(key)), band: armorOf(armor), inside: structureOf(structure, gone(key)) };
  });
  switch (actor?.type) {
    case 'mech': {
      const parts = make('mech', MECH, ['head', 'ct', 'rt', 'lt', 'ra', 'la', 'rl', 'll'], (k) => s.structure?.[k], (k) => locationGone(actor, k));
      const rear = ['ct', 'lt', 'rt'].map(k => {
        const armor = s.armor?.[`${k}Rear`] ?? null, front = parts.find(p => p.key === k);
        // Seen from behind its left is on the left.
        return { key: `${k}Rear`, label: LABELS.mech[`${k}Rear`], points: flip(MECH[k]), armor, structure: s.structure?.[k] ?? null, level: front.level === 'gone' ? 'gone' : levelOf(armor), band: armorOf(armor), inside: front.inside };
      });
      return { kind: 'mech', parts, rear, troopers: null };
    }
    case 'protomech': return { kind: 'proto', parts: make('proto', PROTO, ['head', 'torso', 'ra', 'la', 'legs', ...(num(s.structure?.mainGun?.max) ? ['mainGun'] : [])], (k) => s.structure?.[k]), rear: null, troopers: null };
    case 'ground_vehicle': {
      const vtol = s.movementType === 'vtol';
      return { kind: 'vehicle', rear: null, troopers: null,
        parts: make('vehicle', VEHICLE, ['core', 'front', 'left', 'right', 'rear', ...(s.hasTurret ? ['turret'] : []), ...(vtol ? ['rotor'] : [])], (k) => k === 'core' ? s.structure : null) };
    }
    case 'aerospace_fighter': case 'small_craft':
      return { kind: 'aero', parts: make('aero', FIGHTER, ['core', 'nose', 'leftWing', 'rightWing', 'aft'], (k) => k === 'core' ? s.structuralIntegrity : null), rear: null, troopers: null };
    case 'naval_ship':
      return { kind: 'ship', parts: make('ship', SHIP, ['core', 'nose', 'left', 'right', 'aftLeft', 'aftRight', 'aft'].filter(k => k === 'core' || num(s.armor?.[k]?.max) > 0), (k) => k === 'core' ? s.structuralIntegrity : null), rear: null, troopers: null };
    case 'battle_armor': return { kind: 'troops', parts: [], rear: null, troopers: baTroopers(actor).map(t => !t.alive ? 'gone' : num(t.damage) > 0 ? 'worn' : 'sound'),
      // (the last point of damage a trooper can take is the trooper)
      suits: baTroopers(actor).map(t => t.alive ? armorOf({ value: t.armor, max: t.capacity - 1 }) : null) };
    case 'infantry': {
      const max = Math.min(40, num(s.troopers?.max)), left = Math.min(max, num(s.troopers?.value));
      return { kind: 'troops', people: true, parts: [], rear: null, troopers: Array.from({ length: max }, (_, i) => i < left ? 'sound' : 'gone') };
    }
  }
  return null;
}

/** A platoon's strength as seen from outside: in quarters, { shown, words }. */
function strengthOf(troopers) {
  const n = troopers.length, left = troopers.filter(l => l !== 'gone').length, quarters = left ? Math.ceil(left * 4 / n) : 0;
  return { shown: left === n ? n : Math.round(n * quarters / 4) - (quarters === 4 ? Math.round(n / 8) : 0), words: left === n ? '' : ['Wiped out', 'Nearly wiped out', 'Around half strength', 'Understrength', 'A few losses'][quarters] };
}

/** What is wrong with it, worst first: ["Left arm gone", "Left torso breached"]. `numbers`: may the reader count a platoon? */
export function worstOf(doll, n = 3, { numbers = true } = {}) {
  if (!doll) return [];
  if (doll.people && !numbers) return [strengthOf(doll.troopers).words].filter(Boolean);
  if (doll.troopers) { const left = doll.troopers.filter(l => l !== 'gone').length; return left < doll.troopers.length ? [`${left} of ${doll.troopers.length} left`] : []; }
  return [...doll.parts, ...(doll.rear ?? [])].filter(p => ['gone', 'breached', 'thin'].includes(p.level) && !(p.key.endsWith('Rear') && p.level === 'gone'))
    .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level)).slice(0, n).map(p => `${p.label} ${p.key === 'core' && p.level === 'breached' ? 'damaged' : LEVEL_LABEL[p.level]}`);
}

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Width of a full band, in the drawing's units; narrow places get less. */
const BAND = { default: 7.5, head: 6.5, mainGun: 3.5, rotor: 2.2, turret: 7 };
/** How wide a band is drawn: by the exact share for those who may know it, else by its level. */
const widthOf = (band, full, exact) => !band || band.level === 'none' ? 0 : full * (exact ? 0.3 + 0.7 * band.share : { full: 1, worn: 0.65, thin: 0.35 }[band.level]);

/** A platoon: a figure for each trooper, seven to a squad line, the fallen as outlines, and the count. Without `numbers` only to the nearest quarter. */
function platoonSVG(all, numbers) {
  const seen = numbers ? null : strengthOf(all), troopers = seen ? all.map((_, i) => i < seen.shown ? 'sound' : 'gone') : all, n = troopers.length, left = troopers.filter(l => l !== 'gone').length, cols = n > 28 ? 10 : 7, gap = 200 / cols, rows = Math.max(1, Math.ceil(n / cols)), high = gap * 1.45, h = rows * high + (numbers ? 34 : 6);
  const k = gap / 28, figures = troopers.map((l, i) => {
    const x = gap * (i % cols + 0.5), y = Math.floor(i / cols) * high + 2;
    return `<g class="mf-p-${l === 'gone' ? 'gone' : 'up'}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${k.toFixed(3)})"><circle cx="0" cy="7" r="5.5"></circle><path d="M-9 34V21a7 7 0 0 1 7 -7h4a7 7 0 0 1 7 7v13z"></path></g>`;
  }).join('');
  const level = left === n ? 'full' : left * 3 >= n * 2 ? 'worn' : left * 3 >= n ? 'thin' : 'low';
  return `<svg class="mf-doll" viewBox="0 0 200 ${h.toFixed(0)}" role="img" aria-label="${numbers ? `${left} of ${n} troopers left` : seen.words || 'Full strength'}">${figures}${numbers ? `<text class="mf-p-count ${level}" x="100" y="${(h - 7).toFixed(0)}" text-anchor="middle">${left} / ${n}</text>` : ''}</svg>`;
}

let ids = 0; // clip paths need names of their own on the page

/**
 * The doll as SVG markup. `numbers`: name armor and structure points in the
 * tooltips and draw the bands to scale; without them only how worn each place
 * is. `rear`: a 'Mech's three rear torsos, close up.
 */
export function dollSVG(doll, { numbers = false, rear = false } = {}) {
  if (!doll) return '';
  if (doll.troopers) {
    if (doll.people) return platoonSVG(doll.troopers, numbers);
    const n = doll.troopers.length, cols = n > 12 ? 7 : n > 6 ? 4 : Math.max(2, Math.ceil(n / 2)), gap = 200 / cols, r = Math.min(26, gap * 0.4);
    const dots = doll.troopers.map((l, i) => {
      const x = gap * (i % cols + 0.5), y = 40 + Math.floor(i / cols) * gap, band = doll.suits?.[i], full = r * 0.36, w = widthOf(band, full, numbers);
      return `<circle class="mf-s-${l === 'gone' ? 'gone' : 'sound'}" cx="${x}" cy="${y}" r="${r}"></circle>${band ? `<circle class="mf-d-track" cx="${x}" cy="${y}" r="${r - full / 2}" stroke-width="${full}"></circle>` : ''}${w ? `<circle class="mf-a-${band.level}" cx="${x}" cy="${y}" r="${r - w / 2}" stroke-width="${w}"></circle>` : ''}`;
    }).join('');
    return `<svg class="mf-doll" viewBox="0 0 200 ${Math.max(80, 40 + Math.ceil(n / cols) * gap)}" role="img" aria-label="${doll.troopers.filter(l => l !== 'gone').length} of ${n} troopers left">${dots}</svg>`;
  }
  const draw = (p) => {
    const words = { armor: { full: 'armor intact', worn: 'armor worn', thin: 'armor thin', none: 'no armor left' }[p.band?.level], inside: { sound: 'structure intact', damaged: 'structure damaged', critical: 'structure critical', gone: 'destroyed' }[p.inside] };
    const tip = p.inside === 'gone' ? 'destroyed' : numbers ? [p.armor ? `armor ${num(p.armor.value)}/${num(p.armor.max)}` : '', p.structure ? `structure ${num(p.structure.value)}/${num(p.structure.max)}` : ''].filter(Boolean).join(', ') : [words.armor, words.inside].filter(Boolean).join(', ');
    const title = `<title>${esc(p.label)}: ${esc(tip)}</title>`, xy = p.points.split(' '), id = `mf-clip-${++ids}`;
    if (p.inside === 'gone') return `<g><polygon class="mf-s-gone" points="${p.points}"></polygon><path class="mf-d-cross" d="M${xy[0].replace(',', ' ')}L${xy[xy.length >> 1].replace(',', ' ')}"></path>${title}</g>`;
    // Strokes run along the outline and are cut off at it, so half their width shows: inside.
    const full = BAND[p.key] ?? BAND.default, w = widthOf(p.band, full, numbers), line = (cls, width) => `<polygon class="${cls}" points="${p.points}" stroke-width="${(width * 2).toFixed(1)}"></polygon>`;
    return `<g><clipPath id="${id}"><polygon points="${p.points}"></polygon></clipPath><g clip-path="url(#${id})"><polygon class="mf-s-${p.inside}" points="${p.points}"></polygon>${p.band ? line('mf-d-track', full + 1.6) : ''}${w ? line(`mf-a-${p.band.level}`, w) : ''}</g>${title}</g>`;
  };
  const list = rear ? doll.rear ?? [] : doll.parts;
  return `<svg class="mf-doll" viewBox="${rear ? '40 30 120 84' : '0 0 200 228'}" role="img" aria-label="${esc(worstOf(doll, 9).join(', ') || 'Undamaged')}">${list.map(draw).join('')}</svg>`;
}
