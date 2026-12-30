/**
 * Repairing personal armor (A Time of War p. 259). Each level of damage takes a
 * patch and its own Technician/Mechanical Skill Check, and gives back 1 BAR.
 * The check is harder by the number of levels lost at that moment. A failed
 * check wastes the patch; a fumble also lowers the armor's BAR by 1 for good.
 * Technician is a Complex-Advanced Skill: nobody can try it untrained (p. 39).
 *
 * Tools and place change the roll, with the values of the Action Check
 * Modifiers table (p. 41) and the +1 the equipment list gives each kit. Which
 * place counts as which condition is a house rule, and so is the penalty without
 * tools: the book asks for one but gives no number.
 */
import { postRoll } from './dice-mechanics.mjs';
import { changeCBills } from './shared-writes.mjs';

const { DialogV2 } = foundry.applications.api;
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));

export const REPAIR_TOOLS = {
  none: { label: 'No proper tools (very difficult)', mod: -3 },
  basic: { label: 'Basic Toolkit', mod: 0, item: /^basic toolkit/i },
  deluxe: { label: 'Deluxe Toolkit', mod: 1, item: /^deluxe toolkit/i },
  kit: { label: 'Cutting/Joining Kit', mod: 1, item: /^cutting\/joining kit/i },
  both: { label: 'Deluxe Toolkit and Cutting/Joining Kit', mod: 2 }
};
export const REPAIR_PLACES = {
  fire: { label: 'Under fire or serious hazards', mod: -2 },
  rushed: { label: 'Rushed or minor hazards', mod: -1 },
  field: { label: 'In the field', mod: 0 },
  bench: { label: 'Workbench', mod: 1 },
  shop: { label: 'Full workshop', mod: 2 }
};
/** House rule: a patch for armor that lists no patch cost is this share of its price. */
export const DEFAULT_PATCH_SHARE = 0.1;

/** The price of one patch, in C-bills. */
export function patchPrice(armor) {
  return Number(armor.system.patchCost) || Math.ceil((Number(armor.system.cost) || 0) * DEFAULT_PATCH_SHARE);
}

/** Time to apply patches: 5 minutes × the armor's BAR values added up, for each patch. */
export function repairMinutes(armor, patches) {
  return 5 * patches * Object.values(armor.getMaxBAR()).reduce((t, v) => t + (Number(v) || 0), 0);
}

export function timeText(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

/** The best tools the actor has with them. */
export function ownedTools(actor) {
  const has = (key) => actor.items.some(i => REPAIR_TOOLS[key].item.test(i.name.trim())
    && i.system.carryStatus !== 'stored' && Number(i.system.quantity ?? 1) > 0);
  const deluxe = has('deluxe'), kit = has('kit');
  return deluxe && kit ? 'both' : deluxe ? 'deluxe' : kit ? 'kit' : has('basic') ? 'basic' : 'none';
}

/** The actor's Technician/Mechanical skill as { id, name, level, tn, mod }, or null when untrained. */
export function technician(actor) {
  let best = null;
  // A plain "Technician", with no subskill named, counts too.
  for (const skill of actor.items.filter(i => i.type === 'skill' && /^technician\s*($|[/(:-]\s*mechanic)/i.test(i.name.trim()))) {
    const { level, linkMod, effectMod } = actor.getSkillModifiers(skill);
    if (level < 0) continue;
    const mod = level + linkMod + effectMod + (Number(actor.system.injuryModifier) || 0) + (Number(actor.system.fatigueModifier) || 0);
    if (!best || mod > best.mod) best = { id: skill.id, name: skill.name, level, tn: Number(skill.system.targetNumber) || 9, mod };
  }
  return best;
}

/** Ask how the armor is repaired, take the money, roll each patch and apply it. Returns the levels repaired. */
export async function repairArmorDialog(actor, armor) {
  const pays = actor.type === 'character'; // NPCs keep no C-bills
  const isGM = game.user.isGM;
  const levels = armor.armorDamageLevels;
  const price = patchPrice(armor);
  // Anyone the user plays can do the work, with their own tools.
  const workers = [actor, ...game.actors.filter(a => a.type === 'character' && a.id !== actor.id && a.isOwner)]
    .map(a => ({ actor: a, tech: technician(a), tools: ownedTools(a) })).filter(w => w.tech);
  if (!workers.length && !isGM) {
    ui.notifications.warn(`Repairing armor takes the Technician/Mechanical skill, which ${actor.name} lacks. It can't be tried untrained: find a technician, or ask the GM.`);
    return 0;
  }

  const signed = (n) => n < 0 ? `−${-n}` : `+${n}`;
  const options = (table, chosen) => Object.entries(table)
    .map(([k, o]) => `<option value="${k}" ${k === chosen ? 'selected' : ''}>${esc(o.label)} (${signed(o.mod)})</option>`).join('');
  const read = (form) => {
    const el = form.elements;
    return {
      patches: Math.min(levels, Math.max(1, Math.floor(Number(el.patches.value)) || 1)),
      worker: Number(el.worker?.value ?? -1),
      mod: el.worker ? REPAIR_TOOLS[el.tools.value].mod + REPAIR_PLACES[el.place.value].mod + (Math.trunc(Number(el.modifier.value)) || 0) : 0,
      free: !!el.free?.checked
    };
  };

  const plan = await DialogV2.wait({
    window: { title: `Repair ${armor.name}` },
    classes: ['mech-foundry'],
    content: `
      <div class="tw-attack-dialog">
        <p><strong>${esc(armor.name)}</strong> has lost ${levels} BAR. Each patch gives back 1, with a successful check at −1 for each BAR still lost. A failed check wastes the patch; a fumble also lowers the armor's BAR by 1 for good.</p>
        <div class="form-group"><label>Patches</label><input type="number" name="patches" value="${levels}" min="1" max="${levels}" step="1"/></div>
        ${workers.length ? `
        <div class="form-group"><label>Repaired by</label><select name="worker">${workers.map((w, i) =>
          `<option value="${i}">${esc(w.actor.name)}: ${esc(w.tech.name)}, level ${w.tech.level}</option>`).join('')}</select></div>
        <div class="form-group"><label>Tools</label><select name="tools">${options(REPAIR_TOOLS, workers[0].tools)}</select></div>
        <div class="form-group"><label>Place</label><select name="place">${options(REPAIR_PLACES, 'field')}</select></div>
        <div class="form-group"><label>Other modifier</label><input type="number" name="modifier" value="0" step="1"/></div>
        <p>Check: <strong class="mf-repair-check"></strong></p>` : '<p class="tw-hint">Nobody here has the Technician/Mechanical skill. As GM you can still repair it without a roll.</p>'}
        ${pays && isGM ? '<div class="form-group"><label>No charge (GM)</label><input type="checkbox" name="free"/></div>' : ''}
        <p>Cost: <strong class="mf-repair-total"></strong><br>Time: <strong class="mf-repair-time"></strong></p>
        ${pays ? '' : '<p class="tw-hint">NPCs keep no C-bills, so nothing is taken.</p>'}
      </div>`,
    buttons: [
      ...(workers.length ? [{ action: 'roll', label: 'Repair', icon: 'fa-solid fa-dice', default: true, callback: (ev, button) => ({ ...read(button.form), roll: true }) }] : []),
      ...(isGM ? [{ action: 'auto', label: 'Skip roll (GM)', icon: 'fa-solid fa-wrench', callback: (ev, button) => ({ ...read(button.form), roll: false }) }] : []),
      { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }
    ],
    render: (ev, dialog) => {
      const root = dialog.element, form = root.querySelector('form');
      const text = (cls, t) => { const el = root.querySelector(cls); if (el) el.textContent = t; };
      const show = () => {
        const p = read(form), tech = workers[p.worker]?.tech;
        if (tech) {
          const mod = tech.mod + p.mod - levels; // the first patch; easier as patches hold
          text('.mf-repair-check', `2D6 ${signed(mod)} against ${tech.tn}, needs ${Math.max(3, tech.tn - mod)}+${p.patches > 1 ? ' for the first patch, 1 easier for each one that holds' : ''}`);
        }
        text('.mf-repair-total', p.free ? '0 C-bills'
          : `${p.patches * price} C-bills (${p.patches} × ${price})${pays ? ` — ${actor.name} has ${Number(actor.system.cbills) || 0}` : ''}`);
        text('.mf-repair-time', `about ${timeText(repairMinutes(armor, p.patches))}`);
      };
      form.elements.worker?.addEventListener('change', () => { form.elements.tools.value = workers[form.elements.worker.value].tools; });
      form.addEventListener('input', show);
      form.addEventListener('change', show);
      show();
    },
    rejectClose: false
  });
  if (!plan || typeof plan !== 'object') return 0;

  // The armor may have been repaired in another window while this one was open.
  const patches = Math.min(plan.patches, armor.armorDamageLevels);
  if (!patches) { ui.notifications.info(`${armor.name} is not damaged.`); return 0; }
  const cost = pays && !plan.free ? patches * price : 0;
  const funds = Number(actor.system.cbills) || 0;
  if (cost > funds) {
    ui.notifications.warn(`Not enough C-bills: ${patches} patch${patches === 1 ? '' : 'es'} cost ${cost}, but ${actor.name} has ${funds}.`);
    return 0;
  }
  if (cost && !await changeCBills(actor, -cost, `Patches: ${armor.name}`)) return 0;

  const worker = plan.roll ? workers[plan.worker] : null;
  const minutes = repairMinutes(armor, patches);
  let repaired = worker ? 0 : patches, spoiled = 0;
  if (worker) {
    const lost = armor.armorDamageLevels, best = Math.max(...Object.values(armor.getMaxBAR()).map(v => Number(v) || 0));
    // What is still to repair: a fumble on armor beaten down to nothing leaves less of it.
    const open = () => Math.min(lost, best - spoiled) - repaired;
    for (let i = 0; i < patches && open() > 0; i++) {
      const check = await worker.actor.rollSkill(worker.tech.id, { modifier: plan.mod - open() });
      if (check?.success) repaired++;
      else if (check?.specialRoll?.isFumble) spoiled++;
    }
  }
  if (spoiled) await armor.spoilArmor(spoiled);
  if (repaired) await armor.repairArmor(repaired);

  const left = armor.armorDamageLevels;
  await postRoll({
    speaker: ChatMessage.getSpeaker({ actor: worker?.actor ?? actor }),
    content: `
      <div class="mech-foundry roll-result">
        <div class="roll-title">Repairing ${esc(armor.name)}</div>
        <div class="roll-mos ${repaired ? 'success' : 'failure'}">${repaired} of ${patches} patch${patches === 1 ? '' : 'es'} held</div>
        ${spoiled ? `<div class="special-roll fumble">Fumbled: every BAR of the armor is ${spoiled} lower for good.</div>` : ''}
        <div>${left ? `Still ${left} BAR down.` : 'Back to full BAR.'}</div>
        <div>Cost: ${cost} C-bills. Time: about ${timeText(minutes)}.</div>
      </div>`
  });
  return repaired;
}
