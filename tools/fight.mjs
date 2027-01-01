#!/usr/bin/env node
/**
 * Work out a ground battle without Foundry.
 *
 *   node tools/fight.mjs battle-round-4.json              a fight saved from the Report page: the same dice, the same outcome
 *   node tools/fight.mjs plan.json --rounds 60            a battle from a plan (see tools/fight-example.json), told round by round
 *   node tools/fight.mjs plan.json --times 200            fought so many times: who wins, how long it takes, what is left
 *   --seed 42                                             other dice, or the same again
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { G, loadBattle, setUp } from "./headless.mjs";

const args = process.argv.slice(2), file = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")), option = (name, or) => { const i = args.indexOf(`--${name}`); return i < 0 ? or : Number(args[i + 1]); };
if (!file) { console.error("node tools/fight.mjs <battle or plan .json> [--rounds n] [--times n] [--seed n]"); process.exit(2); }
const path = resolve(file), data = JSON.parse(readFileSync(path, "utf8")), saved = "format" in data, times = option("times", 1), rounds = option("rounds", saved && times === 1 ? data.rounds : 60), seed = option("seed", data.seed ?? 1);
const start = () => saved ? loadBattle(data) : setUp(data, dirname(path)), left = (side) => side.reduce((t, x) => t + x.left, 0);

if (times === 1) {
  await start();
  const r = await G.resolveGround({ rounds, seed });
  console.log(r ? r.notes.join("\n") : "There is nobody to fight.");
  if (saved && data.ground && seed !== data.seed) console.log(`(dice ${seed}; it was fought with ${data.seed})`);
} else {
  const won = { friendly: 0, hostile: 0, neither: 0 }, sum = { rounds: 0, friends: 0, enemies: 0 }, began = performance.now();
  for (let i = 0; i < times; i++) {
    await start();
    await G.setGround({ retreat: "auto" }); // (nobody is here to be asked)
    const r = await G.resolveGround({ rounds, seed: seed + i }), t = G.tallyUp(), f = left(t.friends), h = left(t.enemies);
    won[f && !h ? "friendly" : h && !f ? "hostile" : "neither"]++;
    sum.rounds += r?.rounds ?? 0; sum.friends += f; sum.enemies += h;
  }
  const share = (n) => `${Math.round(n / times * 100)}%`, mean = (n) => (n / times).toFixed(1);
  console.log(`${times} battles, dice ${seed} to ${seed + times - 1}, ${((performance.now() - began) / 1000).toFixed(1)} s`);
  console.log(`Friendly side holds the field: ${share(won.friendly)}. Hostile: ${share(won.hostile)}. Undecided after ${rounds} rounds: ${share(won.neither)}.`);
  console.log(`On average ${mean(sum.rounds)} rounds; left on the field: ${mean(sum.friends)} friendly, ${mean(sum.enemies)} hostile.`);
}
process.exit(0);
