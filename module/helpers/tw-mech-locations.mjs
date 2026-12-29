/**
 * 'Mech locations: damage transfer, which location a weapon sits in, and whether
 * a location is destroyed. Imports nothing, so any helper can use it.
 */
const num = (v) => Number(v) || 0;

/** Damage transfer: destroyed location → where excess flows (null = terminal). */
export const MECH_TRANSFER = { la: 'lt', ra: 'rt', ll: 'lt', rl: 'rt', lt: 'ct', rt: 'ct', ct: null, head: null };

const LOCATION_WORDS = {
  la: ['la', 'left arm', 'l arm'], ra: ['ra', 'right arm', 'r arm'],
  lt: ['lt', 'left torso', 'l torso'], rt: ['rt', 'right torso', 'r torso'],
  ct: ['ct', 'center torso', 'centre torso', 'c torso'], head: ['hd', 'head', 'h'],
  ll: ['ll', 'left leg', 'l leg'], rl: ['rl', 'right leg', 'r leg']
};

/** A mech weapon's location key from its free-text Loc (e.g. "RA", "Left Torso", "CT (R)"). */
export function mechWeaponLocation(weapon) {
  const raw = String(weapon?.location ?? '').trim().toLowerCase().replace(/\s*\((r|rear)\)\s*$/, '');
  for (const [key, words] of Object.entries(LOCATION_WORDS)) if (words.includes(raw)) return key;
  return null;
}

/**
 * Does a mech location have CASE? A `case` critical slot there, or listed in
 * `system.caseLocations` (CASE that fills no slot, as on Clan 'Mechs).
 */
export function locationHasCase(sys, loc) {
  return (sys?.critSlots?.[loc] || []).some(x => x?.type === 'case')
    || (Array.isArray(sys?.caseLocations) && sys.caseLocations.includes(loc));
}

/** Is a mech location gone: destroyed, or an arm whose side torso is destroyed? */
export function locationGone(actor, loc) {
  const st = actor?.system?.structure || {};
  const dead = (k) => !!st[k] && num(st[k].max) > 0 && num(st[k].value) <= 0;
  if (dead(loc)) return true;
  if (loc === 'la') return dead('lt');
  if (loc === 'ra') return dead('rt');
  return false;
}
