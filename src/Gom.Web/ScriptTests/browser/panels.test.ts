import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { Rooms } from '../../Scripts/rooms/room.js';
import { C1, chat, msg, startChat } from '../chat-harness.js';
import { ok } from '../helpers.js';

/** How the panels beside a conversation line up with it, on a computer's window. */

let root: HTMLElement;
beforeEach(async () => {
  await page.viewport(1280, 800);
  root = document.createElement('div'); document.body.replaceChildren(root);
});
afterAll(() => page.viewport(393, 700));

// Not typed where it is written, so that a method the rooms gain later does not stop this from compiling.
const held = {
  turned: vi.fn(),
  of: () => [], load: vi.fn(async () => undefined), changed: vi.fn(), join: vi.fn(async () => undefined), here: () => null,
  frame: vi.fn(), resync: vi.fn(), busy: () => false, leaving: vi.fn(), subscribe: vi.fn(),
};
const rooms: Rooms = held;

describe('the lists beside a group’s conversation', () => {
  it.each([['threads', '[data-threads]', 'Chủ đề'], ['rooms', '[data-rooms]', 'Phòng nói chuyện']])(
    'UX-33: the list of %s starts with a heading as tall as the chat’s header', async (_, button, title) => {
      startChat(root, {
        path: `/c/${C1}`, rooms, chats: [chat(C1, 'Nhà', { kind: 'group', peer: null, role: 'member', memberCount: 3, lastSeq: 1, lastReadSeq: 1 })],
        history: { [C1]: [msg(1, 'minh')] }, api: { threads: vi.fn(async () => ok({ threads: [] })), groupMembers: vi.fn(async () => ok([])) },
      });
      await vi.waitFor(() => expect(root.querySelector(button)).not.toBeNull());
      root.querySelector<HTMLButtonElement>(button)!.click();
      await vi.waitFor(() => expect(root.querySelector('.threads-panel')).not.toBeNull());
      const header = root.querySelector('.thread-pane .th-head')!.getBoundingClientRect();
      const heading = root.querySelector('.threads-panel > :first-child')!.getBoundingClientRect();
      expect([heading.top, heading.bottom]).toEqual([header.top, header.bottom]);
      expect(root.querySelector('.threads-panel > :first-child')!.textContent).toBe(title);
      // Said once: the small heading over the list is for the phone's sheet.
      const shown = [...root.querySelectorAll<HTMLElement>('.threads-panel .th-head b, .threads-panel .threads-head')].filter((e) => e.offsetParent !== null);
      expect(shown.map((e) => e.textContent)).toEqual([title]);
    });
});

describe('the chat list on a wide window', () => {
  it('UX-47: starts with its title bar, its foot in line with the chat header’s', async () => {
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Nhà')], history: { [C1]: [msg(1, 'minh')] } });
    await vi.waitFor(() => expect(root.querySelector('.thread-pane .th-head')).not.toBeNull());
    const header = root.querySelector('.thread-pane .th-head')!.getBoundingClientRect();
    const bar = root.querySelector<HTMLElement>('.list-pane > .bar')!;
    await expect.element(page.elementLocator(bar)).toBeVisible();
    expect(bar.getBoundingClientRect().bottom).toBe(header.bottom);
  });
});
