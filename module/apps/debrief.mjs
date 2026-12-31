/**
 * After a battle: the GM says how it ended for each company that fought, and its morale, its fatigue and the experience of its
 * technicians, doctors and units follow (helpers/spirit.mjs). Asked when the encounter is deleted, or later from the company's Status page.
 */
import { mashUnit } from "../helpers/support-gear.mjs";
import { askForm } from "../helpers/form-dialog.mjs";
import { companyLocations } from "../helpers/locations.mjs";
import { crewsOf, veterancy } from "../helpers/mtoe.mjs";
import { updateRoster } from "../helpers/roster.mjs";
import { MORALE, SCENARIO_XP, afterBattle, fatigueOf, spiritOf, supportXP } from "../helpers/spirit.mjs";
import { postCard } from "../helpers/tw-falls.mjs";
import { clockNow } from "../helpers/tw-clock.mjs";

const esc = (t) => foundry.utils.escapeHTML(String(t ?? '')), num = (v) => Number(v) || 0;

/** Ask about one company, and do it. `losses` (0-1) and `boxes` (the units that fought): as the encounter had them. */
export async function debrief(company, { losses = 0, boxes = [], rounds = '' } = {}) {
  const s = spiritOf(company), units = (company.system.mtoe ?? []).filter(b => boxes.includes(b.id)), pct = Math.round(losses * 100);
  const pick = await askForm({
    title: `After the battle: ${company.name}`, label: 'Save', icon: 'fa-solid fa-flag-checkered',
    content: `<div class="tw-attack-dialog mf-debrief">
      <fieldset><legend>Who holds the field?</legend><label><input type="radio" name="held" value="yes" ${losses < 0.5 ? 'checked' : ''} /> ${esc(company.name)}</label><label><input type="radio" name="held" value="no" ${losses < 0.5 ? '' : 'checked'} /> The enemy, or nobody</label></fieldset>
      ${s.on ? `<div class="form-group"><label>Lost, of what fought (%)</label><input type="number" name="losses" min="0" max="100" value="${pct}" /></div>
      <div class="form-group"><label>Leaders killed</label><select name="leader"><option value="">None</option><option value="sub">One of its officers</option><option value="force">Its commander</option></select></div>
      <label class="chk"><input type="checkbox" name="campaign" /> This won the campaign</label>
      <p class="notes">Now: morale <b>${MORALE[s.morale].label.toLowerCase()}</b>, fatigue <b>${s.fatigue}</b> (${fatigueOf(s.fatigue).label.toLowerCase()}). A battle adds 1 fatigue; holding the field may raise morale, losing it or losing a quarter of the force lowers it.</p>` : ''}
      <div class="form-group"><label title="${esc(units.map(b => b.callsign || b.name).join(', '))}">XP for ${units.length === 1 ? 'the unit that fought' : units.length ? `each of the ${units.length} units that fought` : 'units that fought'}</label><input type="number" name="xp" min="0" value="0" ${units.length ? '' : 'disabled'} /></div>
      <label class="chk"><input type="checkbox" name="support" checked /> Its technicians and doctors learn from it</label></div>`,
    read: (f) => ({ held: f.held.value === 'yes', losses: Math.min(100, Math.max(0, num(f.losses?.value))) / 100, leader: f.leader?.value ?? '', campaign: !!f.campaign?.checked, xp: Math.max(0, Math.trunc(num(f.xp.value))), support: f.support.checked })
  });
  return pick ? applyDebrief(company, { ...pick, boxes, rounds }) : null;
}

/** … with the answers. */
export async function applyDebrief(company, o) {
  const rolls = [], r = await afterBattle(company, o, clockNow(), rolls), notes = [...r.notes];
  await company.update({ 'flags.mech-foundry.spirit': r.spirit });
  // A ship's or installation's XP is its departments'.
  const crews = new Set((company.system.mtoe ?? []).filter(b => o.xp && o.boxes?.includes(b.id)).flatMap(crewsOf)), places = [...new Set([...companyLocations(company), ...crews])];
  if (o.xp && o.boxes?.length) { await updateRoster(company, ({ boxes }) => { for (const b of boxes) if (o.boxes.includes(b.id) && !crewsOf(b).length) b.xp = num(b.xp) + o.xp; }); notes.push(`${o.xp} XP for ${o.boxes.length} unit${o.boxes.length === 1 ? '' : 's'}.`); }
  if (o.support) await updateRoster(company, ({ boxes }) => { const mash = boxes.filter(b => mashUnit(b) && !(o.xp && o.boxes?.includes(b.id)) && SCENARIO_XP[veterancy(b.xp).index]); for (const b of mash) b.xp = num(b.xp) + SCENARIO_XP[veterancy(b.xp).index]; return mash.length > 0; });
  for (const place of places) { const x = supportXP(place, veterancy, { support: !!o.support, extra: crews.has(place) ? o.xp : 0 }); if (Object.keys(x.data).length) await place.update(x.data); for (const u of x.up) notes.push(`${u} now.`); }
  await postCard(company, 'After the Battle', { results: r.results, notes, icon: 'fa-flag-checkered' }, rolls);
  return r;
}
