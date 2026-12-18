import { beforeEach, describe, expect, it, vi } from 'vitest';
import { C1, at, chat, created, msg, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

/**
 * A message's row is drawn again only when something it shows has changed. These change what an earlier row shows without changing its
 * message.
 */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const row = (seq: number): HTMLElement => root.querySelector<HTMLElement>(`[data-msg="id${seq}"]`)!;
/** The time written on the message (the others of a run keep it only for a screen reader and a mouse). */
const shownTime = (seq: number): string => row(seq).querySelector('.ts')?.textContent ?? '';

describe('chat: a row already on screen', () => {
  // no requirement: how a run of one person's messages is drawn
  it('leaves the time to a newer message of the same person', async () => {
    const h = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 1 })], history: { [C1]: [msg(1, 'minh', 'một', at(10, 1))] } });
    await flush();
    expect(shownTime(1)).not.toBe('');

    h.handlers().event(C1, created(msg(2, 'minh', 'hai', at(10, 2))));
    await flush();

    expect(shownTime(1)).toBe('');
    expect(shownTime(2)).not.toBe('');
  });

  // no requirement: how a run of one person's messages is drawn
  it('leaves the name to an older message of the same person, once it is loaded above', async () => {
    const history = vi.fn(async (_id: string, before?: number) => ok(before === undefined
      ? { messages: [msg(2, 'minh', 'hai', at(10, 2))], hasMore: true, lastSeq: 2 } : { messages: [msg(1, 'minh', 'một', at(10, 1))], hasMore: false, lastSeq: 2 }));
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Cả nhà', { kind: 'group', peer: null, lastReadSeq: 2 })], api: { history, groupMembers: vi.fn(async () => ok([])) } });
    await flush();
    expect(row(2).querySelector('[data-sender]')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('[data-older]')!.click();
    await flush();

    expect(row(1).querySelector('[data-sender]')).not.toBeNull();
    expect(row(2).querySelector('[data-sender]')).toBeNull();
  });

  // no requirement: what a screen reader is told of the menu button
  it('says on the message button whether its menu is open', async () => {
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 1 })], history: { [C1]: [msg(1, 'minh')] } });
    await flush();
    const button = (): HTMLButtonElement => row(1).querySelector<HTMLButtonElement>('[data-menu]')!;
    expect(button().getAttribute('aria-expanded')).toBe('false');

    button().click();
    await flush();

    expect(button().getAttribute('aria-expanded')).toBe('true');
  });
});
