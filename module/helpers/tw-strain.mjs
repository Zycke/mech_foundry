/**
 * What hard acceleration does to a crew on a journey.
 *
 * Strategic Operations p. 34: from 3 G (6 G for crews with G-suits and couches: fighters, and military craft with a Safe Thrust of 5 or more) people can hardly work, from 6 G
 * (11 G) they black out, so nobody travels as fast as that. Below it the books have no number for days on end; here (a house rule) every day of thrust counts what it is over
 * 1 G, half as much for a protected crew, and a day at 1 G or less takes a point off. 0.25 points: +1 on the crew's Piloting and Gunnery; 2: +2; 4: +3.
 *
 * Actor flag `strain` { p (points), t (at this time of the clock) }: it wears off by itself from there.
 */
import { safeThrust } from "./tw-aero.mjs";

const num = (v) => Number(v) || 0, DAY = 86400;
/** Are they strapped in for it? */
export const protectedCrew = (actor) => actor?.type === "aerospace_fighter" || (!!actor && !actor.system?.civilian && safeThrust(actor.system) >= 5);
/** The G they can travel at: less than where they begin to fail. */
export const crewLimit = (actor) => protectedCrew(actor) ? 5.9 : 2.9;
export const strainLevel = (points) => points >= 4 ? 3 : points >= 2 ? 2 : points >= 0.25 ? 1 : 0;
/** Points after some days of thrust at so many G, and some without (or at 1 G). */
export const strainAfter = (points, { burn = 0, rest = 0, g = 1, safe = false } = {}) => Math.max(0, num(points) + burn * Math.max(0, g - 1) * (safe ? 0.5 : 1) - (g > 1 ? rest : rest + burn));
/** Points now. */
export function strainPoints(actor, t = num(globalThis.game?.time?.worldTime)) { const f = actor?.flags?.["mech-foundry"]?.strain; return f ? Math.max(0, num(f.p) - Math.max(0, t - num(f.t)) / DAY) : 0; }
/** What it adds to their target numbers: [] or one modifier. */
export function strainMods(actor) { const n = strainLevel(strainPoints(actor)); return n ? [{ key: "strain", label: "Crew worn out by hard acceleration", value: n }] : []; }
