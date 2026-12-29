/** Ask before something that can't be undone. `text` is plain text. Resolves to true when confirmed. */
export async function confirmAction(title, text) {
  return !!await foundry.applications.api.DialogV2.confirm({
    window: { title, icon: "fa-solid fa-triangle-exclamation" },
    content: `<p>${foundry.utils.escapeHTML(String(text ?? ''))}</p>`,
    rejectClose: false, modal: true
  });
}

/** Ask before removing `what` ("the Large Laser"); `consequence` says what goes with it. */
export function confirmRemove(what, consequence = '') {
  return confirmAction("Remove", `Remove ${what}?${consequence ? ` ${consequence}` : ''}`);
}
