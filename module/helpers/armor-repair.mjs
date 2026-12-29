/**
 * Repairing personal armor. The price is the armor's patch cost, changed by the
 * tools, the place and the Technician skill of whoever does the work.
 *
 * The percentages are a house rule. They add up, and all of them are here.
 */
import { changeCBills } from './shared-writes.mjs';

const { DialogV2 } = foundry.applications.api;
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ''));

/** Percent change to the price. A tool worth +1 to Technician rolls in the book takes 10% off. */
export const REPAIR_TOOLS = {
  none: { label: 'No proper tools', pct: 50 },
  basic: { label: 'Basic Toolkit', pct: 0, item: /^basic toolkit/i },
  deluxe: { label: 'Deluxe Toolkit', pct: -10, item: /^deluxe toolkit/i },
  kit: { label: 'Cutting/Joining Kit', pct: -10, item: /^cutting\/joining kit/i },
  both: { label: 'Deluxe Toolkit and Cutting/Joining Kit', pct: -20 }
};
export const REPAIR_PLACES = {
  field: { label: 'In the field', pct: 25 },
  bench: { label: 'Workbench', pct: 0 },
  shop: { label: 'Full workshop', pct: -10 }
};
export const REPAIR_SKILL = { untrained: 50, perLevel: -5 };
/** The least a repair costs, as a share of the patch cost. */
export const REPAIR_FLOOR = 0.25;
/** Armor without a patch cost of its own: this share of its price. */
export const DEFAULT_PATCH_SHARE = 0.1;

/** The patch cost before modifiers. */
export function basePatchCost(armor) {
  return Number(armor.system.patchCost) || Math.ceil((Number(armor.system.cost) || 0) * DEFAULT_PATCH_SHARE);
}

/** Percent change for a Technician level (null = untrained). */
export const skillPct = (level) => level == null ? REPAIR_SKILL.untrained : level * REPAIR_SKILL.perLevel;

/** The price in C-bills: { base, pct, total }. */
export function repairCost(armor, { tools = 'basic', place = 'bench', level = 0 } = {}) {
  const base = basePatchCost(armor);
  const pct = REPAIR_TOOLS[tools].pct + REPAIR_PLACES[place].pct + skillPct(level);
  return { base, pct, total: Math.ceil(base * Math.max(REPAIR_FLOOR * 100, 100 + pct) / 100) };
}

/** The best tools the actor owns. */
export function ownedTools(actor) {
  const has = (key) => actor.items.some(i => REPAIR_TOOLS[key].item.test(i.name.trim()) && Number(i.system.quantity ?? 1) > 0);
  const deluxe = has('deluxe'), kit = has('kit');
  return deluxe && kit ? 'both' : deluxe ? 'deluxe' : kit ? 'kit' : has('basic') ? 'basic' : 'none';
}

/** The actor's best Technician skill, { name, level }, or null when untrained. */
export function technician(actor) {
  let best = null;
  for (const skill of actor.items.filter(i => i.type === 'skill' && /^technician\b/i.test(i.name))) {
    const { level } = actor.getSkillModifiers(skill);
    if (level >= 0 && !(best?.level >= level)) best = { name: skill.name, level };
  }
  return best;
}

/** Ask how the armor is repaired, take the money and repair it. Returns whether it was repaired. */
export async function repairArmorDialog(actor, armor) {
  const pays = actor.type === 'character'; // NPCs keep no C-bills
  // Anyone the user plays can do the work, with their own tools.
  const others = game.actors.filter(a => a.type === 'character' && a.id !== actor.id && a.isOwner && technician(a));
  const workers = [actor, ...others].map(a => ({ name: a.name, tech: technician(a), tools: ownedTools(a) }));
  const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}%`;
  const options = (table, chosen) => Object.entries(table)
    .map(([k, o]) => `<option value="${k}" ${k === chosen ? 'selected' : ''}>${esc(o.label)} (${signed(o.pct)})</option>`).join('');
  const read = (form) => {
    const el = form.elements;
    return { ...repairCost(armor, { tools: el.tools.value, place: el.place.value, level: workers[el.worker.value].tech?.level ?? null }), free: !!el.free?.checked };
  };

  const quote = await DialogV2.wait({
    window: { title: `Repair ${armor.name}` },
    classes: ['mech-foundry'],
    content: `
      <div class="tw-attack-dialog">
        <p><strong>${esc(armor.name)}</strong> has lost ${Number(armor.system.armorDamage) || 0} from every BAR.</p>
        <div class="form-group"><label>Repaired by</label><select name="worker">${workers.map((w, i) =>
          `<option value="${i}">${esc(w.name)}: ${w.tech ? `${esc(w.tech.name)}, level ${w.tech.level}` : 'no Technician skill'} (${signed(skillPct(w.tech?.level ?? null))})</option>`).join('')}</select></div>
        <div class="form-group"><label>Tools</label><select name="tools">${options(REPAIR_TOOLS, workers[0].tools)}</select></div>
        <div class="form-group"><label>Place</label><select name="place">${options(REPAIR_PLACES, 'field')}</select></div>
        ${pays && game.user.isGM ? '<div class="form-group"><label>No charge (GM)</label><input type="checkbox" name="free"/></div>' : ''}
        <p>Cost: <strong class="mf-repair-total"></strong></p>
        ${pays ? '' : '<p class="tw-hint">NPCs keep no C-bills, so nothing is taken.</p>'}
      </div>`,
    buttons: [
      { action: 'repair', label: 'Repair', icon: 'fa-solid fa-wrench', default: true, callback: (ev, button) => read(button.form) },
      { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times', callback: () => null }
    ],
    render: (ev, dialog) => {
      const root = dialog.element, form = root.querySelector('form');
      const show = () => {
        const q = read(form);
        root.querySelector('.mf-repair-total').textContent =
          `${q.free ? 0 : q.total} C-bills${q.free ? '' : ` (patch cost ${q.base}, ${signed(q.pct)})`}${pays ? ` — ${actor.name} has ${Number(actor.system.cbills) || 0}` : ''}`;
      };
      form.elements.worker.addEventListener('change', () => { form.elements.tools.value = workers[form.elements.worker.value].tools; });
      form.addEventListener('change', show);
      show();
    },
    rejectClose: false
  });
  if (!quote || typeof quote !== 'object') return false;

  const price = pays && !quote.free ? quote.total : 0;
  // Already repaired in another window while this one was open: don't pay twice.
  if (!armor.isDamaged) { ui.notifications.info(`${armor.name} is not damaged.`); return false; }
  if (price > (Number(actor.system.cbills) || 0)) {
    ui.notifications.warn(`Not enough C-bills: the repair costs ${price}, but ${actor.name} has ${Number(actor.system.cbills) || 0}.`);
    return false;
  }
  if (price && !await changeCBills(actor, -price, `Repair: ${armor.name}`)) return false;
  await armor.repairArmor();
  if (price) ui.notifications.info(`${actor.name} paid ${price} C-bills.`);
  return true;
}
