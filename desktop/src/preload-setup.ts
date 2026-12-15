import { ipcRenderer } from 'electron';

/** What the shell tells the server screen: its words, and the address now in use. */
interface Words {
  title: string; lead: string; label: string; hint: string; save: string;
  errors: Record<'empty' | 'invalid' | 'insecure', string>;
  current: string;
}

// This screen has no script of its own: this preload fills it in and sends the address, so nothing from a page is ever run here.
window.addEventListener('DOMContentLoaded', () => {
  void (async () => {
    const words = await ipcRenderer.invoke('setup:words') as Words | null;
    if (words === null) return;
    const [form, input, error] = [document.querySelector('form'), document.querySelector('input'), document.querySelector('[data-error]')];
    if (form === null || input === null || error === null) return;
    document.title = words.title;
    for (const [selector, text] of [['[data-lead]', words.lead], ['[data-label]', words.label], ['[data-hint]', words.hint], ['button', words.save]] as const) {
      const el = document.querySelector(selector);
      if (el !== null) el.textContent = text;
    }
    input.value = words.current;
    input.focus();
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void (async () => {
        const result = await ipcRenderer.invoke('setup:save', input.value) as { ok: true } | { ok: false; reason: keyof Words['errors'] };
        error.textContent = result.ok ? '' : words.errors[result.reason];
      })();
    });
  })();
});
