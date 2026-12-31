const { DialogV2 } = foundry.applications.api;

/**
 * Ask for something with a small form and one action button besides Cancel.
 * @param {object} o
 * @param {string} o.title
 * @param {string} o.content   the fields' HTML (DialogV2 supplies the form)
 * @param {string} o.label     the action button
 * @param {string} [o.icon]    its icon, a Font Awesome class ("fa-solid fa-dice")
 * @param {(fields: HTMLFormControlsCollection) => any} o.read  the answer, from the form's fields
 * @param {(root: HTMLElement) => void} [o.wire]  sets up controls that show or hide others
 * @param {{left: number, top: number}} [o.position]  where the window opens (in the middle without it)
 * @returns {Promise<any>}  what `read` returned, or null when cancelled or closed
 */
export async function askForm({ title, content, label, icon, read, wire, position = null }) {
  const answer = await DialogV2.wait({
    window: { title }, content, rejectClose: false, ...(position ? { position } : {}),
    ...(wire ? { render: (event, dialog) => { const root = dialog?.element ?? event?.target?.element; if (root) wire(root); } } : {}),
    buttons: [
      { action: 'ok', label, icon, default: true, callback: (event, button) => read(button.form.elements) },
      { action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-times' }
    ]
  });
  return answer && answer !== 'cancel' ? answer : null;
}

/** The fields of a form as it would open, for answers taken without asking. */
export function formOf(content) {
  const form = document.createElement('form');
  form.innerHTML = content;
  return form.elements;
}

/** Show the elements matching `selector` only while `on` is true. */
export const showIf = (root, selector, on) => root.querySelectorAll(selector).forEach(el => { el.style.display = on ? '' : 'none'; });
