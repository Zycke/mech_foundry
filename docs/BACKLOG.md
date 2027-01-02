# mech_foundry — Outstanding Work

Working branch: `claude/foundry-module-github-7klpun`. Current version: see `system.json`.

Status legend: `[ ]` todo · `[~]` in progress · `[x]` done (kept for context) · `[?]` needs a decision

---

## 0. Testing gate (BLOCKS most of the rest)

**Nothing below or already-shipped has been runtime-verified on a live Foundry v14
world** — no v14 instance was available during development. Everything passed
`node --check` + JSON validation and is built against authoritative v14 reference
implementations, but must be exercised in-app.

Priority things to test in a real v14 world:
- [ ] System **initializes** without errors (validates the registration hardening).
- [ ] **V2 stub sheets** (Ship, Vehicle) open, render, and save name/image/biography.
- [ ] **AOE / suppression** Scene Regions port: `canvas.regions.placeRegion`, region
      shapes (circle / line), scatter, token detection, chat output.
- [ ] **Opposed melee across two clients**: the defender's own player is asked (else the GM),
      an unlinked token uses its own actor, Block / Both Deal Damage shows for everyone.
- [ ] **Apply Damage** on a card by the target's owner, not the attacker: once only, and shown
      as applied on every client.
- [ ] **NPC attacks** from the NPC sheet; **NPC armor BAR** shows `M/B/E/X`; its skill level,
      ammo / reload, armor, gear and effects controls.
- [ ] **Token movement**: a waypoint drag, several tokens at once, Alt, and Ctrl+Z each charge or
      refund the right MP; Q / E turn a selected unit without changing its elevation.
- [ ] **Next Turn** by a player on the last combatant starts the next phase (GM online).
- [ ] **Limited** permission on a character, NPC or installation shows only portrait and name.
- [ ] Skill/attribute/weapon rolls; **link modifiers** at scores 0, 10, 11+.
- [ ] **Weapons and components as items** (0.10.99): the compendium Unit Weapons & Components fills itself; a component dropped on a unit's
      sheet, a weapon dragged off it into a base's stores; a refit ordered and done as the clock goes on; salvage in the stores.
- [ ] **Ships on the ground and from orbit** (0.10.114-0.10.118): the placing circle for a landing and an orbital shot, the size and rotation of her token,
      exhaust on a real map, fire at her and from her, a unit's token gone when it comes aboard, a tele-operated missile over several turns;
      a crater drawn under a ship and by an orbital shot (woods gone, the level lower), a kick and a charge at a ship, a fighter down a strip and off again
      with its token kept, a player's landing (crater and token through the GM), a missile from the ground at a ship in orbit over several rounds;
      a lance dropped from the air map and from the sheet (tokens, facing, a player's drop through the GM), a crash on the map, the window for the units aboard
      a lost ship, a landed fighter dragged across the map (MP, facing);
      a ship's fuel going down as she flies, Refuel and Refill from her holds, a journey that burns fuel as the clock goes on, a Cargo hit's window; a fighter on a
      fuel line over two turns with its player at another screen, and one refueled in a bay;
      a fighter behind a tanker for six turns, external tanks hung, emptied and dropped, a Stork imported;
      a platoon into an APC and out (its token goes and comes back, also for players), the APC shot to pieces with it inside, Undo of that, the APC taken
      aboard a DropShip.
- [ ] **Fighters over the battle map** (0.10.129): the token appearing and going, for a player's fighter too; firing at it; the line drawn; a crash.
- [ ] **Turns on the air map** (0.10.128): the turn passing on for a player and at the end of a phase, the window coming up for whoever's turn it is.
- [ ] **Ready-made characters**: the compendium fills itself on the first load, a character dragged out keeps its loaded weapon, Rebuild opens its choices.
- [ ] **Ships** (0.10.110-0.10.113): damage to a WarShip and its Undo, a player's fire at the GM's ship, screens, docking and boarding over several turns, a
      planet, a quick battle with ships written back to the sheets.
- [ ] **The space map** (0.10.108): craft added without a token, launching, landing, the title and turn order.
- [ ] **DropShips in combat** (0.10.107): the Combat tab, the Fire window with and without tokens, a fighter firing at a ship.
- [ ] **After a battle** (0.10.103): the window when an encounter ends, the company's Status page, helpers and jury-rigs in the workshop.
- [ ] **Workshop overview, notes, pay days, journeys and the running clock** (0.10.101, 0.10.102).
- [ ] **Calendar and items in the stores** (0.10.97, 0.10.98): the calendar button in the token controls; a repair done as time passes;
      items dragged from a compendium onto a ship and onto the company's Logistics tab, and out onto a character.
- [ ] **Infantry actors from the MTOE** (0.10.94) and adding units to the combat tracker (0.10.93).
- [ ] **Facing while moving** (0.10.44): a dragged token doesn't swing round on any screen; a sideways drag is refused,
      and the GM (or a unit with jets) is asked what to do instead.
- [ ] **Backing up a hill, prone 'Mechs** (0.10.46): both are refused with a message; the GM is asked. After Stand Up,
      turning costs nothing until the 'Mech moves on.
- [ ] **From the second combat test** (0.10.49): no turning past the MP; Undo turning (token HUD, sheet) and the GM's Reset;
      the check boxes of the combat windows; clubs only when held (Find club), physical weapons only when carried;
      a player's camouflage request and the GM's answer; fighters dropped on the MTOE are listed once and can be moved
      from unit to unit by dropping them on another.
- [ ] **Command bar and token cards** (0.10.50, `apps/combat-hud.mjs`, `helpers/unit-doll.mjs`): comes with an encounter, in
      place of the hotbar, between the players' list and the sidebar; follows the selected unit unless pinned; Fire opens
      the Fire window with the picked weapons; cards over selected tokens (and enemies pointed at) follow the map;
      players see no numbers of others' units.
      Since 0.10.51 the dolls show armor (a band inside each outline, thinner and recoloured as it goes) apart from
      structure (what it encloses), and a 'Mech's rear torsos close up, for the target as well.
      Since 0.10.53: pin and unit list at the top left; edges to drag (double-click: usual size); weapons in one column,
      more columns or a scroll bar when the bar is too low for them. Seen working in Foundry (0.10.53).
      Since 0.10.132 it knows craft without a token on the scene (whoever is flown on the air or space map comes up in it), with Strafe, Strike and Bomb for a
      fighter over the battle map; and naval ships: weapon bays, those that can hit first, and heat against what the sinks take.
      Since 0.10.54 its header moves it (double-click: back to its place); the hotbar shows again while it is elsewhere. Checked in Chromium with imported units, not in Foundry itself: its place
      among Foundry's own panels needs a live look.
- [ ] **From the first combat test** (0.10.48), to look at again: W / S by the token's facing and A / D only for infantry and
      jumping units; a drag past the unit's MP refused ("Go as far as it can"); the drag line's colours and MP label;
      status icons (prone, roll pending) going away on the token and in the encounter tracker; the Fire window scrolling and
      folding on small screens; Undo on a weapon attack (ammunition, weapons fired, damage; the card goes).
- [ ] **Camouflage** (0.10.47): the palette button on a unit's picture, in a token's HUD, right-click on an actor or folder,
      the MTOE panel; a painted unit's tokens change with it; the files appear in the world's folder.
- [ ] **Terrain Painter**: the brush at the bottom of the scene controls opens the hexes and the window; painting,
      Shift to erase, Alt to copy, Ctrl+Z; other sections close it; players see none of it but fires, smoke, rubble.
- [ ] **Terrain regions**: the "Mech Foundry Terrain" region behaviour appears in a Region's
      behaviours, saves its type / level / depth, colours and names the region; the fire dialog
      reads woods / smoke / water from it (`documentTypes.RegionBehavior` in system.json).

---

## 1. ApplicationV2 sheet migration (sheets done; old dialogs left)

- [x] `MechFoundryActorSheetV2` base + Ship/Vehicle stubs — **tested, loads & works**.
- [x] **Item sheet** → V2 (class + all 14 templates + effects partial) — **tested & working**
      (single-root part fix; combat-tab equipped filter fixed for plain-object items).
- [x] **Company sheet** → V2 + full overhaul (Locations/Logistics/Status/MTOE/Assets/
      Finances; numeric crew+troop pools, per-location departments, MTOE unit boxes,
      structured logistics). Personnel/Organization tabs and the old personnel-item /
      skill-averaging model retired.
- [x] **Character/NPC sheet** → V2 class (`ActorSheetV2`, parts, header controls, drag/drop).
- [ ] Character sheet internals: its ~60 jQuery-style handlers still run through
      `_activateSheetListeners` in `_onRender`; converting them to V2 `actions` is optional
      cleanup (works as is).
- [ ] Move the large **inline-HTML dialogs** (medical checks, weapon
      attack, XP) into `templates/dialog/` + `renderTemplate`, and localize.
- [x] Replaced `Dialog` (appv1) with `DialogV2` in the character sheet (`helpers/form-dialog.mjs`): skill, attribute,
      attack, wound, XP and add-item dialogs. No V1 `Dialog` is left (0.10.36).
- [ ] `MECHFOUNDRY` config: exposed as `game.mechfoundry.config` but some sheets may
      expect `CONFIG.MECHFOUNDRY`; remove/def dead maps (`targetNumbers`, `weaponTypes`,
      and the cover/size/range modifier maps that are re-declared inline instead).
- [ ] DRY the duplicate XP→level cost table still in `opposed-rolls._getSkillLevel`
      (already XP-based, so not a bug — cleanup only).
- [ ] Move remaining inline chat HTML (`rollAttribute`, `rollConsciousness`,
      `_checkKnockdown`, `_checkBleedingFromDamage`) into `.hbs` partials.
- [ ] Accessibility: `role="button"` / keyboard handlers / `aria-label`s on clickable
      `<span>`/`<a>` controls; the XP dialog re-renders redundantly.

## 6. Character creation system (see docs/CHARACTER_CREATION_PLAN.md)

Milestones M1–M5 shipped (engine, lifeModule compendium, wizard shell, stage/flex
steps, commit path). Needs runtime testing on a live v14 world (per §0).

- [x] **M1–M5** — engine + XP math, `lifeModule` type + seeded compendium, ApplicationV2
      wizard (Concept→Affiliation→Phenotype→Stages 1–4→Flexible→Review), commit path
      (`grantCharacter`) that writes attributes/XP and creates skill/trait items + sheet
      summary.
- [?] **M6 — Point-Buy quick path** — **DEFERRED / may not be needed.** Free-form spend of
      the XP pool as an alternative to Life Modules. Engine already has `spendPool`; would
      add a single-screen step. Revisit only if wanted.
- [x] **M7 — Validation & quality polish** (complete apart from the deferred aging pass;
      needs live-world testing):
    - [x] **Affiliation legality**: `restrictedToAffiliations` honoured — `isModuleLegal`,
          a validation error, and a "Restricted" badge on illegal stage cards.
    - [x] **Stage rules**: Next is gated until affiliation / Stage 1 / Stage 2 are chosen
          and all flexible XP is assigned; >2 Stage-3 modules warns.
    - [x] **Leftover-pool spend**: a "Spend XP" step — attribute steppers (100/pt, capped by
          phenotype) and skill XP rows, funded from the remaining pool.
    - [x] **Prerequisites**: live met/unmet badges on module cards; trait prereqs now use
          real Trait Points (each TP = 100 XP); `Exceptional Attribute/<ATTR>` raises that
          attribute's cap by 1 in derive.
    - [x] **Languages**: `system.languages` populated from `Language/*` skills on commit.
    - [x] **Subskills**: `/Affiliation` grants auto-resolve to the affiliation; `/Any` grants
          are queued and the player chooses the subskill via a dropdown of the root skill's
          canonical subskills (with an "Other…" free-text fallback; open skills use plain
          text). Subskills live on each skill Item (`system.subskills`), so GM-editable.
    - [x] **Skills/Traits editability**: promoted to editable `mech-foundry.skills` /
          `mech-foundry.traits` compendia (seeded from the master lists); the runtime config
          lists are rebuilt FROM the compendia at ready, so GM edits flow to the wizard
          without breaking dropdowns/tooltips/grant. `game.mechfoundry.reseedReferences()`. Compendia
          get only built-in items this world has never been given (`seedCompendia`, world setting
          `seededEntries`): items a GM deletes or renames stay that way; `reseed…()` restores them.
    - [x] **Starting C-Bills / gear**: Wealth Trait sets `system.cbills` (TP table, default
          1,000); Equipped Trait yields the max equipment rating (D/B/B…) shown in Review and
          the sheet summary. Gear itself is bought via the existing inventory (compatible with
          the equipment item schema — no changes needed).
    - [?] Aging effects (book pp.332–333) as an optional post-creation pass — **DEFERRED**
          (not needed for now; revisit on request).
- [x] **Sub-affiliations**: affiliation lifeModules carry a `subAffiliations` array (each with
      its own attributes/skills/traits/flexible XP) + `primaryLanguage`/`secondaryLanguages`.
      The wizard offers an optional sub-affiliation picker (cards showing grants) that stacks
      on the main affiliation; Language subskill dropdowns prefer the affiliation's languages.
- [x] **Lump flexible XP**: pools can be `{lump:true, amount}` (distribute a total freely) in
      addition to count-based `{amount,count}`; the wizard renders a distribution UI
      (target + XP-amount rows with a running total) and gates/ validates on full allocation.
- [x] **Rebuild and checks**: Rebuild reopens the saved choices, keeps XP, C-bills, items and
      languages gained in play, and warns about modules that no longer exist. Field
      prerequisites and selection, phenotype, excluded categories and forbidden Traits are errors
      with the strict setting and warnings without it. Modules state these as data
      (`grantsFields`, `prerequisites.forbidTraits` / `phenotypes` / `forbidCategories`); fields a
      world's compendium lacks come from the shipped module (`withSeedDefaults`), and values
      shipped wrongly are corrected once per version (`correct` in `makeFolderedSeeder`).
- [x] **Written rules** (0.10.36): what the affiliations' notes and the modules' prose rule out or ask for is data
      (`data/creation-rules.mjs`), checked by `helpers/creation-rules.mjs`; limits on lump XP and paired Traits sit on
      the pools (`limits`, `pairs`). Changing affiliation (p. 63) halves both. Child labor takes the place of Stage 2.
      Not covered: Wolf-in-Exile, ComStar Service's physical Traits, Postgraduate Studies' 100 XP
      to University Skills, Think Tank's "non-combat", Organized Crime without Attribute/Trait XP for Clan characters,
      and the -100 Reputation of a Rasalhagian who joins a mercenary command.
- [x] Checked against the book's text (pp. 64-95): every affiliation, Stage 1-4 module, school and Skill Field. That
      settled Word of Blake's missing Protocol Skill, Merchant's four trader types (p. 88), and the Lost Limb / Dark Secret
      of Covert Operations / Free Worlds League: -50 XP as printed (p. 86), which leaves that sub-module 50 XP ahead of the
      others. The Sibko's advanced Elemental and ProtoMech training (p. 79) is in too.
- [?] Wizard readings (current behaviour in parentheses): a Sibko branch must match its phenotype (*no*); a phenotype's bonus Trait
      cancels an opposed one (*no*); Independents count as Periphery for gear rating (*yes*);
      Field Skill pools with no Field held (*any Skill*); "Art/Any or Interest/Any" (*Art*);
      Support Weapons subskills Air / Infantry / Land / Sea / Space look like Tactics' (*kept on both*).
- [x] **Ready-made characters** (0.10.126, `helpers/premade-characters.mjs`, `data/premade-characters.mjs`, `tools/premade-recipes.mjs`,
      `tests/premade-characters.test.mjs`): two MechWarriors, aerospace pilots, battle armor troopers and infantry in a compendium of Actors, played through the
      wizard with the strict rules on (`node tools/build-premade.mjs` after a change of the recipes). Gear by p. 100: issued up to E/D/D (F/D/D Clan), the rest
      bought within the Equipped rating; electronics, field gear, medical items and ammunition have no rating in our catalogue and aren't checked. Clan
      warriors pay off the crèche's Slow Learner with Fast Learner.
- [x] **Attribute minimum, Learners, optimizing Traits** (0.10.131; A Time of War pp. 95-97): an Attribute at 0 or less at the end is raised to 1 and paid for;
      Slow and Fast Learner make every Skill level 20% dearer or cheaper, in the wizard, on the sheet, in rolls and in the ratings of a linked pilot
      (`xp-math.mjs` learnerOf); optimizing gives back all XP of a positive Trait short of its lowest level.
- [ ] Optimizing negative Traits (p. 97): one between levels (-50 XP in Glass Jaw) should be taken to its next full level, or paid off. They are left as they are.
- [x] **M8 (data track)** — every affiliation and the Stage 1-4 modules are in `data/life-modules.mjs`.

---

## 7. Combat automation (Total Warfare) — open questions & not-automated systems

Rules detail for what *is* automated lives in `docs/unit-sheet-design.md`.

### 7a. Open rules questions (answers pending — the user is looking them up)

- [x] **Decided: 'Mechs fight by the 2026 BattleTech core rulebook.** Movement, attack modifiers, physical attacks,
      damage, criticals, explosions, heat, Piloting rolls, falls, warriors, weapons, munitions, electronics and special
      armor follow it (`tests/core-rules.test.mjs` checks its worked examples). The book covers vehicles, infantry, battle
      armor, ProtoMechs and aerospace only as abstract Assets, so those keep Total Warfare; attack modifiers, weapons and
      armor are the same for everyone. House decisions stand: torso twists in the Movement Phase, initiative kept, warriors hurt by heat at
      15 and 25 with life support gone (the book: 10 and 20).
- [ ] **From the core rulebook, not in yet:**
      - Buildings by class with Destroy Checks, forced and careful entry (ours have a CF, as in Total Warfare, which the
        infantry-in-buildings rules need).
      - Setting hexes on fire with 4 heat in a phase, no spreading (ours: Total Warfare rolls).
      - Partial wings, coolant pods, radical heat sinks, Blue Shield, bombast lasers, M-pods, Apollo saturation fire.
      - A second explosion roll for inferno ammunition when overheating; vibroblades switched off.
      - Dodging a domino effect, falling onto a 'Mech below.
- [x] **'Mech equipment** (0.10.69, `helpers/tw-mech-gear.mjs`, `tests/mech-gear.test.mjs`): composite and reinforced
      structure, shields, spikes, PPC capacitors, machine gun arrays; IndustrialMechs (Total Warfare / MegaMek;
      `helpers/tw-industrial.mjs`). Not in: a vehicle's or fighter's capacitor exploding, arrays on
      battle armor, ejection, IndustrialMechs in vacuum. Shields count falls as outside damage, as the book words it.
- [x] **Specialty ammo codes** (AToW p. 284): the ammo's AP and BD codes replace the weapon's, except that a burst-fire
      weapon keeps its B; AP and BD never drop below 0.
- [x] **Specialty rounds, darkness and barriers** (AToW pp. 185-188, 236, 285; `helpers/personal-shots.mjs`): AP
      against barriers, tracers, guided rounds and their module, tracker rounds, explosive misfires. The light starts
      from the scene's darkness. Not in: a barrier's integrity, fog, rain and wind (type a modifier), bow and arrow
      ammunition, as bows take no loose ammunition here.
- [x] **Decided:** a center torso destroyed by ordinary damage leaves the warrior unharmed, reactor
      failure does not; a prone 'Mech makes no physical attacks on another 'Mech.
- [x] **Armor repair** (`helpers/armor-repair.mjs`, AToW p. 259): each level of damage takes a patch
      (its patch cost) and its own Technician/Mechanical check, never untrained (p. 39), and gives
      back 1 BAR; 5 minutes × total BAR per patch. Tools and place modify the check with the values
      of the p. 41 table.
- [x] **Decided:** a failed armor repair check wastes the patch.
- [x] Checked against p. 259: the check takes -1 per BAR still lost, a fumble lowers every BAR by 1 for good, and the time
      counts undamaged BAR. House rules: *-3* without tools (the book asks for a penalty but gives no number), workbench
      +1, full workshop +2; armor with no patch cost uses 10% of its price.
- [x] **Aerospace heat-scale avoid numbers**: the same as MegaMek's (TWGameManager checkRandomAeroMovement,
      HeatResolver). The core rulebook's fighters don't track heat. One table in code
      (`AERO_HEAT` in `module/helpers/tw-aero-flight.mjs`):
      - Random movement avoid: 5+ at 5 heat, 6+ at 10, 7+ at 15, 8+ at 20, 10+ at 25.
      - Pilot damage avoid: 6+ at 21 heat, 9+ at 27.
- [?] **Ambiguous table readings** (current interpretation in parentheses):
      - Control Roll Table "Above 2× Safe Thrust: +1 per velocity point above 2× Safe
        Thrust" (uses the *thrust spent this turn*, not velocity).
      - Atmospheric Control Modifiers "+1 per 20 points of damage" (counts *each attack's*
        damage separately, not the turn's total).
      - Linked pilot's aero heat damage (uses the AToW crew-damage table's *pilot-hit* row,
        1B/3).
      - Minor: Straight Movement Table has no small-craft column (small craft use the
        *aerodyne DropShip* column); Landing terrain modifiers "halved" for vertical
        landings (rounded *toward zero*).
- [?] **Battle armor readings** (current interpretation in parentheses):
      - TW's Golem example says 25 missiles on a roll of 7 give 14 hits; the Cluster Hits
        Table supplied gives 16 (*the table is used*).
      - "Determine a hit location separately for each missile hit" (every battle armor
        missile hit — LRMs included — rolls its own location; a weapon can be set to 5-point
        groups instead).
      - Anti-'Mech Skill for a linked character (*Piloting/Battlesuit*); battle armor Gunnery
        uses Gunnery/Battlesuit.
      - Vibro-claws and magnetic claws count as battle claws for anti-'Mech eligibility (TW
        lists their anti-'Mech effects but only names basic manipulators, battle claws and
        armored gloves as enabling the attacks).
      - Swarm damage to a vehicle: no automatic critical roll (the "roll once on the
        Determining Critical Hits Table" text is for 'Mechs); the vehicle's own crit rules
        apply. Random side column: 1D6 1–2 front, 3 left, 4 right, 5–6 rear.
      - A conventional platoon hit while swarming takes the whole damage group (battle armor:
        one trooper absorbs up to its capacity, the rest goes to the unit).
- [?] **Conventional infantry readings** (current interpretation in parentheses):
      - "Clear terrain" doubling (applies when the fire dialog has the target in the open with no
        partial cover).
      - Battle armor non-missile weapons against a platoon (each trooper's hit is a separate
        Non-Infantry-table hit at the weapon's damage); burst-fire weapons not on either subtable
        (2D6).
      - Anti-'Mech Skill for a linked character (not derived — entered on the sheet); platoon
        Gunnery from Small Arms.
- [?] **Cluster weapons against aerospace units** — damage is grouped as on the ground
      (5-point groups for LRM / MRM / ATM, per missile / pellet for SRM / LB-X). Confirm
      whether fighters and small craft should take cluster damage differently.

### 7b. Not automated (candidates to automate later)

**Map / movement**
- [x] Elevation and level differences (physical attacks by level, LOS, falls into lower
      hexes when displaced) — from the map's terrain regions.
- [x] Facing (Q/E; auto-facing removed in 0.10.34), torso twists (back since 0.10.64), facing MP costs, firing arcs, attack direction
      from facing, physical-attack arcs (punch / kick / club / push). Deferred (by decision):
      quad 'Mechs, mule kicks. Open: lateral shifts, rear-facing arm flips, turret facing for locked turrets (assumed forward),
      facing costs for aerospace (thrust, via the Maneuver helper today).
- [x] Token displacement (0.10.37, `tw-displace.mjs`): pushes, charges, death from above, skids and sideslips move the
      tokens (world setting "Move Displaced Units"), with map edge, height, prohibited terrain, water, falls, buildings, domino
      effects and accidental charges; Undo puts them back. The ground is checked every metre of the way, and physical attacks
      reach 30 m (the GM can waive it) (0.10.38). Not modelled: the Piloting roll to step out of a domino effect, units that
      haven't moved dodging a skid, infantry in a building that is skidded into, mutual pushes, bulldozers, WiGEs climbing a level.
- [x] Movement warnings (over MP), Movement-Phase-only token moves for players, GM phase
      checklist, End Phase round summary; facing changes count against MP. Units can be held to
      acting one at a time by initiative (0.10.58, world setting "Turn Order in a Phase"). Since 0.10.128 on by default, and a house decision:
      the lowest initiative moves first, the highest attacks first (the rulebooks have the loser of the initiative declare attacks first too, but count all
      damage at the end of the phase; here it counts at once). Physical attacks likewise. What flies moves after the ground, the heaviest class first.
- [~] Terrain from the map (Scene Region "Mech Foundry Terrain" behaviour). Done: terrain
      lookup, woods / smoke between and target terrain, woods / smoke line of sight, water cover
      and submerged units, infantry in the open, sheet to-hit preview; movement terrain and
      level-change MP along the token path, prohibited-terrain warnings, rubble / water PSRs,
      skid reminders on pavement / ice; levels and height-based line of sight (hills, building
      height, woods / smoke only where tall enough), partial cover from terrain, physical attacks
      across levels, falls when displaced 2+ levels down; buildings (class / CF, entry MP, wall
      rolls and damage both ways, absorption for units inside, collapse). 0.10.39
      (`helpers/tw-ground.mjs`): jungle, ultra-heavy woods, ultra-rough / rubble, fields, industrial
      zones, mud, sand, tundra, snow, quicksand, rapids / torrents, magma, hazardous liquid, fortified
      positions, bridges, fire; bogging down and getting free, ice and magma crust breaking, fire heat
      and damage, fires spreading (world setting "Fire and Wind"), road bonus MP, hull down, ground
      modifiers on Piloting Skill Rolls, bridges and upper floors collapsing under load.
      0.10.41: rubble and water rolls, skids and sideslips are rolled as the token moves (world
      setting), a move the ground stops is charged only that far, units with jump jets are asked
      whether they jumped, hull down is an action (`helpers/tw-hulldown.mjs`), weapons start fires
      on purpose or by a miss (`helpers/tw-fire.mjs`).
      0.10.43: the **Terrain Painter** (`apps/terrain-painter.mjs`, `helpers/tw-hexpaint.mjs`): a GM section in the
      scene controls that lays 30 m hexes over the map and paints ground, elevation, structure and condition onto
      them, saved as ordinary terrain regions. Checked in Chromium with real PIXI, not in Foundry itself: that the
      section opens without a canvas layer of its own, and the region outlines, need a live look. Since 0.10.56 it lays minefields too (GM only sees them).
      Not modelled: going under a bridge (a unit on a bridge region is on its deck), basements,
      fires burning out (the core rulebook, p. 123, lets them burn for the rest of the game) or being put out by hand,
      terrain wearing down (woods, snow and ice melting; the same book doesn't have it), geysers, industrial
      zone explosions, sinking deeper in quicksand, careful vs. fast ice movement, TacOps diagrammed
      line of sight, a hull-down vehicle that backed in, per-hex CF within one building region.
- [x] Buildings: movement, damage absorption, collapse, building PSRs — from the map's terrain
      regions (see the terrain item for what's not modelled).
- [x] Underwater combat for 'Mechs (0.10.57, `helpers/tw-water.mjs`; core rulebook pp. 62, 77, 98, 127): energy weapons
      one bracket further, torpedoes, legs only against a 'Mech standing in depth 1, hull breaches and HarJel, physical
      attacks at half damage, no air without life support.
- [x] Vehicles (0.10.65, `tests/vehicles.test.mjs`): submarines dive (token elevation, −6 m a level; Dive / Rise on the
      sheet), torpedoes from ships, hull breaches; hovercraft immobilized over water sink; damage that immobilizes in an
      attack phase counts when the phase is over; a stunned crew and a lost flight stabilizer hold a vehicle to Cruising MP;
      Weapon Destroyed picks the weapon (weakest on 1–3, strongest on 4–6, as MegaMek) and explosive ones explode.

**Weapons & equipment**
- [x] Weapon to-hit modifiers (pulse −2, Clan ER pulse −1, heavy lasers +1 …) from the
      catalog; Streak (all missiles hit).
- [x] Ultra / Rotary AC rate of fire and jams (+ RAC unjam), LB-X slug / cluster, Artemis IV / V,
      Narc pods and Narc-capable missiles, AMS, flamer heat mode, TAG, Streak no-fire on a miss,
      one-shot weapons, to-hit override on the weapon table.
- [?] Rules choices to confirm: Narc pods help any attacker (no team tracking); AMS engages
      regardless of arc; TAG marks the target for semi-guided LRMs (no homing artillery);
      sides for ECM / C3 come from token disposition (a secret token counts as hostile).
- [x] Special munitions: Inferno SRM, semi-guided LRM, precision and armor-piercing AC, each
      with its own count on the weapon (tw-weapons.mjs MUNITIONS).
- [x] More munitions (0.10.55): flak, caseless and fléchette autocannon rounds; acid, tandem-charge, fragmentation, swarm and
      smoke missiles; missiles worth 15+ damage clear mines; smoke and Inferno IV artillery rounds (`tw-weapons.mjs`,
      `tw-smoke.mjs`). From the BattleTech core rulebook pp. 190–194, else MegaMek. Not in: tracer, incendiary, heat-seeking,
      listen-kill, follow-the-leader, dead-fire and magnetic-pulse rounds; caseless rounds in rotary autocannons;
      Narc / Artemis-capable bins counted apart (the launcher's guidance setting covers them).
- [x] Narc pods (0.10.55): homing and explosive; iNarc also ECM, haywire and nemesis. A pod sits on a location and goes with
      it. They can't be brushed off (core rulebook p. 193).
- [x] ECM (vs Artemis / Narc, cuts C3 links, blocks probes), active probes (−1 vs woods),
      C3 / C3i range sharing by network name (tw-ecm.mjs). 0.10.67 (`tests/electronics.test.mjs`): ECCM (Tactical Operations; the core
      rulebook has none), Angel ECM against Bloodhounds, boosted C3 and Streaks, Watchdog's probe; units in ambush and
      what probes find (`helpers/tw-hidden.mjs`). Not modelled: TacOps ghost targets, BA C3, network size
      limits (reported, not enforced), stopping a move at the hidden unit it runs into.
- [~] Indirect fire, artillery and minefields (0.10.42: `helpers/tw-indirect.mjs`, `tw-artillery.mjs`, `tw-mines.mjs`).
      Done: spotters for LRMs / MMLs / 'Mech mortars, semi-guided and Narc guidance; fire missions with flight
      time, scatter, blast, adjusted fire, homing rounds and FASCAM; artillery cannons; conventional, inferno,
      active and vibrabomb fields, dispensers, Thunder LRMs, clearing by infantry (mine engineers and battle armor kits better), by artillery and by a vehicle's minesweeper (0.10.56).
      Settled by the core rulebook (pp. 182, 190; 0.10.55): an artillery cannon is fired as a normal attack, without the
      immobile −4; a homing round's splash falls in the hex of the unit it goes for. Not modelled: cluster, flechette,
      illumination and air-defence rounds, blasts by height (they reach units on the ground at any level),
      flak, off-board and counter-battery fire, AMS against homing rounds, 
      EMP / command-detonated / sea mines, a side knowing its own fields, Thunder kinds as separate bins
      (the kind is picked when firing), mixed fields weakening each other.
- [x] MASC, superchargers, TSM (tw-gear.mjs / tw-boost.mjs). Not modelled: prototype TSM, MASC on vehicles beyond the MP change.
- [ ] Ammo bins in crit slots vs. the weapon's pooled ammo count (bin size from Shots/Ton).

**'Mechs**
- [ ] Four-legged 'Mechs (deferred by decision); fission-engine radiation.
- [ ] Physical-attack restrictions while prone; wrecking ball self-hit on a 2; spot welder
      +2 heat.

**Vehicles**
- [x] **Infantry inside vehicles** (0.10.125, `helpers/tw-aboard.mjs`, `tests/aboard.test.mjs`; Total Warfare pp. 193, 223-226): `system.troopSpace`, attachment mode
      `inside`, the token hidden meanwhile. House decisions: getting in works from the next hex too (30 m), and out puts them beside the vehicle; a smaller
      platoon takes its share of the tons; cargo bays count as room for troops. Not in: Large Support Vehicles (two units, adjacent hexes), infantry in fighters
      and small craft in flight, ships' troops that board from the shore, no getting out after a charge.
- [ ] Physical attacks against flying VTOLs (table not supplied).

**Aerospace**
- [~] **Air map** (0.10.70, `apps/air-map.mjs`, `helpers/tw-air.mjs`, `tests/air-map.test.mjs`): fighters fly on 500 m hexes in
      a window of their own, by velocity, thrust, altitude and special maneuvers; dogfights are fired from there. In space
      too. Not in: the high-altitude map, re-entry, stalls ending other than by a Control Roll. Needs a live look.
- [x] **Quick air battle** (0.10.72, `helpers/tw-air-quick.mjs`, `tests/air-quick.test.mjs`): the other way to run the air map, by
      jobs and Destroy Checks (core rulebook pp. 160-177), with whole squadrons; the GM switches between the two. The numbers
      are worked out from the sheets, not the book's cards. Not in: choosing to turn on an escort, dropping troops.
- [x] **Fuel, and ground fire at squadrons** (0.10.75, `helpers/tw-aero.mjs`, `helpers/tw-wings.mjs`, `tests/air-fuel.test.mjs`):
      thrust burns fuel on the air map (MegaMek's rates), a round of the quick battle a turn at Safe Thrust; an empty tank
      coasts, or goes home. A squadron on an attack run has a token to fire at, with Destroy Checks when the phase ends
      (core rulebook pp. 173-175). Not in: underwing tanks, +1 on a squadron's attack for each flak unit firing at it.
- [x] **Refueling from the company's stores, fuel tank criticals** (0.10.76, `helpers/refuel.mjs`, `shared-writes.mjs`): a
      fighter fills up where its unit is based, 80 points a ton of ship fuel (160 of ground fuel for a combustion
      engine), one by one or everyone at a location. A critical on the tank explodes on 10+.
- [x] **Company units as squadrons** (0.10.78, `helpers/tw-air-quick.mjs`, `tests/air-company.test.mjs`): an MTOE unit's fighters
      fly in the quick battle with their own numbers; damage, losses and fuel go on their sheets. Any damage a real fighter
      survives comes off its armor. Not in: critical hits, pilot hits and ammunition in the quick battle, players giving
      their company's squadron its job (GM only).
      Since 0.10.128 the air map goes by the combat tracker: a craft flies and fires on its turn, which passes on by itself when it has flown, made its attack
      run, or has nothing left to fire at (else "End turn"); the window shows whose turn it is. What flies has no turn in the Physical Attack Phase. With
      units acting one at a time an attack run no longer waits for the dogfights: the turn order decides.
      Since 0.10.129 (`helpers/tw-overflight.mjs`, `tests/overflight.test.mjs`) a fighter without a token has a see-through one on the battle map while it is over
      it, at any altitude (0.10.130), and the line it flies is drawn for everybody.
      Since 0.10.127 "Fly it" offers a company's units too (each craft flown by itself), and a company squadron of the quick battle can come over to the map.
- [x] **Detailed quick air battle** (0.10.81, `helpers/tw-air-detail.mjs`, `tests/air-detail.test.mjs`): the GM's choice of
      damage in the quick battle. Every weapon is fired and hits land on armor, structure and systems, with Control Rolls,
      crashes, heat and ammunition. Sides meet at long range and close by the Safe Thrust of both each round; who gets the
      better angle is a roll (house rules). Crippled squadron fighters break off. In both kinds squadrons roll to stay
      after losses (0.10.82, `morale` in `helpers/tw-air-quick.mjs`, house rule): advice for the GM, who decides, or left
      to the dice (0.10.84). Not in: a squadron's strike on a ground unit weapon by weapon (it uses
      its damage groupings), evading.
- [x] **Re-arming from the stores** (0.10.85, `helpers/tw-supplies.mjs`, `helpers/refuel.mjs`): any unit with bins, from the
      ammunition where it is based, by shots per ton. Air battle rounds tell the fuel and ammunition each side used, and
      mark fighters out of control, crippled or without a conscious pilot.
- [x] **Repairs by the book** (0.10.86, `helpers/tw-workshop.mjs`, `apps/workshop.mjs`, `tests/workshop.test.mjs`): Campaign
      Operations pp. 189-210 for 'Mechs, ProtoMechs, vehicles, fighters and small craft where they are based: Bay Techs in
      teams with 8 hours a day, Repair and Replacement Checks from the Master Repair Table, Diagnosis, Availability Checks,
      extra time, faulty repairs, spare parts from the stores; re-arming takes their time. Decided: the skill numbers of the
      table (8, 6, 5, 3), not of the examples (7, 6, 5); parts without a weight have a house one; a vehicle has one structure.
- [x] **Maintenance, salvage, medical care, rushed work, overtime, battle armor and ships** (0.10.87, `helpers/tw-upkeep.mjs`,
      four tabs in the workshop, `tests/upkeep.test.mjs`): Maintenance Checks every week in the field or four in garrison, which
      change the quality that repairs count; wrecks stripped into the spare parts, ammunition and fuel of the stores; medical
      teams, 25 patients a day, and 15 days to heal without them; looking for the wounded of platoons, squads and crews;
      rushed work rolled as the next battle begins. Decided: salvaged parts become plain tons of spare parts, so their own
      quality isn't kept; linked characters heal by A Time of War; damage to a large craft's systems falls on its armor, as its
      sheet has no record of them.
- [x] **From the battle to the base** (0.10.88, `tests/campaign.test.mjs`: whole campaigns with real dice): a company's units are
      placed as linked tokens, so that battle damage is theirs; the wounded and dead of platoons and squads are named on the MTOE;
      one calendar for all of a company's bases; the GM recovers wrecks from the map (Salvage tab, "From the battlefield"); work
      that would need 13 or more isn't begun. Decided: vehicle crews are searched for like infantry (the book names infantry,
      battle armor and teams only).
- [x] **The fallen** (0.10.89, `helpers/casualties.mjs`, `roster.mjs` toMemorial, the company's Memorial tab): the killed stay on
      the MTOE as KIA until a button moves them to the memorial, with their job, one at a time, a unit's or all; whoever takes
      their place raises the troopers of a platoon or squad again (in battle armor, in a suit without armor left). Technicians
      hurt in a mishap can't work until they are well. When a battle ends its casualties are told in the chat. Decided: a
      vehicle's crew that goes down is looked for like infantry, a 7+ to live, unless "Vehicle Crews May Survive" is off (0.10.91;
      the book has it for infantry, battle armor and teams only).
- [x] **Deploy** (0.10.92, `apps/deploy.mjs`, `tests/deploy.test.mjs`): a button on an MTOE unit puts it, with its sub-units, on the
      map being viewed as linked tokens, in rows around the middle of the view, and into the encounter. A vehicle keeps one
      named person for its crew (the book has 1 for each 15 tons); looked for after the battle they are dead, wounded (7-9) or
      uninjured (10+), and a vehicle that was immobile only for want of a crew moves again with one.
- [x] **Infantry actors from the MTOE, and both kept the same** (0.10.94, `helpers/ranks.mjs`, `apps/muster.mjs`,
      `tests/ranks.test.mjs`): "Make actors" makes platoons from a unit's people and loadout (battle armor by copying a squad), one
      for each unit or one for a unit with all its sub-units. People, their condition, name, veterancy and loadout follow from
      either side. Infantry takes room aboard by its people, so an actor for them takes none. Decided: losses in a battle stay
      numbers until the wounded are looked for; battle armor's equipment is changed on its sheet only.
- [x] **Veterancy on every sheet** (0.10.96, `helpers/veterans.mjs`, `tests/veterans.test.mjs`): pilots, crews and troops without a
      character have the skills of their MTOE unit's veterancy (Green 5/6 to Elite 2/3): with a new pilot, another level, in
      another unit, and when deployed. Numbers typed in stay. The workshop has a page each for refueling and rearming.
- [x] **Calendar and clock** (0.10.97, `helpers/tw-clock.mjs`, `apps/calendar.mjs`, `tests/clock.test.mjs`): the campaign's date on Foundry's
      world time, moved on by the GM. Work at a base is ordered and done as the clock goes on: teams work from 08:00, 8 hours, with
      overtime until midnight (which counts for 4), and roll when something is finished; parts are promised to orders; units in a battle
      wait. Doctors and healing at midnight. Decided: refueling takes no time (Campaign Operations gives none).
- [x] **Notes, pay days, journeys and a running clock** (0.10.102, `helpers/tw-dates.mjs`, `tests/dates.test.mjs`): notes on dates (repeating,
      GM only), salaries paid on a day of the month, journeys by the stars' classes (Campaign Operations pp. 100-102), and a clock that runs by itself
      on the GM's screen until the calendar has something to say.
- [ ] Salaries by experience and rank (Campaign Operations p. 26); units under way on a journey not being at their base.
- [x] **Items in the stores** (0.10.98, `helpers/stores.mjs`, `apps/stores-drop.mjs`, `data/unit-supplies.mjs`, `tests/stores.test.mjs`): items
      dropped on a ship, installation or the company's Logistics tab are stowed if there is cargo space, the same kind on one line. New
      compendium Unit Ammunition & Supplies: rounds, spare parts and fuel by the ton, which rearming, repairs and refueling take.
- [x] **Weapons and components as items** (0.10.99, `helpers/tw-components.mjs`, `apps/fit-component.mjs`, `data/unit-components.mjs`,
      `tests/components.test.mjs`): item type `component` and the compendium Unit Weapons & Components for every type of unit. The workshop's
      Refit page takes off, moves and puts in by Campaign Operations pp. 211-213 (classes A-D, OmniPods, refit kits), on the clock. Dropped
      on a unit's sheet they are fitted at once. Salvage gives items, a quality level lower; repairs can use them. Decided: a design
      has no weight free unless it is entered; an Omni's weapons and equipment all count as pods; which of a Clan or Inner Sphere weapon a mixed
      unit has is told by its numbers.
- [x] **The workshop at a glance** (0.10.101, `helpers/ready.mjs`): pages down the side with the clock below; an Overview of what every unit lacks,
      what the teams do and what is in store, with Get ready for one unit or all; conditions folded up; column headings; rolls with their
      chance; a refit's two sides next to each other.
- [ ] Refits: changing armor, engines, gyros, internal structure or turrets (Campaign Operations pp. 212-213, classes A and D-F).
- [ ] Refits: splitting a weapon over two locations.
- [ ] Salvaging naval ships.
- [ ] The special faults of salvage-quality parts (Campaign Operations p. 215).
- [ ] Refits: a DropShip's bays with AR10 launchers.
- [ ] Items in the stores: weights of A Time of War ammunition, prosthetics and vehicles (entered by hand).
- [x] **Technicians, faults, morale and fatigue** (0.10.103, `helpers/spirit.mjs`, `helpers/tw-faults.mjs`, `apps/debrief.mjs`, `tests/spirit.test.mjs`):
      up to three teams on a job (-1 each, no faster); jury-rigs (a third way to do a repair) with what 1D6 says is wrong with them (p. 215),
      which may give out in a fall, a skid or out of control; faults and wear do in play what they say (heat, MP, thrust, weapons that balk or jam, half a bin);
      refurbishing (class E: nine times its one or two weeks, in a factory); readiness by losses (below 80% lowered, below half ineffective; it can
      only be set lower); battle armor from the MTOE in the two common suits. After an encounter the GM says how it ended: morale, fatigue, XP, and
      experience for technicians and doctors (5 / 10 / 20 battles to the next grade). Each week: rest, tired troops, desertion, mutiny. Decided:
      a company actor counts as one company; whoever wants to leave is listed, and the GM decides; modifiers to dice change the number to roll.
- [x] **Force quality** (0.10.104, `qualityOf` in `helpers/spirit.mjs`): at the top of the company sheet, and for the weekly morale checks. Decided:
      by the Force Experience Rating Table (p. 34, .5 rounds down), which fits the MTOE's grades, not the morale rules' own (p. 216); linked
      characters count with their own skills.
- [x] **Departments and their veterancy** (0.10.105, `crewRating` in `helpers/mtoe.mjs`, `parts/location-departments.hbs`, `tests/departments.test.mjs`): ships
      and now installations have departments (Base Operations for the installation crew), a grade for each. Decided: the whole crew's is the
      average XP of the departments by the people in each; it is also the XP of the MTOE unit that stands for the ship. After a battle:
      technicians, engineers and doctors by the book, the other departments the XP for units that fought when their ship was one.
- [x] **Support equipment** (0.10.106, `helpers/support-gear.mjs`, `helpers/support-kinds.mjs`, `tests/support-gear.test.mjs`): field kitchens, MASH theaters,
      mobile field bases, paramedics, salvage arms and lift hoists, read from unit files (`system.support`; a 'Mech's from its slots) and working
      while the unit isn't destroyed. Decided: a kitchen serves the whole company, and only if there are enough for all troops in its units (150
      each); the rest works where the unit is based; a MASH team is as good as the vehicle's MTOE unit, which learns from every battle like other doctors.
      The boxes for the GM stay. A DropShip's bays are a basic facility (p. 193) and can't be made a better one; a maintenance facility is part of a base.
- [ ] Battle armor's salvage arms, paramedic infantry; what refit kits cost.
- [ ] Departments' grades in play: Gunnery in naval combat; new recruits don't lower a department's XP.
- [ ] Technicians: a team that lost people and is brought up to strength starts its count of battles again (p. 211).
- [ ] More of Campaign Operations: fabrication, buying parts, booby traps; what electronics at half effect do (jury-rigged ECM, probes, C3); the
      breakthrough battle against mutineers; morale checks during a battle (Tactical Operations).
- [x] **Attack runs** (0.10.71, `helpers/tw-air-runs.mjs`, `tests/air-runs.test.mjs`): strafing, strikes and bombs along the way a
      fighter flies over the battle map, dogfights before them, and fire from the ground at it (nearest point of its line
      + 2 hexes an altitude). Not in: dive bombing, bombs other than high explosive, dropping troops from fighters.

**Other units & setup**
- [~] Conventional infantry details. Done (0.10.40): platoons with their own primary / secondary
      weapons and armor kits (`data/infantry-weapons.mjs`; checked against MegaMek on 1,938 library
      platoons), heavy-burst, point-blank, encumbering, non-penetrating and flame-based weapons, field
      guns, terrain by how a mechanized platoon rides, vibro-claw attacks. Not modelled: dermal armor
      and other implants, disposable weapons, specializations, space suits and sneak suits,
      anti-aircraft fire at airborne aerospace units, area-effect field artillery,
      field gun firing arcs, burst-fire's own absorption row against infantry in buildings.
      0.10.66 (`tests/infantry-moves.test.mjs`): beast-mounted platoons (TO:AUE p. 106), divers and fliers; swimmers use UMU MP
      in water and are under it (only energy weapons, torpedoes and, at half range, infantry weapons there); mounting takes
      all of a unit's MP and can't be undone the same turn; micro bombs. Not in: how long animals stay under, exact depth.
- [ ] Mechanized battle armor details: riders not counting for initiative or stacking, weapons spanning several
      locations, ammo dumping, trailers / Large Support Vehicles (two units). (Rider tokens move with the
      carrier, and riders are lost with one destroyed in terrain they can't survive: 0.10.40,
      `helpers/tw-carry.mjs`.)
- [ ] Anti-'Mech details: four-legged 'Mech swarm location column,
      aimed shots on immobile targets, arms mounting physical weapons (the Pull off… dialog
      leaves that to the player), water (swarmers without UMU drowned), stacking / domino
      effects, TAG + anti-'Mech in one turn.
- [~] Battle armor. Done (0.10.40, `helpers/tw-battlesuit.mjs`): squad support weapons, detachable
      weapon packs and jettisoning, pop-up mines, vibro-claws. Tasers, 'Mech and battle armor (0.10.60, `helpers/tw-taser.mjs`). Open:
      tube artillery on import (its rules work for a weapon of that name), inferno self-detonation, torpedoes / multi-purpose missiles, UMU / VTOL
      movement rules, Narc and tasers held to one target a turn.
- [ ] Importer follow-ups: equipment effects the importer only lists (A-Pods, fighters' PPC capacitors), quad / tripod / LAM 'Mechs, one-shot launchers, per-bin ammunition (bins are pooled per weapon), per-location vehicle
      structure. Done (0.10.59): bringing units already there up to date (pilot, crew, pictures, notes stay; damage goes),
      and importing a whole folder of unit files into a compendium, sorted by kind. No designs are shipped: MegaMek's
      unit files are CC BY-NC-SA.
- [ ] Damage log / struck-location highlight on the unit sheets.
- [x] Company (0.10.27): supplies and people are stored on each location's actor (`helpers/locations.mjs`,
      `sheets/location-sheet.mjs`) and edited there; the company sheet reads them, and keeps only the
      reserve. One transfer window (`apps/transfer.mjs`) moves supplies, people and MTOE units.
      Small craft can be locations. Every remove button on actor sheets asks first.
- [x] Physical weapons (0.10.37, `tw-melee.mjs`): read from the critical slots into the attack window (hatchet, sword, saws, mace, lance,
      vibroblades, flail …), claws and talons. By hand: a lance's piercing roll. Not modelled: buzzsaws, a chain whip's trip.
- [x] Weapons (0.10.35): damage that falls with range (Heavy Gauss, Snub-Nose PPC, variable-speed pulse lasers), plasma
      heat, Heavy Gauss recoil, inert Gauss ammunition, targeting computers and aimed shots (tw-weapons.mjs). Left at 0
      damage: artillery, fluid guns, TSEMP cannons, bomb racks and pop-up mines (their rules aren't automated).
- [x] Combat flow (0.10.34). House rules, don't "correct" them toward the book: a torso twists in
      the Movement Phase, free and as often as wanted, instead of with the attacks (since 0.10.64; the arcs are the
      book's again: forward and rear 120°, 60° at each side for the arms); initiative is rolled once and kept, later rounds start in the Movement Phase; a unit keeps its facing
      as it moves (turns by hand only; since 0.10.44 'Mechs, ProtoMechs and vehicles go only within 30° of ahead or behind, `tw-heading.mjs`; since 0.10.46 no level changes while backing up, no moving while prone, free facing after standing up). Also: actions held to their phase
      (`tw-phase-lock.mjs`), critical slots ticked by hand take effect (`tw-crits.mjs`), Gauss rifles explode,
      water cooling.
- [x] Special armor in combat (0.10.33, `helpers/tw-armor.mjs`): damage, criticals, heat, stealth; 42,120 hits compared
      with MegaMek. Not automated: naval ships' armor.
- [x] Armor types and weights for 'Mechs, vehicles, fighters, small craft, ProtoMechs and battle armor (0.10.32,
      `helpers/armor-types.mjs`), all checked against MegaMek.
- [x] Pictures for imported units (0.10.45, `helpers/unit-sprites.mjs`, `helpers/megamek-sprites.mjs`): MegaMek's
      top-down picture as image and token art, chosen as MegaMek does (same choice for all 10,043 library units
      we import). Art by the MegaMek project (github.com/MegaMek/mm-data, CC BY-NC-SA 4.0): not shipped here, but
      downloaded once into `worlds/<world>/megamek-sprites`. Also for units already in the world (import window, or
      right-click in the Actors tab); a chosen image is never replaced. New MegaMek art: rerun
      `tools/extract-unit-sprites.py`. Open: wrecks, LAM / QuadVee modes, larger tokens for ships. Try it in the app.
- [x] Camouflage (0.10.47, `apps/camo-picker.mjs`, `helpers/camo-paint.mjs`, `helpers/unit-camo.mjs`): MegaMek's 1,685
      patterns or a plain colour over the units' MegaMek pictures, for a unit, the selected tokens, a folder or an MTOE
      unit (which remembers it: "Paint 2 to match"). Painted pictures go to `worlds/<world>/megamek-sprites/painted`;
      the plain one stays. Not in: MegaMek's shading overlay, turning or scaling a pattern. New patterns: rerun
      `tools/extract-camo.py`. Checked in Chromium with real patterns, not in Foundry itself.
- [x] Importer checked against MegaMek itself (0.10.31): all 10,000 or so unit files we import were read by
      MegaMek's own loader and compared. Differences left on purpose: partial wings add jump MP, platoons
      with support weapons use Total Warfare's generic MP, beast-mounted and similar infantry import as foot,
      vehicles with a second turret or two side facings keep one. Ship breakdown: a handful of odd designs
      (drones, sub-compact drives, naval C3) are off.
- [x] Named people (0.10.30, `helpers/roster.mjs`): MTOE units take people from the reserves, with names and a
      medical condition tied to the pilot or crew on their vehicle's sheet. Ship departments are staffed on the
      ship's sheet. `spaceLacking` (`helpers/cargo.mjs`) checks cubicles and infantry compartments. Command
      units. Older companies are brought up to date when the GM loads the world (`upgradeCompanies`).
- [x] Ship bays by tonnage (0.10.29, `helpers/ship-tonnage.mjs`, `bayPlan` in `helpers/cargo.mjs`): cubicles
      come off the space for bays and the rest is cargo. The space is entered, from the imported file, or the
      ship's unused tonnage. Checked against MegaMek's ship library.
- [x] MTOE as a command chart (0.10.28, `helpers/mtoe.mjs`, `sheets/mtoe-chart.mjs`): like units
      stack, details open below; Naval Ship units; ships and installations dropped into units.
      Personnel tab: a line per location. Try the drag and drop and the lines in the app.
- [x] **DropShips in combat, step 1** (0.10.107, `helpers/tw-ship.mjs`, `apps/ship-fire.mjs`, `parts/ship-combat.hbs`, `tests/ship-combat.test.mjs`): the
      Combat tab and Fire window; bays fire as one weapon, with their rounds; hit locations, thresholds, critical hits, crew; Control Rolls; fighters
      can shoot at them; system damage is repaired in the workshop. Decided: heat by bay, not by arc (Strategic Operations p. 82); ammunition
      is counted (p. 85); Gunnery is the Gunnery department's, Piloting the new Bridge's. From Total Warfare, also for fighters: a critical hit
      takes a further 8+ (p. 238), damage to the structure is rounded down, engine hits cost thrust, Weapon hits destroy one.
- [x] **The space map** (0.10.108, `helpers/tw-space.mjs`, `helpers/tw-air.mjs`, `apps/air-map.mjs`, `tests/space.test.mjs`): the air map with hexes of 18 km and
      turns of a minute: ships fly with the fighters, the heaviest first; velocity changes before or after the flight; rolling over; damaged thrusters;
      a ship's Fire window reads range and bearing from it; fighters and small craft launch from and land in her bays (p. 86). The GM can add craft
      without a token. Out of control (p. 93, both maps): straight on, tumbling only after failing by 5 or more, or from heat.
- [x] **WarShips, JumpShips and stations** (0.10.110, `tests/warship.test.mjs`): capital armor (one attacker's hits on a facing added up, a tenth of it, .5 up;
      flag `capitalScale`), their own hit table (Strategic Operations p. 83), K-F drive, collars, broadsides; point defense (p. 84: `bay.pd`; only for the
      ship itself, not for others in the next hex); screens (Total Warfare p. 251, `air.screens`); JumpShips save 0.2 thrust a turn, stations only turn (p. 50).
- [x] **Ships in contact** (0.10.111, `helpers/tw-contact.mjs`, `helpers/tw-boarding.mjs`, `tests/contact.test.mjs`): ramming and out-of-control collisions (Total
      Warfare pp. 93, 241; both maps), docking by minutes (Strategic Operations p. 54), boarding (Tactical Operations: AR pp. 167-174 as in MegaMek, boarding
      for damage from Strategic Operations p. 35). Dockings, rams and boarding rounds are settled by the GM's client. A captured ship changes sides in the
      encounter; who owns the actor is for the GM. Troops can't cross without docking; docked ships are aimed at one by one, no hits passed between them.
- [x] **A planet on the space map** (0.10.112, `helpers/tw-planet.mjs`, `tests/planet.test.mjs`): the high-altitude map (Total Warfare pp. 78-80), always at the
      bottom: gravity, re-entry, air, the ground row leads off the map; ranges and to-hit numbers through air (p. 236). Stations stay in orbit. Not in: hovering
      sideways, coming up from the air map by itself, Fixed-Wing and Airship limits, atmospheres of other pressures.
- [x] **Squadrons attack the ground fighter by fighter, and heat in the simple quick battle** (0.10.133, `helpers/tw-wing-runs.mjs`,
      `helpers/tw-air-quick.mjs`, `tests/wing-runs.test.mjs`): each fighter that got through strafes, strikes or bombs once a round; the attacks are
      placed on the map one by one (or several fighters at a place), then made together. House rules: squadrons attack from altitude 3; a careful fighter
      fires what keeps it within 4 heat of its sinks, one told to fire everything takes what the heat scale brings (to-hit, shutdown, ammunition).
      A strafing fighter's heat counts once. Not in: players placing their own company squadron's attacks (GM only), dive bombing.
      Since 0.10.134 squadrons made of a type and a number show each fighter on the board too (armor, or its Destroy Check in simple battles, and heat).
- [x] **Landings that say what they do** (0.10.135, `helpers/tw-landed.mjs`, `helpers/tw-landing-marks.mjs`, `helpers/clear-view.mjs`): while the place is
      chosen the open windows are away, and the odds with their reasons, the exhaust and the strip follow the pointer. Landing and lifting off belong to
      the Movement Phase and the unit's turn; not from orbit, nor in the turn she came down (Total Warfare p. 87). A step that fails is told on the card and
      doesn't stop the rest.
- [x] **A DropShip's orders on the space and air map** (0.10.136, `apps/air-map.mjs`): landing and dropping troops while she flies, units in and out and
      lift-off once she stands, each with the reason when it can't be done. Ships that came down or landed stay in the window's list and end their turn there.
- [x] **DropShips come down by the book** (0.10.137, `helpers/tw-air.mjs`, `helpers/tw-planet.mjs`, `helpers/tw-landed.mjs`, `tests/descent.test.mjs`; Total Warfare
      pp. 80-88, 99, 107, 242-249): a battle over a planet has a space map and an air map. From the ground row a craft goes on to the air map at altitude 10 and flies
      down; three or more altitudes in a turn take a Control Roll, as much harder (fighters too, before it was no harder). Round ships hang on their drive. DropShips
      over the battle map have a ghost token and can be shot at from altitude 8 down, by fighters and from the ground (never by infantry), and fire back or strike.
      They land from altitude 1, and lift off onto the air map. House rule: at altitude 1 she shows the very spot, and lands there in her next turn.
- [x] **Battle feedback** (0.10.153, `tests/battle-help.test.mjs`, `tests/turn-phases.test.mjs`): initiative ties sort by the RFL kept with the roll, then by combatant id, never by what a
      client works out at the moment (players saw different orders). Players bring their own units into the encounter, take them out and roll their initiative (`helpers/tw-join.mjs`, through the
      GM's client). Nobody but the GM moves a unit outside the Movement Phase, from the moment it is in the tracker, nor one on that scene that hasn't joined. A / D turn 'Mechs, vehicles and craft
      and sidestep infantry; Q / E twist a 'Mech's torso and turn infantry. Your-turn and nothing-left-to-do prompts (`apps/turn-prompt.mjs`, `helpers/tw-left.mjs`; client settings). Command
      bar: heat of the turn with what the sinks leave, the Fire window's ticks, and what else a unit can do (`apps/bar-actions.mjs`); ranges and terrain on the map (`apps/map-overlays.mjs`,
      Shift+R / Shift+T); players' cards over their own units, others' while pointed at. Infantry's weapons line by line (still one attack, TechManual). Chat or tracker in a column of its own
      (`apps/side-panels.mjs`). The terrain view shows the whole scene, explored or not. Check the columns and the overlays in the app.
- [x] **System map** (0.10.157, `helpers/star-course.mjs`, `helpers/star-traffic.mjs`, `apps/star-map.mjs`, `apps/star-draw.mjs`, `tests/star-map.test.mjs`): a window with a star system at the
      campaign's time, for any system (made in the window or loaded from a file, `saveDataToFile` / JSON; campaign systems stay out of this public repository). Circular orbits by Kepler, jump points
      over the poles at the distance of Campaign Operations. Courses lead to where the destination will be: thrust all the way, or up to a cruising speed and coasting (0.085 AU a day commercial,
      0.25 priority; 1 G), fuel by Strategic Operations p. 32 (burn-day tons × days of thrust × G). The clock moves ships, takes the fuel, and tells of arrivals, in the calendar too. Players see
      what isn't hidden and send ships they own; continuous burns and own figures only where the system allows them. Ships at one place can begin a battle on the space map. Decided: a diverted ship
      brakes to a stop first; straight lines, past the star too; no intercepts between places yet; JumpShips and stations don't cross a system; ships in a battle aren't kept from leaving.
- [x] **System map: views, labels, contacts** (0.10.158): from above or in 3D, turned about the star with the right mouse button or Shift (client setting `starMapView`); labels by kind; a card on
      hover. What players know of a contact follows Strategic Operations pp. 105-107 (`knownOf`): its transponder (`iff`; off for enemies unless the GM says otherwise), radar and telescopes within
      100,000 km or at the same body, a drive plume within 35 million km while it thrusts, else a blip. Decided: no hourly Detection Checks, what is in reach is found; strangers' arrivals and
      names stay out of players' chat, calendar and lists, and out of their look ahead. All of it is in the world's data: the map only doesn't show it.
- [x] **System map: intercepts, fuel, encounters, hard acceleration** (0.10.159, `tests/star-map.test.mjs`): a course to a ship under way meets it at its speed (`catchUp`: one thrust for half the way,
      another for the rest); then they fly side by side and can fight, or one side breaks away first (Strategic Operations p. 66, Control Rolls). When the prey turns off, the hunters do too. Fuel at 15,000
      C-bills a ton (Campaign Operations p. 25) where people live, or as the GM sets it, paid by the company; by itself on arrival if wanted. Encounters: a chance for each day under way, off until the GM
      sets one (`system.meet`); the clock stops. Above 1 G (`helpers/tw-strain.mjs`): crews travel at less than 3 G, or 6 with G-suits (p. 34: where they begin to fail); what days of it do to them
      is a house rule, +1 to +3 on Piloting and Gunnery until they have rested. Not in: high-speed passes (pp. 62-73) without matching speed; G-forces within a battle.
- [x] **Momentum and asteroids in space battles** (0.10.159, `helpers/tw-vectors.mjs`, `helpers/tw-rocks.mjs`, `tests/vectors.test.mjs`): Strategic Operations pp. 52-54 and 36-37. A switch for the GM, in open space and
      flown by hex only; the quick battle ignores it. Tele-operated missiles fly as before. Decided: who flies into an asteroid is struck on the side it leads with (the book's words would have the tail hit). Not in: rotational vectors,
      Advanced Initiative for the field, fighters' single guns at asteroids.
- [x] **Fighters come home** (0.10.161, `helpers/tw-homecoming.mjs`, `tests/homecoming.test.mjs`): when a space battle ends the GM is asked where each fighter still out goes: its own ship, another of its side in
      the battle with an empty cubicle (suggested when its own is destroyed or has left), by itself, or lost. Before the casualties are told. Out of control ends; damage, ammo and fuel stay. A cubicle on a
      ship goes before where the unit is based; a unit whose craft all move is based on the new ship. No Control Rolls for it (house rule).
- [x] **Squadrons that fly as one** (0.10.162, `helpers/tw-squad.mjs`, `tests/squads.test.mjs`): on the air and space maps, up to six fighters with one turn, one move and one attack roll for each kind of weapon
      (Strategic Operations pp. 26-32). Decided: every fighter keeps its own sheet (the book turns armor into capital points), each weapon that hits finds its own place, and who is out of control falls out. Near
      enough to join is 6 hexes, at the End Phase (house rule). Launched from a ship "as squadrons" or "one by one", likewise when a company's unit is added to the battle. Against the ground each makes the same attack.
- [x] **Standing orders** (0.10.162, `helpers/tw-orders.mjs`): intercept, attack ships / anybody / one target / the ground, escort, hold, return and land, for craft, ships and squadrons. They play their turns by the
      rules on the active GM's client, and stop to ask when crippled, low on fuel or without anybody left. Not in: bombing and strafing by order, tele-operated missiles, orders for ground units.
- [x] **Units on the battle map that play themselves** (0.10.164, `helpers/tw-ground-plan.mjs`, `helpers/tw-ground-orders.mjs`, `apps/ground-orders.mjs`, `tests/ground-orders.test.mjs`): 'Mechs, vehicles, ProtoMechs,
      infantry and battle armor, each Manual or Automated (command bar, or Orders… for all), with an order: advance, assault, flank, hold, support, one target, go to a place, escort, fall back. They play on the active
      GM's client, which has the scene open, by the same code and dice as a player; they know only what their side sees (with nobody in sight they go to where one was seen last, else across the map), and stop to ask when crippled, their target is gone or there is no way. A rule of the planner:
      places 30 m apart along the unit's facing, MP by `pathTerrain`; a fast look at all, a careful one at the best 34. They weigh the chance of bringing a 'Mech down (0.10.166, `helpers/tw-knockdown.mjs`: 20 damage in a phase with what others did, kicks, clubs, a hurt warrior) with plain damage, and prefer the weak,
      then the dangerous, by order (0.10.167, `helpers/tw-prey.mjs`, which says how the weights were found). They head for the nearest enemy all the same. They split their fire
      (+1 on all but the primary target) and make aimed shots where the rules allow them (0.10.168, `helpers/tw-fire-plan.mjs`: an immobile target, or a targeting computer), when that is worth more. Not by order: artillery, mines, charges, death from above, mounting, buildings.
- [x] **Automated units one at a time** (0.10.169, `apps/auto-step.mjs`, `helpers/tw-orders.mjs`; world setting `orderPace`, switch in the combat tracker): after each the turn stays with it until the GM presses Next
      (or passes the turn on in the tracker). On the ground, in the air and in space. Those with nothing to show for their turn are passed over.
- [x] **Weapon animations for everybody** (0.10.170, `helpers/fx-library.mjs`, `helpers/tw-animate.mjs`, `apps/air-fx.mjs`, `tests/weapon-fx.test.mjs`; world setting `weaponFx`): JB2A's clips by what each weapon is,
      on battle maps by Sequencer, and on the air and space map by a canvas of our own over it (that map is no scene). Hits strike, misses go by. Clips are picked by hexes, not by the grid. Blows and blasts too.
      Not: the quick air battle, and characters' own weapons, which still need a path on the item.
- [x] **Explosions, and fewer missiles** (0.10.171, `apps/wrecks.mjs`, `tw-animate.mjs` planBoom): a unit that is destroyed (not one whose warrior or crew is dead) blows up on every client's own screen, once the card of the attack is there;
      a craft stays on the air map until then. Of all missiles half are drawn, rounded up, and ten at most for everything a unit fires at once (0.10.172); the damage is as it was.
- [ ] System map: jumps to another system by the calendar's journeys.
- [x] **Combat tracker and chat: sidebar, beside it, or a browser window** (0.10.156, `apps/side-panels.mjs`): a switch at the top of either. The window uses Foundry 14's own `detachWindow` /
      `attachWindow`; it isn't reopened after a reload (browsers open windows only on a click). Check in the app: that the window takes the system's styles, and closing it.
- [x] **Token cards and heat** (0.10.155): a player's own cards always or only while pointed at (button; client setting `hudTokenCards`: auto, on, hover, off); a click on another side's unit,
      or Shift+C over it, keeps its card up, several at once, until clicked again, the encounter ends or the scene changes. Movement heat is a piece of the heat gauge, no longer in the movement one.
- [x] **Leaders of squads and platoons** (0.10.152, `helpers/tw-leader.mjs`, `tests/leader.test.mjs`; house rules, the user's): one character for each unit, by choice. They are one of its troopers and the last
      to fall: the others take the hits first, random ones too. Alone, what would take out the last trooper hits them in person, once an attack: 10 damage at AP 5 as for a crew that is killed (ATOW p. 218),
      with hit location, their armor and a wound on doubles. On their feet, the unit stands with them alone; out, it falls. Knocked out while others are up, the unit fights on with its own skills.
      With BOD 5-6 about 1 in 15 goes down at the first hit, two thirds to three quarters by the second. Crews of vehicles in worked-out battles now take their damage on the character's sheet as well.
- [x] **Battle armor and infantry from MegaMek, checked** (0.10.151): all 3,226 of MegaMek's files against what MegaMek itself makes of them: squads, armor, weight, troopers, MP, damage divisors, guns
      and pictures are the same. Were wrong: MP of suits with jump boosters, partial wings, mechanical or myomer boosters; MP of platoons with encumbering armor, two support weapons a squad, field
      artillery; dermal armor. New on import: battle armor ECM (its own hex; Angel 2), Improved Sensors and probes, C3, tube artillery; sneak and DEST suits of platoons, with their modifiers.
      Told in the import report, without rules here: pop-up mine launchers, searchlights, cutting torches, salvage arms, parafoils; training (marines, paratroops, engineers …), implants, disposable
      weapons. A platoon without a picture of its own gets MegaMek's default one (121 files, as in MegaMek).
- [x] **Found while the rules were written down** (0.10.149, `tests/rules-fixes.test.mjs`): a jammed turret only fires the way it points; a craft whose engine is destroyed stays shut down (TW p. 240);
      heat sink hits on fighters, thruster and door hits on small craft count and can be repaired; troops that are dropped don't fire in the round they land in simple battles either; who went home
      crippled isn't a loss for the next morale roll when several rounds are worked out at once; a hot 'Mech counts its heat before it picks its shots; empty Engineering departments don't repair a
      ship; maintenance ordered by itself counts Clan technology; rigged jump jets make Piloting rolls harder. Checked and right: A6 in the table of stars is as Campaign Operations prints it.
      Open: Life Support damage on Control Rolls is +1 in the table on TW p. 93 (as here) but +2 in the text on p. 240 and on the record sheet; jury-rigs at "half effect" are only told.
- [x] **Repair all** (0.10.148, `helpers/repair-all.mjs`, `tests/repair-all.test.mjs`): a button for the GM on every unit sheet and on the MTOE unit: damage, heat, conditions, faults and marks of the
      fight gone at once; optionally bins and tanks full and crews healed (linked characters and the people of the MTOE unit too). For testing. It doesn't touch the standing of a unit in a
      worked-out battle that is going on, nor bring back people who were moved to the memorial.
- [x] **Armor of ships could not be typed in** (0.10.147): the Combat tab had a second field of the same name, so every save stored a list. One field now; ships saved that way are mended when read
      (`mendArmor` in `documents/actor.mjs`), whole where the number was lost.
- [x] **Dice from a seed, and battles as files** (0.10.145, `helpers/dice.mjs`, `helpers/battle-file.mjs`, `tools/fight.mjs`, `tests/battle-file.test.mjs`): every roll of the rules goes through
      `rolled()`. Ground battles get theirs from a seed, shown in the report; the last fight can be saved and fought again outside of Foundry, or many times over to see how even it is. Not in: seeds for the quick air battle on its own.
- [x] **The window of a ground battle** (0.10.143): panels for space, the air and the ground, cards that open and close with the order in their line, a page for the report (the last ten
      rounds), a map that can be hidden, any size (kept per user). Squadrons and ships are added and led from it.
- [x] **Turns in space** (0.10.143, `spaceTurn` in `helpers/tw-layers.mjs`): a round on the ground and in the air is 10 seconds, one in space a minute. In battles that are worked out space
      has its turn in every sixth round when there is anybody below. Not in: the same for ships flown hex by hex over a battle map, who still have a turn every round.
- [x] **Ships over ground battles** (0.10.142, `helpers/ground-space.mjs`, `tests/ground-space.test.mjs`; Strategic Operations pp. 20-22, 91-95, Total Warfare pp. 86-88): a ship in space fires capital
      weapons at a unit once in six rounds and drops troops in cocoons (6 rounds); a DropShip in the air drops troops (2 rounds) or lands, and then fights as a unit her troops come out of.
      Who comes down can be fired at. Also by drop: any company unit or force the GM adds. Simplified: no cocoons burning up, no doors jamming, no exhaust, a round ship fires half her bays.
- [x] **Infantry fires at what flies** with the weapons for it (0.10.142, `reachesUp` in `helpers/tw-infantry.mjs`; house rule against Total Warfare p. 111): anti-aircraft weapons, LRMs and
      others of 7 hexes or more, field guns; battle armor likewise. On the battle map and in ground battles.
- [x] **Air support in ground battles** (0.10.141, `helpers/ground-air.mjs`, `tests/ground-air.test.mjs`): the squadrons of a quick air battle in the same encounter. Each round the air is
      fought first; attack runs that get through strike, strafe, bomb or dive-bomb the ground unit they were sent at; ground units told to fire at them instead of at the ground.
      Strafing and bombs can hit friends within a hex (house rule). Squadrons only: fighters that fly on their own take no part.
      Fixed on the way: in detailed rounds a weapon knocked out came back when its owner fired later in the round.
- [x] **Ground battles worked out round by round** (0.10.140, `helpers/ground-battle.mjs`, `ground-sheets.mjs`, `ground-simple.mjs`, `apps/ground-battle.mjs`, `tests/ground-battle.test.mjs`):
      three sectors with a terrain each, whole lances and platoons by orders, no map or tokens; kept in the flag `ground` of an encounter. Detailed: every weapon on copies of the
      sheets, by the rules of the map (shots, locations, criticals, falls, heat, crew). Simple: damage groups and Destroy Checks, for 'Mechs too, fitted to Detailed. Maneuvers, morale
      and the sectors are house rules. Players send in and order what they command. Afterwards: casualties, debrief, wrecks as actors to recover.
      Next: several battlefields linked by the calendar.
      Not in: artillery, mines, TAG and Narc, ECM and C3, anti-'Mech attacks by infantry, punches and charges, infantry riding, jump jets ('Mechs), fires, objectives, ammunition choice.
- [x] **Players in command of company units** (0.10.139, `helpers/command.mjs`, `tests/command.test.mjs`): the GM names a player "In command" of an MTOE unit; they own every actor in it and
      in the units under it, and get back what they had when relieved. A squadron is theirs to lead then.
- [x] **Cluster and laser-guided bombs, rows of hexes** (0.10.139, `helpers/tw-bombs.mjs`, `tests/two-maps.test.mjs`; Total Warfare p. 246): each kind has its own count, load and stock item.
      A row is up to ten hexes with one or two bombs each. Up to 4 on a single hex stays (core rulebook). Not in: rocket launcher and TAG pods under the wings; choosing which bomb goes at which hex.
- [x] **Space and air in both modes** (0.10.139, `helpers/tw-layers.mjs`): a switch in place of the GM's Space box. A quick battle can be fought on both maps in the same round; changing
      maps takes a round in which nobody shoots at it (house rule).
- [x] **The rest of the air combat** (0.10.138, `tests/air-finish.test.mjs`; Total Warfare pp. 84-88, 142, 158, 242-247, Strategic Operations p. 20): dive bombing, for
      squadrons too (they are at altitude 1 then); DropShips attack the ground only with the bays that point there, and winged ones strafe; their landing nose up; they
      need 20 hexes to take off. Conventional fighters (`system.conventional`, `system.vstol`, set by the importer): no space, no heat, sooner turns, a strip unless they
      have VSTOL gear, which the VIFF takes. Other fighters hang in the air for 2 thrust instead of stalling. Falling troops can be shot at and shoot back
      (`helpers/tw-falling.mjs`; house rule: everybody sees where they are headed). A player whose fighters make up a company squadron gives it its orders and places its
      attacks. Not in: cocoons as targets.
- [x] **Quick battles with ships** (0.10.113, `helpers/tw-fleet.mjs`, `tests/fleet.test.mjs`): always weapon by weapon, bay by bay on copies of the sheets;
      ships fight or hold back, fighters can be sent at them (`strike`). Distances, who shows which side and which bay fires at whom are this system's own rules.
      Not in: screens, docking, ramming and a planet's pull in quick rounds; companies of ships as one entry.
- [x] **Tele-operated missiles** (0.10.114, `helpers/tw-missiles.mjs`, `tests/missiles.test.mjs`; Total Warfare p. 251): pieces on the space map, kept in the combat
      flag `air.missiles`; a bay's missiles fly as one. In quick battles and without the map they are fired like ordinary ones.
- [x] **Orbital bombardment** (0.10.115, `helpers/tw-orbital.mjs`, `tests/orbital.test.mjs`; Strategic Operations pp. 91-95): lands through the artillery code. Not
      in: fire between the ground and the air (p. 96), hills and buildings that stop the blast, Naval C3.
- [x] **DropShips on the battle map** (0.10.116, `helpers/tw-landed.mjs`, `tests/landed.test.mjs`; Total Warfare pp. 57, 86-91, 249): landing and lifting off with
      their exhaust, her weapons one by one at ground ranges, line of sight over and around her, loading and unloading through her doors. House decisions: she
      can't come down on top of units; range and sight are measured from her middle hex, one hex shorter. Not in: tilting the nose
      for a shorter strip.
- [x] **Dropping troops** (0.10.121, `helpers/tw-drop.mjs`, `tests/drop.test.mjs`; Strategic Operations pp. 20-22): from the ship's or small craft's sheet and the
      air map; combat flag `drops`. House decisions: the landing hex is chosen at the drop, not at the ground; never on a unit or a building; units knocked off
      course onto somebody end up beside them, and nobody else is pushed. Not in: attacks at and by falling units, cocoons as targets, infantry from fighters,
      zero-G operations.
- [x] **Crashes, units lost with a craft, taxiing** (0.10.121, `helpers/tw-crash.mjs`; Total Warfare pp. 81-82, 88, 90): the GM confirms who is lost. Decided: a ship
      destroyed on the ground lets each unit out on a 1-2, as after a crash. Not in: units aboard in the casualty list after a battle (the card names them);
      destroyed landing gear (only damaged is tracked), which would stop taxiing.
- [x] **Landed fighters and small craft, blows at landed ships, craters** (0.10.118, `tw-landed.mjs`, `tw-physical.mjs`, `tw-ground.mjs` `digCrater`): fighters
      count as vehicles for physical attacks. A ship that comes straight down leaves a crater a level deep, no higher than its middle; an orbital shot digs a
      level for every 200 points and clears woods at 50 or more. Craters are terrain regions with the flag `crater`, so deleting one restores the ground.
- [x] **Landings drawn on the map** (0.10.119, `helpers/tw-landing-marks.mjs`; the picture is `landingPicture` in `tw-landed.mjs`): while a landing or lift-off
      window is open, only for whoever has it open. To try live: the marks over a real map, the window beside them, both gone after Land and Cancel.
- [x] **Fire from the ground at orbit** (0.10.118, `helpers/tw-upfire.mjs`, `tests/upfire.test.mjs`; Strategic Operations pp. 96-97): only with the space map and
      a planet. The once-in-six-ground-turns limit is not counted, as a round there is a space turn. Not in: tele-operated missiles from the ground as pieces
      on the map (they fly like ordinary ones), launches from under water, attacker movement (type it as another modifier).
- [x] **Fuel and supplies of ships** (0.10.122; Strategic Operations p. 32, `fuelHeld` / `fuelData` in `tw-aero.mjs`): thrust burns points from the ship's tank
      (JumpShips and stations keep station for free), a journey in the calendar her tons a burn day at 1 G; she refuels and re-arms from her own holds, on her
      Combat tab or in the workshop (394 imported ships: every load is found in the compendium). A Cargo hit asks the GM what is lost (`askCargo` in
      `tw-crash.mjs`). Not in: journeys at more than 1 G, a small craft's Cargo and Door hits.
- [x] **Refueling in space** (0.10.123, `helpers/tw-refuel.mjs`, `tests/refuel-space.test.mjs`; Strategic Operations pp. 32-33): fighters and small craft on a
      ship's fuel line or in her bay, and docked ships from each other. Decided: small craft may use a line too; docked ships pass a ton a turn, as in a bay (the
      book has no rate), and may fire meanwhile; the fuel comes from the ship's holds or her tank, as chosen; a ship with fewer than six cubicles has one line.
      In the air (0.10.124): six turns behind a craft with drogues, then a roll each turn. Decided: it stays in step after a success and rolls on; any fighter
      or small craft may have drogues on its sheet; a tanker's liquid cargo is fuel to give (`system.giveFuel`). Fixed-wing support aircraft can be imported
      (as fighters), among them the Stork refueling craft.
- [x] **External fuel tanks** (0.10.124, `helpers/tw-shed.mjs`; Strategic Operations p. 33): `system.tanks`, `tankFuel`, `tankLoad`; counted with the bombs for
      thrust, used up first, hung when re-arming (External Fuel Tank in the compendium, half a ton), lost to a Bomb hit, dropped at once with a roll or at the
      end of the next turn without one. Not in: a cap of a bomb or tank for every 5 tons (the sheet only says so).
- [ ] Space: high-speed closing engagements (Strategic Operations pp. 62-73); damage from thrust above the structure (p. 78); the command
      bar for ships; the same ship twice needs two actors.
- [ ] Ships: a destroyed Gauss rifle's explosion.
- [x] UI (0.10.24–26): item sheets, journals, roll tables and all sheet tables use one palette.
      Journals and tables were styled without Foundry's own stylesheet: check them in the app.

---

## Done this engagement (for reference)

- v14 compat: namespaced APIs (`renderTemplate`, `measurePath`, chat `rolls`), AOE →
  Scene Regions, sheet registration + V1 base classes hardened.
- Critical bugs C1–C7 (initiative ×2, socket ×3, NPC attacks, AOE cancel).
- Data-model: skill level unified on XP (H1), equipped unified on `carryStatus` (H2),
  link-modifier table fixed to the rulebook (H5).
- Correctness: melee STR `.total` (M3), vision `basic` priority (H8), stunning-success
  cap, null guards (M4); verified M2 (no double armor damage) and R2/R6 (rules correct).
- Cleanups: AOE import cycle (M6), dead `numTargets` (M5); partial localization.
