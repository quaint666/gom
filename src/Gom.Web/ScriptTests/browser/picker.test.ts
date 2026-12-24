import { beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { C1, chat, startChat } from '../chat-harness.js';

/** The emoji and sticker panel on a real layout: what stays in view as its pictures are scrolled. */

let root: HTMLElement;
beforeEach(() => {
  localStorage.removeItem('gom-picker-tab');
  root = document.createElement('div'); document.body.replaceChildren(root);
});

const settle = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
const press = async (selector: string): Promise<void> => { root.querySelector<HTMLElement>(selector)!.click(); await settle(); };
/** Wholly within the panel's scrolling part. */
const inView = (panel: Element, e: Element): boolean => {
  const [r, box] = [e.getBoundingClientRect(), panel.getBoundingClientRect()];
  return r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
};

async function open(tab: 'emoji' | 'stickers'): Promise<HTMLElement> {
  const h = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')] });
  await vi.waitFor(() => expect(h.api.history).toHaveBeenCalled());   // the chat has opened: opening one closes the panel
  await settle();
  await press('[data-picker-toggle]');
  await press(`[data-tab="${tab}"]`);
  return root.querySelector<HTMLElement>(tab === 'emoji' ? '[data-emoji-panel]' : '[data-sticker-panel]')!;
}

describe('chat: the emoji and sticker panel', () => {
  it.each([['stickers', '[data-sticker-pack="1"]'], ['emoji', '[data-emoji-group="1"]']] as const)('MED-24: the row of %s packs stays in view while scrolled, and another one shows from its start', async (tab, other) => {
    const panel = await open(tab);
    const row = panel.querySelector('.egroups')!;
    panel.scrollTop = panel.scrollHeight;
    await settle();
    expect(panel.scrollTop).toBeGreaterThan(100);
    expect(inView(panel, row)).toBe(true);
    // At the very top of the panel, with nothing showing through above it.
    expect(Math.abs(row.getBoundingClientRect().top - panel.getBoundingClientRect().top)).toBeLessThan(1);

    await press(other);
    expect(panel.scrollTop).toBe(0);
  });
});

describe('chat: a tap on the composer while the panel is open', () => {
  // A real pointer, down and up where the button is: if the button moves in between, there is no click.
  const tap = async (selector: string): Promise<void> => { await userEvent.click(root.querySelector<HTMLElement>(selector)!); await settle(); };

  it('MED-22: one tap on "+" offers pictures and files', async () => {
    await open('stickers');
    await tap('[data-plus]');
    expect(root.querySelector('[data-gallery]')).not.toBeNull();
    expect(root.querySelector('[data-picker]')).toBeNull();
  });

  it('MSG-18: one tap on send sends what is written, with the panel open', async () => {
    const h = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')] });
    await vi.waitFor(() => expect(h.api.history).toHaveBeenCalled());
    await settle();
    await userEvent.fill(root.querySelector('textarea')!, 'chào');
    await press('[data-picker-toggle]');
    await tap('.composer .send');
    expect(h.api.send).toHaveBeenCalled();
  });
});
