/**
 * Seed of the Unit Weapons & Components compendium: the Total Warfare weapon catalog (tw-equipment.mjs) and the equipment of
 * helpers/tw-components.mjs, as `component` items.
 */
import { catalogWeapons } from "../helpers/megamek-import.mjs";
import { equipmentItems, weaponItem } from "../helpers/tw-components.mjs";

/** Prototypes, and launchers no unit file uses any more. */
const LEFT_OUT = /prototype|\(I-OS\)|Kins Slaughter|Rocket Launcher [1-5]$|^Bomb Rack/i;
const TYPES = [['Artillery', /arrow iv|long tom|sniper|thumper|cruise missile|mortar|tube artillery/i], ['Missiles', /LRM|SRM|LRT|SRT|MRM|MML|ATM|narc|thunderbolt|rocket|missile/i], ['Lasers', /laser|blazer/i], ['PPCs and Plasma', /PPC|plasma|TSEMP|taser|flamer|fluid/i], ['Gauss Rifles', /gauss|HAG|magshot/i], ['Autocannons', /\bAC\b|AC\/|autocannon|rifle|cannon/i], ['Machine Guns', /machine gun/i]];
let seed = null;
export function unitComponentSeed() {
  if (seed) return seed;
  const seen = new Set(), out = [], add = (folder, subfolder, item) => { if (seen.has(item.name)) return; seen.add(item.name); out.push({ folder, subfolder, item }); };
  for (const w of catalogWeapons()) {
    if (LEFT_OUT.test(w.name) || !(num(w.tons) > 0)) continue;
    const item = weaponItem(w), f = item.system.fits, clan = w.clan ? 'Clan' : 'Inner Sphere';
    add(f.ba ? 'Battle Armor Weapons' : w.capital ? 'Capital Weapons' : f.proto && !f.mech ? 'ProtoMech Weapons' : `${clan} Weapons`, f.ba || w.capital || !f.mech ? f.ba ? clan : undefined : TYPES.find(([, re]) => re.test(w.name))?.[0] ?? 'Other', item);
  }
  for (const item of equipmentItems()) add('Equipment', item.system.arms || /Wrecking/.test(item.name) ? 'Physical Weapons' : ['heatSink', 'jumpJet', 'case'].includes(item.system.kind) ? 'Heat Sinks, Jump Jets, CASE' : 'Electronics and Boosters', item);
  return seed = out;
}
const num = (v) => Number(v) || 0;
