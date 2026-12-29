/**
 * Marks Foundry's own journal and roll table windows, and their sidebar lists,
 * for the system's colors (`.mf-core-ui` in the stylesheet).
 */
const APPS = ['JournalEntrySheet', 'JournalEntryPageSheet', 'RollTableSheet', 'JournalDirectory', 'RollTableDirectory'];

/** Register the hooks. Foundry fires `render<Class>` for every class an application extends, so page types are covered. */
export function registerCoreTheme() {
  for (const name of APPS) {
    Hooks.on(`render${name}`, (app, element) => {
      const root = app?.element instanceof HTMLElement ? app.element : element instanceof HTMLElement ? element : element?.[0];
      root?.classList.add('mf-core-ui');
    });
  }
}
