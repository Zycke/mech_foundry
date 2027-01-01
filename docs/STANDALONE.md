# Towards a game of its own

Notes for a possible rebuild outside of Foundry. Nothing here changes what this system is today: every step has to be of use in Foundry as well.

## Decided (January 2027)

- **Private and free** for now. Perhaps public later, once the setting can be taken out of it.
- **BattleTech names for now**; they have to be replaceable.
- **Campaigns first**, with battles worked out by rounds as in the ground battle window. Battles played hex by hex come later.

## What follows from it

- New rules code keeps names of the setting (units, factions, makers, places) in `module/data/` and in documents, not in the code. Rules are called by what they do.
- `module/data/unit-sprites.mjs`, `tw-equipment.mjs` and `camo.mjs` are generated from MegaMek's data (CC BY-NC-SA 4.0), and `infantry-weapons.mjs` follows its names and figures. Fine for private,
  free use; they are the first to be replaced before anything is public. What else was translated from MegaMek's code (GPLv3), rather than compared with it, has to be gone through then.
- The repository has no licence file yet: to be decided before others contribute.

## The way there

| | Step | State |
|---|---|---|
| 1 | Dice from one place, from a seed when something is worked out; a battle as a file; fighting it from the command line | done in 0.10.144 |
| 2 | Battles that are worked out as plain functions of (state, orders, dice), without anything global | |
| 3 | Results as events; chat cards drawn from them; undo by them | |
| 4 | Players send orders, not fields to write | partly: ground battles do |
| 5 | A campaign server: sides, posts, a clock, orders given at the same time, a view for each side | |
| 6 | A web client for it; hex battles after that | |

## Working out a battle from the command line

`node tools/fight.mjs` takes a fight saved from the Report page of a ground battle (the same dice, the same outcome) or a plan like `tools/fight-example.json`, whose units are MegaMek files of
your own. `--times 200` fights it that often and says who wins, `--seed` picks the dice.
