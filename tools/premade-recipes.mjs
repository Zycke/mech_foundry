/**
 * The choices behind the ready-made characters. tools/build-premade.mjs plays each one through the real
 * character wizard with the strict rules on and writes module/data/premade-characters.mjs.
 *
 * `attrs`: the scores aimed for. `skills`: the levels aimed for, most wanted first; also the order in which free
 * Skill picks are made. `traits`: the same for Trait picks (in TP). `sub`: which subskill an "/Any" grant becomes.
 * `first`: Traits the role can't do without, in TP (bought before anything optional). `buy`: negative Traits taken for more XP (p. 97).
 * `gear`: `issued` belongs to the employer (the Issued Gear rule, p. 100: up to E/D/D, or F/D/D for a Clan);
 * `bought` comes out of the starting C-bills and stays within the gear rating. Each: [name, how many, { worn, stored, load }]; what is `stored`
 * stays in the cockpit or the locker and weighs nothing.
 */
const ACADEMY = 'Military Academy', ENLIST = 'Military Enlistment', TOUR = 'Tour of Duty';

export const RECIPES = [
  {
    key: 'mech-davion', role: 'MechWarrior', name: 'Tamsin Okoro', rank: 'MechWarrior',
    blurb: 'Federated Suns MechWarrior out of a military academy, one tour behind them. A steady gunner who would rather be asked than ordered.',
    look: { height: '172 cm', weight: '66 kg', hair: 'Black, cropped', eyes: 'Brown' },
    origin: ['Federated Suns (House Davion)', 'crucis-march'], s1: 'Blue Collar', s2: 'Military School',
    school: [ACADEMY, 'Basic Training', ['MechWarrior']], s4: [TOUR],
    attrs: { rfl: 6, dex: 5, wil: 5, int: 4, bod: 4, str: 4, cha: 3, edg: 2 },
    skills: { "Gunnery/'Mech": 5, "Piloting/'Mech": 4, 'Sensor Operations': 3, 'Tactics/Land': 2, 'Small Arms': 3, 'Technician/Mechanical': 2, 'Perception': 3, 'Leadership': 2 },
    first: { Vehicle: 3, Rank: 3 },
    traits: { Equipped: 1 }, buy: [['In For Life', -3]], sub: { Interest: ['Solaris Games'] },
    gear: {
      issued: [['MW IS Regular Neurohelmet, Standard', 1, { stored: true }], ['MW IS Regular Cooling Vest', 1, { worn: true }], ['MW IS Regular Shorts', 1, { worn: true }], ['MW IS Regular Plasteel Boots', 1, { worn: true }], ['Auto-Pistol (Magnum)', 1, { worn: true, load: 'Standard Rounds (Ballistic)' }]],
      bought: [['Military Communicator'], ['Basic Field Kit', 1, { stored: true }], ['Medical Kit'], ['Medipatch', 2], ['Stimpatch', 4], ['Knife/Dagger/Bayonet'], ['Fatigues', 1, { stored: true }], ['Combat Boots', 1, { stored: true }]]
    }
  },
  {
    key: 'mech-falcon', role: 'MechWarrior', name: 'Dara', rank: 'MechWarrior',
    blurb: 'Trueborn MechWarrior of Clan Jade Falcon, without a Bloodname so far. Deadly in the cockpit, and with little patience for anything outside it.',
    look: { height: '178 cm', weight: '70 kg', hair: 'Red, tied back', eyes: 'Green' },
    origin: ['Invading Clan', 'jade-falcon', 'mechwarrior'], phenotype: 'mechwarrior', s1: 'Trueborn Crèche', s2: 'Trueborn Sibko', v2: 'mechwarrior', s4: [TOUR],
    attrs: { rfl: 7, dex: 7, int: 4, wil: 5, bod: 4, str: 4, cha: 2, edg: 2 },
    skills: { "Gunnery/'Mech": 5, "Piloting/'Mech": 5, 'Sensor Operations': 4, 'Tactics/Land': 3, 'Small Arms': 3, 'Martial Arts': 3, 'Perception': 2 },
    first: { Vehicle: 3, Rank: 3 },
    traits: { Equipped: 1 }, buy: [['In For Life', -3], ['Enemy', -2]], sub: { Interest: ['Clan Remembrance'] },
    gear: {
      issued: [['MW Clan Neurohelmet, Clan', 1, { stored: true }], ['MW Clan Cooling Suit', 1, { worn: true }], ['Plasteel Boots', 1, { worn: true }], ['ER Laser Pistol', 1, { worn: true, load: 'Power Pack (Clan)' }]],
      bought: [['Military Communicator'], ['Basic Field Kit', 1, { stored: true }], ['Medical Kit'], ['Medipatch', 2], ['Stimpatch, Clan', 2], ['Knife/Dagger/Bayonet'], ['Jump Suit', 1, { stored: true }]]
    }
  },
  {
    key: 'aero-steiner', role: 'Aerospace pilot', name: 'Joris Lindqvist', rank: 'Pilot',
    blurb: 'Lyran fighter pilot from a well-off family. Learned to fly before learning to drive, and is still better at it.',
    look: { height: '181 cm', weight: '77 kg', hair: 'Blond', eyes: 'Grey' },
    origin: ['Lyran Alliance (House Steiner)', 'donegal'], s1: 'White Collar', s2: 'Preparatory School',
    school: [ACADEMY, 'Basic Training (Naval)', ['Pilot – Aerospace (Combat)']], s4: [TOUR],
    attrs: { rfl: 6, dex: 5, int: 4, wil: 4, bod: 4, str: 4, cha: 3, edg: 2 },
    skills: { 'Gunnery/Aerospace': 5, 'Piloting/Aerospace': 5, 'Sensor Operations': 3, 'Tactics/Space': 2, 'Navigation/Space': 2, 'Navigation/Air': 2, 'Zero-G Operations': 2, 'Small Arms': 2, 'Perception': 2 },
    first: { Wealth: 3, Vehicle: 2, Rank: 3 },
    traits: { 'G-Tolerance': 1 },
    buy: [['In For Life', -3]], sub: { Interest: ['Fast Aircraft', 'Wine'] },
    gear: {
      issued: [["Aerospace Pilot Pilot's Neurohelmet", 1, { stored: true }], ['Aerospace Pilot Combat Flight Suit', 1, { worn: true }], ['Aerospace Pilot Flight Gloves', 1, { worn: true }], ['Aerospace Pilot Boots', 1, { worn: true }], ['Auto-Pistol (M&G Service Auto)', 1, { worn: true, load: 'Standard Rounds (Ballistic)' }]],
      bought: [['Military Communicator'], ['Basic Field Kit', 1, { stored: true }], ['Medical Kit'], ['Medipatch', 2], ['Stimpatch', 4], ['Micheaux Electronic Binoculars'], ['SatNav Receiver'], ['Emergency Rations', 5, { stored: true }], ['Emergency Flares', 2], ['Concealed Flak Vest', 1, { stored: true }], ['Jump Suit', 1, { stored: true }]]
    }
  },
  {
    key: 'aero-raven', role: 'Aerospace pilot', name: 'Ilka', rank: 'Pilot',
    blurb: 'Trueborn fighter pilot of Clan Snow Raven. Light, quick and at home in free fall; breaks easily on the ground.',
    look: { height: '160 cm', weight: '48 kg', hair: 'White-blond', eyes: 'Dark blue' },
    origin: ['Invading Clan', 'snow-raven', 'aerospace'], phenotype: 'aerospace', s1: 'Trueborn Crèche', s2: 'Trueborn Sibko', v2: 'aerospace', s4: [TOUR],
    attrs: { rfl: 8, dex: 8, wil: 5, int: 4, bod: 3, str: 3, cha: 2, edg: 2 },
    skills: { 'Gunnery/Aerospace': 5, 'Piloting/Aerospace': 6, 'Sensor Operations': 4, 'Navigation/Space': 3, 'Tactics/Space': 3, 'Zero-G Operations': 3, 'Small Arms': 3, 'Perception': 2 },
    first: { Vehicle: 2, Rank: 3 },
    traits: { Equipped: 1 }, buy: [['In For Life', -3], ['Enemy', -2]], sub: { Interest: ['Clan Remembrance'] },
    gear: {
      issued: [["Aerospace Pilot Pilot's Neurohelmet", 1, { stored: true }], ['Aerospace Pilot Combat Flight Suit', 1, { worn: true }], ['Aerospace Pilot Flight Gloves', 1, { worn: true }], ['Aerospace Pilot Boots', 1, { worn: true }], ['ER Laser Pistol', 1, { worn: true, load: 'Power Pack (Clan)' }]],
      bought: [['Military Communicator'], ['Basic Field Kit', 1, { stored: true }], ['Medical Kit'], ['Medipatch', 2], ['Stimpatch, Clan', 2], ['Emergency Rations', 5, { stored: true }], ['Emergency Flares', 2], ['Jump Suit', 1, { stored: true }]]
    }
  },
  {
    key: 'ba-bear', role: 'Battle armor', name: 'Torvald', rank: 'Point Commander',
    blurb: 'Elemental of Clan Ghost Bear: two and a half metres tall and slow to anger. Leads a Point by going first.',
    look: { height: '246 cm', weight: '182 kg', hair: 'Shaved', eyes: 'Pale blue' },
    origin: ['Invading Clan', 'ghost-bear', 'elemental'], phenotype: 'elemental', s1: 'Trueborn Crèche', s2: 'Trueborn Sibko', v2: 'elemental', s4: [TOUR],
    attrs: { str: 8, bod: 8, rfl: 5, dex: 5, wil: 5, int: 4, cha: 3, edg: 2 },
    skills: { 'Gunnery/Battlesuit': 5, 'Piloting/Battlesuit': 5, 'Melee Weapons': 4, 'Martial Arts': 4, 'Small Arms': 4, 'Climbing': 3, 'Tactics/Infantry': 3, 'Sensor Operations': 3, 'Perception': 2 },
    first: { Vehicle: 3, Rank: 3 },
    traits: { Equipped: 1 }, buy: [['In For Life', -3], ['Enemy', -2]], sub: { Interest: ['Wood Carving'] },
    gear: {
      issued: [['Avenger CCW', 1, { worn: true, load: 'Shotgun Shells' }], ['Flak Suit', 1, { worn: true }], ['Standard Combat Helmet', 1, { worn: true }], ['Shotgun Shells', 1]],
      bought: [['Military Communicator'], ['Basic Field Kit', 1, { stored: true }], ['Medical Kit'], ['Medipatch', 2], ['Stimpatch, Clan', 2], ['Axe', 1, { worn: true }], ['Jump Suit'], ['Combat Boots', 1, { worn: true }]]
    }
  },
  {
    key: 'ba-kurita', role: 'Battle armor', name: 'Hana Mori', rank: 'Trooper',
    blurb: 'Draconis Combine battlesuit trooper, picked from the line infantry for strength and calm. Never misses drill.',
    look: { height: '184 cm', weight: '88 kg', hair: 'Black, shaved sides', eyes: 'Black' },
    origin: ['Draconis Combine (House Kurita)', 'benjamin'], s1: 'Blue Collar', s2: 'Military School',
    school: [ACADEMY, 'Basic Training', ['Infantry'], ['Pilot – Battle Armor']], s4: [TOUR],
    attrs: { str: 6, bod: 6, rfl: 5, dex: 5, wil: 5, int: 4, cha: 3, edg: 2 },
    skills: { 'Gunnery/Battlesuit': 4, 'Piloting/Battlesuit': 4, 'Small Arms': 3, 'Martial Arts': 3, 'Sensor Operations': 2, 'Tactics/Land': 2, 'Climbing': 2, 'Support Weapons': 2, 'Perception': 2 },
    first: { Vehicle: 3, Rank: 3 },
    traits: { Equipped: 1 }, buy: [['In For Life', -3]], sub: { Interest: ['Calligraphy'] },
    gear: {
      issued: [['Draconis Helmet', 1, { worn: true }], ['Draconis Suit', 1, { worn: true }], ['Draconis Boots', 1, { worn: true }], ['Draconis Gloves', 1, { worn: true }], ['Submachine Gun', 1, { worn: true, load: 'Standard Rounds (Ballistic)' }], ['Standard Rounds (Ballistic)', 2]],
      bought: [['Military Communicator'], ['Basic Field Kit', 1, { stored: true }], ['Medical Kit'], ['Medipatch', 2], ['Stimpatch', 4], ['Knife/Dagger/Bayonet', 1, { worn: true }], ['Jump Suit']]
    }
  },
  {
    key: 'inf-liao', role: 'Infantry', name: 'Wen Sheng', rank: 'Senior Trainee',
    blurb: 'Capellan rifle trooper fresh out of training: no tour yet, and it shows. A good low-powered opponent or a first character.',
    look: { height: '170 cm', weight: '65 kg', hair: 'Black', eyes: 'Brown' },
    origin: ['Capellan Confederation (House Liao)', 'capellan-commonality'], s1: 'Farm', s2: 'High School',
    school: [ENLIST, 'Basic Training', ['Infantry']], s4: [],
    attrs: { rfl: 5, dex: 5, bod: 5, str: 5, wil: 5, int: 4, cha: 3, edg: 4 },
    skills: { 'Small Arms': 4, 'Martial Arts': 3, 'Stealth': 3, 'Running': 3, 'Climbing': 2, 'Support Weapons': 3, 'Thrown Weapons/Blades': 1, 'MedTech/General': 2, 'Tactics/Infantry': 2, 'Perception': 3 },
    first: { Rank: 2 },
    traits: { Citizenship: 2, Toughness: 3, Equipped: 1 }, buy: [['In For Life', -3]], sub: { Interest: ['Folk Songs'] },
    gear: {
      issued: [['Capellan Helmet', 1, { worn: true }], ['Capellan Suit', 1, { worn: true }], ['Capellan Boots', 1, { worn: true }], ['Rifle (Automatic)', 1, { worn: true, load: 'Standard Rounds (Ballistic)' }], ['Standard Rounds (Ballistic)', 2]],
      bought: [['Military Communicator'], ['Basic Field Kit'], ['Medical Kit'], ['Medipatch', 2], ['Knife/Dagger/Bayonet', 1, { worn: true }], ['Compass'], ['Emergency Rations', 5]]
    }
  },
  {
    key: 'inf-taurian', role: 'Infantry', name: 'Marisol Pike', rank: 'Trooper',
    blurb: 'Taurian machine gunner with two tours behind them. Trusts dirt, a full belt and nobody from the Federated Suns.',
    look: { height: '176 cm', weight: '80 kg', hair: 'Brown, greying', eyes: 'Hazel' },
    origin: ['Major Periphery State', 'taurian-concordat'], s1: 'Back Woods', s2: 'High School',
    school: [ENLIST, 'Basic Training', ['Infantry']], s4: [TOUR, TOUR],
    attrs: { str: 6, bod: 6, rfl: 5, dex: 5, wil: 5, int: 4, cha: 3, edg: 2 },
    skills: { 'Support Weapons': 5, 'Small Arms': 4, 'Tactics/Infantry': 3, 'Artillery': 2, 'Martial Arts': 3, 'Survival/Forest': 2, 'Leadership': 2, 'Perception': 3 },
    first: { Rank: 3 },
    traits: { Toughness: 3, Equipped: 1 }, buy: [['Enemy', -2]], sub: { Interest: ['Hunting'] },
    gear: {
      issued: [['Taurian Helmet', 1, { worn: true }], ['Taurian Jacket', 1, { worn: true }], ['Taurian Boots', 1, { worn: true }], ['Taurian Gloves', 1, { worn: true }], ['Machine Gun, Light', 1, { worn: true, load: 'Standard Rounds (Ballistic)' }], ['Auto-Pistol', 1, { load: 'Standard Rounds (Ballistic)' }], ['Military Communicator'], ['Standard Rounds (Ballistic)', 3]],
      bought: [['Basic Field Kit'], ['Medical Kit'], ['Medipatch'], ['Knife/Dagger/Bayonet'], ['Hatchet/Tomahawk']]
    }
  }
];
