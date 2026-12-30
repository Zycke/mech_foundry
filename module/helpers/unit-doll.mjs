/**
 * Paper dolls: a unit's condition by location, as an SVG. How worn a place is
 * shows in its colour; the numbers only go to whoever may see them.
 *
 * Levels: sound (all its armor), worn, thin (under a third), breached (no armor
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

/* ------------------------------------------------------------------ */
/*  Shapes                                                              */
/* ------------------------------------------------------------------ */

const flip = (points, w = 200) => points.split(' ').map(p => { const [x, y] = p.split(','); return `${w - x},${y}`; }).join(' ');
const MECH = {
  head: '88,8 112,8 119,23 111,37 89,37 81,23', ct: '85,41 115,41 121,62 114,111 86,111 79,62', rt: '47,34 81,41 75,62 82,106 57,98 43,64',
  ra: '19,42 40,36 38,66 45,94 40,148 17,148 14,94 10,66', rl: '59,103 96,115 92,155 88,193 95,220 49,220 56,193 49,155'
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
    return { key, label: LABELS[kind][key], points: shape[key], armor, structure, level: levelOf(armor, structure, gone(key)) };
  });
  switch (actor?.type) {
    case 'mech': {
      const parts = make('mech', MECH, ['head', 'ct', 'rt', 'lt', 'ra', 'la', 'rl', 'll'], (k) => s.structure?.[k], (k) => locationGone(actor, k));
      const rear = ['ct', 'lt', 'rt'].map(k => {
        const armor = s.armor?.[`${k}Rear`] ?? null, front = parts.find(p => p.key === k);
        // Seen from behind its left is on the left.
        return { key: `${k}Rear`, label: LABELS.mech[`${k}Rear`], points: flip(MECH[k]), armor, structure: null, level: front.level === 'gone' ? 'gone' : levelOf(armor) };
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
    case 'battle_armor': return { kind: 'troops', parts: [], rear: null, troopers: baTroopers(actor).map(t => !t.alive ? 'gone' : num(t.damage) > 0 ? 'worn' : 'sound') };
    case 'infantry': {
      const max = Math.min(40, num(s.troopers?.max)), left = Math.min(max, num(s.troopers?.value));
      return { kind: 'troops', parts: [], rear: null, troopers: Array.from({ length: max }, (_, i) => i < left ? 'sound' : 'gone') };
    }
  }
  return null;
}

/** What is wrong with it, worst first: ["Left arm gone", "Left torso breached"]. */
export function worstOf(doll, n = 3) {
  if (!doll) return [];
  if (doll.troopers) { const left = doll.troopers.filter(l => l !== 'gone').length; return left < doll.troopers.length ? [`${left} of ${doll.troopers.length} left`] : []; }
  return [...doll.parts, ...(doll.rear ?? [])].filter(p => ['gone', 'breached', 'thin'].includes(p.level) && !(p.key.endsWith('Rear') && p.level === 'gone'))
    .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level)).slice(0, n).map(p => `${p.label} ${LEVEL_LABEL[p.level]}`);
}

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * The doll as SVG markup. `numbers`: name armor and structure points in the
 * tooltips; without them only how worn each place is.
 */
export function dollSVG(doll, { numbers = false, rear = false } = {}) {
  if (!doll) return '';
  if (doll.troopers) {
    const n = doll.troopers.length, cols = n > 12 ? 7 : n > 6 ? 4 : Math.max(2, Math.ceil(n / 2)), gap = 200 / cols, r = Math.min(26, gap * 0.36);
    const dots = doll.troopers.map((l, i) => `<circle class="mf-d-${l}" cx="${gap * (i % cols + 0.5)}" cy="${40 + Math.floor(i / cols) * gap}" r="${r}"></circle>`).join('');
    return `<svg class="mf-doll" viewBox="0 0 200 ${Math.max(80, 40 + Math.ceil(n / cols) * gap)}" role="img" aria-label="${doll.troopers.filter(l => l !== 'gone').length} of ${n} troopers left">${dots}</svg>`;
  }
  const draw = (p) => {
    const tip = numbers ? [p.armor ? `armor ${num(p.armor.value)}/${num(p.armor.max)}` : '', p.structure ? `structure ${num(p.structure.value)}/${num(p.structure.max)}` : ''].filter(Boolean).join(', ') : LEVEL_LABEL[p.level];
    const xy = p.points.split(' '), cross = p.level === 'gone' ? `<path class="mf-d-cross" d="M${xy[0].replace(',', ' ')}L${xy[xy.length >> 1].replace(',', ' ')}"></path>` : '';
    return `<g><polygon class="mf-d-${p.level}" points="${p.points}"></polygon>${cross}<title>${esc(p.label)}: ${esc(tip)}</title></g>`;
  };
  const list = rear ? doll.rear ?? [] : doll.parts, ghost = rear ? doll.parts.filter(p => !['ct', 'lt', 'rt'].includes(p.key)).map(p => `<polygon class="mf-d-ghost" points="${flip(p.points)}"></polygon>`).join('') : '';
  return `<svg class="mf-doll" viewBox="0 0 200 228" role="img" aria-label="${esc(worstOf(doll, 9).join(', ') || 'Undamaged')}">${ghost}${list.map(draw).join('')}</svg>`;
}
