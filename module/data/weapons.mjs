/**
 * weapons.mjs
 * -----------
 * Canonical seed data for the Weapons compendium, transcribed from the
 * A Time of War EQUIPMENT chapter. On first load the seeder
 * (helpers/weapon-seeder.mjs) imports these into the `mech-foundry.weapons`
 * pack as editable `weapon` Items, grouped into folders by Skill and then by
 * weapon sub-category (e.g. Small Arms › Ballistic). Like the other reference
 * compendia this file is only the initial content, never the live source of
 * truth once a world is seeded.
 *
 * Each raw record mirrors the ATOW weapon-table columns:
 *   ITEM | EQUIPMENT RATINGS | AP/BD | RANGE | SHOTS | COST/RELOAD | AFF |
 *   MASS/RELOAD | NOTES
 * and is expanded by `toWeaponSeed()` into a { skill, category, item } entry
 * matching the template.json `weapon` schema.
 */

const IMG = 'icons/weapons/guns/gun-pistol-flintlock-metal.webp';

/** Category default icons (Foundry core art) for the melee/archaic families, so
 *  a katana doesn't inherit the flintlock default. GM-editable per item. */
const IMG_BLADE = 'icons/weapons/swords/sword-guard-purple.webp';
const IMG_AXE = 'icons/weapons/axes/axe-battle-worn.webp';
const IMG_BLUNT = 'icons/weapons/maces/mace-flanged-steel.webp';
const IMG_KNIFE = 'icons/weapons/daggers/dagger-straight-blue.webp';
const IMG_POLE = 'icons/weapons/polearms/spear-flanged-steel.webp';
const IMG_BOW = 'icons/weapons/bows/bow-recurve-brown.webp';
const IMG_CROSSBOW = 'icons/weapons/crossbows/crossbow-simple-brown.webp';
const IMG_THROWN = 'icons/weapons/thrown/dagger-thrown-jeweled-green.webp';
const IMG_VIBRO = 'icons/weapons/swords/greatsword-blue.webp';
const IMG_STUN = 'icons/weapons/staves/staff-simple-gold.webp';
const IMG_GRENADE = 'icons/weapons/thrown/grenade-round.webp';
const IMG_MINE = 'icons/weapons/thrown/bomb-timed-red.webp';
const IMG_CHARGE = 'icons/weapons/thrown/bomb-fuse-black.webp';

/** Weapon sub-category → ammunition family (see CONFIG.mechfoundry.ammoTypes).
 *  Drives ammo compatibility automatically so seeded weapons need no tagging. */
const AMMO_TYPE_BY_CATEGORY = {
  Ballistic: 'ballistic',
  Flechette: 'flechette',
  Gauss: 'gauss',
  Gyrojet: 'gyrojet',
  Energy: 'power-pack',
  Miscellaneous: '',
  'Machine Guns': 'ballistic',
  'Grenade Launchers': 'grenade',
  Mortars: 'mortar',
  Missiles: 'missile',
  'Recoilless Rifles': 'recoilless',
  'Support Energy': 'power-pack',
  'Support Gauss': 'gauss'
};

/** Convert a raw firing-mode record into a stored mode profile. Ranges are given
 *  as [short, medium, long, extreme]; only present fields are carried. */
function toMode(m) {
  const range = Array.isArray(m.range) ? m.range : null;
  const out = { name: m.name || 'Mode' };
  if (m.ap != null) out.ap = m.ap;
  if (m.apFactor != null) out.apFactor = m.apFactor;
  if (m.bd != null) out.bd = m.bd;
  if (m.bdFactor != null) out.bdFactor = m.bdFactor;
  if (range) out.range = { short: range[0] ?? '', medium: range[1] ?? '', long: range[2] ?? '', extreme: range[3] ?? '' };
  if (m.shots != null) out.shots = m.shots;
  if (m.pps != null) out.pps = m.pps;
  if (m.burst != null) out.burst = m.burst;
  if (m.recoil != null) out.recoil = m.recoil;
  if (m.subduing != null) out.subduing = !!m.subduing;
  if (m.switchAction) out.switchAction = m.switchAction;
  if (m.notes) out.notes = m.notes;
  return out;
}

/**
 * Expand a raw ATOW weapon record into a seed entry.
 * @param {object} r  raw record (see SMALL_ARMS below)
 * @returns {{ skill: string, category: string, item: object }}
 */
export function toWeaponSeed(r) {
  const range = Array.isArray(r.range) ? r.range : [];
  let notes = r.notes && r.notes !== '—' ? r.notes : '';
  const weaponType = r.weaponType || 'smallarms';
  const isMelee = weaponType === 'melee';
  // Ordnance weapons (grenade launchers, mortars, missile/recoilless launchers)
  // have no fixed AP/BD — damage comes from the loaded munition (ordnance class).
  if (r.ordnanceClass) {
    const ord = `Fires ordnance type ${r.ordnanceClass} — AP/BD set by the loaded munition.`;
    notes = notes ? `${ord} ${notes}` : ord;
  }
  return {
    skill: r.skill || 'Small Arms',
    category: r.subCategory || 'Other',
    item: {
      name: r.name,
      img: r.img || IMG,
      type: 'weapon',
      system: {
        description: r.description || '',
        equipmentRating: r.ar || '',
        cost: r.cost ?? 0,
        affiliation: r.aff || '',
        mass: r.massKg ?? 0,
        notes,
        carryStatus: 'carried',
        itemEffects: [],
        weaponType,
        skill: r.skill || 'Small Arms',
        ap: r.ap ?? 0,
        apFactor: r.apFactor || 'B',
        bd: r.bd ?? 0,
        bdFactor: r.bdFactor || '',
        subduing: !!r.subduing,
        recoil: r.recoil ?? 0,
        burstRating: r.burst ?? 0,
        range: {
          // Point-Blank is the universal "within 1 metre" band (ATOW p.190,
          // +1 to hit); ranged weapons carry it, melee weapons do not.
          pointBlank: isMelee ? '' : 1,
          short: range[0] ?? '',
          medium: range[1] ?? '',
          long: range[2] ?? '',
          extreme: range[3] ?? ''
        },
        ammo: { value: r.shots ?? 0, max: r.shots ?? 0 },
        reloadCost: r.reloadCost ?? 0,
        // Table reload mass is in grams; store kilograms to match `mass`.
        reloadMass: r.reloadMassG != null ? Math.round((r.reloadMassG / 1000) * 1000) / 1000 : 0,
        loadedAmmo: null,
        loadedAmmoName: '',
        loadedAmmoCategory: '',
        pps: r.pps ?? 0,
        // Ammo compatibility: the weapon's family (auto-derived from its
        // sub-category) plus, for ordnance weapons, its ordnance class (A-E).
        // An explicit ammoType wins (e.g. powered vibro/stun melee weapons use
        // power packs); otherwise archaic melee has none, and ranged weapons
        // derive their family from the sub-category.
        ammoType: r.ammoType ?? (isMelee ? '' : (AMMO_TYPE_BY_CATEGORY[r.subCategory] ?? '')),
        ordnanceClass: r.ordnanceClass || '',
        // Multi-mode weapons: one profile per firing mode; the active mode's
        // stats are overlaid onto the fields above at prepare time.
        modes: Array.isArray(r.modes) ? r.modes.map(toMode) : [],
        activeMode: 0,
        animation: '',
        animationDelay: 50,
        animationDuration: 0
      },
      // Skill/category/group are surfaced in flags so the sheet or other tooling
      // can read them; the seeder uses skill+category to build the folder tree.
      flags: { 'mech-foundry': { skill: r.skill || 'Small Arms', category: r.subCategory || 'Other', group: r.skillGroup || '', ordnanceClass: r.ordnanceClass || '' } }
    }
  };
}

/**
 * Small Arms (ATOW pp. 263-267). Skill: Small Arms. All `ranged`.
 * Records mirror the table columns; see toWeaponSeed() for field meanings.
 * (Populated from the EQUIPMENT chapter extraction.)
 */
export const SMALL_ARMS = [
  {"name":"Auto-Pistol","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/A-A-A/C","ap":3,"apFactor":"B","bd":4,"bdFactor":"","range":[5,20,45,105],"shots":10,"cost":50,"reloadCost":2,"aff":"","massKg":0.5,"reloadMassG":140,"burst":null,"recoil":null,"notes":"*"},
  {"name":"Auto-Pistol (Hawk Eagle)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/X-F-C/C","ap":4,"apFactor":"B","bd":3,"bdFactor":"B","range":[5,20,50,100],"shots":15,"cost":100,"reloadCost":10,"aff":"FW","massKg":0.5,"reloadMassG":110,"burst":3,"recoil":-1,"notes":"BURST: 3; RECOIL: -1"},
  {"name":"Auto-Pistol (Magnum)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/A-A-B/D","ap":3,"apFactor":"B","bd":5,"bdFactor":"","range":[5,20,50,120],"shots":10,"cost":75,"reloadCost":4,"aff":"","massKg":0.5,"reloadMassG":140,"burst":null,"recoil":null,"notes":"-1 to attack roll*"},
  {"name":"Auto-Pistol (M&G Service Auto)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/C-B-C/C","ap":3,"apFactor":"B","bd":4,"bdFactor":"","range":[5,20,40,85],"shots":8,"cost":60,"reloadCost":3,"aff":"LA","massKg":0.65,"reloadMassG":110,"burst":null,"recoil":null,"notes":""},
  {"name":"Auto-Pistol (Nambu)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/B-C-C/C","ap":3,"apFactor":"B","bd":4,"bdFactor":"","range":[5,25,50,110],"shots":12,"cost":75,"reloadCost":2,"aff":"DC","massKg":0.45,"reloadMassG":160,"burst":null,"recoil":null,"notes":"*"},
  {"name":"Auto-Pistol (Serrek 7875D)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/X-C-B/C","ap":3,"apFactor":"B","bd":3,"bdFactor":"","range":[5,25,50,120],"shots":16,"cost":185,"reloadCost":3,"aff":"FS","massKg":0.4,"reloadMassG":160,"burst":null,"recoil":null,"notes":"+1 to attack and Service rolls"},
  {"name":"Auto-Pistol (Sternsnacht Python)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/X-X-C/D","ap":4,"apFactor":"B","bd":4,"bdFactor":"","range":[5,15,40,80],"shots":12,"cost":125,"reloadCost":4,"aff":"","massKg":0.75,"reloadMassG":160,"burst":null,"recoil":null,"notes":"*"},
  {"name":"Semi-Auto (TK Enforcer)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/X-X-B/C","ap":3,"apFactor":"B","bd":3,"bdFactor":"B","range":[7,25,55,140],"shots":20,"cost":110,"reloadCost":3,"aff":"LA","massKg":1.6,"reloadMassG":200,"burst":4,"recoil":-1,"notes":"BURST: 4; RECOIL: -1*"},
  {"name":"Pistol (Hold-Out)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"B/A-A-B/E","ap":3,"apFactor":"B","bd":3,"bdFactor":"","range":[2,5,8,20],"shots":2,"cost":20,"reloadCost":1,"aff":"","massKg":0.2,"reloadMassG":20,"burst":null,"recoil":null,"notes":""},
  {"name":"Pistol (Sternsnacht Claymore)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/X-E-D/D","ap":3,"apFactor":"B","bd":6,"bdFactor":"","range":[5,15,38,70],"shots":3,"cost":200,"reloadCost":1,"aff":"","massKg":2.5,"reloadMassG":90,"burst":null,"recoil":null,"notes":"Range modifiers: +0/-3/-6/-11"},
  {"name":"Pistol (Makeshift)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"B/A-A-A/C","ap":3,"apFactor":"B","bd":4,"bdFactor":"","range":[5,15,30,65],"shots":1,"cost":15,"reloadCost":1,"aff":"PER","massKg":1,"reloadMassG":10,"burst":null,"recoil":null,"notes":"-1 to attack roll**"},
  {"name":"Revolver","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/A-A-A/C","ap":4,"apFactor":"B","bd":4,"bdFactor":"","range":[8,18,40,90],"shots":6,"cost":40,"reloadCost":1,"aff":"","massKg":0.5,"reloadMassG":60,"burst":null,"recoil":null,"notes":""},
  {"name":"Revolver (Magnum)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"C/B-B-B/D","ap":4,"apFactor":"B","bd":5,"bdFactor":"","range":[8,18,45,100],"shots":5,"cost":60,"reloadCost":3,"aff":"","massKg":0.5,"reloadMassG":60,"burst":null,"recoil":null,"notes":"-1 to attack roll"},
  {"name":"Harpoon Gun (Pequod, Mk. 1)","subCategory":"Ballistic","skillGroup":"Pistols","ar":"B/D-C-B/C","ap":3,"apFactor":"B","bd":3,"bdFactor":"","range":[8,12,25,30],"shots":1,"cost":350,"reloadCost":2,"aff":"TC","massKg":2.3,"reloadMassG":135,"burst":null,"recoil":null,"notes":"Fires grappling cable; +4 to Climbing Skill w/cable engaged; Simple Action to disengage cable; no modifier to use underwater"},
  {"name":"Auto-Pistol (Mydron)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"C/C-B-B/E","ap":3,"apFactor":"B","bd":2,"bdFactor":"B","range":[6,22,40,90],"shots":20,"cost":100,"reloadCost":4,"aff":"","massKg":1.5,"reloadMassG":140,"burst":6,"recoil":-1,"notes":"BURST: 6; RECOIL: -1*"},
  {"name":"Auto-Pistol (Stetta)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"D/X-F-C/E","ap":3,"apFactor":"B","bd":2,"bdFactor":"B","range":[3,10,20,50],"shots":100,"cost":150,"reloadCost":10,"aff":"","massKg":2,"reloadMassG":680,"burst":10,"recoil":-1,"notes":"BURST: 10; RECOIL: -1*"},
  {"name":"Machine Pistol (Martial Eagle)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"D/X-F-D/E","ap":3,"apFactor":"B","bd":3,"bdFactor":"B","range":[5,20,50,100],"shots":30,"cost":180,"reloadCost":20,"aff":"FW","massKg":1.8,"reloadMassG":250,"burst":10,"recoil":-1,"notes":"BURST: 10; RECOIL: -1"},
  {"name":"Submachine Gun","subCategory":"Ballistic","skillGroup":"SMGs","ar":"C/A-A-A/D","ap":3,"apFactor":"B","bd":3,"bdFactor":"B","range":[5,16,35,80],"shots":50,"cost":80,"reloadCost":5,"aff":"","massKg":3,"reloadMassG":570,"burst":10,"recoil":-1,"notes":"BURST: 10; RECOIL: -1*"},
  {"name":"SMG (Gunther MP-20)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"C/X-E-C/D","ap":4,"apFactor":"B","bd":3,"bdFactor":"B","range":[4,12,30,50],"shots":30,"cost":125,"reloadCost":5,"aff":"LA","massKg":2.5,"reloadMassG":340,"burst":10,"recoil":-1,"notes":"BURST: 10; RECOIL: -1*"},
  {"name":"SMG (Imperator 2894A1)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"C/X-C-B/D","ap":4,"apFactor":"B","bd":2,"bdFactor":"B","range":[5,18,40,85],"shots":50,"cost":100,"reloadCost":5,"aff":"","massKg":4,"reloadMassG":380,"burst":10,"recoil":-1,"notes":"BURST: 10; RECOIL: -1*"},
  {"name":"SMG (KA-23 Subgun)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"D/X-C-D/E","ap":4,"apFactor":"B","bd":2,"bdFactor":"B","range":[6,20,45,100],"shots":40,"cost":250,"reloadCost":6,"aff":"DC","massKg":2.5,"reloadMassG":300,"burst":10,"recoil":-1,"notes":"BURST: 10; RECOIL: -1*"},
  {"name":"SMG (Rorynex RM-3/XXI)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"D/C-B-C/E","ap":3,"apFactor":"B","bd":2,"bdFactor":"B","range":[3,12,28,60],"shots":100,"cost":80,"reloadCost":10,"aff":"","massKg":3,"reloadMassG":760,"burst":15,"recoil":-1,"notes":"BURST: 15; RECOIL: -1*"},
  {"name":"SMG (Rugan)","subCategory":"Ballistic","skillGroup":"SMGs","ar":"C/D-B-C/E","ap":3,"apFactor":"B","bd":2,"bdFactor":"B","range":[4,15,30,70],"shots":80,"cost":100,"reloadCost":8,"aff":"","massKg":3.5,"reloadMassG":610,"burst":15,"recoil":-1,"notes":"BURST: 15; RECOIL: -1*"},
  {"name":"Rifle (Automatic)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/A-A-A/D","ap":4,"apFactor":"B","bd":4,"bdFactor":"B","range":[30,75,170,415],"shots":30,"cost":80,"reloadCost":2,"aff":"","massKg":4,"reloadMassG":480,"burst":15,"recoil":-1,"notes":"BURST: 15; RECOIL: -1*"},
  {"name":"Rifle (Bolt-Action)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"B/A-A-A/B","ap":4,"apFactor":"B","bd":4,"bdFactor":"","range":[40,115,225,500],"shots":5,"cost":60,"reloadCost":1,"aff":"","massKg":3,"reloadMassG":60,"burst":null,"recoil":null,"notes":"Simple Action to chamber next round"},
  {"name":"Rifle (Federated Long)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/X-C-A/D","ap":4,"apFactor":"B","bd":5,"bdFactor":"","range":[35,85,205,450],"shots":10,"cost":120,"reloadCost":3,"aff":"","massKg":5,"reloadMassG":150,"burst":null,"recoil":null,"notes":""},
  {"name":"Rifle (Imperator AX-22 Assault)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/X-X-B/D","ap":4,"apFactor":"B","bd":4,"bdFactor":"B","range":[30,80,185,435],"shots":15,"cost":200,"reloadCost":3,"aff":"","massKg":3.5,"reloadMassG":240,"burst":15,"recoil":-1,"notes":"BURST: 15; RECOIL: -1"},
  {"name":"Rifle (M&G G-150)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/X-X-C/D","ap":4,"apFactor":"B","bd":4,"bdFactor":"B","range":[45,95,215,460],"shots":9,"cost":270,"reloadCost":5,"aff":"LA","massKg":3.5,"reloadMassG":150,"burst":3,"recoil":null,"notes":"BURST: 3; detachable telescope*"},
  {"name":"Rifle (Makeshift)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"B/A-A-A/B","ap":4,"apFactor":"B","bd":4,"bdFactor":"","range":[20,65,140,300],"shots":1,"cost":20,"reloadCost":1,"aff":"PER","massKg":6,"reloadMassG":20,"burst":null,"recoil":null,"notes":"-1 to attack roll**"},
  {"name":"Rifle (TK Assault)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/X-C-A/D","ap":4,"apFactor":"B","bd":4,"bdFactor":"B","range":[25,70,160,410],"shots":20,"cost":150,"reloadCost":3,"aff":"LA","massKg":5.5,"reloadMassG":320,"burst":10,"recoil":-1,"notes":"BURST 10; RECOIL: -1"},
  {"name":"Rifle (Zeus Heavy)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/C-B-B/D","ap":5,"apFactor":"B","bd":5,"bdFactor":"","range":[35,80,190,420],"shots":5,"cost":200,"reloadCost":3,"aff":"LA","massKg":8,"reloadMassG":80,"burst":null,"recoil":null,"notes":""},
  {"name":"Elephant Gun","subCategory":"Ballistic","skillGroup":"Rifles","ar":"B/B-C-C/C","ap":5,"apFactor":"B","bd":6,"bdFactor":"","range":[20,60,160,400],"shots":2,"cost":100,"reloadCost":2,"aff":"PER","massKg":5,"reloadMassG":40,"burst":null,"recoil":null,"notes":"-2 to attack roll"},
  {"name":"Sniper Rifle","subCategory":"Ballistic","skillGroup":"Rifles","ar":"B/C-C-C/D","ap":5,"apFactor":"B","bd":4,"bdFactor":"","range":[45,150,340,700],"shots":5,"cost":350,"reloadCost":4,"aff":"","massKg":10,"reloadMassG":60,"burst":null,"recoil":null,"notes":"Simple Action to chamber next round"},
  {"name":"Sniper Rifle (Minolta 9000)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"D/X-X-E/F","ap":5,"apFactor":"B","bd":4,"bdFactor":"","range":[50,160,360,730],"shots":10,"cost":1000,"reloadCost":5,"aff":"CC","massKg":6,"reloadMassG":120,"burst":null,"recoil":null,"notes":""},
  {"name":"Harpoon Gun (Pequod, Mk. 2)","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/F-D-B/D","ap":4,"apFactor":"B","bd":4,"bdFactor":"","range":[18,35,65,90],"shots":2,"cost":700,"reloadCost":5,"aff":"TC","massKg":4.1,"reloadMassG":360,"burst":null,"recoil":null,"notes":"Wireless; no modifier to use underwater"},
  {"name":"Federated-Barrett M42B","subCategory":"Ballistic","skillGroup":"Rifles","ar":"C/X-X-D/E","ap":4,"apFactor":"B","bd":5,"bdFactor":"B","range":[30,75,180,430],"shots":50,"cost":1385,"reloadCost":12,"aff":"FS","massKg":6,"reloadMassG":300,"burst":10,"recoil":-1,"notes":"Reconfigurable battle rifle with an integral 5-shot compact grenade launcher; switches between Standard, Close-In and Lt. Machine Gun modes.","modes":[{"name":"Standard","ap":4,"apFactor":"B","bd":5,"bdFactor":"B","range":[30,75,180,430],"shots":50,"burst":10,"recoil":-1,"switchAction":"2 Complex Actions + Skill check","notes":"Laser sight; 5-shot compact grenade launcher"},{"name":"Close-In","ap":3,"apFactor":"B","bd":4,"bdFactor":"B","range":[20,50,120,280],"shots":50,"burst":5,"recoil":-1,"switchAction":"2 Complex Actions + Skill check","notes":"Sound/flash suppressor; 5-shot compact grenade launcher"},{"name":"Lt. Machine Gun","ap":4,"apFactor":"B","bd":5,"bdFactor":"B","range":[40,90,200,475],"shots":300,"burst":15,"recoil":-2,"switchAction":"2 Complex Actions + Skill check","notes":"Belt-fed support-weapon mode — uses the Support Weapons skill"}]},
  {"name":"Laser Pistol","subCategory":"Energy","skillGroup":"Pistols","ar":"D/B-A-A/D","ap":4,"apFactor":"E","bd":3,"bdFactor":"","range":[15,35,80,225],"shots":null,"pps":2,"cost":750,"reloadCost":null,"aff":"","massKg":1,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Blazer Pistol","subCategory":"Energy","skillGroup":"Pistols","ar":"D/C-C-D/E","ap":5,"apFactor":"E","bd":3,"bdFactor":"","range":[15,40,90,240],"shots":null,"pps":8,"cost":3000,"reloadCost":null,"aff":"FW","massKg":2,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"ER Laser Pistol","subCategory":"Energy","skillGroup":"Pistols","ar":"F/X-D-C/D","ap":4,"apFactor":"E","bd":3,"bdFactor":"","range":[20,50,120,300],"shots":null,"pps":3,"cost":1000,"reloadCost":null,"aff":"CLAN","massKg":1,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Holdout Laser Pistol","subCategory":"Energy","skillGroup":"Pistols","ar":"D/B-B-B/D","ap":4,"apFactor":"E","bd":2,"bdFactor":"","range":[10,22,50,120],"shots":null,"pps":3,"cost":100,"reloadCost":null,"aff":"FW","massKg":0.05,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Laser Pistol (White Dwarf)","subCategory":"Energy","skillGroup":"Pistols","ar":"D/X-X-C/E","ap":4,"apFactor":"E","bd":3,"bdFactor":"","range":[10,25,60,150],"shots":1,"pps":0,"cost":250,"reloadCost":null,"aff":"FW","massKg":0.25,"reloadMassG":null,"burst":null,"recoil":null,"notes":"One shot; -3 to Perception check roll to notice beam"},
  {"name":"Nakjima Hand Laser","subCategory":"Energy","skillGroup":"Pistols","ar":"D/X-D-C/D","ap":5,"apFactor":"E","bd":2,"bdFactor":"","range":[20,40,100,250],"shots":null,"pps":1,"cost":750,"reloadCost":null,"aff":"DC","massKg":1,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Nova Laser Pistol","subCategory":"Energy","skillGroup":"Pistols","ar":"E/X-X-D/E","ap":3,"apFactor":"E","bd":5,"bdFactor":"","range":[8,20,40,100],"shots":null,"pps":10,"cost":1250,"reloadCost":null,"aff":"FW","massKg":1.5,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Sunbeam Laser Pistol","subCategory":"Energy","skillGroup":"Pistols","ar":"D/X-F-D/E","ap":4,"apFactor":"E","bd":4,"bdFactor":"","range":[15,30,65,200],"shots":null,"pps":4,"cost":750,"reloadCost":null,"aff":"FW","massKg":1,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Pulse Laser Pistol","subCategory":"Energy","skillGroup":"Pistols","ar":"D/B-F-C/D","ap":3,"apFactor":"E","bd":2,"bdFactor":"B","range":[12,30,70,195],"shots":null,"pps":2,"cost":1000,"reloadCost":null,"aff":"","massKg":1,"reloadMassG":null,"burst":5,"recoil":0,"notes":"BURST 5; RECOIL 0"},
  {"name":"Pulse Laser Pistol, Clan","subCategory":"Energy","skillGroup":"Pistols","ar":"F/X-C-C/D","ap":3,"apFactor":"E","bd":3,"bdFactor":"B","range":[15,35,80,200],"shots":null,"pps":3,"cost":1500,"reloadCost":null,"aff":"CLAN","massKg":1,"reloadMassG":null,"burst":5,"recoil":0,"notes":"BURST 5; RECOIL 0"},
  {"name":"Laser Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"D/C-B-B/D","ap":4,"apFactor":"E","bd":4,"bdFactor":"","range":[60,205,465,1100],"shots":null,"pps":5,"cost":1250,"reloadCost":null,"aff":"","massKg":5,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Laser Rifle (Maxell PL-10)","subCategory":"Energy","skillGroup":"Rifles","ar":"D/X-X-C/D","ap":5,"apFactor":"E","bd":3,"bdFactor":"","range":[55,200,460,1050],"shots":null,"pps":5,"cost":2000,"reloadCost":null,"aff":"LA","massKg":6.5,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Blazer Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"D/C-C-D/E","ap":5,"apFactor":"E","bd":4,"bdFactor":"","range":[65,220,485,1180],"shots":null,"pps":10,"cost":2190,"reloadCost":null,"aff":"","massKg":7,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Marx XX Laser Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"D/D-E-D/D","ap":5,"apFactor":"E","bd":3,"bdFactor":"","range":[75,250,500,1150],"shots":null,"pps":6,"cost":1750,"reloadCost":null,"aff":"","massKg":6,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Ebony Assault Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"F/X-X-E/F","ap":4,"apFactor":"E","bd":3,"bdFactor":"","range":[65,200,475,1000],"shots":null,"pps":8,"cost":8500,"reloadCost":null,"aff":"MC","massKg":10,"reloadMassG":null,"burst":null,"recoil":null,"notes":"Variable-power laser rifle; a Simple Action switches the beam setting.","modes":[{"name":"Standard","ap":4,"apFactor":"E","bd":3,"range":[65,200,475,1000],"pps":8,"switchAction":"Simple Action"},{"name":"High-Power","ap":5,"apFactor":"E","bd":4,"range":[50,160,350,700],"pps":12,"switchAction":"Simple Action"},{"name":"Extended-Range","ap":3,"apFactor":"E","bd":2,"range":[80,260,610,1200],"pps":4,"switchAction":"Simple Action"}]},
  {"name":"Intek Laser Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"D/X-D-D/D","ap":4,"apFactor":"E","bd":3,"bdFactor":"","range":[80,275,550,1200],"shots":null,"pps":2,"cost":1250,"reloadCost":null,"aff":"FW","massKg":5,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Magna Laser Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"D/C-C-D/D","ap":3,"apFactor":"E","bd":5,"bdFactor":"","range":[50,190,440,1000],"shots":null,"pps":5,"cost":1500,"reloadCost":null,"aff":"DC","massKg":6,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"M61A Combat System","subCategory":"Energy","skillGroup":"Rifles","ar":"E/X-X-D/E","ap":4,"apFactor":"E","bd":4,"bdFactor":"","range":[70,225,480,1100],"shots":null,"pps":5,"cost":7150,"reloadCost":null,"aff":"FS","massKg":9,"reloadMassG":null,"burst":null,"recoil":null,"notes":"Includes laser sight and 5-shot compact grenade launcher"},
  {"name":"Mauser 960 Assault System","subCategory":"Energy","skillGroup":"Rifles","ar":"E/C-F-D/D","ap":3,"apFactor":"E","bd":3,"bdFactor":"B","range":[55,170,365,740],"shots":null,"pps":2,"cost":8000,"reloadCost":null,"aff":"CS","massKg":10.5,"reloadMassG":null,"burst":10,"recoil":0,"notes":"BURST 10; RECOIL 0; includes detachable vibroblade and 6-shot compact grenade launcher"},
  {"name":"Mauser 1200 LSS","subCategory":"Energy","skillGroup":"Rifles","ar":"E/X-X-E/E","ap":4,"apFactor":"E","bd":4,"bdFactor":"B","range":[55,170,365,740],"shots":null,"pps":5,"cost":10000,"reloadCost":null,"aff":"CS","massKg":11,"reloadMassG":null,"burst":5,"recoil":0,"notes":"BURST 5; RECOIL 0; includes detachable vibroblade and 6-shot compact grenade launcher"},
  {"name":"Mauser IIC IAS","subCategory":"Energy","skillGroup":"Rifles","ar":"F/X-F-E/F","ap":4,"apFactor":"E","bd":5,"bdFactor":"","range":[90,300,700,1400],"shots":null,"pps":5,"cost":18000,"reloadCost":null,"aff":"CLAN","massKg":12,"reloadMassG":null,"burst":null,"recoil":null,"notes":"Encumbering; includes detachable vibroblade and 5-shot grenade launcher"},
  {"name":"ER Laser Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"F/X-D-D/D","ap":4,"apFactor":"E","bd":4,"bdFactor":"","range":[90,300,700,1400],"shots":null,"pps":5,"cost":2000,"reloadCost":null,"aff":"CLAN","massKg":5,"reloadMassG":null,"burst":null,"recoil":null,"notes":""},
  {"name":"Pulse Laser Rifle, Clan","subCategory":"Energy","skillGroup":"Rifles","ar":"F/X-E-D/D","ap":3,"apFactor":"E","bd":4,"bdFactor":"B","range":[60,180,400,800],"shots":null,"pps":5,"cost":2000,"reloadCost":null,"aff":"CLAN","massKg":6,"reloadMassG":null,"burst":10,"recoil":0,"notes":"BURST 10; RECOIL 0"},
  {"name":"Pulse Laser Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"D/D-E-C/D","ap":3,"apFactor":"E","bd":3,"bdFactor":"B","range":[40,130,275,595],"shots":null,"pps":4,"cost":2000,"reloadCost":null,"aff":"","massKg":5,"reloadMassG":null,"burst":10,"recoil":0,"notes":"BURST 10; RECOIL 0"},
  {"name":"Starfire ER Laser Rifle","subCategory":"Energy","skillGroup":"Rifles","ar":"E/X-X-E/E","ap":4,"apFactor":"E","bd":4,"bdFactor":"","range":[85,285,625,1300],"shots":null,"pps":6,"cost":2500,"reloadCost":null,"aff":"FW","massKg":5,"reloadMassG":null,"burst":null,"recoil":null,"notes":"Recharge: 1; -3 to Perception check roll to notice beam"},
  {"name":"Needler Pistol","subCategory":"Flechette","skillGroup":"Pistols","ar":"D/A-A-A/D","ap":2,"apFactor":"B","bd":5,"bdFactor":"S","range":[2,6,12,20],"shots":10,"cost":50,"reloadCost":1,"aff":"","massKg":0.3,"reloadMassG":70,"burst":null,"recoil":null,"notes":"Needler"},
  {"name":"Needler Pistol (Hold-Out)","subCategory":"Flechette","skillGroup":"Pistols","ar":"D/C-B-B/E","ap":2,"apFactor":"B","bd":5,"bdFactor":"S","range":[2,4,6,12],"shots":5,"cost":20,"reloadCost":null,"aff":"","massKg":0.05,"reloadMassG":null,"burst":null,"recoil":null,"notes":"Needler; cannot be reloaded"},
  {"name":"Needler Pistol (Sea Eagle)","subCategory":"Flechette","skillGroup":"Pistols","ar":"D/X-F-D/D","ap":1,"apFactor":"B","bd":4,"bdFactor":"BS","range":[2,5,10,20],"shots":10,"cost":110,"reloadCost":5,"aff":"FW","massKg":0.35,"reloadMassG":100,"burst":5,"recoil":-1,"notes":"Needler; BURST 5; RECOIL -1"},
  {"name":"M&G Flechette Pistol","subCategory":"Flechette","skillGroup":"Pistols","ar":"D/B-B-C/E","ap":1,"apFactor":"B","bd":4,"bdFactor":"BS","range":[2,5,10,20],"shots":15,"cost":100,"reloadCost":4,"aff":"LA","massKg":0.65,"reloadMassG":170,"burst":5,"recoil":-1,"notes":"Needler; BURST 5; RECOIL -1"},
  {"name":"Automatic Shotgun","subCategory":"Flechette","skillGroup":"Rifles","ar":"C/B-B-C/D","ap":2,"apFactor":"B","bd":5,"bdFactor":"BS","range":[4,10,20,45],"shots":12,"cost":200,"reloadCost":2,"aff":"","massKg":5,"reloadMassG":270,"burst":5,"recoil":-1,"notes":"BURST 5; RECOIL -1"},
  {"name":"Combat Shotgun","subCategory":"Flechette","skillGroup":"Rifles","ar":"C/B-B-B/D","ap":3,"apFactor":"B","bd":5,"bdFactor":"S","range":[5,12,24,50],"shots":8,"cost":175,"reloadCost":2,"aff":"","massKg":4.5,"reloadMassG":140,"burst":null,"recoil":null,"notes":""},
  {"name":"Double-Barreled Shotgun","subCategory":"Flechette","skillGroup":"Rifles","ar":"B/A-A-A/B","ap":1,"apFactor":"B","bd":6,"bdFactor":"BS","range":[3,8,16,45],"shots":2,"cost":30,"reloadCost":1,"aff":"","massKg":4,"reloadMassG":40,"burst":2,"recoil":-1,"notes":"BURST 2; RECOIL -1*"},
  {"name":"Double-Barreled Shotgun (Sawed Off)","subCategory":"Flechette","skillGroup":"Rifles","ar":"B/A-A-A/B","ap":1,"apFactor":"B","bd":6,"bdFactor":"BS","range":[1,4,8,22],"shots":2,"cost":30,"reloadCost":1,"aff":"","massKg":3,"reloadMassG":40,"burst":2,"recoil":-1,"notes":"BURST 2; RECOIL -1; -1 to attack roll*"},
  {"name":"Pump Shotgun","subCategory":"Flechette","skillGroup":"Rifles","ar":"B/A-A-A/B","ap":1,"apFactor":"B","bd":6,"bdFactor":"S","range":[4,10,20,45],"shots":6,"cost":40,"reloadCost":1,"aff":"","massKg":4,"reloadMassG":120,"burst":null,"recoil":-1,"notes":"RECOIL -1"},
  {"name":"Pump Shotgun (Sawed-Off)","subCategory":"Flechette","skillGroup":"Rifles","ar":"B/A-A-A/B","ap":1,"apFactor":"B","bd":6,"bdFactor":"S","range":[2,5,10,22],"shots":6,"cost":40,"reloadCost":1,"aff":"","massKg":3,"reloadMassG":120,"burst":null,"recoil":-1,"notes":"RECOIL -1"},
  {"name":"Avenger CCW","subCategory":"Flechette","skillGroup":"Rifles","ar":"C/X-E-C/D","ap":2,"apFactor":"B","bd":6,"bdFactor":"BS","range":[7,18,28,62],"shots":15,"cost":345,"reloadCost":4,"aff":"CLAN","massKg":5.5,"reloadMassG":400,"burst":3,"recoil":-1,"notes":"BURST 3; RECOIL -1**. With solid ammo: 5B/6B, reload 16."},
  {"name":"M&G Flechette Rifle","subCategory":"Flechette","skillGroup":"Rifles","ar":"D/C-B-C/D","ap":1,"apFactor":"B","bd":4,"bdFactor":"BS","range":[5,14,30,40],"shots":30,"cost":200,"reloadCost":8,"aff":"LA","massKg":1,"reloadMassG":240,"burst":5,"recoil":-1,"notes":"Needler; BURST 5; RECOIL -1"},
  {"name":"Needler Rifle","subCategory":"Flechette","skillGroup":"Rifles","ar":"D/B-B-B/D","ap":2,"apFactor":"B","bd":5,"bdFactor":"S","range":[5,14,30,40],"shots":20,"cost":75,"reloadCost":2,"aff":"","massKg":1,"reloadMassG":200,"burst":null,"recoil":null,"notes":"Needler"},
  {"name":"Shredder Heavy Needler Rifle","subCategory":"Flechette","skillGroup":"Rifles","ar":"D/X-X-C/D","ap":3,"apFactor":"B","bd":5,"bdFactor":"S","range":[3,8,15,30],"shots":10,"cost":150,"reloadCost":3,"aff":"LA","massKg":1,"reloadMassG":240,"burst":null,"recoil":null,"notes":"Needler"},
  {"name":"Gauss Pistol","subCategory":"Gauss","skillGroup":"Pistols","ar":"F/X-D-D/D","ap":4,"apFactor":"B","bd":5,"bdFactor":"","range":[5,20,60,150],"shots":4,"pps":1,"cost":1500,"reloadCost":1,"aff":"CLAN","massKg":1,"reloadMassG":10,"burst":null,"recoil":null,"notes":"Requires power pack"},
  {"name":"Gauss Pistol (Mandrake)","subCategory":"Gauss","skillGroup":"Pistols","ar":"E/X-X-E/E","ap":3,"apFactor":"B","bd":4,"bdFactor":"","range":[3,10,35,80],"shots":1,"cost":750,"reloadCost":null,"aff":"CC","massKg":0.1,"reloadMassG":10,"burst":null,"recoil":null,"notes":""},
  {"name":"Gauss Rifle (Thunderstroke)","subCategory":"Gauss","skillGroup":"Rifles","ar":"E/X-X-E/E","ap":5,"apFactor":"B","bd":6,"bdFactor":"","range":[30,80,250,700],"shots":5,"pps":2,"cost":2500,"reloadCost":3,"aff":"FS","massKg":7,"reloadMassG":330,"burst":null,"recoil":null,"notes":"Encumbering; requires power pack"},
  {"name":"Gauss Rifle (Thunderstroke II)","subCategory":"Gauss","skillGroup":"Rifles","ar":"E/X-X-D/E","ap":5,"apFactor":"B","bd":6,"bdFactor":"","range":[45,100,300,850],"shots":20,"pps":1,"cost":3500,"reloadCost":10,"aff":"FS","massKg":6.5,"reloadMassG":420,"burst":null,"recoil":null,"notes":"Requires power pack"},
  {"name":"Gauss Submachine Gun","subCategory":"Gauss","skillGroup":"SMGs","ar":"E/X-X-D/F","ap":5,"apFactor":"B","bd":4,"bdFactor":"B","range":[30,80,250,700],"shots":30,"pps":1,"cost":2000,"reloadCost":10,"aff":"CLAN","massKg":4.5,"reloadMassG":520,"burst":3,"recoil":-1,"notes":"BURST: 3; RECOIL -1; jam on fumble; requires power pack"},
  {"name":"Coventry Handrocket","subCategory":"Gyrojet","skillGroup":"Pistols","ar":"D/X-X-D/E","ap":4,"apFactor":"B","bd":4,"bdFactor":"","range":[15,30,75,180],"shots":5,"cost":250,"reloadCost":5,"aff":"","massKg":3.1,"reloadMassG":240,"burst":null,"recoil":null,"notes":"Gyrojet"},
  {"name":"Gyrojet Pistol","subCategory":"Gyrojet","skillGroup":"Pistols","ar":"D/D-D-C/E","ap":3,"apFactor":"B","bd":4,"bdFactor":"","range":[8,25,70,165],"shots":2,"cost":450,"reloadCost":1,"aff":"","massKg":2.5,"reloadMassG":180,"burst":null,"recoil":null,"notes":"Gyrojet"},
  {"name":"Gyrojet Pistol, Holdout","subCategory":"Gyrojet","skillGroup":"Pistols","ar":"D/D-D-C/E","ap":3,"apFactor":"B","bd":4,"bdFactor":"","range":[3,7,12,25],"shots":2,"cost":30,"reloadCost":1,"aff":"","massKg":0.05,"reloadMassG":20,"burst":null,"recoil":null,"notes":"Gyrojet"},
  {"name":"Gyrojet Rifle","subCategory":"Gyrojet","skillGroup":"Rifles","ar":"D/C-C-B/D","ap":4,"apFactor":"B","bd":5,"bdFactor":"","range":[35,90,275,500],"shots":10,"cost":1250,"reloadCost":100,"aff":"","massKg":7,"reloadMassG":1300,"burst":null,"recoil":null,"notes":"Gyrojet"},
  {"name":"Gyrojet Gun, Heavy","subCategory":"Gyrojet","skillGroup":"Rifles","ar":"D/C-D-C/E","ap":4,"apFactor":"B","bd":6,"bdFactor":"","range":[45,120,300,625],"shots":5,"cost":2500,"reloadCost":250,"aff":"","massKg":10,"reloadMassG":1000,"burst":null,"recoil":null,"notes":"Gyrojet; encumbering"},
  {"name":"Gyroslug Carbine","subCategory":"Gyrojet","skillGroup":"Rifles","ar":"D/C-D-C/D","ap":4,"apFactor":"B","bd":4,"bdFactor":"","range":[20,50,120,260],"shots":20,"cost":800,"reloadCost":5,"aff":"","massKg":4,"reloadMassG":1840,"burst":null,"recoil":null,"notes":"Gyrojet"},
  {"name":"Gyroslug Carbine (Star King)","subCategory":"Gyrojet","skillGroup":"Rifles","ar":"D/X-C-D/D","ap":4,"apFactor":"B","bd":5,"bdFactor":"","range":[23,65,130,285],"shots":20,"cost":950,"reloadCost":15,"aff":"LA","massKg":5.2,"reloadMassG":2300,"burst":null,"recoil":null,"notes":"Gyrojet"},
  {"name":"Gyroslug Rifle","subCategory":"Gyrojet","skillGroup":"Rifles","ar":"D/B-C-C/D","ap":4,"apFactor":"B","bd":5,"bdFactor":"","range":[25,60,150,315],"shots":50,"cost":1000,"reloadCost":20,"aff":"","massKg":8,"reloadMassG":5800,"burst":null,"recoil":null,"notes":"Gyrojet"},
  {"name":"Dart Gun","subCategory":"Miscellaneous","skillGroup":"Pistols","ar":"C/A-A-A/C","ap":1,"apFactor":"B","bd":3,"bdFactor":"D","range":[1,4,6,10],"shots":1,"cost":40,"reloadCost":1,"aff":"","massKg":0.65,"reloadMassG":10,"burst":null,"recoil":null,"notes":""},
  {"name":"Flamer Pistol","subCategory":"Miscellaneous","skillGroup":"Pistols","ar":"C/B-B-B/E","ap":3,"apFactor":"B","bd":3,"bdFactor":"CS","range":[5,15,25,40],"shots":10,"cost":50,"reloadCost":1,"aff":"","massKg":1.2,"reloadMassG":800,"burst":null,"recoil":null,"notes":"Incendiary"},
  {"name":"Flare Pistol","subCategory":"Miscellaneous","skillGroup":"Pistols","ar":"C/A-A-A/B","ap":2,"apFactor":"B","bd":2,"bdFactor":"CS","range":[2,5,11,20],"shots":5,"cost":25,"reloadCost":2,"aff":"","massKg":0.4,"reloadMassG":20,"burst":null,"recoil":null,"notes":"See Emergency Flares, p. 312"},
  {"name":"Gas Capsule Pistol (Spitball)","subCategory":"Miscellaneous","skillGroup":"Pistols","ar":"C/E-D-C/B","ap":0,"apFactor":"B","bd":0,"bdFactor":"","range":[4,11,19,27],"shots":25,"cost":6,"reloadCost":2,"aff":"","massKg":1,"reloadMassG":40,"burst":null,"recoil":null,"notes":"BD depends on loaded gas payload (see footnote). -1 to attack roll; gas cartridges must be replaced after 200 shots (1 C-bill per gas cartridge)"},
  {"name":"LGB-46R Paint Gun","subCategory":"Miscellaneous","skillGroup":"Pistols","ar":"C/A-A-B/B","ap":0,"apFactor":"B","bd":0,"bdFactor":"","range":[1,2,3,4],"shots":15,"cost":50,"reloadCost":10,"aff":"","massKg":1.8,"reloadMassG":640,"burst":null,"recoil":null,"notes":"Fires liquid payload (typically paint or water)"},
  {"name":"Sonic Stunner","subCategory":"Miscellaneous","skillGroup":"Pistols","ar":"D/B-C-B/B","ap":0,"apFactor":"S","bd":4,"bdFactor":"D","range":[2,5,7,10],"shots":null,"pps":1,"cost":100,"reloadCost":null,"aff":"","massKg":0.6,"reloadMassG":null,"burst":null,"recoil":null,"subduing":true,"notes":"Subduing (**)"},
  {"name":"Tranq Gun","subCategory":"Miscellaneous","skillGroup":"Pistols","ar":"C/A-A-A/C","ap":2,"apFactor":"B","bd":4,"bdFactor":"D","range":[3,10,18,25],"shots":10,"cost":30,"reloadCost":1,"aff":"","massKg":1.5,"reloadMassG":40,"burst":null,"recoil":null,"subduing":true,"notes":"Only delivers its BD if the weapon's AP (plus the attack's MoS / 4, round down) exceeds the target's BAR. Otherwise, no BD is applied."},
  {"name":"Buccaneer Gel Gun","subCategory":"Miscellaneous","skillGroup":"Rifles","ar":"C/X-X-D/C","ap":2,"apFactor":"B","bd":4,"bdFactor":"D","range":[3,10,18,25],"shots":5,"cost":200,"reloadCost":20,"aff":"FW","massKg":2.5,"reloadMassG":850,"burst":null,"recoil":null,"subduing":true,"notes":"AP 0 vs. barriers/tactical armor; no recoil in zero-G; on hit, -2 to knockdown check"},
  {"name":"Ceres Arms Crowdbuster","subCategory":"Miscellaneous","skillGroup":"Rifles","ar":"D/X-F-D/C","ap":0,"apFactor":"S","bd":5,"bdFactor":"D","range":[2,6,10,15],"shots":null,"pps":2,"cost":150,"reloadCost":null,"aff":"CC","massKg":1,"reloadMassG":null,"burst":null,"recoil":null,"subduing":true,"notes":"Subduing (**)"},
  {"name":"Radium Sniper Rifle","subCategory":"Miscellaneous","skillGroup":"Rifles","ar":"E/F-X-F/F","ap":4,"apFactor":"S","bd":5,"bdFactor":"C","range":[95,350,750,1500],"shots":5,"pps":10,"cost":9500,"reloadCost":650,"aff":"TC","massKg":12,"reloadMassG":330,"burst":null,"recoil":null,"notes":"On successful hit that penetrates armor, injects target with 1 dose of radium poison (see Drugs and Poisons, p. 317)"}
];

/**
 * Support Weapons (ATOW pp. 267-270). Heavier man-portable/crew-served weapons.
 * Skill is per-record (Support Weapons, or Artillery for mortars). Ordnance
 * weapons (grenade launchers, mortars, missile & recoilless launchers) carry an
 * `ordnanceClass` instead of a fixed AP/BD. All `support` weaponType.
 */
export const SUPPORT_WEAPONS = [
  {"name":"Autocannon, Bearhunter","subCategory":"Machine Guns","skill":"Support Weapons","ar":"D/X-X-D/F","ap":7,"apFactor":"B","bd":7,"bdFactor":"B","ordnanceClass":null,"range":[14,60,120,200],"shots":180,"pps":null,"cost":3000,"reloadCost":200,"aff":"CLAN","massKg":40,"reloadMassG":9000,"burst":30,"recoil":-3,"crew":2,"notes":"BURST 30; RECOIL -3; CREW: 2; JAM ON FUMBLE"},
  {"name":"Autocannon, Semi-Portable","subCategory":"Machine Guns","skill":"Support Weapons","ar":"C/C-D-D/E","ap":6,"apFactor":"B","bd":3,"bdFactor":"B","ordnanceClass":null,"range":[25,75,200,550],"shots":200,"pps":null,"cost":2000,"reloadCost":150,"aff":"","massKg":25,"reloadMassG":8000,"burst":25,"recoil":-2,"crew":2,"notes":"BURST 25; RECOIL -2; CREW: 2"},
  {"name":"Machine Gun, Light","subCategory":"Machine Guns","skill":"Support Weapons","ar":"C/B-B-B/D","ap":5,"apFactor":"B","bd":3,"bdFactor":"B","ordnanceClass":null,"range":[30,80,190,450],"shots":45,"pps":null,"cost":400,"reloadCost":6,"aff":"","massKg":7,"reloadMassG":2000,"burst":15,"recoil":-2,"crew":null,"notes":"BURST 15; RECOIL -2"},
  {"name":"Machine Gun, Portable","subCategory":"Machine Guns","skill":"Support Weapons","ar":"C/B-B-B/D","ap":5,"apFactor":"B","bd":4,"bdFactor":"B","ordnanceClass":null,"range":[30,85,200,460],"shots":75,"pps":null,"cost":1000,"reloadCost":10,"aff":"","massKg":11.5,"reloadMassG":3000,"burst":15,"recoil":-2,"crew":null,"notes":"BURST 15; RECOIL -2; ENCUMBERING"},
  {"name":"Machine Gun, Semi-Portable","subCategory":"Machine Guns","skill":"Support Weapons","ar":"C/B-B-B/E","ap":5,"apFactor":"B","bd":4,"bdFactor":"B","ordnanceClass":null,"range":[40,95,225,500],"shots":80,"pps":null,"cost":1100,"reloadCost":10,"aff":"","massKg":20,"reloadMassG":4000,"burst":20,"recoil":-2,"crew":2,"notes":"BURST 20; RECOIL -2; CREW: 2"},
  {"name":"Machine Gun, Support","subCategory":"Machine Guns","skill":"Support Weapons","ar":"C/C-C-C/E","ap":5,"apFactor":"B","bd":5,"bdFactor":"B","ordnanceClass":null,"range":[45,100,250,625],"shots":100,"pps":null,"cost":1750,"reloadCost":50,"aff":"","massKg":44,"reloadMassG":5000,"burst":20,"recoil":-2,"crew":2,"notes":"BURST 20; RECOIL -2; CREW: 2"},
  {"name":"Support Needler, Firedrake","subCategory":"Machine Guns","skill":"Support Weapons","ar":"D/X-X-C/F","ap":3,"apFactor":"B","bd":7,"bdFactor":"BCS","ordnanceClass":null,"range":[16,35,55,80],"shots":30,"pps":null,"cost":500,"reloadCost":10,"aff":"LA","massKg":25,"reloadMassG":3000,"burst":10,"recoil":-2,"crew":2,"notes":"INCENDIARY; BURST 10; RECOIL -2; CREW: 2; NEEDLER*"},
  {"name":"Grenade Launcher","subCategory":"Grenade Launchers","skill":"Support Weapons","ar":"C/A-B-B/D","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"B","range":[20,55,130,200],"shots":10,"pps":null,"cost":465,"reloadCost":null,"aff":"","massKg":5,"reloadMassG":4500,"burst":null,"recoil":null,"crew":null,"notes":""},
  {"name":"Grenade Launcher, Compact","subCategory":"Grenade Launchers","skill":"Support Weapons","ar":"C/B-C-B/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"A","range":[15,40,90,150],"shots":1,"pps":null,"cost":290,"reloadCost":null,"aff":"","massKg":3,"reloadMassG":200,"burst":null,"recoil":null,"crew":null,"notes":"SIMPLE ACTION TO RELOAD"},
  {"name":"Grenade Launcher, Automatic","subCategory":"Grenade Launchers","skill":"Support Weapons","ar":"C/B-B-B/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"B","range":[20,45,110,180],"shots":20,"pps":null,"cost":975,"reloadCost":null,"aff":"","massKg":12,"reloadMassG":9000,"burst":5,"recoil":-2,"crew":null,"notes":"BURST 5; RECOIL -2"},
  {"name":"Grenade Launcher, Heavy","subCategory":"Grenade Launchers","skill":"Support Weapons","ar":"C/X-X-D/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"C","range":[20,60,150,250],"shots":20,"pps":null,"cost":1500,"reloadCost":null,"aff":"","massKg":15,"reloadMassG":12000,"burst":5,"recoil":-2,"crew":null,"notes":"BURST 5; RECOIL -2; ENCUMBERING"},
  {"name":"Grenade Launcher, Hvy. Auto","subCategory":"Grenade Launchers","skill":"Support Weapons","ar":"D/X-X-D/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"D","range":[25,65,150,240],"shots":20,"pps":null,"cost":4500,"reloadCost":null,"aff":"CLAN","massKg":20,"reloadMassG":12000,"burst":5,"recoil":-2,"crew":null,"notes":"BURST 5; RECOIL -2; ENCUMBERING"},
  {"name":"Mortar, Light","subCategory":"Mortars","skill":"Artillery","ar":"B/A-A-A/D","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"D","range":[40,100,250,565],"shots":1,"pps":null,"cost":1400,"reloadCost":null,"aff":"","massKg":50,"reloadMassG":2000,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2; INDIRECT; MINIMUM RANGE: 40"},
  {"name":"Mortar, Heavy","subCategory":"Mortars","skill":"Artillery","ar":"B/A-A-A/D","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"E","range":[100,180,400,900],"shots":1,"pps":null,"cost":5000,"reloadCost":null,"aff":"","massKg":220,"reloadMassG":4000,"burst":null,"recoil":null,"crew":3,"notes":"CREW: 3; INDIRECT; MINIMUM RANGE: 100"},
  {"name":"VLAW","subCategory":"Missiles","skill":"Support Weapons","ar":"C/A-B-B/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"C","range":[35,150,295,450],"shots":1,"pps":null,"cost":75,"reloadCost":null,"aff":"","massKg":2.2,"reloadMassG":null,"burst":null,"recoil":null,"crew":null,"notes":"CANNOT BE RELOADED"},
  {"name":"LAW","subCategory":"Missiles","skill":"Support Weapons","ar":"C/A-B-B/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"D","range":[55,200,335,560],"shots":1,"pps":null,"cost":350,"reloadCost":null,"aff":"","massKg":4,"reloadMassG":null,"burst":null,"recoil":null,"crew":null,"notes":"CANNOT BE RELOADED"},
  {"name":"LRM Launcher","subCategory":"Missiles","skill":"Support Weapons","ar":"D/X-X-D/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"C","range":[75,400,1000,2100],"shots":1,"pps":null,"cost":2000,"reloadCost":null,"aff":"","massKg":30,"reloadMassG":8300,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING"},
  {"name":"MRM Launcher","subCategory":"Missiles","skill":"Support Weapons","ar":"D/X-X-E/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"D","range":[65,300,1100,1500],"shots":1,"pps":null,"cost":2500,"reloadCost":null,"aff":"","massKg":30,"reloadMassG":5000,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING"},
  {"name":"SRM Launcher (Standard)","subCategory":"Missiles","skill":"Support Weapons","ar":"C/B-D-D/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"E","range":[60,225,425,740],"shots":2,"pps":null,"cost":1500,"reloadCost":null,"aff":"","massKg":30,"reloadMassG":20000,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING"},
  {"name":"SRM Launcher (Light)","subCategory":"Missiles","skill":"Support Weapons","ar":"C/C-C-C/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"E","range":[55,180,270,475],"shots":1,"pps":null,"cost":1500,"reloadCost":null,"aff":"","massKg":10,"reloadMassG":9000,"burst":null,"recoil":null,"crew":null,"notes":""},
  {"name":"SRM Launcher (Heavy)","subCategory":"Missiles","skill":"Support Weapons","ar":"C/C-D-D/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"E","range":[74,235,353,530],"shots":2,"pps":null,"cost":1500,"reloadCost":null,"aff":"","massKg":20,"reloadMassG":18000,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING"},
  {"name":"Mk 1 Light AA Weapon","subCategory":"Missiles","skill":"Support Weapons","ar":"D/E-F-D/E","ap":5,"apFactor":"B","bd":6,"bdFactor":"S","ordnanceClass":null,"range":[40,160,320,650],"shots":1,"pps":null,"cost":1000,"reloadCost":null,"aff":"","massKg":5,"reloadMassG":null,"burst":null,"recoil":null,"crew":null,"notes":"CANNOT BE RELOADED; +2 to attack roll vs. airborne targets; -5 vs. all others"},
  {"name":"Mk 2 Man-Portable AA Weapon","subCategory":"Missiles","ammoType":"","skill":"Support Weapons","ar":"D/F-X-D/E","ap":6,"apFactor":"B","bd":8,"bdFactor":"S","ordnanceClass":null,"range":[60,360,900,1800],"shots":4,"pps":null,"cost":3500,"reloadCost":1000,"aff":"","massKg":35,"reloadMassG":14000,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2; +2 to attack roll vs. airborne targets; -5 vs. all others"},
  {"name":"Recoilless Rifle, Light","subCategory":"Recoilless Rifles","skill":"Support Weapons","ar":"C/B-B-A/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"C","range":[50,180,375,600],"shots":1,"pps":null,"cost":300,"reloadCost":null,"aff":"","massKg":8,"reloadMassG":600,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING; BACK-BLAST 2M"},
  {"name":"Recoilless Rifle, Medium","subCategory":"Recoilless Rifles","skill":"Support Weapons","ar":"C/B-B-A/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"D","range":[60,200,390,640],"shots":1,"pps":null,"cost":2000,"reloadCost":null,"aff":"","massKg":32,"reloadMassG":2000,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2; BACK-BLAST 5M"},
  {"name":"Recoilless Rifle, Heavy","subCategory":"Recoilless Rifles","skill":"Support Weapons","ar":"C/B-B-A/E","ap":null,"apFactor":"","bd":null,"bdFactor":"","ordnanceClass":"E","range":[70,225,450,700],"shots":1,"pps":null,"cost":4000,"reloadCost":null,"aff":"","massKg":60,"reloadMassG":4000,"burst":null,"recoil":null,"crew":3,"notes":"CREW: 3; BACK-BLAST 10M"},
  {"name":"Dragonsbane Pulse Laser","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/X-X-D/E","ap":5,"apFactor":"E","bd":3,"bdFactor":"B","ordnanceClass":null,"range":[60,230,500,1250],"shots":15,"pps":null,"cost":5000,"reloadCost":null,"aff":"DC","massKg":7,"reloadMassG":null,"burst":15,"recoil":0,"crew":null,"notes":"BURST 15; RECOIL 0; must fire full burst and cannot be recharged"},
  {"name":"Hellbore Assault Laser","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/X-X-E/E","ap":6,"apFactor":"E","bd":6,"bdFactor":"","ordnanceClass":null,"range":[60,205,465,1100],"shots":null,"pps":10,"cost":2500,"reloadCost":null,"aff":"CS","massKg":10,"reloadMassG":null,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING"},
  {"name":"Support Laser","subCategory":"Support Energy","skill":"Support Weapons","ar":"D/C-D-D/E","ap":6,"apFactor":"E","bd":8,"bdFactor":"","ordnanceClass":null,"range":[100,325,760,1500],"shots":null,"pps":10,"cost":10000,"reloadCost":null,"aff":"","massKg":72,"reloadMassG":null,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2"},
  {"name":"Support Laser, Semi-Portable","subCategory":"Support Energy","skill":"Support Weapons","ar":"D/C-D-C/E","ap":5,"apFactor":"E","bd":7,"bdFactor":"","ordnanceClass":null,"range":[80,300,700,1450],"shots":null,"pps":7,"cost":5000,"reloadCost":null,"aff":"","massKg":40,"reloadMassG":null,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2"},
  {"name":"Support Laser, ER (Non-Clan)","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/X-X-E/E","ap":6,"apFactor":"E","bd":8,"bdFactor":"","ordnanceClass":null,"range":[110,400,800,1650],"shots":null,"pps":15,"cost":11250,"reloadCost":null,"aff":"FW","massKg":110,"reloadMassG":null,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2"},
  {"name":"Support Laser, ER (Clan)","subCategory":"Support Energy","skill":"Support Weapons","ar":"F/X-X-D/E","ap":6,"apFactor":"E","bd":10,"bdFactor":"","ordnanceClass":null,"range":[125,450,900,1700],"shots":null,"pps":15,"cost":11250,"reloadCost":null,"aff":"CLAN","massKg":100,"reloadMassG":null,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2"},
  {"name":"Support Laser, ER (Clan, Semi-Portable)","subCategory":"Support Energy","skill":"Support Weapons","ar":"F/X-X-C/E","ap":5,"apFactor":"E","bd":8,"bdFactor":"","ordnanceClass":null,"range":[100,350,775,1575],"shots":null,"pps":10,"cost":10000,"reloadCost":null,"aff":"CLAN","massKg":25,"reloadMassG":null,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2"},
  {"name":"Support Laser, Heavy","subCategory":"Support Energy","skill":"Support Weapons","ar":"D/D-F-D/E","ap":7,"apFactor":"E","bd":12,"bdFactor":"","ordnanceClass":null,"range":[150,500,900,1900],"shots":null,"pps":20,"cost":40000,"reloadCost":null,"aff":"","massKg":140,"reloadMassG":null,"burst":null,"recoil":null,"crew":3,"notes":"CREW: 3, RECHARGE: 1 TURN"},
  {"name":"Support Pulse Laser","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/D-F-D/E","ap":5,"apFactor":"E","bd":5,"bdFactor":"B","ordnanceClass":null,"range":[85,310,725,1500],"shots":null,"pps":7,"cost":16000,"reloadCost":null,"aff":"","massKg":150,"reloadMassG":null,"burst":15,"recoil":0,"crew":2,"notes":"BURST 15; RECOIL: 0; CREW: 2"},
  {"name":"Support Pulse Laser, Heavy","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/D-F-E/E","ap":6,"apFactor":"E","bd":5,"bdFactor":"B","ordnanceClass":null,"range":[120,425,850,1750],"shots":null,"pps":8,"cost":60000,"reloadCost":null,"aff":"","massKg":300,"reloadMassG":null,"burst":15,"recoil":0,"crew":4,"notes":"BURST 15; RECOIL: 0; CREW: 4"},
  {"name":"Support Pulse Laser, Semi-Portable","subCategory":"Support Energy","skill":"Support Weapons","ar":"F/X-X-D/E","ap":5,"apFactor":"E","bd":4,"bdFactor":"B","ordnanceClass":null,"range":[70,250,600,1300],"shots":null,"pps":6,"cost":12500,"reloadCost":null,"aff":"CLAN","massKg":40,"reloadMassG":null,"burst":10,"recoil":null,"crew":2,"notes":"BURST 10; CREW: 2"},
  {"name":"Heavy Support Laser, ER (Non-Clan)","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/X-X-D/E","ap":6,"apFactor":"E","bd":10,"bdFactor":"","ordnanceClass":null,"range":[175,625,1200,2250],"shots":null,"pps":20,"cost":80000,"reloadCost":null,"aff":"FW","massKg":250,"reloadMassG":null,"burst":null,"recoil":null,"crew":4,"notes":"CREW: 4"},
  {"name":"Heavy Support Laser, ER (Clan)","subCategory":"Support Energy","skill":"Support Weapons","ar":"F/X-E-D/E","ap":6,"apFactor":"E","bd":12,"bdFactor":"","ordnanceClass":null,"range":[200,750,1400,2500],"shots":null,"pps":20,"cost":80000,"reloadCost":null,"aff":"CLAN","massKg":240,"reloadMassG":null,"burst":null,"recoil":null,"crew":3,"notes":"CREW: 3"},
  {"name":"Heavy Support Laser, Semi-Portable (Clan)","subCategory":"Support Energy","skill":"Support Weapons","ar":"F/X-X-D/E","ap":6,"apFactor":"E","bd":10,"bdFactor":"","ordnanceClass":null,"range":[100,325,760,1500],"shots":null,"pps":15,"cost":20000,"reloadCost":null,"aff":"CLAN","massKg":150,"reloadMassG":null,"burst":null,"recoil":null,"crew":3,"notes":"CREW: 3; -1 to attack roll"},
  {"name":"Ultra-Heavy Support Laser (Clan)","subCategory":"Support Energy","skill":"Support Weapons","ar":"F/X-X-D/E","ap":7,"apFactor":"E","bd":14,"bdFactor":"","ordnanceClass":null,"range":[150,500,950,1900],"shots":null,"pps":30,"cost":100000,"reloadCost":null,"aff":"CLAN","massKg":250,"reloadMassG":null,"burst":null,"recoil":null,"crew":4,"notes":"CREW: 4; -1 to attack roll"},
  {"name":"Flamer, Man-Pack","subCategory":"Support Energy","skill":"Support Weapons","ar":"C/A-A-A/E","ap":3,"apFactor":"E","bd":5,"bdFactor":"CS","ordnanceClass":null,"range":[8,20,35,70],"shots":12,"pps":null,"cost":100,"reloadCost":2,"aff":"","massKg":15,"reloadMassG":8400,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING; INCENDIARY"},
  {"name":"Flamer, Heavy","subCategory":"Support Energy","skill":"Support Weapons","ar":"C/A-B-B/E","ap":3,"apFactor":"E","bd":7,"bdFactor":"CS","ordnanceClass":null,"range":[8,20,35,70],"shots":3,"pps":null,"cost":200,"reloadCost":200,"aff":"","massKg":25,"reloadMassG":2900,"burst":null,"recoil":null,"crew":2,"notes":"INCENDIARY; CREW: 2"},
  {"name":"Particle Cannon, Semi-Portable","subCategory":"Support Energy","skill":"Support Weapons","ar":"D/C-F-D/E","ap":4,"apFactor":"E","bd":8,"bdFactor":"S","ordnanceClass":null,"range":[60,225,475,1200],"shots":null,"pps":6,"cost":7000,"reloadCost":null,"aff":"","massKg":40,"reloadMassG":null,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2; RECHARGE: 1 TURN"},
  {"name":"Particle Cannon, Support","subCategory":"Support Energy","skill":"Support Weapons","ar":"D/C-F-C/E","ap":5,"apFactor":"E","bd":14,"bdFactor":"S","ordnanceClass":null,"range":[75,275,650,1400],"shots":null,"pps":10,"cost":45000,"reloadCost":null,"aff":"","massKg":1800,"reloadMassG":null,"burst":null,"recoil":null,"crew":5,"notes":"CREW: 5; RECHARGE: 2 TURNS"},
  {"name":"Plasma Rifle, Man-Portable","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/X-X-D/F","ap":5,"apFactor":"E","bd":10,"bdFactor":"CS","ordnanceClass":null,"range":[60,250,500,1000],"shots":10,"pps":5,"cost":7500,"reloadCost":10,"aff":"","massKg":30,"reloadMassG":18000,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING, INCENDIARY"},
  {"name":"TAG, Light (Man-Portable)","subCategory":"Support Energy","skill":"Support Weapons","ar":"E/F-X-E/D","ap":0,"apFactor":"E","bd":0,"bdFactor":"","ordnanceClass":null,"range":[150,500,950,1900],"shots":null,"pps":5,"cost":40000,"reloadCost":null,"aff":"","massKg":20,"reloadMassG":null,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING; targeting designator (no direct damage)"},
  {"name":"David Light Gauss Rifle","subCategory":"Support Gauss","skill":"Support Weapons","ar":"E/X-X-E/E","ap":5,"apFactor":"B","bd":5,"bdFactor":"","ordnanceClass":null,"range":[90,330,745,1535],"shots":8,"pps":8,"cost":6000,"reloadCost":20,"aff":"FW","massKg":18,"reloadMassG":2000,"burst":4,"recoil":-1,"crew":null,"notes":"BURST 4; RECOIL -1; ENCUMBERING"},
  {"name":"Grand Mauler Gauss Cannon","subCategory":"Support Gauss","skill":"Support Weapons","ar":"E/X-X-D/E","ap":6,"apFactor":"B","bd":6,"bdFactor":"","ordnanceClass":null,"range":[45,120,375,1000],"shots":5,"pps":6,"cost":5000,"reloadCost":5,"aff":"FS","massKg":14,"reloadMassG":4500,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING"},
  {"name":"King David Light Gauss Rifle","subCategory":"Support Gauss","skill":"Support Weapons","ar":"E/X-X-E/E","ap":6,"apFactor":"B","bd":5,"bdFactor":"","ordnanceClass":null,"range":[100,350,775,1575],"shots":80,"pps":8,"cost":8000,"reloadCost":200,"aff":"FW","massKg":30,"reloadMassG":20000,"burst":5,"recoil":-1,"crew":2,"notes":"BURST: 5; RECOIL -1, CREW: 2"},
  {"name":"Magshot Gauss Rifle","subCategory":"Support Gauss","skill":"Support Weapons","ar":"E/X-X-E/F","ap":6,"apFactor":"B","bd":7,"bdFactor":"","ordnanceClass":null,"range":[70,280,600,1250],"shots":20,"pps":3,"cost":8500,"reloadCost":10,"aff":"FS","massKg":45,"reloadMassG":16500,"burst":null,"recoil":null,"crew":2,"notes":"CREW: 2"},
  {"name":"Tsunami Heavy Gauss Rifle","subCategory":"Support Gauss","skill":"Support Weapons","ar":"E/X-X-D/E","ap":6,"apFactor":"B","bd":6,"bdFactor":"","ordnanceClass":null,"range":[45,135,400,1070],"shots":5,"pps":8,"cost":5500,"reloadCost":5,"aff":"DC","massKg":12.5,"reloadMassG":4500,"burst":null,"recoil":null,"crew":null,"notes":"ENCUMBERING"}
];

/**
 * Archaic Melee Weapons (ATOW p.261). Skill: Melee Weapons. All `melee`.
 * AP/BD like "3M/2" → ap 3, apFactor M, bd 2 (a trailing "D" on BD marks
 * subduing damage). The table's RANGE column is the weapon's reach in metres
 * (1 m unless noted). No ammunition.
 */
export const ARCHAIC_MELEE = [
  {"name":"Axe","subCategory":"Archaic","ar":"A/A-A-A/A","ap":3,"apFactor":"M","bd":2,"bdFactor":"","cost":25,"aff":"","massKg":4,"img":IMG_AXE,"notes":"-2 to attack roll"},
  {"name":"Blackjack/Sap","subCategory":"Archaic","ar":"A/A-A-A/A","ap":0,"apFactor":"M","bd":3,"bdFactor":"D","subduing":true,"cost":5,"aff":"","massKg":0.2,"img":IMG_BLUNT,"notes":"-2 to attack roll"},
  {"name":"Bokken","subCategory":"Archaic","ar":"A/B-B-B/A","ap":0,"apFactor":"M","bd":2,"bdFactor":"","cost":15,"aff":"DC","massKg":2,"img":IMG_BLADE,"notes":"+1 to attack roll"},
  {"name":"Club or Improvised","subCategory":"Archaic","ar":"A/A-A-A/A","ap":1,"apFactor":"M","bd":1,"bdFactor":"","cost":0,"aff":"","massKg":2,"img":IMG_BLUNT,"notes":""},
  {"name":"Dao","subCategory":"Archaic","ar":"A/C-C-C/B","ap":1,"apFactor":"M","bd":2,"bdFactor":"","cost":200,"aff":"CC","massKg":3,"img":IMG_BLADE,"notes":"+1 to attack roll"},
  {"name":"Fingernails, Carbon-Fiber Reinforced","subCategory":"Archaic","ar":"D/X-D-D/C","ap":1,"apFactor":"M","bd":1,"bdFactor":"","cost":1000,"aff":"CC","massKg":0,"img":IMG_KNIFE,"notes":"No effect vs. BAR 3+"},
  {"name":"Hatchet/Tomahawk","subCategory":"Archaic","ar":"A/A-A-A/A","ap":2,"apFactor":"M","bd":1,"bdFactor":"","cost":10,"aff":"","massKg":1,"img":IMG_AXE,"notes":"-2 to attack roll"},
  {"name":"Katana","subCategory":"Archaic","ar":"A/C-C-D/B","ap":2,"apFactor":"M","bd":2,"bdFactor":"","cost":250,"aff":"","massKg":2.5,"img":IMG_BLADE,"notes":"+1 to attack roll"},
  {"name":"Knife/Dagger/Bayonet","subCategory":"Archaic","ar":"A/A-A-A/A","ap":1,"apFactor":"M","bd":1,"bdFactor":"","cost":8,"aff":"","massKg":0.25,"img":IMG_KNIFE,"notes":""},
  {"name":"No-Dachi","subCategory":"Archaic","ar":"A/C-C-C/B","ap":1,"apFactor":"M","bd":3,"bdFactor":"","cost":300,"aff":"DC","massKg":4.5,"img":IMG_BLADE,"notes":""},
  {"name":"Nunchaku","subCategory":"Archaic","ar":"A/B-B-B/A","ap":1,"apFactor":"M","bd":1,"bdFactor":"","cost":10,"aff":"DC","massKg":1.5,"img":IMG_BLUNT,"notes":"Opponent -2 to defense roll"},
  {"name":"Pole Arm","subCategory":"Archaic","ar":"A/B-B-B/B","ap":1,"apFactor":"M","bd":2,"bdFactor":"","cost":50,"aff":"","massKg":6,"img":IMG_POLE,"notes":"Reach: 2 m"},
  {"name":"Scimitar","subCategory":"Archaic","ar":"A/C-C-C/B","ap":2,"apFactor":"M","bd":2,"bdFactor":"","cost":250,"aff":"","massKg":2.5,"img":IMG_BLADE,"notes":"+1 to attack roll"},
  {"name":"Staff","subCategory":"Archaic","ar":"A/A-A-A/A","ap":0,"apFactor":"M","bd":2,"bdFactor":"","cost":5,"aff":"","massKg":2.5,"img":IMG_POLE,"notes":""},
  {"name":"Sword","subCategory":"Archaic","ar":"A/A-A-A/B","ap":2,"apFactor":"M","bd":2,"bdFactor":"","cost":30,"aff":"","massKg":3,"img":IMG_BLADE,"notes":""},
  {"name":"Wakizashi","subCategory":"Archaic","ar":"A/C-C-C/B","ap":1,"apFactor":"M","bd":1,"bdFactor":"","cost":150,"aff":"DC","massKg":1,"img":IMG_BLADE,"notes":"+1 to attack roll"}
];

/**
 * Modern Melee Weapons (ATOW p.264). Skill: Melee Weapons. All `melee`, and all
 * powered — they draw Power Points from an attached power pack (SHOTS column is
 * PPS). Vibro weapons use the M(elee) damage factor; stun/neural weapons use
 * E(nergy) with a subduing (D) BD factor. RANGE column is reach in metres.
 */
export const MODERN_MELEE = [
  {"name":"Medusa Whip","subCategory":"Modern","ar":"E/X-F-E/E","ap":0,"apFactor":"E","bd":1,"bdFactor":"D","subduing":true,"pps":1,"cost":2200,"aff":"CLAN","massKg":0.45,"ammoType":"power-pack","img":IMG_STUN,"notes":"Reach: 3 m; +1D BD per +0.25 PPS spent, to weapon maximum"},
  {"name":"Mini Stunstick","subCategory":"Modern","ar":"C/B-A-A/B","ap":0,"apFactor":"E","bd":3,"bdFactor":"D","subduing":true,"pps":1,"cost":50,"aff":"","massKg":0.15,"ammoType":"power-pack","img":IMG_STUN,"notes":"Do not add STR damage"},
  {"name":"Neural Lash","subCategory":"Modern","ar":"D/E-E-D/C","ap":0,"apFactor":"E","bd":5,"bdFactor":"D","subduing":true,"pps":1,"cost":750,"aff":"DC","massKg":0.1,"ammoType":"power-pack","img":IMG_STUN,"notes":"Reach: 2 m; do not add STR damage"},
  {"name":"Neural Whip","subCategory":"Modern","ar":"D/F-F-E/E","ap":0,"apFactor":"E","bd":5,"bdFactor":"D","subduing":true,"pps":2,"cost":500,"aff":"DC","massKg":0.3,"ammoType":"power-pack","img":IMG_STUN,"notes":"Do not add STR damage"},
  {"name":"Stunstick","subCategory":"Modern","ar":"C/A-A-A/B","ap":0,"apFactor":"E","bd":4,"bdFactor":"D","subduing":true,"pps":1,"cost":200,"aff":"","massKg":0.2,"ammoType":"power-pack","img":IMG_STUN,"notes":"Do not add STR damage"},
  {"name":"Stun-Staff, Single-End","subCategory":"Modern","ar":"C/A-C-A/B","ap":0,"apFactor":"E","bd":4,"bdFactor":"D","subduing":true,"pps":1,"cost":300,"aff":"","massKg":3,"ammoType":"power-pack","img":IMG_STUN,"notes":"Reach: 2 m"},
  {"name":"Stun-Staff, Double-End","subCategory":"Modern","ar":"C/A-C-A/B","ap":0,"apFactor":"E","bd":4,"bdFactor":"D","subduing":true,"pps":2,"cost":500,"aff":"","massKg":3,"ammoType":"power-pack","img":IMG_STUN,"notes":"Reach: 2 m"},
  {"name":"Monowire","subCategory":"Modern","ar":"E/E-F-E/E","ap":4,"apFactor":"M","bd":5,"bdFactor":"","pps":1,"cost":200,"aff":"","massKg":0.25,"ammoType":"power-pack","img":IMG_VIBRO,"notes":"Reach: adjacent (monofilament garrote)"},
  {"name":"Vibroaxe","subCategory":"Modern","ar":"E/C-D-D/C","ap":6,"apFactor":"M","bd":4,"bdFactor":"","pps":2,"cost":150,"aff":"CC","massKg":5,"ammoType":"power-pack","img":IMG_VIBRO,"notes":"-1 to attack roll"},
  {"name":"Vibroblade/Vibrodagger","subCategory":"Modern","ar":"D/B-C-B/C","ap":6,"apFactor":"M","bd":2,"bdFactor":"","pps":1,"cost":100,"aff":"CC","massKg":0.35,"ammoType":"power-pack","img":IMG_VIBRO,"notes":""},
  {"name":"Vibrokatana","subCategory":"Modern","ar":"E/E-E-D/D","ap":6,"apFactor":"M","bd":3,"bdFactor":"","pps":2,"cost":350,"aff":"DC","massKg":1,"ammoType":"power-pack","img":IMG_VIBRO,"notes":"+1 to attack roll"},
  {"name":"Vibromace","subCategory":"Modern","ar":"D/X-F-E/E","ap":3,"apFactor":"M","bd":5,"bdFactor":"","pps":3,"cost":540,"aff":"CF","massKg":6,"ammoType":"power-pack","img":IMG_VIBRO,"notes":"-2 to attack roll"},
  {"name":"Vibrosword","subCategory":"Modern","ar":"E/D-D-C/D","ap":6,"apFactor":"M","bd":3,"bdFactor":"","pps":1,"cost":300,"aff":"","massKg":2.5,"ammoType":"power-pack","img":IMG_VIBRO,"notes":""},
  {"name":"Vibrosword, Clan","subCategory":"Modern","ar":"F/X-F-E/D","ap":7,"apFactor":"M","bd":3,"bdFactor":"","pps":2,"cost":500,"aff":"CLAN","massKg":4,"ammoType":"power-pack","img":IMG_VIBRO,"notes":""}
];

/**
 * Archaic Ranged Weapons (ATOW p.261). Skill: Archery. All `archaic`. AP/BD
 * uses the B(allistic) factor. RANGE is the usual four bands. Arrows/bolts are
 * tracked as loose reloads (reloadCost/reloadMass) rather than a magazine.
 */
export const ARCHERY = [
  {"name":"Short Bow","subCategory":"Bows","ar":"A/A-A-A/A","ap":2,"apFactor":"B","bd":1,"bdFactor":"","range":[8,20,50,100],"shots":1,"cost":10,"reloadCost":1,"aff":"","massKg":0.8,"reloadMassG":60,"img":IMG_BOW,"notes":"Simple Action to reload"},
  {"name":"Longbow","subCategory":"Bows","ar":"A/B-B-B/A","ap":2,"apFactor":"B","bd":2,"bdFactor":"","range":[10,30,80,175],"shots":1,"cost":20,"reloadCost":2,"aff":"","massKg":1.5,"reloadMassG":70,"img":IMG_BOW,"notes":"Simple Action to reload"},
  {"name":"Compound Bow","subCategory":"Bows","ar":"C/B-A-A/A","ap":2,"apFactor":"B","bd":2,"bdFactor":"","range":[10,25,70,160],"shots":1,"cost":15,"reloadCost":2,"aff":"","massKg":1,"reloadMassG":70,"img":IMG_BOW,"notes":"Simple Action to reload; +1 to attack roll"},
  {"name":"Hankyu","subCategory":"Bows","ar":"A/C-C-C/A","ap":2,"apFactor":"B","bd":1,"bdFactor":"","range":[8,20,55,110],"shots":1,"cost":15,"reloadCost":1,"aff":"DC","massKg":0.8,"reloadMassG":60,"img":IMG_BOW,"notes":"Simple Action to reload"},
  {"name":"Daikyu","subCategory":"Bows","ar":"A/C-D-D/A","ap":2,"apFactor":"B","bd":2,"bdFactor":"","range":[10,25,60,125],"shots":1,"cost":30,"reloadCost":2,"aff":"DC","massKg":1,"reloadMassG":70,"img":IMG_BOW,"notes":"Simple Action to reload"},
  {"name":"Crossbow, Basic","subCategory":"Crossbows","ar":"A/A-A-A/A","ap":3,"apFactor":"B","bd":2,"bdFactor":"","range":[5,16,30,70],"shots":1,"cost":10,"reloadCost":1,"aff":"","massKg":2,"reloadMassG":50,"img":IMG_CROSSBOW,"notes":"Simple Action to reload"},
  {"name":"Crossbow, Heavy","subCategory":"Crossbows","ar":"A/A-A-A/A","ap":3,"apFactor":"B","bd":3,"bdFactor":"","range":[5,20,40,100],"shots":1,"cost":10,"reloadCost":1,"aff":"","massKg":4,"reloadMassG":60,"img":IMG_CROSSBOW,"notes":"Simple Action to reload"}
];

/**
 * Thrown Weapons (ATOW p.261). Skill: Thrown Weapons. All `archaic`. Their
 * effective range is not fixed — it equals the thrower's STR + DEX in metres
 * (×1/×2/×3/×4 for Short/Medium/Long/Extreme), so no range bands are stored;
 * the formula (and any per-weapon modifier) is captured in the notes.
 */
const THROWN_RANGE_NOTE = 'Range = (STR + DEX) m: ×1 Short, ×2 Medium, ×3 Long, ×4 Extreme.';
export const THROWN = [
  {"name":"Dart","subCategory":"Aerodynamic","ar":"A/A-A-A/A","ap":1,"apFactor":"M","bd":1,"bdFactor":"","cost":3,"aff":"","massKg":0.01,"img":IMG_THROWN,"notes":`+1 to-hit; half thrown-weapon range (round down). ${THROWN_RANGE_NOTE}`},
  {"name":"Shuriken","subCategory":"Aerodynamic","ar":"A/B-B-B/A","ap":2,"apFactor":"M","bd":1,"bdFactor":"","cost":5,"aff":"DC","massKg":0.1,"img":IMG_THROWN,"notes":`Extreme range = 6× Short. ${THROWN_RANGE_NOTE}`},
  {"name":"Knife, Throwing","subCategory":"Bladed","ar":"A/C-C-C/B","ap":2,"apFactor":"M","bd":1,"bdFactor":"","cost":8,"aff":"","massKg":0.25,"img":IMG_THROWN,"notes":THROWN_RANGE_NOTE},
  {"name":"Hatchet/Tomahawk (Thrown)","subCategory":"Bladed","ar":"A/A-A-A/A","ap":3,"apFactor":"M","bd":1,"bdFactor":"","cost":10,"aff":"","massKg":1,"img":IMG_THROWN,"notes":THROWN_RANGE_NOTE},
  {"name":"Spear","subCategory":"Bladed","ar":"A/B-B-B/B","ap":2,"apFactor":"M","bd":2,"bdFactor":"","cost":15,"aff":"","massKg":5,"img":IMG_THROWN,"notes":`Double thrown-weapon range. ${THROWN_RANGE_NOTE}`}
];

/**
 * Standard Explosives — Grenades (ATOW p.277). Skill: Thrown Weapons.
 * `explosives` weaponType. The three basic grenades carry an ordnance class
 * (A/B/C) and take their AP/BD from the loaded munition (like a launcher, but
 * thrown); the rocket-assisted grenade is self-contained with fixed AP/BD.
 * Throw range is STR-based (STR ×1/2/3/4), captured in notes.
 */
const GRENADE_RANGE_NOTE = 'Range = STR m: ×1 Short, ×2 Medium, ×3 Long, ×4 Extreme.';
export const GRENADES = [
  {"name":"Grenade, Micro","subCategory":"Grenades","ar":"C/B-C-C/E","ordnanceClass":"A","ammoType":"grenade","shots":1,"cost":2,"aff":"","massKg":0.2,"img":IMG_GRENADE,"notes":`Indirect. ${GRENADE_RANGE_NOTE}`},
  {"name":"Grenade, Mini","subCategory":"Grenades","ar":"C/B-B-B/E","ordnanceClass":"B","ammoType":"grenade","shots":1,"cost":10,"aff":"","massKg":0.45,"img":IMG_GRENADE,"notes":`Indirect. ${GRENADE_RANGE_NOTE}`},
  {"name":"Grenade","subCategory":"Grenades","ar":"C/A-A-A/E","ordnanceClass":"C","ammoType":"grenade","shots":1,"cost":20,"aff":"","massKg":0.6,"img":IMG_GRENADE,"notes":`Indirect. ${GRENADE_RANGE_NOTE}`},
  {"name":"Grenade, Rocket-Assisted","subCategory":"Grenades","ar":"C/X-X-D/E","ap":5,"apFactor":"X","bd":10,"bdFactor":"A","shots":1,"cost":50,"aff":"","massKg":0.6,"img":IMG_GRENADE,"notes":`Indirect; -2 to attack; in rocket-assisted mode range ×5 and BD -2. ${GRENADE_RANGE_NOTE}`}
];

/**
 * Standard Explosives — Mines (ATOW p.277). Skill: Demolitions. `explosives`
 * weaponType. Each mine detonates as an ordnance class (D/E) — attach the
 * ordnance munition (anti-personnel, HE, inferno, …) to set its payload. The
 * Sea/Land entries are minefield deployment options, not standalone items.
 */
export const MINES = [
  {"name":"Mine, Active","subCategory":"Mines","skill":"Demolitions","ar":"E/X-X-D/E","ordnanceClass":"D","ammoType":"mine","cost":1000,"aff":"CC","massKg":5,"img":IMG_MINE,"notes":"-4 to detonation check vs. jumping units or hovercraft immediately overhead"},
  {"name":"Mine, Command-Detonated","subCategory":"Mines","skill":"Demolitions","ar":"C/B-B-B/E","ordnanceClass":"E","ammoType":"mine","cost":75,"aff":"","massKg":0.6,"img":IMG_MINE,"notes":"Will not detonate unless triggered by a friendly unit with working comms"},
  {"name":"Mine, Standard","subCategory":"Mines","skill":"Demolitions","ar":"B/A-A-A/E","ordnanceClass":"E","ammoType":"mine","cost":50,"aff":"","massKg":0.5,"img":IMG_MINE,"notes":"+4 to detonation check vs. hovercraft; may not attack jumping units overhead"},
  {"name":"Mine, Vibrabomb","subCategory":"Mines","skill":"Demolitions","ar":"D/B-D-C/E","ordnanceClass":"E","ammoType":"mine","cost":500,"aff":"","massKg":1,"img":IMG_MINE,"notes":"Triggered by a tonnage setting (see p.177, TO:AR)"},
  {"name":"Sea Mines (deployment)","subCategory":"Mines","skill":"Demolitions","ar":"","ap":0,"apFactor":"","bd":0,"bdFactor":"","cost":0,"aff":"","massKg":0,"img":IMG_MINE,"notes":"Minefield deployment option: ×2 cost, ×1 mass of the base mine; deployable in water up to 72 m deep. Uses the deployed mine's stats."},
  {"name":"Land Mines (deployment)","subCategory":"Mines","skill":"Demolitions","ar":"","ap":0,"apFactor":"","bd":0,"bdFactor":"","cost":0,"aff":"","massKg":0,"img":IMG_MINE,"notes":"Minefield deployment option: ×1 cost, ×1 mass of the base mine; deployable on land or underwater (on the water-feature floor) to a max depth of 15 m. Uses the deployed mine's stats."}
];

/**
 * Demolitions — Charges & tools (ATOW p.277). Skill: Demolitions. `explosives`
 * weaponType. Self-contained explosives with fixed AP/BD (X/A factors) that
 * shed damage with distance; the Demolition Kit is a rigging tool (no damage).
 */
export const CHARGES = [
  {"name":"C8, Blasting Block","subCategory":"Charges","skill":"Demolitions","ar":"D/B-B-B/D","ap":7,"apFactor":"X","bd":10,"bdFactor":"A","shots":1,"cost":50,"aff":"","massKg":1,"img":IMG_CHARGE,"notes":"-4 AP/-4 BD per metre from the blast"},
  {"name":"C8, Satchel Charge","subCategory":"Charges","skill":"Demolitions","ar":"D/B-D-C/E","ap":8,"apFactor":"X","bd":12,"bdFactor":"A","shots":1,"cost":210,"aff":"","massKg":4.5,"img":IMG_CHARGE,"notes":"-2 AP/-2 BD per metre; STR-based throw range (×0.5/1/1.5/2 for S/M/L/E) applies when thrown as a grenade"},
  {"name":"Demolition Kit","subCategory":"Charges","skill":"Demolitions","ar":"C/A-C-B/D","ap":0,"apFactor":"","bd":0,"bdFactor":"","shots":12,"cost":200,"aff":"","massKg":2,"img":IMG_CHARGE,"notes":"Rigs up to 12 explosives for remote or timed detonation; +1 to the Demolitions roll to rig explosives (no direct damage)"},
  {"name":"Pentaglycerine","subCategory":"Charges","skill":"Demolitions","ar":"D/C-E-D/D","ap":7,"apFactor":"X","bd":10,"bdFactor":"A","shots":1,"cost":150,"aff":"","massKg":0.2,"img":IMG_CHARGE,"notes":"-2 AP/-2 BD per metre from the blast"}
];

/** All weapon seed entries (expanded), consumed by the weapon seeder. */
export const WEAPON_SEED = [
  ...SMALL_ARMS.map(r => ({ skill: 'Small Arms', weaponType: 'smallarms', ...r })),
  ...SUPPORT_WEAPONS.map(r => ({ weaponType: 'support', ...r })),
  ...ARCHAIC_MELEE.map(r => ({ skill: 'Melee Weapons', weaponType: 'melee', ...r })),
  ...MODERN_MELEE.map(r => ({ skill: 'Melee Weapons', weaponType: 'melee', ...r })),
  ...ARCHERY.map(r => ({ skill: 'Archery', weaponType: 'archaic', ...r })),
  ...THROWN.map(r => ({ skill: 'Thrown Weapons', weaponType: 'archaic', ...r })),
  ...GRENADES.map(r => ({ skill: 'Thrown Weapons', weaponType: 'explosives', ...r })),
  ...MINES.map(r => ({ weaponType: 'explosives', ...r })),
  ...CHARGES.map(r => ({ weaponType: 'explosives', ...r }))
].map(toWeaponSeed);
