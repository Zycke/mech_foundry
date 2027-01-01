/** Who is where off the field of a ground battle (ground-space.mjs): the company's units based aboard a ship. */
import { boxBase } from "./locations.mjs";
import { GROUND } from "./ground-sheets.mjs";
import { unitDestroyed } from "./tw-status.mjs";

/** The companies' units with ground units aboard a ship: [{ company, box, actors }], lost ones aside. */
export function aboardUnits(ship) {
  const out = [];
  for (const company of game.actors ?? []) if (company.type === 'company') for (const box of company.system.mtoe ?? []) {
    if (boxBase(box) !== ship?.id) continue;
    const actors = (box.units ?? []).map(u => game.actors.get(u.actorId)).filter(a => a && GROUND.includes(a.type) && !unitDestroyed(a));
    if (actors.length) out.push({ company, box, actors });
  }
  return out;
}
