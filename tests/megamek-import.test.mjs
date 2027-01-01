/**
 * megamek-import.test.mjs
 * -----------------------
 * Dependency-free checks for the MegaMek record-sheet importer. The unit files
 * below are made-up test units written in MegaMek's .mtf / .blk formats.
 *
 *   node tests/megamek-import.test.mjs
 *
 * Exits non-zero on failure.
 */
import { parseBlk, parseUnitFile, findWeapon, findAmmo, mechInternalStructure } from '../module/helpers/megamek-import.mjs';

let failed = 0;
const ok = (cond, msg) => {
  if (!cond) { console.error('  ✗', msg); failed++; }
  else console.log('  ✓', msg);
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const slots = (...names) => [...names, ...Array(12 - names.length).fill('-Empty-')].join('\n');

/* ---- Catalog ---------------------------------------------------------- */
const ml = findWeapon('Medium Laser');
ok(ml && ml.heat === 3 && ml.damage === 5 && eq([ml.s, ml.m, ml.l], [3, 6, 9]), 'IS medium laser: 3 heat, 5 damage, 3/6/9 (not the battle armor version)');
ok(findWeapon('ER Large Laser', { clan: true })?.damage === 10 && findWeapon('ER Large Laser')?.damage === 8, 'a shared display name picks the Clan weapon for Clan units, IS otherwise');
ok(findWeapon('CLERLargeLaser')?.damage === 10 && findWeapon('ISERLargeLaser')?.damage === 8, 'internal names pick the exact weapon (Clan ER LL 10, IS ER LL 8)');
const lrm = findWeapon('LRM 20');
ok(lrm.cluster === 20 && lrm.damage === 1 && lrm.min === 6 && lrm.slots === 5, 'LRM 20: 20 missiles × 1, minimum range 6, 5 slots');
ok(findWeapon('SRM 6').damage === 2 && findWeapon('ISStreakSRM2').streak, 'SRM: 2 per missile; Streak flagged');
ok(findWeapon('Machine Gun').inf === 'burst:2d6', 'machine gun: burst-fire 2D6 against infantry');
ok(findAmmo('IS Ammo AC/20').shots === 5 && findAmmo('IS Ammo LRM-20 Artemis-capable')?.shots === 6, 'ammo shots per ton; munition variants fall back to the base bin');
ok(eq(mechInternalStructure(50), { head: 3, ct: 16, lt: 12, rt: 12, la: 8, ra: 8, ll: 12, rl: 12 }), 'Internal Structure Table, 50 tons');

/* ---- 'Mech (.mtf) ------------------------------------------------------ */
const MTF = `chassis:Testbed
model:TB-1
Config:Biped
techbase:Inner Sphere
era:3025
mass:50
engine:200 Fusion Engine
heat sinks:12 Single
walk mp:4
jump mp:2
armor:Standard(Inner Sphere)
LA armor:12
RA armor:12
LT armor:16
RT armor:16
CT armor:20
HD armor:9
LL armor:16
RL armor:16
RTL armor:4
RTR armor:4
RTC armor:6

Weapons:5
Medium Laser, Left Arm
AC/20, Right Torso
LRM 10, Left Torso
Medium Laser, Center Torso
Machine Gun, Head

Left Arm:
${slots('Shoulder', 'Upper Arm Actuator', 'Lower Arm Actuator', 'Hand Actuator', 'Medium Laser')}

Right Arm:
${slots('Shoulder', 'Upper Arm Actuator', 'Autocannon/20', 'Autocannon/20', 'Autocannon/20', 'Autocannon/20')}

Left Torso:
${slots('LRM 10', 'LRM 10', 'IS Ammo LRM-10', 'Jump Jet', 'CASE')}

Right Torso:
${slots('Autocannon/20', 'Autocannon/20', 'Autocannon/20', 'Autocannon/20', 'Autocannon/20', 'Autocannon/20', 'IS Ammo AC/20', 'IS Ammo AC/20', 'Jump Jet')}

Center Torso:
${slots('Fusion Engine', 'Fusion Engine', 'Fusion Engine', 'Gyro', 'Gyro', 'Gyro', 'Gyro', 'Fusion Engine', 'Fusion Engine', 'Fusion Engine', 'Medium Laser (R)', 'Heat Sink')}

Head:
${slots('Life Support', 'Sensors', 'Cockpit', 'Machine Gun', 'Sensors', 'Life Support')}

Left Leg:
${slots('Hip', 'Upper Leg Actuator', 'Lower Leg Actuator', 'Foot Actuator', 'Heat Sink', 'IS Ammo MG - Half')}

Right Leg:
${slots('Hip', 'Upper Leg Actuator', 'Lower Leg Actuator', 'Foot Actuator', 'Heat Sink', '-Empty-')}

overview:<p>A test unit.</p>
`;
const mech = parseUnitFile(MTF, 'Testbed TB-1.mtf');
const ms = mech.system;
ok(mech.type === 'mech' && mech.name === 'Testbed TB-1', "'Mech file → mech actor, named chassis + model");
ok(ms.tonnage === 50 && ms.weightClass === 'Medium' && eq(ms.movement, { walk: 4, jump: 2 }) && ms.engineRating === 200, 'tonnage, weight class, MP, engine');
ok(eq(ms.heatSinks, { count: 12, type: 'single' }), 'heat sinks');
ok(ms.armor.ctRear.max === 6 && ms.armor.la.value === 12 && ms.structure.ct.max === 16, 'armor (incl. rear) and internal structure');
ok(ms.critSlots.head.length === 6 && ms.critSlots.ll.length === 6 && ms.critSlots.la.length === 12, 'head and legs trimmed to 6 slots');
ok(eq(ms.critSlots.ct.slice(0, 4).map(s => s.type), ['engine', 'engine', 'engine', 'gyro']) && ms.critSlots.lt[4].type === 'case' && ms.critSlots.lt[3].type === 'jumpJet', 'engine / gyro / CASE / jump jet slots');
ok(eq(ms.weapons.map(w => `${w.name}@${w.location}`), ['Medium Laser@LA', 'LRM 10@LT', 'AC/20@RT', 'Medium Laser@CT (R)', 'Machine Gun@HD']), 'weapons in record-sheet order; rear-mounted CT laser; split AC/20 listed in the torso');
const ac = ms.weapons.find(w => w.name === 'AC/20');
ok(ms.critSlots.ra.filter(s => s.type === 'weapon' && s.weaponId === ac.id).length === 4 && ms.critSlots.rt.filter(s => s.type === 'weapon' && s.weaponId === ac.id).length === 6, 'split AC/20: all 10 slots link to one weapon');
ok(ac.ammo === 10 && ac.shotsPerTon === 5 && ac.ammoType === 'AC/20', 'two AC/20 bins → 10 shots');
const mg = ms.weapons.find(w => w.name === 'Machine Gun');
ok(mg.ammo === 100 && mg.shotsPerTon === 200 && mg.infClass === 'burst' && mg.burst === '2d6', 'half-ton MG bin: 100 shots (200 per ton); burst-fire');
ok(ms.critSlots.ll[5].type === 'ammo' && ms.critSlots.ll[5].weaponId === mg.id, 'ammo slot linked to the weapon it feeds');
ok(mech.warnings.length === 0, 'no warnings for a clean unit');
ok(/<h3>Overview<\/h3><p>A test unit\.<\/p>/.test(ms.biography), 'fluff → biography');

/* ---- Vehicle (.blk) ----------------------------------------------------- */
const TANK = `<UnitType>
Tank
</UnitType>
<Name>
Test Tank
</Name>
<Model>
TT-2
</Model>
<type>
IS Level 1
</type>
<motion_type>
Wheeled
</motion_type>
<cruiseMP>
5
</cruiseMP>
<engine_type>
1
</engine_type>
<armor>
20
15
15
10
18
</armor>
<Body Equipment>
IS Ammo SRM-6
</Body Equipment>
<Front Equipment>
Medium Laser
</Front Equipment>
<Turret Equipment>
SRM 6
</Turret Equipment>
<tonnage>
45.0
</tonnage>
`;
const tank = parseUnitFile(TANK, 'Test Tank.blk');
const ts = tank.system;
ok(tank.type === 'ground_vehicle' && tank.name === 'Test Tank TT-2', 'Tank → ground vehicle');
ok(ts.movementType === 'wheeled' && ts.movement.cruise === 5 && ts.engineType === 'ICE' && ts.weightClass === 'Medium', 'motion, cruise MP, ICE engine, weight class');
ok(ts.hasTurret && ts.armor.turret.max === 18 && ts.armor.right.max === 15 && ts.structure.max === 5, 'armor order front / right / left / rear / turret; structure ⌈45/10⌉');
ok(eq(ts.weapons.map(w => `${w.name}@${w.location}:${w.ammo}`), ['Medium Laser@Front:0', 'SRM 6@Turret:15']), 'weapons by location, ammo from the body');

// Special equipment on a vehicle lands in its gear record (tw-gear.mjs), not the "no effect" warning.
const tank2 = parseUnitFile(TANK.replace('IS Ammo SRM-6\n', 'IS Ammo SRM-6\nSupercharger\nGuardian ECM Suite\nC3 Slave Unit\n'), 'Test Tank 2.blk');
ok(tank2.system.gear?.supercharger === true && tank2.system.gear.ecm === 'guardian' && tank2.system.gear.c3 === 'slave', 'vehicle gear: supercharger, Guardian ECM, C3 slave');
ok(!tank2.warnings.some(w => /no automated effect/.test(w) && /Supercharger|ECM|C3/.test(w)), 'recognised gear is not reported as having no effect');

// Special munitions keep their own count on the weapon (tw-weapons.mjs MUNITIONS).
const tank3 = parseUnitFile(TANK.replace('IS Ammo SRM-6\n', 'IS Ammo SRM-6\nIS Ammo SRM-6 Inferno\n'), 'Test Tank 3.blk');
const srm3 = tank3.system.weapons.find(w => w.name === 'SRM 6');
ok(srm3?.ammo === 15 && srm3.infernoAmmo === 15, 'inferno SRM bin → infernoAmmo, standard rounds kept apart');
const tank4 = parseUnitFile(TANK.replace('IS Ammo SRM-6\n', 'IS Ammo SRM-6 Inferno\n'), 'Test Tank 4.blk');
const srm4 = tank4.system.weapons.find(w => w.name === 'SRM 6');
ok(srm4?.ammo === 0 && srm4.infernoAmmo === 15 && /SRM 6/.test(srm4.ammoType), 'only infernos carried: no standard rounds');

/* ---- Aerospace fighter ------------------------------------------------- */
const FIGHTER = `<UnitType>
AeroSpaceFighter
</UnitType>
<Name>
Test Fighter
</Name>
<type>
Clan Level 2
</type>
<SafeThrust>
7
</SafeThrust>
<heatsinks>
14
</heatsinks>
<sink_type>
1
</sink_type>
<fuel>
320
</fuel>
<armor>
25
18
18
12
</armor>
<Nose Equipment>
ER Medium Laser
</Nose Equipment>
<tonnage>
45.0
</tonnage>
`;
const ftr = parseUnitFile(FIGHTER, 'Test Fighter.blk');
const fs = ftr.system;
ok(ftr.type === 'aerospace_fighter' && eq(fs.thrust, { safe: 7, max: 11 }) && fs.structuralIntegrity.max === 7, 'fighter: thrust 7/11, SI = max(⌊45/10⌋, 7)');
ok(fs.armor.nose.threshold === 3 && fs.armor.aft.threshold === 2 && fs.heatSinks.type === 'double', 'thresholds ⌈armor/10⌉, double heat sinks');
ok(fs.weapons[0].damage === 7 && fs.weapons[0].aeroRange === 'medium' && fs.weapons[0].location === 'Nose', 'Clan ER medium laser, aerospace range bracket');

/* ---- Battle armor ------------------------------------------------------ */
const BA = `<UnitType>
BattleArmor
</UnitType>
<Name>
Test Suit
</Name>
<type>
IS Level 2
</type>
<motion_type>
Jump
</motion_type>
<cruiseMP>
1
</cruiseMP>
<armor_type>
32
</armor_type>
<Squad Equipment>
ISBAMachineGun:RA
ISBASRM2:Body
BA-SRM2 Ammo:Body:Shots2#
BAAPMount:LA
InfantryAssaultRifle:APM:LA
BABasicManipulator:LA
BABasicManipulator:RA
BAMagneticClamp:Body
</Squad Equipment>
<chassis>
biped
</chassis>
<jumpingMP>
3
</jumpingMP>
<armor>
7
</armor>
<Trooper Count>
4
</Trooper Count>
<weightclass>
2
</weightclass>
`;
const ba = parseUnitFile(BA, 'Test Suit.blk');
const bs = ba.system;
ok(ba.type === 'battle_armor' && bs.squadSize === 4 && bs.armorValue === 7 && bs.weightClass === 'medium' && bs.techBase === 'is', 'battle armor: troopers, armor, weight, tech base');
ok(eq(bs.movement, { ground: 1, jump: 3, vtol: 0, umu: 0 }) && eq(bs.manipulators, { left: 'basic', right: 'basic' }), 'movement and manipulators');
ok(bs.equipment.stealth === 'standard' && bs.equipment.magneticClamps && bs.equipment.bodyMissiles, 'standard stealth, magnetic clamps, IS body-mounted missiles');
const srm2 = bs.weapons.find(w => w.clusterSize === 2);
ok(srm2 && srm2.location === 'body' && srm2.ammo === 2, 'SRM 2 in the body with 2 shots');
ok(bs.weapons.some(w => w.ap) && bs.weapons.some(w => w.location === 'arm' && /Machine Gun/.test(w.name)), 'AP weapon and arm-mounted machine gun');

/* ---- Conventional infantry -------------------------------------------- */
const INF = `<UnitType>
Infantry
</UnitType>
<Name>
Test Platoon
</Name>
<type>
IS Level 2
</type>
<motion_type>
Jump
</motion_type>
<squad_size>
7
</squad_size>
<squadn>
3
</squadn>
<Primary>
Rifle (Auto)
</Primary>
<Secondary>
InfantrySRM
</Secondary>
<secondn>
2
</secondn>
`;
const inf = parseUnitFile(INF, 'Test Platoon.blk');
ok(inf.type === 'infantry' && inf.system.troopers.value === 21 && inf.system.platoonType === 'jump' && inf.system.weaponType === 'srm', 'platoon: 3 × 7 troopers, jump, SRM (secondary weapon)');
ok(eq(inf.system.movement, { ground: 1, jump: 2, vtol: 0, umu: 0 }), 'its MP, 1 less of jumping for two SRMs a squad');

/* ---- Regressions -------------------------------------------------------- */
const variant = (base, ...pairs) => pairs.reduce((t, [from, to]) => { if (!t.includes(from)) throw new Error(`test unit has no "${from}"`); return t.replace(from, to); }, base);
const mtf = (...pairs) => parseUnitFile(variant(MTF, ...pairs), 'Variant.mtf');
const weaponNamed = (u, name) => u.system.weapons.find(w => w.name === name);

const LT_SLOTS = slots('LRM 10', 'LRM 10', 'IS Ammo LRM-10', 'Jump Jet', 'CASE');
// Clan CASE fills no slot: MegaMek adds it wherever something explosive is mounted.
const NO_CASE = [LT_SLOTS, slots('LRM 10', 'LRM 10', 'IS Ammo LRM-10', 'Jump Jet')];
const CLAN = ['techbase:Inner Sphere', 'techbase:Clan'];
ok(eq([...mtf(CLAN, NO_CASE).system.caseLocations].sort(), ['ll', 'lt', 'rt']), "Clan 'Mech: CASE in every location with ammunition");
ok(!mtf(CLAN).system.caseLocations.includes('lt'), 'a location with CASE in a slot is not listed twice');
ok(eq(mtf(CLAN, NO_CASE, ['era:3025', 'era:3025\nclancaseoptedoutlocs:RT,LL']).system.caseLocations, ['lt']), 'opted-out locations have no CASE');
ok(eq(mech.system.caseLocations, []), "Inner Sphere 'Mech: none");
ok(mtf(NO_CASE, ['era:3025', 'era:3025\nnocrit:CLCASE:LA']).system.caseLocations.includes('la'), 'Clan CASE listed as equipment without slots');

ok(eq(mtf([slots('Shoulder', 'Upper Arm Actuator', 'Lower Arm Actuator', 'Hand Actuator', 'Medium Laser'), slots('Shoulder', 'Medium Re-engineered Laser', 'Medium Re-engineered Laser')])
  .system.critSlots.la.slice(1, 3).map(x => x.type), ['weapon', 'weapon']), 'a Re-engineered laser is a weapon, not an engine slot');
const patch = mtf(['armor:Standard(Inner Sphere)', 'armor:Patchwork'], ['CT armor:20', 'CT armor:IS Reactive(Inner Sphere):20'], ['LA armor:12', 'LA armor:Clan Standard(Clan):12']);
ok(patch.system.armor.ct.max === 20 && patch.system.armor.la.value === 12 && patch.system.armor.ra.max === 12, 'patchwork armor: the points after the type');

const isDHS = 'ISDoubleHeatSink', clDHS = 'CLDoubleHeatSink';
const sinkNames = (u) => u.system.critSlots.lt.filter(x => x.type === 'heatSink').map(x => x.name);
const six = sinkNames(mtf([LT_SLOTS, slots(...Array(6).fill(isDHS))])), four = sinkNames(mtf(CLAN, [LT_SLOTS, slots(...Array(4).fill(clDHS))]));
ok(six.length === 6 && new Set(six).size === 2 && six[0] === six[2] && six[2] !== six[3], 'Inner Sphere double heat sinks: one name per three slots');
ok(four.length === 4 && new Set(four).size === 2 && four[1] !== four[2], 'Clan double heat sinks: one name per two slots');
const singles = Object.values(ms.critSlots).flat().filter(x => x.type === 'heatSink').map(x => x.name);
ok(singles.length === 3 && new Set(singles).size === 3, 'single heat sinks have names of their own (combat takes hit slots of one name for one sink)');

// Artemis goes to the launcher it follows in the location.
const art = mtf([LT_SLOTS, slots('LRM 10', 'LRM 10', 'ISArtemisIV', 'SRM 6', 'SRM 6', 'IS Ammo LRM-10 Artemis-capable', 'IS Ammo SRM-6')]);
ok(weaponNamed(art, 'LRM 10')?.guidance === 'artemis4' && !weaponNamed(art, 'SRM 6')?.guidance && weaponNamed(art, 'LRM 10').ammo === 12, 'Artemis IV links to the launcher before it');
const art2 = mtf([LT_SLOTS, slots('SRM 6', 'SRM 6', 'LRM 10', 'LRM 10', 'ISArtemisIV', 'IS Ammo LRM-10', 'IS Ammo SRM-6')]);
ok(weaponNamed(art2, 'LRM 10')?.guidance === 'artemis4' && !weaponNamed(art2, 'SRM 6')?.guidance, '… also when another launcher comes first in the location');

for (const [size, slotsUsed] of [[5, 1], [10, 2], [15, 3], [20, 5]]) {
  const t = findWeapon(`Thunderbolt ${size}`);
  ok(t?.damage === size && t.cluster <= 1 && t.slots === slotsUsed, `Thunderbolt ${size}: one missile doing ${size}`);
}
ok(weaponNamed(parseUnitFile(TANK.replace('SRM 6\n', 'Thunderbolt 15\n'), 'T.blk'), 'Thunderbolt 15')?.clusterGroup === 'each', 'its damage stays in one group');

const artTank = parseUnitFile(variant(TANK, ['IS Ammo SRM-6', 'IS Ammo LRM-15 Artemis-capable'], ['SRM 6', 'LRM 15\nISArtemisIV']), 'Artemis Tank.blk');
ok(weaponNamed(artTank, 'LRM 15')?.ammo === 8 && weaponNamed(artTank, 'LRM 15').guidance === 'artemis4' && !artTank.warnings.some(w => /ammunition/.test(w)), '.blk: Artemis-capable ammunition is ammunition, not a fire-control unit');

ok(eq(['nose', 'leftWing', 'rightWing', 'aft'].map(k => parseUnitFile(FIGHTER.replace(/<armor>[\s\S]*?<\/armor>/, '<armor>\n10\n20\n30\n40\n</armor>'), 'F.blk').system.armor[k].max), [10, 30, 20, 40]), 'fighter armor: the file lists the right wing first');
ok(fs.hasCASE === true && parseUnitFile(FIGHTER.replace('Clan Level 2', 'IS Level 2'), 'IS Fighter.blk').system.hasCASE === false, 'Clan fighters have CASE');
const craft = parseUnitFile(variant(FIGHTER, ['AeroSpaceFighter', 'SmallCraft'], ['<Nose Equipment>', '<Left Side Equipment>\n(R) ER Medium Laser\nER Medium Laser\n</Left Side Equipment>\n<Nose Equipment>']), 'Craft.blk');
ok(eq(craft.system.weapons.map(w => w.location).sort(), ['Left Wing', 'Left Wing (rear)', 'Nose']), 'small craft: rear-mounted side weapons');

// Battle armor: turret mounts, and every bin of a launcher's shots.
const suit = parseUnitFile(variant(BA, ['ISBASRM2:Body\nBA-SRM2 Ammo:Body:Shots2#', 'ISBASRM2:TU\nBA-SRM2 Ammo:Body:Shots2#\nBA-SRM2 Ammo:Body:Shots4#']), 'Turret Suit.blk');
const baSrm = suit.system.weapons.find(w => /SRM/.test(w.name));
ok(baSrm.location === 'turret' && baSrm.ammo === 6, 'turret launcher; both ammunition bins add up');
ok(suit.system.equipment.bodyMissiles === false, 'only body-mounted launchers have to be jettisoned');

ok(parseUnitFile(variant(INF, ['Rifle (Auto)', 'Submachine Gun'], ['<secondn>\n2', '<secondn>\n0']), 'SMG.blk').system.weaponType === 'rifleBallistic', 'submachine guns are rifles, not machine guns');

/* ---- Ships ------------------------------------------------------------- */
ok(eq([findWeapon('Naval PPC (Heavy)').av, findWeapon('Naval PPC (Heavy)').capital, findWeapon('LRM 20').av, findWeapon('LRM 20').capital], [[15, 15, 15, 15], true, [12, 12, 12, 0], false]), 'attack values by range; capital weapons are marked');
const SHIP = `<UnitType>
Dropship
</UnitType>
<Name>
Test Carrier
</Name>
<type>
IS Level 2
</type>
<motion_type>
Spheroid
</motion_type>
<transporters>
mekbay:4.0:2:1::-1:0
asfbay:2.0:1:2::-1:0
battlearmorbay:1.0:1:3::-1:1
infantrybay:2.0:0:4:Foot:-1:0
cargobay:101.5:1:5::-1:0
crewquarters:84.0:0:-1::-1:0
</transporters>
<SafeThrust>
3
</SafeThrust>
<heatsinks>
90
</heatsinks>
<sink_type>
1
</sink_type>
<fuel>
2400
</fuel>
<armor>
120
100
90
80
</armor>
<Nose Equipment>
(B) ISLRM20
ISArtemisIV
ISLRM20
ISArtemisIV
IS Ammo LRM-20 Artemis-capable:24
(B) ISERLargeLaser
ISMediumLaser
</Nose Equipment>
<Left Side Equipment>
(B) ISMediumLaser
(R) (B) ISMediumLaser
</Left Side Equipment>
<structural_integrity>
9
</structural_integrity>
<tonnage>
3600
</tonnage>
<designtype>
1
</designtype>
<crew>
20
</crew>
<officers>
3
</officers>
<gunners>
5
</gunners>
<life_boat>
2
</life_boat>
<escape_pod>
4
</escape_pod>
`;
const ship = parseUnitFile(SHIP, 'Carrier.blk'), ss = ship.system;
ok(ship.type === 'naval_ship' && ss.shipType === 'dropship_spheroid' && ss.tonnage === 3600 && ss.structuralIntegrity.max === 9, 'a DropShip becomes a Naval Ship');
ok(eq(['nose', 'left', 'right', 'aft', 'aftLeft'].map(k => ss.armor[k].max), [120, 90, 100, 80, 0]), 'armor: nose, right, left, aft');
ok(eq([ss.movement.safeThrust, ss.movement.maxThrust, ss.movement.currentFuel, ss.movement.fighters, ss.movement.heatSinks, ss.movement.tonsBurnDay], [3, 5, 2400, 2, 90, 1.84]), 'thrust, fuel, fighters, heat sinks, fuel use');
const row = (w) => [w.arc, w.name, w.heat, w.short, w.medium, w.long, w.ext, w.ammo];
ok(eq(ss.weapons.map(row), [
  ['nose', '2× LRM 20 (Artemis IV)', '12', '32', '32', '32', '', 'LRM 20 ×24'],
  ['nose', 'ER Large Laser, Medium Laser', '15', '13', '8', '8', '', ''],
  ['leftFront', 'Medium Laser', '3', '5', '', '', '', ''],
  ['leftRear', 'Medium Laser', '3', '5', '', '', '', '']
]), 'one row per weapon bay, with its heat and attack values; rear bays in the rear arc');
ok(eq(ss.bays.map(x => [x.name, x.components.length, x.components[0].type]), [["'Mech Bay (2 doors)", 4, 'mechCubicle'], ['Fighter Bay (1 door)', 2, 'aeroCubicle'], ['Battle Armor Bay (1 door)', 1, 'baSquadBay'], ['Infantry Bay, foot', 2, 'infantryCompartment'], ['Cargo Bay (1 door)', 1, 'cargo']]), 'transport bays become cubicles and cargo holds');
ok(ss.bays[2].components[0].squadSize === 6 && ss.bays[4].components[0].tonnage === 0 && /12 crew/.test(ss.biography), 'ComStar squads of six; the main hold takes what is left; quarters in the notes');
ok(eq([ss.baySpace.tons, ss.quarters > 0], [4 * 150 + 2 * 150 + 12 + 2 * 5 + 101.5, true]), 'space for bays: the cubicles and the cargo in the file');
ok(eq(ss.departments.map(d => [d.type, d.requiredPrimary, d.requiredOfficers]), [['gunnery', 5, 0], ['engineering', 12, 3]]) && ss.complement.escapePods === 4, 'crew split between departments');

const WARSHIP = SHIP.replace('Dropship', 'Warship').replace('<armor>\n120\n100\n90\n80\n', '<armor>\n10\n20\n30\n40\n50\n60\n').replace('3600', '500000')
  .replace(/<Nose Equipment>[\s\S]*<\/Left Side Equipment>/, `<Nose Equipment>
(B) Capital Missile Launcher (AR10 Launcher)
Capital Missile Launcher (AR10 Launcher)
Ammo AR10 Barracuda:10
Ammo AR10 Killer Whale:5
</Nose Equipment>
<Left Broadsides Equipment>
(B) Naval Autocannon (NAC/40)
Ammo NAC/40:40
</Left Broadsides Equipment>
<Aft Right Side Equipment>
(B) Naval Laser 55
</Aft Right Side Equipment>`)
  .replace('cargobay', 'dockingcollar\ndockingcollar\ncargobay') + '<sail>\n1\n</sail>\n<grav_decks>\n45\n60\n</grav_decks>\n';
const ws = parseUnitFile(WARSHIP, 'War.blk').system;
ok(ws.shipType === 'warship' && eq(['nose', 'left', 'right', 'aft', 'aftLeft', 'aftRight'].map(k => ws.armor[k].max), [10, 20, 30, 40, 50, 60]), 'a WarShip has six armor facings');
ok(eq([ws.kfDrive.max, ws.sail.max, ws.dockingCollars, ws.gravDecks], [Math.ceil(2 + 226250 / 25000), 1 + Math.ceil(55 / 20), 2, '45 m, 60 m']), 'K-F drive and sail integrity, docking collars, grav decks');
ok(eq(ws.weapons.map(w => [...row(w).slice(0, 6), w.capital]), [['nose', '2× AR10 Launcher', '40', '4–8', '4–8', '4–8', true], ['rwRear', 'Naval Laser 55', '85', '5.5', '5.5', '5.5', true], ['leftBroadside', 'NAC/40', '135', '40', '40', '', true]]), 'capital bays, broadside arcs, and an AR10 as strong as the missile it fires');
ok(parseUnitFile(WARSHIP.replace('Warship', 'Jumpship').replace('<sail>\n1', '<sail>\n0'), 'J.blk').system.sail.max === 0 && parseUnitFile(WARSHIP.replace('Warship', 'SpaceStation'), 'S.blk').system.kfDrive.max === 0, 'no sail when the file says so; stations have no drive');

/* ---- ProtoMechs -------------------------------------------------------- */
const PROTO = `<UnitType>
ProtoMek
</UnitType>
<Name>
Testling
</Name>
<Model>
2
</Model>
<type>
Clan Level 2
</type>
<motion_type>
Biped
</motion_type>
<cruiseMP>
5
</cruiseMP>
<jumpingMP>
4
</jumpingMP>
<armor>
3
8
2
1
6
4
</armor>
<Body Equipment>
ProtoMechJumpJet
EIInterface
CLMyomerBooster
Clan Ammo SRM-2 (10)
</Body Equipment>
<Torso Equipment>
CLSRM2
CLECMSuite
ProtoMagneticClamp
</Torso Equipment>
<Main Gun Equipment>
CLERMediumLaser
</Main Gun Equipment>
<tonnage>
7.0
</tonnage>
`;
const pm = parseUnitFile(PROTO, 'Testling 2.blk');
ok(pm.type === 'protomech' && pm.name === 'Testling 2' && !pm.warnings.length && eq([pm.system.tonnage, pm.system.chassis, pm.system.movement], [7, 'biped', { walk: 5, jump: 4 }]), 'a ProtoMech');
ok(eq(['head', 'torso', 'ra', 'la', 'legs', 'mainGun'].map(k => [pm.system.armor[k].max, pm.system.structure[k].value]), [[3, 2], [8, 7], [2, 2], [1, 2], [6, 4], [4, 1]]), 'armor from the file, structure from the table');
ok(eq(pm.system.weapons.map(w => [w.name, w.location, w.ammo]), [['SRM 2', 'Torso', 10], ['ER Medium Laser', 'Main Gun', 0]]), 'weapons, with ammunition counted in shots');
ok(eq([pm.system.gear.ecm, pm.system.gear.booster, pm.system.gear.magneticClamp, pm.system.gear.probe], ['clan', true, true, '']), 'ECM, myomer booster, magnetic clamp');
const glider = parseUnitFile(PROTO.replace('Biped', 'WiGE').replace('6\n4\n</armor>', '6\n</armor>').replace('ProtoMagneticClamp', 'ProtoMechPartialWing'), 'G.blk').system;
ok(eq([glider.chassis, glider.structure.mainGun.max, glider.movement.jump], ['glider', 0, 6]), 'a glider without a main gun; a partial wing adds 2 Jumping MP');

/* ---- Checked against MegaMek's own reading of the files ----------------- */
ok(eq([mechInternalStructure(80, true).la, mechInternalStructure(80).la, mechInternalStructure(150).ct], [17, 13, 45]), "a four-legged 'Mech has legs in front too; superheavies up to 200 t");
const bigTank = (armor, tags) => parseUnitFile(`<UnitType>\nTank\n</UnitType>\n<Name>\nBig\n</Name>\n<type>\nIS Level 3\n</type>\n<motion_type>\nTracked\n</motion_type>\n<cruiseMP>\n2\n</cruiseMP>\n<armor>\n${armor.join('\n')}\n</armor>\n${tags.map(([t, w]) => `<${t} Equipment>\n${w}\n</${t} Equipment>`).join('\n')}\n<tonnage>\n150\n</tonnage>`, 'Big.blk').system;
const heavy = bigTank([60, 45, 44, 35, 34, 33, 41], [['Front Right', 'ISMediumLaser(ST)'], ['Rear Left', 'ISMediumLaser'], ['Turret', 'ISLongTomCannon']]);
ok(eq([heavy.armor.front.max, heavy.armor.right.max, heavy.armor.left.max, heavy.armor.rear.max, heavy.armor.turret.max, heavy.weapons.map(w => w.location).sort()], [60, 45, 44, 33, 41, ['Left', 'Right', 'Turret']]), 'a superheavy vehicle: rear and turret armor, weapons of all its sides');
const dual = bigTank([23, 18, 18, 14, 16, 17], [['Rear Turret', 'CLLightMG'], ['Front Turret', 'CLERMediumLaser']]);
ok(eq([dual.armor.turret.max, dual.weapons.length], [16, 2]), 'two turrets: the weapons of both');

const { armorTons } = await import('../module/helpers/armor-types.mjs');
const weigh = (type, sys) => armorTons(type, sys);
const plate = (max) => ({ armor: { ct: { max } } });
ok(eq([['standard', ''], ['ferroFibrous', 'is'], ['ferroFibrous', 'clan'], ['heavyFerro', ''], ['hardened', ''], ['stealth', '']].map(([armorType, armorTech]) => weigh('mech', { ...plate(160), armorType, armorTech })), [10, 9, 8.5, 8.5, 20, 10]), 'what 160 points weigh by armor type, to the next half ton');
ok(eq([weigh('mech', { ...plate(160), armorType: 'ferroFibrous', techBase: 'Clan' }), weigh('protomech', { ...plate(27), armorType: 'edp' }), weigh('battle_armor', { armorValue: 10, armorType: 'standard', techBase: 'clan' }), weigh('ground_vehicle', { ...plate(100), armorType: 'bar', bar: 5, armorRating: 'D', tonnage: 20 }), weigh('ground_vehicle', { ...plate(9), armorType: 'patchwork' }), weigh('battle_armor', { armorValue: 10, armorType: 'Basic Stealth', techBase: 'is' })],
  [8.5, 2.025, 0.25, 3.5, null, 0.55]), 'the unit\'s own tech base; ProtoMechs and suits by the kilogram; support vehicles by BAR and tech rating; patchwork can\'t be told; a suit\'s type typed as text');
const ferro = parseUnitFile(`<UnitType>\nTank\n</UnitType>\n<Name>\nF\n</Name>\n<type>\nIS Level 2\n</type>\n<motion_type>\nHover\n</motion_type>\n<armor_type>\n1\n</armor_type>\n<armor_tech_level>\n2\n</armor_tech_level>\n<armor>\n40\n30\n30\n20\n</armor>\n<tonnage>\n50\n</tonnage>`, 'F.blk').system;
ok(eq([ferro.armorType, ferro.armorTech, ferro.armorTons, weigh('ground_vehicle', ferro)], ['ferroFibrous', 'clan', undefined, 6.5]), 'a vehicle with Clan ferro-fibrous armor');
ok(eq([heavy.armorTons, dual.armorTons], [18.5, 7]), 'vehicles whose sheet shows only part of the armor keep the weight of all of it');

const mixed = parseUnitFile(['chassis:Mix', 'model:X', 'Config:Biped', 'techbase:Inner Sphere', 'mass:50', 'armor:Patchwork', 'LA armor:IS Hardened(Inner Sphere):8', 'CT armor:Clan Ferro-Fibrous(Clan):24', 'RTC armor:6', 'LL armor:IS Standard(Inner Sphere):16'].join('\n'), 'Mix.mtf').system;
ok(eq([mixed.armorType, mixed.armorByLoc, mixed.armorTons], ['patchwork', { la: 'hardened', ct: 'ferroFibrous', ll: 'standard' }, 4]), 'patchwork armor: each location\'s type, and what it all weighs', JSON.stringify([mixed.armorByLoc, mixed.armorTons]));

/* ---- Unsupported ------------------------------------------------------- */
let threw = null;
try { parseUnitFile('<UnitType>\nGunEmplacement\n</UnitType>\n', 'Gun.blk'); } catch (e) { threw = e.message; }
ok(/Unsupported unit type/.test(threw || ''), 'gun emplacements are refused with a clear message');
{ // A support aircraft with a drogue and a tank of fuel to give away.
  const t = (k, v) => `<${k}>\n${v}\n</${k}>\n`, u = await parseUnitFile([t('UnitType', 'FixedWingSupport'), t('Name', 'Tanker'), t('Model', ''), t('year', 3000), t('type', 'IS Level 2'), t('tonnage', 80), t('motion_type', 'Aerodyne'), t('transporters', 'LiquidCargoBay:23.93:1:1::-1:0'), t('SafeThrust', 5), t('fuel', 250), t('engine_type', 0), t('armor_type', 51), t('barrating', 10), t('armor', '25\n17\n16\n24'), t('Nose Equipment', 'SRM 4'), t('Aft Equipment', 'RefuelingDrogue'), t('Body Equipment', 'IS Ammo SRM-4')].join('\n'), 'x.blk'), s = u.system;
  ok(eq([u.type, s.drogues, s.giveFuel, s.fuel, s.thrust.safe, s.armor.leftWing.max, s.weapons[0].ammo > 0], ['aerospace_fighter', 1, 23.93, 250, 5, 16, true]), 'a fixed-wing support aircraft comes in as a fighter, its drogue and cargo of fuel too');
}

{
  const I = await import('../module/helpers/megamek-import.mjs'), blk = (t) => Object.entries(t).map(([k, v]) => `<${k}>\n${v}\n</${k}>\n`).join('\n');
  const load = (gun, ammo) => { const u = I.parseUnitFile(blk({ UnitType: 'Tank', Name: 'Carrier', tonnage: 60, cruiseMP: 3, motion_type: 'Tracked', type: 'IS Level 2', engine_type: 0, armor: '20\n20\n20\n20\n20', 'Body Equipment': ammo, 'Turret Equipment': gun }), 'x.blk'); return [u.system.weapons[0], u.warnings.filter(w => /ammunition|munition/i.test(w))]; };
  const rounds = { 'IS Flak Ammo AC/10': ['ISAC10', 'flakAmmo', 10], 'IS Caseless Ammo AC/10': ['ISAC10', 'caselessAmmo', 20], 'IS Flechette Ammo AC/10': ['ISAC10', 'flechetteAmmo', 10],
    'IS Ammo SRM-6 Tandem-Charge': ['ISSRM6', 'tandemAmmo', 15], 'IS Ammo SRM-6 Acid': ['ISSRM6', 'acidAmmo', 15], 'IS Ammo SRM-6 Fragmentation': ['ISSRM6', 'fragAmmo', 15], 'IS Ammo SRM-6 Smoke': ['ISSRM6', 'smokeAmmo', 15],
    'IS Ammo LRM-15 Swarm-I': ['ISLRM15', 'swarmAmmo', 8], 'IS Ammo LRM-15 Smoke': ['ISLRM15', 'smokeAmmo', 8] };
  for (const [name, [gun, field, shots]] of Object.entries(rounds)) { const [w, warn] = load(gun, name); ok(w?.[field] === shots && !w.ammo && !warn.length, `${name} is counted by itself`, JSON.stringify([w?.[field], w?.ammo, warn])); }
}

/* ---- Battle armor and infantry against MegaMek's own figures ------------ */
{
  const { infantryMP, stealthRow, concealmentMods } = await import('../module/helpers/tw-infantry.mjs'), { unitGear } = await import('../module/helpers/tw-gear.mjs'), { findSprite, spriteIndex } = await import('../module/helpers/unit-sprites.mjs'), { SPRITE_LINES } = await import('../module/data/unit-sprites.mjs'), index = spriteIndex(SPRITE_LINES);
  const suit = (name, model, { weight = 2, walk = 1, jump = 0, gear = [], type = 'IS Level 2' } = {}) => parseBlk(`<UnitType>\nBattleArmor\n</UnitType>\n<Name>\n${name}\n</Name>\n<Model>\n${model}\n</Model>\n<type>\n${type}\n</type>\n<year>\n3060\n</year>\n<motion_type>\n${jump ? 'Jump' : 'Leg'}\n</motion_type>\n<cruiseMP>\n${walk}\n</cruiseMP>\n<jumpingMP>\n${jump}\n</jumpingMP>\n<Trooper Count>\n4\n</Trooper Count>\n<weightclass>\n${weight}\n</weightclass>\n<armor>\n7\n</armor>\n<armor_type>\n28\n</armor_type>\n<chassis>\nbiped\n</chassis>\n<Squad Equipment>\n${gear.join('\n')}\n</Squad Equipment>\n`);
  const mp = (o) => { const u = suit('X', '(Sqd4)', o), m = infantryMP({ type: 'battle_armor', system: u.system }); return [m.ground, m.jump, u.warnings.length]; };
  ok(eq([mp({ jump: 3, gear: ['BAJumpBooster:Body'] }), mp({ jump: 2, gear: ['BAPartialWing:Body'] }), mp({ gear: ['BAMechanicalJumpBooster:Body'] }), mp({ gear: ['BAPartialWing:Body'] })], [[1, 4, 0], [1, 3, 0], [2, 1, 0], [1, 0, 0]]), 'battle armor: jump boosters and partial wings count');
  ok(eq([mp({ weight: 1, walk: 3, gear: ['CLBAMyomerBooster:Body'] }), mp({ weight: 3, walk: 2, gear: ['CLBAMyomerBooster:Body'] })], [[5, 0, 0], [3, 0, 0]]), 'battle armor: myomer boosters, 2 for the lighter suits and 1 for the heavy');
  const wired = suit('X', '', { gear: ['IS BA ECM:Body', 'ISImprovedSensors:Body', 'BattleArmorC3:Body', 'IS BA Reactive (Blazer):Body'] }), g = unitGear({ type: 'battle_armor', system: wired.system }), angel = unitGear({ type: 'battle_armor', system: suit('X', '', { gear: ['BAISAngelECMSuite:Body', 'ISBC3i:Body', 'ISBALightActiveProbe:Body'] }).system });
  ok(eq([g.ecm.range, g.ecm.name, g.probe.range, g.c3.role, wired.warnings], [0, 'BA ECM', 2, 'slave', []]) && eq([angel.ecm.range, angel.c3.role, angel.probe.range], [2, 'c3i', 4]), 'battle armor: ECM, sensors and C3; armor slots are no odd equipment');
  const tube = suit('Centaur Battle Armor', '(Sqd4)', { weight: 3, walk: 2, gear: ['ISBATubeArtillery:DWP', 'ISBATubeArtilleryAmmo:DWP:Shots4#', 'ISBATubeArtilleryAmmo:DWP:Shots4#'] });
  ok(eq(tube.system.weapons.map(w => [w.name, w.ammo, !!w.dwp]), [['BA Tube Artillery', 8, true]]) && infantryMP({ type: 'battle_armor', system: tube.system }).ground === 1, 'battle armor: tube artillery in a weapon pack');

  const platoon = (name, motion, o = {}) => parseBlk(`<UnitType>\nInfantry\n</UnitType>\n<Name>\n${name}\n</Name>\n<type>\n${o.type ?? 'IS Level 3'}\n</type>\n<year>\n3050\n</year>\n<motion_type>\n${motion}\n</motion_type>\n<squad_size>\n7\n</squad_size>\n<squadn>\n4\n</squadn>\n<Primary>\nInfantryAssaultRifle\n</Primary>\n${o.second ? `<Secondary>\n${o.second}\n</Secondary>\n<secondn>\n${o.n ?? 2}\n</secondn>\n` : ''}${o.kit ? `<Troopers Equipment>\n${o.kit}\n</Troopers Equipment>\n` : ''}${o.guns ? `<Field Guns Equipment>\n${o.guns}\n</Field Guns Equipment>\n` : ''}${o.more ?? ''}`);
  const on = (motion, o) => { const m = platoon('P', motion, o).system.movement; return [m.ground, m.jump]; }, LRM = { second: 'InfantryLRM' }, heavy = { more: '<encumberingarmor>\ntrue\n</encumberingarmor>\n' };
  ok(eq(['Leg', 'Motorized', 'Jump', 'Tracked', 'Wheeled', 'Hover'].map(m => on(m)), [[1, 0], [3, 0], [1, 3], [3, 0], [4, 0], [5, 0]]), 'platoons: MP by how they move');
  ok(eq(['Leg', 'Motorized', 'Jump', 'Tracked', 'Wheeled', 'Hover'].map(m => on(m, LRM)), [[0, 0], [2, 0], [1, 2], [3, 0], [3, 0], [4, 0]]) && eq(on('Wheeled', { ...LRM, n: 1 }), [4, 0]), 'two support weapons a squad slow them, one doesn\'t');
  ok(eq([on('Leg', heavy), on('Motorized', heavy), on('Hover', { ...LRM, ...heavy }), on('Wheeled', { guns: 'ISThumper\nISThumperAmmo' })], [[1, 0], [2, 0], [3, 0], [1, 0]]), 'so do encumbering armor and field artillery');
  const spy = platoon('P', 'Leg', { more: '<sneakcamo>\ntrue\n</sneakcamo>\n<sneakir>\ntrue\n</sneakir>\n<specialization>\n512\n</specialization>\n<augmentation>\ndermal_armor\n</augmentation>\n' }), them = { type: 'infantry', system: spy.system };
  ok(eq([stealthRow(them, { type: 'mech' }), stealthRow(them, { type: 'battle_armor' }), [0, 1, 2, 3].map(h => concealmentMods(them, h).reduce((t, m) => t + m.value, 0)), spy.system.kit.divisor], [[1, 1, 2], [0, 0, 0], [3, 2, 1, 0], 2]), 'sneak suits hide a platoon, and dermal armor protects it');
  ok(spy.warnings.length === 1 && /No automated effect: paratroops\./.test(spy.warnings[0]), 'training without rules here is told');
  const pic = (u) => findSprite(u.sprite, index).path;
  ok(eq([pic(suit('Achileus Light Battle Armor', '[David](Sqd4)')), pic(tube), pic(platoon('Jump Platoon (AFFS)', 'Jump')), pic(platoon('Nobody Knows Them', 'Leg'))].map(x => x.split('/')[0]), ['battle armor', 'battle armor', 'Infantry', 'defaults']), 'pictures: their own, or the default platoon', [pic(tube), pic(platoon('Nobody Knows Them', 'Leg'))]);
}

console.log(failed ? `\n${failed} FAILED` : '\nAll MegaMek import checks passed.');
process.exit(failed ? 1 : 0);
