import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gateChats } from '../../Scripts/keys-gate.js';
import * as flow from '../../Scripts/keys/flow.js';
import { mountWaiting } from '../../Scripts/pages/waiting.js';
import { me } from '../chat-harness.js';
import { fakeApi, ok } from '../helpers.js';
import { browser, server } from '../keys-fake.js';

/** The screens drawn on the Chats page before (or instead of) the chats: that page never scrolls itself, so each must. */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

/** A small phone with its keyboard up: nothing on these screens fits it whole. */
const SHORT = 320;

/** Whether a finger could scroll to the last thing on the screen: it fits, or the screen itself scrolls. */
function reachable(screen: HTMLElement): { fits: boolean; scrolls: boolean; tooTall: boolean } {
  return {
    fits: screen.getBoundingClientRect().height <= window.innerHeight + 1,
    scrolls: getComputedStyle(screen).overflowY === 'auto',
    tooTall: screen.scrollHeight > screen.clientHeight,
  };
}

describe('the screens on the Chats page', () => {
  it('E2E-3: the recovery-key screen scrolls, so the last group can be typed on a short screen', async () => {
    const { page } = await import('vitest/browser');
    await page.viewport(393, SHORT);
    const s = server();
    const api = Object.assign(fakeApi({ me: vi.fn(async () => ok(me)) }), s.api);
    gateChats(root, { store: browser().store, load: () => Promise.resolve(flow), inApp: false, replace: () => Promise.reject(new Error('unused')), loadLink: () => Promise.reject(new Error('unused')), open: () => undefined }, api, vi.fn(), () => undefined);
    await vi.waitFor(() => expect(root.querySelector('.recovery')).not.toBeNull());

    const screen = root.querySelector<HTMLElement>('.page')!;
    expect(reachable(screen)).toEqual({ fits: true, scrolls: true, tooTall: true });
    expect(screen.firstElementChild!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    await page.viewport(393, 700);
  });

  it.each([320, 1000])('UX-12: the recovery-key screen does not scroll sideways at %i px wide, and its gate spans it', async (width) => {
    const { page } = await import('vitest/browser');
    await page.viewport(width, 700);
    const s = server();
    const api = Object.assign(fakeApi({ me: vi.fn(async () => ok(me)) }), s.api);
    gateChats(root, { store: browser().store, load: () => Promise.resolve(flow), inApp: false, replace: () => Promise.reject(new Error('unused')), loadLink: () => Promise.reject(new Error('unused')), open: () => undefined }, api, vi.fn(), () => undefined);
    await vi.waitFor(() => expect(root.querySelector('.recovery')).not.toBeNull());

    const screen = root.querySelector<HTMLElement>('.page')!;
    expect(screen.scrollWidth).toBeLessThanOrEqual(screen.clientWidth);
    expect(root.querySelector('.gate')!.getBoundingClientRect().width).toBeGreaterThanOrEqual(screen.clientWidth);
    await page.viewport(393, 700);
  });

  it('ACC-18: the waiting screen scrolls, so signing out can be reached on a short screen', async () => {
    const { page } = await import('vitest/browser');
    await page.viewport(393, SHORT);
    mountWaiting(root, fakeApi({}), vi.fn(), { ...me, standing: 'pending' }, () => undefined);
    await vi.waitFor(() => expect(root.querySelector('[data-waiting]')).not.toBeNull());

    const screen = root.querySelector<HTMLElement>('.page')!;
    expect([reachable(screen).fits, reachable(screen).scrolls]).toEqual([true, true]);
    expect(screen.firstElementChild!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    await page.viewport(393, 700);
  });
});
